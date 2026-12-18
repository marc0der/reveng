import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseTemplate } from "../scripts/lib/template.mjs";

const SAMPLE_FILE = "sample-analysis.md";
const sample = readFileSync(
  fileURLToPath(new URL(`contract/${SAMPLE_FILE}`, import.meta.url)),
  "utf8",
);

function changeSample(from, to) {
  assert.ok(sample.includes(from), `the sample holds ${from}`);
  return sample.replace(from, to);
}

function onlyProblem(text, fileName = SAMPLE_FILE) {
  const { problems } = parseTemplate(text, fileName);
  assert.equal(problems.length, 1, problems.join("\n"));
  return problems[0];
}

describe("parseTemplate of a valid template", () => {
  test("reports no problem for the sample", () => {
    assert.deepEqual(parseTemplate(sample, SAMPLE_FILE).problems, []);
  });

  test("gives the document, the ids with their defaults, and the conflict prefix", () => {
    const { template } = parseTemplate(sample, SAMPLE_FILE);
    assert.equal(template.document, "sample-analysis");
    assert.equal(template.conflictPrefix, "SCN");
    assert.deepEqual(template.ids, {
      ITM: { section: "## 2. Items", diagram: false, conflicts: false },
      FLW: { section: "## 3. Flows", diagram: true, conflicts: false },
      SCN: { section: "## Open conflicts", diagram: false, conflicts: true },
    });
  });

  test("lists the ## headings of the body in order and no deeper heading", () => {
    assert.deepEqual(parseTemplate(sample, SAMPLE_FILE).template.headings, [
      "## 1. Summary",
      "## 2. Items",
      "## 3. Flows",
      "## Open conflicts",
      "## Sources",
    ]);
  });

  test("parses CRLF line ends like LF line ends", () => {
    const crlf = parseTemplate(sample.replace(/\n/g, "\r\n"), SAMPLE_FILE);
    assert.deepEqual(crlf, parseTemplate(sample, SAMPLE_FILE));
  });

  test("accepts a conflicts-only ids mapping", () => {
    const text = changeSample(
      '  ITM: { section: "## 2. Items" }\n  FLW: { section: "## 3. Flows", diagram: true }\n',
      "",
    );
    assert.deepEqual(parseTemplate(text, SAMPLE_FILE).problems, []);
  });
});

describe("parseTemplate headings", () => {
  test("skips a ## line inside a backtick fence", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n```\n## Appendix\n```\n");
    const { template, problems } = parseTemplate(text, SAMPLE_FILE);
    assert.deepEqual(problems, []);
    assert.equal(template.headings.at(-1), "## Sources");
  });

  test("skips a ## line inside a tilde fence", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n~~~\n## Appendix\n~~~\n");
    assert.deepEqual(parseTemplate(text, SAMPLE_FILE).problems, []);
  });

  test("keeps a fence open until a fence at least as long closes it", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n````\n```\n## Appendix\n```\n````\n");
    assert.deepEqual(parseTemplate(text, SAMPLE_FILE).problems, []);
  });

  test("keeps a backtick fence open past a tilde fence line", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n```\n~~~\n## Appendix\n~~~\n```\n");
    assert.deepEqual(parseTemplate(text, SAMPLE_FILE).problems, []);
  });

  test("keeps a fence open past a line that carries an info string", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n```\n```js\n## Appendix\n```\n");
    assert.deepEqual(parseTemplate(text, SAMPLE_FILE).problems, []);
  });

  test("opens a fence indented by up to three spaces", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n   ```\n## Appendix\n   ```\n");
    assert.deepEqual(parseTemplate(text, SAMPLE_FILE).problems, []);
  });

  test("does not open a fence indented by four spaces", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n    ```\n## Appendix\n");
    assert.match(onlyProblem(text), /the last two ## headings/);
  });

  test("does not open a backtick fence on a line with a closing backtick run", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n```code```\n## Appendix\n");
    assert.match(onlyProblem(text), /the last two ## headings/);
  });

  test("ignores trailing spaces on a heading", () => {
    const text = changeSample("## Sources\n", "## Sources  \n");
    const { template, problems } = parseTemplate(text, SAMPLE_FILE);
    assert.deepEqual(problems, []);
    assert.equal(template.headings.at(-1), "## Sources");
  });

  test("counts a ## line after the fence closes", () => {
    const text = `${sample}\n\`\`\`\ncode\n\`\`\`\n\n## Appendix\n`;
    assert.match(onlyProblem(text), /the last two ## headings/);
  });

  test("does not read ### or #-prefixed text as a ## heading", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n### Detail\n\n##hashtag\n");
    const { template, problems } = parseTemplate(text, SAMPLE_FILE);
    assert.deepEqual(problems, []);
    assert.equal(template.headings.length, 5);
  });

  test("adds no heading for a ## line inside a guidance comment", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n<!--\n## Example\n-->\n");
    const { template, problems } = parseTemplate(text, SAMPLE_FILE);
    assert.deepEqual(problems, []);
    assert.equal(template.headings.length, 5);
    assert.equal(template.headings.at(-1), "## Sources");
  });

  test("counts a ## line after a guidance comment closes", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n<!-- note -->\n## Appendix\n");
    assert.match(onlyProblem(text), /the last two ## headings/);
  });

  test("does not read a ## line in the frontmatter as a heading", () => {
    const text = changeSample("ids:\n", "## Appendix\nids:\n");
    const { template, problems } = parseTemplate(text, SAMPLE_FILE);
    assert.deepEqual(problems, []);
    assert.equal(template.headings.length, 5);
  });
});

