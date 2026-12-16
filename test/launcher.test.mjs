import assert from "node:assert/strict";
import { isAbsolute, join } from "node:path";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { after, describe, test } from "node:test";
import { createLauncher, createRpc } from "../extensions/launcher.js";
import { PACKAGE_ROOT, SCRIPTS_DIR, WORKFLOWS_DIR, findGitRoot } from "../extensions/paths.js";
import { RESULT_ENTRY_TYPE } from "../extensions/report.js";
import { createFakePi, createTimerSpy, customEntry, fakeContext } from "./lib/fake-pi.mjs";

const REQUEST_CHANNEL = "subagents:rpc:v1:request";
const COMPLETE_CHANNEL = "subagent:async-complete";
const replyChannel = (requestId) => `subagents:rpc:v1:reply:${requestId}`;

const PENDING = Symbol("pending");

async function isPending(promise) {
  await new Promise((resolve) => setImmediate(resolve));
  return (await Promise.race([promise, Promise.resolve(PENDING)])) === PENDING;
}

function rpcWithSpiedTimers() {
  const pi = createFakePi();
  const timers = createTimerSpy();
  return { pi, timers, rpc: createRpc(pi, timers) };
}

describe("createLauncher options", () => {
  test("defaults the timers to the global timers", () => {
    const { timers } = createLauncher(createFakePi()).options;
    assert.equal(timers.setTimeout, setTimeout);
    assert.equal(timers.clearTimeout, clearTimeout);
  });

  test("defaults the time limits to 5000, 10000 and 2000 ms", () => {
    const { pingTimeoutMs, stopTimeoutMs, releaseMs } = createLauncher(createFakePi()).options;
    assert.deepEqual({ pingTimeoutMs, stopTimeoutMs, releaseMs }, {
      pingTimeoutMs: 5000,
      stopTimeoutMs: 10000,
      releaseMs: 2000,
    });
  });

  test("keeps every option it is given", () => {
    const timers = createTimerSpy();
    const given = { timers, pingTimeoutMs: 1, stopTimeoutMs: 2, releaseMs: 3 };
    assert.deepEqual(createLauncher(createFakePi(), given).options, given);
  });

  test("defaults an option that is undefined", () => {
    const given = { timers: undefined, pingTimeoutMs: undefined, stopTimeoutMs: undefined, releaseMs: undefined };
    assert.deepEqual(createLauncher(createFakePi(), given).options, createLauncher(createFakePi()).options);
  });

  test("keeps a time limit of 0", () => {
    const given = { pingTimeoutMs: 0, stopTimeoutMs: 0, releaseMs: 0 };
    const { pingTimeoutMs, stopTimeoutMs, releaseMs } = createLauncher(createFakePi(), given).options;
    assert.deepEqual({ pingTimeoutMs, stopTimeoutMs, releaseMs }, given);
  });

  test("makes its rpc use the timers it is given", async () => {
    const pi = createFakePi();
    const timers = createTimerSpy();
    const { rpc } = createLauncher(pi, { timers });
    const pending = rpc("ping", undefined, 123);
    assert.deepEqual(timers.timers.map((timer) => timer.ms), [123]);
    timers.fire(timers.timers[0]);
    assert.equal(await pending, undefined);
  });
});

describe("rpc request", () => {
  test("emits one version 1 request with its method and params on the request channel", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("spawn", { workflow: "/package/workflows/stage.js" }, 1000);
    assert.equal(pi.requests.length, 1);
    const [request] = pi.requests;
    assert.equal(request.version, 1);
    assert.equal(request.method, "spawn");
    assert.deepEqual(request.params, { workflow: "/package/workflows/stage.js" });
    assert.equal(typeof request.requestId, "string");
    assert.notEqual(request.requestId, "");
    timers.fire(timers.timers[0]);
    await pending;
  });

  test("gives each call its own request id", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    const pending = [rpc("ping", undefined, 1000), rpc("ping", undefined, 1000)];
    const [first, second] = pi.requests;
    assert.notEqual(first.requestId, second.requestId);
    for (const timer of timers.timers) timers.fire(timer);
    await Promise.all(pending);
  });

  test("arms its timer with the time limit it is given", async () => {
    const { timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("ping", undefined, 4321);
    assert.deepEqual(timers.timers.map((timer) => timer.ms), [4321]);
    timers.fire(timers.timers[0]);
    await pending;
  });
});

describe("rpc reply", () => {
  test("resolves with the reply to its request", async () => {
    const { pi, rpc } = rpcWithSpiedTimers();
    pi.answer("ping", () => ({ success: true, data: { methods: ["ping"] } }));
    const reply = await rpc("ping", undefined, 1000);
    assert.deepEqual(reply, {
      version: 1,
      requestId: pi.requests[0].requestId,
      method: "ping",
      success: true,
      data: { methods: ["ping"] },
    });
  });

  test("resolves a refusal as the reply, without throwing", async () => {
    const { pi, rpc } = rpcWithSpiedTimers();
    pi.answer("spawn", () => ({ success: false, error: { code: "invalid_params", message: "no" } }));
    const reply = await rpc("spawn", {}, 1000);
    assert.equal(reply.success, false);
    assert.deepEqual(reply.error, { code: "invalid_params", message: "no" });
  });

  test("resolves each concurrent call with the reply to its own request", async () => {
    const { pi, rpc } = rpcWithSpiedTimers();
    pi.answer("ping", () => ({ success: true, data: "pong" }));
    pi.answer("status", () => ({ success: true, data: "idle" }));
    const [ping, status] = await Promise.all([rpc("ping", undefined, 1000), rpc("status", undefined, 1000)]);
    assert.equal(ping.data, "pong");
    assert.equal(status.data, "idle");
  });

  test("resolves a reply that arrives while the request is still being emitted", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    pi.events.on(REQUEST_CHANNEL, ({ requestId }) => {
      pi.events.emit(replyChannel(requestId), { version: 1, requestId, success: true, data: "sync" });
    });
    const reply = await rpc("ping", undefined, 1000);
    assert.equal(reply.data, "sync");
    assert.equal(pi.listenerCount(replyChannel(reply.requestId)), 0);
    assert.deepEqual(timers.activeTimers(), []);
  });

  test("stays pending while no reply arrives and its time limit has not passed", async () => {
    const { timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("ping", undefined, 1000);
    assert.equal(await isPending(pending), true);
    timers.fire(timers.timers[0]);
    await pending;
  });

  test("resolves undefined at its time limit", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("ping", undefined, 1000);
    assert.equal(pi.requests.length, 1);
    timers.fire(timers.timers[0]);
    assert.equal(await pending, undefined);
  });

  test("ignores a reply that arrives after its time limit", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("ping", undefined, 1000);
    const { requestId } = pi.requests[0];
    timers.fire(timers.timers[0]);
    pi.events.emit(replyChannel(requestId), { version: 1, requestId, success: true });
    assert.equal(await pending, undefined);
  });
});

describe("rpc cleanup", () => {
  test("listens for the reply to its request only while it waits", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    pi.answer("ping", () => ({ success: true }));
    const pending = rpc("ping", undefined, 1000);
    const channel = replyChannel(pi.requests[0].requestId);
    assert.equal(pi.listenerCount(channel), 1);
    await pending;
    assert.equal(pi.listenerCount(channel), 0);
    assert.equal(pi.totalListenerCount(), 0);
    assert.deepEqual(timers.activeTimers(), []);
  });

  test("leaves no reply listener after its time limit", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("ping", undefined, 1000);
    const channel = replyChannel(pi.requests[0].requestId);
    assert.equal(pi.listenerCount(channel), 1);
    timers.fire(timers.timers[0]);
    await pending;
    assert.equal(pi.listenerCount(channel), 0);
    assert.equal(pi.totalListenerCount(), 0);
  });

  test("clears its timer when a reply arrives", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    pi.answer("ping", () => ({ success: true }));
    const pending = rpc("ping", undefined, 60000);
    assert.equal(timers.activeTimers().length, 1);
    await pending;
    assert.equal(timers.activeTimers().length, 0);
  });

  test("leaves no timer of the global timers pending after a reply", async () => {
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: true }));
    const before = process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
    await createRpc(pi)("ping", undefined, 60000);
    const after = process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
    assert.equal(after, before);
  });

  test("resolves undefined at its time limit with the global timers", async () => {
    const pi = createFakePi();
    assert.equal(await createRpc(pi)("ping", undefined, 20), undefined);
    assert.equal(pi.totalListenerCount(), 0);
  });
});

