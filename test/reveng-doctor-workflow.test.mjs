import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const workflowFile = fileURLToPath(new URL("../workflows/reveng-doctor.js", import.meta.url));
const workflowSource = readFileSync(workflowFile, "utf8");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const workflow = new AsyncFunction("args", "runs", workflowSource);

const args = {
  scripts: "/opt/reveng/scripts",
  packageRoot: "/opt/reveng",
  workspace: "/work/space",
};

function stubRuns(outcome) {
  const calls = [];
  return {
    calls,
    run: async (key, params) => {
      calls.push({ key, params });
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
  };
}

function stepCheck(result) {
  assert.equal(result.verdict, "blocked");
  assert.equal(result.checks.length, 1);
  assert.equal(result.checks[0].name, "step");
  assert.equal(result.checks[0].status, "fail");
  return result.checks[0];
}

describe("reveng-doctor workflow", () => {
  test("returns a verdict output unchanged as the parsed object", async () => {
    const verdict = {
      verdict: "ok",
      checks: [{ name: "package", status: "ok", detail: "0.3.0" }],
    };
    const runs = stubRuns({ output: ` ${JSON.stringify(verdict)}\n` });

    assert.deepEqual(await workflow(args, runs), verdict);
  });

  test("turns a step error output into a blocked step check", async () => {
    const runs = stubRuns({ output: '{"error":"script failed"}' });

    const check = stepCheck(await workflow(args, runs));

    assert.equal(check.detail, '{"error":"script failed"}');
  });

  test("turns JSON output without a verdict into a blocked step check", async () => {
    const runs = stubRuns({ output: '{"checks":[]}' });

    const check = stepCheck(await workflow(args, runs));

    assert.equal(check.detail, '{"checks":[]}');
  });

  test("reports a plain text step output as the step check detail", async () => {
    const runs = stubRuns({ output: "Error: child crashed" });

    const check = stepCheck(await workflow(args, runs));

    assert.equal(check.detail, "Error: child crashed");
  });

  test("reports no step output for an empty output", async () => {
    const runs = stubRuns({ output: "" });

    const check = stepCheck(await workflow(args, runs));

    assert.equal(check.detail, "no step output");
  });

  test("reports the step error when the step result has no output", async () => {
    const runs = stubRuns({ error: "exit 1" });

    const check = stepCheck(await workflow(args, runs));

    assert.equal(check.detail, "exit 1");
  });

  test("reports the message of a rejected runs.run", async () => {
    const runs = stubRuns(new Error("child failed"));

    const check = stepCheck(await workflow(args, runs));

    assert.equal(check.detail, "child failed");
  });

  test("runs one doctor step on reveng-step with the doctor script and request", async () => {
    const runs = stubRuns({ output: '{"verdict":"ok","checks":[]}' });

    await workflow(args, runs);

    assert.equal(runs.calls.length, 1);
    const [{ key, params }] = runs.calls;
    assert.equal(key, "doctor");
    assert.equal(params.agent, "reveng-step");
    const task = JSON.parse(params.task);
    assert.ok(task.script.endsWith("/doctor.mjs"), task.script);
    assert.equal(task.script, "/opt/reveng/scripts/doctor.mjs");
    assert.deepEqual(task.request, args);
  });

  test("passes the task to reveng-step as one line", async () => {
    const runs = stubRuns({ output: '{"verdict":"ok","checks":[]}' });

    await workflow(args, runs);

    const [{ params }] = runs.calls;
    assert.ok(!params.task.includes("\n"), params.task);
  });
});