describe("parseTemplate frontmatter problems", () => {
  test("reports text that does not start with a --- line", () => {
    assert.match(onlyProblem(`\n${sample}`), /no YAML frontmatter/);
  });

  test("reports frontmatter without a closing --- line", () => {
    assert.match(onlyProblem("---\ndocument: sample-analysis\n"), /no YAML frontmatter/);
  });

  test("reports invalid YAML", () => {
    const text = changeSample("ids:\n", "document: sample-analysis\nids:\n");
    assert.match(onlyProblem(text), /^invalid YAML frontmatter: Map keys must be unique/);
  });

  test("reports every YAML error, not only the first", () => {
    const text = changeSample("ids:\n", "ids: [unclosed\n");
    assert.ok(parseTemplate(text, SAMPLE_FILE).problems.length > 1);
  });

  test("reports more than 100 alias expansions as invalid YAML", () => {
    const aliases = Array(101).fill("*a").join(", ");
    const text = changeSample("ids:\n", `anchor: &a x\nexpansions: [${aliases}]\nids:\n`);
    const problems = parseTemplate(text, SAMPLE_FILE).problems;
    assert.match(problems[0], /^invalid YAML frontmatter: Excessive alias count/);
  });

  test("reports frontmatter that is not a mapping", () => {
    assert.equal(onlyProblem("---\n- document\n---\n## Open conflicts\n## Sources\n"), "frontmatter is not a mapping");
  });

  test("reports empty frontmatter as not a mapping", () => {
    assert.equal(onlyProblem("---\n---\n## Open conflicts\n## Sources\n"), "frontmatter is not a mapping");
  });

  test("reports a missing document key", () => {
    assert.equal(onlyProblem(changeSample("document: sample-analysis\n", "")), "missing key document");
  });

  test("reports a missing ids key", () => {
    const text = sample.replace(/^ids:\n(  .*\n)+/m, "");
    assert.equal(onlyProblem(text), "missing key ids");
  });

  test("reports an extra key", () => {
    assert.equal(onlyProblem(changeSample("ids:\n", "title: Sample\nids:\n")), "unknown key title");
  });

  test("reports a document unequal to the file name without .md", () => {
    const problem = onlyProblem(changeSample("document: sample-analysis", "document: other"));
    assert.equal(problem, 'document: "other" must equal the file name without .md, sample-analysis');
  });

  test("reports a document that is not a string", () => {
    assert.match(onlyProblem(changeSample("document: sample-analysis", "document: 7")), /^document: 7 must equal/);
  });

  test("reports a file name that differs from the document", () => {
    assert.match(onlyProblem(sample, "other-analysis.md"), /must equal the file name without \.md, other-analysis$/);
  });
});

