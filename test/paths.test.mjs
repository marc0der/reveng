import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PACKAGE_ROOT, SCRIPTS_DIR, WORKFLOWS_DIR, findGitRoot } from "../extensions/paths.js";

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

function temporaryDirectory() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "reveng-git-root-")));
  copies.push(directory);
  return directory;
}

describe("findGitRoot", () => {
  test("returns the directory itself when it holds .git", () => {
    const root = temporaryDirectory();
    mkdirSync(join(root, ".git"));
    assert.equal(findGitRoot(root), root);
  });

  test("returns the nearest ancestor that holds .git", () => {
    const root = temporaryDirectory();
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, "packages/app/src"), { recursive: true });
    assert.equal(findGitRoot(join(root, "packages/app/src")), root);
  });

  test("returns the inner repository when repositories are nested", () => {
    const root = temporaryDirectory();
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, "inner/.git"), { recursive: true });
    mkdirSync(join(root, "inner/src"));
    assert.equal(findGitRoot(join(root, "inner/src")), join(root, "inner"));
  });

  test("counts a .git file, as in a worktree or a submodule", () => {
    const root = temporaryDirectory();
    writeFileSync(join(root, ".git"), "gitdir: /elsewhere/.git/worktrees/w\n");
    mkdirSync(join(root, "src"));
    assert.equal(findGitRoot(join(root, "src")), root);
  });

  test("returns the real path of the root when cwd is reached through a symbolic link", () => {
    const root = temporaryDirectory();
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, "src"));
    const link = join(temporaryDirectory(), "link");
    symlinkSync(join(root, "src"), link);
    assert.equal(findGitRoot(link), root);
  });

  test("looks for .git from the real path, not from the directory that holds the link", () => {
    const linkHolder = temporaryDirectory();
    mkdirSync(join(linkHolder, ".git"));
    const target = temporaryDirectory();
    const link = join(linkHolder, "link");
    symlinkSync(target, link);
    assert.notEqual(findGitRoot(link), linkHolder);
  });

  test("returns undefined when no ancestor holds .git", (t) => {
    const directory = temporaryDirectory();
    mkdirSync(join(directory, "src"));
    if (findGitRoot(directory) !== undefined) return t.skip("the temporary directory lies inside a Git repository");
    assert.equal(findGitRoot(join(directory, "src")), undefined);
  });
});

describe("extension entry", () => {
  test("default-exports a factory function", async () => {
    const { default: factory } = await import("../extensions/index.js");
    assert.equal(typeof factory, "function");
  });
});
