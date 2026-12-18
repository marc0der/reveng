import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, stringify } from "yaml";
import { parseTemplate } from "../scripts/lib/template.mjs";

const scriptsDirectory = fileURLToPath(new URL("../scripts", import.meta.url));
const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const contractScript = join(scriptsDirectory, "contract.mjs");
const SAMPLE_FILE = "sample-analysis.md";
const sample = readFileSync(
  fileURLToPath(new URL(`contract/${SAMPLE_FILE}`, import.meta.url)),
  "utf8",
);
const validDocument = readFileSync(
  fileURLToPath(new URL("contract/valid-document.md", import.meta.url)),
  "utf8",
);
const OUTPUT_LIMIT_BYTES = 61_440;

const workspace = mkdtempSync(join(tmpdir(), "reveng-contract-"));
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CEILING_DIRECTORIES: dirname(workspace),
});
mkdirSync(join(workspace, "out"));
writeFileSync(join(workspace, "out/document.md"), validDocument);

const EVIDENCE_LINES = 120;
const NOTES_FILE = "evidence/notes.md";
const SCREEN_FILE = "evidence/screen.png";
const VALID_DOCUMENT_FILES = [NOTES_FILE, SCREEN_FILE];

function numberedLines(count) {
  return Array.from({ length: count }, (_, index) => `line ${index + 1}\n`).join("");
}

function writeFileIn(root, path, content = numberedLines(EVIDENCE_LINES)) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

writeFileIn(workspace, NOTES_FILE);
writeFileIn(workspace, SCREEN_FILE, "not really a picture");

function buildWorkspace(files) {
  const root = mkdtempSync(join(workspace, "workspace-"));
  for (const [path, content] of Object.entries(files)) writeFileIn(root, path, content);
  return root;
}

const OUTPUTS = { analyses: "reveng/analyses/", prd: "reveng/PRD.md", features: "reveng/features/" };
const NO_LENSES = { domain: [], interaction: [], application: [], database: [] };
const KINDS_MANIFEST = {
  version: 1,
  evidence: {
    screenshots: { paths: ["evidence/raw/"], prepared: ["evidence/prepared/"] },
    transcripts: { paths: ["evidence/interviews/"] },
    documentation: { paths: ["docs/"] },
  },
  lenses: { ...NO_LENSES, interaction: ["screenshots", "transcripts"], domain: ["documentation"] },
  outputs: OUTPUTS,
};
const KINDS_FILES = {
  "reveng.yaml": stringify(KINDS_MANIFEST),
  "evidence/raw/home.html": numberedLines(5),
  "evidence/prepared/home.md": numberedLines(5),
  "evidence/interviews/one.txt": numberedLines(5),
  "docs/guide.md": numberedLines(5),
  "out/document.md": validDocument,
};
const kindsWorkspace = buildWorkspace(KINDS_FILES);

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

