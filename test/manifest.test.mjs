import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const manifestScript = fileURLToPath(new URL("../scripts/manifest.mjs", import.meta.url));
const workspaces = [];

after(() => {
  for (const workspace of workspaces) rmSync(workspace, { recursive: true, force: true });
});

function buildWorkspace(files) {
  const workspace = mkdtempSync(join(tmpdir(), "reveng-manifest-"));
  workspaces.push(workspace);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(workspace, path)), { recursive: true });
    writeFileSync(join(workspace, path), content);
  }
  return workspace;
}

function runManifest(files, requestFields = {}) {
  const workspace = buildWorkspace(files);
  const result = spawnSync(process.execPath, [manifestScript], {
    input: JSON.stringify({ workspace, ...requestFields }),
    encoding: "utf8",
  });
  return { status: result.status, stdout: result.stdout, output: JSON.parse(result.stdout) };
}

function validate(manifestText, requestFields) {
  return runManifest({ "reveng.yaml": manifestText }, requestFields).output;
}

const WELL_FORMED = `version: 1
evidence: {}
lenses: {}
outputs: {}
`;

function withoutLine(text, key) {
  return text
    .split("\n")
    .filter((line) => !line.startsWith(`${key}:`))
    .join("\n");
}

function assertInvalid(output, field, message) {
  assert.equal(output.valid, false);
  assert.deepEqual(output.errors.filter((error) => error.field === field), [{ field, message }]);
}

const LENSES = ["domain", "interaction", "application", "database"];

function assertEveryLensNotReady(output) {
  assert.deepEqual(Object.keys(output.lenses), LENSES);
  for (const lens of LENSES) {
    assert.deepEqual(output.lenses[lens], { ready: false, reason: "the manifest is not valid" });
  }
}

describe("manifest request and result", () => {
  test("prints one JSON object with valid, errors, warnings and lenses, and exits 0", () => {
    const { status, stdout } = runManifest({});
    assert.equal(status, 0);
    assert.equal(stdout.trim().split("\n").length, 1);
    assert.deepEqual(Object.keys(JSON.parse(stdout)), ["valid", "errors", "warnings", "lenses"]);
  });

  test("prints valid false when reveng.yaml is missing", () => {
    const { status, stdout } = runManifest({});
    assert.equal(status, 0);
    assert.match(stdout, /"valid":false/);
  });

  test("reads reveng.yaml when the request names no manifest", () => {
    const output = validate(WELL_FORMED);
    assert.equal(output.valid, true);
    assert.deepEqual(output.errors, []);
    assert.deepEqual(output.warnings, []);
  });

  test("reads the manifest that the request names", () => {
    const { output } = runManifest(
      { "reveng.yaml": WELL_FORMED, "config/other.yaml": "extra: 1\n" },
      { manifest: "config/other.yaml" },
    );
    assert.deepEqual(
      output.errors.map((error) => error.field),
      ["extra", "version", "evidence", "lenses", "outputs"],
    );
  });
});

describe("manifest file errors", () => {
  test("reports a missing manifest under the manifest path", () => {
    const { output } = runManifest({});
    assertInvalid(output, "reveng.yaml", "the file does not exist");
    assert.equal(output.errors.length, 1);
  });

  test("reports a missing named manifest under its path", () => {
    const { output } = runManifest({ "reveng.yaml": WELL_FORMED }, { manifest: "other.yaml" });
    assertInvalid(output, "other.yaml", "the file does not exist");
  });

  test("reports a manifest path that is a directory", () => {
    const { output } = runManifest({ "reveng.yaml/keep": "" });
    assert.equal(output.valid, false);
    assert.equal(output.errors.length, 1);
    assert.equal(output.errors[0].field, "reveng.yaml");
    assert.match(output.errors[0].message, /EISDIR/);
  });

  test("reports a YAML syntax error with its position", () => {
    const output = validate("version: [");
    assert.equal(output.valid, false);
    assert.equal(output.errors.length, 1);
    assert.equal(output.errors[0].field, "reveng.yaml");
    assert.match(output.errors[0].message, /^invalid YAML: .* at line 1, column 11$/);
  });

  test("reports a duplicate key as a YAML error", () => {
    const output = validate(`${WELL_FORMED}version: 1\n`);
    assert.equal(output.valid, false);
    assert.equal(output.errors.length, 1);
    assert.match(output.errors[0].message, /^invalid YAML: Map keys must be unique/);
  });

  test("reports a second document as a YAML error", () => {
    const output = validate(`${WELL_FORMED}---\nversion: 1\n`);
    assert.equal(output.valid, false);
    assert.match(output.errors[0].message, /^invalid YAML: Source contains multiple documents/);
  });

  for (const [name, text] of [
    ["an empty file", ""],
    ["a comment only", "# nothing here\n"],
    ["a list", "- version\n- evidence\n"],
    ["a scalar", "hello\n"],
  ]) {
    test(`reports ${name} as not a mapping`, () => {
      const output = validate(text);
      assertInvalid(output, "reveng.yaml", "the document is not a mapping");
      assert.equal(output.errors.length, 1);
    });
  }

  test("reports every YAML error, not only the first", () => {
    const output = validate("a: 1\na: 2\nb: 1\nb: 2\n");
    assert.equal(output.errors.length, 2);
  });

  test("makes every lens not ready when the file is missing", () => {
    const { output } = runManifest({});
    assertEveryLensNotReady(output);
  });

  test("makes every lens not ready when the YAML is invalid", () => {
    assertEveryLensNotReady(validate("version: [\n"));
  });
});

