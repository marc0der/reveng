import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fencedBlocks, scanLines, secondLevelHeadings, splitLines } from "../scripts/lib/markdown.mjs";

function scan(text) {
  return scanLines(text.split("\n"));
}

function proseOf(text) {
  return scan(text).map((line) => line.prose);
}

describe("splitLines", () => {
  test("splits on LF and keeps a final empty line", () => {
    assert.deepEqual(splitLines("a\nb\n"), ["a", "b", ""]);
  });

  test("splits on CRLF and leaves no carriage return behind", () => {
    assert.deepEqual(splitLines("a\r\nb\r\n"), ["a", "b", ""]);
  });

  test("keeps a carriage return that is not part of CRLF", () => {
    assert.deepEqual(splitLines("a\rb\n\r"), ["a\rb", "\r"]);
  });

  test("gives one empty line for an empty text", () => {
    assert.deepEqual(splitLines(""), [""]);
  });
});

describe("scanLines numbering", () => {
  test("numbers the lines from 1 and keeps their text", () => {
    const lines = scan("a\n\nb");
    assert.deepEqual(
      lines.map((line) => [line.number, line.text]),
      [
        [1, "a"],
        [2, ""],
        [3, "b"],
      ],
    );
  });

  test("scans an empty list of lines", () => {
    assert.deepEqual(scanLines([]), []);
  });
});

describe("scanLines fenced blocks", () => {
  test("marks the opening line, the content and the closing line with the info string", () => {
    const lines = scan("before\n```mermaid\nflowchart LR\n```\nafter");
    assert.deepEqual(
      lines.map((line) => line.fence),
      [
        undefined,
        { info: "mermaid", line: 2 },
        { info: "mermaid", line: 2 },
        { info: "mermaid", line: 2 },
        undefined,
      ],
    );
  });

  test("gives a fence without an info string the info string \"\"", () => {
    assert.deepEqual(scan("```\nx\n```")[1].fence, { info: "", line: 1 });
  });

  test("trims the info string and keeps a word after the first", () => {
    assert.equal(scan("```   mermaid  \nx\n```")[0].fence.info, "mermaid");
    assert.equal(scan("```js title=a\nx\n```")[0].fence.info, "js title=a");
  });

  test("marks a tilde fence", () => {
    assert.deepEqual(scan("~~~text\nx\n~~~")[1].fence, { info: "text", line: 1 });
  });

  test("gives two blocks in a row each its own opening line", () => {
    const lines = scan("```a\nx\n```\n```b\ny\n```");
    assert.deepEqual(
      lines.map((line) => line.fence),
      [
        { info: "a", line: 1 },
        { info: "a", line: 1 },
        { info: "a", line: 1 },
        { info: "b", line: 4 },
        { info: "b", line: 4 },
        { info: "b", line: 4 },
      ],
    );
  });

  test("keeps a fence open to the end of the text when nothing closes it", () => {
    const lines = scan("```mermaid\nx\ny");
    assert.ok(lines.every((line) => line.fence?.line === 1));
  });

  test("keeps a fence open past a shorter fence line", () => {
    const lines = scan("````md\n```\ninner\n```\n````\nafter");
    assert.ok(lines.slice(0, 5).every((line) => line.fence?.line === 1));
    assert.equal(lines[5].fence, undefined);
  });

  test("does not open a backtick fence whose info string holds a backtick", () => {
    assert.equal(scan("```a`b")[0].fence, undefined);
  });

  test("gives a fence line and fenced content an empty prose", () => {
    const lines = scan("```\n`a` {{ b }}\n```");
    assert.deepEqual(
      lines.map((line) => line.prose),
      ["", "", ""],
    );
  });
});

