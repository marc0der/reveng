import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { PACKAGE_ROOT, SCRIPTS_DIR, WORKFLOWS_DIR, findGitRoot } from "./paths.js";
import { RESULT_ENTRY_TYPE } from "./report.js";

const RPC_VERSION = 1;
const RPC_REQUEST_CHANNEL = "subagents:rpc:v1:request";
const RPC_REPLY_CHANNEL_PREFIX = "subagents:rpc:v1:reply:";
const ASYNC_COMPLETE_EVENT = "subagent:async-complete";
const IDLE_WAKE_RESERVATIONS = Symbol.for("pi.idle-wake.v1");
const NOTICE_TYPE = "subagent-notify";
const CHILD_NOTICE_TYPE = "subagent-incremental-child-notify";
const WORKFLOW_RUN_PREFIX = "Workflow run: ";

const GLOBAL_TIMERS = { setTimeout, clearTimeout };
const PING_TIMEOUT_MS = 5000;
const STOP_TIMEOUT_MS = 10000;
const RELEASE_MS = 2000;
const SPAWN_TIMEOUT_MS = 10000;
const LIMIT_REACHED = Symbol("limit reached");

export function createRpc(pi, timers = GLOBAL_TIMERS) {
  return function rpc(method, params, timeLimitMs) {
    return new Promise((resolve) => {
      const requestId = randomUUID();
      let timer;
      let stopListening;
      const settle = (reply) => {
        stopListening();
        timers.clearTimeout(timer);
        resolve(reply);
      };
      stopListening = pi.events.on(`${RPC_REPLY_CHANNEL_PREFIX}${requestId}`, settle);
      timer = timers.setTimeout(() => settle(undefined), timeLimitMs);
      pi.events.emit(RPC_REQUEST_CHANNEL, { version: RPC_VERSION, requestId, method, params });
    });
  };
}

function blocked(name, detail) {
  return { verdict: "blocked", checks: [{ name, status: "fail", detail }] };
}

function describeSpawnFailure(reply) {
  if (reply === undefined) {
    return `no_reply: pi-subagents did not answer spawn within ${SPAWN_TIMEOUT_MS} ms`;
  }
  if (reply.success !== true) {
    return `${reply.error?.code ?? "unknown"}: ${reply.error?.message ?? "spawn was refused"}`;
  }
  return "no_run_id: the spawn reply names no run";
}

const isRunId = (value) => typeof value === "string" && value !== "";

function runIdOf(reply) {
  const runId = reply?.success === true ? reply.data?.details?.runId : undefined;
  return isRunId(runId) ? runId : undefined;
}

function describeTimeout(timeLimitMs, stopReply) {
  const acknowledged = stopReply?.success === true ? "acknowledged" : "not acknowledged";
  return `no result within ${timeLimitMs} ms; stop was ${acknowledged}`;
}

function resultOf(completion) {
  const state = completion.state ?? "unknown";
  if (completion.success !== true) return blocked("run", `workflow ended with state ${state}`);
  const result = completion.workflow?.value;
  if (result === undefined) return blocked("run", `workflow ended with state ${state} and returned no result`);
  return result;
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => typeof part?.text === "string")
    .map((part) => part.text)
    .join("\n");
}

function reservationOf(sessionManager) {
  const reservations = (globalThis[IDLE_WAKE_RESERVATIONS] ??= new WeakMap());
  const sessionId = sessionManager.getSessionId();
  const current = reservations.get(sessionManager);
  if (current?.sessionId === sessionId) return current;
  const next = { sessionId };
  reservations.set(sessionManager, next);
  return next;
}