describe("manifest top-level keys", () => {
  test("accepts a manifest whose top-level keys are well formed", () => {
    const output = validate(`${WELL_FORMED}focus: >
  Rule administration.
  Batch rules are out of scope.
standards:
  - docs/standards/simplified-technical-english.md
`);
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, output.errors.length === 0);
  });

  test("reports an unknown top-level key under its name", () => {
    const output = validate(`${WELL_FORMED}extra: 1\n`);
    assertInvalid(output, "extra", "unknown key");
    assert.equal(output.errors.length, 1);
  });

  test("reports every unknown top-level key", () => {
    const output = validate(`${WELL_FORMED}extra: 1\nother: 2\n`);
    assert.deepEqual(
      output.errors.map((error) => error.field),
      ["extra", "other"],
    );
  });

  test("reports a key that differs only in case as unknown and the key as missing", () => {
    const output = validate(WELL_FORMED.replace("version:", "Version:"));
    assert.deepEqual(output.errors, [
      { field: "Version", message: "unknown key" },
      { field: "version", message: "missing key" },
    ]);
  });

  for (const key of ["version", "evidence", "lenses", "outputs"]) {
    test(`reports a missing ${key}`, () => {
      const output = validate(withoutLine(WELL_FORMED, key));
      assertInvalid(output, key, "missing key");
      assert.equal(output.errors.length, 1);
    });
  }

  test("reports every missing required key in order", () => {
    const output = validate("focus: text\n");
    assert.deepEqual(
      output.errors.map((error) => error.field),
      ["version", "evidence", "lenses", "outputs"],
    );
  });

  test("does not require focus or standards", () => {
    const output = validate(WELL_FORMED);
    assert.deepEqual(output.errors, []);
  });

  for (const [name, value] of [
    ["2", "2"],
    ["0", "0"],
    ["the string '1'", '"1"'],
    ["1.5", "1.5"],
    ["a list", "[1]"],
    ["null", "null"],
  ]) {
    test(`reports a version of ${name}`, () => {
      const output = validate(WELL_FORMED.replace("version: 1", `version: ${value}`));
      assertInvalid(output, "version", "must be 1");
    });
  }

  test("accepts a version of 1.0", () => {
    const output = validate(WELL_FORMED.replace("version: 1", "version: 1.0"));
    assert.deepEqual(output.errors, []);
  });

  for (const [name, value] of [
    ["a number", "5"],
    ["a boolean", "true"],
    ["a list", "[a, b]"],
    ["a mapping", "{ a: b }"],
    ["null", "null"],
  ]) {
    test(`reports a focus that is ${name}`, () => {
      const output = validate(`${WELL_FORMED}focus: ${value}\n`);
      assertInvalid(output, "focus", "must be a string");
    });
  }

  test("accepts a focus that is a quoted string", () => {
    const output = validate(`${WELL_FORMED}focus: "5"\n`);
    assert.deepEqual(output.errors, []);
  });

  for (const [name, value] of [
    ["a string", "docs/a.md"],
    ["a mapping", "{ a: b }"],
    ["a list with a number", "[docs/a.md, 1]"],
    ["a list with a nested list", "[[docs/a.md]]"],
    ["a list with null", "[docs/a.md, null]"],
    ["null", "null"],
  ]) {
    test(`reports standards that is ${name}`, () => {
      const output = validate(`${WELL_FORMED}standards: ${value}\n`);
      assertInvalid(output, "standards", "must be a list of strings");
    });
  }

  test("accepts standards that is an empty list or a list of strings", () => {
    assert.deepEqual(validate(`${WELL_FORMED}standards: []\n`).errors, []);
    assert.deepEqual(validate(`${WELL_FORMED}standards: [a.md, b.md]\n`).errors, []);
  });

  test("reports the errors of several keys together", () => {
    const output = validate("version: 2\nfocus: 5\nstandards: x\nextra: 1\n");
    assert.deepEqual(
      output.errors.map((error) => error.field),
      ["extra", "evidence", "lenses", "outputs", "version", "focus", "standards"],
    );
    assert.equal(output.valid, false);
  });

  test("makes every lens not ready with the reason that the manifest is not valid", () => {
    assertEveryLensNotReady(validate(`${WELL_FORMED}extra: 1\n`));
  });

  test("blames no lens on an invalid manifest when the manifest has no errors", () => {
    const output = validate(WELL_FORMED);
    assert.deepEqual(output.errors, []);
    for (const state of Object.values(output.lenses)) {
      assert.notEqual(state.reason, "the manifest is not valid");
    }
  });
});
