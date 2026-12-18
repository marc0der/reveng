import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isMapping, isStringList, readYamlMapping } from "../scripts/lib/yaml.mjs";

describe("isMapping", () => {
  test("is true for a plain object", () => {
    assert.equal(isMapping({ key: "value" }), true);
  });

  test("is false for null, a list, a string and undefined", () => {
    for (const value of [null, [], "text", undefined]) assert.equal(isMapping(value), false, String(value));
  });
});

describe("isStringList", () => {
  test("is true for an empty list and a list of strings", () => {
    assert.equal(isStringList([]), true);
    assert.equal(isStringList(["a", "b"]), true);
  });

  test("is false for a list that holds a number, and for a string", () => {
    assert.equal(isStringList(["a", 1]), false);
    assert.equal(isStringList("a"), false);
  });
});

describe("readYamlMapping", () => {
  test("returns the mapping of a valid document and no errors", () => {
    assert.deepEqual(readYamlMapping("version: 1\nlist: [a, b]\n"), {
      mapping: { version: 1, list: ["a", "b"] },
      yamlErrors: [],
    });
  });

  test("returns an undefined mapping for a list, a scalar and an empty document", () => {
    for (const source of ["- a\n", "text\n", ""]) {
      assert.deepEqual(readYamlMapping(source), { mapping: undefined, yamlErrors: [] }, JSON.stringify(source));
    }
  });

  test("describes each parse error by its first line without a trailing colon", () => {
    const { mapping, yamlErrors } = readYamlMapping("key: 1\nkey: 2\nother: [\n");
    assert.equal(mapping, undefined);
    assert.ok(yamlErrors.length > 1, JSON.stringify(yamlErrors));
    assert.match(yamlErrors[0], /^Map keys must be unique at line 2, column 1$/);
    for (const message of yamlErrors) assert.doesNotMatch(message, /\n|:$/);
  });

  test("describes an error of the conversion to values, such as too many alias expansions", () => {
    const aliases = Array(101).fill("*a").join(", ");
    const { mapping, yamlErrors } = readYamlMapping(`anchor: &a x\nexpansions: [${aliases}]\n`);
    assert.equal(mapping, undefined);
    assert.equal(yamlErrors.length, 1);
    assert.match(yamlErrors[0], /^Excessive alias count/);
    assert.doesNotMatch(yamlErrors[0], /\n/);
  });
});
