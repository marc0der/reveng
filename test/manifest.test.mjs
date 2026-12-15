import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";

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

const WELL_FORMED_FIELDS = {
  version: 1,
  evidence: { documentation: { paths: ["docs/"] } },
  lenses: { domain: ["documentation"], interaction: [], application: [], database: [] },
  outputs: { analyses: "reveng/analyses/", prd: "reveng/PRD.md", features: "reveng/features/" },
};

function manifestText(changes = {}) {
  const fields = { ...WELL_FORMED_FIELDS, ...changes };
  for (const key of Object.keys(fields)) {
    if (fields[key] === undefined) delete fields[key];
  }
  return stringify(fields);
}

const WELL_FORMED = manifestText();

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
    assert.equal(output.valid, true);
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
      const output = validate(manifestText({ [key]: undefined }));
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

const KINDS = [
  "screenshots",
  "transcripts",
  "documentation",
  "application-source",
  "database-source",
];

const NOT_A_MAPPING = [
  ["a string", "text"],
  ["a list", ["a"]],
  ["a number", 5],
  ["null", null],
];

const NOT_A_STRING_LIST = [
  ["a string", "docs/a.md"],
  ["a mapping", { a: "b" }],
  ["a list with a number", ["docs/a.md", 1]],
  ["a list with a nested list", [["docs/a.md"]]],
  ["a list with null", ["docs/a.md", null]],
  ["null", null],
];

const NO_ENTRIES = "needs at least one paths or prepared entry";
const NO_LENS_READS = { domain: [], interaction: [], application: [], database: [] };

function withEvidence(evidence, lenses = WELL_FORMED_FIELDS.lenses) {
  return validate(manifestText({ evidence, lenses }));
}

function withLenses(lenses, evidence = WELL_FORMED_FIELDS.evidence) {
  return validate(manifestText({ evidence, lenses: { ...WELL_FORMED_FIELDS.lenses, ...lenses } }));
}

function withOutputs(outputs) {
  return validate(manifestText({ outputs: { ...WELL_FORMED_FIELDS.outputs, ...outputs } }));
}

function without(mapping, key) {
  const { [key]: _omitted, ...others } = mapping;
  return others;
}

