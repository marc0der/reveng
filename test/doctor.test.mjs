import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const doctorScript = fileURLToPath(new URL("../scripts/doctor.mjs", import.meta.url));

function runDoctor(request, nodeArgs = []) {
  const result = spawnSync(process.execPath, [...nodeArgs, doctorScript], {
    input: JSON.stringify(request),
    encoding: "utf8",
  });
  return { status: result.status, output: JSON.parse(result.stdout) };
}

function checkNamed(output, name) {
  return output.checks.find((check) => check.name === name);
}

describe("doctor package check", () => {
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "reveng-doctor-"));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("reports the manifest version as ok", () => {
    const packageRoot = mkdtempSync(join(dir, "ok-"));
    writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ version: "9.8.7" }));
    const { status, output } = runDoctor({ packageRoot, scripts: packageRoot });
    assert.equal(status, 0);
    assert.deepEqual(checkNamed(output, "package"), {
      name: "package",
      status: "ok",
      detail: "9.8.7",
    });
    assert.equal(output.verdict, "ok");
  });

  test("fails with the error message when package.json is unreadable", () => {
    const packageRoot = mkdtempSync(join(dir, "missing-"));
    const { output } = runDoctor({ packageRoot });
    const check = checkNamed(output, "package");
    assert.equal(check.status, "fail");
    assert.match(check.detail, /package\.json/);
  });

  test("fails when package.json is not JSON", () => {
    const packageRoot = mkdtempSync(join(dir, "broken-"));
    writeFileSync(join(packageRoot, "package.json"), "{ not json");
    const { output } = runDoctor({ packageRoot });
    assert.equal(checkNamed(output, "package").status, "fail");
  });

  test("exits 0 with verdict blocked when a check fails", () => {
    const packageRoot = mkdtempSync(join(dir, "blocked-"));
    const { status, output } = runDoctor({ packageRoot });
    assert.equal(status, 0);
    assert.equal(output.verdict, "blocked");
  });
});

describe("doctor node and scripts checks", () => {
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "reveng-doctor-"));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("reports the running Node version as ok", () => {
    const { output } = runDoctor({ packageRoot: dir, scripts: dir });
    assert.deepEqual(checkNamed(output, "node"), {
      name: "node",
      status: "ok",
      detail: process.version,
    });
  });

  test("fails below Node 22 and blocks the verdict", () => {
    const preload = join(dir, "old-node.cjs");
    writeFileSync(
      preload,
      'Object.defineProperty(process, "version", { value: "v21.7.0" });\n',
    );
    const { status, output } = runDoctor({ packageRoot: dir, scripts: dir }, ["--require", preload]);
    assert.equal(status, 0);
    assert.deepEqual(checkNamed(output, "node"), {
      name: "node",
      status: "fail",
      detail: "v21.7.0",
    });
    assert.equal(output.verdict, "blocked");
  });

  test("reports a listable scripts directory as ok with its path", () => {
    const { output } = runDoctor({ packageRoot: dir, scripts: dir });
    assert.deepEqual(checkNamed(output, "scripts"), {
      name: "scripts",
      status: "ok",
      detail: dir,
    });
  });

  test("fails when the scripts directory does not exist", () => {
    const { status, output } = runDoctor({ packageRoot: dir, scripts: join(dir, "absent") });
    const check = checkNamed(output, "scripts");
    assert.equal(status, 0);
    assert.equal(check.status, "fail");
    assert.match(check.detail, /absent/);
    assert.equal(output.verdict, "blocked");
  });
});

describe("doctor workspace check", () => {
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "reveng-doctor-"));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("reports a workspace holding .git as ok", () => {
    const workspace = mkdtempSync(join(dir, "git-"));
    mkdirSync(join(workspace, ".git"));
    const { output } = runDoctor({ packageRoot: dir, scripts: dir, workspace });
    assert.deepEqual(checkNamed(output, "workspace"), {
      name: "workspace",
      status: "ok",
      detail: `${workspace} is a Git repository`,
    });
  });

  test("warns without blocking when the workspace holds no .git", () => {
    const workspace = mkdtempSync(join(dir, "plain-"));
    const { status, output } = runDoctor({ packageRoot: dir, scripts: dir, workspace });
    assert.equal(status, 0);
    assert.deepEqual(checkNamed(output, "workspace"), {
      name: "workspace",
      status: "warn",
      detail: `${workspace} is not a Git repository`,
    });
  });

  test("lists checks in the order package, node, scripts, workspace", () => {
    const { output } = runDoctor({ packageRoot: dir, scripts: dir, workspace: dir });
    assert.deepEqual(
      output.checks.map((check) => check.name),
      ["package", "node", "scripts", "workspace"],
    );
  });
});