const STAGE_LIMIT_MS = 60000;
const STAGE = { workflow: "stage.js", timeLimitMs: STAGE_LIMIT_MS, args: (paths) => paths };

const settle = () => new Promise((resolve) => setImmediate(resolve));

const resultOf = (outcome) => outcome.then(({ result }) => result);

function launching({ stage = STAGE, ctx = fakeContext(), runId = "run-1", options } = {}) {
  const pi = createFakePi();
  pi.answer("ping", () => ({ success: true, data: {} }));
  pi.answer("spawn", () => ({ success: true, data: { details: { runId } } }));
  const launcher = createLauncher(pi, options);
  const handlersAtLoad = pi.totalHandlerCount();
  const outcome = launcher.launch(stage, ctx);
  return { pi, ctx, runId, launcher, handlersAtLoad, outcome, pending: resultOf(outcome) };
}

const completed = (runId, value) => ({ runId, success: true, state: "complete", workflow: { value } });

const blockedBy = (name, detail) => ({ verdict: "blocked", checks: [{ name, status: "fail", detail }] });

describe("launch spawn request", () => {
  test("sends one spawn request with the workflow, cwd, args and control", async () => {
    const { pi, ctx, runId, pending } = launching();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, { verdict: "ok", checks: [] }));
    await pending;
    const spawns = pi.requests.filter((request) => request.method === "spawn");
    assert.equal(spawns.length, 1);
    assert.deepEqual(spawns[0].params, {
      workflow: join(WORKFLOWS_DIR, "stage.js"),
      cwd: ctx.cwd,
      args: { packageRoot: PACKAGE_ROOT, scripts: SCRIPTS_DIR, workspace: ctx.cwd },
      control: { enabled: false },
    });
  });

  test("names the workflow by an absolute path under the workflows directory", async () => {
    const { pi, runId, pending } = launching({ stage: { ...STAGE, workflow: "reveng-doctor.js", args: () => ({}) } });
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
    const { workflow } = pi.requests.find((request) => request.method === "spawn").params;
    assert.equal(workflow, join(WORKFLOWS_DIR, "reveng-doctor.js"));
    assert.ok(isAbsolute(workflow));
  });

  test("passes absolute package paths and the workspace to the args of the stage", async () => {
    const seen = [];
    const stage = { ...STAGE, args: (paths) => (seen.push(paths), { target: paths.workspace }) };
    const { pi, ctx, runId, pending } = launching({ stage });
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
    assert.deepEqual(seen, [{ packageRoot: PACKAGE_ROOT, scripts: SCRIPTS_DIR, workspace: ctx.cwd }]);
    for (const path of Object.values(seen[0])) assert.ok(isAbsolute(path));
    assert.deepEqual(pi.requests.find((request) => request.method === "spawn").params.args, { target: ctx.cwd });
  });
});

describe("launch result", () => {
  test("returns the value of the workflow when the run succeeds", async () => {
    const value = { verdict: "ok", checks: [{ name: "node", status: "ok", detail: "v24" }] };
    const { pi, runId, pending } = launching();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, value));
    assert.deepEqual(await pending, value);
  });

  test("keeps waiting after a completion for another run id", async () => {
    const { pi, runId, pending } = launching();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed("run-other", { verdict: "foreign", checks: [] }));
    assert.equal(await isPending(pending), true);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, { verdict: "own", checks: [] }));
    assert.equal((await pending).verdict, "own");
  });

  test("ignores a completion that holds no run id", async () => {
    const { pi, runId, pending } = launching();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, undefined);
    pi.events.emit(COMPLETE_CHANNEL, { success: true, workflow: { value: { verdict: "none" } } });
    assert.equal(await isPending(pending), true);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, { verdict: "own" }));
    assert.equal((await pending).verdict, "own");
  });

  test("gives each of two concurrent launches the completion of its own run", async () => {
    const pi = createFakePi();
    const runIds = ["run-1", "run-2"];
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => ({ success: true, data: { details: { runId: runIds.shift() } } }));
    const launcher = createLauncher(pi);
    const first = resultOf(launcher.launch(STAGE, fakeContext()));
    const second = resultOf(launcher.launch(STAGE, fakeContext()));
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed("run-2", { verdict: "second" }));
    pi.events.emit(COMPLETE_CHANNEL, completed("run-1", { verdict: "first" }));
    assert.equal((await first).verdict, "first");
    assert.equal((await second).verdict, "second");
  });

  test("reports a blocked run check that names the state of a failed run", async () => {
    const { pi, runId, pending } = launching();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, { runId, success: false, state: "failed" });
    assert.deepEqual(await pending, blockedBy("run", "workflow ended with state failed"));
  });

  test("names a different state in the run check", async () => {
    const { pi, runId, pending } = launching();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, { runId, success: false, state: "stopped" });
    assert.deepEqual(await pending, blockedBy("run", "workflow ended with state stopped"));
  });

  test("names an unknown state when a failed run reports none", async () => {
    const { pi, runId, pending } = launching();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, { runId, success: false });
    assert.deepEqual(await pending, blockedBy("run", "workflow ended with state unknown"));
  });

  test("ignores the workflow value of a run that did not succeed", async () => {
    const { pi, runId, pending } = launching();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, { runId, success: false, state: "failed", workflow: { value: { verdict: "ok" } } });
    assert.equal((await pending).verdict, "blocked");
  });

  test("reports a blocked run check when a successful run returns nothing", async () => {
    const { pi, runId, pending } = launching();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, { runId, success: true, state: "complete" });
    assert.deepEqual(await pending, blockedBy("run", "workflow ended with state complete and returned no result"));
  });
});

describe("launch spawn failure", () => {
  function launchingWithReply(reply) {
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => reply);
    const launcher = createLauncher(pi);
    return { pi, pending: resultOf(launcher.launch(STAGE, fakeContext())) };
  }

  test("reports a blocked spawn check with the code and message of a refusal, and waits for nothing", async () => {
    const { pi, pending } = launchingWithReply({
      success: false,
      error: { code: "invalid_params", message: "workflow is missing" },
    });
    assert.equal(await isPending(pending), false);
    assert.deepEqual(await pending, blockedBy("spawn", "invalid_params: workflow is missing"));
    assert.equal(pi.listenerCount(COMPLETE_CHANNEL), 1);
  });

  test("reports the refusal, not a wait, when a refused reply also names a run", async () => {
    const { pending } = launchingWithReply({
      success: false,
      error: { code: "execution_failed", message: "no" },
      data: { details: { runId: "run-1" } },
    });
    assert.equal(await isPending(pending), false);
    assert.deepEqual(await pending, blockedBy("spawn", "execution_failed: no"));
  });

  test("names an unknown code and a generic message for a refusal without an error", async () => {
    const { pending } = launchingWithReply({ success: false });
    assert.deepEqual(await pending, blockedBy("spawn", "unknown: spawn was refused"));
  });

  test("reports a blocked spawn check when a successful reply names no run", async () => {
    const { pending } = launchingWithReply({ success: true, data: { details: {} } });
    assert.deepEqual(await pending, blockedBy("spawn", "no_run_id: the spawn reply names no run"));
  });

  test("reports a blocked spawn check when the run id is not a non-empty string", async () => {
    for (const runId of ["", 7, null]) {
      const { pending } = launchingWithReply({ success: true, data: { details: { runId } } });
      assert.deepEqual(await pending, blockedBy("spawn", "no_run_id: the spawn reply names no run"));
    }
  });

  test("reports a blocked spawn check when pi-subagents does not reply", async () => {
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: true, data: {} }));
    const timers = createTimerSpy();
    const pending = resultOf(createLauncher(pi, { timers }).launch(STAGE, fakeContext()));
    await settle();
    assert.deepEqual(timers.timers.map((timer) => timer.ms), [5000, 10000]);
    timers.fire(timers.timers[1]);
    assert.deepEqual(await pending, blockedBy("spawn", "no_reply: pi-subagents did not answer spawn within 10000 ms"));
  });
});

