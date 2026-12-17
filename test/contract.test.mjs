import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { parseTemplate } from "../scripts/lib/template.mjs";

const contractScript = fileURLToPath(new URL("../scripts/contract.mjs", import.meta.url));
const SAMPLE_FILE = "sample-analysis.md";
const sample = readFileSync(
  fileURLToPath(new URL(`contract/${SAMPLE_FILE}`, import.meta.url)),
  "utf8",
);
const OUTPUT_LIMIT_BYTES = 61_440;

const workspace = mkdtempSync(join(tmpdir(), "reveng-contract-"));
mkdirSync(join(workspace, "out"));
writeFileSync(join(workspace, "out/document.md"), "# Document\n");

after(() => {
  rmSync(workspace, { recursive: true, force: true });
});

function writeTemplate(text, fileName = SAMPLE_FILE) {
  const directory = mkdtempSync(join(workspace, "template-"));
  const path = join(directory, fileName);
  writeFileSync(path, text);
  return path;
}

const samplePath = writeTemplate(sample);

function runRaw(input) {
  const result = spawnSync(process.execPath, [contractScript], {
    input,
    encoding: "utf8",
    timeout: 20_000,
  });
  return { status: result.status, stdout: result.stdout, output: JSON.parse(result.stdout) };
}

function run(changes = {}) {
  const request = {
    workspace,
    document: "out/document.md",
    template: samplePath,
    cite: { files: [] },
    ...changes,
  };
  return runRaw(JSON.stringify(request));
}

function requestMessages(result) {
  return result.output.problems.map((problem) => problem.message);
}

function assertOnlyRequestProblems(result, messages) {
  assert.deepEqual(requestMessages(result), messages);
  for (const problem of result.output.problems) {
    assert.equal(problem.line, 0);
    assert.equal(problem.check, "request");
  }
}

function changeSample(from, to) {
  assert.ok(sample.includes(from), `the sample holds ${from}`);
  return sample.replace(from, to);
}

describe("contract script with a well-formed request", () => {
  test("reports no request problem and no omitted problem", () => {
    const result = run();
    assert.equal(result.status, 0);
    assert.deepEqual(
      result.output.problems.filter((problem) => problem.check === "request"),
      [],
    );
    assert.equal(result.output.omitted, 0);
    assert.equal(result.output.promoted, null);
  });

  test("gives the verdict ok exactly when it lists no problem", () => {
    const { output } = run();
    assert.equal(output.verdict, output.problems.length === 0 ? "ok" : "blocked");
    assert.equal(output.verdict, "ok");
  });

  test("prints exactly one JSON object with the four result fields", () => {
    const { stdout, output } = run();
    assert.deepEqual(Object.keys(output), ["verdict", "problems", "omitted", "promoted"]);
    assert.equal(stdout, `${JSON.stringify(output)}\n`);
  });

  test("accepts cite kinds, a manifest, and promote with package", () => {
    const result = run({
      cite: { kinds: ["screenshots"] },
      manifest: "other.yaml",
      promote: "out/final.md",
      package: workspace,
    });
    assert.deepEqual(result.output.problems, []);
  });

  test("resolves the document against the workspace, not the working directory", () => {
    assert.deepEqual(requestMessages(run({ document: "out/document.md" })), []);
    assert.deepEqual(requestMessages(run({ document: "document.md" })), [
      `document: cannot read ${join(workspace, "document.md")} (ENOENT)`,
    ]);
  });
});

describe("contract script request fields", () => {
  for (const field of ["workspace", "document", "template", "cite"]) {
    test(`blocks a request without ${field}`, () => {
      const result = run({ [field]: undefined });
      assert.equal(result.status, 0);
      assert.equal(result.output.verdict, "blocked");
      assertOnlyRequestProblems(result, [`${field}: missing`]);
    });
  }

  for (const field of ["workspace", "document", "template", "manifest", "promote", "package"]) {
    for (const value of [5, null, ["a"], { a: "b" }, true, ""]) {
      test(`blocks ${field} of ${JSON.stringify(value)}`, () => {
        const result = run({ package: workspace, [field]: value });
        assert.equal(result.output.verdict, "blocked");
        assert.ok(
          requestMessages(result).includes(`${field}: must be a non-empty string`),
          requestMessages(result).join("\n"),
        );
        assert.ok(result.output.problems.every((problem) => problem.check === "request"));
      });
    }
  }

  test("reports every malformed field in one run", () => {
    const result = run({ workspace: 1, document: 2, template: 3, cite: 4, manifest: 5 });
    assertOnlyRequestProblems(result, [
      "workspace: must be a non-empty string",
      "document: must be a non-empty string",
      "template: must be a non-empty string",
      "cite: must be an object with only kinds or only files",
      "manifest: must be a non-empty string",
    ]);
  });
});