export function createLauncher(pi, options = {}) {
  const resolved = {
    timers: options.timers ?? GLOBAL_TIMERS,
    pingTimeoutMs: options.pingTimeoutMs ?? PING_TIMEOUT_MS,
    stopTimeoutMs: options.stopTimeoutMs ?? STOP_TIMEOUT_MS,
    releaseMs: options.releaseMs ?? RELEASE_MS,
  };
  const rpc = createRpc(pi, resolved.timers);

  const ownRunIds = new Set();
  let latestSessionManager;
  let latestTaken;

  function release(taken) {
    if (taken.reservation.sentAt === taken.sentAt) taken.reservation.sentAt = undefined;
  }

  function reserve() {
    const reservation = reservationOf(latestSessionManager);
    const taken = { reservation, sentAt: Date.now() };
    reservation.sentAt = taken.sentAt;
    latestTaken = taken;
    resolved.timers.setTimeout(() => release(taken), resolved.releaseMs).unref();
  }

  pi.on("agent_start", () => {
    if (latestTaken !== undefined) release(latestTaken);
  });

  function isOwnNotice(message) {
    if (message?.customType === NOTICE_TYPE) {
      const runs = message.details?.runs;
      return Array.isArray(runs) && runs.length > 0 && runs.every((run) => ownRunIds.has(run?.runId));
    }
    if (message?.customType === CHILD_NOTICE_TYPE) {
      const line = textOf(message.content)
        .split("\n")
        .find((candidate) => candidate.startsWith(WORKFLOW_RUN_PREFIX));
      return line !== undefined && ownRunIds.has(line.slice(WORKFLOW_RUN_PREFIX.length));
    }
    return false;
  }

  pi.on("context", (event) => {
    const messages = event.messages.filter((message) => !isOwnNotice(message));
    // An unchanged list lets pi keep the cached prefix of the prompt.
    return messages.length === event.messages.length ? undefined : { messages };
  });

  pi.on("before_agent_start", (event, ctx) => {
    if (event.messageType === "custom" && isOwnNotice(event.message)) ctx.abort();
  });

  pi.on("session_start", (_event, ctx) => {
    latestSessionManager = ctx.sessionManager;
    for (const entry of ctx.sessionManager.getEntries()) {
      const isResult = entry?.type === "custom" && entry.customType === RESULT_ENTRY_TYPE;
      if (isResult && isRunId(entry.data?.runId)) ownRunIds.add(entry.data.runId);
    }
  });

  const awaitedCompletions = new Map();
  pi.events.on(ASYNC_COMPLETE_EVENT, (completion) => {
    if (ownRunIds.has(completion?.parentWorkflowRunId)) reserve();
    const resolveCompletion = awaitedCompletions.get(completion?.runId);
    awaitedCompletions.delete(completion?.runId);
    resolveCompletion?.(completion);
  });

  async function launch(stage, ctx) {
    latestSessionManager = ctx.sessionManager;
    const gitRoot = findGitRoot(ctx.cwd);
    if (gitRoot !== undefined && gitRoot !== realpathSync(ctx.cwd)) {
      return { result: blocked("workspace", `start pi at ${gitRoot}`) };
    }
    if ((await rpc("ping", undefined, resolved.pingTimeoutMs)) === undefined) {
      return { result: blocked("pi-subagents", "pi-subagents is not installed") };
    }
    const reply = await rpc(
      "spawn",
      {
        workflow: join(WORKFLOWS_DIR, stage.workflow),
        cwd: ctx.cwd,
        args: stage.args({ packageRoot: PACKAGE_ROOT, scripts: SCRIPTS_DIR, workspace: ctx.cwd }),
        control: { enabled: false },
      },
      SPAWN_TIMEOUT_MS,
    );
    const runId = runIdOf(reply);
    if (runId === undefined) return { result: blocked("spawn", describeSpawnFailure(reply)) };
    ownRunIds.add(runId);
    const completion = new Promise((resolveCompletion) => awaitedCompletions.set(runId, resolveCompletion));
    let limitTimer;
    const limitReached = new Promise((resolveLimit) => {
      limitTimer = resolved.timers.setTimeout(() => resolveLimit(LIMIT_REACHED), stage.timeLimitMs);
    });
    try {
      const outcome = await Promise.race([completion, limitReached]);
      if (outcome !== LIMIT_REACHED) return { result: resultOf(outcome), runId };
      reserve();
      const stopReply = await rpc("stop", { runId }, resolved.stopTimeoutMs);
      return { result: blocked("timeout", describeTimeout(stage.timeLimitMs, stopReply)), runId };
    } finally {
      resolved.timers.clearTimeout(limitTimer);
      awaitedCompletions.delete(runId);
    }
  }

  const awaitedRunIds = () => [...awaitedCompletions.keys()];

  return { options: resolved, rpc, launch, awaitedRunIds };
}
