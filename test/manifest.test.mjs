import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { selectFiles } from "../scripts/lib/select.mjs";

const manifestScript = fileURLToPath(new URL("../scripts/manifest.mjs", import.meta.url));
const workspaces = [];

after(() => {
  for (const workspace of workspaces) rmSync(workspace, { recursive: true, force: true });
});

function buildWorkspace(files) {
  const workspace = mkdtempSync(join(tmpdir(), "reveng-manifest-"));
  workspaces.push(workspace);
  for (const [path, content] of Object.entries(files)) {
    const target = join(workspace, path);
    if (path.endsWith("/")) {
      mkdirSync(target, { recursive: true });
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    if (content.linkTo !== undefined) symlinkSync(content.linkTo, target);
    else if (content.fifo === true) execFileSync("mkfifo", [target]);
    else writeFileSync(target, content);
  }
  return workspace;
}

function runValidator(workspace, requestFields = {}) {
  const result = spawnSync(process.execPath, [manifestScript], {
    input: JSON.stringify({ workspace, ...requestFields }),
    encoding: "utf8",
    timeout: 20_000,
  });
  return { status: result.status, stdout: result.stdout, output: JSON.parse(result.stdout) };
}

function runManifest(files, requestFields) {
  return runValidator(buildWorkspace(files), requestFields);
}

function placeholderEvidenceFiles(text) {
  let manifest;
  try {
    manifest = parse(text);
  } catch {
    return {};
  }
  const files = {};
  for (const lists of Object.values(manifest?.evidence ?? {})) {
    for (const key of ["paths", "prepared"]) {
      const entries = Array.isArray(lists?.[key]) ? lists[key] : [];
      for (const entry of entries) {
        if (typeof entry === "string" && !/[*?]/.test(entry)) {
          files[`${entry.replace(/\/$/, "")}/placeholder.txt`] = "";
        }
      }
    }
  }
  return files;
}

function validate(manifestText, requestFields) {
  const files = { ...placeholderEvidenceFiles(manifestText), "reveng.yaml": manifestText };
  return runManifest(files, requestFields).output;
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

  test("reports an unquoted **/*.md entry, which YAML reads as an alias, and exits 0", () => {
    const text = WELL_FORMED.replace("paths:\n      - docs/", "paths: [**/*.md]");
    assert.match(text, /paths: \[\*\*\/\*\.md\]/);
    const { status, output } = runManifest({ "reveng.yaml": text });
    assert.equal(status, 0);
    assert.equal(output.valid, false);
    assert.equal(output.errors.length, 1);
    assert.equal(output.errors[0].field, "reveng.yaml");
    assert.match(output.errors[0].message, /^invalid YAML: Unresolved alias .*: \*\/\*\.md$/);
  });

  test("reports more than 100 alias expansions as a YAML error, and exits 0", () => {
    const text = `anchor: &a x\nexpansions: [${Array(101).fill("*a").join(", ")}]\n`;
    const { status, output } = runManifest({ "reveng.yaml": text });
    assert.equal(status, 0);
    assert.equal(output.valid, false);
    assert.equal(output.errors.length, 1);
    assert.equal(output.errors[0].field, "reveng.yaml");
    assert.match(output.errors[0].message, /^invalid YAML: Excessive alias count/);
  });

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
    const text = `${WELL_FORMED}focus: >
  Rule administration.
  Batch rules are out of scope.
standards:
  - docs/standards/simplified-technical-english.md
`;
    const files = { "docs/standards/simplified-technical-english.md": "x", "reveng.yaml": text };
    const { output } = runManifest(files);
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
    const files = {
      "docs/d.md": "x",
      "a.md": "x",
      "b.md": "x",
      "reveng.yaml": `${WELL_FORMED}standards: [a.md, b.md]\n`,
    };
    assert.deepEqual(runManifest(files).output.errors, []);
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
  "decisions",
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

  test("reports a kind outside the six under its name and checks nothing else of it", () => {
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

  for (const kindName of ["documentation", "decisions"]) {
    test(`accepts a ${kindName} kind with only paths, only prepared, or both`, () => {
      for (const kind of [{ paths: ["a/"] }, { prepared: ["a/"] }, { paths: [], prepared: ["a/"] }]) {
        assert.deepEqual(withEvidence({ [kindName]: kind }, { ...NO_LENS_READS, domain: [kindName] }).errors, []);
      }
    });
  }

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
    const other = { analyses: "out/a/", prd: "out/product.md", features: "out/f/" };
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

  for (const kind of ["documentation", "decisions", "application-source", "database-source"]) {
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
    assert.equal(
      output.warnings.some((warning) => warning.message === UNREAD),
      false,
    );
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

function manifestOutputIn(workspace, fields) {
  writeFileSync(join(workspace, "reveng.yaml"), manifestText({ lenses: NO_LENS_READS, ...fields }));
  return runValidator(workspace).output;
}

function manifestOutput(files, fields) {
  return manifestOutputIn(buildWorkspace(files), fields);
}

const HIDDEN_DIRECTORIES = { analyses: ".out/analyses/", features: ".out/features/" };
const HIDDEN_OUTPUTS = { ...HIDDEN_DIRECTORIES, prd: ".out/PRD.md" };

function selectionOutput(files, evidence) {
  return manifestOutput(files, { evidence, outputs: HIDDEN_OUTPUTS });
}

function noFileMatches(field, entry) {
  return { field, message: `no file matches ${entry}` };
}

const PATHS_FIELD = "evidence.documentation.paths";

describe("manifest evidence file selection", () => {
  const SELECTING = [
    ["a named file", { "docs/a.md": "x" }, "docs/a.md"],
    ["an empty named file", { "docs/a.md": "" }, "docs/a.md"],
    ["a named file whose entry ends in a slash", { "docs/a.md": "x" }, "docs/a.md/"],
    ["a file in a named directory", { "docs/a.md": "x" }, "docs"],
    ["a file in a directory whose entry ends in a slash", { "docs/a.md": "x" }, "docs/"],
    ["a file three directories below a named directory", { "docs/a/b/c/d.md": "x" }, "docs/"],
    ["a file beside a dot directory", { "docs/.git/a": "x", "docs/b.md": "x" }, "docs/"],
    ["a file beside a dot file", { "docs/.env": "x", "docs/b.md": "x" }, "docs/"],
    ["a file in a dot directory that the entry names", { "docs/.h/a.md": "x" }, "docs/.h/"],
    ["a file below a dot directory that the entry ends in", { "docs/.h/a.md": "x" }, "docs/.h"],
    ["a file below a top-level dot directory", { ".github/w/ci.yml": "x" }, ".github"],
    ["a dot file that the entry names", { "docs/.env": "x" }, "docs/.env"],
    [
      "a file that a symbolic link names",
      { "real/a.md": "x", "docs/l.md": { linkTo: "../real/a.md" } },
      "docs/",
    ],
    [
      "a file below a symbolic link to a directory",
      { "real/a.md": "x", "docs/l": { linkTo: "../real" } },
      "docs/",
    ],
    [
      "a file beside a symbolic link to its own directory",
      { "docs/a.md": "x", "docs/loop": { linkTo: "." } },
      "docs/",
    ],
  ];
  for (const [name, files, entry] of SELECTING) {
    test(`selects ${name}`, () => {
      const output = selectionOutput(files, { documentation: { paths: [entry] } });
      assert.deepEqual(output.errors, []);
      assert.equal(output.valid, true);
    });
  }

  const SELECTING_NOTHING = [
    ["a missing path", {}, "docs/"],
    ["a missing file", { "docs/a.md": "x" }, "docs/b.md"],
    ["an empty directory", { "docs/": "" }, "docs/"],
    ["a directory that holds only empty directories", { "docs/a/b/": "" }, "docs/"],
    ["an empty entry", { "docs/a.md": "x" }, ""],
    ["a directory that holds only a dot directory", { "docs/.h/a.md": "x" }, "docs/"],
    ["a directory that holds only a dot file", { "docs/.env": "x" }, "docs/"],
    ["a dot directory below the dot directory that the entry names", { ".a/.b/c": "x" }, ".a"],
    ["a dot file below the dot directory that the entry names", { ".a/.b": "x" }, ".a"],
    ["a dangling symbolic link", { "docs/l.md": { linkTo: "missing.md" } }, "docs/"],
    ["a symbolic link loop", { "docs/loop": { linkTo: "." } }, "docs"],
    ["a file below a path that names a file", { "docs/a.md": "x" }, "docs/a.md/b"],
    ["a named pipe below a directory", { "docs/pipe": { fifo: true } }, "docs/"],
    ["a named pipe that the entry names", { "docs/pipe": { fifo: true } }, "docs/pipe"],
  ];
  for (const [name, files, entry] of SELECTING_NOTHING) {
    test(`reports an entry that selects ${name}`, () => {
      const output = selectionOutput(files, { documentation: { paths: [entry] } });
      assert.deepEqual(output.errors, [noFileMatches(PATHS_FIELD, entry)]);
      assert.equal(output.valid, false);
    });
  }

  test("reports an empty prepared directory under evidence.transcripts.prepared", () => {
    const evidence = { transcripts: { paths: ["t/raw.vtt"], prepared: ["t/curated/"] } };
    const output = selectionOutput({ "t/raw.vtt": "x", "t/curated/": "" }, evidence);
    assert.deepEqual(output.errors, [
      noFileMatches("evidence.transcripts.prepared", "t/curated/"),
    ]);
  });

  test("reports an empty paths directory under the paths field and not the prepared field", () => {
    const evidence = { transcripts: { paths: ["t/raw/"], prepared: ["t/curated.txt"] } };
    const output = selectionOutput({ "t/raw/": "", "t/curated.txt": "x" }, evidence);
    assert.deepEqual(output.errors, [noFileMatches("evidence.transcripts.paths", "t/raw/")]);
  });

  test("reports every entry that selects no file, in order, and not the entries that do", () => {
    const files = { "docs/a.md": "x" };
    const entries = ["gone/", "docs/", "also-gone.md", "docs/a.md"];
    const output = selectionOutput(files, { documentation: { paths: entries } });
    assert.deepEqual(output.errors, [
      noFileMatches(PATHS_FIELD, "gone/"),
      noFileMatches(PATHS_FIELD, "also-gone.md"),
    ]);
  });

  test("reports the same missing entry once for each time it appears", () => {
    const output = selectionOutput({}, { documentation: { paths: ["gone/", "gone/"] } });
    assert.equal(output.errors.length, 2);
  });

  test("reports an entry under each kind that lists it", () => {
    const evidence = {
      documentation: { paths: ["gone/"] },
      "database-source": { paths: ["gone/"] },
    };
    const output = selectionOutput({}, evidence);
    assert.deepEqual(
      output.errors.map((error) => error.field),
      [PATHS_FIELD, "evidence.database-source.paths"],
    );
  });

  test("resolves an entry against the workspace and not the working directory", () => {
    const output = selectionOutput({}, { documentation: { paths: ["docs/", "package.json"] } });
    assert.deepEqual(output.errors, [
      noFileMatches(PATHS_FIELD, "docs/"),
      noFileMatches(PATHS_FIELD, "package.json"),
    ]);
  });

  test("makes every lens not ready when an entry selects no file", () => {
    assertEveryLensNotReady(selectionOutput({}, { documentation: { paths: ["gone/"] } }));
  });

  test("reports an entry that selects no file beside the other errors", () => {
    const evidence = { documentation: { paths: ["gone/"] } };
    const text = manifestText({ evidence, lenses: NO_LENS_READS });
    const { output } = runManifest({ "reveng.yaml": `${text}extra: 1\n` });
    assert.deepEqual(output.errors, [
      { field: "extra", message: "unknown key" },
      noFileMatches(PATHS_FIELD, "gone/"),
    ]);
  });

  test("reports a missing entry beside a wrongly typed list under the same kind", () => {
    const output = selectionOutput({}, { documentation: { paths: ["gone/"], prepared: "x" } });
    assert.deepEqual(output.errors, [
      { field: "evidence.documentation.prepared", message: "must be a list of strings" },
      noFileMatches(PATHS_FIELD, "gone/"),
    ]);
  });

  test("reports only the type error for a list that is not a list of strings", () => {
    const output = selectionOutput({}, { documentation: { paths: "gone/" } });
    assert.deepEqual(output.errors, [{ field: PATHS_FIELD, message: "must be a list of strings" }]);
  });

  test("reports only the unknown kind, not its missing entries", () => {
    const evidence = { documentation: { paths: ["a/"] }, sources: { paths: ["gone/"] } };
    const output = selectionOutput({}, evidence);
    assert.deepEqual(output.errors, [
      { field: "evidence.sources", message: "unknown kind" },
      noFileMatches(PATHS_FIELD, "a/"),
    ]);
  });

  test("terminates on symbolic links that loop through two directories", () => {
    const files = {
      "docs/one/to-two": { linkTo: "../two" },
      "docs/two/to-one": { linkTo: "../one" },
      "docs/one/to-docs": { linkTo: ".." },
      "docs/two/to-docs": { linkTo: ".." },
    };
    const output = selectionOutput(files, { documentation: { paths: ["docs"] } });
    assert.deepEqual(output.errors, [noFileMatches(PATHS_FIELD, "docs")]);
  });

  test("finds a file after it leaves a symbolic link loop", () => {
    const files = { "docs/loop/loop": { linkTo: ".." }, "docs/a/b.md": "x" };
    const output = selectionOutput(files, { documentation: { paths: ["docs"] } });
    assert.deepEqual(output.errors, []);
  });

  describe("without permission to read", { skip: process.getuid?.() === 0 }, () => {
    const evidence = { documentation: { paths: ["docs/"] } };
    const manifest = manifestText({ evidence, lenses: NO_LENS_READS });

    test("selects a file that it cannot read, because it never reads content", () => {
      const workspace = buildWorkspace({ "docs/a.md": "x", "reveng.yaml": manifest });
      chmodSync(join(workspace, "docs/a.md"), 0o000);
      assert.deepEqual(runValidator(workspace).output.errors, []);
    });

    test("reports a directory that it cannot list", () => {
      const workspace = buildWorkspace({ "docs/a.md": "x", "reveng.yaml": manifest });
      chmodSync(join(workspace, "docs"), 0o000);
      try {
        const { output } = runValidator(workspace);
        assert.deepEqual(output.errors, [noFileMatches(PATHS_FIELD, "docs/")]);
      } finally {
        chmodSync(join(workspace, "docs"), 0o755);
      }
    });
  });
});

describe("manifest glob file selection", () => {
  const SELECTING = [
    ["a file that * matches inside one segment", { "docs/a.md": "x" }, "docs/*.md"],
    ["a file that * matches with no characters", { "docs/a.md": "x" }, "docs/a*.md"],
    ["a file that * matches in the middle of a name", { "docs/a-b-c.md": "x" }, "docs/a-*-c.md"],
    ["a file below a directory that * matches", { "docs/x/a.md": "x" }, "docs/*/a.md"],
    ["a file that ? matches as one character", { "docs/a.md": "x" }, "docs/?.md"],
    [
      "a file that ? matches as one character outside the basic plane",
      { "docs/😀.md": "x" },
      "docs/?.md",
    ],
    ["a file that ** reaches through no directory", { "docs/a.md": "x" }, "docs/**/a.md"],
    [
      "a file that ** reaches through three directories",
      { "docs/x/y/z/a.md": "x" },
      "docs/**/a.md",
    ],
    ["a file that a leading ** reaches in the workspace root", { "a.md": "x" }, "**/a.md"],
    ["a file below two ** wildcards", { "docs/p/x/q/a.md": "x" }, "docs/**/x/**/a.md"],
    ["a file that ** and * reach together", { "docs/x/y/a.md": "x" }, "docs/**/*.md"],
    ["a file that ** and * reach through no directory", { "docs/a.md": "x" }, "docs/**/*.md"],
    [
      "a file two directories below the directory that dir/** names",
      { "dir/a/b/c.md": "x" },
      "dir/**",
    ],
    ["a file directly in the directory that dir/** names", { "dir/a.md": "x" }, "dir/**"],
    ["a file of any name below dir/**", { "dir/a/b.png": "x" }, "dir/**"],
    ["every visible file for a lone **", { "a.md": "x" }, "**"],
    ["a file below a glob entry that ends in a slash", { "docs/a/b.md": "x" }, "docs/**/"],
    ["a file below a dot directory that a leading segment names", { ".h/w/ci.yml": "x" }, ".h/**"],
    [
      "a file below a dot directory that a later segment names",
      { "docs/x/.h/a.md": "x" },
      "docs/**/.h/a.md",
    ],
    [
      "a file below a dot directory that a segment names with a wildcard",
      { "docs/.hid/a.md": "x" },
      "docs/.h*/a.md",
    ],
    ["a dot file that the last segment names after **", { "docs/x/.env": "x" }, "docs/**/.env"],
    ["a dot file that a segment names with a wildcard", { "docs/.env": "x" }, "docs/.e*"],
    [
      "a file that a symbolic link to a dot directory does not shadow",
      { "docs/real/a.md": "x", "docs/.alias": { linkTo: "real" } },
      "docs/**",
    ],
    [
      "a file below a symbolic link to a directory",
      { "real/a.md": "x", "docs/l": { linkTo: "../real" } },
      "docs/**",
    ],
    [
      "a file beside a symbolic link to its own directory",
      { "docs/a.md": "x", "docs/loop": { linkTo: "." } },
      "docs/**",
    ],
    [
      "a file whose glob names hold regular expression characters",
      { "docs/a+b(1)x.md": "x" },
      "docs/a+b(1)*.md",
    ],
    ["a file whose glob names hold brackets", { "docs/[a]x.md": "x" }, "docs/[a]*.md"],
    ["a file whose glob names hold $", { "docs/a$x.md": "x" }, "docs/a$*.md"],
    ["a file whose glob names hold ^", { "docs/a^x.md": "x" }, "docs/a^*.md"],
    ["a file whose glob names hold |", { "docs/a|x.md": "x" }, "docs/a|*.md"],
    ["a file whose glob names hold {", { "docs/a{x.md": "x" }, "docs/a{*.md"],
    ["a file whose glob names hold }", { "docs/a}x.md": "x" }, "docs/a}*.md"],
    ["a file whose glob names hold \\", { "docs/a\\x.md": "x" }, "docs/a\\*.md"],
    [
      "a file below a dot directory that ** reaches after the entry names it",
      { ".h/a": "x" },
      "**/.h/**",
    ],
    ["a file that a glob with a leading ./ names", { "docs/a.md": "x" }, "./docs/*.md"],
    ["a file that a glob with an empty segment names", { "docs/a.md": "x" }, "docs//*.md"],
    ["a file that a glob with a .. segment names", { "docs/a.md": "x" }, "docs/x/../*.md"],
    [
      "a file below a path that a .. segment turns from a glob into a literal",
      { "docs/a.md": "x" },
      "docs/*/..",
    ],
    [
      "a file below a symbolic link that an earlier directory already reaches",
      { "docs/a/x.md": "x", "docs/b": { linkTo: "a" } },
      "docs/b/*.md",
    ],
    [
      "a file below a directory that a symbolic link beside it also reaches",
      { "docs/a/x.md": "x", "docs/b": { linkTo: "a" } },
      "docs/a*/x.md",
    ],
    [
      "a file below a symbolic link to a directory beside it",
      { "docs/a/x.md": "x", "docs/b": { linkTo: "a" } },
      "docs/b*/x.md",
    ],
    [
      "a file that a symbolic link beside it also names",
      { "docs/a.md": "x", "docs/b.md": { linkTo: "a.md" } },
      "docs/a*.md",
    ],
    [
      "a symbolic link to a file beside it",
      { "docs/a.md": "x", "docs/b.md": { linkTo: "a.md" } },
      "docs/b*.md",
    ],
  ];
  for (const [name, files, entry] of SELECTING) {
    test(`selects ${name}`, () => {
      const output = selectionOutput(files, { documentation: { paths: [entry] } });
      assert.deepEqual(output.errors, []);
      assert.equal(output.valid, true);
    });
  }

  const SELECTING_NOTHING = [
    ["a file below a directory when * stands for a name", { "docs/x/a.md": "x" }, "docs/*.md"],
    ["a file whose name has more characters than ?", { "docs/ab.md": "x" }, "docs/?.md"],
    ["a file that no wildcard of the name reaches", { "docs/a.txt": "x" }, "docs/*.md"],
    [
      "a file whose name differs from the literal after **",
      { "docs/x/b.md": "x" },
      "docs/**/a.md",
    ],
    [
      "a file whose name continues past the last character of the glob",
      { "docs/a.mdx": "x" },
      "docs/*.md",
    ],
    ["a dot in a pattern that is not a wildcard", { "docs/abm": "x" }, "docs/a.m*"],
    [
      "a file that the text before a | in the glob matches alone",
      { "docs/ax.txt": "x" },
      "docs/a|b*.md",
    ],
    [
      "a dot file below a dot directory that the final ** would cross",
      { ".h/.h": "x" },
      "**/.h/**",
    ],
    ["a dot directory that a leading ** would have to cross", { ".h/.h/a.md": "x" }, "**/.h/a.md"],
    ["a dot file when * names the file", { "docs/.env": "x" }, "docs/*"],
    ["a dot file when * ends in a suffix", { "docs/.hidden.md": "x" }, "docs/*.md"],
    ["a dot file when ? stands for its dot", { "docs/.md": "x" }, "docs/?md"],
    ["a dot file below a dot directory that the entry names", { ".a/.b": "x" }, ".a/*"],
    ["a file in a dot directory when ** crosses it", { "docs/.h/a.md": "x" }, "docs/**/a.md"],
    [
      "a file in a dot directory when * names the directory",
      { "docs/.h/a.md": "x" },
      "docs/*/a.md",
    ],
    ["a dot directory below the dot directory that the entry names", { ".a/.b/c": "x" }, ".a/**"],
    ["a file that lies in the workspace root when * names a directory", { "a.md": "x" }, "*/a.md"],
    ["a file two directories below when * names one directory", { "x/y/a.md": "x" }, "*/a.md"],
    ["the directory that dir/** names when it is a file", { dir: "x" }, "dir/**"],
    ["an empty directory for dir/**", { "dir/": "" }, "dir/**"],
    ["a file in a dot directory below dir/**", { "dir/.h/a.md": "x" }, "dir/**"],
    ["a dot file below dir/**", { "dir/.env": "x" }, "dir/**"],
    ["a directory that * matches, because only files count", { "docs/sub/a.md": "x" }, "docs/*"],
    ["an empty directory that * matches", { "docs/sub/": "" }, "docs/*"],
    ["a named pipe that * matches", { "docs/pipe": { fifo: true } }, "docs/*"],
    ["a missing directory before the wildcard", {}, "gone/*.md"],
    ["a glob entry with a final slash that matches no file", { "docs/a.txt": "x" }, "docs/*.md/"],
  ];
  for (const [name, files, entry] of SELECTING_NOTHING) {
    test(`reports an entry that selects ${name}`, () => {
      const output = selectionOutput(files, { documentation: { paths: [entry] } });
      assert.deepEqual(output.errors, [noFileMatches(PATHS_FIELD, entry)]);
      assert.equal(output.valid, false);
    });
  }

  test("reports a glob that matches no prepared file under the prepared field", () => {
    const evidence = { transcripts: { paths: ["t/raw/*.vtt"], prepared: ["t/curated/*.txt"] } };
    const output = selectionOutput({ "t/raw/a.vtt": "x", "t/curated/a.md": "x" }, evidence);
    assert.deepEqual(output.errors, [
      noFileMatches("evidence.transcripts.prepared", "t/curated/*.txt"),
    ]);
  });

  test("reports only the glob entries that match no file, beside the entries that do", () => {
    const entries = ["docs/a.md", "docs/*.txt", "docs/*.md", "docs/**/z.md"];
    const output = selectionOutput({ "docs/a.md": "x" }, { documentation: { paths: entries } });
    assert.deepEqual(output.errors, [
      noFileMatches(PATHS_FIELD, "docs/*.txt"),
      noFileMatches(PATHS_FIELD, "docs/**/z.md"),
    ]);
  });

  test("terminates on symbolic links that loop through two directories below **", () => {
    const files = {
      "docs/one/to-two": { linkTo: "../two" },
      "docs/two/to-one": { linkTo: "../one" },
      "docs/one/to-docs": { linkTo: ".." },
      "docs/two/to-docs": { linkTo: ".." },
      "docs/two/a.md": "x",
    };
    const output = selectionOutput(files, { documentation: { paths: ["docs/**/a.md"] } });
    assert.deepEqual(output.errors, []);
  });

  test("resolves a glob against the workspace and not the working directory", () => {
    const output = selectionOutput({}, { documentation: { paths: ["package.js*"] } });
    assert.deepEqual(output.errors, [noFileMatches(PATHS_FIELD, "package.js*")]);
  });

  test("selects the files of every glob in the example manifest", () => {
    const evidence = {
      screenshots: {
        paths: ["screenshots/png/**/*.png"],
        prepared: ["screenshots/html/**/*.html"],
      },
      transcripts: { paths: ["transcripts/*.vtt"], prepared: ["transcripts/*_curated.txt"] },
      documentation: { paths: ["docs/synectics-documentation/wiki/**"] },
      "application-source": { paths: ["sira-reference/sirawebsite/**"] },
      "database-source": { paths: ["sira-reference/SiraDatabase/**"] },
    };
    const lenses = {
      domain: ["transcripts", "documentation", "screenshots"],
      interaction: ["screenshots", "transcripts", "documentation"],
      application: ["application-source"],
      database: ["database-source", "application-source"],
    };
    const files = {
      "screenshots/png/rules/list.png": "x",
      "screenshots/html/rules/list.html": "x",
      "transcripts/one.vtt": "x",
      "transcripts/one_curated.txt": "x",
      "docs/synectics-documentation/wiki/home/index.md": "x",
      "sira-reference/sirawebsite/src/App.cs": "x",
      "sira-reference/SiraDatabase/tables/rule.sql": "x",
      "reveng.yaml": manifestText({ evidence, lenses }),
    };
    const { output } = runManifest(files);
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
    assert.deepEqual(output.warnings, []);
  });

  describe("without permission to read", { skip: process.getuid?.() === 0 }, () => {
    test("selects a file that it cannot read, because it never reads content", () => {
      const evidence = { documentation: { paths: ["docs/*.md"] } };
      const manifest = manifestText({ evidence, lenses: NO_LENS_READS });
      const workspace = buildWorkspace({ "docs/a.md": "x", "reveng.yaml": manifest });
      chmodSync(join(workspace, "docs/a.md"), 0o000);
      assert.deepEqual(runValidator(workspace).output.errors, []);
    });
  });
});

function absolutePath(field, entry) {
  return { field, message: `${entry} is an absolute path` };
}

function leavesWorkspace(field, entry) {
  return { field, message: `${entry} leaves the workspace` };
}

function outsideDirectory() {
  return buildWorkspace({ "a.md": "x", "sub/b.md": "x", "std.md": "x" });
}

function placementOutput(files, changes) {
  const evidence = { documentation: { paths: ["docs/a.md"] } };
  return manifestOutput({ "docs/a.md": "x", ...files }, { evidence, ...changes });
}

function evidencePaths(...entries) {
  return { evidence: { documentation: { paths: entries } } };
}

function outputsWith(outputs) {
  return { outputs: { ...WELL_FORMED_FIELDS.outputs, ...outputs } };
}

describe("manifest absolute paths", () => {
  const ABSOLUTE_ENTRIES = [
    ["a file", "/docs/a.md"],
    ["a directory", "/docs/"],
    ["a lone slash", "/"],
    ["a glob", "/docs/**"],
    ["a glob with a final wildcard", "/docs/*.md"],
    ["a path that climbs out", "/docs/../../etc"],
  ];
  for (const [name, entry] of ABSOLUTE_ENTRIES) {
    test(`reports an evidence entry that is ${name} as an absolute path only`, () => {
      const output = placementOutput({}, evidencePaths(entry));
      assert.deepEqual(output.errors, [absolutePath(PATHS_FIELD, entry)]);
      assert.equal(output.valid, false);
    });
  }

  test("reports an absolute path whose file exists inside the workspace", () => {
    const workspace = buildWorkspace({ "docs/a.md": "x" });
    const entry = join(workspace, "docs/a.md");
    const manifest = manifestText({ ...evidencePaths(entry), lenses: NO_LENS_READS });
    writeFileSync(join(workspace, "reveng.yaml"), manifest);
    assert.deepEqual(runValidator(workspace).output.errors, [absolutePath(PATHS_FIELD, entry)]);
  });

  test("reports an absolute prepared entry under the prepared field", () => {
    const evidence = { transcripts: { paths: ["t/raw.vtt"], prepared: ["/t/curated.txt"] } };
    const output = placementOutput({ "t/raw.vtt": "x", "t/curated.txt": "x" }, { evidence });
    assert.deepEqual(output.errors, [
      absolutePath("evidence.transcripts.prepared", "/t/curated.txt"),
    ]);
  });

  test("reports every absolute entry in order and not the relative entries", () => {
    const output = placementOutput({}, evidencePaths("/one/", "docs/a.md", "/two.md"));
    assert.deepEqual(output.errors, [
      absolutePath(PATHS_FIELD, "/one/"),
      absolutePath(PATHS_FIELD, "/two.md"),
    ]);
  });

  test("accepts a relative entry that starts with ./", () => {
    const output = placementOutput({}, evidencePaths("./docs/a.md"));
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  test("reports an absolute standards entry under standards", () => {
    const output = placementOutput({ "house/std.md": "x" }, { standards: ["/house/std.md"] });
    assert.deepEqual(output.errors, [absolutePath("standards", "/house/std.md")]);
  });

  test("reports each absolute standards entry and not the relative one", () => {
    const standards = ["/one.md", "house/std.md", "/two.md"];
    const output = placementOutput({ "house/std.md": "x" }, { standards });
    assert.deepEqual(output.errors, [
      absolutePath("standards", "/one.md"),
      absolutePath("standards", "/two.md"),
    ]);
  });

  for (const [key, value] of [
    ["analyses", "/reveng/analyses/"],
    ["prd", "/reveng/PRD.md"],
    ["features", "/reveng/features/"],
  ]) {
    test(`reports an absolute outputs.${key} under that field`, () => {
      const output = placementOutput({}, outputsWith({ [key]: value }));
      assert.deepEqual(output.errors, [absolutePath(`outputs.${key}`, value)]);
    });
  }

  test("reports an absolute output beside the shape error of the same output", () => {
    const output = placementOutput({}, outputsWith({ analyses: "/reveng/analyses" }));
    assert.deepEqual(output.errors, [
      { field: "outputs.analyses", message: "must end in /" },
      absolutePath("outputs.analyses", "/reveng/analyses"),
    ]);
  });

  test("makes every lens not ready when a path is absolute", () => {
    assertEveryLensNotReady(placementOutput({}, evidencePaths("/docs/")));
  });
});

describe("manifest paths that leave the workspace", () => {
  const LEAVING_ENTRIES = [
    ["a missing directory beside the workspace", "../gone/"],
    ["the parent directory", ".."],
    ["the parent directory with a final slash", "../"],
    ["a file that a subdirectory climbs out to", "docs/../../gone/a.md"],
    ["a glob below the parent directory", "../*.md"],
    ["a ** glob below the parent directory", "../**"],
    ["a glob that a subdirectory climbs out to", "docs/../../**/*.md"],
  ];
  for (const [name, entry] of LEAVING_ENTRIES) {
    test(`reports an evidence entry for ${name} as leaving only`, () => {
      const output = placementOutput({}, evidencePaths(entry));
      assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, entry)]);
      assert.equal(output.valid, false);
    });
  }

  test("reports a sibling directory that holds files as leaving", () => {
    const sibling = basename(outsideDirectory());
    const entry = `../${sibling}/`;
    const output = placementOutput({}, evidencePaths(entry));
    assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, entry)]);
  });

  test("reports a leaving prepared entry under the prepared field", () => {
    const evidence = { transcripts: { paths: ["t/raw.vtt"], prepared: ["../curated/"] } };
    const output = placementOutput({ "t/raw.vtt": "x" }, { evidence });
    assert.deepEqual(output.errors, [
      leavesWorkspace("evidence.transcripts.prepared", "../curated/"),
    ]);
  });

  test("reports every leaving entry in order and not the entries that stay", () => {
    const output = placementOutput({}, evidencePaths("../a/", "docs/a.md", "../b.md"));
    assert.deepEqual(output.errors, [
      leavesWorkspace(PATHS_FIELD, "../a/"),
      leavesWorkspace(PATHS_FIELD, "../b.md"),
    ]);
  });

  test("accepts an entry that climbs out and back into the workspace", () => {
    const output = placementOutput({}, evidencePaths("docs/../docs/a.md"));
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  test("accepts a directory whose name starts with two dots", () => {
    const evidence = evidencePaths("..data/");
    const output = placementOutput({ "..data/a.md": "x" }, evidence);
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  test("makes every lens not ready when an entry leaves the workspace", () => {
    assertEveryLensNotReady(placementOutput({}, evidencePaths("../gone/")));
  });

  test("reports a leaving standards entry under standards", () => {
    const output = placementOutput({}, { standards: ["../std.md"] });
    assert.deepEqual(output.errors, [leavesWorkspace("standards", "../std.md")]);
  });

  test("reports a leaving standards entry that a subdirectory climbs out to", () => {
    const output = placementOutput({}, { standards: ["docs/../../std.md"] });
    assert.deepEqual(output.errors, [leavesWorkspace("standards", "docs/../../std.md")]);
  });

  for (const [key, value] of [
    ["analyses", "../reveng/analyses/"],
    ["prd", "../PRD.md"],
    ["features", "docs/../../features/"],
  ]) {
    test(`reports an outputs.${key} that leaves the workspace`, () => {
      const output = placementOutput({}, outputsWith({ [key]: value }));
      assert.deepEqual(output.errors, [leavesWorkspace(`outputs.${key}`, value)]);
    });
  }

  test("reports a leaving standards entry after the errors of the other fields", () => {
    const output = placementOutput({}, { standards: ["../std.md"], extra: 1 });
    assert.deepEqual(output.errors, [
      { field: "extra", message: "unknown key" },
      leavesWorkspace("standards", "../std.md"),
    ]);
  });
});

describe("manifest symbolic links that leave the workspace", () => {
  test("reports an entry that names a symbolic link to an outside directory", () => {
    const files = { "docs/link": { linkTo: outsideDirectory() } };
    const output = placementOutput(files, evidencePaths("docs/link/"));
    assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, "docs/link/")]);
  });

  test("reports an entry that names a symbolic link to an outside file", () => {
    const files = { "docs/l.md": { linkTo: join(outsideDirectory(), "a.md") } };
    const output = placementOutput(files, evidencePaths("docs/l.md"));
    assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, "docs/l.md")]);
  });

  test("reports a missing path below a symbolic link to an outside directory as leaving", () => {
    const files = { "docs/link": { linkTo: outsideDirectory() } };
    const output = placementOutput(files, evidencePaths("docs/link/gone/"));
    assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, "docs/link/gone/")]);
  });

  test("reports a glob below a symbolic link to an outside directory", () => {
    const files = { "docs/link": { linkTo: outsideDirectory() } };
    const output = placementOutput(files, evidencePaths("docs/link/**"));
    assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, "docs/link/**")]);
  });

  test("reports a directory entry once for every outside file below a link inside it", () => {
    const files = { "docs/link": { linkTo: outsideDirectory() } };
    const output = placementOutput(files, evidencePaths("docs/"));
    assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, "docs/")]);
  });

  test("reports a directory entry whose link names an outside file", () => {
    const files = { "docs/l.md": { linkTo: join(outsideDirectory(), "a.md") } };
    const output = placementOutput(files, evidencePaths("docs/"));
    assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, "docs/")]);
  });

  test("reports a glob whose wildcard reaches an outside file through a link", () => {
    const files = { "docs/link": { linkTo: outsideDirectory() } };
    const output = placementOutput(files, evidencePaths("docs/*/a.md"));
    assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, "docs/*/a.md")]);
  });

  test("reports a ** glob that reaches an outside file through a link", () => {
    const files = { "docs/link": { linkTo: outsideDirectory() } };
    const output = placementOutput(files, evidencePaths("docs/**/b.md"));
    assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, "docs/**/b.md")]);
  });

  test("reports the entry under the prepared field when its link leaves", () => {
    const evidence = { transcripts: { paths: ["t/raw.vtt"], prepared: ["t/curated/"] } };
    const files = { "t/raw.vtt": "x", "t/curated/link": { linkTo: outsideDirectory() } };
    const output = placementOutput(files, { evidence });
    assert.deepEqual(output.errors, [
      leavesWorkspace("evidence.transcripts.prepared", "t/curated/"),
    ]);
  });

  test("ignores a link to an outside directory that the glob never selects", () => {
    const files = { "docs/ref": { linkTo: outsideDirectory() } };
    const output = placementOutput(files, evidencePaths("docs/*.md"));
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  test("accepts a link whose real path stays inside the workspace", () => {
    const files = { "real/a.md": "x", "docs/link": { linkTo: "../real" } };
    const output = placementOutput(files, evidencePaths("docs/**"));
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  test("reports a standards file that is a link to an outside file", () => {
    const files = { "house/std.md": { linkTo: join(outsideDirectory(), "std.md") } };
    const output = placementOutput(files, { standards: ["house/std.md"] });
    assert.deepEqual(output.errors, [leavesWorkspace("standards", "house/std.md")]);
  });

  test("accepts a standards file that is a link to a file inside the workspace", () => {
    const files = { "real/std.md": "x", "house/std.md": { linkTo: "../real/std.md" } };
    const output = placementOutput(files, { standards: ["house/std.md"] });
    assert.deepEqual(output.errors, []);
  });

  test("reports every output below a link to an outside directory", () => {
    const files = { reveng: { linkTo: outsideDirectory() } };
    const output = placementOutput(files, {});
    assert.deepEqual(output.errors, [
      leavesWorkspace("outputs.analyses", "reveng/analyses/"),
      leavesWorkspace("outputs.prd", "reveng/PRD.md"),
      leavesWorkspace("outputs.features", "reveng/features/"),
    ]);
  });

  test("accepts outputs that name directories and files that do not exist yet", () => {
    const output = placementOutput({}, {});
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  test("accepts every path when the workspace is reached through a symbolic link", () => {
    const workspace = buildWorkspace({ "docs/a.md": "x", "house/std.md": "x" });
    const evidence = { documentation: { paths: ["docs/**", "docs/a.md", "docs/"] } };
    const manifest = manifestText({ evidence, lenses: NO_LENS_READS, standards: ["house/std.md"] });
    writeFileSync(join(workspace, "reveng.yaml"), manifest);
    const entrance = join(buildWorkspace({}), "entrance");
    symlinkSync(workspace, entrance);
    const { output } = runValidator(entrance);
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  test("reports an outside link when the workspace is reached through a symbolic link", () => {
    const workspace = buildWorkspace({ "docs/link": { linkTo: outsideDirectory() } });
    const manifest = manifestText({ ...evidencePaths("docs/"), lenses: NO_LENS_READS });
    writeFileSync(join(workspace, "reveng.yaml"), manifest);
    const entrance = join(buildWorkspace({}), "entrance");
    symlinkSync(workspace, entrance);
    const { output } = runValidator(entrance);
    assert.deepEqual(output.errors, [leavesWorkspace(PATHS_FIELD, "docs/")]);
  });
});

function notAnExistingFile(entry) {
  return { field: "standards", message: `${entry} is not an existing file` };
}

describe("manifest standards files", () => {
  test("reports a standards entry that does not exist under standards", () => {
    const output = placementOutput({}, { standards: ["house/std.md"] });
    assert.deepEqual(output.errors, [notAnExistingFile("house/std.md")]);
    assert.equal(output.valid, false);
  });

  test("accepts a standards entry that is an existing file", () => {
    const output = placementOutput({ "house/std.md": "x" }, { standards: ["house/std.md"] });
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  test("accepts a standards entry that is an empty file", () => {
    const output = placementOutput({ "house/std.md": "" }, { standards: ["house/std.md"] });
    assert.deepEqual(output.errors, []);
  });

  test("reports a standards entry that is a directory", () => {
    const output = placementOutput({ "house/std.md": "x" }, { standards: ["house/"] });
    assert.deepEqual(output.errors, [notAnExistingFile("house/")]);
  });

  test("reports a standards entry that is a glob, because standards name files", () => {
    const output = placementOutput({ "house/std.md": "x" }, { standards: ["house/*.md"] });
    assert.deepEqual(output.errors, [notAnExistingFile("house/*.md")]);
  });

  test("reports a standards entry that is a link to a missing file", () => {
    const files = { "house/std.md": { linkTo: "../gone.md" } };
    const output = placementOutput(files, { standards: ["house/std.md"] });
    assert.deepEqual(output.errors, [notAnExistingFile("house/std.md")]);
  });

  test("reports each missing standards entry in order and not the entry that exists", () => {
    const standards = ["one.md", "house/std.md", "two.md"];
    const output = placementOutput({ "house/std.md": "x" }, { standards });
    assert.deepEqual(output.errors, [notAnExistingFile("one.md"), notAnExistingFile("two.md")]);
  });

  test("reports a missing standards entry after the errors of the other fields", () => {
    const output = placementOutput({}, { standards: ["house/std.md"], extra: 1 });
    assert.deepEqual(output.errors, [
      { field: "extra", message: "unknown key" },
      notAnExistingFile("house/std.md"),
    ]);
  });

  test("reports a missing standards entry beside the placement error of an output", () => {
    const changes = { standards: ["house/std.md"], ...outputsWith({ prd: "/PRD.md" }) };
    const output = placementOutput({}, changes);
    assert.deepEqual(output.errors, [
      notAnExistingFile("house/std.md"),
      absolutePath("outputs.prd", "/PRD.md"),
    ]);
  });

  test("makes every lens not ready when a standards file is missing", () => {
    assertEveryLensNotReady(placementOutput({}, { standards: ["house/std.md"] }));
  });
});

describe("manifest unprepared evidence warning", () => {
  const KINDS_PREPARED_FIRST = ["screenshots", "transcripts"];

  function unpreparedOutput(files, kind, lists) {
    return manifestOutput(files, {
      evidence: { [kind]: lists },
      lenses: { ...NO_LENS_READS, domain: [kind] },
    });
  }

  function unpreparedWarning(kind, rawText, preparedText) {
    const message = `paths select ${rawText} but prepared selects ${preparedText}`;
    return { field: `evidence.${kind}`, message };
  }

  function filesIn(directory, ...names) {
    return Object.fromEntries(names.map((name) => [`${directory}/${name}`, "x"]));
  }

  for (const kind of KINDS_PREPARED_FIRST) {
    const raw = { ...filesIn("raw", "a", "b", "c") };
    const lists = { paths: ["raw/"], prepared: ["ready/"] };

    test(`warns under ${kind} for 3 raw and 1 prepared file with both counts`, () => {
      const output = unpreparedOutput({ ...raw, ...filesIn("ready", "a") }, kind, lists);
      assert.deepEqual(output.warnings, [unpreparedWarning(kind, "3 files", "1 file")]);
      assert.deepEqual(output.errors, []);
      assert.equal(output.valid, true);
    });

    test(`warns under ${kind} when the kind has no prepared entry`, () => {
      const output = unpreparedOutput(raw, kind, { paths: ["raw/"] });
      assert.deepEqual(output.warnings, [unpreparedWarning(kind, "3 files", "0 files")]);
    });

    test(`warns under ${kind} for one raw file and no prepared file`, () => {
      const output = unpreparedOutput(filesIn("raw", "a"), kind, { paths: ["raw/"] });
      assert.deepEqual(output.warnings, [unpreparedWarning(kind, "1 file", "0 files")]);
    });

    test(`gives no warning for ${kind} when the counts are equal`, () => {
      const output = unpreparedOutput({ ...raw, ...filesIn("ready", "a", "b", "c") }, kind, lists);
      assert.deepEqual(output.warnings, []);
    });

    test(`gives no warning for ${kind} when prepared holds more files than paths`, () => {
      const files = { ...raw, ...filesIn("ready", "a", "b", "c", "d") };
      assert.deepEqual(unpreparedOutput(files, kind, lists).warnings, []);
    });

    test(`gives no warning for ${kind} that has only prepared entries`, () => {
      const output = unpreparedOutput(filesIn("ready", "a"), kind, { prepared: ["ready/"] });
      assert.deepEqual(output.warnings, []);
    });

    test(`counts the files of every ${kind} entry together`, () => {
      const files = {
        ...filesIn("one", "a"),
        ...filesIn("two", "a", "b"),
        ...filesIn("ready", "a", "b"),
      };
      const lists = { paths: ["one/", "two/"], prepared: ["ready/"] };
      const output = unpreparedOutput(files, kind, lists);
      assert.deepEqual(output.warnings, [unpreparedWarning(kind, "3 files", "2 files")]);
    });

    test(`counts a ${kind} file that two paths entries select once`, () => {
      const files = { ...filesIn("raw", "a"), ...filesIn("ready", "a") };
      const lists = { paths: ["raw/", "raw/a", "raw/*"], prepared: ["ready/"] };
      assert.deepEqual(unpreparedOutput(files, kind, lists).warnings, []);
    });

    test(`counts a ${kind} file once when two links name it`, () => {
      const files = {
        ...filesIn("raw", "a"),
        "raw/l": { linkTo: "a" },
        ...filesIn("ready", "a"),
      };
      const lists = { paths: ["raw/a", "raw/l"], prepared: ["ready/"] };
      assert.deepEqual(unpreparedOutput(files, kind, lists).warnings, []);
    });

    test(`counts a ${kind} prepared file that two prepared entries select once`, () => {
      const files = { ...filesIn("raw", "a", "b"), ...filesIn("ready", "a", "b") };
      const lists = { paths: ["raw/"], prepared: ["ready/a", "ready/a"] };
      assert.deepEqual(unpreparedOutput(files, kind, lists).warnings, [
        unpreparedWarning(kind, "2 files", "1 file"),
      ]);
    });

    test(`keeps the lens states of ${kind} when it warns`, () => {
      const output = unpreparedOutput({ ...raw, ...filesIn("ready", "a") }, kind, lists);
      assert.deepEqual(output.lenses.domain, { ready: true, reason: `reads ${kind}` });
    });
  }

  for (const kind of ["documentation", "decisions", "application-source", "database-source"]) {
    test(`gives no warning for ${kind} with more paths files than prepared files`, () => {
      const files = { ...filesIn("raw", "a", "b", "c"), ...filesIn("ready", "a") };
      const output = unpreparedOutput(files, kind, { paths: ["raw/"], prepared: ["ready/"] });
      assert.deepEqual(output.warnings, []);
    });
  }

  test("warns for each kind in the order of evidence", () => {
    const evidence = {
      transcripts: { paths: ["t/"] },
      documentation: { paths: ["d/"] },
      screenshots: { paths: ["s/"] },
    };
    const files = { ...filesIn("t", "a"), ...filesIn("d", "a"), ...filesIn("s", "a") };
    const lenses = { ...NO_LENS_READS, domain: ["transcripts", "documentation", "screenshots"] };
    const output = manifestOutput(files, { evidence, lenses });
    assert.deepEqual(
      output.warnings.map((warning) => warning.field),
      ["evidence.transcripts", "evidence.screenshots"],
    );
  });

  test("lists the unread kind warnings before the count warnings", () => {
    const evidence = { documentation: { paths: ["d/"] }, transcripts: { paths: ["t/"] } };
    const lenses = { ...NO_LENS_READS, domain: ["transcripts"] };
    const files = { ...filesIn("d", "a"), ...filesIn("t", "a") };
    const output = manifestOutput(files, { evidence, lenses });
    assert.deepEqual(output.warnings, [
      { field: "evidence.documentation", message: "no lens reads this kind" },
      unpreparedWarning("transcripts", "1 file", "0 files"),
    ]);
  });

  test("gives no count warning for a manifest with errors", () => {
    const files = { ...filesIn("raw", "a", "b", "c"), ...filesIn("ready", "a") };
    const evidence = { transcripts: { paths: ["raw/"], prepared: ["ready/"] } };
    const lenses = { ...NO_LENS_READS, domain: ["transcripts"] };
    const output = manifestOutput(files, { evidence, lenses, extra: 1 });
    assert.equal(output.valid, false);
    assert.deepEqual(output.warnings, []);
  });
});

function couldSelect(entry, outputKey, field = PATHS_FIELD) {
  const message = `${entry} could select a file that reveng writes to outputs.${outputKey}`;
  return { field, message };
}

function couldSelectAttempt(entry, field = PATHS_FIELD) {
  const message = `${entry} could select an attempt that reveng writes beside outputs.prd`;
  return { field, message };
}

function overlapOutput(entries, outputs, files = { "docs/a.md": "x" }) {
  return manifestOutput(files, { ...evidencePaths(...entries), ...outputsWith(outputs) });
}

describe("manifest evidence entries that could select outputs", () => {
  const ANALYSES_IN_DOCS = { ...HIDDEN_OUTPUTS, analyses: "docs/reveng/" };

  const COULD_SELECT_ANALYSES = [
    ["a ** below the parent directory", "docs/**", { "docs/a.md": "x" }],
    ["a ** that ends in a file pattern", "docs/**/*.html", { "docs/a.html": "x" }],
    ["a ** before a file name", "docs/**/x.md", { "docs/a/x.md": "x" }],
    ["a leading ** and a file pattern", "**/*.md", { "docs/a.md": "x" }],
    ["a * that stands for the output directory", "docs/*/*.md", { "docs/x/a.md": "x" }],
    ["a pattern that reaches deeper than the output", "docs/*/*/*.md", { "docs/x/y/a.md": "x" }],
    ["a * inside the name of the output directory", "docs/re*/a.md", { "docs/rex/a.md": "x" }],
    ["a ? inside the name of the output directory", "docs/rev?ng/**", { "docs/revxng/a.md": "x" }],
    ["an ancestor directory", "docs", { "docs/a.md": "x" }],
    ["an ancestor directory that ends in a slash", "docs/", { "docs/a.md": "x" }],
    ["the output directory", "docs/reveng/", { "docs/reveng/a.md": "x" }],
    ["a file below the output directory", "docs/reveng/a.md", { "docs/reveng/a.md": "x" }],
    ["a glob below the output directory", "docs/reveng/*.md", { "docs/reveng/a.md": "x" }],
    ["a deep file below the output directory", "docs/reveng/x/y.md", { "docs/reveng/x/y.md": "x" }],
    [
      "a path that a .. segment turns into the output directory",
      "docs/x/../reveng/",
      { "docs/reveng/a.md": "x" },
    ],
    ["the workspace root", ".", { "docs/a.md": "x" }],
    ["the workspace root with a slash", "./", { "docs/a.md": "x" }],
  ];
  for (const [name, entry, files] of COULD_SELECT_ANALYSES) {
    test(`reports an entry that is ${name}`, () => {
      const output = overlapOutput([entry], ANALYSES_IN_DOCS, files);
      assert.deepEqual(output.errors, [couldSelect(entry, "analyses")]);
      assert.equal(output.valid, false);
    });
  }

  const CANNOT_SELECT_ANALYSES = [
    ["a * that stands for the files of the parent directory", "docs/*", { "docs/a.md": "x" }],
    ["a file pattern of the parent directory", "docs/*.md", { "docs/a.md": "x" }],
    ["a file of the parent directory", "docs/a.md", { "docs/a.md": "x" }],
    ["a directory that continues the name", "docs/reveng-old/", { "docs/reveng-old/a": "x" }],
    ["a directory that starts the output name", "docs/rev/", { "docs/rev/a": "x" }],
    ["a file named like the output directory", "docs/reveng.md", { "docs/reveng.md": "x" }],
    ["a sibling directory", "other/**", { "other/a.md": "x" }],
    ["a glob of a sibling directory", "src/**/*.md", { "src/a/b.md": "x" }],
    ["a * that cannot stand for the output name", "docs/x*/*.md", { "docs/xy/a.md": "x" }],
    ["a path that a .. segment turns into a sibling", "docs/x/../a.md", { "docs/a.md": "x" }],
  ];
  for (const [name, entry, files] of CANNOT_SELECT_ANALYSES) {
    test(`accepts an entry that is ${name}`, () => {
      assert.deepEqual(overlapOutput([entry], ANALYSES_IN_DOCS, files).errors, []);
    });
  }

  test("accepts evidence/** with the default outputs", () => {
    const output = overlapOutput(["evidence/**"], {}, { "evidence/a.md": "x" });
    assert.deepEqual(output.errors, []);
    assert.equal(output.valid, true);
  });

  test("reports an entry for features as it does for analyses", () => {
    const outputs = { ...HIDDEN_OUTPUTS, features: "docs/features/" };
    const output = overlapOutput(["docs/**"], outputs);
    assert.deepEqual(output.errors, [couldSelect("docs/**", "features")]);
  });

  test("reports an entry that could select a file below a dot output directory it names", () => {
    const files = { "docs/.reveng/a.md": "x" };
    const outputs = { ...HIDDEN_OUTPUTS, analyses: "docs/.reveng/" };
    const entries = [
      "docs/.reveng/",
      "docs/.reveng/**",
      "docs/.reveng/*.md",
      "docs/**/.reveng/*.md",
      "**/.reveng/**",
    ];
    for (const entry of entries) {
      const output = overlapOutput([entry], outputs, files);
      assert.deepEqual(output.errors, [couldSelect(entry, "analyses")]);
    }
  });

  test("accepts an entry whose wildcards cannot reach a dot output directory", () => {
    const files = { "docs/a.md": "x", "docs/x/a.md": "x", "docs/x/x.md": "x" };
    const outputs = { ...HIDDEN_OUTPUTS, analyses: "docs/.reveng/" };
    for (const entry of ["docs/**", "docs/", "docs/*/*.md", "**/*.md", "docs/**/x.md", "."]) {
      assert.deepEqual(overlapOutput([entry], outputs, files).errors, [], entry);
    }
  });

  test("accepts an entry in the workspace that cannot reach a dot output at the root", () => {
    assert.deepEqual(overlapOutput(["**"], HIDDEN_OUTPUTS).errors, []);
  });

  describe("for the prd file", () => {
    const PRD_IN_REVENG = { ...HIDDEN_OUTPUTS, prd: "reveng/PRD.md" };

    const COULD_SELECT_PRD = [
      ["the file", "reveng/PRD.md", { "reveng/PRD.md": "x" }],
      ["a glob that names the file", "reveng/*.md", { "reveng/PRD.md": "x" }],
      ["a glob with a ? in the file name", "reveng/P?D.md", { "reveng/PRD.md": "x" }],
      ["a glob with a * in the file name", "reveng/PRD*", { "reveng/PRD.md": "x" }],
      ["a leading ** and the file name", "**/PRD.md", { "reveng/PRD.md": "x" }],
      ["a ** between the directory and the file", "reveng/**/PRD.md", { "reveng/PRD.md": "x" }],
      ["a * that stands for the directory", "*/PRD.md", { "reveng/PRD.md": "x" }],
      ["the directory of the file", "reveng/", { "reveng/a.md": "x" }],
      ["the final ** of the directory", "reveng/**", { "reveng/a.md": "x" }],
      ["the workspace root", ".", { "reveng/a.md": "x" }],
    ];
    for (const [name, entry, files] of COULD_SELECT_PRD) {
      test(`reports an entry that is ${name}`, () => {
        const output = overlapOutput([entry], PRD_IN_REVENG, files);
        assert.deepEqual(output.errors, [couldSelect(entry, "prd")]);
      });
    }

    const CANNOT_SELECT_PRD = [
      ["a glob of another extension", "reveng/*.txt", { "reveng/a.txt": "x" }],
      ["a file of another name", "reveng/a.md", { "reveng/a.md": "x" }],
      ["a file name that continues the name", "reveng/PRD.md.bak", { "reveng/PRD.md.bak": "x" }],
      ["a glob one directory too deep", "reveng/*/x.md", { "reveng/d/x.md": "x" }],
      ["a glob one directory too shallow", "*.md", { "a.md": "x" }],
      ["a sibling directory", "docs/**", { "docs/a.md": "x" }],
    ];
    for (const [name, entry, files] of CANNOT_SELECT_PRD) {
      test(`accepts an entry that is ${name}`, () => {
        assert.deepEqual(overlapOutput([entry], PRD_IN_REVENG, files).errors, []);
      });
    }

    test("accepts a glob whose wildcards cannot reach a prd file in a dot directory", () => {
      const outputs = { ...HIDDEN_OUTPUTS, prd: ".reveng/PRD.md" };
      const output = overlapOutput(["**/*.md"], outputs, { "docs/a.md": "x" });
      assert.deepEqual(output.errors, []);
    });

    test("reports a glob that names the dot directory of the prd file", () => {
      const outputs = { ...HIDDEN_OUTPUTS, prd: ".reveng/PRD.md" };
      const entry = ".reveng/*.md";
      const output = overlapOutput([entry], outputs, { ".reveng/PRD.md": "x" });
      assert.deepEqual(output.errors, [couldSelect(entry, "prd")]);
    });

    test("reports a prd file inside a directory that an entry names", () => {
      const outputs = { ...HIDDEN_OUTPUTS, prd: "docs/product.md" };
      const output = overlapOutput(["docs/*.md"], outputs, { "docs/a.md": "x" });
      assert.deepEqual(output.errors, [couldSelect("docs/*.md", "prd")]);
    });

    const ATTEMPT = { "reveng/.attempts/PRD.1.md": "x" };

    const COULD_SELECT_ATTEMPTS = [
      ["the attempts directory", "reveng/.attempts/", ATTEMPT],
      ["the attempts directory without a final slash", "reveng/.attempts", ATTEMPT],
      ["a glob below the attempts directory", "reveng/.attempts/*.md", ATTEMPT],
      ["a final ** below the attempts directory", "reveng/.attempts/**", ATTEMPT],
      ["a file in the attempts directory", "reveng/.attempts/PRD.1.md", ATTEMPT],
      ["a leading ** and the attempts directory", "**/.attempts/*.md", ATTEMPT],
      ["a * in the name of the attempts directory", "reveng/.a*/*.md", ATTEMPT],
    ];
    for (const [name, entry, files] of COULD_SELECT_ATTEMPTS) {
      test(`reports an entry that is ${name}`, () => {
        const output = overlapOutput([entry], PRD_IN_REVENG, files);
        assert.deepEqual(output.errors, [couldSelectAttempt(entry)]);
        assert.equal(output.valid, false);
      });
    }

    const CANNOT_SELECT_ATTEMPTS = [
      ["an attempts directory beside the directory", "docs/.attempts/", "docs/.attempts/a.md"],
      ["a directory named attempts with no dot", "reveng/attempts/", "reveng/attempts/a.md"],
      [
        "a directory that continues the attempts name",
        "reveng/.attempts-old/",
        "reveng/.attempts-old/a.md",
      ],
      ["an attempts directory at the workspace root", ".attempts/", ".attempts/a.md"],
      [
        "an attempts directory below the directory",
        "reveng/x/.attempts/",
        "reveng/x/.attempts/a.md",
      ],
      ["a ** that cannot reach a dot directory", "reveng/**/a.md", "reveng/x/a.md"],
    ];
    for (const [name, entry, file] of CANNOT_SELECT_ATTEMPTS) {
      test(`accepts an entry that is ${name}`, () => {
        const output = overlapOutput([entry], PRD_IN_REVENG, { [file]: "x" });
        assert.deepEqual(output.errors, []);
        assert.equal(output.valid, true);
      });
    }

    test("takes the attempts directory from the directory of the prd file", () => {
      const outputs = { ...HIDDEN_OUTPUTS, prd: "docs/product.md" };
      const reported = overlapOutput(["docs/.attempts/"], outputs, { "docs/.attempts/a.md": "x" });
      assert.deepEqual(reported.errors, [couldSelectAttempt("docs/.attempts/")]);
      const accepted = overlapOutput(["reveng/.attempts/"], outputs, ATTEMPT);
      assert.deepEqual(accepted.errors, []);
    });

    test("takes the attempts directory at the workspace root for a prd file there", () => {
      const outputs = { ...HIDDEN_OUTPUTS, prd: "PRD.md" };
      const output = overlapOutput([".attempts/"], outputs, { ".attempts/a.md": "x" });
      assert.deepEqual(output.errors, [couldSelectAttempt(".attempts/")]);
    });

    test("takes the attempts directory below a dot directory of the prd file", () => {
      const outputs = { ...HIDDEN_OUTPUTS, prd: ".reveng/PRD.md" };
      const entry = ".reveng/.attempts/*.md";
      const output = overlapOutput([entry], outputs, { ".reveng/.attempts/a.md": "x" });
      assert.deepEqual(output.errors, [couldSelectAttempt(entry)]);
    });

    test("reports an attempts entry under the field of its own list", () => {
      const evidence = { documentation: { paths: ["docs/"], prepared: ["reveng/.attempts/"] } };
      const files = { "docs/a.md": "x", ...ATTEMPT };
      const output = manifestOutput(files, { evidence, ...outputsWith(PRD_IN_REVENG) });
      assert.deepEqual(output.errors, [
        couldSelectAttempt("reveng/.attempts/", "evidence.documentation.prepared"),
      ]);
    });

    test("reports an entry that could select the prd file and its attempts as the prd file", () => {
      const files = { "reveng/PRD.md": "x", ...ATTEMPT };
      const output = overlapOutput(["reveng/"], PRD_IN_REVENG, files);
      assert.deepEqual(output.errors, [couldSelect("reveng/", "prd")]);
    });

    test("does not judge the attempts directory of a prd output that lacks its .md ending", () => {
      const outputs = { ...HIDDEN_OUTPUTS, prd: "reveng/PRD" };
      const output = overlapOutput(["reveng/.attempts/"], outputs, ATTEMPT);
      assert.deepEqual(output.errors, [{ field: "outputs.prd", message: "must end in .md" }]);
    });
  });

  test("reports each output that one entry could select, in the order of outputs", () => {
    const output = overlapOutput(["reveng/"], {}, { "reveng/a.md": "x" });
    assert.deepEqual(output.errors, [
      couldSelect("reveng/", "analyses"),
      couldSelect("reveng/", "prd"),
      couldSelect("reveng/", "features"),
    ]);
  });

  test("reports a lone ** against every output with the default layout", () => {
    const output = overlapOutput(["**"], {});
    assert.deepEqual(
      output.errors.map((error) => error.message),
      ["analyses", "prd", "features"].map((key) => couldSelect("**", key).message),
    );
  });

  test("reports an entry under the field of its own list", () => {
    const evidence = { documentation: { paths: ["src/"], prepared: ["docs/**"] } };
    const files = { "src/a.md": "x", "docs/a.md": "x" };
    const output = manifestOutput(files, { evidence, ...outputsWith(ANALYSES_IN_DOCS) });
    assert.deepEqual(output.errors, [
      couldSelect("docs/**", "analyses", "evidence.documentation.prepared"),
    ]);
  });

  test("reports each entry of each kind in evidence order and leaves the others alone", () => {
    const evidence = {
      documentation: { paths: ["docs/a.md", "docs/**"] },
      transcripts: { paths: ["t/"], prepared: ["docs/reveng/*.md"] },
    };
    const files = { "docs/a.md": "x", "t/a": "x", "docs/reveng/b.md": "x" };
    const output = manifestOutput(files, { evidence, ...outputsWith(ANALYSES_IN_DOCS) });
    assert.deepEqual(output.errors, [
      couldSelect("docs/**", "analyses", "evidence.documentation.paths"),
      couldSelect("docs/reveng/*.md", "analyses", "evidence.transcripts.prepared"),
    ]);
  });

  test("reports an entry whether or not the output exists", () => {
    const existing = { "docs/a.md": "x", "docs/reveng/old.md": "x" };
    const absent = { "docs/a.md": "x" };
    for (const files of [existing, absent]) {
      const output = overlapOutput(["docs/**"], ANALYSES_IN_DOCS, files);
      assert.deepEqual(output.errors, [couldSelect("docs/**", "analyses")]);
    }
  });

  test("reports an entry that selects no file beside the output it could select", () => {
    const output = overlapOutput(["docs/**"], ANALYSES_IN_DOCS, {});
    assert.deepEqual(output.errors, [
      noFileMatches(PATHS_FIELD, "docs/**"),
      couldSelect("docs/**", "analyses"),
    ]);
  });

  test("reports the overlap after the errors of the other fields", () => {
    const changes = {
      ...evidencePaths("docs/**"),
      ...outputsWith(ANALYSES_IN_DOCS),
      standards: ["std.md"],
    };
    const output = manifestOutput({ "docs/a.md": "x" }, changes);
    assert.deepEqual(output.errors, [
      notAnExistingFile("std.md"),
      couldSelect("docs/**", "analyses"),
    ]);
  });

  test("gives no warning and makes every lens not ready for an entry that overlaps", () => {
    const output = overlapOutput(["docs/**"], ANALYSES_IN_DOCS);
    assert.deepEqual(output.warnings, []);
    assertEveryLensNotReady(output);
  });

  test("judges an output directory at the workspace root against every entry", () => {
    const output = overlapOutput(["docs/a.md"], { ...HIDDEN_OUTPUTS, analyses: "./" });
    assert.deepEqual(output.errors, [couldSelect("docs/a.md", "analyses")]);
  });

  test("does not judge an entry that is empty, which selects no file", () => {
    const output = overlapOutput([""], {}, { "docs/a.md": "x" });
    assert.deepEqual(output.errors, [noFileMatches(PATHS_FIELD, "")]);
  });

  test("does not judge an output that lacks its final / or its .md ending", () => {
    const outputs = { analyses: "docs/reveng", prd: "docs/PRD", features: "docs/features" };
    const output = overlapOutput(["docs/**"], outputs);
    assert.deepEqual(output.errors, [
      { field: "outputs.analyses", message: "must end in /" },
      { field: "outputs.prd", message: "must end in .md" },
      { field: "outputs.features", message: "must end in /" },
    ]);
  });

  test("does not judge an output that is not a string", () => {
    const output = overlapOutput(["docs/**"], { analyses: 5, prd: null, features: ["docs/"] });
    assert.deepEqual(output.errors, [
      { field: "outputs.analyses", message: "must be a string" },
      { field: "outputs.prd", message: "must be a string" },
      { field: "outputs.features", message: "must be a string" },
    ]);
  });

  test("does not judge an output or an entry that is an absolute path", () => {
    const output = overlapOutput(["/out/**"], { analyses: "/out/" });
    assert.deepEqual(output.errors, [
      absolutePath(PATHS_FIELD, "/out/**"),
      absolutePath("outputs.analyses", "/out/"),
    ]);
  });

  test("reports an entry that climbs out of the workspace and back into every output", () => {
    const workspace = buildWorkspace({ "reveng/a.md": "x" });
    const entry = `../${basename(workspace)}/reveng/`;
    const output = manifestOutputIn(workspace, evidencePaths(entry));
    assert.deepEqual(output.errors, [
      couldSelect(entry, "analyses"),
      couldSelect(entry, "prd"),
      couldSelect(entry, "features"),
    ]);
  });

  test("reports an entry that could select an output that climbs out and back in", () => {
    const workspace = buildWorkspace({ "docs/a.md": "x" });
    const analyses = `../${basename(workspace)}/docs/reveng/`;
    const output = manifestOutputIn(workspace, {
      ...evidencePaths("docs/"),
      ...outputsWith({ ...HIDDEN_OUTPUTS, analyses }),
    });
    assert.deepEqual(output.errors, [couldSelect("docs/", "analyses")]);
  });

  test("does not judge an output or an entry that leaves the workspace", () => {
    const output = overlapOutput(["../out/**"], { analyses: "../out/" });
    assert.deepEqual(output.errors, [
      leavesWorkspace(PATHS_FIELD, "../out/**"),
      leavesWorkspace("outputs.analyses", "../out/"),
    ]);
  });

  test("gives no overlap error when outputs is not a mapping", () => {
    const output = manifestOutput({ "docs/a.md": "x" }, { outputs: "reveng/" });
    assert.deepEqual(output.errors, [{ field: "outputs", message: "must be a mapping" }]);
  });
});

describe("selectFiles", () => {
  function selected(files, entry) {
    const workspace = buildWorkspace(files);
    return selectFiles(workspace, entry)
      .map((file) => relative(workspace, file))
      .sort();
  }

  test("selects every file below a named directory, however deep", () => {
    const files = { "docs/a.md": "x", "docs/x/y/b.md": "x", "other/c.md": "x" };
    assert.deepEqual(selected(files, "docs/"), ["docs/a.md", "docs/x/y/b.md"]);
  });

  test("selects every file below the directory that a dir/** glob names", () => {
    const files = { "dir/a.md": "x", "dir/x/y/b.png": "x", "other/c.md": "x" };
    assert.deepEqual(selected(files, "dir/**"), ["dir/a.md", "dir/x/y/b.png"]);
  });

  test("selects only the workspace root files that a *.html glob matches", () => {
    const files = { "a.html": "x", "b.txt": "x", "docs/c.html": "x" };
    assert.deepEqual(selected(files, "*.html"), ["a.html"]);
  });

  test("skips a dot directory and a dot file below a named directory", () => {
    const files = { "docs/a.md": "x", "docs/.hidden/b.md": "x", "docs/.env": "x" };
    assert.deepEqual(selected(files, "docs/"), ["docs/a.md"]);
  });

  test("skips a dot directory below the directory that a dir/** glob names", () => {
    const files = { "dir/a.md": "x", "dir/.hidden/b.md": "x" };
    assert.deepEqual(selected(files, "dir/**"), ["dir/a.md"]);
  });

  test("selects nothing for an empty entry", () => {
    assert.deepEqual(selected({ "a.md": "x" }, ""), []);
  });

  test("selects nothing for a path that does not exist", () => {
    assert.deepEqual(selected({ "a.md": "x" }, "docs/"), []);
  });
});