function runRaw(input, script = contractScript, environment = {}, directory = undefined) {
  const result = spawnSync(process.execPath, [script], {
    input,
    encoding: "utf8",
    timeout: 20_000,
    env: { ...process.env, ...environment },
    cwd: directory,
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    output: result.stdout === "" ? undefined : JSON.parse(result.stdout),
  };
}

function run(changes = {}, script = contractScript, environment = {}) {
  const request = {
    workspace,
    document: "out/document.md",
    template: samplePath,
    cite: { files: VALID_DOCUMENT_FILES },
    ...changes,
  };
  return runRaw(JSON.stringify(request), script, environment);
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
    const root = buildWorkspace({
      ...KINDS_FILES,
      "other.yaml": KINDS_FILES["reveng.yaml"],
      "out/document.md": validDocumentCiting("../evidence/prepared/home.md#L1-L3", "../docs/guide.md#L1"),
    });
    const result = run({
      workspace: root,
      cite: { kinds: ["screenshots", "documentation"] },
      manifest: "other.yaml",
      promote: "out/final.md",
      package: repositoryRoot,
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

  describe("relative paths", () => {
    const ATTEMPT_FILE = "out/attempt.md";
    const FINAL_FILE = "out/final.md";
    const EARLIER_TEXT = "earlier\n";

    function relativePathWorkspace() {
      return buildWorkspace({ [ATTEMPT_FILE]: validDocument, [FINAL_FILE]: EARLIER_TEXT });
    }

    function runIn(directory, request) {
      return runRaw(JSON.stringify({ template: samplePath, cite: { files: [] }, ...request }), contractScript, {}, directory);
    }

    for (const [field, relativeValue] of [
      ["workspace", "workspace-elsewhere"],
      ["template", SAMPLE_FILE],
      ["package", "reveng"],
    ]) {
      test(`blocks a relative ${field} and reads no file through it`, () => {
        const root = relativePathWorkspace();
        const emptyDirectory = mkdtempSync(join(workspace, "empty-"));
        const request = { workspace: root, document: ATTEMPT_FILE, promote: FINAL_FILE, package: repositoryRoot };
        const result = runIn(emptyDirectory, { ...request, [field]: relativeValue });
        assertOnlyRequestProblems(result, [`${field}: must be an absolute path`]);
        assert.equal(result.output.verdict, "blocked");
      });
    }

    test("reads no manifest through a relative workspace", () => {
      const emptyDirectory = mkdtempSync(join(workspace, "empty-"));
      const result = runIn(emptyDirectory, {
        workspace: "workspace-elsewhere",
        document: ATTEMPT_FILE,
        cite: { kinds: ["screenshots"] },
      });
      assertOnlyRequestProblems(result, ["workspace: must be an absolute path"]);
    });

    test("moves and writes no file for a relative workspace", () => {
      const root = relativePathWorkspace();
      const result = runIn(dirname(root), {
        workspace: basename(root),
        document: ATTEMPT_FILE,
        promote: FINAL_FILE,
        package: repositoryRoot,
      });
      assertOnlyRequestProblems(result, ["workspace: must be an absolute path"]);
      assert.equal(result.output.promoted, null);
      assert.equal(readFileSync(join(root, FINAL_FILE), "utf8"), EARLIER_TEXT);
      assert.deepEqual(readdirSync(join(root, "out")).sort(), ["attempt.md", "final.md"]);
    });

    test("accepts absolute workspace, template and package paths", () => {
      const root = relativePathWorkspace();
      const emptyDirectory = mkdtempSync(join(workspace, "empty-"));
      const result = runIn(emptyDirectory, { workspace: root, document: ATTEMPT_FILE, package: repositoryRoot });
      assert.deepEqual(problemsOfCheck(result, "request"), []);
    });
  });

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

  }

  test("accepts cite files of an empty list and of a list of strings", () => {
    for (const files of [[], ["a", "b"]]) {
      assert.deepEqual(problemsOfCheck(run({ cite: { files } }), "request"), []);
    }
  });

  test("accepts cite kinds of an empty list and of a list of kinds", () => {
    for (const kinds of [[], ["screenshots", "transcripts"]]) {
      const result = run({ workspace: kindsWorkspace, cite: { kinds } });
      assert.deepEqual(problemsOfCheck(result, "request"), []);
    }
  });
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

let attemptCount = 0;

const PATH_CODES = { "%20": " ", "%28": "(", "%29": ")", "%23": "#", "%25": "%" };
const SOURCE_DEFINITION_LINE = /^ {0,3}\[[^[\]]+\]:[ \t]*([^#\s][^#\n]*?)[ \t]*(?:#|$)/gm;

function citedFilesOf(text) {
  return [...text.matchAll(SOURCE_DEFINITION_LINE)].map((match) => {
    const decoded = match[1].replace(/%(?:20|28|29|23|25)/g, (code) => PATH_CODES[code]);
    return relative(workspace, resolve(workspace, "out", decoded));
  });
}

function provideCitedFiles(text) {
  const files = citedFilesOf(text);
  for (const file of files) {
    if (!existsSync(join(workspace, file))) writeFileIn(workspace, file);
  }
  return files;
}

function runIn(root, text, changes = {}) {
  attemptCount += 1;
  const document = `out/attempt-${attemptCount}.md`;
  writeFileIn(root, document, text);
  return run({ workspace: root, document, ...changes });
}

function runText(text, changes = {}) {
  return runIn(workspace, text, { cite: { files: provideCitedFiles(text) }, ...changes });
}

function problemsOf(result) {
  return result.output.problems;
}

function problemsOfCheck(result, check) {
  return problemsOf(result).filter((problem) => problem.check === check);
}

function citationProblem(line, message) {
  return { line, check: "citation", message };
}

function checksAndLines(result) {
  return problemsOf(result).map((problem) => `${problem.check}:${problem.line}`);
}

function lineNumbersOf(text, line) {
  const numbers = [];
  text.split("\n").forEach((candidate, index) => {
    if (candidate === line) numbers.push(index + 1);
  });
  assert.notEqual(numbers.length, 0, `the text holds the line ${line}`);
  return numbers;
}

function lineNumberOf(text, line) {
  return lineNumbersOf(text, line)[0];
}

function withLine(number, replacement, text = validDocument) {
  const lines = text.split("\n");
  lines[number - 1] = replacement;
  return lines.join("\n");
}

function changeValid(from, to) {
  assert.ok(validDocument.includes(from), `the valid document holds ${from}`);
  return validDocument.replace(from, to);
}

function validDocumentCiting(notes, screen) {
  return changeValid("[notes]: ../evidence/notes.md#L1-L3", `[notes]: ${notes}`).replace(
    "[screen]: ../evidence/screen.png",
    `[screen]: ${screen}`,
  );
}

function reordered(headings) {
  const [head, ...sections] = validDocument.split(/^(?=## )/m);
  const sectionOf = (heading) => sections.find((section) => section.startsWith(`${heading}\n`));
  return head + headings.map((heading) => `${sectionOf(heading).trimEnd()}\n\n`).join("");
}

const SUMMARY_LINE = 5;
const SUMMARY = "## 1. Summary";
const ITEMS = "## 2. Items";
const FLOWS = "## 3. Flows";
const OPEN_CONFLICTS = "## Open conflicts";
const SOURCES = "## Sources";
const DIAGRAM = "```mermaid\nflowchart LR\n  A --> B\n```";

describe("contract script with the valid document", () => {
  test("gives the verdict ok and lists nothing for the valid document under out/", () => {
    assert.equal(lineNumberOf(validDocument, SUMMARY), 3);
    const result = run();
    assert.deepEqual(result.output, { verdict: "ok", problems: [], omitted: 0, promoted: null });
  });

  test("gives the verdict ok for the valid document with CRLF line endings", () => {
    const result = runText(validDocument.replaceAll("\n", "\r\n"));
    assert.deepEqual(problemsOf(result), []);
  });

  test("reads fenced blocks in a CRLF document as fenced", () => {
    const fenced = "Text.\n\n```text\n{{ x }}\n## Not a heading\n```";
    const result = runText(withLine(SUMMARY_LINE, fenced).replaceAll("\n", "\r\n"));
    assert.deepEqual(problemsOf(result), []);
  });

  test("reports every template heading as missing for an empty document", () => {
    for (const text of ["", "\n\n", "# Sample analysis\n"]) {
      assert.deepEqual(
        problemsOf(runText(text)),
        [SUMMARY, ITEMS, FLOWS, OPEN_CONFLICTS, SOURCES].map((heading) => ({
          line: 0,
          check: "heading",
          message: `missing heading "${heading}"`,
        })),
        JSON.stringify(text),
      );
    }
  });

  test("gives the verdict ok for the valid document without a final newline", () => {
    assert.deepEqual(problemsOf(runText(validDocument.trimEnd())), []);
  });

  test("skips every document check after a request problem", () => {
    const text = withLine(SUMMARY_LINE, "{{ x }}");
    const result = runText(text, { cite: {} });
    assertOnlyRequestProblems(result, ["cite: must be an object with only kinds or only files"]);
  });

  test("skips every document check when the template has a problem", () => {
    const template = writeTemplate(changeSample("document: sample-analysis", "document: other"));
    const result = runText(withLine(SUMMARY_LINE, "{{ x }}"), { template });
    assert.ok(problemsOf(result).length > 0);
    assert.ok(problemsOf(result).every((problem) => problem.check === "request"));
  });
});

describe("contract script frontmatter check", () => {
  const FRONTMATTER_MESSAGE = "the attempt starts with frontmatter; leave it out, promotion adds it";

  test("reports a frontmatter problem at line 1 when line 1 is ---", () => {
    const text = `---\nreveng:\n  document: sample-analysis\n---\n${validDocument}`;
    assert.deepEqual(problemsOf(runText(text)), [
      { line: 1, check: "frontmatter", message: FRONTMATTER_MESSAGE },
    ]);
  });

  test("reports a frontmatter problem when line 1 is --- with trailing spaces", () => {
    assert.deepEqual(checksAndLines(runText(`---  \t\n${validDocument}`)), ["frontmatter:1"]);
  });

  test("reports no frontmatter problem for a --- line below line 1", () => {
    const text = changeValid("# Sample analysis\n", "# Sample analysis\n\n---\n");
    assert.deepEqual(problemsOf(runText(text)), []);
  });

  test("reports no frontmatter problem when a blank line comes before ---", () => {
    assert.deepEqual(problemsOf(runText(`\n---\n${validDocument}`)), []);
  });

  test("reports no frontmatter problem for a line that only starts with ---", () => {
    for (const first of ["----", "--- title", "-- -"]) {
      assert.deepEqual(problemsOf(runText(`${first}\n${validDocument}`)), [], first);
    }
  });
});

describe("contract script heading check", () => {
  test("reports a missing heading at line 0, quoting it", () => {
    const result = runText(changeValid(`${FLOWS}\n\n`, ""));
    assert.deepEqual(problemsOfCheck(result, "heading"), [
      { line: 0, check: "heading", message: `missing heading "${FLOWS}"` },
    ]);
  });

  test("reports each missing heading in template order", () => {
    const text = changeValid(`${SOURCES}\n\n`, "").replace(`${SUMMARY}\n\n`, "");
    assert.deepEqual(
      problemsOfCheck(runText(text), "heading").map((problem) => [problem.line, problem.message]),
      [
        [0, `missing heading "${SUMMARY}"`],
        [0, `missing heading "${SOURCES}"`],
      ],
    );
  });

  test("reports an extra heading at its line, quoting it", () => {
    const text = changeValid(`${OPEN_CONFLICTS}\n`, "## 4. Notes\n\nSome notes.\n\n## Open conflicts\n");
    const result = runText(text);
    assert.deepEqual(problemsOf(result), [
      {
        line: lineNumberOf(text, "## 4. Notes"),
        check: "heading",
        message: 'extra heading "## 4. Notes": the template has no such ## heading',
      },
    ]);
  });

  for (const [name, renamed] of [
    ["a number", "## 2. Item"],
    ["a case", "## 2. items"],
    ["a space", "##  2. Items"],
    ["a suffix", "## 2. Items and more"],
  ]) {
    test(`reports a heading that differs by ${name} as missing and extra`, () => {
      const text = changeValid(`${ITEMS}\n`, `${renamed}\n`);
      const quoted = JSON.stringify(renamed);
      assert.deepEqual(
        problemsOfCheck(runText(text), "heading").map((problem) => [problem.line, problem.message]),
        [
          [0, `missing heading "${ITEMS}"`],
          [
            lineNumberOf(text, renamed),
            `extra heading ${quoted}: the template has no such ## heading`,
          ],
        ],
      );
    });
  }

  test("reports each repeat of a heading at its line, not the first one", () => {
    const text = changeValid(
      `${OPEN_CONFLICTS}\n`,
      `${ITEMS}\n\nMore.\n\n${ITEMS}\n\nAgain.\n\n${OPEN_CONFLICTS}\n`,
    );
    const [, ...repeats] = lineNumbersOf(text, ITEMS);
    assert.equal(repeats.length, 2);
    assert.deepEqual(
      problemsOf(runText(text)),
      repeats.map((line) => ({
        line,
        check: "heading",
        message: `repeated heading "${ITEMS}": write it once`,
      })),
    );
  });

  test("reports a heading that sits before a heading it must follow as misplaced", () => {
    const text = reordered([FLOWS, SUMMARY, ITEMS, OPEN_CONFLICTS, SOURCES]);
    assert.deepEqual(problemsOf(runText(text)), [
      {
        line: lineNumberOf(text, FLOWS),
        check: "heading",
        message: `misplaced heading "${FLOWS}": the template puts it after "${ITEMS}"`,
      },
    ]);
  });

  test("reports one misplaced heading for a swapped pair, naming where it belongs", () => {
    const text = reordered([ITEMS, SUMMARY, FLOWS, OPEN_CONFLICTS, SOURCES]);
    assert.deepEqual(problemsOf(runText(text)), [
      {
        line: lineNumberOf(text, SUMMARY),
        check: "heading",
        message: `misplaced heading "${SUMMARY}": the template puts it first`,
      },
    ]);
  });

  test("reports the last two headings in the wrong order as one misplaced heading", () => {
    const text = reordered([SUMMARY, ITEMS, FLOWS, SOURCES, OPEN_CONFLICTS]);
    assert.deepEqual(problemsOf(runText(text)), [
      {
        line: lineNumberOf(text, OPEN_CONFLICTS),
        check: "heading",
        message: `misplaced heading "${OPEN_CONFLICTS}": the template puts it after "${FLOWS}"`,
      },
    ]);
  });

  test("reports a reversed document as every heading but one misplaced", () => {
    const text = reordered([SOURCES, OPEN_CONFLICTS, FLOWS, ITEMS, SUMMARY]);
    const result = runText(text);
    assert.equal(problemsOf(result).length, 4);
    assert.ok(problemsOf(result).every((problem) => problem.message.startsWith("misplaced heading ")));
  });

  test("reads a repeat that comes late as repeated, not as misplaced", () => {
    const text = changeValid(`${SOURCES}\n`, `${SUMMARY}\n\nLate.\n\n${SOURCES}\n`);
    const [, late] = lineNumbersOf(text, SUMMARY);
    assert.deepEqual(problemsOf(runText(text)), [
      { line: late, check: "heading", message: `repeated heading "${SUMMARY}": write it once` },
    ]);
  });

  for (const extra of [" ## Extra", "   ## Extra", "##"]) {
    test(`reports the extra heading ${JSON.stringify(extra)} at its line`, () => {
      const text = changeValid(`${OPEN_CONFLICTS}\n`, `${extra}\n\nSome notes.\n\n${OPEN_CONFLICTS}\n`);
      const quoted = JSON.stringify(extra.trimStart());
      assert.deepEqual(problemsOf(runText(text)), [
        {
          line: lineNumberOf(text, extra),
          check: "heading",
          message: `extra heading ${quoted}: the template has no such ## heading`,
        },
      ]);
    });
  }

  test("reads a ## line indented four spaces as no heading", () => {
    const text = withLine(SUMMARY_LINE, "Text.\n\n    ## Not a heading");
    assert.deepEqual(problemsOf(runText(text)), []);
  });

  test("reads a heading with a closing # run as the heading without it", () => {
    assert.deepEqual(problemsOf(runText(changeValid(`${SUMMARY}\n`, `${SUMMARY} ##\n`))), []);
  });

  test("ignores trailing spaces on a heading", () => {
    assert.deepEqual(problemsOf(runText(changeValid(`${ITEMS}\n`, `${ITEMS}  \t\n`))), []);
  });

  test("leaves the title and the headings below ## free", () => {
    const text = changeValid(
      "### FLW-001: Approve an order\n",
      "# Another title\n\n### FLW-001: Approve an order\n\n#### Detail\n\nText.\n",
    );
    assert.deepEqual(problemsOf(runText(text)), []);
  });

  test("ignores a ## line inside a fenced block", () => {
    const text = withLine(SUMMARY_LINE, "Text.\n\n```text\n## Not a heading\n```");
    assert.deepEqual(problemsOf(runText(text)), []);
  });

  test("reads a ## line after a fenced block as a heading", () => {
    const text = withLine(SUMMARY_LINE, "Text.\n\n```text\nx\n```\n\n## After the fence\n\nMore.");
    assert.deepEqual(checksAndLines(runText(text)), [`heading:${lineNumberOf(text, "## After the fence")}`]);
  });
});

describe("contract script empty section check", () => {
  function emptySectionMessage(heading) {
    return `empty section "${heading}": write its content, or None found. or Not established`;
  }

  function emptySectionProblem(line, heading) {
    return { line, check: "heading", message: emptySectionMessage(heading) };
  }

  test("reports a section of only blank lines at its heading", () => {
    const result = runText(withLine(SUMMARY_LINE, ""));
    assert.deepEqual(problemsOf(result), [emptySectionProblem(3, SUMMARY)]);
  });

  test("reports a section of only spaces and tabs", () => {
    const result = runText(withLine(SUMMARY_LINE, " \t  "));
    assert.deepEqual(problemsOf(result), [emptySectionProblem(3, SUMMARY)]);
  });

  test("reports the last section when blank lines follow its heading", () => {
    const text = `${validDocument.slice(0, validDocument.indexOf("[notes]:"))}\n\n\n`;
    assert.deepEqual(problemsOfCheck(runText(text), "heading"), [
      emptySectionProblem(lineNumberOf(text, SOURCES), SOURCES),
    ]);
  });

  test("reports the last section when its heading ends the document", () => {
    const text = validDocument.slice(0, validDocument.indexOf(`${SOURCES}\n`) + SOURCES.length);
    assert.deepEqual(problemsOfCheck(runText(text), "heading"), [
      emptySectionProblem(lineNumberOf(text, SOURCES), SOURCES),
    ]);
  });

  test("reports each empty section", () => {
    const text = withLine(SUMMARY_LINE, "").replace(/^\| .*\n/gm, "").replace(/^\|-.*\n/gm, "");
    assert.deepEqual(
      problemsOfCheck(runText(text), "heading").map((problem) => problem.message),
      [SUMMARY, ITEMS, OPEN_CONFLICTS].map(emptySectionMessage),
    );
  });

  test("reports an extra section that is empty as extra and as empty", () => {
    const text = changeValid(`${OPEN_CONFLICTS}\n`, `## 4. Notes\n\n${OPEN_CONFLICTS}\n`);
    const line = lineNumberOf(text, "## 4. Notes");
    assert.deepEqual(
      problemsOf(runText(text)).map((problem) => [problem.line, problem.message.split(" ")[0]]),
      [
        [line, "extra"],
        [line, "empty"],
      ],
    );
  });

  test("reads a section that holds only a ### heading as written", () => {
    assert.deepEqual(problemsOf(runText(withLine(SUMMARY_LINE, "### Detail"))), []);
  });

  test("reads a section that holds only None found. as written", () => {
    assert.deepEqual(problemsOf(runText(withLine(SUMMARY_LINE, "None found."))), []);
  });

  test("reads a section that holds only a fenced block as written", () => {
    assert.deepEqual(problemsOf(runText(withLine(SUMMARY_LINE, "```text\n\n```"))), []);
  });

  test("reads a section that holds only a comment as written and reports the comment", () => {
    const result = runText(withLine(SUMMARY_LINE, "<!-- guidance -->"));
    assert.deepEqual(checksAndLines(result), ["placeholder:5"]);
  });

  test("keeps a section whole across the ### headings inside it", () => {
    const text = changeValid(
      "### FLW-001: Approve an order\n",
      `### FLW-001: Approve an order\n\nCited ([approval notes][notes]).\n\n${DIAGRAM}\n\n### Detail\n\n`,
    );
    assert.deepEqual(problemsOf(runText(text)), []);
  });
});

describe("contract script placeholder check", () => {
  function placeholderProblem(line, marker, column) {
    return {
      line,
      check: "placeholder",
      message: `${JSON.stringify(marker)} at column ${column}: fill in or remove it`,
    };
  }

  test("reports {{ x }} on line 5 as a placeholder problem at line 5", () => {
    const text = withLine(5, "{{ x }}");
    assert.equal(text.split("\n")[4], "{{ x }}");
    const result = runText(text);
    assert.equal(result.output.verdict, "blocked");
    assert.deepEqual(problemsOf(result), [
      placeholderProblem(5, "{{", 1),
      placeholderProblem(5, "}}", 6),
    ]);
  });

  for (const marker of ["{{", "}}", "<!--"]) {
    test(`reports ${marker} with its line and column`, () => {
      const result = runText(withLine(SUMMARY_LINE, `Text ${marker} more.`));
      assert.deepEqual(problemsOf(result), [placeholderProblem(SUMMARY_LINE, marker, 6)]);
    });
  }

  test("reports the markers of one line in the order they stand", () => {
    const result = runText(withLine(SUMMARY_LINE, "a }} b {{ c <!-- d"));
    assert.deepEqual(problemsOf(result), [
      placeholderProblem(SUMMARY_LINE, "}}", 3),
      placeholderProblem(SUMMARY_LINE, "{{", 8),
      placeholderProblem(SUMMARY_LINE, "<!--", 13),
    ]);
  });

  test("reports a comment that spans lines once, at the line that opens it", () => {
    const result = runText(withLine(SUMMARY_LINE, "<!-- guidance\nmore guidance -->"));
    assert.deepEqual(problemsOf(result), [placeholderProblem(SUMMARY_LINE, "<!--", 1)]);
  });

  test("reports a marker in a table row at the row's line", () => {
    const row = lineNumberOf(validDocument, "| ITM-001 | Order | [order notes][notes] |");
    const text = changeValid("| ITM-001 | Order |", "| ITM-001 | {{ item }} |");
    assert.deepEqual(problemsOf(runText(text)), [
      placeholderProblem(row, "{{", 13),
      placeholderProblem(row, "}}", 21),
    ]);
  });

  test("reports a marker in a heading below ##", () => {
    const text = changeValid("### FLW-001: Approve an order", "### FLW-001: {{ name }}");
    assert.deepEqual(checksAndLines(runText(text)), ["placeholder:15", "placeholder:15"]);
  });

  test("reports each marker of an unfilled template, and none inside its fenced block", () => {
    const body = sample.replace(/^---\n[\s\S]*?\n---\n/, "");
    const reported = problemsOfCheck(runText(body), "placeholder").map(
      (problem) => `placeholder:${problem.line}`,
    );
    const intro = "<!-- A template for the tests of the contract script. Copy this body and fill it in. -->";
    const summary = "{{ One paragraph that says what the application does. }}";
    const diagram = "  A[{{ start }}] --> B[{{ end }}]";
    assert.ok(reported.includes(`placeholder:${lineNumberOf(body, intro)}`));
    assert.ok(reported.includes(`placeholder:${lineNumberOf(body, summary)}`));
    assert.ok(!reported.includes(`placeholder:${lineNumberOf(body, diagram)}`));
  });

  test("skips a marker inside a code span", () => {
    const text = withLine(SUMMARY_LINE, "Write `{{ x }}`, ``<!-- y``, `}}` and ` a ` in a span.");
    assert.deepEqual(problemsOf(runText(text)), []);
  });

  test("skips a marker inside a fenced block of either fence character", () => {
    const text = withLine(
      SUMMARY_LINE,
      "Text.\n\n```text\n{{ x }}\n<!-- y -->\n```\n\n~~~\n}}\n~~~\n\n````md\n```\n{{ z\n```\n````",
    );
    assert.deepEqual(problemsOf(runText(text)), []);
  });

  test("reports a marker after a code span on the same line", () => {
    const result = runText(withLine(SUMMARY_LINE, "`a` {{ b"));
    assert.deepEqual(problemsOf(result), [placeholderProblem(SUMMARY_LINE, "{{", 5)]);
  });

  test("skips a marker inside a code span that continues onto the next line", () => {
    const text = withLine(SUMMARY_LINE, "Write `{{\nname }}` here.");
    assert.deepEqual(problemsOf(runText(text)), []);
  });

  test("reports a marker after a wrapped code span closes and before a later span", () => {
    const result = runText(withLine(SUMMARY_LINE, "Text `a\nb` {{ name }} `c`."));
    assert.deepEqual(problemsOf(result), [
      placeholderProblem(SUMMARY_LINE + 1, "{{", 4),
      placeholderProblem(SUMMARY_LINE + 1, "}}", 12),
    ]);
  });

  test("reports a marker after an unclosed backtick", () => {
    const result = runText(withLine(SUMMARY_LINE, "`{{ x"));
    assert.deepEqual(problemsOf(result), [placeholderProblem(SUMMARY_LINE, "{{", 2)]);
  });

  test("reports a marker between escaped backticks", () => {
    const result = runText(withLine(SUMMARY_LINE, "\\`{{ x\\`"));
    assert.deepEqual(problemsOf(result), [placeholderProblem(SUMMARY_LINE, "{{", 3)]);
  });

  test("reports a marker after a backtick run that no run of its length closes", () => {
    const result = runText(withLine(SUMMARY_LINE, "``{{ x`"));
    assert.deepEqual(problemsOf(result), [placeholderProblem(SUMMARY_LINE, "{{", 3)]);
  });

  test("reports the placeholder at the line of a CRLF document", () => {
    const text = withLine(SUMMARY_LINE, "Text {{ x").replaceAll("\n", "\r\n");
    assert.deepEqual(problemsOf(runText(text)), [placeholderProblem(SUMMARY_LINE, "{{", 6)]);
  });
});

describe("contract script id check", () => {
  const ITEM_ROW = "| ITM-001 | Order | [order notes][notes] |";
  const FLOW_HEADING = "### FLW-001: Approve an order";
  const CONFLICT_ROW = validDocument.split("\n").find((line) => line.startsWith("| SCN-001 |"));
  const SUMMARY_TEXT = validDocument.split("\n")[SUMMARY_LINE - 1];

  function idProblem(line, message) {
    return { line, check: "id", message };
  }

  const outside = (id, section) => `${id} is defined outside ${JSON.stringify(section)}: define it there`;
  const again = (id, first) => `${id} is defined again: its first definition is on line ${first}`;
  const inRow = (id, prefix) =>
    `${id} is defined in a table row: define each ${prefix} item with a ### heading`;
  const renumber = (id, next) =>
    `${id} should be ${next}: number each prefix from 001 in definition order, without gaps`;
  const undefinedReference = (id) =>
    `${id} is referenced but not defined: define it, or correct the reference`;
  const notConflict = (prefix) =>
    `a row of "## Open conflicts" does not start with a ${prefix} ID: give each conflict one`;
  const NO_ROW = '"## Open conflicts" has no row: write only None found. when the document has no open conflict';

  const itemRow = (id) => `| ${id} | Item | [item notes][notes] |`;
  const ITEM_TABLE_HEAD = "| ID | Item | Evidence |\n|----|------|----------|";
  const itemTable = (id) => `${ITEM_TABLE_HEAD}\n${itemRow(id)}`;
  const withoutLeadingBars = (text) => text.replace(/^\| ?/gm, "");

  describe("definitions", () => {
    test("accepts rows and ### headings that define items in order, with references that resolve", () => {
      const text = withLine(
        SUMMARY_LINE,
        "Items ITM-001 to ITM-003, flow FLW-001 and conflict SCN-001 matter ([notes][notes]).",
      )
        .replace(
          ITEM_ROW,
          `${ITEM_ROW}\n| ITM-002 | Customer, after ITM-001 | [customer notes][notes] |\n\n### ITM-003: Invoice\n\nAfter ITM-002 ([invoice notes][notes]).`,
        )
        .replace("  A[Submitted order] --> B[Approved order]", "  A[Submitted order] --> B[Approved order]\n  B --> C[ITM-002]");
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("accepts a row of the Items table whose first cell is no ID", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n| Notes | Orders are not archived | [notes][notes] |`);
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("reads an indented ### heading as a definition", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n\n   ### ITM-002: Invoice\n\n[invoice notes][notes]`);
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("reports an item defined in a section after its own", () => {
      const row = itemRow("ITM-002");
      const text = changeValid(`${FLOWS}\n\n`, `${FLOWS}\n\n${itemTable("ITM-002")}\n\n`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, row), outside("ITM-002", ITEMS)),
      ]);
    });

    test("reports a flow defined under the Items heading", () => {
      const text = changeValid(FLOW_HEADING, "### FLW-002: Approve an order").replace(
        ITEM_ROW,
        `${ITEM_ROW}\n\n### FLW-001: Cancel an order\n\n[cancel notes][notes]\n\n${DIAGRAM}`,
      );
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, "### FLW-001: Cancel an order"), outside("FLW-001", FLOWS)),
      ]);
    });

    test("reports a conflict defined outside the Open conflicts heading", () => {
      const row = CONFLICT_ROW.replace("SCN-001", "SCN-002");
      const text = changeValid(CONFLICT_ROW, row).replace(ITEM_ROW, `${ITEM_ROW}\n${itemRow("SCN-001")}`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, itemRow("SCN-001")), outside("SCN-001", OPEN_CONFLICTS)),
      ]);
    });

    test("reports an item defined above the first ## heading", () => {
      const text = changeValid("# Sample analysis\n", `# Sample analysis\n${itemTable("ITM-001")}\n`).replace(
        ITEM_ROW,
        itemRow("ITM-002"),
      );
      assert.deepEqual(problemsOf(runText(text)), [idProblem(4, outside("ITM-001", ITEMS))]);
    });

    test("reports an item under a renamed heading as outside the heading the template names", () => {
      const text = changeValid(`${ITEMS}\n`, "## 2. Item\n");
      assert.deepEqual(problemsOfCheck(runText(text), "id"), [
        idProblem(lineNumberOf(text, ITEM_ROW), outside("ITM-001", ITEMS)),
      ]);
    });

    test("reports a repeated definition at the repeat, naming the first line", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n${ITEM_ROW}`);
      const [first, second] = lineNumbersOf(text, ITEM_ROW);
      assert.deepEqual(problemsOf(runText(text)), [idProblem(second, again("ITM-001", first))]);
    });

    test("reports a repeat that is defined by a heading after a row", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n\n### ITM-001: Order again\n\n[notes][notes]`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, "### ITM-001: Order again"), again("ITM-001", lineNumberOf(text, ITEM_ROW))),
      ]);
    });

    test("leaves the numbering to the first definition of each item", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n${ITEM_ROW}\n${itemRow("ITM-002")}`);
      const [first, repeat] = lineNumbersOf(text, ITEM_ROW);
      assert.deepEqual(problemsOf(runText(text)), [idProblem(repeat, again("ITM-001", first))]);
    });

    test("reports a table row that defines an item of a diagram prefix", () => {
      const row = itemRow("FLW-002");
      const text = changeValid(`\`\`\`\n\n${OPEN_CONFLICTS}`, `\`\`\`\n\n${itemTable("FLW-002")}\n\n${OPEN_CONFLICTS}`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, row), inRow("FLW-002", "FLW")),
      ]);
    });

    test("reports a definition once for each of its faults, in the order of the faults", () => {
      const row = itemRow("FLW-001");
      const text = changeValid(FLOW_HEADING, "### FLW-002: Approve an order").replace(
        ITEM_ROW,
        `${ITEM_ROW}\n${row}`,
      );
      const line = lineNumberOf(text, row);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(line, outside("FLW-001", FLOWS)),
        idProblem(line, inRow("FLW-001", "FLW")),
      ]);
    });
    describe("GFM tables", () => {
      test("accepts both tables of the valid document without leading bars", () => {
        const text = withoutLeadingBars(validDocument);
        assert.ok(text.includes("ITM-001 | Order | [order notes][notes] |"));
        assert.ok(text.includes("SCN-001 | One clerk"));
        assert.equal(runText(text).output.verdict, "ok");
      });

      test("accepts both tables of the valid document without leading and closing bars", () => {
        const text = withoutLeadingBars(validDocument).replace(/ ?\|$/gm, "");
        assert.ok(text.includes("ITM-001 | Order | [order notes][notes]\n"));
        assert.deepEqual(problemsOf(runText(text)), []);
      });

      test("reads a body row without a leading bar as a definition", () => {
        const row = "ITM-002 | Invoice | [notes][notes] |";
        const text = withLine(SUMMARY_LINE, `${SUMMARY_TEXT} See ITM-002.`).replace(ITEM_ROW, `${ITEM_ROW}\n${row}`);
        assert.deepEqual(problemsOf(runText(text)), []);
      });

      test("reads a row without a leading bar after an unclosed backtick as a definition", () => {
        const rows = "ITM-001 | Order `draft | [order notes][notes] |\nITM-002 | Invoice` | [notes][notes] |";
        const text = withLine(SUMMARY_LINE, `${SUMMARY_TEXT} See ITM-002.`).replace(ITEM_ROW, rows);
        const barless = withoutLeadingBars(text);
        assert.ok(barless.includes(rows));
        assert.deepEqual(problemsOf(runText(barless)), []);
      });

      test("reads the Items table reduced to its ITM-001 row as a mention, not as a definition", () => {
        const text = changeValid(`${ITEM_TABLE_HEAD}\n${ITEM_ROW}`, ITEM_ROW);
        assert.deepEqual(problemsOf(runText(text)), [
          idProblem(lineNumberOf(text, ITEM_ROW), undefinedReference("ITM-001")),
        ]);
      });

      for (const [name, head] of [
        ["a header row without its delimiter row", "| ID | Item | Evidence |"],
        ["a delimiter row without its header row", "|----|------|----------|"],
        ["a header row with fewer cells than its delimiter row", "| ID | Item |\n|----|------|----------|"],
        ["a header row with more cells than its delimiter row", "| ID | Item | Evidence | More |\n|----|------|----------|"],
        ["a header row whose escaped bar joins two cells", "| ID | Item \\| Evidence |\n|----|------|----------|"],
        ["a delimiter row without a bar", "| ID |\n----"],
        ["a header row in a fenced block", "```text\n| ID | Item | Evidence |\n```\n|----|------|----------|"],
      ]) {
        test(`reads a row below ${name} as a mention, not as a definition`, () => {
          const text = changeValid(`${ITEM_TABLE_HEAD}\n${ITEM_ROW}`, `${head}\n${ITEM_ROW}`);
          assert.deepEqual(problemsOfCheck(runText(text), "id"), [
            idProblem(lineNumberOf(text, ITEM_ROW), undefinedReference("ITM-001")),
          ]);
        });
      }

      test("accepts a header row with an escaped bar inside a cell", () => {
        const text = changeValid("| ID | Item | Evidence |", "| ID | Item \\| kind | Evidence |");
        assert.deepEqual(problemsOf(runText(text)), []);
      });

      test("reads a row after a blank line below the table as a mention, not as a definition", () => {
        const row = itemRow("ITM-002");
        const text = withLine(SUMMARY_LINE, `${SUMMARY_TEXT} See ITM-002.`).replace(ITEM_ROW, `${ITEM_ROW}\n\n${row}`);
        assert.deepEqual(problemsOf(runText(text)), [
          idProblem(SUMMARY_LINE, undefinedReference("ITM-002")),
          idProblem(lineNumberOf(text, row), undefinedReference("ITM-002")),
        ]);
      });

      test("reads a row after a line without a bar as a mention, not as a definition", () => {
        const row = itemRow("ITM-002");
        const text = changeValid(ITEM_ROW, `${ITEM_ROW}\nInvoices follow \\| orders.\n${row}`);
        assert.deepEqual(problemsOfCheck(runText(text), "id"), [
          idProblem(lineNumberOf(text, row), undefinedReference("ITM-002")),
        ]);
      });
    });
  });

  describe("numbering", () => {
    test("reports an item that sits above the item it follows in number", () => {
      const text = changeValid(ITEM_ROW, `${itemRow("ITM-002")}\n${itemRow("ITM-001")}`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, itemRow("ITM-002")), renumber("ITM-002", "ITM-001")),
        idProblem(lineNumberOf(text, itemRow("ITM-001")), renumber("ITM-001", "ITM-002")),
      ]);
    });

    test("reports an item that skips a number", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n${itemRow("ITM-003")}`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, itemRow("ITM-003")), renumber("ITM-003", "ITM-002")),
      ]);
    });

    test("reports every item after a gap", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n${itemRow("ITM-003")}\n${itemRow("ITM-004")}`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, itemRow("ITM-003")), renumber("ITM-003", "ITM-002")),
        idProblem(lineNumberOf(text, itemRow("ITM-004")), renumber("ITM-004", "ITM-003")),
      ]);
    });

    for (const first of ["ITM-002", "ITM-000"]) {
      test(`reports a first item numbered ${first}`, () => {
        const text = changeValid(ITEM_ROW, itemRow(first));
        assert.deepEqual(problemsOf(runText(text)), [
          idProblem(lineNumberOf(text, itemRow(first)), renumber(first, "ITM-001")),
        ]);
      });
    }

    test("counts the rows and the headings of one prefix together", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n\n### ITM-003: Invoice\n\n[invoice notes][notes]`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, "### ITM-003: Invoice"), renumber("ITM-003", "ITM-002")),
      ]);
    });

    test("numbers each prefix on its own", () => {
      const text = changeValid(FLOW_HEADING, "### FLW-002: Approve an order");
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, "### FLW-002: Approve an order"), renumber("FLW-002", "FLW-001")),
      ]);
    });
  });

  describe("references", () => {
    test("reports a mention of an item that no definition names, at its line", () => {
      const text = withLine(SUMMARY_LINE, `${SUMMARY_TEXT} Also ITM-009.`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(SUMMARY_LINE, undefinedReference("ITM-009")),
      ]);
    });

    test("reports each mention of one line, in the order they stand", () => {
      const text = withLine(SUMMARY_LINE, "ITM-008, ITM-001 and ITM-009 ([notes][notes]).");
      assert.deepEqual(
        problemsOf(runText(text)).map((problem) => problem.message),
        [undefinedReference("ITM-008"), undefinedReference("ITM-009")],
      );
    });

    test("reports a mention beside a punctuation mark", () => {
      for (const mention of ["(ITM-009)", "ITM-009,", "ITM-009.", '"ITM-009"', "**ITM-009**", "[ITM-009](x)"]) {
        const text = withLine(SUMMARY_LINE, `See ${mention} ([notes][notes]).`);
        assert.deepEqual(checksAndLines(runText(text)), [`id:${SUMMARY_LINE}`], mention);
      }
    });

    test("reports a mention in another cell of a defining row", () => {
      const text = changeValid(ITEM_ROW, "| ITM-001 | After ITM-009 | [order notes][notes] |");
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, "| ITM-001 | After ITM-009 | [order notes][notes] |"), undefinedReference("ITM-009")),
      ]);
    });

    test("reports a mention in a heading below the defining ### heading", () => {
      const text = changeValid(FLOW_HEADING, `${FLOW_HEADING}\n\n#### Detail of ITM-009`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, "#### Detail of ITM-009"), undefinedReference("ITM-009")),
      ]);
    });

    test("reports a mention in a mermaid block, and none of a defined item there", () => {
      const text = changeValid(
        "  A[Submitted order] --> B[Approved order]",
        "  A[Submitted order] --> B[Approved order]\n  B --> C[ITM-001]\n  B --> D[ITM-009]",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, "  B --> D[ITM-009]"), undefinedReference("ITM-009")),
      ]);
    });

    test("skips a mention in a fenced block of another kind and in a code span", () => {
      const text = withLine(
        SUMMARY_LINE,
        "Write `ITM-009` and ``ITM-008``.\n\n```text\nITM-007\n```\n\n~~~\nITM-006\n~~~\n\n~~~mermaid-like\nITM-005\n~~~",
      );
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("skips a mention that is part of a longer word or number", () => {
      const text = withLine(
        SUMMARY_LINE,
        "Not IDs: XITM-009, ITMX-009, xITM-009, 9ITM-009, ITM-0099, ITM-09, ITM-009x, itm-009, ABCDE-009 ([notes][notes]).",
      );
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("skips a mention with the prefix of another template", () => {
      const text = withLine(SUMMARY_LINE, "Rule BR-001 and screen SCR-002 ([notes][notes]).");
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("resolves a mention to an item defined below it, and one defined in the wrong section", () => {
      const row = itemRow("ITM-002");
      const text = withLine(SUMMARY_LINE, "See ITM-002 ([notes][notes]).").replace(
        `${FLOWS}\n\n`,
        `${FLOWS}\n\n${itemTable("ITM-002")}\n\n`,
      );
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, row), outside("ITM-002", ITEMS)),
      ]);
    });

    for (const [name, heading] of [
      ["a #### heading", "#### ITM-002: Invoice"],
      ["a ### heading without a colon", "### ITM-002 Invoice"],
      ["a ### heading with a space before the colon", "### ITM-002 : Invoice"],
      ["a ### heading with text before the ID", "### Item ITM-002: Invoice"],
    ]) {
      test(`reads ${name} as a mention, not as a definition`, () => {
        const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n\n${heading}`);
        assert.deepEqual(problemsOf(runText(text)), [
          idProblem(lineNumberOf(text, heading), undefinedReference("ITM-002")),
        ]);
      });
    }

    for (const [name, row] of [
      ["a first cell with other text", "| ITM-002 and more | x | [notes][notes] |"],
      ["an ID in a later cell", "| Invoice | ITM-002 | [notes][notes] |"],
      ["bold text around the ID", "| **ITM-002** | x | [notes][notes] |"],
    ]) {
      test(`reads a row with ${name} as a mention, not as a definition`, () => {
        const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n${row}`);
        assert.deepEqual(problemsOf(runText(text)), [
          idProblem(lineNumberOf(text, row), undefinedReference("ITM-002")),
        ]);
      });
    }

    test("skips a definition inside a fenced block and inside a code span", () => {
      const text = changeValid(
        ITEM_ROW,
        `${ITEM_ROW}\n\n\`\`\`text\n| ITM-007 | x |\n### ITM-008: x\n\`\`\`\n\n| \`ITM-009\` | x | [notes][notes] |`,
      );
      assert.deepEqual(problemsOf(runText(text)), []);
    });
  });

  describe("template prefixes", () => {
    function renamedPrefixes(text) {
      return text.replaceAll("ITM", "ABC").replaceAll("SCN", "DCN");
    }

    const template = writeTemplate(renamedPrefixes(sample));

    function runPrefixed(text) {
      return runText(text, { template });
    }

    test("checks the prefixes the template declares", () => {
      assert.deepEqual(problemsOf(runPrefixed(renamedPrefixes(validDocument))), []);
    });

    test("reports a mention of a declared prefix and skips the prefixes of the sample", () => {
      const text = withLine(
        SUMMARY_LINE,
        "Items ABC-009, ITM-009 and SCN-009 ([notes][notes]).",
        renamedPrefixes(validDocument),
      );
      assert.deepEqual(
        problemsOf(runPrefixed(text)).map((problem) => [problem.line, problem.message]),
        [[SUMMARY_LINE, undefinedReference("ABC-009")]],
      );
    });

    test("asks the rows of Open conflicts for the conflict prefix of the template", () => {
      const row = "| SCN-001 | x ([notes][notes]) | y ([screen][screen]) |";
      const text = renamedPrefixes(validDocument).replace("| DCN-001 |", `${row}\n| DCN-001 |`);
      assert.deepEqual(problemsOf(runPrefixed(text)), [
        idProblem(lineNumberOf(text, row), notConflict("DCN")),
      ]);
    });
  });

  describe("open conflicts section", () => {
    const TABLE_START = "| ID | Claim A | Claim B |";

    function withOpenConflicts(body) {
      const before = validDocument
        .slice(0, validDocument.indexOf(`${OPEN_CONFLICTS}\n`))
        .replace("[order notes][notes]", "[order notes][notes] [screen][screen]");
      const after = validDocument.slice(validDocument.indexOf(`${SOURCES}\n`));
      return `${before}${OPEN_CONFLICTS}\n\n${body}\n\n${after}`;
    }

    test("accepts a delimiter row with alignment colons and without a closing bar", () => {
      const text = changeValid("|----|---------|---------|", "|:--|:-:|--:");
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("accepts the section that holds only None found.", () => {
      for (const body of ["None found.", "\n\nNone found.  \n"]) {
        assert.deepEqual(problemsOf(runText(withOpenConflicts(body))), [], JSON.stringify(body));
      }
    });

    test("reports a row whose first cell is no conflict ID, at the row", () => {
      const row = "| Two buttons | One clerk ([notes][notes]). | Two buttons ([screen][screen]). |";
      const text = changeValid(CONFLICT_ROW, `${CONFLICT_ROW}\n${row}`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, row), notConflict("SCN")),
      ]);
    });

    test("reports a row that mentions a conflict ID in a later cell", () => {
      const row = "| Two buttons | After SCN-001 ([notes][notes]). | Two buttons ([screen][screen]). |";
      const text = changeValid(CONFLICT_ROW, `${CONFLICT_ROW}\n${row}`);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, row), notConflict("SCN")),
      ]);
    });

    test("reports a row that defines an item of another prefix as outside its section and as no conflict", () => {
      const row = "| ITM-002 | x ([notes][notes]). | y ([screen][screen]). |";
      const text = changeValid(CONFLICT_ROW, `${CONFLICT_ROW}\n${row}`);
      const line = lineNumberOf(text, row);
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(line, outside("ITM-002", ITEMS)),
        idProblem(line, notConflict("SCN")),
      ]);
    });

    test("reports each row of a second table", () => {
      const row = "| Two buttons | One clerk ([notes][notes]). | Two buttons ([screen][screen]). |";
      const text = changeValid(
        CONFLICT_ROW,
        `${CONFLICT_ROW}\n\n${TABLE_START}\n|----|----|----|\n${row}\n| SCN-002 | a ([notes][notes]) | b ([screen][screen]) |`,
      );
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, row), notConflict("SCN")),
      ]);
    });

    test("reports a section of prose without a row at its heading", () => {
      const text = withOpenConflicts("The clerk and the screen disagree.");
      assert.deepEqual(problemsOf(runText(text)), [
        idProblem(lineNumberOf(text, OPEN_CONFLICTS), NO_ROW),
      ]);
    });

    for (const [name, body] of [
      ["Not established", "Not established"],
      ["None found. with prose", "None found.\n\nThe clerk and the screen disagree."],
      ["None found. twice", "None found.\n\nNone found."],
      ["None found. with other words", "None found here."],
      ["a ### heading", "### SCN-001: Two buttons\n\n[notes][notes] [screen][screen]"],
      ["a fenced block", "```text\nNone found.\n```"],
    ]) {
      test(`reports a section that holds ${name} and no row`, () => {
        const text = withOpenConflicts(body);
        assert.deepEqual(problemsOf(runText(text)), [
          idProblem(lineNumberOf(text, OPEN_CONFLICTS), NO_ROW),
        ]);
      });
    }

    test("reports an empty section once, as an empty section", () => {
      const text = withOpenConflicts("");
      assert.deepEqual(checksAndLines(runText(text)), [`heading:${lineNumberOf(text, OPEN_CONFLICTS)}`]);
    });

    test("asks no ID of the rows of another section", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n| Notes | None | [notes][notes] |`);
      assert.deepEqual(problemsOf(runText(text)), []);
    });
  });
});

describe("contract script item citation check", () => {
  const ITEM_ROW = "| ITM-001 | Order | [order notes][notes] |";
  const FLOW_HEADING = "### FLW-001: Approve an order";
  const FLOW_CITATION = "A clerk approves each submitted order ([approval notes][notes]).";
  const CONFLICT_ROW = validDocument.split("\n").find((line) => line.startsWith("| SCN-001 |"));
  const TWO_CITATIONS = "| SCN-001 | One clerk ([notes][notes]). | Two buttons ([screen][screen]). |";

  const noCitation = (id) =>
    `${id} has no citation: cite it with [label][id], or write Not established`;
  const conflictCitations = (count) =>
    `a row of "## Open conflicts" holds ${count} of the 2 citations it needs: cite each claim`;

  describe("table rows", () => {
    test("accepts the valid document, whose rows and headings each carry a citation", () => {
      assert.deepEqual(problemsOfCheck(run(), "citation"), []);
    });

    test("reports a row that defines an item and cites nothing, at its line", () => {
      const row = "| ITM-001 | Order | Customers place orders. |";
      const text = changeValid(ITEM_ROW, row);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, row), noCitation("ITM-001")),
      ]);
    });

    test("accepts a row that says Not established instead of citing", () => {
      const text = changeValid(ITEM_ROW, "| ITM-001 | Order | Not established |");
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("accepts a row with several citations", () => {
      const text = changeValid(ITEM_ROW, "| ITM-001 | Order | [a][notes] [b][notes] [c][screen] |");
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("accepts a citation whose label holds balanced brackets", () => {
      const text = changeValid(ITEM_ROW, "| ITM-001 | Order | [the [legacy] notes][notes] |");
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("counts a citation whose label holds balanced brackets in a conflict row", () => {
      const row = "| SCN-001 | One clerk ([the [old] notes][notes]). | Two buttons ([a [b] c][screen]). |";
      assert.deepEqual(problemsOf(runText(changeValid(CONFLICT_ROW, row))), []);
    });

    test("does not take an escaped bracket as the start of a label", () => {
      const row = "| ITM-001 | Order | \\[order notes][notes] |";
      const text = changeValid(ITEM_ROW, row);
      assert.deepEqual(problemsOfCheck(runText(text), "citation").map((problem) => problem.line), [
        lineNumberOf(text, row),
      ]);
    });

    test("accepts a citation in any cell of the row", () => {
      const text = changeValid(ITEM_ROW, "| ITM-001 | Order ([order notes][notes]) | None. |");
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("does not take a citation on a neighbouring row as the citation of the row", () => {
      const row = "| ITM-002 | Customer | Customers pay. |";
      const cited = "| ITM-003 | Invoice | [invoice notes][notes] |";
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n${row}\n${cited}`);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, row), noCitation("ITM-002")),
      ]);
    });

    test("reports a citation that sits only in a code span", () => {
      const row = "| ITM-001 | Order | `[order notes][notes]` |";
      const text = changeValid(ITEM_ROW, row);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, row), noCitation("ITM-001")),
      ]);
    });

    test("reports a Not established that sits only in a code span", () => {
      const row = "| ITM-001 | Order | `Not established` |";
      const text = changeValid(ITEM_ROW, row);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, row), noCitation("ITM-001")),
      ]);
    });

    test("reports a bracket pair that is no reference link", () => {
      for (const cell of ["[order notes]", "[notes] [order notes]", "[][notes]", "[order notes][]"]) {
        const row = `| ITM-001 | Order | ${cell} |`;
        const text = changeValid(ITEM_ROW, row);
        assert.deepEqual(
          problemsOf(runText(text)),
          [citationProblem(lineNumberOf(text, row), noCitation("ITM-001"))],
          cell,
        );
      }
    });

    test("reports each defining row that cites nothing, and no other row", () => {
      const first = "| ITM-001 | Order | one |";
      const second = "| ITM-002 | Customer | two |";
      const other = "| Notes | Orders are not archived | three |";
      const text = changeValid(ITEM_ROW, `${first}\n${second}\n${other}`);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, first), noCitation("ITM-001")),
        citationProblem(lineNumberOf(text, second), noCitation("ITM-002")),
      ]);
    });

    test("leaves a row of an ID with no declared prefix to the template", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n| ABC-001 | Other | none |`);
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("reports a repeated definition row of its own", () => {
      const repeat = "| ITM-001 | Order again | none |";
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n${repeat}`);
      const line = lineNumberOf(text, repeat);
      assert.deepEqual(checksAndLines(runText(text)), [`id:${line}`, `citation:${line}`]);
    });
  });

  describe("### items", () => {
    test("reports a heading item that cites nothing, at the heading line", () => {
      const text = changeValid(FLOW_CITATION, "A clerk approves each submitted order.");
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, FLOW_HEADING), noCitation("FLW-001")),
      ]);
    });

    test("accepts Not established below the heading", () => {
      const text = changeValid(FLOW_CITATION, "Not established.");
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("accepts a citation anywhere before the next heading, even after the diagram", () => {
      const text = changeValid(FLOW_CITATION, "A clerk approves each submitted order.").replace(
        "```\n\n## Open conflicts",
        "```\n\nThe diagram follows the notes ([approval notes][notes]).\n\n## Open conflicts",
      );
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("does not take a citation on the heading line itself", () => {
      const heading = `${FLOW_HEADING} ([approval notes][notes])`;
      const text = changeValid(FLOW_HEADING, heading).replace(FLOW_CITATION, "A clerk approves.");
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, heading), noCitation("FLW-001")),
      ]);
    });

    test("ends the item at the next ### heading", () => {
      const text = changeValid(FLOW_CITATION, "A clerk approves each submitted order.").replace(
        "```\n\n## Open conflicts",
        "```\n\n### Detail\n\nSee ([approval notes][notes]).\n\n## Open conflicts",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, FLOW_HEADING), noCitation("FLW-001")),
      ]);
    });

    test("ends the item at a ## heading", () => {
      const text = changeValid(FLOW_CITATION, "A clerk approves each submitted order.").replace(
        "```\n\n## Open conflicts\n",
        "```\n\n## Open conflicts\n\nSee ([approval notes][notes]).\n",
      );
      assert.ok(
        problemsOfCheck(runText(text), "citation").some(
          (problem) => problem.line === lineNumberOf(text, FLOW_HEADING),
        ),
      );
    });

    test("ends the item at a heading that has no text", () => {
      const text = changeValid(FLOW_CITATION, "A clerk approves each submitted order.").replace(
        "```\n\n## Open conflicts",
        "```\n\n###\n\nSee ([approval notes][notes]).\n\n## Open conflicts",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, FLOW_HEADING), noCitation("FLW-001")),
      ]);
    });

    test("ends the item at a # heading", () => {
      const text = changeValid(FLOW_CITATION, "A clerk approves each submitted order.").replace(
        "```\n\n## Open conflicts",
        "```\n\n# Appendix\n\nSee ([approval notes][notes]).\n\n## Open conflicts",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, FLOW_HEADING), noCitation("FLW-001")),
      ]);
    });

    test("does not end the item at a #### heading", () => {
      const text = changeValid(
        FLOW_CITATION,
        "A clerk approves.\n\n#### Notes\n\nSee ([approval notes][notes]).",
      );
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("does not end the item at a heading line inside a fenced block", () => {
      const text = changeValid(
        FLOW_CITATION,
        "```text\n### Detail\n## Other\n```\n\nSee ([approval notes][notes]).",
      );
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("does not count a citation inside a fenced block", () => {
      const text = changeValid(FLOW_CITATION, "```text\n([approval notes][notes])\nNot established\n```");
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, FLOW_HEADING), noCitation("FLW-001")),
      ]);
    });

    test("does not count a reference inside the mermaid block of the item", () => {
      const text = changeValid(FLOW_CITATION, "A clerk approves.").replace(
        "  A[Submitted order] --> B[Approved order]",
        "  A[Submitted order] --> B[Approved order]\n  %% [a][notes]",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, FLOW_HEADING), noCitation("FLW-001")),
      ]);
    });

    test("reports each heading item that cites nothing", () => {
      const text = changeValid(FLOW_CITATION, "A clerk approves.").replace(
        "```\n\n## Open conflicts",
        `\`\`\`\n\n### FLW-002: Cancel an order\n\nA clerk cancels.\n\n${DIAGRAM}\n\n## Open conflicts`,
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, FLOW_HEADING), noCitation("FLW-001")),
        citationProblem(lineNumberOf(text, "### FLW-002: Cancel an order"), noCitation("FLW-002")),
      ]);
    });

    test("reports a heading item of the Items section that cites nothing", () => {
      const text = changeValid(ITEM_ROW, `${ITEM_ROW}\n\n### ITM-002: Customer\n\nCustomers pay.`);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, "### ITM-002: Customer"), noCitation("ITM-002")),
      ]);
    });
  });

  describe("open conflict rows", () => {
    test("accepts a row with one citation for each claim", () => {
      const text = changeValid(CONFLICT_ROW, TWO_CITATIONS);
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("accepts two citations in one claim", () => {
      const row = "| SCN-001 | One clerk ([a][notes]) ([b][notes]). | Two buttons, as the screen shows. |";
      const text = changeValid(CONFLICT_ROW, row).replace(
        "[order notes][notes]",
        "[order notes][notes] [screen][screen]",
      );
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("reports a row with one citation, at its line", () => {
      const row = "| SCN-001 | One clerk ([notes][notes]). | Two buttons. |";
      const text = changeValid(CONFLICT_ROW, row).replace(
        "[order notes][notes]",
        "[order notes][notes] [screen][screen]",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, row), conflictCitations(1)),
      ]);
    });

    test("reports a row with no citation once, not as an item as well", () => {
      const row = "| SCN-001 | One clerk. | Two buttons. |";
      const text = changeValid(CONFLICT_ROW, row).replace(
        "[order notes][notes]",
        "[order notes][notes] [screen][screen]",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, row), conflictCitations(0)),
      ]);
    });

    test("does not take Not established for a citation", () => {
      const row = "| SCN-001 | One clerk ([notes][notes]). | Not established |";
      const text = changeValid(CONFLICT_ROW, row).replace(
        "[order notes][notes]",
        "[order notes][notes] [screen][screen]",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, row), conflictCitations(1)),
      ]);
    });

    test("does not count a citation inside a code span", () => {
      const row = "| SCN-001 | One clerk ([notes][notes]). | `[screen][screen]` |";
      const text = changeValid(CONFLICT_ROW, row).replace(
        "[order notes][notes]",
        "[order notes][notes] [screen][screen]",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, row), conflictCitations(1)),
      ]);
    });

    test("reports each row with fewer than two citations", () => {
      const first = "| SCN-001 | One clerk. | Two buttons. |";
      const second = "| SCN-002 | One clerk ([notes][notes]). | Two buttons. |";
      const text = changeValid(CONFLICT_ROW, `${first}\n${second}`).replace(
        "[order notes][notes]",
        "[order notes][notes] [screen][screen]",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, first), conflictCitations(0)),
        citationProblem(lineNumberOf(text, second), conflictCitations(1)),
      ]);
    });

    test("asks a body row that is no conflict for two citations as well", () => {
      const row = "| Two buttons | One clerk ([notes][notes]). | Two buttons. |";
      const text = changeValid(CONFLICT_ROW, `${CONFLICT_ROW}\n${row}`);
      const line = lineNumberOf(text, row);
      assert.deepEqual(checksAndLines(runText(text)), [`id:${line}`, `citation:${line}`]);
    });

    test("asks nothing of a section that says None found.", () => {
      const text = validDocument
        .replace(/(## Open conflicts\n\n)[\s\S]*?(\n## Sources)/, "$1None found.\n$2")
        .replace("[order notes][notes]", "[order notes][notes] [screen][screen]");
      assert.ok(text.includes("None found."), "the section says None found.");
      assert.deepEqual(problemsOf(runText(text)), []);
    });
  });
});

