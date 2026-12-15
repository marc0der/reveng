import assert from "node:assert/strict";
import { describe, test } from "node:test";
import reveng from "../extensions/index.js";
import { RESULT_ENTRY_TYPE, renderResultEntry, reportResult } from "../extensions/report.js";
import { createFakePi } from "./lib/fake-pi.mjs";

const BLOCKED = {
  verdict: "blocked",
  checks: [
    { name: "package", status: "ok", detail: "0.3.0" },
    { name: "pi-subagents", status: "fail", detail: "pi-subagents is not installed" },
  ],
};

function captureStreams(run) {
  const writes = { stdout: [], stderr: [] };
  const original = { stdout: process.stdout.write, stderr: process.stderr.write };
  process.stdout.write = (chunk) => writes.stdout.push(String(chunk));
  process.stderr.write = (chunk) => writes.stderr.push(String(chunk));
  try {
    run();
  } finally {
    process.stdout.write = original.stdout;
    process.stderr.write = original.stderr;
  }
  return writes;
}

function report(hasUI, result, runId) {
  const pi = createFakePi();
  const writes = captureStreams(() => reportResult(pi, { hasUI }, result, runId));
  return { entries: pi.entries, ...writes };
}

function lines(data, width) {
  return renderResultEntry({ data }).render(width);
}

function checkOf(detail) {
  return { verdict: "ok", checks: [{ name: "x", status: "ok", detail }] };
}

describe("reportResult", () => {
  test("names the entry type reveng-result", () => {
    assert.equal(RESULT_ENTRY_TYPE, "reveng-result");
  });

  test("without a UI, appends one entry, writes one stderr line and no stdout", () => {
    const { entries, stdout, stderr } = report(false, BLOCKED);
    assert.deepEqual(entries, [{ type: RESULT_ENTRY_TYPE, data: BLOCKED }]);
    assert.deepEqual(stderr, [`${JSON.stringify(BLOCKED)}\n`]);
    assert.deepEqual(stdout, []);
  });

  test("with a UI, appends one entry and writes nothing to either stream", () => {
    const { entries, stdout, stderr } = report(true, BLOCKED);
    assert.deepEqual(entries, [{ type: RESULT_ENTRY_TYPE, data: BLOCKED }]);
    assert.deepEqual(stderr, []);
    assert.deepEqual(stdout, []);
  });

  test("with a run id, appends the result with that run id in its data", () => {
    for (const hasUI of [false, true]) {
      const { entries } = report(hasUI, BLOCKED, "run-1");
      assert.deepEqual(entries, [{ type: RESULT_ENTRY_TYPE, data: { ...BLOCKED, runId: "run-1" } }]);
    }
  });

  test("with a run id, writes the result alone to stderr", () => {
    const { stderr } = report(false, BLOCKED, "run-1");
    assert.deepEqual(stderr, [`${JSON.stringify(BLOCKED)}\n`]);
  });

  test("with a run id, leaves the result object unchanged", () => {
    const result = { ...BLOCKED };
    report(true, result, "run-1");
    assert.deepEqual(result, BLOCKED);
  });

  test("writes a result with a newline in a detail as one line of JSON", () => {
    const result = checkOf("first\nsecond");
    const { stderr } = report(false, result);
    assert.equal(stderr.length, 1);
    assert.deepEqual(stderr[0].split("\n"), [JSON.stringify(result), ""]);
    assert.deepEqual(JSON.parse(stderr[0]), result);
  });
});