describe("launch completion listener", () => {
  test("registers one completion listener when the launcher is created", () => {
    const pi = createFakePi();
    createLauncher(pi);
    assert.equal(pi.listenerCount(COMPLETE_CHANNEL), 1);
    assert.equal(pi.totalListenerCount(), 1);
  });

  test("awaits the run of the spawn reply until its completion arrives", async () => {
    const { pi, runId, launcher, pending } = launching();
    assert.deepEqual(launcher.awaitedRunIds(), []);
    await settle();
    assert.deepEqual(launcher.awaitedRunIds(), [runId]);
    pi.events.emit(COMPLETE_CHANNEL, completed("run-other", {}));
    assert.deepEqual(launcher.awaitedRunIds(), [runId]);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    assert.deepEqual(launcher.awaitedRunIds(), []);
    await pending;
  });

  test("awaits no run after a refused spawn", async () => {
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => ({ success: false, error: { code: "invalid_params", message: "no" } }));
    const launcher = createLauncher(pi);
    await launcher.launch(STAGE, fakeContext());
    assert.deepEqual(launcher.awaitedRunIds(), []);
  });

  test("adds no listener and leaves no timer while it waits and after it returns", async () => {
    const timers = createTimerSpy();
    const { pi, runId, handlersAtLoad, pending } = launching({ options: { timers } });
    await settle();
    assert.equal(pi.listenerCount(COMPLETE_CHANNEL), 1);
    assert.equal(pi.totalListenerCount(), 1);
    assert.equal(pi.totalHandlerCount(), handlersAtLoad);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
    assert.equal(pi.totalListenerCount(), 1);
    assert.equal(pi.totalHandlerCount(), handlersAtLoad);
    assert.deepEqual(timers.activeTimers(), []);
  });
});

describe("launch run id", () => {
  test("returns the run id of a completed run beside its result", async () => {
    const value = { verdict: "ok", checks: [] };
    const { pi, outcome } = launching({ runId: "run-77" });
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed("run-77", value));
    assert.deepEqual(await outcome, { result: value, runId: "run-77" });
  });

  test("returns the run id of a failed run beside its blocked run check", async () => {
    const { pi, outcome } = launching({ runId: "run-78" });
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, { runId: "run-78", success: false, state: "failed" });
    assert.deepEqual(await outcome, { result: blockedBy("run", "workflow ended with state failed"), runId: "run-78" });
  });

  test("returns the run id of a stopped run beside its blocked timeout check", async () => {
    const { pi, outcome } = launching({ stage: { ...STAGE, timeLimitMs: 20 }, runId: "run-79" });
    pi.answer("stop", () => ({ success: true, data: {} }));
    assert.deepEqual(await outcome, {
      result: blockedBy("timeout", "no result within 20 ms; stop was acknowledged"),
      runId: "run-79",
    });
  });

  test("returns no run id when the spawn is refused", async () => {
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => ({ success: false, error: { code: "busy", message: "a run is active" } }));
    const outcome = await createLauncher(pi).launch(STAGE, fakeContext());
    assert.deepEqual(outcome.result, blockedBy("spawn", "busy: a run is active"));
    assert.equal(outcome.runId, undefined);
  });

  test("returns no run id when the spawn reply names no run", async () => {
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => ({ success: true, data: { details: {} } }));
    const outcome = await createLauncher(pi).launch(STAGE, fakeContext());
    assert.equal(outcome.result.checks[0].name, "spawn");
    assert.equal(outcome.runId, undefined);
  });

  test("returns no run id when pi-subagents does not answer the ping", async () => {
    const pi = createFakePi();
    const timers = createTimerSpy();
    const pending = createLauncher(pi, { timers }).launch(STAGE, fakeContext());
    timers.fire(timers.timers[0]);
    const outcome = await pending;
    assert.deepEqual(outcome.result, blockedBy("pi-subagents", "pi-subagents is not installed"));
    assert.equal(outcome.runId, undefined);
  });

  test("returns no run id below the Git root", async () => {
    const pi = createFakePi();
    const ctx = fakeContext();
    const root = ctx.cwd;
    ctx.cwd = join(root, "packages");
    mkdirSync(ctx.cwd);
    const outcome = await createLauncher(pi).launch(STAGE, ctx);
    assert.deepEqual(outcome.result, blockedBy("workspace", `start pi at ${root}`));
    assert.equal(outcome.runId, undefined);
  });
});

const requestMethods = (pi) => pi.requests.map((request) => request.method);

