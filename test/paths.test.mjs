import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PACKAGE_ROOT, SCRIPTS_DIR, WORKFLOWS_DIR } from "../extensions/paths.js";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const copies = [];

after(() => {
  for (const copy of copies) rmSync(copy, { recursive: true, force: true });
});

function copyExtension() {
  const copy = realpathSync(mkdtempSync(join(tmpdir(), "reveng-paths-")));
  copies.push(copy);
  cpSync(join(repositoryRoot, "package.json"), join(copy, "package.json"));
  cpSync(join(repositoryRoot, "extensions"), join(copy, "extensions"), { recursive: true });
  return copy;
}

describe("extension paths", () => {
  test("PACKAGE_ROOT holds the reveng package.json", () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8"));
    assert.equal(manifest.name, "reveng");
  });

  test("PACKAGE_ROOT is the repository root, without a trailing separator", () => {
    assert.equal(PACKAGE_ROOT, repositoryRoot);
  });

  test("WORKFLOWS_DIR holds the doctor workflow", () => {
    assert.equal(WORKFLOWS_DIR, join(PACKAGE_ROOT, "workflows"));
    assert.ok(existsSync(join(WORKFLOWS_DIR, "reveng-doctor.js")));
  });

  test("SCRIPTS_DIR holds the manifest validator", () => {
    assert.equal(SCRIPTS_DIR, join(PACKAGE_ROOT, "scripts"));
    assert.ok(existsSync(join(SCRIPTS_DIR, "manifest.mjs")));
  });

  test("every path is absolute", () => {
    for (const path of [PACKAGE_ROOT, WORKFLOWS_DIR, SCRIPTS_DIR]) assert.ok(isAbsolute(path), path);
  });

  test("the paths follow the location of the module, not the working directory", async () => {
    const copy = copyExtension();
    const moved = await import(pathToFileURL(join(copy, "extensions/paths.js")).href);
    assert.equal(moved.PACKAGE_ROOT, copy);
    assert.equal(moved.WORKFLOWS_DIR, join(copy, "workflows"));
    assert.equal(moved.SCRIPTS_DIR, join(copy, "scripts"));
  });
});

describe("extension entry", () => {
  test("default-exports a factory function", async () => {
    const { default: factory } = await import("../extensions/index.js");
    assert.equal(typeof factory, "function");
  });
});