describe("manifest evidence mapping", () => {
  for (const [name, value] of NOT_A_MAPPING) {
    test(`reports an evidence that is ${name}`, () => {
      assertInvalid(validate(manifestText({ evidence: value })), "evidence", "must be a mapping");
    });
  }

  test("reports an evidence that names no kind", () => {
    const output = withEvidence({}, NO_LENS_READS);
    assert.deepEqual(output.errors, [
      { field: "evidence", message: "must name at least one kind" },
    ]);
  });

  for (const kind of KINDS) {
    test(`accepts the kind ${kind}`, () => {
      assert.deepEqual(withEvidence({ [kind]: { paths: ["a/"] } }, NO_LENS_READS).errors, []);
    });
  }

  test("reports a kind outside the five under its name and checks nothing else of it", () => {
    const output = withEvidence({
      sources: { paths: ["a/"], bogus: 1 },
      documentation: { paths: ["a/"] },
    });
    assert.deepEqual(output.errors, [{ field: "evidence.sources", message: "unknown kind" }]);
  });

  test("reports a kind whose name differs only in case", () => {
    const output = withEvidence({
      Screenshots: { paths: ["a/"] },
      documentation: { paths: ["a/"] },
    });
    assertInvalid(output, "evidence.Screenshots", "unknown kind");
  });

  for (const [name, value] of NOT_A_MAPPING) {
    test(`reports a kind that is ${name}`, () => {
      const output = withEvidence({ screenshots: value, documentation: { paths: ["a/"] } });
      assert.deepEqual(output.errors, [
        { field: "evidence.screenshots", message: "must be a mapping" },
      ]);
    });
  }

  test("reports a kind key other than paths and prepared under the kind", () => {
    const output = withEvidence({ documentation: { paths: ["a/"], glob: ["b/"] } });
    assert.deepEqual(output.errors, [
      { field: "evidence.documentation.glob", message: "unknown key" },
    ]);
  });

  test("reports every unknown kind key", () => {
    const output = withEvidence({ documentation: { paths: ["a/"], glob: [], files: [] } });
    assert.deepEqual(
      output.errors.map((error) => error.field),
      ["evidence.documentation.glob", "evidence.documentation.files"],
    );
  });

  for (const key of ["paths", "prepared"]) {
    for (const [name, value] of NOT_A_STRING_LIST) {
      test(`reports ${key} that is ${name}`, () => {
        const kind = key === "paths" ? { paths: value } : { paths: ["a/"], prepared: value };
        const output = withEvidence({ documentation: kind });
        assert.deepEqual(output.errors, [
          { field: `evidence.documentation.${key}`, message: "must be a list of strings" },
        ]);
      });
    }
  }

  test("reports a kind with neither paths nor prepared", () => {
    const output = withEvidence({ documentation: {} });
    assert.deepEqual(output.errors, [{ field: "evidence.documentation", message: NO_ENTRIES }]);
  });

  test("reports a kind whose paths and prepared are both empty", () => {
    const output = withEvidence({ documentation: { paths: [], prepared: [] } });
    assertInvalid(output, "evidence.documentation", NO_ENTRIES);
  });

  test("reports a kind with an empty paths and no prepared", () => {
    const output = withEvidence({ documentation: { paths: [] } });
    assertInvalid(output, "evidence.documentation", NO_ENTRIES);
  });

  test("accepts a kind with only paths, only prepared, or both", () => {
    for (const kind of [{ paths: ["a/"] }, { prepared: ["a/"] }, { paths: [], prepared: ["a/"] }]) {
      assert.deepEqual(withEvidence({ documentation: kind }).errors, []);
    }
  });

  test("reports a kind with a wrong-typed paths once, not also as without entries", () => {
    const output = withEvidence({ documentation: { paths: "a/" } });
    assert.equal(output.errors.length, 1);
  });

  test("reports the errors of several kinds together", () => {
    const output = withEvidence({ screenshots: {}, transcripts: { paths: "x" }, extra: {} });
    assert.deepEqual(
      output.errors.map((error) => error.field),
      ["evidence.screenshots", "evidence.transcripts.paths", "evidence.extra", "lenses.domain"],
    );
  });
});

describe("manifest lenses mapping", () => {
  const TWO_KINDS = { documentation: { paths: ["docs/"] }, transcripts: { prepared: ["t/"] } };

  for (const [name, value] of NOT_A_MAPPING) {
    test(`reports a lenses that is ${name}`, () => {
      assertInvalid(validate(manifestText({ lenses: value })), "lenses", "must be a mapping");
    });
  }

  for (const lens of LENSES) {
    test(`reports a missing ${lens} lens`, () => {
      const output = validate(manifestText({ lenses: without(WELL_FORMED_FIELDS.lenses, lens) }));
      assert.deepEqual(output.errors, [{ field: `lenses.${lens}`, message: "missing key" }]);
    });
  }

  test("reports an unknown lens under its name", () => {
    assert.deepEqual(withLenses({ security: [] }).errors, [
      { field: "lenses.security", message: "unknown key" },
    ]);
  });

  test("reports a lens whose name differs only in case as unknown and the lens as missing", () => {
    const lenses = { ...without(WELL_FORMED_FIELDS.lenses, "domain"), Domain: ["documentation"] };
    assert.deepEqual(validate(manifestText({ lenses })).errors, [
      { field: "lenses.Domain", message: "unknown key" },
      { field: "lenses.domain", message: "missing key" },
    ]);
  });

  for (const [name, value] of NOT_A_STRING_LIST) {
    test(`reports a lens that is ${name}`, () => {
      assert.deepEqual(withLenses({ interaction: value }).errors, [
        { field: "lenses.interaction", message: "must be a list of strings" },
      ]);
    });
  }

  test("reports a kind that evidence lacks under the lens", () => {
    const output = withLenses({ domain: ["documentation", "database-source"] }, TWO_KINDS);
    assert.deepEqual(output.errors, [
      { field: "lenses.domain", message: "evidence does not define database-source" },
    ]);
  });

  test("reports every kind that evidence lacks, one error each", () => {
    const output = withLenses(
      {
        domain: ["screenshots", "documentation", "application-source"],
        application: ["application-source"],
      },
      TWO_KINDS,
    );
    assert.deepEqual(output.errors, [
      { field: "lenses.domain", message: "evidence does not define screenshots" },
      { field: "lenses.domain", message: "evidence does not define application-source" },
      { field: "lenses.application", message: "evidence does not define application-source" },
    ]);
  });

  test("reports a lens entry that is no evidence kind at all", () => {
    const output = withLenses({ domain: ["wiki"] }, TWO_KINDS);
    assertInvalid(output, "lenses.domain", "evidence does not define wiki");
  });

  test("accepts lenses that read every defined kind and lenses with an empty list", () => {
    const lenses = {
      domain: ["documentation", "transcripts"],
      interaction: ["transcripts"],
      application: [],
      database: [],
    };
    assert.deepEqual(withLenses(lenses, TWO_KINDS).errors, []);
  });

  test("reports no undefined kind when evidence is missing or not a mapping", () => {
    assert.deepEqual(validate(manifestText({ evidence: undefined })).errors, [
      { field: "evidence", message: "missing key" },
    ]);
    assert.deepEqual(validate(manifestText({ evidence: "x" })).errors, [
      { field: "evidence", message: "must be a mapping" },
    ]);
  });
});

