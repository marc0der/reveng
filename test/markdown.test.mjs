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
        { info: "mermaid", line: 2, closingLine: 4 },
        { info: "mermaid", line: 2, closingLine: 4 },
        { info: "mermaid", line: 2, closingLine: 4 },
        undefined,
      ],
    );
  });

  test("gives a fence without an info string the info string \"\"", () => {
    assert.deepEqual(scan("```\nx\n```")[1].fence, { info: "", line: 1, closingLine: 3 });
  });

  test("trims the info string and keeps a word after the first", () => {
    assert.equal(scan("```   mermaid  \nx\n```")[0].fence.info, "mermaid");
    assert.equal(scan("```js title=a\nx\n```")[0].fence.info, "js title=a");
  });

  test("marks a tilde fence", () => {
    assert.deepEqual(scan("~~~text\nx\n~~~")[1].fence, { info: "text", line: 1, closingLine: 3 });
  });

  test("gives two blocks in a row each its own opening line", () => {
    const lines = scan("```a\nx\n```\n```b\ny\n```");
    assert.deepEqual(
      lines.map((line) => line.fence),
      [
        { info: "a", line: 1, closingLine: 3 },
        { info: "a", line: 1, closingLine: 3 },
        { info: "a", line: 1, closingLine: 3 },
        { info: "b", line: 4, closingLine: 6 },
        { info: "b", line: 4, closingLine: 6 },
        { info: "b", line: 4, closingLine: 6 },
      ],
    );
  });

  test("keeps a fence open to the end of the text when nothing closes it", () => {
    const lines = scan("```mermaid\nx\ny");
    assert.ok(lines.every((line) => line.fence?.line === 1));
    assert.equal(lines[0].fence.closingLine, undefined);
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

describe("scanLines fenced blocks in list items", () => {
  function fenceLinesOf(text) {
    return scan(text).map((line) => line.fence?.line);
  }

  test("reads a fence four spaces below a - item as a fenced block", () => {
    assert.deepEqual(fenceLinesOf("- a\n\n    ```mermaid\n    x\n    ```\nb"), [
      undefined,
      undefined,
      3,
      3,
      3,
      undefined,
    ]);
  });

  test("reads a fence at the content column of an item without a blank line before it", () => {
    assert.deepEqual(fenceLinesOf("- a\n  ```\n  x\n  ```"), [undefined, 2, 2, 2]);
  });

  test("reads a fence at the content column of an ordered item", () => {
    assert.deepEqual(fenceLinesOf("10. a\n\n       ```\n       x\n       ```"), [undefined, undefined, 3, 3, 3]);
  });

  test("reads no fence indented four spaces past the content column of the item", () => {
    assert.deepEqual(fenceLinesOf("- a\n\n      ```\n      x"), [undefined, undefined, undefined, undefined]);
  });

  test("reads a fence below a nested item at the content column of the inner item", () => {
    assert.deepEqual(fenceLinesOf("- a\n  - b\n\n      ```\n      x\n      ```"), [
      undefined,
      undefined,
      undefined,
      4,
      4,
      4,
    ]);
  });

  test("gives an item that a marker and five spaces open the content column after one space", () => {
    assert.deepEqual(fenceLinesOf("-      a\n\n     ```\n     x"), [undefined, undefined, 3, 3]);
  });

  test("gives an item that starts blank the content column after one space", () => {
    assert.deepEqual(fenceLinesOf("-   \n      ```\n      x"), [undefined, undefined, undefined]);
  });

  test("opens no item at a marker indented four spaces past the content column", () => {
    assert.deepEqual(fenceLinesOf("    - a\n\n      ```\n      x"), [undefined, undefined, undefined, undefined]);
  });

  test("closes the item at a line indented less than its content column", () => {
    assert.deepEqual(fenceLinesOf("- a\nb\n    ```\n    x"), [undefined, undefined, undefined, undefined]);
  });

  test("ends the fenced block where its item ends", () => {
    const lines = scan("- a\n  ```mermaid\n  x\nb\n```\ny");
    assert.deepEqual(
      lines.map((line) => line.fence?.line),
      [undefined, 2, 2, undefined, 5, 5],
    );
    assert.equal(lines[1].fence.closingLine, undefined);
  });

  test("keeps a fence line four spaces past the content column as content", () => {
    const lines = scan("- a\n  ```\n      ```\n  ```");
    assert.deepEqual(
      lines.map((line) => line.fence?.line),
      [undefined, 2, 2, 2],
    );
    assert.equal(lines[1].fence.closingLine, 4);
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

  test("opens no span from a table row without a leading bar into the next row", () => {
    const rows = ["a | b", "--|--", "c `d | e", "f | g` h"];
    assert.deepEqual(proseOf(rows.join("\n")), rows);
  });

  test("opens no span from a paragraph into the header row of a table without a leading bar", () => {
    const lines = ["`x", "a | b`", "--|--"];
    assert.deepEqual(proseOf(lines.join("\n")), lines);
  });

  test("blanks a span over lines with a bar when no delimiter row makes them a table", () => {
    assert.deepEqual(proseOf("`a | b\nc` d"), ["      ", "   d"]);
  });

  for (const [name, between] of [
    ["a line without a bar", ["c"]],
    ["a fenced block", ["```", "x | y", "```"]],
    ["a comment line without a bar", ["<!-- x -->"]],
  ]) {
    test(`ends a table without a leading bar at ${name}`, () => {
      const prose = proseOf(["a | b", "--|--", ...between, "`c | d", "e`"].join("\n"));
      assert.deepEqual(prose.slice(-2), ["      ", "  "]);
    });
  }

  test("opens no span across a fenced block", () => {
    assert.deepEqual(proseOf("`a\n```\nx\n```\nb`"), ["`a", "", "", "", "b`"]);
  });
});

describe("scanLines HTML comment blocks", () => {
  test("flags each line from a <!-- line through the first line that holds -->", () => {
    const lines = scan("before\n\n<!--\n## Example\n\nstill -->\nafter");
    assert.deepEqual(
      lines.map((line) => line.comment === true),
      [false, false, true, true, true, true, false],
    );
  });

  test("flags only a one-line comment that closes on its own line", () => {
    const lines = scan("<!-- guidance -->\n## Heading");
    assert.deepEqual(
      lines.map((line) => line.comment === true),
      [true, false],
    );
  });

  test("opens a comment block indented by up to three spaces and not four", () => {
    assert.equal(scan("   <!--\n## no\n-->")[1].comment, true);
    assert.equal(scan("    <!--\n## yes\n-->")[1].comment, undefined);
  });

  test("opens no comment block at a <!-- inside a paragraph line", () => {
    assert.equal(scan("text <!--\n## yes\n-->")[1].comment, undefined);
  });

  test("opens no comment block inside a fenced block", () => {
    assert.equal(scan("```\n<!--\n```\n## yes")[3].comment, undefined);
  });

  test("keeps a comment line in its prose, so a check can find the <!--", () => {
    assert.deepEqual(proseOf("<!-- `a` -->"), ["<!-- `a` -->"]);
  });

  test("opens no code span from a paragraph into a comment block", () => {
    assert.deepEqual(proseOf("`a\n<!-- b` -->"), ["`a", "<!-- b` -->"]);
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

  test("removes the indent of the opening fence from each content line of a list item block", () => {
    assert.deepEqual(blocksOf("- a\n\n    ```mermaid\n    flowchart LR\n      A --> B\n  x\n    ```"), [
      { info: "mermaid", line: 3, content: ["flowchart LR", "  A --> B", "x"] },
    ]);
  });

  test("removes up to three spaces of indent from the content of an indented fence", () => {
    assert.deepEqual(blocksOf("   ```\n     x\n y\n   ```"), [{ info: "", line: 1, content: ["  x", "y"] }]);
  });

  test("keeps every content line of a block that its list item ends", () => {
    assert.deepEqual(blocksOf("- a\n  ```mermaid\n  x\nb"), [{ info: "mermaid", line: 2, content: ["x"] }]);
  });

  test("lists a block inside a block quote without the quote markers", () => {
    assert.deepEqual(blocksOf("> ```mermaid\n> flowchart LR\n>   A --> B\n> ```\nafter"), [
      { info: "mermaid", line: 1, content: ["flowchart LR", "  A --> B"] },
    ]);
  });

  test("ends a block inside a block quote at a line without the quote marker", () => {
    assert.deepEqual(blocksOf("> ```mermaid\n> x\n\n```text\ny\n```"), [
      { info: "mermaid", line: 1, content: ["x"] },
      { info: "text", line: 4, content: ["y"] },
    ]);
  });

  test("lists a block that opens on the line of its list marker", () => {
    assert.deepEqual(blocksOf("- ```mermaid\n  flowchart LR\n  ```\n\n```text\ny\n```"), [
      { info: "mermaid", line: 1, content: ["flowchart LR"] },
      { info: "text", line: 5, content: ["y"] },
    ]);
  });

  test("lists a block in a list item inside a block quote", () => {
    assert.deepEqual(blocksOf("> - a\n>\n>   ```mermaid\n>   x\n>   ```\n> b"), [
      { info: "mermaid", line: 3, content: ["x"] },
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

  test("skips # and ### headings and a ## with text but no space", () => {
    assert.deepEqual(secondLevelHeadings(scan("# a\n### b\n#### c\n##d\n## ok")), [
      { line: 5, text: "## ok" },
    ]);
  });

  test("lists a bare ## line, with or without trailing spaces, as the heading ##", () => {
    assert.deepEqual(secondLevelHeadings(scan("##\n\n## \t")), [
      { line: 1, text: "##" },
      { line: 3, text: "##" },
    ]);
  });

  for (const [name, line] of [
    ["one leading space", " ## Extra"],
    ["three leading spaces", "   ## Extra"],
  ]) {
    test(`lists a ## heading with ${name} without the spaces`, () => {
      assert.deepEqual(secondLevelHeadings(scan(`Text.\n\n${line}`)), [{ line: 3, text: "## Extra" }]);
    });
  }

  test("skips a ## line indented four spaces", () => {
    assert.deepEqual(secondLevelHeadings(scan("Text.\n\n    ## Extra\n\n    ## Code")), []);
  });

  for (const [line, text] of [
    ["## Sources ##", "## Sources"],
    ["## Sources #", "## Sources"],
    ["## Sources\t###  ", "## Sources"],
    ["  ## Sources ##", "## Sources"],
    ["## ##", "##"],
    ["## #", "##"],
  ]) {
    test(`removes the closing # run of ${JSON.stringify(line)}`, () => {
      assert.deepEqual(secondLevelHeadings(scan(line)), [{ line: 1, text }]);
    });
  }

  for (const [line, text] of [
    ["## Sources#", "## Sources#"],
    ["## Sources ##x", "## Sources ##x"],
    ["## C# notes", "## C# notes"],
    ["## #1 item", "## #1 item"],
  ]) {
    test(`keeps a # that is no closing run in ${JSON.stringify(line)}`, () => {
      assert.deepEqual(secondLevelHeadings(scan(line)), [{ line: 1, text }]);
    });
  }

  test("skips a ## line inside a fenced block and lists one after it", () => {
    assert.deepEqual(secondLevelHeadings(scan("```\n## no\n```\n## yes")), [
      { line: 4, text: "## yes" },
    ]);
  });

  test("lists a ## line after a block that a fence indented three spaces closes", () => {
    assert.deepEqual(secondLevelHeadings(scan("```\n## no\n   ```\n## yes")), [
      { line: 4, text: "## yes" },
    ]);
  });

  test("skips a ## line inside an HTML comment block and lists one after it", () => {
    assert.deepEqual(secondLevelHeadings(scan("<!--\n## no\n-->\n## yes")), [
      { line: 4, text: "## yes" },
    ]);
  });

  test("lists nothing for no lines", () => {
    assert.deepEqual(secondLevelHeadings([]), []);
  });
});