describe("launch ping", () => {
  test("sends ping before spawn, and nothing else", async () => {
    const { pi, runId, pending } = launching();
    assert.deepEqual(requestMethods(pi), ["ping"]);
    await settle();
    assert.deepEqual(requestMethods(pi), ["ping", "spawn"]);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("arms the ping timer with pingTimeoutMs, then the spawn timer, then the time limit", async () => {
    const timers = createTimerSpy();
    const { pi, runId, pending } = launching({ options: { timers, pingTimeoutMs: 1234 } });
    await settle();
    assert.deepEqual(timers.timers.map((timer) => timer.ms), [1234, 10000, STAGE_LIMIT_MS]);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("sends no spawn while the ping has no reply", async () => {
    const pi = createFakePi();
    const timers = createTimerSpy();
    const pending = resultOf(createLauncher(pi, { timers }).launch(STAGE, fakeContext()));
    await settle();
    assert.deepEqual(requestMethods(pi), ["ping"]);
    assert.equal(await isPending(pending), true);
    timers.fire(timers.timers[0]);
    await pending;
  });

  test("reports pi-subagents as not installed when the ping has no reply, and sends no spawn", async () => {
    const pi = createFakePi();
    const timers = createTimerSpy();
    const launcher = createLauncher(pi, { timers });
    const pending = resultOf(launcher.launch(STAGE, fakeContext()));
    timers.fire(timers.timers[0]);
    assert.deepEqual(await pending, blockedBy("pi-subagents", "pi-subagents is not installed"));
    assert.deepEqual(requestMethods(pi), ["ping"]);
    assert.deepEqual(launcher.awaitedRunIds(), []);
    assert.equal(pi.totalListenerCount(), 1);
    assert.deepEqual(timers.activeTimers(), []);
  });

  test("goes on to spawn when the ping reply is a refusal", async () => {
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: false, error: { code: "busy", message: "no" } }));
    pi.answer("spawn", () => ({ success: false, error: { code: "invalid_params", message: "workflow is missing" } }));
    const result = await resultOf(createLauncher(pi).launch(STAGE, fakeContext()));
    assert.deepEqual(requestMethods(pi), ["ping", "spawn"]);
    assert.deepEqual(result, blockedBy("spawn", "invalid_params: workflow is missing"));
  });
});

describe("launch git root guard", () => {
  const directories = [];

  after(() => {
    for (const directory of directories) rmSync(directory, { recursive: true, force: true });
  });

  function temporaryDirectory() {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "reveng-guard-")));
    directories.push(directory);
    return directory;
  }

  function contextAt(relativePath) {
    const ctx = fakeContext();
    const root = ctx.cwd;
    ctx.cwd = join(root, relativePath);
    mkdirSync(ctx.cwd, { recursive: true });
    return { ctx, root };
  }

  function writeGitFile(directory) {
    writeFileSync(join(directory, ".git"), "gitdir: /elsewhere/.git/worktrees/w\n");
  }

  async function launchedBelowRoot(ctx) {
    const pi = createFakePi();
    const timers = createTimerSpy();
    pi.answer("ping", () => ({ success: true, data: {} }));
    const launcher = createLauncher(pi, { timers });
    const result = await resultOf(launcher.launch(STAGE, ctx));
    return { pi, timers, launcher, result };
  }

  test("reports a blocked workspace check that names the Git root when cwd is below it", async () => {
    const { ctx, root } = contextAt("packages/app");
    const { result } = await launchedBelowRoot(ctx);
    assert.deepEqual(result, blockedBy("workspace", `start pi at ${root}`));
  });

  test("sends no ping and no spawn, and arms no timer, below the Git root", async () => {
    const { ctx } = contextAt("packages");
    const { pi, timers, launcher } = await launchedBelowRoot(ctx);
    assert.deepEqual(pi.requests, []);
    assert.deepEqual(timers.timers, []);
    assert.deepEqual(launcher.awaitedRunIds(), []);
    assert.equal(pi.totalListenerCount(), 1);
  });

  test("names the nearest Git root when repositories are nested", async () => {
    const { ctx, root } = contextAt("outer/inner/src");
    mkdirSync(join(root, "outer/inner/.git"));
    const { result } = await launchedBelowRoot(ctx);
    assert.deepEqual(result, blockedBy("workspace", `start pi at ${join(root, "outer/inner")}`));
  });

  test("names the real Git root when cwd is a symbolic link to a directory below it", async () => {
    const { ctx, root } = contextAt("packages");
    const link = join(temporaryDirectory(), "app-link");
    symlinkSync(ctx.cwd, link);
    ctx.cwd = link;
    const { pi, result } = await launchedBelowRoot(ctx);
    assert.deepEqual(result, blockedBy("workspace", `start pi at ${root}`));
    assert.deepEqual(pi.requests, []);
  });

  test("goes on to ping and spawn when cwd is a symbolic link to the Git root", async () => {
    const ctx = fakeContext();
    const link = join(temporaryDirectory(), "root-link");
    symlinkSync(ctx.cwd, link);
    ctx.cwd = link;
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => ({ success: false, error: { code: "busy", message: "no" } }));
    const result = await resultOf(createLauncher(pi).launch(STAGE, ctx));
    assert.deepEqual(requestMethods(pi), ["ping", "spawn"]);
    assert.equal(pi.requests[1].params.cwd, link);
    assert.deepEqual(result, blockedBy("spawn", "busy: no"));
  });

  test("goes on to ping and spawn when cwd holds .git as a file", async () => {
    const root = temporaryDirectory();
    writeGitFile(root);
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => ({ success: false, error: { code: "busy", message: "no" } }));
    await createLauncher(pi).launch(STAGE, { ...fakeContext(), cwd: root });
    assert.deepEqual(requestMethods(pi), ["ping", "spawn"]);
  });

  test("goes on to ping and spawn outside any Git repository, with cwd as the workspace", async (t) => {
    const directory = temporaryDirectory();
    if (findGitRoot(directory) !== undefined) return t.skip("the temporary directory lies inside a Git repository");
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => ({ success: false, error: { code: "busy", message: "no" } }));
    await createLauncher(pi).launch(STAGE, { ...fakeContext(), cwd: directory });
    assert.deepEqual(requestMethods(pi), ["ping", "spawn"]);
    assert.equal(pi.requests[1].params.cwd, directory);
  });
});

