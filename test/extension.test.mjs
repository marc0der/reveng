import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { describe, test } from "node:test";
import reveng from "../extensions/index.js";
import { PACKAGE_ROOT, SCRIPTS_DIR, WORKFLOWS_DIR } from "../extensions/paths.js";
import { RESULT_ENTRY_TYPE } from "../extensions/report.js";
import { STAGES } from "../extensions/stages.js";
import { createFakePi, customEntry, fakeContext } from "./lib/fake-pi.mjs";

const COMPLETE_CHANNEL = "subagent:async-complete";

const VERDICT = {
  verdict: "warn",
  checks: [{ name: "manifest", status: "warn", detail: "no reveng.yaml; run /skill:reveng-init" }],
};

const settle = () => new Promise((resolve) => setImmediate(resolve));

function loaded() {
  const pi = createFakePi();
  pi.answer("ping", () => ({ success: true, data: {} }));
  pi.answer("spawn", () => ({ success: true, data: { details: { runId: "run-doctor" } } }));
  reveng(pi);
  return pi;
}

const completed = (value) => ({ runId: "run-doctor", success: true, state: "complete", workflow: { value } });

async function captureStderr(run) {
  const writes = [];
  const original = process.stderr.write;
  process.stderr.write = (chunk) => writes.push(String(chunk));
  try {
    await run();
  } finally {
    process.stderr.write = original;
  }
  return writes;
}

describe("STAGES", () => {
  const doctor = STAGES.find((stage) => stage.command === "reveng-doctor");

  test("holds the reveng-doctor stage", () => {
    assert.ok(doctor);
    assert.equal(doctor.workflow, "reveng-doctor.js");
  });

  test("names a workflow file that exists under the workflows directory", () => {
    for (const stage of STAGES) assert.ok(existsSync(join(WORKFLOWS_DIR, stage.workflow)), stage.command);
  });

  test("sets a time limit of 2 minutes for the doctor", () => {
    assert.equal(doctor.timeLimitMs, 120000);
  });

  test("describes every stage in words", () => {
    for (const stage of STAGES) assert.match(stage.description, /\S/, stage.command);
  });

  test("gives the doctor workflow the scripts, packageRoot and workspace paths and nothing else", () => {
    const paths = { packageRoot: "/opt/reveng", scripts: "/opt/reveng/scripts", workspace: "/work/space" };
    assert.deepEqual(doctor.args({ ...paths, extra: "/ignored" }), {
      scripts: "/opt/reveng/scripts",
      packageRoot: "/opt/reveng",
      workspace: "/work/space",
    });
  });
});

describe("extension commands", () => {
  test("registers the reveng-doctor command with a description and a handler", () => {
    const pi = loaded();
    const command = pi.commands.get("reveng-doctor");
    assert.equal(command.description, STAGES[0].description);
    assert.equal(typeof command.handler, "function");
  });

  test("registers one command for each stage and no other", () => {
    assert.deepEqual([...loaded().commands.keys()], STAGES.map((stage) => stage.command));
  });

  test("creates the launcher once at load, with one completion listener", async () => {
    const pi = loaded();
    assert.equal(pi.listenerCount(COMPLETE_CHANNEL), 1);
    const handlersAtLoad = pi.totalHandlerCount();
    const run = pi.commands.get("reveng-doctor").handler("", fakeContext());
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed(VERDICT));
    await run;
    assert.equal(pi.listenerCount(COMPLETE_CHANNEL), 1);
    assert.equal(pi.totalHandlerCount(), handlersAtLoad);
  });
});

describe("reveng-doctor command", () => {
  test("starts the doctor workflow at the workspace with the stage args", async () => {
    const pi = loaded();
    const ctx = fakeContext();
    const run = pi.commands.get("reveng-doctor").handler("", ctx);
    await settle();
    pi.events.emit(COMPLETE_CHANNEL, completed(VERDICT));
    await run;
    const spawns = pi.requests.filter((request) => request.method === "spawn");
    assert.equal(spawns.length, 1);
    assert.deepEqual(spawns[0].params, {
      workflow: join(WORKFLOWS_DIR, "reveng-doctor.js"),
      cwd: ctx.cwd,
      args: { scripts: SCRIPTS_DIR, packageRoot: PACKAGE_ROOT, workspace: ctx.cwd },
      control: { enabled: false },
    });
    assert.ok(isAbsolute(spawns[0].params.workflow));
  });

  test("reports nothing until the run completes, then reports its result and run id as an entry", async () => {
    const pi = loaded();
    const run = pi.commands.get("reveng-doctor").handler("", fakeContext({ hasUI: true }));
    await settle();
    assert.deepEqual(pi.entries, []);
    pi.events.emit(COMPLETE_CHANNEL, completed(VERDICT));
    await run;
    assert.deepEqual(pi.entries, [{ type: RESULT_ENTRY_TYPE, data: { ...VERDICT, runId: "run-doctor" } }]);
  });

  test("lets a newly loaded extension drop the notices of the run that the entry names", async () => {
    const first = loaded();
    const run = first.commands.get("reveng-doctor").handler("", fakeContext({ hasUI: true }));
    await settle();
    first.events.emit(COMPLETE_CHANNEL, completed(VERDICT));
    await run;
    const entries = first.entries.map(({ type, data }) => customEntry(type, data));
    const second = loaded();
    second.handlers.get("session_start")[0]({ type: "session_start", reason: "reload" }, fakeContext({ entries }));
    const notice = (runId) => ({ role: "custom", customType: "subagent-notify", details: { runs: [{ runId }] } });
    assert.deepEqual(second.handlers.get("context")[0]({ messages: [notice("run-doctor")] }), { messages: [] });
    assert.equal(second.handlers.get("context")[0]({ messages: [notice("run-other")] }), undefined);
  });

  test("reports a refused spawn as a blocked spawn check", async () => {
    const pi = loaded();
    pi.answer("spawn", () => ({ success: false, error: { code: "busy", message: "a run is active" } }));
    await pi.commands.get("reveng-doctor").handler("", fakeContext({ hasUI: true }));
    assert.deepEqual(pi.entries, [
      {
        type: RESULT_ENTRY_TYPE,
        data: { verdict: "blocked", checks: [{ name: "spawn", status: "fail", detail: "busy: a run is active" }] },
      },
    ]);
  });

  test("without a UI, also writes the result as one stderr line", async () => {
    const pi = loaded();
    const stderr = await captureStderr(async () => {
      const run = pi.commands.get("reveng-doctor").handler("", fakeContext({ hasUI: false }));
      await settle();
      pi.events.emit(COMPLETE_CHANNEL, completed(VERDICT));
      await run;
    });
    assert.deepEqual(stderr, [`${JSON.stringify(VERDICT)}\n`]);
  });

  test("with a UI, writes nothing to stderr", async () => {
    const pi = loaded();
    const stderr = await captureStderr(async () => {
      const run = pi.commands.get("reveng-doctor").handler("", fakeContext({ hasUI: true }));
      await settle();
      pi.events.emit(COMPLETE_CHANNEL, completed(VERDICT));
      await run;
    });
    assert.deepEqual(stderr, []);
  });
});