describe("manifest outputs mapping", () => {
  const OUTPUT_KEYS = ["analyses", "prd", "features"];

  for (const [name, value] of NOT_A_MAPPING) {
    test(`reports an outputs that is ${name}`, () => {
      assertInvalid(validate(manifestText({ outputs: value })), "outputs", "must be a mapping");
    });
  }

  for (const key of OUTPUT_KEYS) {
    test(`reports a missing ${key} output`, () => {
      const output = validate(manifestText({ outputs: without(WELL_FORMED_FIELDS.outputs, key) }));
      assert.deepEqual(output.errors, [{ field: `outputs.${key}`, message: "missing key" }]);
    });

    for (const [name, value] of [
      ["a number", 5],
      ["a list", ["reveng/"]],
      ["a mapping", { a: "b" }],
      ["null", null],
    ]) {
      test(`reports ${key} that is ${name}`, () => {
        assert.deepEqual(withOutputs({ [key]: value }).errors, [
          { field: `outputs.${key}`, message: "must be a string" },
        ]);
      });
    }
  }

  test("reports an unknown output under its name", () => {
    assert.deepEqual(withOutputs({ logs: "logs/" }).errors, [
      { field: "outputs.logs", message: "unknown key" },
    ]);
  });

  for (const key of ["analyses", "features"]) {
    for (const value of ["reveng/dir", "reveng", ""]) {
      test(`reports ${key} of "${value}" without a final /`, () => {
        assert.deepEqual(withOutputs({ [key]: value }).errors, [
          { field: `outputs.${key}`, message: "must end in /" },
        ]);
      });
    }
  }

  for (const value of ["reveng/PRD", "reveng/PRD.md/", "reveng/PRD.txt", ""]) {
    test(`reports prd of "${value}" without .md`, () => {
      assert.deepEqual(withOutputs({ prd: value }).errors, [
        { field: "outputs.prd", message: "must end in .md" },
      ]);
    });
  }

  test("accepts the default outputs and other directories and .md files", () => {
    assert.deepEqual(validate(WELL_FORMED).errors, []);
    const other = { analyses: "out/a/", prd: "docs/product.md", features: "out/f/" };
    assert.deepEqual(withOutputs(other).errors, []);
  });

  test("reports each wrong output and leaves the others alone", () => {
    const output = withOutputs({ analyses: "a", prd: "p", features: 3 });
    assert.deepEqual(output.errors, [
      { field: "outputs.analyses", message: "must end in /" },
      { field: "outputs.prd", message: "must end in .md" },
      { field: "outputs.features", message: "must be a string" },
    ]);
  });

  test("makes every lens not ready when a nested mapping is invalid", () => {
    assertEveryLensNotReady(withOutputs({ prd: "p" }));
    assertEveryLensNotReady(withEvidence({ documentation: {} }));
  });
});