describe("contract script sources check", () => {
  const NOTES_DEFINITION = "[notes]: ../evidence/notes.md#L1-L3";
  const SCREEN_DEFINITION = "[screen]: ../evidence/screen.png";
  const FLOW_CITATION = "A clerk approves each submitted order ([approval notes][notes]).";
  const NONE_FOUND = "None found.";
  const ANCHORLESS_EXTENSIONS = [
    ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tif", ".tiff", ".webp", ".svg", ".emf", ".wmf",
    ".pdf", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx", ".odt", ".odp", ".ods", ".vsd", ".vsdx",
  ];
  const ANCHORED_EXTENSIONS = [".md", ".txt", ".html", ".json", ".pngx", ".docm", ".xlsm", ".odg", ".heic", ".jpe"];
  const USE_LINES = validDocument.split("\n").flatMap((line, index) =>
    (line.match(/\]\[(?:notes|screen)\]/g) ?? []).map(() => index + 1),
  );

  const NOT_A_DEFINITION =
    'this line of "## Sources" is no definition: write [id]: <path>#L<n>, or only None found.';
  const defineAgain = (id, line) => `[${id}] is defined again: its first definition is on line ${line}`;
  const unused = (id) =>
    `[${id}] is defined but no [label][${id}] uses it: use it, or remove the definition`;
  const undefinedCitation = (id) =>
    `[${id}] is cited but not defined: define it in "## Sources", or correct the citation`;
  const noAnchor = (id) => `[${id}] has no line anchor: write #L<n> or #L<n>-L<m>`;
  const malformedAnchor = (id, anchor) =>
    `[${id}] has the line anchor ${JSON.stringify(`#${anchor}`)}: write #L<n> or #L<n>-L<m>, and a # in the path as %23`;
  const reversedAnchor = (id, anchor) => `[${id}] has the line anchor #${anchor}: n must not be above m`;
  const zeroLineAnchor = (id, anchor) => `[${id}] has the line anchor #${anchor}: lines start at L1`;
  const forbiddenAnchor = (id, extension) =>
    `[${id}] cites a ${extension} file: leave out the line anchor`;
  const noPath = (id) => `[${id}] has no path: write [id]: <path>#L<n>`;
  const spaceInPath = (id) => `[${id}] has a space in its path: write it as %20`;
  const parenthesisInPath = (id) =>
    `[${id}] has a parenthesis in its path: write ( as %28 and ) as %29`;
  const percentInPath = (id) =>
    `[${id}] has a % in its path that starts no %20, %28, %29, %23 or %25: write it as %25`;

  function withSourcesBody(text, body) {
    const start = text.lastIndexOf(`${SOURCES}\n`);
    return `${text.slice(0, start)}${SOURCES}\n\n${body}\n`;
  }

  const NO_CITATIONS = withSourcesBody(
    changeValid(" ([notes][notes])", "")
      .replace("[order notes][notes]", "Not established")
      .replace(FLOW_CITATION, "Not established.")
      .replace(/(## Open conflicts\n\n)[\s\S]*?\n(?=## Sources\n)/, `$1${NONE_FOUND}\n\n`),
    NONE_FOUND,
  );

  function withExtraSources(definitions, uses = true) {
    const lines = definitions.map(([id, destination]) => `[${id}]: ${destination}`);
    const text = changeValid(SCREEN_DEFINITION, [SCREEN_DEFINITION, ...lines].join("\n"));
    if (!uses) return { text, lines };
    const citations = definitions.map(([id]) => `[label][${id}]`).join(" ");
    return { text: text.replace("[order notes][notes]", `[order notes][notes] ${citations}`), lines };
  }

  function runSource(destination) {
    const definition = `[notes]: ${destination}`;
    const text = changeValid(NOTES_DEFINITION, definition);
    return { line: lineNumberOf(text, definition), result: runText(text) };
  }

  describe("definition lines", () => {
    test("accepts the valid document, whose Sources hold two definitions", () => {
      assert.deepEqual(problemsOfCheck(run(), "citation"), []);
    });

    test("accepts a Sources section that holds only None found. when nothing is cited", () => {
      assert.ok(NO_CITATIONS.endsWith(`${SOURCES}\n\n${NONE_FOUND}\n`));
      assert.deepEqual(problemsOf(runText(NO_CITATIONS)), []);
    });

    test("accepts None found. with spaces around it and blank lines about it", () => {
      for (const body of ["None found.  \t", "\n\n  None found.\n\n"]) {
        assert.deepEqual(problemsOf(runText(withSourcesBody(NO_CITATIONS, body))), [], JSON.stringify(body));
      }
    });

    test("reports None found. with other words, at its line", () => {
      for (const words of ["None found here.", "None found.. ", "Not established", "none found."]) {
        const text = withSourcesBody(NO_CITATIONS, words);
        const line = lineNumbersOf(text, words).at(-1);
        assert.deepEqual(
          problemsOf(runText(text)),
          [citationProblem(line, NOT_A_DEFINITION)],
          words,
        );
      }
    });

    test("reports None found. beside a definition, at its line", () => {
      const text = changeValid(`${SOURCES}\n\n`, `${SOURCES}\n\n${NONE_FOUND}\n`);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, NONE_FOUND), NOT_A_DEFINITION),
      ]);
    });

    test("reports each None found. line when it is not alone", () => {
      const text = withSourcesBody(NO_CITATIONS, `${NONE_FOUND}\n\n${NONE_FOUND}`);
      const [, ...sourcesLines] = lineNumbersOf(text, NONE_FOUND);
      assert.equal(sourcesLines.length, 2);
      assert.deepEqual(
        problemsOf(runText(text)),
        sourcesLines.map((line) => citationProblem(line, NOT_A_DEFINITION)),
      );
    });

    for (const line of [
      "Orders are described in the notes.",
      "notes: ../evidence/notes.md#L1",
      "[notes] ../evidence/notes.md#L1",
      "[notes]:",
      "[]: ../evidence/notes.md#L1",
      "- [extra]: ../evidence/notes.md#L1",
      "    [extra]: ../evidence/notes.md#L1",
      "`[extra]: ../evidence/notes.md#L1`",
    ]) {
      test(`reports the line ${JSON.stringify(line)} as no definition, at its line`, () => {
        const text = changeValid(SCREEN_DEFINITION, `${SCREEN_DEFINITION}\n${line}`);
        assert.deepEqual(problemsOf(runText(text)), [
          citationProblem(lineNumberOf(text, line), NOT_A_DEFINITION),
        ]);
      });
    }

    test("reads a fenced block of Sources line by line, and takes no definition in it", () => {
      const fenced = "```text\n[extra]: ../evidence/notes.md#L1\n```";
      const text = changeValid(SCREEN_DEFINITION, `${SCREEN_DEFINITION}\n${fenced}`);
      const first = lineNumberOf(text, "```text");
      assert.deepEqual(
        problemsOf(runText(text)),
        [first, first + 1, first + 2].map((line) => citationProblem(line, NOT_A_DEFINITION)),
      );
    });

    test("accepts a definition with up to three leading spaces, trailing spaces and no gap after the colon", () => {
      for (const definition of [
        "   [screen]: ../evidence/screen.png",
        "[screen]: ../evidence/screen.png  \t",
        "[screen]:../evidence/screen.png",
        "[screen]:   ../evidence/screen.png",
      ]) {
        const text = changeValid(SCREEN_DEFINITION, definition);
        assert.deepEqual(problemsOf(runText(text)), [], JSON.stringify(definition));
      }
    });

    test("reads each Sources section of a document that repeats the heading", () => {
      const text = `${validDocument}\n${SOURCES}\n\nOrders are described in the notes.\n`;
      const [, repeated] = lineNumbersOf(text, SOURCES);
      assert.deepEqual(checksAndLines(runText(text)), [
        `heading:${repeated}`,
        `citation:${lineNumberOf(text, "Orders are described in the notes.")}`,
      ]);
    });

    test("ends the Sources section at the next ## heading", () => {
      const text = `${validDocument}\n## 4. Notes\n\nSome text.\n`;
      const result = runText(text);
      assert.deepEqual(checksAndLines(result), [`heading:${lineNumberOf(text, "## 4. Notes")}`]);
    });
  });

  describe("definitions and uses", () => {
    test("reports a definition that no citation uses, at its line", () => {
      const definition = "[extra]: ../evidence/notes.md#L2";
      const text = changeValid(SCREEN_DEFINITION, `${SCREEN_DEFINITION}\n${definition}`);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, definition), unused("extra")),
      ]);
    });

    test("reports a definition used only in a code span or a fenced block", () => {
      const definition = "[extra]: ../evidence/notes.md#L2";
      const text = changeValid(SCREEN_DEFINITION, `${SCREEN_DEFINITION}\n${definition}`).replace(
        "\n## 2. Items",
        "\nUse `[a][extra]` here.\n\n```text\n[b][extra]\n```\n\n## 2. Items",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, definition), unused("extra")),
      ]);
    });

    test("reports a repeated definition at its line, naming the first", () => {
      const repeat = "[notes]: ../evidence/notes.md#L2";
      const text = changeValid(SCREEN_DEFINITION, `${SCREEN_DEFINITION}\n${repeat}`);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, repeat), defineAgain("notes", lineNumberOf(text, NOTES_DEFINITION))),
      ]);
    });

    test("reports every later definition of one id, each naming the first", () => {
      const second = "[notes]: ../evidence/notes.md#L2";
      const third = "[notes]: ../evidence/notes.md#L3";
      const text = changeValid(SCREEN_DEFINITION, `${SCREEN_DEFINITION}\n${second}\n${third}`);
      const first = lineNumberOf(text, NOTES_DEFINITION);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, second), defineAgain("notes", first)),
        citationProblem(lineNumberOf(text, third), defineAgain("notes", first)),
      ]);
    });

    test("reports an unused id that is defined twice once as unused and once as repeated", () => {
      const { text, lines } = withExtraSources(
        [
          ["extra", "../evidence/notes.md#L2"],
          ["extra", "../evidence/notes.md#L3"],
        ],
        false,
      );
      const [first, second] = lines.map((line) => lineNumberOf(text, line));
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(first, unused("extra")),
        citationProblem(second, defineAgain("extra", first)),
      ]);
    });

    test("reports a citation of an undefined id, at the line of the use", () => {
      const row = "| ITM-001 | Order | [order notes][missing] |";
      const text = changeValid("| ITM-001 | Order | [order notes][notes] |", row);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, row), undefinedCitation("missing")),
      ]);
    });

    test("reports each undefined use, even when several share a line", () => {
      const row = "| ITM-001 | Order | [a][one] [b][notes] [c][two] [d][one] |";
      const text = changeValid("| ITM-001 | Order | [order notes][notes] |", row);
      const line = lineNumberOf(text, row);
      assert.deepEqual(
        problemsOf(runText(text)),
        ["one", "two", "one"].map((id) => citationProblem(line, undefinedCitation(id))),
      );
    });

    test("compares an id with its definition letter for letter", () => {
      const row = "| ITM-001 | Order | [order notes][Notes] |";
      const text = changeValid("| ITM-001 | Order | [order notes][notes] |", row);
      assert.deepEqual(problemsOf(runText(text)), [
        citationProblem(lineNumberOf(text, row), undefinedCitation("Notes")),
      ]);
    });

    test("reads no use in the path of a definition", () => {
      const { result } = runSource("../evidence/file[1][2].md#L1");
      assert.deepEqual(problemsOf(result), []);
    });

    test("reads no use in a code span or a fenced block, and no placeholder either", () => {
      const quoted =
        "Quote `<% x %>`, `{{ x }}` and `a[b][c]` as code.\n\n```text\n<% x %>\n{{ x }}\na[b][c]\n```";
      const text = changeValid("\n## 2. Items", `\n${quoted}\n\n## 2. Items`);
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("reports every use as undefined when Sources says only None found.", () => {
      const result = runText(withSourcesBody(validDocument, NONE_FOUND));
      assert.deepEqual(
        problemsOfCheck(result, "citation").map((problem) => problem.line),
        USE_LINES,
      );
      assert.ok(problemsOfCheck(result, "citation").every((problem) => problem.message.endsWith("correct the citation")));
    });

    test("reports every use as undefined when the document has no Sources section", () => {
      const result = runText(changeValid(`${SOURCES}\n\n`, ""));
      assert.deepEqual(
        problemsOfCheck(result, "citation").map((problem) => problem.line),
        USE_LINES,
      );
    });
  });

  describe("path and anchor format", () => {
    test("accepts a line range, a single line and a range of one line", () => {
      for (const anchor of ["L5", "L2-L2", "L1-L3", "L10-L100", "L7-L8"]) {
        const { result } = runSource(`../evidence/notes.md#${anchor}`);
        assert.deepEqual(problemsOf(result), [], anchor);
      }
    });

    test("accepts every encoding that the rules allow in one path", () => {
      const { result } = runSource("../evidence/a%20b%28c%29%23d%25e%2520.md#L1");
      assert.deepEqual(problemsOf(result), []);
    });

    for (const destination of [
      "../evidence/notes.md",
      "../evidence/page.html",
      "../evidence/data.json",
      "../evidence/README",
      "../evidence/image.png.txt",
      "../evidence/x.pngx",
      "../evidence.png/notes",
      "notes.md",
    ]) {
      test(`requires the line anchor of ${destination}`, () => {
        const { line, result } = runSource(destination);
        assert.deepEqual(problemsOf(result), [citationProblem(line, noAnchor("notes"))]);
      });
    }

    for (const anchor of ["", "L", "1", "L1-3", "l1", "L1-L", "L1-L2-L3", "L1#L2", "L-1", "L1 note", "L1,L2", "b.md#L1"]) {
      test(`reports the anchor #${anchor} as no line anchor`, () => {
        const { line, result } = runSource(`../evidence/notes.md#${anchor}`);
        assert.deepEqual(problemsOf(result), [citationProblem(line, malformedAnchor("notes", anchor))]);
      });
    }

    test("reports a range whose first line is above its last line", () => {
      for (const anchor of ["L3-L1", "L10-L9", "L100000000000000000000-L99999999999999999999"]) {
        const { line, result } = runSource(`../evidence/notes.md#${anchor}`);
        assert.deepEqual(problemsOf(result), [citationProblem(line, reversedAnchor("notes", anchor))], anchor);
      }
    });

    test("reports a line anchor that cites line 0, alone or as the first line of a range", () => {
      for (const anchor of ["L0", "L00", "L0-L0", "L0-L2"]) {
        const { line, result } = runSource(`../evidence/notes.md#${anchor}`);
        assert.deepEqual(problemsOf(result), [citationProblem(line, zeroLineAnchor("notes", anchor))], anchor);
      }
    });

    test("forbids the line anchor for each file kind of the closed list, in any case", () => {
      assert.equal(ANCHORLESS_EXTENSIONS.length, 23);
      const extensions = [...ANCHORLESS_EXTENSIONS, ...ANCHORLESS_EXTENSIONS.map((e) => e.toUpperCase())];
      const definitions = extensions.map((extension, index) => [`f${index}`, `../evidence/file${extension}#L1`]);
      const { text, lines } = withExtraSources(definitions);
      assert.deepEqual(
        problemsOf(runText(text)),
        extensions.map((extension, index) =>
          citationProblem(lineNumberOf(text, lines[index]), forbiddenAnchor(`f${index}`, extension.toLowerCase())),
        ),
      );
    });

    test("accepts a file kind of the closed list without a line anchor, in any case", () => {
      const extensions = [...ANCHORLESS_EXTENSIONS, ...ANCHORLESS_EXTENSIONS.map((e) => e.toUpperCase()), ".PnG"];
      const definitions = extensions.map((extension, index) => [`f${index}`, `../evidence/file${extension}`]);
      assert.deepEqual(problemsOf(runText(withExtraSources(definitions).text)), []);
    });

    test("requires the line anchor of each other file kind, and takes it", () => {
      const required = ANCHORED_EXTENSIONS.map((extension, index) => [`f${index}`, `../evidence/file${extension}`]);
      const { text, lines } = withExtraSources(required);
      assert.deepEqual(
        problemsOf(runText(text)),
        required.map(([id], index) => citationProblem(lineNumberOf(text, lines[index]), noAnchor(id))),
      );
      const anchored = required.map(([id, destination]) => [id, `${destination}#L1`]);
      assert.deepEqual(problemsOf(runText(withExtraSources(anchored).text)), []);
    });

    test("reports a space in a path", () => {
      const { line, result } = runSource("../evidence/my notes.md#L1");
      assert.deepEqual(problemsOf(result), [citationProblem(line, spaceInPath("notes"))]);
    });

    test("reports a parenthesis in a path once, whether it opens or closes", () => {
      for (const path of ["notes(1).md", "notes(1.md", "notes1).md"]) {
        const { line, result } = runSource(`../evidence/${path}#L1`);
        assert.deepEqual(problemsOf(result), [citationProblem(line, parenthesisInPath("notes"))], path);
      }
    });

    test("reports a percent sign that starts no allowed code", () => {
      for (const path of ["100%.md", "a%2.md", "a%2f.md", "a%zz.md", "a%%20.md", "a%20%.md", "a%2F.md"]) {
        const { line, result } = runSource(`../evidence/${path}#L1`);
        assert.deepEqual(problemsOf(result), [citationProblem(line, percentInPath("notes"))], path);
      }
    });

    test("reports an empty path", () => {
      const { line, result } = runSource("#L1");
      assert.deepEqual(problemsOf(result), [citationProblem(line, noPath("notes"))]);
    });

    test("reports each fault of one definition at its line, the path before the anchor", () => {
      const { line, result } = runSource("../evidence/my notes(1).md#L3-L1");
      assert.deepEqual(problemsOf(result), [
        citationProblem(line, spaceInPath("notes")),
        citationProblem(line, parenthesisInPath("notes")),
        citationProblem(line, reversedAnchor("notes", "L3-L1")),
      ]);
    });
  });
});