describe("launch time limit", () => {
  const LIMIT_MS = 777;
  const limitedStage = { ...STAGE, timeLimitMs: LIMIT_MS };
  const acknowledged = { success: true, data: { state: "stopping" } };
  const refused = { success: false, error: { code: "not_found", message: "no live run" } };
  const DEFAULT_STOP_TIMEOUT_MS = 10000;
  const DEFAULT_RELEASE_MS = 2000;
  const limitTimer = (timers) => timers.timers.find((timer) => timer.ms === LIMIT_MS);
  const stopTimer = (timers) => timers.activeTimers().find((timer) => timer.ms === DEFAULT_STOP_TIMEOUT_MS);
  const stopRequests = (pi) => pi.requests.filter((request) => request.method === "stop");

  function limited({ stopReply, options } = {}) {
    const timers = createTimerSpy();
    const run = launching({ stage: limitedStage, options: { timers, ...options } });
    if (stopReply !== undefined) run.pi.answer("stop", () => stopReply);
    return { ...run, timers };
  }

  test("arms the time limit timer after the spawn reply, and no earlier", async () => {
    const { pi, runId, timers, pending } = limited();
    assert.equal(limitTimer(timers), undefined);
    await settle();
    assert.deepEqual(timers.activeTimers().map((timer) => timer.ms), [LIMIT_MS]);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("arms no time limit timer when the spawn is refused", async () => {
    const pi = createFakePi();
    const timers = createTimerSpy();
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => ({ success: false, error: { code: "invalid_params", message: "no" } }));
    await createLauncher(pi, { timers }).launch(limitedStage, fakeContext());
    assert.equal(limitTimer(timers), undefined);
  });

  test("reports a blocked timeout check and stops its own run when a 20 ms limit passes", async () => {
    const { pi, runId, pending } = launching({ stage: { ...STAGE, timeLimitMs: 20 } });
    pi.answer("stop", () => acknowledged);
    assert.deepEqual(await pending, blockedBy("timeout", "no result within 20 ms; stop was acknowledged"));
    const stops = stopRequests(pi);
    assert.equal(stops.length, 1);
    assert.equal(stops[0].version, 1);
    assert.deepEqual(stops[0].params, { runId });
  });

  test("sends stop only after the limit passes, and after the spawn", async () => {
    const { pi, timers, pending } = limited({ stopReply: acknowledged });
    await settle();
    assert.deepEqual(stopRequests(pi), []);
    timers.fire(limitTimer(timers));
    await pending;
    assert.deepEqual(requestMethods(pi), ["ping", "spawn", "stop"]);
  });

  test("stops only the run that passed its limit while another run is active", async () => {
    const pi = createFakePi();
    const runIds = ["run-1", "run-2"];
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => ({ success: true, data: { details: { runId: runIds.shift() } } }));
    pi.answer("stop", () => acknowledged);
    const launcher = createLauncher(pi);
    const expiring = resultOf(launcher.launch({ ...STAGE, timeLimitMs: 20 }, fakeContext()));
    const waiting = resultOf(launcher.launch(STAGE, fakeContext()));
    assert.equal((await expiring).checks[0].name, "timeout");
    assert.deepEqual(stopRequests(pi).map((request) => request.params), [{ runId: "run-1" }]);
    assert.equal(await isPending(waiting), true);
    pi.events.emit(COMPLETE_CHANNEL, completed("run-2", { verdict: "second" }));
    assert.equal((await waiting).verdict, "second");
    assert.equal(stopRequests(pi).length, 1);
  });

  test("says that the stop was acknowledged when the reply succeeds", async () => {
    const { timers, pending } = limited({ stopReply: acknowledged });
    await settle();
    timers.fire(limitTimer(timers));
    assert.deepEqual(await pending, blockedBy("timeout", `no result within ${LIMIT_MS} ms; stop was acknowledged`));
  });

  test("says that the stop was not acknowledged when the reply is a refusal", async () => {
    const { timers, pending } = limited({ stopReply: refused });
    await settle();
    timers.fire(limitTimer(timers));
    assert.deepEqual(await pending, blockedBy("timeout", `no result within ${LIMIT_MS} ms; stop was not acknowledged`));
  });

  test("waits stopTimeoutMs for the stop reply, then says that it was not acknowledged", async () => {
    const { timers, pending } = limited({ options: { stopTimeoutMs: 4321 } });
    await settle();
    timers.fire(limitTimer(timers));
    assert.equal(await isPending(pending), true);
    const stopTimer = timers.activeTimers().find((timer) => timer.ms === 4321);
    assert.notEqual(stopTimer, undefined);
    timers.fire(stopTimer);
    assert.deepEqual(await pending, blockedBy("timeout", `no result within ${LIMIT_MS} ms; stop was not acknowledged`));
  });

  test("reports the timeout even when the run completes while the stop is pending", async () => {
    const { pi, runId, timers, pending } = limited();
    await settle();
    timers.fire(limitTimer(timers));
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, { verdict: "late" }));
    timers.fire(stopTimer(timers));
    assert.deepEqual(await pending, blockedBy("timeout", `no result within ${LIMIT_MS} ms; stop was not acknowledged`));
  });

  test("sends no stop and clears the limit timer when the run completes in time", async () => {
    const { pi, runId, timers, pending } = limited({ stopReply: acknowledged });
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, { verdict: "ok" }));
    assert.equal((await pending).verdict, "ok");
    assert.deepEqual(stopRequests(pi), []);
    assert.deepEqual(timers.activeTimers(), []);
  });

  test("leaves no timer but the reservation release, completion entry or extra listener after a timeout", async () => {
    const { pi, launcher, timers, handlersAtLoad, pending } = limited({ stopReply: acknowledged });
    await settle();
    timers.fire(limitTimer(timers));
    await pending;
    assert.deepEqual(timers.activeTimers().map((timer) => timer.ms), [DEFAULT_RELEASE_MS]);
    assert.deepEqual(launcher.awaitedRunIds(), []);
    assert.equal(pi.totalListenerCount(), 1);
    assert.equal(pi.totalHandlerCount(), handlersAtLoad);
  });

  test("leaves no timer but the reservation release, completion entry or extra listener after a timeout without a stop reply", async () => {
    const { pi, launcher, timers, handlersAtLoad, pending } = limited();
    await settle();
    timers.fire(limitTimer(timers));
    await settle();
    timers.fire(stopTimer(timers));
    await pending;
    assert.deepEqual(timers.activeTimers().map((timer) => timer.ms), [DEFAULT_RELEASE_MS]);
    assert.deepEqual(launcher.awaitedRunIds(), []);
    assert.equal(pi.totalListenerCount(), 1);
    assert.equal(pi.totalHandlerCount(), handlersAtLoad);
  });

  test("ignores the completion of a run that already timed out", async () => {
    const { pi, runId, launcher, timers, pending } = limited({ stopReply: acknowledged });
    await settle();
    timers.fire(limitTimer(timers));
    const result = await pending;
    pi.events.emit(COMPLETE_CHANNEL, { runId, success: false, state: "stopped" });
    assert.equal(result.checks[0].name, "timeout");
    assert.deepEqual(launcher.awaitedRunIds(), []);
  });

  test("leaves no timer of the global timers pending after a run completes in time", async () => {
    const countTimeouts = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
    const before = countTimeouts();
    const { pi, runId, pending } = launching();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
    assert.equal(countTimeouts(), before);
  });
});