describe("parseTemplate ids problems", () => {
  test("reports ids that is not a mapping", () => {
    const text = sample.replace(/^ids:\n(  .*\n)+/m, "ids: [ITM]\n");
    assert.equal(onlyProblem(text), "ids: must be a mapping");
  });

  test("reports an entry that is not a mapping", () => {
    assert.equal(
      onlyProblem(changeSample('ITM: { section: "## 2. Items" }', "ITM: x")),
      "ids.ITM: must be a mapping",
    );
  });

  for (const prefix of ["Itm", "I", "ITEMS", "IT1", "I-T"]) {
    test(`reports the prefix ${prefix}, which is not 2 to 4 capital letters`, () => {
      assert.equal(
        onlyProblem(changeSample("ITM:", `${prefix}:`)),
        `ids.${prefix}: the prefix must be 2 to 4 capital letters`,
      );
    });
  }

  for (const prefix of ["IT", "ITMS"]) {
    test(`accepts the prefix ${prefix}`, () => {
      assert.deepEqual(parseTemplate(changeSample("ITM:", `${prefix}:`), SAMPLE_FILE).problems, []);
    });
  }

  test("reports an extra entry key", () => {
    assert.equal(
      onlyProblem(changeSample('ITM: { section: "## 2. Items" }', 'ITM: { section: "## 2. Items", note: x }')),
      "ids.ITM.note: unknown key",
    );
  });

  test("reports a diagram that is not a boolean", () => {
    assert.equal(
      onlyProblem(changeSample("diagram: true", 'diagram: "yes"')),
      "ids.FLW.diagram: must be true or false",
    );
  });

  test("reports a conflicts value that is not a boolean", () => {
    assert.equal(
      onlyProblem(changeSample('ITM: { section: "## 2. Items" }', 'ITM: { section: "## 2. Items", conflicts: 1 }')),
      "ids.ITM.conflicts: must be true or false",
    );
  });

  test("reports an entry without a section", () => {
    assert.match(onlyProblem(changeSample('ITM: { section: "## 2. Items" }', "ITM: { diagram: false }")), /^ids\.ITM\.section: must be the ## heading/);
  });

  test("reports a section that is not a string", () => {
    assert.match(onlyProblem(changeSample('section: "## 2. Items"', "section: 2")), /^ids\.ITM\.section: must be the ## heading/);
  });

  test("reports a section that is not a ## heading of the body", () => {
    assert.equal(
      onlyProblem(changeSample('section: "## 2. Items"', 'section: "## 9. Missing"')),
      "ids.ITM.section: ## 9. Missing is not a ## heading of the body",
    );
  });

  test("reports a section that names a ### heading", () => {
    assert.match(onlyProblem(changeSample('section: "## 2. Items"', 'section: "### FLW-001: {{ name of the flow }}"')), /is not a ## heading of the body/);
  });

  test("reports a section that names ## Sources", () => {
    assert.equal(
      onlyProblem(changeSample('section: "## 2. Items"', 'section: "## Sources"')),
      "ids.ITM.section: must not be ## Sources",
    );
  });

  test("reports a section that names a heading inside a fence", () => {
    const text = changeSample("## Sources\n", "## Sources\n\n```\n## Appendix\n```\n").replace(
      'section: "## 2. Items"',
      'section: "## Appendix"',
    );
    assert.match(onlyProblem(text), /^ids\.ITM\.section: ## Appendix is not a ## heading/);
  });
});

describe("parseTemplate conflicts rules", () => {
  test("reports ids without a conflicts prefix", () => {
    const text = sample.replace(/^  SCN: .*\n/m, "");
    assert.equal(onlyProblem(text), "ids: exactly one prefix must have conflicts: true, found 0");
  });

  test("reports empty ids", () => {
    const text = sample.replace(/^ids:\n(  .*\n)+/m, "ids: {}\n");
    assert.equal(onlyProblem(text), "ids: exactly one prefix must have conflicts: true, found 0");
  });

  test("reports two conflicts prefixes", () => {
    const text = changeSample('ITM: { section: "## 2. Items" }', 'ITM: { section: "## Open conflicts", conflicts: true }');
    assert.equal(onlyProblem(text), "ids: exactly one prefix must have conflicts: true, found 2");
  });

  test("reports a conflicts prefix whose section is not ## Open conflicts", () => {
    const text = changeSample('SCN: { section: "## Open conflicts"', 'SCN: { section: "## 2. Items"');
    assert.equal(onlyProblem(text), "ids.SCN.section: the conflicts prefix must name ## Open conflicts");
  });

  test("reports another prefix that names ## Open conflicts", () => {
    const text = changeSample('ITM: { section: "## 2. Items" }', 'ITM: { section: "## Open conflicts" }');
    assert.equal(onlyProblem(text), "ids.ITM.section: only the conflicts prefix may name ## Open conflicts");
  });

  test("gives no conflict prefix when two prefixes claim it", () => {
    const text = changeSample('ITM: { section: "## 2. Items" }', 'ITM: { section: "## Open conflicts", conflicts: true }');
    assert.equal(parseTemplate(text, SAMPLE_FILE).template.conflictPrefix, null);
  });
});

describe("parseTemplate closing headings", () => {
  const closingProblem = /^the last two ## headings must be ## Open conflicts and ## Sources, in that order$/;

  test("reports ## Sources before ## Open conflicts", () => {
    const [beforeConflicts] = sample.split("\n## Open conflicts\n");
    const text = `${beforeConflicts}\n## Sources\n\n## Open conflicts\n`;
    assert.match(onlyProblem(text), closingProblem);
  });

  test("reports a missing ## Sources", () => {
    assert.match(onlyProblem(changeSample("## Sources\n", "")), closingProblem);
  });

  test("reports a ## heading after ## Sources", () => {
    assert.match(onlyProblem(`${sample}\n## Appendix\n`), closingProblem);
  });

  test("reports a ## Open conflicts that is not second to last", () => {
    assert.match(onlyProblem(changeSample("## Sources\n", "## Appendix\n\n## Sources\n")), closingProblem);
  });

  test("reports a body with fewer than two ## headings", () => {
    const text = "---\ndocument: sample-analysis\nids:\n  SCN: { section: \"## Open conflicts\", conflicts: true }\n---\n## Open conflicts\n";
    assert.match(onlyProblem(text), closingProblem);
  });
});

describe("parseTemplate with unusable text", () => {
  for (const [name, text] of [
    ["empty text", ""],
    ["a lone --- line", "---"],
    ["a lone delimiter pair", "---\n---"],
    ["null characters", "\u0000\u0000"],
    ["a YAML scalar", "---\njust text\n---\n"],
  ]) {
    test(`returns problems and no exception for ${name}`, () => {
      const { template, problems } = parseTemplate(text, SAMPLE_FILE);
      assert.ok(problems.length > 0);
      assert.deepEqual(template.ids, {});
      assert.equal(template.conflictPrefix, null);
    });
  }
});