describe("manifest lens readiness", () => {
  const SKIPPED = { ready: false, reason: "the manifest skips this lens" };
  const PREPARED_FIRST = ["screenshots", "transcripts"];

  function lensStatesFor(evidence, lenses) {
    return withEvidence(evidence, { ...NO_LENS_READS, ...lenses }).lenses;
  }

  test("gives one state per lens in the order of the lenses", () => {
    const output = validate(WELL_FORMED);
    assert.deepEqual(Object.keys(output.lenses), LENSES);
  });

  test("makes a lens with an empty list not ready and says that the manifest skips it", () => {
    const states = lensStatesFor({ documentation: { paths: ["a/"] } }, {});
    for (const lens of LENSES) assert.deepEqual(states[lens], SKIPPED);
  });

  test("leaves a skipped lens as a state and not as an error", () => {
    const output = withEvidence({ documentation: { paths: ["a/"] } }, NO_LENS_READS);
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  for (const kind of PREPARED_FIRST) {
    const prepared = `${kind} must be prepared first`;

    test(`makes a lens that reads ${kind} without prepared not ready and names the kind`, () => {
      const states = lensStatesFor({ [kind]: { paths: ["raw/"] } }, { domain: [kind] });
      assert.deepEqual(states.domain, { ready: false, reason: prepared });
    });

    test(`makes a lens that reads ${kind} with an empty prepared not ready`, () => {
      const evidence = { [kind]: { paths: ["raw/"], prepared: [] } };
      const states = lensStatesFor(evidence, { domain: [kind] });
      assert.deepEqual(states.domain, { ready: false, reason: prepared });
    });

    test(`makes a lens that reads ${kind} with prepared ready`, () => {
      const evidence = { [kind]: { paths: ["raw/"], prepared: ["ready/"] } };
      const states = lensStatesFor(evidence, { domain: [kind] });
      assert.deepEqual(states.domain, { ready: true, reason: `reads ${kind}` });
    });

    test(`makes a lens that reads ${kind} with only prepared ready`, () => {
      const states = lensStatesFor({ [kind]: { prepared: ["ready/"] } }, { domain: [kind] });
      assert.deepEqual(states.domain, { ready: true, reason: `reads ${kind}` });
    });
  }

  test("names both kinds when a lens reads screenshots and transcripts without prepared", () => {
    const evidence = { screenshots: { paths: ["s/"] }, transcripts: { paths: ["t/"] } };
    const states = lensStatesFor(evidence, { domain: ["transcripts", "screenshots"] });
    assert.deepEqual(states.domain, {
      ready: false,
      reason: "transcripts and screenshots must be prepared first",
    });
  });

  test("names only the kind without prepared when the lens also reads a prepared kind", () => {
    const evidence = {
      screenshots: { paths: ["s/"], prepared: ["p/"] },
      transcripts: { paths: ["t/"] },
      documentation: { paths: ["d/"] },
    };
    const states = lensStatesFor(evidence, {
      domain: ["screenshots", "documentation", "transcripts"],
    });
    assert.deepEqual(states.domain, { ready: false, reason: "transcripts must be prepared first" });
  });

  test("names a kind once when a lens lists it twice", () => {
    const evidence = { transcripts: { paths: ["t/"] }, documentation: { paths: ["d/"] } };
    const states = lensStatesFor(evidence, {
      domain: ["transcripts", "transcripts"],
      interaction: ["documentation", "documentation"],
    });
    assert.equal(states.domain.reason, "transcripts must be prepared first");
    assert.deepEqual(states.interaction, { ready: true, reason: "reads documentation" });
  });

  for (const kind of ["documentation", "application-source", "database-source"]) {
    test(`makes a lens that reads ${kind} ready with paths only`, () => {
      const states = lensStatesFor({ [kind]: { paths: ["a/"] } }, { domain: [kind] });
      assert.deepEqual(states.domain, { ready: true, reason: `reads ${kind}` });
    });
  }

  test("lists every kind that a ready lens reads", () => {
    const evidence = { documentation: { paths: ["d/"] }, transcripts: { prepared: ["t/"] } };
    const states = lensStatesFor(evidence, { domain: ["documentation", "transcripts"] });
    assert.deepEqual(states.domain, { ready: true, reason: "reads documentation, transcripts" });
  });

  test("judges each lens on its own list", () => {
    const evidence = { transcripts: { paths: ["t/"] }, documentation: { paths: ["d/"] } };
    const states = lensStatesFor(evidence, {
      domain: ["transcripts"],
      interaction: ["documentation"],
      application: [],
    });
    assert.equal(states.domain.ready, false);
    assert.equal(states.interaction.ready, true);
    assert.deepEqual(states.application, SKIPPED);
    assert.deepEqual(states.database, SKIPPED);
  });

  test("leaves a lens that is not ready as a state and not as an error", () => {
    const evidence = { transcripts: { paths: ["t/"] } };
    const output = withEvidence(evidence, { ...NO_LENS_READS, domain: ["transcripts"] });
    assert.equal(output.lenses.domain.ready, false);
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });
});

describe("manifest unread kind warning", () => {
  const UNREAD = "no lens reads this kind";
  const TWO_KINDS = { documentation: { paths: ["d/"] }, transcripts: { prepared: ["t/"] } };

  test("warns under the kind when no lens reads it", () => {
    const output = withEvidence(TWO_KINDS, { ...NO_LENS_READS, domain: ["documentation"] });
    assert.deepEqual(output.warnings, [{ field: "evidence.transcripts", message: UNREAD }]);
  });

  test("keeps the manifest valid when it warns", () => {
    const output = withEvidence(TWO_KINDS, { ...NO_LENS_READS, domain: ["documentation"] });
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  test("warns once for each unread kind in the order of evidence", () => {
    const evidence = {
      transcripts: { prepared: ["t/"] },
      documentation: { paths: ["d/"] },
      "database-source": { paths: ["db/"] },
      screenshots: { prepared: ["s/"] },
    };
    const output = withEvidence(evidence, { ...NO_LENS_READS, interaction: ["documentation"] });
    assert.deepEqual(output.warnings, [
      { field: "evidence.transcripts", message: UNREAD },
      { field: "evidence.database-source", message: UNREAD },
      { field: "evidence.screenshots", message: UNREAD },
    ]);
  });

  test("warns about nothing when every kind is read by some lens", () => {
    const output = withEvidence(TWO_KINDS, {
      ...NO_LENS_READS,
      domain: ["documentation"],
      database: ["transcripts"],
    });
    assert.deepEqual(output.warnings, []);
  });

  test("counts a kind as read when only a lens that is not ready reads it", () => {
    const evidence = { transcripts: { paths: ["t/"] } };
    const output = withEvidence(evidence, { ...NO_LENS_READS, domain: ["transcripts"] });
    assert.equal(output.lenses.domain.ready, false);
    assert.deepEqual(output.warnings, []);
  });

  test("warns about every kind when every lens has an empty list", () => {
    const output = withEvidence(TWO_KINDS, NO_LENS_READS);
    assert.deepEqual(
      output.warnings.map((warning) => warning.field),
      ["evidence.documentation", "evidence.transcripts"],
    );
  });

  test("gives no warning for a manifest with errors", () => {
    const text = manifestText({ evidence: TWO_KINDS, lenses: NO_LENS_READS });
    const output = validate(`${text}extra: 1\n`);
    assert.equal(output.valid, false);
    assert.deepEqual(output.warnings, []);
  });
});