describe("contract script cite forms", () => {
  const NOT_ONE_FORM = "cite: must be an object with only kinds or only files";

  for (const cite of [
    {},
    { kinds: [], files: [] },
    { other: [] },
    { kinds: [], other: 1 },
    { files: [], other: [] },
    [],
    ["kinds"],
    "kinds",
    null,
    7,
  ]) {
    test(`blocks cite ${JSON.stringify(cite)}`, () => {
      assertOnlyRequestProblems(run({ cite }), [NOT_ONE_FORM]);
    });
  }

  for (const form of ["kinds", "files"]) {
    for (const value of ["a", [1], ["a", 2], null, { a: "b" }]) {
      test(`blocks cite ${form} of ${JSON.stringify(value)}`, () => {
        assertOnlyRequestProblems(run({ cite: { [form]: value } }), [
          `cite.${form}: must be a list of strings`,
        ]);
      });
    }

    test(`accepts cite ${form} of an empty list and of a list of strings`, () => {
      assert.deepEqual(run({ cite: { [form]: [] } }).output.problems, []);
      assert.deepEqual(run({ cite: { [form]: ["a", "b"] } }).output.problems, []);
    });
  }
});

describe("contract script promote and package", () => {
  test("blocks promote without package", () => {
    assertOnlyRequestProblems(run({ promote: "out/final.md" }), [
      "package: required when promote is present",
    ]);
  });

  test("blocks a malformed promote without package with both problems", () => {
    assertOnlyRequestProblems(run({ promote: 5 }), [
      "promote: must be a non-empty string",
      "package: required when promote is present",
    ]);
  });

  test("accepts package without promote", () => {
    assert.deepEqual(run({ package: workspace }).output.problems, []);
  });
});

describe("contract script document and template files", () => {
  test("blocks a document that does not exist", () => {
    const result = run({ document: "out/missing.md" });
    assert.equal(result.output.verdict, "blocked");
    assertOnlyRequestProblems(result, [
      `document: cannot read ${join(workspace, "out/missing.md")} (ENOENT)`,
    ]);
  });

  test("blocks a document that is a directory", () => {
    assertOnlyRequestProblems(run({ document: "out" }), [
      `document: cannot read ${join(workspace, "out")} (EISDIR)`,
    ]);
  });

  test("blocks a template that does not exist", () => {
    const missing = join(workspace, "no-such-template.md");
    assertOnlyRequestProblems(run({ template: missing }), [
      `template: cannot read ${missing} (ENOENT)`,
    ]);
  });

  test("blocks a template that is a directory", () => {
    assertOnlyRequestProblems(run({ template: workspace }), [
      `template: cannot read ${workspace} (EISDIR)`,
    ]);
  });

  test("reports the document, the template and a field problem together", () => {
    const missingTemplate = join(workspace, "no-such-template.md");
    const result = run({ document: "out/missing.md", template: missingTemplate, cite: {} });
    assertOnlyRequestProblems(result, [
      "cite: must be an object with only kinds or only files",
      `document: cannot read ${join(workspace, "out/missing.md")} (ENOENT)`,
      `template: cannot read ${missingTemplate} (ENOENT)`,
    ]);
  });

  test("reads the template when the workspace is malformed", () => {
    const missing = join(workspace, "no-such-template.md");
    assertOnlyRequestProblems(run({ workspace: 5, template: missing }), [
      "workspace: must be a non-empty string",
      `template: cannot read ${missing} (ENOENT)`,
    ]);
  });

  test("reads the document when the template is malformed", () => {
    assertOnlyRequestProblems(run({ template: 5, document: "out/missing.md" }), [
      "template: must be a non-empty string",
      `document: cannot read ${join(workspace, "out/missing.md")} (ENOENT)`,
    ]);
  });
});