describe("scanLines code spans", () => {
  test("blanks a code span with its backticks, to the same length", () => {
    const [line] = scan("a `b` c");
    assert.equal(line.prose, "a     c");
    assert.equal(line.prose.length, line.text.length);
  });

  test("leaves the text outside a span", () => {
    assert.deepEqual(proseOf("x `{{` y {{ z"), [`x${" ".repeat(6)}y {{ z`]);
  });

  test("blanks each span of a line", () => {
    assert.deepEqual(proseOf("`a` b `c`"), ["    b    "]);
  });

  test("closes a span with a run of the same length", () => {
    assert.deepEqual(proseOf("``a`b`` c"), ["        c"]);
  });

  test("does not close a span with a run of another length", () => {
    assert.deepEqual(proseOf("``a` b"), ["``a` b"]);
    assert.deepEqual(proseOf("`a`` b"), ["`a`` b"]);
  });

  test("closes a span at the first run of its length", () => {
    assert.deepEqual(proseOf("`a` b ` c"), ["    b ` c"]);
  });

  test("keeps an unclosed backtick", () => {
    assert.deepEqual(proseOf("a ` b"), ["a ` b"]);
  });

  test("does not open a span with an escaped backtick", () => {
    assert.deepEqual(proseOf("\\`a\\` b"), ["\\`a\\` b"]);
  });

  test("opens a span after an escaped backslash", () => {
    assert.deepEqual(proseOf("\\\\`a` b"), ["\\\\    b"]);
  });

  test("reads a backslash inside a span as a literal character", () => {
    assert.deepEqual(proseOf("`a\\` b"), ["     b"]);
  });

  test("keeps a trailing backslash", () => {
    assert.deepEqual(proseOf("a\\"), ["a\\"]);
  });

  test("keeps the length of a line with an astral character in a span", () => {
    const [line] = scan("`😀` x");
    assert.equal(line.prose.length, line.text.length);
    assert.equal(line.prose.trim(), "x");
  });

  test("blanks a span that continues onto the next line of a paragraph on both lines", () => {
    assert.deepEqual(proseOf("a `b\nc` d"), ["a   ", "   d"]);
  });

  test("blanks a span over three lines of a paragraph, the middle line whole", () => {
    assert.deepEqual(proseOf("`a\n{{ b }}\nc`"), ["  ", "       ", "  "]);
  });

  test("blanks a span that continues onto an indented line of a list item", () => {
    assert.deepEqual(proseOf("- a `b\n  c` d"), ["- a   ", "     d"]);
  });

  test("keeps the text after a wrapped span closes, before a later span", () => {
    assert.deepEqual(proseOf("`a\nb` {{ x }} `c`"), ["  ", "   {{ x }}    "]);
  });

  test("opens no span across a blank line", () => {
    assert.deepEqual(proseOf("`a\n\nb`"), ["`a", "", "b`"]);
    assert.deepEqual(proseOf("`a\n \t\nb`"), ["`a", " \t", "b`"]);
  });

  for (const [name, line] of [
    ["an ATX heading", "### b`"],
    ["a table row", "| b` |"],
    ["a bullet list item", "- b`"],
    ["an ordered list item", "1. b`"],
    ["a block quote", "> b`"],
  ]) {
    test(`opens no span from a paragraph into ${name}`, () => {
      assert.deepEqual(proseOf(`\`a\n${line}`), ["`a", line]);
    });
  }

  for (const [name, line] of [
    ["an ATX heading", "## a `b"],
    ["a table row", "| a `b"],
  ]) {
    test(`opens no span from ${name} into the next line`, () => {
      assert.deepEqual(proseOf(`${line}\nc\``), [line, "c`"]);
    });
  }

  test("opens no span across a fenced block", () => {
    assert.deepEqual(proseOf("`a\n```\nx\n```\nb`"), ["`a", "", "", "", "b`"]);
  });
});

describe("fencedBlocks", () => {
  function blocksOf(text) {
    return fencedBlocks(scan(text)).map(({ info, line, content }) => ({
      info,
      line,
      content: content.map((contentLine) => contentLine.text),
    }));
  }

  test("lists the info string, the opening line and the lines between the fences", () => {
    assert.deepEqual(blocksOf("before\n```mermaid\nflowchart LR\n  A --> B\n```\nafter"), [
      { info: "mermaid", line: 2, content: ["flowchart LR", "  A --> B"] },
    ]);
  });

  test("lists nothing for a text without a fence and for no lines", () => {
    assert.deepEqual(blocksOf("a\n\nb"), []);
    assert.deepEqual(fencedBlocks([]), []);
  });

  test("gives a block with no content an empty list", () => {
    assert.deepEqual(blocksOf("```mermaid\n```"), [{ info: "mermaid", line: 1, content: [] }]);
  });

  test("lists blocks in a row in order, each with its own lines", () => {
    assert.deepEqual(blocksOf("```a\nx\n```\n```b\ny\nz\n```"), [
      { info: "a", line: 1, content: ["x"] },
      { info: "b", line: 4, content: ["y", "z"] },
    ]);
  });

  test("lists a block that a tilde fence opens", () => {
    assert.deepEqual(blocksOf("~~~text\nx\n~~~"), [{ info: "text", line: 1, content: ["x"] }]);
  });

  test("keeps every line of a block that nothing closes", () => {
    assert.deepEqual(blocksOf("```mermaid\nx\ny"), [{ info: "mermaid", line: 1, content: ["x", "y"] }]);
  });

  test("keeps a shorter fence line as content of a block with a longer fence", () => {
    assert.deepEqual(blocksOf("````md\n```\ninner\n```\n````\nafter"), [
      { info: "md", line: 1, content: ["```", "inner", "```"] },
    ]);
  });

  test("keeps a last line that looks like a closing fence but is too short to close", () => {
    assert.deepEqual(blocksOf("````mermaid\nx\n```"), [
      { info: "mermaid", line: 1, content: ["x", "```"] },
    ]);
  });

  test("gives each content line its number and its empty prose", () => {
    const [block] = fencedBlocks(scan("a\n```\n`x`\n```"));
    assert.deepEqual(
      block.content.map((line) => [line.number, line.prose]),
      [[3, ""]],
    );
  });
});

describe("secondLevelHeadings", () => {
  test("lists the line and the trimmed text of each ## heading", () => {
    assert.deepEqual(secondLevelHeadings(scan("# T\n\n## One   \ntext\n## Two")), [
      { line: 3, text: "## One" },
      { line: 5, text: "## Two" },
    ]);
  });

  test("skips # and ### headings and a ## without a space or text", () => {
    assert.deepEqual(secondLevelHeadings(scan("# a\n### b\n#### c\n##d\n##\n## \n## ok")), [
      { line: 7, text: "## ok" },
    ]);
  });

  test("skips a ## line inside a fenced block and lists one after it", () => {
    assert.deepEqual(secondLevelHeadings(scan("```\n## no\n```\n## yes")), [
      { line: 4, text: "## yes" },
    ]);
  });

  test("lists nothing for no lines", () => {
    assert.deepEqual(secondLevelHeadings([]), []);
  });
});
