import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { isDirectory, isFile } from "../scripts/lib/stat.mjs";

const root = mkdtempSync(join(tmpdir(), "reveng-stat-"));
writeFileSync(join(root, "file.txt"), "text");
mkdirSync(join(root, "directory"));
symlinkSync(join(root, "file.txt"), join(root, "link-to-file"));
symlinkSync(join(root, "directory"), join(root, "link-to-directory"));
symlinkSync(join(root, "absent"), join(root, "dangling-link"));

after(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("isFile", () => {
  test("is true for a file and for a link to a file", () => {
    assert.equal(isFile(join(root, "file.txt")), true);
    assert.equal(isFile(join(root, "link-to-file")), true);
  });

  test("is false for a directory, a link to a directory, a dangling link and a missing path", () => {
    for (const name of ["directory", "link-to-directory", "dangling-link", "absent"]) {
      assert.equal(isFile(join(root, name)), false, name);
    }
  });

  test("is false for a path below a file", () => {
    assert.equal(isFile(join(root, "file.txt", "below")), false);
  });
});

describe("isDirectory", () => {
  test("is true for a directory and for a link to a directory", () => {
    assert.equal(isDirectory(join(root, "directory")), true);
    assert.equal(isDirectory(join(root, "link-to-directory")), true);
  });

  test("is false for a file, a link to a file, a dangling link and a missing path", () => {
    for (const name of ["file.txt", "link-to-file", "dangling-link", "absent"]) {
      assert.equal(isDirectory(join(root, name)), false, name);
    }
  });
});