describe("launch idle-wake reservation", () => {
  const RESERVATIONS_KEY = Symbol.for("pi.idle-wake.v1");
  const DEFAULT_RELEASE_MS = 2000;
  const LIMIT_MS = 777;
  const reservationOf = (ctx) => globalThis[RESERVATIONS_KEY]?.get(ctx.sessionManager);
  const sentAtOf = (ctx) => reservationOf(ctx)?.sentAt;
  const childOf = (parentWorkflowRunId, runId = "child-1") => ({
    runId,
    parentWorkflowRunId,
    success: true,
    state: "complete",
  });
  const releaseTimer = (timers, ms = DEFAULT_RELEASE_MS) => timers.timers.find((timer) => timer.ms === ms);

  function reserving({ stage = STAGE, options } = {}) {
    const timers = createTimerSpy();
    const run = launching({ stage, options: { timers, ...options } });
    return { ...run, timers };
  }

  async function withSharedReservations(shared, body) {
    const hadShared = Object.hasOwn(globalThis, RESERVATIONS_KEY);
    const original = globalThis[RESERVATIONS_KEY];
    if (shared === undefined) delete globalThis[RESERVATIONS_KEY];
    else globalThis[RESERVATIONS_KEY] = shared;
    try {
      await body();
    } finally {
      if (hadShared) globalThis[RESERVATIONS_KEY] = original;
      else delete globalThis[RESERVATIONS_KEY];
    }
  }

  test("takes the reservation of the session when a child of its run completes", async () => {
    const { pi, ctx, runId, pending } = reserving();
    await settle();
    const before = Date.now();
    pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
    const after = Date.now();
    const reservation = reservationOf(ctx);
    assert.equal(reservation.sessionId, ctx.sessionManager.getSessionId());
    assert.equal(typeof reservation.sentAt, "number");
    assert.ok(reservation.sentAt >= before && reservation.sentAt <= after);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("takes no reservation before a child completes, nor when its own run completes", async () => {
    const { pi, ctx, runId, pending } = reserving();
    await settle();
    assert.equal(sentAtOf(ctx), undefined);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, { verdict: "ok" }));
    await pending;
    assert.equal(sentAtOf(ctx), undefined);
  });

  test("takes no reservation when the child of another run completes", async () => {
    const { pi, ctx, runId, timers, pending } = reserving();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, childOf("another-run"));
    pi.events.emit(COMPLETE_CHANNEL, { runId: "background-1", success: true, state: "complete" });
    pi.events.emit(COMPLETE_CHANNEL, childOf(undefined, "child-2"));
    assert.equal(sentAtOf(ctx), undefined);
    assert.equal(releaseTimer(timers), undefined);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("takes the reservation for a child of its run after the command ended", async () => {
    const { pi, ctx, runId, pending } = reserving();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, { verdict: "ok" }));
    await pending;
    assert.equal(sentAtOf(ctx), undefined);
    pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
    assert.equal(typeof sentAtOf(ctx), "number");
  });

  test("takes the reservation for a child of its run after a timeout", async () => {
    const { pi, ctx, runId, timers, pending } = reserving({ stage: { ...STAGE, timeLimitMs: LIMIT_MS } });
    pi.answer("stop", () => ({ success: true, data: {} }));
    await settle();
    timers.fire(timers.timers.find((timer) => timer.ms === LIMIT_MS));
    await pending;
    timers.fire(releaseTimer(timers));
    assert.equal(sentAtOf(ctx), undefined);
    pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
    assert.equal(typeof sentAtOf(ctx), "number");
  });

  test("takes the reservation just before it sends stop", async () => {
    const { pi, ctx, timers, pending } = reserving({ stage: { ...STAGE, timeLimitMs: LIMIT_MS } });
    let sentAtWhenStopWasSent;
    pi.answer("stop", () => {
      sentAtWhenStopWasSent = sentAtOf(ctx);
      return { success: true, data: {} };
    });
    await settle();
    assert.equal(sentAtOf(ctx), undefined);
    timers.fire(timers.timers.find((timer) => timer.ms === LIMIT_MS));
    await pending;
    assert.equal(typeof sentAtWhenStopWasSent, "number");
    assert.equal(reservationOf(ctx).sessionId, ctx.sessionManager.getSessionId());
  });

  test("arms an unreferenced timer of releaseMs that clears its reservation", async () => {
    const { pi, ctx, runId, timers, pending } = reserving({ options: { releaseMs: 4321 } });
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
    const timer = releaseTimer(timers, 4321);
    assert.notEqual(timer, undefined);
    assert.equal(timer.unrefCalled, true);
    assert.equal(typeof sentAtOf(ctx), "number");
    timers.fire(timer);
    assert.equal(sentAtOf(ctx), undefined);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("keeps a reservation that changed before its release timer fires", async () => {
    const { pi, ctx, runId, timers, pending } = reserving();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
    reservationOf(ctx).sentAt = 42;
    timers.fire(releaseTimer(timers));
    assert.equal(sentAtOf(ctx), 42);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("clears its reservation after releaseMs with the global timers", async () => {
    const { pi, ctx, runId, pending } = launching({ options: { releaseMs: 20 } });
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
    assert.equal(typeof sentAtOf(ctx), "number");
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(sentAtOf(ctx), undefined);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("registers one agent_start handler at load, which releases its reservation at once", async () => {
    const { pi, ctx, runId, pending } = reserving();
    assert.equal(pi.handlers.get("agent_start").length, 1);
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
    assert.equal(typeof sentAtOf(ctx), "number");
    pi.handlers.get("agent_start")[0]();
    assert.equal(sentAtOf(ctx), undefined);
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("lets a run start before any reservation without error", () => {
    const pi = createFakePi();
    createLauncher(pi);
    assert.doesNotThrow(() => pi.handlers.get("agent_start")[0]());
  });

  test("keeps the reservation that another extension holds for the same session", async () => {
    const { pi, ctx, runId, pending } = reserving();
    const shared = { sessionId: ctx.sessionManager.getSessionId(), owner: "another extension" };
    await withSharedReservations(new WeakMap(), async () => {
      globalThis[RESERVATIONS_KEY].set(ctx.sessionManager, shared);
      await settle();
      pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
      assert.equal(reservationOf(ctx), shared);
      assert.equal(shared.owner, "another extension");
      assert.equal(typeof shared.sentAt, "number");
    });
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("replaces a reservation that belongs to another session id", async () => {
    const { pi, ctx, runId, pending } = reserving();
    const stale = { sessionId: "an earlier session", sentAt: 1 };
    await withSharedReservations(new WeakMap([[ctx.sessionManager, stale]]), async () => {
      await settle();
      pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
      assert.notEqual(reservationOf(ctx), stale);
      assert.equal(reservationOf(ctx).sessionId, ctx.sessionManager.getSessionId());
      assert.equal(typeof sentAtOf(ctx), "number");
      assert.equal(stale.sentAt, 1);
    });
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  });

  test("creates the shared reservation map when no extension has made it", async () => {
    await withSharedReservations(undefined, async () => {
      const { pi, ctx, runId, pending } = reserving();
      await settle();
      pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
      assert.ok(globalThis[RESERVATIONS_KEY] instanceof WeakMap);
      assert.equal(typeof sentAtOf(ctx), "number");
      pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
      await pending;
    });
  });

  test("uses the shared reservation map that another extension made", async () => {
    const shared = new WeakMap();
    await withSharedReservations(shared, async () => {
      const { pi, ctx, runId, pending } = reserving();
      await settle();
      pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
      assert.equal(globalThis[RESERVATIONS_KEY], shared);
      assert.equal(typeof shared.get(ctx.sessionManager).sentAt, "number");
      pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
      await pending;
    });
  });

  test("reserves for the session manager of the latest launch only", async () => {
    const pi = createFakePi();
    const runIds = ["run-1", "run-2"];
    pi.answer("ping", () => ({ success: true, data: {} }));
    pi.answer("spawn", () => ({ success: true, data: { details: { runId: runIds.shift() } } }));
    const launcher = createLauncher(pi);
    const first = fakeContext();
    const second = fakeContext();
    const firstPending = launcher.launch(STAGE, first);
    await settle();
    const secondPending = launcher.launch(STAGE, second);
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, childOf("run-1"));
    assert.equal(sentAtOf(first), undefined);
    assert.equal(typeof sentAtOf(second), "number");
    pi.events.emit(COMPLETE_CHANNEL, completed("run-1", {}));
    pi.events.emit(COMPLETE_CHANNEL, completed("run-2", {}));
    await Promise.all([firstPending, secondPending]);
  });

  test("leaves no timer but the release timer, and no extra listener, after a child and its run completed", async () => {
    const { pi, ctx, runId, launcher, timers, handlersAtLoad, pending } = reserving();
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, childOf(runId));
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
    assert.deepEqual(timers.activeTimers().map((timer) => timer.ms), [DEFAULT_RELEASE_MS]);
    assert.deepEqual(launcher.awaitedRunIds(), []);
    assert.equal(pi.totalListenerCount(), 1);
    assert.equal(pi.totalHandlerCount(), handlersAtLoad);
    assert.equal(typeof sentAtOf(ctx), "number");
  });
});

describe("launch own run notices", () => {
  const LIMIT_MS = 888;
  const userMessage = { role: "user", content: "hello" };
  const assistantMessage = { role: "assistant", content: [{ type: "text", text: "hi" }] };
  const noticeOf = (...runIds) => ({
    role: "custom",
    customType: "subagent-notify",
    content: "Background task completed: **stage**",
    display: false,
    details: { runs: runIds.map((runId) => ({ id: `async-${runId}`, runId, source: "async" })) },
  });
  const childNoticeOf = (workflowRunId, content) => ({
    role: "custom",
    customType: "subagent-incremental-child-notify",
    content:
      content ??
      ["Workflow child completed: **doctor**", `Workflow run: ${workflowRunId}`, "Child run: child-9", "Status: workflow finished"].join("\n"),
    display: false,
    details: { childKey: "doctor", outcome: "completed" },
  });
  const contextOf = (pi, messages) => pi.handlers.get("context")[0]({ messages });
  const startTurn = (pi, ctx, event) => pi.handlers.get("before_agent_start")[0](event, ctx);

  async function started(options) {
    const run = launching(options);
    await settle();
    return run;
  }

  async function finish({ pi, runId, pending }) {
    pi.events.emit(COMPLETE_CHANNEL, completed(runId, {}));
    await pending;
  }

  describe("context", () => {
    test("registers one context handler and one before_agent_start handler at load, and no listener beyond the completion one", () => {
      const pi = createFakePi();
      createLauncher(pi);
      assert.equal(pi.handlers.get("context").length, 1);
      assert.equal(pi.handlers.get("before_agent_start").length, 1);
      assert.equal(pi.totalListenerCount(), 1);
    });

    test("returns the messages without a subagent-notify whose runs are all own", async () => {
      const run = await started();
      const own = noticeOf(run.runId);
      assert.deepEqual(contextOf(run.pi, [userMessage, own, assistantMessage]), {
        messages: [userMessage, assistantMessage],
      });
      await finish(run);
    });

    test("drops a grouped subagent-notify whose runs are all own, from two launches", async () => {
      const pi = createFakePi();
      const runIds = ["run-1", "run-2"];
      pi.answer("ping", () => ({ success: true, data: {} }));
      pi.answer("spawn", () => ({ success: true, data: { details: { runId: runIds.shift() } } }));
      const launcher = createLauncher(pi);
      const firstPending = launcher.launch(STAGE, fakeContext());
      const secondPending = launcher.launch(STAGE, fakeContext());
      await settle();
      assert.deepEqual(contextOf(pi, [noticeOf("run-1", "run-2"), userMessage]), { messages: [userMessage] });
      pi.events.emit(COMPLETE_CHANNEL, completed("run-1", {}));
      pi.events.emit(COMPLETE_CHANNEL, completed("run-2", {}));
      await Promise.all([firstPending, secondPending]);
    });

    test("keeps a grouped subagent-notify that also reports another run", async () => {
      const run = await started();
      const grouped = noticeOf(run.runId, "another-run");
      assert.equal(contextOf(run.pi, [userMessage, grouped]), undefined);
      assert.equal(contextOf(run.pi, [noticeOf("another-run", run.runId)]), undefined);
      await finish(run);
    });

    test("keeps a subagent-notify of another run", async () => {
      const run = await started();
      assert.equal(contextOf(run.pi, [userMessage, noticeOf("another-run")]), undefined);
      await finish(run);
    });

    test("keeps a subagent-notify with no runs, no run id or no details", async () => {
      const run = await started();
      const noRuns = { ...noticeOf(), details: { runs: [] } };
      const noRunId = { ...noticeOf(), details: { runs: [{ id: "async-1" }] } };
      const noDetails = { ...noticeOf(), details: undefined };
      const runsNotAList = { ...noticeOf(), details: { runs: run.runId } };
      assert.equal(contextOf(run.pi, [noRuns, noRunId, noDetails, runsNotAList]), undefined);
      await finish(run);
    });

    test("keeps a custom message of another type, and user and assistant messages, that name an own run", async () => {
      const run = await started();
      const named = [
        { ...noticeOf(run.runId), customType: "my-extension" },
        { role: "user", content: `what happened to ${run.runId}?` },
        { role: "assistant", content: [{ type: "text", text: `Workflow run: ${run.runId}` }] },
        { ...childNoticeOf(run.runId), customType: "my-extension" },
      ];
      assert.equal(contextOf(run.pi, named), undefined);
      await finish(run);
    });

    test("drops a child notice whose Workflow run line names an own run", async () => {
      const run = await started();
      assert.deepEqual(contextOf(run.pi, [userMessage, childNoticeOf(run.runId), assistantMessage]), {
        messages: [userMessage, assistantMessage],
      });
      await finish(run);
    });

    test("drops a child notice whose text is a list of text blocks", async () => {
      const run = await started();
      const blocks = [
        { type: "text", text: "Workflow child failed: **doctor**" },
        { type: "image", data: "", mimeType: "image/png" },
        { type: "text", text: `Workflow run: ${run.runId}\nStatus: workflow finished` },
      ];
      assert.deepEqual(contextOf(run.pi, [childNoticeOf(run.runId, blocks)]), { messages: [] });
      await finish(run);
    });

    test("drops a child notice whose Workflow run line follows other lines", async () => {
      const run = await started();
      const lines = ["Workflow child failed: **doctor**", "Error: the run failed", `Workflow run: ${run.runId}`, "Status: workflow finished"];
      assert.deepEqual(contextOf(run.pi, [childNoticeOf(undefined, lines.join("\n"))]), { messages: [] });
      await finish(run);
    });

    test("keeps a child notice whose first Workflow run line names another run", async () => {
      const run = await started();
      const lines = ["Workflow child completed: **doctor**", "Workflow run: another-run", `Workflow run: ${run.runId}`];
      assert.equal(contextOf(run.pi, [childNoticeOf(undefined, lines.join("\n"))]), undefined);
      await finish(run);
    });

    test("keeps a child notice of another run, even when another line names an own run", async () => {
      const run = await started();
      const foreign = childNoticeOf("another-run");
      const namesOwnElsewhere = childNoticeOf(
        undefined,
        ["Workflow child completed: **doctor**", "Workflow run: another-run", `Child run: ${run.runId}`, `Output: ${run.runId}`].join("\n"),
      );
      assert.equal(contextOf(run.pi, [foreign, namesOwnElsewhere]), undefined);
      await finish(run);
    });

    test("keeps a child notice with no Workflow run line or no readable text", async () => {
      const run = await started();
      const noLine = childNoticeOf(undefined, `Workflow child completed: **doctor**\nChild run: ${run.runId}`);
      const noText = childNoticeOf(undefined, undefined);
      noText.content = undefined;
      const numberText = childNoticeOf(undefined, undefined);
      numberText.content = 42;
      assert.equal(contextOf(run.pi, [noLine, noText, numberText]), undefined);
      await finish(run);
    });

    test("returns nothing, and keeps the list as it was, when no message is own", async () => {
      const run = await started();
      const messages = [userMessage, noticeOf("another-run"), assistantMessage];
      const snapshot = structuredClone(messages);
      assert.equal(contextOf(run.pi, messages), undefined);
      assert.deepEqual(messages, snapshot);
      await finish(run);
    });

    test("leaves the list it was given as it was when it drops a notice", async () => {
      const run = await started();
      const messages = [userMessage, noticeOf(run.runId)];
      const snapshot = structuredClone(messages);
      contextOf(run.pi, messages);
      assert.deepEqual(messages, snapshot);
      await finish(run);
    });

    test("keeps every notice before the launcher has spawned a run", () => {
      const pi = createFakePi();
      createLauncher(pi);
      assert.equal(contextOf(pi, [noticeOf("run-1"), childNoticeOf("run-1")]), undefined);
    });

    test("keeps every notice when the spawn is refused", async () => {
      const pi = createFakePi();
      pi.answer("ping", () => ({ success: true, data: {} }));
      pi.answer("spawn", () => ({ success: false, error: { code: "invalid", message: "no" } }));
      await createLauncher(pi).launch(STAGE, fakeContext());
      assert.equal(contextOf(pi, [noticeOf("run-1"), childNoticeOf("run-1")]), undefined);
    });

    test("drops the notices of a run after its command ended", async () => {
      const run = await started();
      await finish(run);
      assert.deepEqual(contextOf(run.pi, [userMessage, noticeOf(run.runId), childNoticeOf(run.runId)]), {
        messages: [userMessage],
      });
    });

    test("drops the notices of a run after its command timed out", async () => {
      const timers = createTimerSpy();
      const run = launching({ stage: { ...STAGE, timeLimitMs: LIMIT_MS }, options: { timers } });
      run.pi.answer("stop", () => ({ success: true, data: {} }));
      await settle();
      timers.fire(timers.timers.find((timer) => timer.ms === LIMIT_MS));
      await run.pending;
      assert.deepEqual(contextOf(run.pi, [noticeOf(run.runId), childNoticeOf(run.runId)]), { messages: [] });
    });
  });

  describe("turns", () => {
    test("aborts the turn that a subagent-notify of an own run starts", async () => {
      const run = await started();
      startTurn(run.pi, run.ctx, { messageType: "custom", message: noticeOf(run.runId) });
      assert.equal(run.ctx.abortCount, 1);
      await finish(run);
    });

    test("aborts the turn that a child notice of an own run starts", async () => {
      const run = await started();
      startTurn(run.pi, run.ctx, { messageType: "custom", message: childNoticeOf(run.runId) });
      assert.equal(run.ctx.abortCount, 1);
      await finish(run);
    });

    test("aborts the turn of an own notice after the command ended", async () => {
      const run = await started();
      await finish(run);
      startTurn(run.pi, run.ctx, { messageType: "custom", message: noticeOf(run.runId) });
      assert.equal(run.ctx.abortCount, 1);
    });

    test("aborts no turn that a user prompt starts, even when it names an own run", async () => {
      const run = await started();
      startTurn(run.pi, run.ctx, { messageType: "user", prompt: `Workflow run: ${run.runId}`, message: noticeOf(run.runId) });
      startTurn(run.pi, run.ctx, { messageType: "user", prompt: "hello" });
      assert.equal(run.ctx.abortCount, 0);
      await finish(run);
    });

    test("aborts no turn that a grouped notice with another run starts", async () => {
      const run = await started();
      startTurn(run.pi, run.ctx, { messageType: "custom", message: noticeOf(run.runId, "another-run") });
      assert.equal(run.ctx.abortCount, 0);
      await finish(run);
    });

    test("aborts no turn that a notice of another run starts", async () => {
      const run = await started();
      startTurn(run.pi, run.ctx, { messageType: "custom", message: noticeOf("another-run") });
      startTurn(run.pi, run.ctx, { messageType: "custom", message: childNoticeOf("another-run") });
      assert.equal(run.ctx.abortCount, 0);
      await finish(run);
    });

    test("aborts no turn that a custom message of another type starts", async () => {
      const run = await started();
      startTurn(run.pi, run.ctx, { messageType: "custom", message: { ...noticeOf(run.runId), customType: "my-extension" } });
      startTurn(run.pi, run.ctx, { messageType: "custom", message: undefined });
      assert.equal(run.ctx.abortCount, 0);
      await finish(run);
    });

    test("aborts nothing before the launcher has spawned a run", () => {
      const pi = createFakePi();
      createLauncher(pi);
      const ctx = fakeContext();
      startTurn(pi, ctx, { messageType: "custom", message: noticeOf("run-1") });
      assert.equal(ctx.abortCount, 0);
    });
  });

  describe("after session_start", () => {
    const resultEntry = (runId) => customEntry(RESULT_ENTRY_TYPE, { ...blockedBy("run", "workflow ended with state failed"), runId });
    const reservationOf = (ctx) => globalThis[Symbol.for("pi.idle-wake.v1")]?.get(ctx.sessionManager);

    function reloaded(entries, options) {
      const pi = createFakePi();
      const launcher = createLauncher(pi, options);
      const ctx = fakeContext({ entries });
      const start = (context = ctx) => pi.handlers.get("session_start")[0]({ type: "session_start", reason: "reload" }, context);
      return { pi, launcher, ctx, start };
    }

    test("registers one session_start handler at load, and no listener beyond the completion one", () => {
      const { pi } = reloaded([]);
      assert.equal(pi.handlers.get("session_start").length, 1);
      assert.equal(pi.totalListenerCount(), 1);
    });

    test("drops the notice of a run that a result entry names, and no earlier", () => {
      const { pi, start } = reloaded([resultEntry("run-old")]);
      const messages = [userMessage, noticeOf("run-old")];
      assert.equal(contextOf(pi, messages), undefined);
      start();
      assert.deepEqual(contextOf(pi, messages), { messages: [userMessage] });
    });

    test("drops the child notice of a run that a result entry names", () => {
      const { pi, start } = reloaded([resultEntry("run-old")]);
      start();
      assert.deepEqual(contextOf(pi, [childNoticeOf("run-old"), userMessage]), { messages: [userMessage] });
    });

    test("aborts the turn that a notice of a run named by a result entry starts", () => {
      const { pi, ctx, start } = reloaded([resultEntry("run-old")]);
      start();
      startTurn(pi, ctx, { messageType: "custom", message: noticeOf("run-old") });
      startTurn(pi, ctx, { messageType: "custom", message: childNoticeOf("run-old") });
      assert.equal(ctx.abortCount, 2);
    });

    test("restores the run id of every result entry", () => {
      const { pi, start } = reloaded([resultEntry("run-a"), customEntry("other", {}), resultEntry("run-b")]);
      start();
      assert.deepEqual(contextOf(pi, [noticeOf("run-a", "run-b"), userMessage]), { messages: [userMessage] });
    });

    test("keeps a notice of a run that no result entry names", () => {
      const { pi, start } = reloaded([resultEntry("run-old")]);
      start();
      assert.equal(contextOf(pi, [noticeOf("run-new"), childNoticeOf("run-new")]), undefined);
      assert.equal(contextOf(pi, [noticeOf("run-old", "run-new")]), undefined);
    });

    test("aborts no turn that a notice of a run no result entry names starts", () => {
      const { pi, ctx, start } = reloaded([resultEntry("run-old")]);
      start();
      startTurn(pi, ctx, { messageType: "custom", message: noticeOf("run-new") });
      assert.equal(ctx.abortCount, 0);
    });

    test("ignores a custom entry of another type that names a run", () => {
      const { pi, start } = reloaded([customEntry("my-extension", { runId: "run-old" })]);
      start();
      assert.equal(contextOf(pi, [noticeOf("run-old")]), undefined);
    });

    test("ignores an entry of another kind that has the result entry type", () => {
      const message = { type: "custom_message", customType: RESULT_ENTRY_TYPE, data: { runId: "run-old" } };
      const { pi, start } = reloaded([message]);
      start();
      assert.equal(contextOf(pi, [noticeOf("run-old")]), undefined);
    });

    test("restores no run from a result entry without a usable run id", () => {
      const unusable = [
        customEntry(RESULT_ENTRY_TYPE, blockedBy("pi-subagents", "pi-subagents is not installed")),
        resultEntry(""),
        resultEntry(7),
        resultEntry(null),
        customEntry(RESULT_ENTRY_TYPE, undefined),
        customEntry(RESULT_ENTRY_TYPE, null),
        undefined,
      ];
      const { pi, start } = reloaded(unusable);
      start();
      const notices = [noticeOf(undefined), noticeOf(""), noticeOf(7), noticeOf(null)];
      for (const notice of notices) assert.equal(contextOf(pi, [notice]), undefined);
    });

    test("restores nothing from a session with no entries", () => {
      const { pi, start } = reloaded([]);
      start();
      assert.equal(contextOf(pi, [userMessage, noticeOf("run-1")]), undefined);
    });

    test("keeps the runs it spawned when the session holds other result entries", async () => {
      const run = await started();
      run.pi.handlers.get("session_start")[0]({ type: "session_start", reason: "reload" }, fakeContext({ entries: [resultEntry("run-old")] }));
      assert.deepEqual(contextOf(run.pi, [noticeOf(run.runId, "run-old")]), { messages: [] });
      await finish(run);
    });

    test("takes the reservation of the session when a child of a restored run completes", () => {
      const timers = createTimerSpy();
      const { pi, ctx, start } = reloaded([resultEntry("run-old")], { timers });
      start();
      pi.events.emit(COMPLETE_CHANNEL, { runId: "child-1", parentWorkflowRunId: "run-old", success: true, state: "complete" });
      const reservation = reservationOf(ctx);
      assert.equal(reservation.sessionId, ctx.sessionManager.getSessionId());
      assert.equal(typeof reservation.sentAt, "number");
      assert.equal(timers.timers.filter((timer) => timer.ms === 2000).length, 1);
    });

    test("takes no reservation when a child of a run that no result entry names completes", () => {
      const { pi, ctx, start } = reloaded([resultEntry("run-old")], { timers: createTimerSpy() });
      start();
      pi.events.emit(COMPLETE_CHANNEL, { runId: "child-1", parentWorkflowRunId: "run-new", success: true, state: "complete" });
      assert.equal(reservationOf(ctx), undefined);
    });

    test("reserves on the session manager of the latest session_start", async () => {
      const run = await started({ options: { timers: createTimerSpy() } });
      const next = fakeContext({ entries: [] });
      run.pi.handlers.get("session_start")[0]({ type: "session_start", reason: "resume" }, next);
      run.pi.events.emit(COMPLETE_CHANNEL, { runId: "child-1", parentWorkflowRunId: run.runId, success: true, state: "complete" });
      assert.equal(typeof reservationOf(next)?.sentAt, "number");
      assert.equal(reservationOf(run.ctx), undefined);
      await finish(run);
    });
  });
});