describe("contract script template problems", () => {
  test("reports each parseTemplate problem as a request problem", () => {
    const text = changeSample("document: sample-analysis\n", "document: sample-analysis\nextra: 1\n")
      .replace("## Open conflicts\n\n<!-- One row", "## Open conflicting\n\n<!-- One row")
      .replace("  SCN: { section: \"## Open conflicts\", conflicts: true }\n", "");
    const expected = parseTemplate(text, SAMPLE_FILE).problems;
    assert.ok(expected.length >= 3, expected.join("\n"));
    const result = run({ template: writeTemplate(text) });
    assert.equal(result.output.verdict, "blocked");
    assertOnlyRequestProblems(
      result,
      expected.map((problem) => `template: ${problem}`),
    );
  });

  test("reports a template without frontmatter", () => {
    const text = sample.replace(/^---\n[\s\S]*?\n---\n/, "");
    assertOnlyRequestProblems(run({ template: writeTemplate(text) }), [
      "template: no YAML frontmatter between two --- lines",
    ]);
  });

  test("parses the template under its own file name", () => {
    const path = writeTemplate(sample, "renamed-analysis.md");
    const expected = parseTemplate(sample, "renamed-analysis.md").problems;
    assert.equal(expected.length, 1);
    assertOnlyRequestProblems(run({ template: path }), [`template: ${expected[0]}`]);
  });
});

describe("contract script unusable requests", () => {
  for (const input of ["", "not json", "{", '{"workspace":']) {
    test(`blocks the input ${JSON.stringify(input)} as invalid JSON`, () => {
      const result = runRaw(input);
      assert.equal(result.status, 0);
      assert.equal(result.output.verdict, "blocked");
      assert.equal(result.output.problems.length, 1);
      assert.match(result.output.problems[0].message, /^the request is not valid JSON: /);
      assert.equal(result.output.problems[0].line, 0);
      assert.equal(result.output.problems[0].check, "request");
    });
  }

  for (const input of ["null", "[]", '"text"', "7", "true"]) {
    test(`blocks the JSON value ${input} as not an object`, () => {
      const result = runRaw(input);
      assert.equal(result.status, 0);
      assert.equal(result.output.verdict, "blocked");
      assertOnlyRequestProblems(result, ["the request must be a JSON object"]);
    });
  }

  test("reports the missing fields of an empty object", () => {
    assertOnlyRequestProblems(runRaw("{}"), [
      "workspace: missing",
      "document: missing",
      "template: missing",
      "cite: missing",
    ]);
  });
});

function manyBadPrefixes(count, { padding = "" } = {}) {
  const ids = {};
  for (let index = 0; index < count; index += 1) {
    ids[`P${String(index).padStart(3, "0")}${padding}`] = { section: "## 1. Items" };
  }
  const frontmatter = stringify({ document: "sample-analysis", ids });
  return `---\n${frontmatter}---\n\n# Sample\n\n## 1. Items\n\n## Open conflicts\n\n## Sources\n`;
}

function documentNamedTemplate(name) {
  return changeSample("document: sample-analysis", `document: ${JSON.stringify(name)}`);
}

describe("contract script output limits", () => {
  test("lists the first 100 problems in order and counts the rest as omitted", () => {
    const text = manyBadPrefixes(150);
    const total = parseTemplate(text, SAMPLE_FILE).problems.length;
    assert.equal(total, 151);
    const result = run({ template: writeTemplate(text) });
    assert.equal(result.output.verdict, "blocked");
    assert.equal(result.output.problems.length, 100);
    assert.equal(result.output.omitted, 51);
    result.output.problems.forEach((problem, index) => {
      assert.match(problem.message, new RegExp(`^template: ids\\.P${String(index).padStart(3, "0")}:`));
    });
  });

  test("lists every problem and omits none at exactly 100", () => {
    const text = manyBadPrefixes(99);
    assert.equal(parseTemplate(text, SAMPLE_FILE).problems.length, 100);
    const result = run({ template: writeTemplate(text) });
    assert.equal(result.output.problems.length, 100);
    assert.equal(result.output.omitted, 0);
  });

  test("keeps the order in which the problems were found", () => {
    const result = run({ document: 5, template: 6, cite: 7, workspace: 8 });
    assert.deepEqual(requestMessages(result), [
      "workspace: must be a non-empty string",
      "document: must be a non-empty string",
      "template: must be a non-empty string",
      "cite: must be an object with only kinds or only files",
    ]);
  });

  test("leaves a message of 300 characters whole and cuts one of 301", () => {
    const messageOf = (nameLength) =>
      run({ template: writeTemplate(documentNamedTemplate("a".repeat(nameLength))) }).output
        .problems[0].message;
    const oneCharacter = messageOf(1);
    const exact = messageOf(300 - oneCharacter.length + 1);
    const over = messageOf(300 - oneCharacter.length + 2);
    assert.equal(exact.length, 300);
    assert.ok(exact.endsWith("sample-analysis"));
    assert.equal(over.length, 300);
    assert.ok(over.endsWith("file name without .md, sample-analysi"));
  });

  test("cuts a message of euro signs to 300 characters", () => {
    const result = run({ template: writeTemplate(documentNamedTemplate("€".repeat(400))) });
    const message = result.output.problems[0].message;
    assert.equal(Array.from(message).length, 300);
    assert.ok(message.startsWith(`template: document: "${"€".repeat(10)}`));
    assert.ok(message.endsWith("€€€"));
  });

  test("cuts a message of astral characters without splitting a surrogate pair", () => {
    const result = run({ template: writeTemplate(documentNamedTemplate("😀".repeat(400))) });
    const message = result.output.problems[0].message;
    assert.equal(Array.from(message).length, 300);
    assert.ok(message.endsWith("😀"));
    assert.ok(message.isWellFormed());
  });

  test("drops problems from the end until stdout is at most 61,440 bytes", () => {
    const text = manyBadPrefixes(150, { padding: "€".repeat(400) });
    const total = parseTemplate(text, SAMPLE_FILE).problems.length;
    const result = run({ template: writeTemplate(text) });
    const bytes = Buffer.byteLength(result.stdout);
    const listed = result.output.problems.length;
    assert.ok(bytes <= OUTPUT_LIMIT_BYTES, `${bytes} bytes`);
    assert.ok(bytes > OUTPUT_LIMIT_BYTES - 2_000, `${bytes} bytes is far below the limit`);
    assert.ok(listed > 0 && listed < 100, `${listed} problems listed`);
    assert.equal(listed + result.output.omitted, total);
    result.output.problems.forEach((problem, index) => {
      assert.match(problem.message, new RegExp(`^template: ids\\.P${String(index).padStart(3, "0")}`));
    });
  });
});