describe("contract script citation targets", () => {
  const unreadable = (id, file) => `[${id}] cites ${file}, which is not a readable file`;
  const beyond = (id, line, file, lines) => `[${id}] cites line ${line} of ${file}, which has ${lines}`;
  const refused = (id, file) => `[${id}] cites ${file}, which this request does not allow as evidence`;
  const allowing = (...files) => ({ files: [SCREEN_FILE, ...files] });

  function runNotes(destination, changes = {}) {
    const text = validDocumentCiting(destination, "../evidence/screen.png");
    return {
      line: lineNumberOf(text, `[notes]: ${destination}`),
      result: runIn(workspace, text, changes),
    };
  }

  describe("existence", () => {
    test("accepts the valid document, whose citations name allowed files within their lines", () => {
      assert.deepEqual(problemsOf(run()), []);
    });

    test("reports a file that does not exist, at the line of its definition", () => {
      const { line, result } = runNotes("../evidence/missing.md#L1");
      assert.deepEqual(problemsOf(result), [
        citationProblem(line, unreadable("notes", "evidence/missing.md")),
      ]);
    });

    test("reports a missing file of a kind that takes no line anchor", () => {
      const text = validDocumentCiting("../evidence/notes.md#L1-L3", "../evidence/missing.png");
      const line = lineNumberOf(text, "[screen]: ../evidence/missing.png");
      assert.deepEqual(problemsOf(runIn(workspace, text)), [
        citationProblem(line, unreadable("screen", "evidence/missing.png")),
      ]);
    });

    test("reports a directory as no readable file", () => {
      const { line, result } = runNotes("../evidence#L1");
      assert.deepEqual(problemsOf(result), [citationProblem(line, unreadable("notes", "evidence"))]);
    });

    test(
      "reports a file that it may not read as no readable file",
      { skip: process.getuid?.() === 0 && "root may read a file of mode 0o000" },
      () => {
        const locked = "evidence/locked.md";
        writeFileIn(workspace, locked);
        chmodSync(join(workspace, locked), 0o000);
        try {
          const { line, result } = runNotes(`../${locked}#L1`, { cite: allowing(locked) });
          assert.deepEqual(problemsOf(result), [citationProblem(line, unreadable("notes", locked))]);
        } finally {
          rmSync(join(workspace, locked));
        }
      },
    );

    test("reports a device file as no readable file, and never reads it", () => {
      const toRoot = "../".repeat(40);
      const { line, result } = runNotes(`${toRoot}dev/zero#L1`);
      assert.deepEqual(problemsOf(result), [
        citationProblem(line, unreadable("notes", relative(workspace, "/dev/zero"))),
      ]);
    });

    test("names the file as the workspace-relative path that the citation resolves to", () => {
      const { line, result } = runNotes("../evidence/./sub/../missing.md#L1");
      assert.deepEqual(problemsOf(result), [
        citationProblem(line, unreadable("notes", "evidence/missing.md")),
      ]);
    });

    test("reports each definition of a missing file, including a repeated one", () => {
      const repeat = "[notes]: ../evidence/missing.md#L1";
      const text = validDocumentCiting("../evidence/missing.md#L1", "../evidence/screen.png").replace(
        "[screen]: ../evidence/screen.png",
        `[screen]: ../evidence/screen.png\n${repeat}`,
      );
      const [first, second] = lineNumbersOf(text, repeat);
      assert.deepEqual(
        problemsOf(runIn(workspace, text)).map((problem) => [problem.line, problem.message]),
        [
          [first, unreadable("notes", "evidence/missing.md")],
          [second, "[notes] is defined again: its first definition is on line " + first],
          [second, unreadable("notes", "evidence/missing.md")],
        ],
      );
    });
  });

  describe("line count", () => {
    const COUNTED = [
      ["three.md", "a\nb\nc\n", 3, "3 lines"],
      ["no-final-newline.md", "a\nb\nc", 3, "3 lines"],
      ["crlf.md", "a\r\nb\r\n", 2, "2 lines"],
      ["blank-lines.md", "\n\n\n", 3, "3 lines"],
      ["one-line.md", "only\n", 1, "1 line"],
      ["empty.md", "", 0, "0 lines"],
    ];
    for (const [name, content] of COUNTED) writeFileIn(workspace, `evidence/${name}`, content);

    for (const [name, , count, words] of COUNTED) {
      const file = `evidence/${name}`;

      test(`accepts the lines of ${name} up to its last, and no more`, () => {
        for (const anchor of count > 0 ? [`L1`, `L${count}`, `L1-L${count}`, `L${count}-L${count}`] : []) {
          const { result } = runNotes(`../${file}#${anchor}`, { cite: allowing(file) });
          assert.deepEqual(problemsOf(result), [], anchor);
        }
        for (const anchor of [`L${count + 1}`, `L1-L${count + 1}`, `L${count + 1}-L${count + 1}`]) {
          const { line, result } = runNotes(`../${file}#${anchor}`, { cite: allowing(file) });
          assert.deepEqual(
            problemsOf(result),
            [citationProblem(line, beyond("notes", count + 1, file, words))],
            anchor,
          );
        }
      });
    }

    test("counts the lines of a file longer than three read chunks, across each chunk boundary", () => {
      const chunkBytes = 1024 * 1024;
      const line = "abcdef\n";
      const totalBytes = 3 * chunkBytes + 5;
      const fullLines = Math.floor(totalBytes / line.length);
      const tail = "x".repeat(totalBytes % line.length);
      const file = "evidence/chunked.log";
      writeFileIn(workspace, file, line.repeat(fullLines) + tail);
      const count = fullLines + 1;
      try {
        const last = runNotes(`../${file}#L${count}`, { cite: allowing(file) });
        assert.deepEqual(problemsOf(last.result), []);
        const { line: number, result } = runNotes(`../${file}#L${count + 1}`, { cite: allowing(file) });
        assert.deepEqual(problemsOf(result), [
          citationProblem(number, beyond("notes", count + 1, file, `${count} lines`)),
        ]);
      } finally {
        rmSync(join(workspace, file));
      }
    });

    test("counts the lines of a file over 2 GiB", () => {
      const file = "evidence/huge.log";
      writeFileIn(workspace, file, "");
      truncateSync(join(workspace, file), 2_147_483_658);
      try {
        const first = runNotes(`../${file}#L1`, { cite: allowing(file) });
        assert.deepEqual(problemsOf(first.result), []);
        const { line, result } = runNotes(`../${file}#L2`, { cite: allowing(file) });
        assert.deepEqual(problemsOf(result), [citationProblem(line, beyond("notes", 2, file, "1 line"))]);
      } finally {
        rmSync(join(workspace, file));
      }
    });

    test("reports #L0 on an empty file as line 0, not as a line beyond the file", () => {
      const { line, result } = runNotes("../evidence/empty.md#L0", { cite: allowing("evidence/empty.md") });
      assert.deepEqual(problemsOf(result), [
        citationProblem(line, "[notes] has the line anchor #L0: lines start at L1"),
      ]);
    });

    test("reports a range from line 0 that ends beyond the file only as line 0", () => {
      const { line, result } = runNotes("../evidence/three.md#L0-L9", { cite: allowing("evidence/three.md") });
      assert.deepEqual(problemsOf(result), [
        citationProblem(line, "[notes] has the line anchor #L0-L9: lines start at L1"),
      ]);
    });

    test("names the line beyond the file exactly, however large the number", () => {
      const huge = "123456789012345678901234567890";
      const { line, result } = runNotes(`../evidence/three.md#L1-L${huge}`, {
        cite: allowing("evidence/three.md"),
      });
      assert.deepEqual(problemsOf(result), [
        citationProblem(line, beyond("notes", huge, "evidence/three.md", "3 lines")),
      ]);
    });

    test("names the last line of a range that ends beyond the file, not its first", () => {
      const { line, result } = runNotes("../evidence/three.md#L2-L9", { cite: allowing("evidence/three.md") });
      assert.deepEqual(problemsOf(result), [
        citationProblem(line, beyond("notes", 9, "evidence/three.md", "3 lines")),
      ]);
    });

    test("leaves a reversed range to its own problem, whatever the file holds", () => {
      const { line, result } = runNotes("../evidence/three.md#L5-L2", { cite: allowing("evidence/three.md") });
      assert.deepEqual(problemsOf(result), [
        citationProblem(line, "[notes] has the line anchor #L5-L2: n must not be above m"),
      ]);
    });

    test("checks no line of a file kind that takes no line anchor", () => {
      const text = validDocumentCiting("../evidence/notes.md#L1-L3", "../evidence/screen.png#L99");
      const line = lineNumberOf(text, "[screen]: ../evidence/screen.png#L99");
      assert.deepEqual(problemsOf(runIn(workspace, text)), [
        citationProblem(line, "[screen] cites a .png file: leave out the line anchor"),
      ]);
    });

    test("checks no line of a file kind that takes no anchor, whatever the case of its extension", () => {
      writeFileIn(workspace, "evidence/upper.PNG", "one line");
      const text = validDocumentCiting("../evidence/notes.md#L1-L3", "../evidence/upper.PNG#L99");
      const line = lineNumberOf(text, "[screen]: ../evidence/upper.PNG#L99");
      const cite = { files: [NOTES_FILE, "evidence/upper.PNG"] };
      assert.deepEqual(problemsOf(runIn(workspace, text, { cite })), [
        citationProblem(line, "[screen] cites a .png file: leave out the line anchor"),
      ]);
    });

    test("checks the file of a malformed anchor, and no line", () => {
      const malformed =
        '[notes] has the line anchor "#L1-3": write #L<n> or #L<n>-L<m>, and a # in the path as %23';
      const { line, result } = runNotes("../evidence/missing.md#L1-3");
      assert.deepEqual(
        problemsOf(result).map((problem) => [problem.line, problem.message]),
        [
          [line, malformed],
          [line, unreadable("notes", "evidence/missing.md")],
        ],
      );
      const existing = runNotes("../evidence/three.md#L1-3", { cite: allowing("evidence/three.md") });
      assert.deepEqual(problemsOf(existing.result), [citationProblem(existing.line, malformed)]);
    });

    test("resolves a path whose format is wrong, and reports both faults", () => {
      const { line, result } = runNotes("../evidence/absent file.md#L1");
      assert.deepEqual(
        problemsOf(result).map((problem) => [problem.line, problem.message]),
        [
          [line, "[notes] has a space in its path: write it as %20"],
          [line, unreadable("notes", "evidence/absent file.md")],
        ],
      );
      const encoded = runNotes("../evidence/absent%20file.md#L1");
      assert.deepEqual(problemsOf(encoded.result).map((problem) => problem.message), [
        unreadable("notes", "evidence/absent file.md"),
      ]);
    });
  });

  describe("allowed files", () => {
    test("refuses a file that exists and that the request does not allow", () => {
      const { line, result } = runNotes("../evidence/notes.md#L1-L3", { cite: allowing() });
      assert.deepEqual(problemsOf(result), [citationProblem(line, refused("notes", "evidence/notes.md"))]);
    });

    test("refuses every file when the request allows none", () => {
      const result = run({ cite: { files: [] } });
      assert.deepEqual(
        problemsOf(result).map((problem) => problem.message),
        [refused("notes", "evidence/notes.md"), refused("screen", "evidence/screen.png")],
      );
    });

    test("reports the line beyond the file before the refusal", () => {
      const { line, result } = runNotes("../evidence/notes.md#L121", { cite: allowing() });
      assert.deepEqual(
        problemsOf(result).map((problem) => [problem.line, problem.message]),
        [
          [line, beyond("notes", 121, "evidence/notes.md", "120 lines")],
          [line, refused("notes", "evidence/notes.md")],
        ],
      );
    });

    test("resolves the listed files against the workspace and normalises them", () => {
      const normalised = { files: ["out/../evidence/notes.md", "./evidence/screen.png"] };
      assert.deepEqual(problemsOf(run({ cite: normalised })), []);
      const relativeToDocument = { files: ["../evidence/notes.md", SCREEN_FILE] };
      assert.deepEqual(
        problemsOf(run({ cite: relativeToDocument })).map((problem) => problem.message),
        [refused("notes", "evidence/notes.md")],
      );
    });

    test("allows a listed file that does not exist, and reports the citation of it as unreadable", () => {
      const { result } = runNotes("../evidence/missing.md#L1", { cite: allowing("evidence/missing.md") });
      assert.deepEqual(
        problemsOf(result).map((problem) => problem.message),
        [unreadable("notes", "evidence/missing.md")],
      );
    });
  });

  describe("the canonical path", () => {
    const CANONICAL = "reveng/analyses/domain.md";
    const ATTEMPT = "reveng/analyses/.attempts/domain.1.md";
    const attempt = validDocumentCiting("../../evidence/notes.md#L1-L3", "../../evidence/screen.png");
    writeFileIn(workspace, ATTEMPT, attempt);

    test("resolves a citation against the directory of the canonical path", () => {
      const result = run({ document: ATTEMPT, promote: CANONICAL, package: repositoryRoot });
      assert.deepEqual(problemsOf(result), []);
    });

    test("resolves a citation against the document's own directory without a canonical path", () => {
      const result = run({ document: ATTEMPT });
      assert.deepEqual(
        problemsOf(result).map((problem) => problem.message),
        [
          unreadable("notes", "reveng/evidence/notes.md"),
          unreadable("screen", "reveng/evidence/screen.png"),
        ],
      );
    });
  });

  describe("cite kinds", () => {
    function runKinds(notes, screen, cite, changes = {}) {
      const text = validDocumentCiting(notes, screen);
      return { text, result: runIn(kindsWorkspace, text, { cite, ...changes }) };
    }

    const PREPARED = "../evidence/prepared/home.md#L1";
    const RAW = "../evidence/raw/home.html#L1";
    const INTERVIEW = "../evidence/interviews/one.txt#L1";
    const GUIDE = "../docs/guide.md#L1";

    function onlyProblem({ text, result }, line, message) {
      assert.deepEqual(problemsOf(result), [citationProblem(lineNumberOf(text, line), message)]);
    }

    test("allows the prepared files of a kind and refuses its paths", () => {
      assert.deepEqual(problemsOf(runKinds(PREPARED, PREPARED, { kinds: ["screenshots"] }).result), []);
      onlyProblem(
        runKinds(PREPARED, RAW, { kinds: ["screenshots"] }),
        `[screen]: ${RAW}`,
        refused("screen", "evidence/raw/home.html"),
      );
    });

    test("allows the paths of a kind that has no prepared entries", () => {
      assert.deepEqual(problemsOf(runKinds(INTERVIEW, INTERVIEW, { kinds: ["transcripts"] }).result), []);
    });

    test("allows the paths of a kind whose prepared list is empty", () => {
      writeFileIn(
        kindsWorkspace,
        "empty-prepared.yaml",
        stringify({
          ...KINDS_MANIFEST,
          evidence: { screenshots: { paths: ["evidence/raw/"], prepared: [] } },
          lenses: { ...NO_LENSES, interaction: ["screenshots"] },
        }),
      );
      const cite = { kinds: ["screenshots"] };
      const changes = { manifest: "empty-prepared.yaml" };
      assert.deepEqual(problemsOf(runKinds(RAW, RAW, cite, changes).result), []);
      onlyProblem(
        runKinds(RAW, PREPARED, cite, changes),
        `[screen]: ${PREPARED}`,
        refused("screen", "evidence/prepared/home.md"),
      );
    });

    test("allows the files of every kind named, and refuses the files of a kind not named", () => {
      assert.deepEqual(
        problemsOf(runKinds(PREPARED, GUIDE, { kinds: ["screenshots", "documentation"] }).result),
        [],
      );
      onlyProblem(
        runKinds(PREPARED, GUIDE, { kinds: ["screenshots"] }),
        `[screen]: ${GUIDE}`,
        refused("screen", "docs/guide.md"),
      );
    });

    test("allows nothing for an empty list of kinds", () => {
      const { result } = runKinds(PREPARED, GUIDE, { kinds: [] });
      assert.deepEqual(
        problemsOf(result).map((problem) => problem.message),
        [refused("notes", "evidence/prepared/home.md"), refused("screen", "docs/guide.md")],
      );
    });

    test("allows what a glob entry selects, with selectFiles", () => {
      writeFileIn(
        kindsWorkspace,
        "globs.yaml",
        stringify({
          ...KINDS_MANIFEST,
          evidence: { screenshots: { paths: ["evidence/raw/*.html"] } },
          lenses: { ...NO_LENSES, interaction: ["screenshots"] },
        }),
      );
      const cite = { kinds: ["screenshots"] };
      assert.deepEqual(problemsOf(runKinds(RAW, RAW, cite, { manifest: "globs.yaml" }).result), []);
      onlyProblem(
        runKinds(RAW, PREPARED, cite, { manifest: "globs.yaml" }),
        `[screen]: ${PREPARED}`,
        refused("screen", "evidence/prepared/home.md"),
      );
    });

    test("reads the manifest that the request names, and reveng.yaml otherwise", () => {
      writeFileIn(
        kindsWorkspace,
        "other.yaml",
        stringify({
          ...KINDS_MANIFEST,
          evidence: { documentation: { paths: ["docs/"] } },
          lenses: { ...NO_LENSES, domain: ["documentation"] },
        }),
      );
      assert.deepEqual(
        problemsOf(runKinds(GUIDE, GUIDE, { kinds: ["documentation"] }, { manifest: "other.yaml" }).result),
        [],
      );
      assertOnlyRequestProblems(
        runKinds(GUIDE, GUIDE, { kinds: ["screenshots"] }, { manifest: "other.yaml" }).result,
        ['cite.kinds: unknown kind "screenshots": evidence of other.yaml does not define it'],
      );
      assert.deepEqual(problemsOf(runKinds(PREPARED, GUIDE, { kinds: ["screenshots", "documentation"] }).result), []);
    });

    test("allows only the listed files for cite files, whatever the manifest holds", () => {
      const cite = { files: ["evidence/raw/home.html"] };
      onlyProblem(
        runKinds(RAW, PREPARED, cite),
        `[screen]: ${PREPARED}`,
        refused("screen", "evidence/prepared/home.md"),
      );
    });

    test("reads no manifest for cite files", () => {
      const { result } = runKinds(RAW, RAW, { files: ["evidence/raw/home.html"] }, { manifest: "missing.yaml" });
      assert.deepEqual(problemsOf(result), []);
    });
  });

  describe("manifest and kind request problems", () => {
    const KINDS = { kinds: ["screenshots"] };
    const runKinds = (changes = {}, text = validDocument) =>
      runIn(kindsWorkspace, text, { cite: KINDS, ...changes });

    for (const [name, content] of [
      ["wrong-version.yaml", stringify({ ...KINDS_MANIFEST, version: 2 })],
      ["two-errors.yaml", stringify({ ...KINDS_MANIFEST, version: 2, focus: 5 })],
      ["broken-yaml.yaml", "evidence: [\n"],
    ]) {
      writeFileIn(kindsWorkspace, name, content);
    }

    test("blocks an invalid manifest with its error", () => {
      assertOnlyRequestProblems(runKinds({ manifest: "wrong-version.yaml" }), [
        "manifest: version: must be 1",
      ]);
    });

    test("blocks an invalid manifest with each of its errors", () => {
      assertOnlyRequestProblems(runKinds({ manifest: "two-errors.yaml" }), [
        "manifest: version: must be 1",
        "manifest: focus: must be a string",
      ]);
    });

    test("blocks a manifest that is not YAML", () => {
      const result = runKinds({ manifest: "broken-yaml.yaml" });
      assert.equal(result.output.verdict, "blocked");
      assert.match(requestMessages(result)[0], /^manifest: broken-yaml\.yaml: invalid YAML/);
    });

    test("blocks a manifest that does not exist", () => {
      assertOnlyRequestProblems(runKinds({ manifest: "missing.yaml" }), [
        "manifest: missing.yaml: the file does not exist",
      ]);
      const none = buildWorkspace({ "out/document.md": validDocument });
      assertOnlyRequestProblems(run({ workspace: none, cite: KINDS }), [
        "manifest: reveng.yaml: the file does not exist",
      ]);
    });

    test("blocks a kind that the evidence of the manifest does not define, once for each kind", () => {
      assertOnlyRequestProblems(runKinds({ cite: { kinds: ["screenshots", "nope", "nada", "nope"] } }), [
        'cite.kinds: unknown kind "nope": evidence of reveng.yaml does not define it',
        'cite.kinds: unknown kind "nada": evidence of reveng.yaml does not define it',
        'cite.kinds: unknown kind "nope": evidence of reveng.yaml does not define it',
      ]);
    });

    test("blocks the name of an inherited property as an unknown kind", () => {
      for (const kind of ["constructor", "toString", "__proto__"]) {
        assertOnlyRequestProblems(runKinds({ cite: { kinds: [kind] } }), [
          `cite.kinds: unknown kind ${JSON.stringify(kind)}: evidence of reveng.yaml does not define it`,
        ]);
      }
    });

    test("reports no unknown kind when the manifest is invalid", () => {
      assertOnlyRequestProblems(runKinds({ manifest: "wrong-version.yaml", cite: { kinds: ["nope"] } }), [
        "manifest: version: must be 1",
      ]);
    });

    test("skips every document check after a manifest or kind problem", () => {
      const text = withLine(SUMMARY_LINE, "{{ x }}");
      assertOnlyRequestProblems(runKinds({ manifest: "missing.yaml" }, text), [
        "manifest: missing.yaml: the file does not exist",
      ]);
      assertOnlyRequestProblems(runKinds({ cite: { kinds: ["nope"] } }, text), [
        'cite.kinds: unknown kind "nope": evidence of reveng.yaml does not define it',
      ]);
    });

    test("reports the document and the manifest problems together", () => {
      const result = run({ workspace: kindsWorkspace, document: "out/missing.md", cite: KINDS, manifest: "missing.yaml" });
      assertOnlyRequestProblems(result, [
        `document: cannot read ${join(kindsWorkspace, "out/missing.md")} (ENOENT)`,
        "manifest: missing.yaml: the file does not exist",
      ]);
    });

    test("validates no manifest when the manifest or the workspace is malformed", () => {
      assertOnlyRequestProblems(runKinds({ manifest: 5 }), ["manifest: must be a non-empty string"]);
      assertOnlyRequestProblems(run({ workspace: 5, cite: KINDS }), [
        "workspace: must be a non-empty string",
      ]);
    });

    test("validates no manifest when cite is malformed", () => {
      assertOnlyRequestProblems(runKinds({ cite: { kinds: "screenshots" } }), [
        "cite.kinds: must be a list of strings",
      ]);
    });
  });

  describe("validator failures", () => {
    function scriptWithValidator(source) {
      const root = mkdtempSync(join(workspace, "scripts-"));
      cpSync(scriptsDirectory, join(root, "scripts"), { recursive: true });
      symlinkSync(join(repositoryRoot, "node_modules"), join(root, "node_modules"));
      writeFileSync(join(root, "scripts/manifest.mjs"), source);
      return join(root, "scripts/contract.mjs");
    }

    const runWith = (source, changes = {}) =>
      run({ workspace: kindsWorkspace, cite: { kinds: ["screenshots"] }, ...changes }, scriptWithValidator(source));

    test("reports what the validator wrote to stderr when it fails", () => {
      const result = runWith('process.stderr.write("crashed\\n"); process.exit(1);\n');
      assertOnlyRequestProblems(result, ["manifest: crashed"]);
    });

    test("names the exit status when the failing validator wrote nothing", () => {
      assertOnlyRequestProblems(runWith("process.exit(3);\n"), [
        "manifest: manifest.mjs exited with status 3",
      ]);
    });

    test("reports a validator that prints no report", () => {
      assertOnlyRequestProblems(runWith('console.log("not json");\n'), [
        "manifest: manifest.mjs printed no report",
      ]);
    });

    test("gives the validator the workspace and the manifest in its request", () => {
      const source =
        'import { readFileSync } from "node:fs";\n' +
        'process.stderr.write(readFileSync(0, "utf8")); process.exit(1);\n';
      const request = (changes) => JSON.parse(requestMessages(runWith(source, changes))[0].slice("manifest: ".length));
      assert.deepEqual(request({}), { workspace: kindsWorkspace, manifest: "reveng.yaml" });
      assert.deepEqual(request({ manifest: "other.yaml" }), {
        workspace: kindsWorkspace,
        manifest: "other.yaml",
      });
    });

    test("reports a manifest that the validator accepts and that cannot be read", () => {
      const validReport = 'console.log(JSON.stringify({ valid: true, errors: [], warnings: [], lenses: {} }));\n';
      assertOnlyRequestProblems(runWith(validReport, { manifest: "vanished.yaml" }), [
        `manifest: cannot read ${join(kindsWorkspace, "vanished.yaml")} (ENOENT)`,
      ]);
    });
  });
});