describe("renderResultEntry", () => {
  test("renders the entry of a result with a run id as it renders the result", () => {
    assert.deepEqual(lines({ ...BLOCKED, runId: "run-1" }, 80), lines(BLOCKED, 80));
  });

  test("returns a component with render and an invalidate that changes nothing", () => {
    const component = renderResultEntry({ data: BLOCKED });
    const before = component.render(80);
    assert.equal(typeof component.render, "function");
    assert.equal(component.invalidate(), undefined);
    assert.deepEqual(component.render(80), before);
  });

  test("renders the verdict, then one line per check", () => {
    assert.deepEqual(lines(BLOCKED, 80), [
      "reveng: blocked",
      "  ok package: 0.3.0",
      "  fail pi-subagents: pi-subagents is not installed",
    ]);
  });

  test("renders a line for every check of a longer result", () => {
    const checks = ["a", "b", "c", "d"].map((name) => ({ name, status: "ok", detail: name }));
    assert.equal(lines({ verdict: "ok", checks }, 80).length, 5);
  });

  test("cuts every line to the width", () => {
    assert.deepEqual(lines(BLOCKED, 20), [
      "reveng: blocked",
      "  ok package: 0.3.0",
      "  fail pi-subagents:",
    ]);
  });

  test("keeps a line that is exactly as wide as the width", () => {
    assert.equal(lines(BLOCKED, 19)[1], "  ok package: 0.3.0");
    assert.equal(lines(BLOCKED, 18)[1], "  ok package: 0.3.");
  });

  test("renders empty lines at width 0", () => {
    assert.deepEqual(lines(BLOCKED, 0), ["", "", ""]);
  });

  test("collapses newlines, tabs and escapes in a detail to single spaces", () => {
    const rendered = lines(checkOf("first\nsecond\t\u001b[31mthird\r\n"), 80);
    assert.deepEqual(rendered, ["reveng: ok", "  ok x: first second [31mthird"]);
  });

  test("collapses runs of spaces and other white space in a detail to one space", () => {
    assert.equal(lines(checkOf("a  b c  d"), 80)[1], "  ok x: a b c d");
  });

  test("collapses control characters in the verdict, status and name", () => {
    const rendered = lines({ verdict: "blo\ncked", checks: [{ name: "a\tb", status: "f\u001bail" }] }, 80);
    assert.deepEqual(rendered, ["reveng: blo cked", "  f ail a b"]);
  });

  test("leaves a narrow non-ASCII character at one column", () => {
    assert.equal(lines(checkOf("été"), 11)[1], "  ok x: été");
  });

  test("counts a wide character as two columns", () => {
    assert.equal(lines(checkOf("日本語"), 10)[1], "  ok x: 日");
    assert.equal(lines(checkOf("日本語"), 11)[1], "  ok x: 日");
    assert.equal(lines(checkOf("日本語"), 12)[1], "  ok x: 日本");
  });

  test("counts the first character of the wide range as two columns and the one before it as one", () => {
    assert.equal(lines(checkOf("ჿჿჿ"), 11)[1], "  ok x: ჿჿჿ");
    assert.equal(lines(checkOf("ᄀᄀ"), 9)[1], "  ok x: ");
    assert.equal(lines(checkOf("ᄀᄀ"), 10)[1], "  ok x: ᄀ");
  });

  test("never splits a character outside the basic plane", () => {
    assert.equal(lines(checkOf("😀"), 9)[1], "  ok x: ");
    assert.equal(lines(checkOf("😀"), 10)[1], "  ok x: 😀");
  });

  test("leaves the colon out of a check without a detail", () => {
    const rendered = lines({ verdict: "ok", checks: [{ name: "workspace", status: "ok" }] }, 80);
    assert.deepEqual(rendered, ["reveng: ok", "  ok workspace"]);
  });

  test("leaves the colon out of a check whose detail is blank", () => {
    assert.deepEqual(lines(checkOf(" \n\t "), 80), ["reveng: ok", "  ok x"]);
  });

  test("renders an unknown verdict for an entry without data", () => {
    assert.deepEqual(renderResultEntry({}).render(80), ["reveng: unknown"]);
  });

  test("renders only the verdict when checks is not a list", () => {
    assert.deepEqual(lines({ verdict: "ok", checks: "none" }, 80), ["reveng: ok"]);
  });
});

describe("extension entry registration", () => {
  test("registers renderResultEntry for the result entry type", () => {
    const pi = createFakePi();
    reveng(pi);
    assert.deepEqual([...pi.renderers], [[RESULT_ENTRY_TYPE, renderResultEntry]]);
  });
});