const ADJUSTABLE_ENTRIES = 4;
const LONGEST_ADJUSTMENT = 240;

function templateAdjustedBy(fixedEntries, extraCharacters) {
  const ids = {};
  for (let index = 0; index < fixedEntries; index += 1) {
    ids[`P${String(index).padStart(3, "0")}${"€".repeat(200)}`] = { section: "## 1. Items" };
  }
  let remaining = extraCharacters;
  for (let index = 0; index < ADJUSTABLE_ENTRIES; index += 1) {
    const padding = Math.min(remaining, LONGEST_ADJUSTMENT);
    remaining -= padding;
    ids[`Q${index}${"a".repeat(padding)}`] = { section: "## 1. Items" };
  }
  const frontmatter = stringify({ document: "sample-analysis", ids });
  return `---\n${frontmatter}---\n\n# Sample\n\n## 1. Items\n\n## Open conflicts\n\n## Sources\n`;
}

function stdoutBytesWhenNothingIsDropped(templateText) {
  const problems = parseTemplate(templateText, SAMPLE_FILE).problems.map((message) => ({
    line: 0,
    check: "request",
    message: `template: ${message}`,
  }));
  const result = { verdict: "blocked", problems, omitted: 0, promoted: null };
  return Buffer.byteLength(`${JSON.stringify(result)}\n`);
}

function templateWhoseStdoutIs(bytes) {
  for (let fixedEntries = 0; fixedEntries < 100; fixedEntries += 1) {
    const extra = bytes - stdoutBytesWhenNothingIsDropped(templateAdjustedBy(fixedEntries, 0));
    if (extra >= 0 && extra <= ADJUSTABLE_ENTRIES * LONGEST_ADJUSTMENT) {
      return templateAdjustedBy(fixedEntries, extra);
    }
  }
  throw new Error(`no template prints ${bytes} bytes`);
}

describe("contract script output limit boundary", () => {
  test("lists every problem when stdout, with its newline, is exactly 61,440 bytes", () => {
    const text = templateWhoseStdoutIs(OUTPUT_LIMIT_BYTES);
    const total = parseTemplate(text, SAMPLE_FILE).problems.length;
    assert.ok(total <= 100, `${total} problems`);
    const result = run({ template: writeTemplate(text) });
    assert.equal(Buffer.byteLength(result.stdout), OUTPUT_LIMIT_BYTES);
    assert.equal(result.output.problems.length, total);
    assert.equal(result.output.omitted, 0);
  });

  test("drops the last problem when stdout would be 61,441 bytes", () => {
    const text = templateWhoseStdoutIs(OUTPUT_LIMIT_BYTES + 1);
    const total = parseTemplate(text, SAMPLE_FILE).problems.length;
    assert.ok(total <= 100, `${total} problems`);
    const result = run({ template: writeTemplate(text) });
    assert.ok(Buffer.byteLength(result.stdout) <= OUTPUT_LIMIT_BYTES);
    assert.equal(result.output.problems.length, total - 1);
    assert.equal(result.output.omitted, 1);
    assert.doesNotMatch(result.output.problems.at(-1).message, /exactly one prefix/);
  });
});
