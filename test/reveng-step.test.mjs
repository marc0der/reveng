import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "./lib/frontmatter.mjs";

const agentFile = fileURLToPath(new URL("../agents/reveng-step.md", import.meta.url));
const runner = JSON.parse(parseFrontmatter(readFileSync(agentFile, "utf8")).runner);

const OVERSIZE_BYTES = 71680;
const MAX_OUTPUT_BYTES = 61440;
const STDERR_END = "end of stderr";
const MULTIBYTE_CHARS_OVER_LIMIT = 30721;

function piSubagentsStdin(taskLines) {
  return [
    "<System instructions>",
    "You are a command runner.",
    "</System instructions>",
    "<Task>",
    ...taskLines,
    "## Acceptance Contract",
    "Return the result.",
    "",
  ].join("\n");
}

function runStep(stdin) {
  return spawnSync(runner.command, runner.args, { input: stdin, encoding: "utf8" });
}

describe("reveng-step runner", () => {
  let dir;
  let scripts;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "reveng-step-"));
    scripts = {
      echo: join(dir, "echo.mjs"),
      padded: join(dir, "padded.mjs"),
      failing: join(dir, "failing.mjs"),
      silent: join(dir, "silent.mjs"),
      oversize: join(dir, "oversize.mjs"),
      floodingStderr: join(dir, "flooding-stderr.mjs"),
      atLimit: join(dir, "at-limit.mjs"),
      overLimit: join(dir, "over-limit.mjs"),
      multibyte: join(dir, "multibyte.mjs"),
      blank: join(dir, "blank.mjs"),
      quietFailing: join(dir, "quiet-failing.mjs"),
      killed: join(dir, "killed.mjs"),
      blankStderr: join(dir, "blank-stderr.mjs"),
    };
    writeFileSync(
      scripts.echo,
      'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => process.stdout.write(s));\n',
    );
    writeFileSync(
      scripts.padded,
      'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => process.stdout.write(` ${s}\\n`));\n',
    );
    writeFileSync(
      scripts.failing,
      'process.stdout.write(\'{"ok":true}\'); process.stderr.write("boom"); process.exit(3);\n',
    );
    writeFileSync(scripts.silent, "\n");
    writeFileSync(scripts.oversize, `process.stdout.write("x".repeat(${OVERSIZE_BYTES}));\n`);
    writeFileSync(
      scripts.floodingStderr,
      `process.stderr.write("x".repeat(${OVERSIZE_BYTES - STDERR_END.length}) + ${JSON.stringify(STDERR_END)}); process.exit(1);\n`,
    );
    writeFileSync(scripts.atLimit, `process.stdout.write("x".repeat(${MAX_OUTPUT_BYTES}));\n`);
    writeFileSync(scripts.overLimit, `process.stdout.write("x".repeat(${MAX_OUTPUT_BYTES + 1}));\n`);
    writeFileSync(
      scripts.multibyte,
      `process.stdout.write("\\u00e9".repeat(${MULTIBYTE_CHARS_OVER_LIMIT}));\n`,
    );
    writeFileSync(scripts.blank, 'process.stdout.write("  \\n \\n");\n');
    writeFileSync(scripts.quietFailing, 'process.stdout.write(\'{"ok":true}\'); process.exit(2);\n');
    writeFileSync(scripts.killed, 'process.kill(process.pid, "SIGKILL");\n');
    writeFileSync(scripts.blankStderr, 'process.stderr.write(" \\n"); process.exit(2);\n');
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function stdinFor(script, request) {
    return piSubagentsStdin([JSON.stringify({ script, request })]);
  }

  test("passes the request to the script and prints its stdout unchanged", () => {
    const request = { name: "reveng", nested: { list: [1, 2, 3] } };
    const result = runStep(stdinFor(scripts.padded, request));
    assert.equal(result.status, 0);
    assert.equal(result.stdout, ` ${JSON.stringify(request)}\n`);
  });

  test("ignores the pi-subagents text around the request line", () => {
    const request = { ok: true };
    const stdin = piSubagentsStdin([
      "Run the step.",
      "{not json",
      JSON.stringify({ script: "relative.mjs", request: { skipped: true } }),
      `  ${JSON.stringify({ script: scripts.echo, request })}  `,
    ]);
    assert.equal(runStep(stdin).stdout, JSON.stringify(request));
  });

  test("runs the script of the first request line when stdin holds two", () => {
    const request = { first: true };
    const stdin = piSubagentsStdin([
      JSON.stringify({ script: scripts.padded, request }),
      JSON.stringify({ script: scripts.echo, request }),
    ]);
    assert.equal(runStep(stdin).stdout, ` ${JSON.stringify(request)}\n`);
  });

  test("reports no request line when stdin holds none", () => {
    const result = runStep(piSubagentsStdin(["Run the step.", '{"script":"x"}']));
    assert.equal(result.stdout, '{"error":"no request line"}');
  });

  test("reports no request line when an absolute script line lacks request", () => {
    const result = runStep(piSubagentsStdin([JSON.stringify({ script: scripts.echo })]));
    assert.equal(result.stdout, '{"error":"no request line"}');
  });

  test("reports the script stderr when the script exits non-zero", () => {
    const result = runStep(stdinFor(scripts.failing, {}));
    assert.deepEqual(JSON.parse(result.stdout), { error: "boom" });
  });

  test("reports that the script printed nothing when it exits 0 without stdout", () => {
    const output = JSON.parse(runStep(stdinFor(scripts.silent, {})).stdout);
    assert.deepEqual(output, { error: "script printed nothing" });
  });

  test("names the exit status when the script exits non-zero without stderr", () => {
    const output = JSON.parse(runStep(stdinFor(scripts.quietFailing, {})).stdout);
    assert.match(output.error, /\b2\b/);
    assert.doesNotMatch(output.error, /printed nothing/);
  });

  test("names the exit status when the script exits non-zero with blank stderr", () => {
    const output = JSON.parse(runStep(stdinFor(scripts.blankStderr, {})).stdout);
    assert.match(output.error, /\b2\b/);
  });

  test("names the signal when a signal stops the script without stderr", () => {
    const output = JSON.parse(runStep(stdinFor(scripts.killed, {})).stdout);
    assert.match(output.error, /SIGKILL/);
    assert.doesNotMatch(output.error, /printed nothing/);
  });

  test("reports an error object when the script prints only spaces and newlines", () => {
    const result = runStep(stdinFor(scripts.blank, {}));
    assert.equal(typeof JSON.parse(result.stdout).error, "string");
  });

  test("passes exactly 60 KiB of stdout through unchanged", () => {
    const result = runStep(stdinFor(scripts.atLimit, {}));
    assert.equal(result.stdout, "x".repeat(MAX_OUTPUT_BYTES));
  });

  test("reports result over 60 KiB when the script prints one byte over 60 KiB", () => {
    const result = runStep(stdinFor(scripts.overLimit, {}));
    assert.equal(result.stdout, '{"error":"result over 60 KiB"}');
  });

  test("counts stdout in bytes, not characters, against the 60 KiB limit", () => {
    const result = runStep(stdinFor(scripts.multibyte, {}));
    assert.equal(result.stdout, '{"error":"result over 60 KiB"}');
  });

  test("reports result over 60 KiB when the script prints 70 KiB", () => {
    const result = runStep(stdinFor(scripts.oversize, {}));
    assert.equal(result.stdout, '{"error":"result over 60 KiB"}');
  });

  test("keeps the end of a 70 KiB stderr within 60 KiB of error output", () => {
    const result = runStep(stdinFor(scripts.floodingStderr, {}));
    assert.ok(Buffer.byteLength(result.stdout) <= MAX_OUTPUT_BYTES);
    const output = JSON.parse(result.stdout);
    assert.equal(typeof output.error, "string");
    assert.ok(output.error.endsWith(STDERR_END));
  });

  describe("frontmatter", () => {
    const fields = parseFrontmatter(readFileSync(agentFile, "utf8"));

    test("inherits no project context, global context or skills", () => {
      assert.equal(fields.inheritProjectContext, "false");
      assert.equal(fields.inheritGlobalContext, "false");
      assert.equal(fields.inheritSkills, "false");
    });

    test("declares no acceptance policy", () => {
      assert.equal(Object.hasOwn(fields, "acceptance"), false);
    });

    test("runs as an external CLI that reads the prompt on stdin", () => {
      assert.equal(runner.type, "external-cli");
      assert.equal(runner.promptDelivery, "stdin");
    });
  });
});