describe("contract script mermaid check", () => {
  const FENCE = "```mermaid";
  const VALID_DIAGRAM = `${FENCE}\nflowchart LR\n  A[Submitted order] --> B[Approved order]\n\`\`\``;
  const BROKEN_FLOWCHART = "flowchart LR\n  A -->\n  B -->";
  const PARSE_FAILURE = "this mermaid block does not parse: ";

  function diagram(source) {
    return `${FENCE}\n${source}\n\`\`\``;
  }

  function mermaidProblem(line, message) {
    return { line, check: "mermaid", message };
  }

  function noDiagram(id) {
    return `${id} has no diagram: add a fenced block with the info string mermaid below its heading`;
  }

  describe("parsing", () => {
    test("accepts a flowchart, a sequence, a state, a relationship and a class diagram", () => {
      for (const source of [
        "flowchart LR\n  A --> B",
        "sequenceDiagram\n  A->>B: hello",
        "stateDiagram-v2\n  [*] --> A\n  A --> B",
        "erDiagram\n  CUSTOMER ||--o{ ORDER : places",
        "classDiagram\n  A <|-- B",
      ]) {
        assert.deepEqual(problemsOf(runText(changeValid(VALID_DIAGRAM, diagram(source)))), [], source);
      }
    });

    test("reports a broken flowchart at the line of its fence, with the parser message", () => {
      const text = changeValid(VALID_DIAGRAM, diagram(BROKEN_FLOWCHART));
      const problems = problemsOf(runText(text));
      assert.equal(problems.length, 1);
      assert.equal(problems[0].check, "mermaid");
      assert.equal(problems[0].line, lineNumberOf(text, FENCE));
      assert.ok(problems[0].message.startsWith(`${PARSE_FAILURE}Parse error on line`), problems[0].message);
      assert.ok(problems[0].message.includes("Expecting"), problems[0].message);
    });

    test("reports a block of an unknown diagram type with the parser message", () => {
      const text = changeValid(VALID_DIAGRAM, diagram("not a diagram\n  A --> B"));
      const problems = problemsOf(runText(text));
      assert.deepEqual(
        problems.map(({ check, line }) => [check, line]),
        [["mermaid", lineNumberOf(text, FENCE)]],
      );
      assert.ok(problems[0].message.startsWith(PARSE_FAILURE));
      assert.ok(problems[0].message.includes("No diagram type detected"), problems[0].message);
    });

    test("reports an empty block", () => {
      const text = changeValid(VALID_DIAGRAM, `${FENCE}\n\`\`\``);
      assert.deepEqual(checksAndLines(runText(text)), [`mermaid:${lineNumberOf(text, FENCE)}`]);
    });

    test("reports each broken block at its own fence line and none of the valid ones", () => {
      const blocks = [VALID_DIAGRAM, diagram(BROKEN_FLOWCHART), VALID_DIAGRAM, diagram(BROKEN_FLOWCHART)];
      const text = changeValid(VALID_DIAGRAM, blocks.join("\n\n"));
      const fenceLines = lineNumbersOf(text, FENCE);
      assert.equal(fenceLines.length, 4);
      assert.deepEqual(checksAndLines(runText(text)), [
        `mermaid:${fenceLines[1]}`,
        `mermaid:${fenceLines[3]}`,
      ]);
    });

    test("checks a block that a tilde fence opens", () => {
      const text = changeValid(VALID_DIAGRAM, `~~~mermaid\n${BROKEN_FLOWCHART}\n~~~`);
      assert.deepEqual(checksAndLines(runText(text)), [`mermaid:${lineNumberOf(text, "~~~mermaid")}`]);
    });

    test("reports a broken block four spaces below a list item at the line of its fence", () => {
      const listed = `- The approval flow:\n\n    ${FENCE}\n    ${BROKEN_FLOWCHART.replaceAll("\n", "\n    ")}\n    \`\`\``;
      const text = changeValid(VALID_DIAGRAM, `${VALID_DIAGRAM}\n\n${listed}`);
      assert.deepEqual(checksAndLines(runText(text)), [`mermaid:${lineNumberOf(text, `    ${FENCE}`)}`]);
    });

    test("accepts a valid block four spaces below a list item", () => {
      const listed = `- The approval flow:\n\n    ${VALID_DIAGRAM.replaceAll("\n", "\n    ")}`;
      const text = changeValid(VALID_DIAGRAM, `${VALID_DIAGRAM}\n\n${listed}`);
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("reports a broken block inside a block quote at the line of its fence", () => {
      const quoted = `> ${diagram(BROKEN_FLOWCHART).replaceAll("\n", "\n> ")}`;
      const text = changeValid(VALID_DIAGRAM, `${VALID_DIAGRAM}\n\n${quoted}`);
      assert.deepEqual(checksAndLines(runText(text)), [`mermaid:${lineNumberOf(text, `> ${FENCE}`)}`]);
    });

    test("reports a broken block that opens on the line of its list marker", () => {
      const listed = `- ${diagram(BROKEN_FLOWCHART).replaceAll("\n", "\n  ")}`;
      const text = changeValid(VALID_DIAGRAM, `${VALID_DIAGRAM}\n\n${listed}`);
      assert.deepEqual(checksAndLines(runText(text)), [`mermaid:${lineNumberOf(text, `- ${FENCE}`)}`]);
    });

    test("takes a valid block inside a block quote as the diagram of a flow", () => {
      const text = changeValid(VALID_DIAGRAM, `> ${VALID_DIAGRAM.replaceAll("\n", "\n> ")}`);
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("does not parse a block with another info string", () => {
      const text = changeValid(VALID_DIAGRAM, `${VALID_DIAGRAM}\n\n\`\`\`text\n${BROKEN_FLOWCHART}\n\`\`\``);
      assert.deepEqual(problemsOf(runText(text)), []);
    });
  });

  describe("required diagrams", () => {
    test("reports a flow without a diagram at the line of its heading", () => {
      const text = changeValid(VALID_DIAGRAM, "");
      assert.deepEqual(problemsOf(runText(text)), [
        mermaidProblem(lineNumberOf(text, "### FLW-001: Approve an order"), noDiagram("FLW-001")),
      ]);
    });

    test("reports each flow without a diagram", () => {
      const text = changeValid(VALID_DIAGRAM, "").replace(
        "\n\n## Open conflicts",
        "\n\n### FLW-002: Cancel an order\n\nA clerk cancels ([notes][notes]).\n\n## Open conflicts",
      );
      assert.deepEqual(problemsOf(runText(text)), [
        mermaidProblem(lineNumberOf(text, "### FLW-001: Approve an order"), noDiagram("FLW-001")),
        mermaidProblem(lineNumberOf(text, "### FLW-002: Cancel an order"), noDiagram("FLW-002")),
      ]);
    });

    test("takes a diagram below a #### heading for the flow", () => {
      const text = changeValid(VALID_DIAGRAM, `#### Detail\n\n${VALID_DIAGRAM}`);
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("does not take a diagram below the next ### heading for the flow", () => {
      const text = changeValid(VALID_DIAGRAM, `### Detail\n\n${VALID_DIAGRAM}`);
      assert.deepEqual(problemsOf(runText(text)), [
        mermaidProblem(lineNumberOf(text, "### FLW-001: Approve an order"), noDiagram("FLW-001")),
      ]);
    });

    test("does not take a diagram below the next ## heading for the flow", () => {
      const text = changeValid(VALID_DIAGRAM, "").replace(
        "\n\n## Sources",
        `\n\n${VALID_DIAGRAM}\n\n## Sources`,
      );
      assert.deepEqual(problemsOf(runText(text)), [
        mermaidProblem(lineNumberOf(text, "### FLW-001: Approve an order"), noDiagram("FLW-001")),
      ]);
    });

    test("does not take a block with another info string for a diagram", () => {
      const text = changeValid(VALID_DIAGRAM, "```text\nflowchart LR\n```");
      assert.deepEqual(problemsOf(runText(text)), [
        mermaidProblem(lineNumberOf(text, "### FLW-001: Approve an order"), noDiagram("FLW-001")),
      ]);
    });

    test("asks no diagram of a ### item with a prefix that does not need one", () => {
      const row = "| ITM-001 | Order | [order notes][notes] |";
      const text = changeValid(row, `${row}\n\n### ITM-002: Customer\n\nCustomers pay ([customer notes][notes]).`);
      assert.deepEqual(problemsOf(runText(text)), []);
    });

    test("lists a broken diagram and a missing diagram in line order", () => {
      const text = changeValid(VALID_DIAGRAM, diagram(BROKEN_FLOWCHART)).replace(
        "\n\n## Open conflicts",
        "\n\n### FLW-002: Cancel an order\n\nA clerk cancels ([notes][notes]).\n\n## Open conflicts",
      );
      assert.deepEqual(checksAndLines(runText(text)), [
        `mermaid:${lineNumberOf(text, FENCE)}`,
        `mermaid:${lineNumberOf(text, "### FLW-002: Cancel an order")}`,
      ]);
    });
  });

  describe("loading the parser", () => {
    function scriptWithoutMermaid() {
      const root = mkdtempSync(join(workspace, "scripts-"));
      cpSync(scriptsDirectory, join(root, "scripts"), { recursive: true });
      mkdirSync(join(root, "node_modules"));
      symlinkSync(join(repositoryRoot, "node_modules/yaml"), join(root, "node_modules/yaml"));
      return join(root, "scripts/contract.mjs");
    }

    test("ends with a non-zero status and the error on stderr when the parser cannot load", () => {
      const result = run({}, scriptWithoutMermaid());
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /Cannot find module 'jsdom'/);
    });

    test("loads no parser for a document without a mermaid block", () => {
      const withoutFence = changeValid(VALID_DIAGRAM, "");
      const withTextFence = changeValid(VALID_DIAGRAM, `\`\`\`text\n${BROKEN_FLOWCHART}\n\`\`\``);
      for (const [name, text] of [["no-fence", withoutFence], ["text-fence", withTextFence]]) {
        writeFileIn(workspace, `out/${name}.md`, text);
        const result = run({ document: `out/${name}.md` }, scriptWithoutMermaid());
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(checksAndLines(result), [
          `mermaid:${lineNumberOf(text, "### FLW-001: Approve an order")}`,
        ]);
      }
    });
  });
});

describe("contract script problem order", () => {
  test("lists the problems in line order, not in the order the checks found them", () => {
    const body = changeValid(`${FLOWS}\n\n`, "").replace("The sample", "{{ The sample");
    const text = `---\n${body}\n## 4. Notes\n\nText.\n`;
    assert.deepEqual(checksAndLines(runText(text)), [
      "heading:0",
      "frontmatter:1",
      `placeholder:${SUMMARY_LINE + 1}`,
      `id:${lineNumberOf(text, "### FLW-001: Approve an order")}`,
      `heading:${lineNumberOf(text, "## 4. Notes")}`,
    ]);
  });

  test("keeps the order the checks found the problems in for problems of one line", () => {
    const text = changeValid(`${OPEN_CONFLICTS}\n`, `## 4. {{ Notes\n\n${OPEN_CONFLICTS}\n`);
    const line = lineNumberOf(text, "## 4. {{ Notes");
    assert.deepEqual(checksAndLines(runText(text)), [
      `heading:${line}`,
      `heading:${line}`,
      `placeholder:${line}`,
    ]);
  });
});

describe("contract script limits on document problems", () => {
  const PLACEHOLDER_LINES = 150;
  const EXTRA_HEADINGS = 120;
  const EXTRA_HEADING = `## ${"€".repeat(300)}`;

  test("lists the first 100 of 150 placeholder problems and counts the other 50", () => {
    const text = changeValid(`${SUMMARY}\n`, `${SUMMARY}\n${"{{\n".repeat(PLACEHOLDER_LINES)}`);
    const firstLine = lineNumberOf(text, SUMMARY) + 1;
    const result = runText(text);
    assert.equal(result.output.verdict, "blocked");
    assert.equal(problemsOf(result).length, 100);
    assert.equal(result.output.omitted, 50);
    assert.ok(problemsOf(result).every((problem) => problem.check === "placeholder"));
    assert.deepEqual(
      problemsOf(result).map((problem) => problem.line),
      Array.from({ length: 100 }, (_, index) => firstLine + index),
    );
    assert.ok(Buffer.byteLength(result.stdout) <= OUTPUT_LIMIT_BYTES);
  });

  test("drops heading problems from the end until stdout is at most 61,440 bytes", () => {
    const extraHeadings = `\n${EXTRA_HEADING}\n\nx\n`.repeat(EXTRA_HEADINGS);
    const text = `${validDocument}${extraHeadings}`;
    const headingLines = lineNumbersOf(text, EXTRA_HEADING);
    assert.equal(headingLines.length, EXTRA_HEADINGS);
    const result = runText(text);
    const listed = problemsOf(result);
    const bytes = Buffer.byteLength(result.stdout);
    const oneMoreProblem = Buffer.byteLength(JSON.stringify(listed.at(-1))) + 1;
    assert.ok(bytes <= OUTPUT_LIMIT_BYTES, `${bytes} bytes`);
    assert.ok(listed.length > 0 && listed.length < 100, `${listed.length} problems listed`);
    assert.ok(result.output.omitted > 0);
    assert.ok(listed.length + result.output.omitted >= EXTRA_HEADINGS);
    assert.ok(bytes + oneMoreProblem > OUTPUT_LIMIT_BYTES, `${bytes} bytes leaves room for one more`);
    assert.ok(listed.every((problem) => problem.check === "heading"));
    assert.deepEqual(
      listed.map((problem) => problem.line),
      headingLines.slice(0, listed.length),
    );
  });
});

describe("contract script promotion", () => {
  const CANONICAL = "reveng/analyses/domain.md";
  const ATTEMPT = "reveng/analyses/.attempts/domain.1.md";
  const PREVIOUS = "reveng/analyses/.attempts/domain.previous.md";
  const attemptText = validDocumentCiting("../../evidence/notes.md#L1-L3", "../../evidence/screen.png");
  const brokenText = withLine(SUMMARY_LINE, "{{", attemptText);

  function promotionWorkspace(files = {}) {
    return buildWorkspace({
      [NOTES_FILE]: undefined,
      [SCREEN_FILE]: "not really a picture",
      [ATTEMPT]: attemptText,
      ...files,
    });
  }

  function promoteIn(root, changes = {}, environment = {}) {
    const request = { workspace: root, document: ATTEMPT, promote: CANONICAL, package: repositoryRoot, ...changes };
    return run(request, contractScript, environment);
  }

  function textAt(root, path) {
    return readFileSync(join(root, path), "utf8");
  }

  describe("the previous document", () => {
    test("moves the canonical file to .attempts/<name>.previous.md when the check blocks", () => {
      const root = promotionWorkspace({ [CANONICAL]: "the old document\n", [ATTEMPT]: brokenText });
      const result = promoteIn(root);
      assert.equal(result.output.verdict, "blocked");
      assert.equal(existsSync(join(root, CANONICAL)), false);
      assert.equal(textAt(root, PREVIOUS), "the old document\n");
    });

    test("moves the canonical file when the check passes", () => {
      const root = promotionWorkspace({ [CANONICAL]: "the old document\n" });
      assert.equal(promoteIn(root).output.verdict, "ok");
      assert.equal(textAt(root, PREVIOUS), "the old document\n");
    });

    test("replaces an earlier previous document", () => {
      const root = promotionWorkspace({
        [CANONICAL]: "the old document\n",
        [PREVIOUS]: "an older document\n",
        [ATTEMPT]: brokenText,
      });
      promoteIn(root);
      assert.equal(textAt(root, PREVIOUS), "the old document\n");
    });

    test("creates .attempts when it is missing", () => {
      const root = promotionWorkspace({ [CANONICAL]: "the old document\n" });
      rmSync(join(root, dirname(ATTEMPT)), { recursive: true });
      writeFileIn(root, "reveng/analyses/other.md", attemptText);
      const result = promoteIn(root, { document: "reveng/analyses/other.md" });
      assert.equal(result.status, 0);
      assert.equal(textAt(root, PREVIOUS), "the old document\n");
    });

    test("keeps an earlier previous document when no canonical file exists", () => {
      const root = promotionWorkspace({ [PREVIOUS]: "an older document\n", [ATTEMPT]: brokenText });
      promoteIn(root);
      assert.equal(textAt(root, PREVIOUS), "an older document\n");
    });

    test("moves the canonical file when the document does not exist", () => {
      const root = promotionWorkspace({ [CANONICAL]: "the old document\n" });
      const result = promoteIn(root, { document: "reveng/analyses/.attempts/missing.md" });
      assert.equal(result.output.problems[0].check, "request");
      assert.equal(textAt(root, PREVIOUS), "the old document\n");
    });

    test("moves the canonical file when the request has a problem in another field", () => {
      const root = promotionWorkspace({ [CANONICAL]: "the old document\n" });
      const result = promoteIn(root, { cite: {} });
      assertOnlyRequestProblems(result, ["cite: must be an object with only kinds or only files"]);
      assert.equal(textAt(root, PREVIOUS), "the old document\n");
    });

    test("moves the canonical file when package is missing", () => {
      const root = promotionWorkspace({ [CANONICAL]: "the old document\n" });
      const result = promoteIn(root, { package: undefined });
      assertOnlyRequestProblems(result, ["package: required when promote is present"]);
      assert.equal(textAt(root, PREVIOUS), "the old document\n");
    });

    test("names the previous document after a canonical file that does not end in .md", () => {
      const root = promotionWorkspace({ "reveng/notes.txt": "the old text\n", [ATTEMPT]: brokenText });
      promoteIn(root, { promote: "reveng/notes.txt" });
      assert.equal(textAt(root, "reveng/.attempts/notes.txt.previous.md"), "the old text\n");
    });

    test("moves nothing without promote", () => {
      const root = promotionWorkspace({ [CANONICAL]: "the old document\n" });
      const result = promoteIn(root, { promote: undefined, package: undefined });
      assert.equal(result.status, 0);
      assert.equal(textAt(root, CANONICAL), "the old document\n");
      assert.equal(existsSync(join(root, PREVIOUS)), false);
    });

    test("moves nothing when the canonical path is a directory", () => {
      const root = promotionWorkspace({ "reveng/dir/inside.md": "inside\n", [ATTEMPT]: brokenText });
      promoteIn(root, { promote: "reveng/dir" });
      assert.equal(textAt(root, "reveng/dir/inside.md"), "inside\n");
      assert.equal(existsSync(join(root, "reveng/.attempts")), false);
    });

    test("blocks without a crash when promote has no workspace to resolve against", () => {
      const result = promoteIn(workspace, { workspace: undefined });
      assert.equal(result.status, 0);
      assert.deepEqual(requestMessages(result), ["workspace: missing"]);
    });

    test("blocks without a crash when the request has no document to put the problems beside", () => {
      const root = promotionWorkspace({ [CANONICAL]: "the old document\n" });
      const result = promoteIn(root, { document: undefined });
      assert.equal(result.status, 0);
      assert.deepEqual(requestMessages(result), ["document: missing"]);
      assert.equal(textAt(root, PREVIOUS), "the old document\n");
    });

    describe("a move that would change the document", () => {
      const MOVE_MESSAGE = "promote: the move would change the document";

      test("blocks and keeps the document when it is the promote path", () => {
        const root = promotionWorkspace();
        const result = promoteIn(root, { promote: ATTEMPT });
        assertOnlyRequestProblems(result, [MOVE_MESSAGE]);
        assert.equal(result.output.promoted, null);
        assert.equal(textAt(root, ATTEMPT), attemptText);
        assert.equal(existsSync(join(root, "reveng/analyses/.attempts/.attempts")), false);
      });

      test("blocks and keeps the canonical file when the document is the previous path", () => {
        const root = promotionWorkspace({ [CANONICAL]: "the old document\n", [PREVIOUS]: attemptText });
        const result = promoteIn(root, { document: PREVIOUS });
        assertOnlyRequestProblems(result, [MOVE_MESSAGE]);
        assert.equal(textAt(root, CANONICAL), "the old document\n");
        assert.equal(textAt(root, PREVIOUS), attemptText);
      });

      test("blocks when the promote path leads to the document through a symlinked directory", () => {
        const root = promotionWorkspace();
        symlinkSync("analyses", join(root, "reveng/alias"));
        const result = promoteIn(root, { promote: "reveng/alias/.attempts/domain.1.md" });
        assertOnlyRequestProblems(result, [MOVE_MESSAGE]);
        assert.equal(textAt(root, ATTEMPT), attemptText);
      });

      test("blocks when the document is a symlink to the canonical file", () => {
        const root = promotionWorkspace({ [CANONICAL]: attemptText });
        symlinkSync("../domain.md", join(root, "reveng/analyses/.attempts/link.md"));
        const result = promoteIn(root, { document: "reveng/analyses/.attempts/link.md" });
        assertOnlyRequestProblems(result, [MOVE_MESSAGE]);
        assert.equal(textAt(root, CANONICAL), attemptText);
        assert.equal(existsSync(join(root, PREVIOUS)), false);
      });

      test("promotes when the canonical file is a symlink to the document", () => {
        const root = promotionWorkspace();
        symlinkSync(".attempts/domain.1.md", join(root, CANONICAL));
        const result = promoteIn(root);
        assert.equal(result.output.verdict, "ok");
        assert.equal(textAt(root, ATTEMPT), attemptText);
        assert.ok(textAt(root, CANONICAL).endsWith(attemptText));
      });
    });
  });

  describe("the problems file", () => {
    const PROBLEMS = `${ATTEMPT}.problems.json`;

    function problemsFileOf(root) {
      return JSON.parse(textAt(root, PROBLEMS));
    }

    test("writes every problem next to the document when the check blocks", () => {
      const root = promotionWorkspace({ [ATTEMPT]: brokenText });
      const result = promoteIn(root);
      assert.equal(result.output.verdict, "blocked");
      assert.deepEqual(problemsFileOf(root), problemsOf(result));
      assert.equal(problemsFileOf(root).length, 1);
    });

    test("writes an empty array when the check passes", () => {
      const root = promotionWorkspace();
      assert.equal(promoteIn(root).output.verdict, "ok");
      assert.deepEqual(problemsFileOf(root), []);
    });

    test("replaces the problems of an earlier check", () => {
      const root = promotionWorkspace({ [ATTEMPT]: brokenText });
      promoteIn(root);
      assert.equal(problemsFileOf(root).length, 1);
      writeFileIn(root, ATTEMPT, attemptText);
      promoteIn(root);
      assert.deepEqual(problemsFileOf(root), []);
    });

    test("holds the problems in line order, as the output lists them", () => {
      const body = changeValid(`${FLOWS}\n\n`, "").replace("The sample", "{{ The sample");
      const text = `---\n${body}\n## 4. Notes\n\nText.\n`.replaceAll("../evidence/", "../../evidence/");
      const root = promotionWorkspace({ [ATTEMPT]: text });
      const result = promoteIn(root);
      assert.ok(problemsOf(result).length >= 5);
      assert.deepEqual(problemsFileOf(root), problemsOf(result));
    });

    test("holds every problem when the output lists 100 and omits the rest", () => {
      const text = changeValid(`${SUMMARY}\n`, `${SUMMARY}\n${"{{\n".repeat(150)}`).replaceAll(
        "../evidence/",
        "../../evidence/",
      );
      const root = promotionWorkspace({ [ATTEMPT]: text });
      const result = promoteIn(root);
      assert.equal(problemsOf(result).length, 100);
      assert.equal(result.output.omitted, 50);
      const written = problemsFileOf(root);
      assert.equal(written.length, 150);
      assert.deepEqual(written.slice(0, 100), problemsOf(result));
      assert.ok(written.every((problem) => problem.check === "placeholder"));
    });

    test("holds every problem when the byte limit drops some from the output", () => {
      const extraHeadings = `\n## ${"€".repeat(300)}\n\nx\n`.repeat(120);
      const root = promotionWorkspace({ [ATTEMPT]: `${attemptText}${extraHeadings}` });
      const result = promoteIn(root);
      assert.ok(result.output.omitted > 0);
      assert.equal(problemsFileOf(root).length, problemsOf(result).length + result.output.omitted);
    });

    test("cuts each message to 300 characters", () => {
      const longHeading = `## ${"x".repeat(400)}`;
      const root = promotionWorkspace({ [ATTEMPT]: `${attemptText}\n${longHeading}\n\nx\n` });
      promoteIn(root);
      const [problem] = problemsFileOf(root);
      assert.equal(Array.from(problem.message).length, 300);
      assert.ok(problem.message.startsWith(`extra heading "## ${"x".repeat(50)}`));
    });

    test("holds a request problem at line 0", () => {
      const root = promotionWorkspace();
      promoteIn(root, { cite: {} });
      assert.deepEqual(problemsFileOf(root), [
        { line: 0, check: "request", message: "cite: must be an object with only kinds or only files" },
      ]);
    });

    test("is written when package is missing", () => {
      const root = promotionWorkspace();
      promoteIn(root, { package: undefined });
      assert.deepEqual(problemsFileOf(root).map((problem) => problem.message), [
        "package: required when promote is present",
      ]);
    });

    test("is not written without promote", () => {
      const root = promotionWorkspace({ [ATTEMPT]: brokenText });
      assert.equal(promoteIn(root, { promote: undefined, package: undefined }).output.verdict, "blocked");
      assert.equal(existsSync(join(root, PROBLEMS)), false);
    });

    test("is not written when the directory of the document does not exist", () => {
      const root = promotionWorkspace();
      const result = promoteIn(root, { document: "no/such/directory/attempt.md" });
      assert.equal(result.status, 0);
      assert.equal(result.output.problems[0].check, "request");
      assert.equal(existsSync(join(root, "no")), false);
    });
  });

  const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;

  function promotedIn(root, path = CANONICAL) {
    const text = textAt(root, path);
    const match = FRONTMATTER.exec(text);
    assert.notEqual(match, null, "the promoted file starts with frontmatter");
    return { block: match[0], provenance: parseYaml(match[1]).reveng, body: text.slice(match[0].length) };
  }

  describe("the promoted document", () => {
    const GENERATED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
    const NOTHING_CITED = [
      "# Sample analysis",
      "",
      "## 1. Summary",
      "",
      "Nothing is established.",
      "",
      "## 2. Items",
      "",
      "| ID | Item | Evidence |",
      "|----|------|----------|",
      "| ITM-001 | Order | Not established |",
      "",
      "## 3. Flows",
      "",
      "### FLW-001: Approve an order",
      "",
      "Not established",
      "",
      DIAGRAM,
      "",
      "## Open conflicts",
      "",
      "None found.",
      "",
      "## Sources",
      "",
      "None found.",
      "",
    ].join("\n");

    function packageRootWith(content) {
      const root = mkdtempSync(join(workspace, "package-"));
      writeFileSync(join(root, "package.json"), typeof content === "string" ? content : JSON.stringify(content));
      return root;
    }

    function kindsPromotion(manifest, cite, notes, screen) {
      const root = promotionWorkspace({
        ...KINDS_FILES,
        "reveng.yaml": stringify(manifest),
        [ATTEMPT]: validDocumentCiting(notes, screen),
      });
      return { root, result: promoteIn(root, { cite }) };
    }

    test("writes the provenance block above the attempt, unchanged", () => {
      const root = promotionWorkspace();
      const result = promoteIn(root);
      assert.deepEqual(result.output, { verdict: "ok", problems: [], omitted: 0, promoted: CANONICAL });
      const { block, body, provenance } = promotedIn(root);
      assert.equal(body, attemptText);
      assert.ok(block.startsWith("---\nreveng:\n"));
      assert.deepEqual(Object.keys(provenance), [
        "document",
        "version",
        "revision",
        "dirty",
        "generated",
        "inputs",
      ]);
    });

    test("names the document of the template", () => {
      const root = promotionWorkspace();
      promoteIn(root);
      assert.equal(promotedIn(root).provenance.document, "sample-analysis");
    });

    test("gives revision none and dirty false outside Git", () => {
      const root = promotionWorkspace();
      promoteIn(root);
      const { provenance } = promotedIn(root);
      assert.equal(provenance.revision, "none");
      assert.strictEqual(provenance.dirty, false);
    });

    test("takes the version from the package.json of the package root", () => {
      const root = promotionWorkspace();
      promoteIn(root);
      const { version } = JSON.parse(readFileSync(join(repositoryRoot, "package.json"), "utf8"));
      assert.equal(promotedIn(root).provenance.version, version);
      for (const odd of ["9.8.7", "1.0", "10", "0.3.0-beta.1"]) {
        writeFileIn(root, ATTEMPT, attemptText);
        promoteIn(root, { package: packageRootWith({ name: "odd", version: odd }) });
        assert.strictEqual(promotedIn(root).provenance.version, odd);
      }
    });

    test("gives the time of promotion in UTC to the second", () => {
      const root = promotionWorkspace();
      const before = Math.floor(Date.now() / 1000) * 1000;
      promoteIn(root);
      const after = Date.now();
      const { generated } = promotedIn(root).provenance;
      assert.match(generated, GENERATED);
      assert.ok(Date.parse(generated) >= before && Date.parse(generated) <= after, generated);
    });

    test("writes each kind of inputs and the list of cite files on one line", () => {
      const LONG_FILE = "evidence/interviews/interview-with-the-order-clerk.txt";
      const LONG_LINE = 80;
      const lineMatching = (block, pattern) => {
        const line = block.split("\n").find((candidate) => pattern.test(candidate));
        assert.notEqual(line, undefined, `a line of the block matches ${pattern}`);
        assert.ok(line.length > LONG_LINE, `${JSON.stringify(line)} exceeds ${LONG_LINE} characters`);
      };
      const filesRoot = promotionWorkspace({
        [LONG_FILE]: numberedLines(5),
        [ATTEMPT]: validDocumentCiting(`../../${LONG_FILE}#L1`, "../../evidence/screen.png"),
      });
      promoteIn(filesRoot, { cite: { files: [LONG_FILE, SCREEN_FILE] } });
      lineMatching(promotedIn(filesRoot).block, /^ {2}inputs: \{ files: \[.*\] \}$/);
      const transcripts = { paths: [LONG_FILE] };
      const manifest = { ...KINDS_MANIFEST, evidence: { ...KINDS_MANIFEST.evidence, transcripts } };
      const root = promotionWorkspace({
        ...KINDS_FILES,
        [LONG_FILE]: numberedLines(5),
        "reveng.yaml": stringify(manifest),
        [ATTEMPT]: validDocumentCiting("../../evidence/prepared/home.md#L1", `../../${LONG_FILE}#L1`),
      });
      promoteIn(root, { cite: { kinds: ["transcripts", "screenshots"] } });
      const { block } = promotedIn(root);
      lineMatching(block, /^ {4}transcripts: \{ .*files: 1 \}$/);
      assert.match(block, /^ {4}screenshots: \{ .*files: 1 \}$/m);
    });

    test("lists each path of cite files as the request gives it", () => {
      const root = promotionWorkspace();
      promoteIn(root, { cite: { files: ["./evidence/notes.md", SCREEN_FILE] } });
      assert.deepEqual(promotedIn(root).provenance.inputs, { files: ["./evidence/notes.md", SCREEN_FILE] });
    });

    test("lists the entries and the file count of each cite kind, in the order of the request", () => {
      const { root, result } = kindsPromotion(
        KINDS_MANIFEST,
        { kinds: ["transcripts", "screenshots"] },
        "../../evidence/prepared/home.md#L1",
        "../../evidence/interviews/one.txt#L1",
      );
      assert.deepEqual(problemsOf(result), []);
      const { inputs } = promotedIn(root).provenance;
      assert.deepEqual(Object.keys(inputs), ["transcripts", "screenshots"]);
      assert.deepEqual(inputs, {
        transcripts: { entries: ["evidence/interviews/"], files: 1 },
        screenshots: { entries: ["evidence/prepared/"], files: 1 },
      });
    });

    test("counts each file of a kind once, whichever entries select it", () => {
      const documentation = { paths: ["docs/", "*/guide.md"] };
      const manifest = { ...KINDS_MANIFEST, evidence: { ...KINDS_MANIFEST.evidence, documentation } };
      const { root, result } = kindsPromotion(
        manifest,
        { kinds: ["documentation"] },
        "../../docs/guide.md#L1",
        "../../docs/guide.md#L2",
      );
      assert.deepEqual(problemsOf(result), []);
      assert.deepEqual(promotedIn(root).provenance.inputs, {
        documentation: { entries: ["docs/", "*/guide.md"], files: 1 },
      });
    });

    test("lists no input for a document that cites nothing and names no kind", () => {
      const root = promotionWorkspace({ ...KINDS_FILES, [ATTEMPT]: NOTHING_CITED });
      const result = promoteIn(root, { cite: { kinds: [] } });
      assert.deepEqual(requestMessages(result), []);
      assert.deepEqual(promotedIn(root).provenance.inputs, {});
    });

    test("leaves the document it checked as it was", () => {
      const root = promotionWorkspace();
      promoteIn(root);
      assert.equal(textAt(root, ATTEMPT), attemptText);
    });

    test("keeps the line endings and the missing final newline of the attempt", () => {
      for (const text of [attemptText.replaceAll("\n", "\r\n"), attemptText.trimEnd()]) {
        const root = promotionWorkspace({ [ATTEMPT]: text });
        assert.deepEqual(problemsOf(promoteIn(root)), []);
        assert.equal(promotedIn(root).body, text);
      }
    });

    test("creates the directories of the canonical path and reports the path as given", () => {
      const root = promotionWorkspace();
      const result = promoteIn(root, { promote: "./new/dir/final.md", document: ATTEMPT });
      assert.equal(result.output.promoted, "./new/dir/final.md");
      assert.equal(promotedIn(root, "new/dir/final.md").body, attemptText);
    });

    test("writes no file other than the canonical file, the problems file and the move", () => {
      const root = promotionWorkspace({ [CANONICAL]: "the old document\n" });
      promoteIn(root);
      assert.deepEqual(readdirSync(join(root, "reveng/analyses")).sort(), [".attempts", "domain.md"]);
      assert.deepEqual(readdirSync(join(root, "reveng/analyses/.attempts")).sort(), [
        "domain.1.md",
        "domain.1.md.problems.json",
        "domain.previous.md",
      ]);
    });

    test("leaves no canonical file and no promoted path when a problem blocks the check", () => {
      const root = promotionWorkspace({ [ATTEMPT]: brokenText });
      const result = promoteIn(root);
      assert.equal(result.output.verdict, "blocked");
      assert.equal(result.output.promoted, null);
      assert.equal(existsSync(join(root, CANONICAL)), false);
    });

    for (const [name, content, message] of [
      ["is missing", undefined, (path) => `package: cannot read ${path} (ENOENT)`],
      ["has no version", { name: "x" }, (path) => `package: ${path} has no version`],
      ["has a version that is no string", { version: 5 }, (path) => `package: ${path} has no version`],
      ["has an empty version", { version: "" }, (path) => `package: ${path} has no version`],
      ["is null", "null", (path) => `package: ${path} has no version`],
      ["is a list", "[]", (path) => `package: ${path} has no version`],
    ]) {
      test(`blocks a promotion when package.json ${name}`, () => {
        const root = promotionWorkspace({ [CANONICAL]: "the old document\n" });
        const packageRoot = content === undefined ? mkdtempSync(join(workspace, "package-")) : packageRootWith(content);
        const result = promoteIn(root, { package: packageRoot });
        assertOnlyRequestProblems(result, [message(join(packageRoot, "package.json"))]);
        assert.equal(result.output.promoted, null);
        assert.equal(existsSync(join(root, CANONICAL)), false);
        assert.equal(textAt(root, PREVIOUS), "the old document\n");
      });
    }

    test("blocks a promotion when package.json is not valid JSON", () => {
      const packageRoot = packageRootWith("{ not json");
      const result = promoteIn(promotionWorkspace(), { package: packageRoot });
      const path = join(packageRoot, "package.json");
      assert.equal(requestMessages(result).length, 1);
      assert.ok(requestMessages(result)[0].startsWith(`package: ${path} is not valid JSON: `));
      assert.equal(result.output.problems[0].check, "request");
    });

    test("does not read package.json without promote", () => {
      const root = promotionWorkspace();
      const bare = mkdtempSync(join(workspace, "package-"));
      const result = promoteIn(root, { promote: undefined, package: bare, document: ATTEMPT });
      assert.equal(requestMessages(result).some((message) => message.startsWith("package:")), false);
    });
  });

  describe("the Git revision and the dirty state", () => {
    const IDENTITY = ["-c", "user.name=reveng", "-c", "user.email=reveng@example.invalid"];
    const EXTRA_FILE = "evidence/extra.md";
    const IGNORED_DIRECTORY_FILE = "evidence/raw/home.html";
    const COMMIT_ID = /^[0-9a-f]{40}$/;
    const OTHER_OWNER = { GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" };
    const GERMAN_LOCALE = { LC_ALL: "de_DE.UTF-8", LANGUAGE: "de" };

    function gitSpeaksGerman() {
      const result = spawnSync("git", ["-C", join(workspace, "no-such-place"), "status"], {
        encoding: "utf8",
        env: { ...process.env, ...GERMAN_LOCALE },
      });
      return /^Schwerwiegend:/.test(result.stderr ?? "");
    }

    function git(root, ...args) {
      const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    }

    function commit(root, ...paths) {
      git(root, "init", "-q");
      git(root, "add", "--", ...paths);
      git(root, ...IDENTITY, "commit", "-q", "-m", "workspace");
    }

    function committedWorkspace(files = {}) {
      const root = promotionWorkspace(files);
      commit(root, ".");
      return root;
    }

    function provenanceAfter(root, changes, environment) {
      const result = promoteIn(root, changes, environment);
      assert.deepEqual(problemsOf(result), []);
      return promotedIn(root).provenance;
    }

    test("gives the full commit of HEAD as the revision and dirty false when every allowed file is committed", () => {
      const root = committedWorkspace();
      const provenance = provenanceAfter(root);
      assert.match(provenance.revision, COMMIT_ID);
      assert.equal(provenance.revision, git(root, "rev-parse", "HEAD"));
      assert.strictEqual(provenance.dirty, false);
    });

    test("gives the commit of HEAD after a second commit", () => {
      const root = committedWorkspace();
      writeFileIn(root, "later.txt", "later\n");
      git(root, "add", "later.txt");
      git(root, ...IDENTITY, "commit", "-q", "-m", "later");
      const provenance = provenanceAfter(root);
      assert.equal(provenance.revision, git(root, "rev-parse", "HEAD"));
      assert.strictEqual(provenance.dirty, false);
    });

    test("gives dirty true for an allowed file that is modified and not committed", () => {
      const root = committedWorkspace();
      writeFileIn(root, NOTES_FILE, numberedLines(EVIDENCE_LINES + 1));
      assert.strictEqual(provenanceAfter(root).dirty, true);
    });

    test("gives dirty true for an allowed file that is staged", () => {
      const root = committedWorkspace();
      writeFileIn(root, NOTES_FILE, numberedLines(EVIDENCE_LINES + 1));
      git(root, "add", NOTES_FILE);
      assert.equal(git(root, "status", "--porcelain=v1", "--", NOTES_FILE), `M  ${NOTES_FILE}`);
      assert.strictEqual(provenanceAfter(root).dirty, true);
    });

    test("gives dirty true for an allowed file that is untracked", () => {
      const root = promotionWorkspace();
      commit(root, NOTES_FILE, ATTEMPT);
      assert.strictEqual(provenanceAfter(root).dirty, true);
    });

    test("gives dirty true for an allowed file that Git ignores", () => {
      const root = promotionWorkspace({ ".gitignore": `${SCREEN_FILE}\n` });
      commit(root, ".");
      assert.equal(git(root, "status", "--porcelain=v1", "--ignored"), `!! ${SCREEN_FILE}`);
      assert.strictEqual(provenanceAfter(root).dirty, true);
    });

    test("gives dirty true for an allowed file below an ignored directory", () => {
      const files = { [IGNORED_DIRECTORY_FILE]: numberedLines(5) };
      const cite = { files: [...VALID_DOCUMENT_FILES, IGNORED_DIRECTORY_FILE] };
      assert.strictEqual(provenanceAfter(committedWorkspace(files), { cite }).dirty, false);
      const ignored = committedWorkspace({ ...files, ".gitignore": "evidence/raw/\n" });
      assert.strictEqual(provenanceAfter(ignored, { cite }).dirty, true);
    });

    test("gives dirty true for an allowed file that was committed and is now deleted", () => {
      const cite = { files: [...VALID_DOCUMENT_FILES, EXTRA_FILE] };
      const root = committedWorkspace({ [EXTRA_FILE]: numberedLines(5) });
      assert.strictEqual(provenanceAfter(root, { cite }).dirty, false);
      rmSync(join(root, EXTRA_FILE));
      assert.strictEqual(provenanceAfter(root, { cite }).dirty, true);
    });

    test("gives dirty true for an allowed file that Git reports as renamed", () => {
      const cite = { files: [...VALID_DOCUMENT_FILES, EXTRA_FILE] };
      const root = committedWorkspace({ [EXTRA_FILE]: numberedLines(5) });
      git(root, "mv", EXTRA_FILE, "evidence/renamed.md");
      assert.match(git(root, "status", "--porcelain=v1"), /^R {2}/m);
      assert.strictEqual(provenanceAfter(root, { cite }).dirty, true);
    });

    test("gives dirty true and revision none in a repository with no commit", () => {
      const root = promotionWorkspace();
      git(root, "init", "-q");
      const provenance = provenanceAfter(root);
      assert.equal(provenance.revision, "none");
      assert.strictEqual(provenance.dirty, true);
    });

    test("gives dirty true and revision none when Git refuses a repository of another owner", () => {
      const root = committedWorkspace();
      const provenance = provenanceAfter(root, {}, OTHER_OWNER);
      assert.equal(provenance.revision, "none");
      assert.strictEqual(provenance.dirty, true);
    });

    test(
      "gives dirty true when Git refuses a repository of another owner in a translated locale",
      { skip: gitSpeaksGerman() ? false : "Git has no German messages here" },
      () => {
        const root = committedWorkspace();
        const provenance = provenanceAfter(root, {}, { ...OTHER_OWNER, ...GERMAN_LOCALE });
        assert.strictEqual(provenance.dirty, true);
      },
    );

    test("ignores a change to a file that is not allowed", () => {
      const root = committedWorkspace({ "standards/rules.md": "one\n" });
      writeFileIn(root, "standards/rules.md", "two\n");
      writeFileIn(root, "scratch.txt", "scratch\n");
      assert.notEqual(git(root, "status", "--porcelain=v1"), "");
      assert.strictEqual(provenanceAfter(root).dirty, false);
    });

    test("judges a workspace whose status listing is larger than one mebibyte", () => {
      const root = committedWorkspace();
      mkdirSync(join(root, "bulk"));
      for (let index = 0; index < 20_000; index += 1) {
        writeFileSync(join(root, "bulk", `${String(index).padStart(6, "0")}-${"padding-".repeat(6)}.txt`), "");
      }
      const listing = git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all");
      assert.ok(listing.length > 1024 * 1024, `the listing holds ${listing.length} characters`);
      assert.strictEqual(provenanceAfter(root).dirty, false);
    });

    test("does not count the problems file and the files it writes itself", () => {
      const root = committedWorkspace({ [CANONICAL]: "the old document\n" });
      const provenance = provenanceAfter(root);
      assert.strictEqual(provenance.dirty, false);
      assert.ok(existsSync(join(root, `${ATTEMPT}.problems.json`)));
    });

    test("finds the repository above a workspace that lies in a subdirectory", () => {
      const repository = buildWorkspace({
        [`project/${NOTES_FILE}`]: undefined,
        [`project/${SCREEN_FILE}`]: "not really a picture",
        [`project/${ATTEMPT}`]: attemptText,
      });
      commit(repository, ".");
      const project = join(repository, "project");
      const clean = provenanceAfter(project);
      assert.equal(clean.revision, git(repository, "rev-parse", "HEAD"));
      assert.strictEqual(clean.dirty, false);
      writeFileIn(project, NOTES_FILE, numberedLines(EVIDENCE_LINES + 1));
      assert.strictEqual(provenanceAfter(project).dirty, true);
    });

    test("judges a workspace that is reached through a symbolic link", () => {
      const root = committedWorkspace();
      const link = join(workspace, `link-${basename(root)}`);
      symlinkSync(root, link);
      assert.strictEqual(provenanceAfter(link).dirty, false);
      writeFileIn(root, NOTES_FILE, numberedLines(EVIDENCE_LINES + 1));
      assert.strictEqual(provenanceAfter(link).dirty, true);
    });

    test("gives dirty true for a change to an allowed file behind a committed symbolic link", () => {
      const root = buildWorkspace({
        "real/notes.md": undefined,
        "real/screen.png": "not really a picture",
        [ATTEMPT]: attemptText,
      });
      symlinkSync("real", join(root, "evidence"));
      commit(root, ".");
      assert.equal(git(root, "ls-files", "-s", "evidence").split(" ")[0], "120000");
      assert.strictEqual(provenanceAfter(root).dirty, false);
      writeFileIn(root, "real/notes.md", numberedLines(EVIDENCE_LINES + 1));
      assert.equal(git(root, "status", "--porcelain=v1", "--", "real", "evidence"), "M real/notes.md");
      assert.strictEqual(provenanceAfter(root).dirty, true);
    });

    test("judges the files that a cite kind selects, the prepared entries before the paths", () => {
      const manifestFiles = { ...KINDS_FILES, "reveng.yaml": stringify(KINDS_MANIFEST) };
      const attempt = validDocumentCiting(
        "../../evidence/prepared/home.md#L1",
        "../../evidence/interviews/one.txt#L1",
      );
      const root = committedWorkspace({ ...manifestFiles, [ATTEMPT]: attempt });
      const cite = { kinds: ["screenshots", "transcripts"] };
      writeFileIn(root, "evidence/raw/home.html", "changed\n");
      assert.strictEqual(provenanceAfter(root, { cite }).dirty, false);
      writeFileIn(root, "evidence/prepared/new.md", "new\n");
      assert.strictEqual(provenanceAfter(root, { cite }).dirty, true);
    });

    test("gives dirty true when Git cannot list the status", () => {
      const root = committedWorkspace();
      writeFileSync(join(root, ".git/index"), "not an index");
      const provenance = provenanceAfter(root);
      assert.equal(provenance.revision, git(root, "rev-parse", "HEAD"));
      assert.strictEqual(provenance.dirty, true);
    });

    test("gives revision none and dirty false when Git is not installed", () => {
      const root = committedWorkspace();
      const provenance = provenanceAfter(root, {}, { PATH: join(workspace, "no-such-bin") });
      assert.equal(provenance.revision, "none");
      assert.strictEqual(provenance.dirty, false);
    });

    test("leaves the Git index of the workspace as it was", () => {
      const root = committedWorkspace();
      const later = new Date(Date.now() + 60_000);
      utimesSync(join(root, NOTES_FILE), later, later);
      const before = readFileSync(join(root, ".git/index"));
      provenanceAfter(root);
      assert.deepEqual(readFileSync(join(root, ".git/index")), before);
    });

    for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"]) {
      test(`reads the workspace repository whatever ${name} says`, () => {
        const root = committedWorkspace();
        const provenance = provenanceAfter(root, {}, { [name]: join(workspace, "no-such-place") });
        assert.equal(provenance.revision, git(root, "rev-parse", "HEAD"));
        assert.strictEqual(provenance.dirty, false);
      });
    }
  });
});
