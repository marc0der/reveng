import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseFrontmatter } from "./lib/frontmatter.mjs";

const bareLf = "---\nname: reveng-step\ndescription: Runs one script.\n---\nBody\n";

describe("parseFrontmatter", () => {
  test("reads the fields between the --- lines", () => {
    assert.deepEqual(parseFrontmatter(bareLf), {
      name: "reveng-step",
      description: "Runs one script.",
    });
  });

  test("parses CRLF line ends like LF line ends", () => {
    assert.deepEqual(parseFrontmatter(bareLf.replace(/\n/g, "\r\n")), parseFrontmatter(bareLf));
  });

  test("parses quoted values like bare values", () => {
    const quoted = "---\nname: \"reveng-step\"\ndescription: 'Runs one script.'\n---\nBody\n";
    assert.deepEqual(parseFrontmatter(quoted), parseFrontmatter(bareLf));
  });

  test("gives null for text without a closing --- line", () => {
    assert.equal(parseFrontmatter("---\nname: reveng-step\nBody\n"), null);
  });

  test("gives null for text that does not start with a --- line", () => {
    assert.equal(parseFrontmatter("name: reveng-step\n---\n"), null);
  });
});
