import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const doctorScript = fileURLToPath(new URL("../scripts/doctor.mjs", import.meta.url));

const isolatedAgentDir = mkdtempSync(join(tmpdir(), "reveng-agent-dir-"));

after(() => {
  rmSync(isolatedAgentDir, { recursive: true, force: true });
});

function runDoctor(request, { nodeArgs = [], home } = {}) {
  const resolvesAgentDirFromHome = home !== undefined;
  const result = spawnSync(process.execPath, [...nodeArgs, doctorScript], {
    input: JSON.stringify(
      resolvesAgentDirFromHome ? request : { agentDir: isolatedAgentDir, ...request },
    ),
    env: resolvesAgentDirFromHome ? { ...process.env, HOME: home } : process.env,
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
    assert.match(check.detail, /ENOENT/);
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
    writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "9.8.7" }));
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

  function preloadNodeVersion(version) {
    const preload = join(dir, `node-${version}.cjs`);
    writeFileSync(
      preload,
      `Object.defineProperty(process, "version", { value: ${JSON.stringify(version)} });\n`,
    );
    return ["--require", preload];
  }

  test("fails below Node 22 and blocks the verdict", () => {
    const { status, output } = runDoctor(
      { packageRoot: dir, scripts: dir },
      { nodeArgs: preloadNodeVersion("v21.7.0") },
    );
    assert.equal(status, 0);
    assert.deepEqual(checkNamed(output, "node"), {
      name: "node",
      status: "fail",
      detail: "v21.7.0",
    });
    assert.equal(output.verdict, "blocked");
  });

  test("reports Node 22.0.0 as ok", () => {
    const { output } = runDoctor(
      { packageRoot: dir, scripts: dir },
      { nodeArgs: preloadNodeVersion("v22.0.0") },
    );
    assert.deepEqual(checkNamed(output, "node"), {
      name: "node",
      status: "ok",
      detail: "v22.0.0",
    });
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

  test("fails when the scripts path names a regular file", () => {
    const { output } = runDoctor({ packageRoot: dir, scripts: join(dir, "package.json") });
    const check = checkNamed(output, "scripts");
    assert.equal(check.status, "fail");
    assert.match(check.detail, /ENOTDIR/);
    assert.equal(output.verdict, "blocked");
  });
});

describe("doctor workspace check", () => {
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "reveng-doctor-"));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "9.8.7" }));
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

  test("reports a workspace whose .git is a file as ok", () => {
    const workspace = mkdtempSync(join(dir, "worktree-"));
    writeFileSync(join(workspace, ".git"), "gitdir: /elsewhere/.git/worktrees/reveng\n");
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
    assert.equal(output.verdict, "ok");
  });

  test("lists checks in the order package, pi-subagents, node, scripts, workspace, dependencies", () => {
    const { output } = runDoctor({ packageRoot: dir, scripts: dir, workspace: dir });
    assert.deepEqual(
      output.checks.map((check) => check.name),
      ["package", "pi-subagents", "node", "scripts", "workspace", "dependencies"],
    );
  });
});

describe("doctor dependencies check", () => {
  const ABSENT_PACKAGE = "reveng-absent-fake-package";
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "reveng-doctor-"));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function packageRootDepending(on, parent = dir) {
    const packageRoot = mkdtempSync(join(parent, "package-"));
    writeFileSync(
      join(packageRoot, "package.json"),
      JSON.stringify({ version: "0.3.0", dependencies: on }),
    );
    return packageRoot;
  }

  function install(parent, name, { manifest = {}, entry = "index.js" } = {}) {
    const installed = join(parent, "node_modules", name);
    mkdirSync(installed, { recursive: true });
    writeFileSync(join(installed, "package.json"), JSON.stringify({ name, version: "1.0.0", ...manifest }));
    if (entry !== null) {
      writeFileSync(join(installed, entry), "");
    }
  }

  const runDoctorIn = (packageRoot) => runDoctor({ packageRoot, scripts: dir });

  test("reports ok with detail none when package.json lists no dependencies", () => {
    const packageRoot = mkdtempSync(join(dir, "none-"));
    writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ version: "0.3.0" }));
    const { output } = runDoctorIn(packageRoot);
    assert.deepEqual(checkNamed(output, "dependencies"), {
      name: "dependencies",
      status: "ok",
      detail: "none",
    });
  });

  test("reports ok with detail none when dependencies is an empty mapping", () => {
    const { output } = runDoctorIn(packageRootDepending({}));
    assert.deepEqual(checkNamed(output, "dependencies"), {
      name: "dependencies",
      status: "ok",
      detail: "none",
    });
  });

  test("reports an installed fake package as ok with its name", () => {
    const packageRoot = packageRootDepending({ "fake-installed": "1.0.0" });
    install(packageRoot, "fake-installed");
    const { status, output } = runDoctorIn(packageRoot);
    assert.equal(status, 0);
    assert.deepEqual(checkNamed(output, "dependencies"), {
      name: "dependencies",
      status: "ok",
      detail: "fake-installed",
    });
    assert.equal(output.verdict, "ok");
  });

  test("names every installed package in the order of package.json", () => {
    const packageRoot = packageRootDepending({ "fake-second": "1.0.0", "fake-first": "1.0.0" });
    install(packageRoot, "fake-first");
    install(packageRoot, "fake-second");
    const { output } = runDoctorIn(packageRoot);
    assert.equal(checkNamed(output, "dependencies").detail, "fake-second, fake-first");
  });

  test("fails with the npm ci hint and blocks the verdict when a package is absent", () => {
    const packageRoot = packageRootDepending({ [ABSENT_PACKAGE]: "1.0.0" });
    const { status, output } = runDoctorIn(packageRoot);
    assert.equal(status, 0);
    assert.deepEqual(checkNamed(output, "dependencies"), {
      name: "dependencies",
      status: "fail",
      detail: `run npm ci in ${packageRoot}`,
    });
    assert.equal(output.verdict, "blocked");
  });

  test("fails when one package resolves and another is absent", () => {
    const packageRoot = packageRootDepending({ "fake-installed": "1.0.0", [ABSENT_PACKAGE]: "1.0.0" });
    install(packageRoot, "fake-installed");
    const { output } = runDoctorIn(packageRoot);
    const check = checkNamed(output, "dependencies");
    assert.equal(check.status, "fail");
    assert.equal(check.detail, `run npm ci in ${packageRoot}`);
  });

  test("still reports every other check when a package is absent", () => {
    const packageRoot = packageRootDepending({ [ABSENT_PACKAGE]: "1.0.0" });
    const { output } = runDoctorIn(packageRoot);
    assert.deepEqual(
      output.checks.map((check) => [check.name, check.status]),
      [
        ["package", "ok"],
        ["pi-subagents", "warn"],
        ["node", "ok"],
        ["scripts", "ok"],
        ["workspace", "warn"],
        ["dependencies", "fail"],
      ],
    );
  });

  test("fails when the package directory holds no entry file", () => {
    const packageRoot = packageRootDepending({ "fake-hollow": "1.0.0" });
    install(packageRoot, "fake-hollow", { entry: null });
    const { output } = runDoctorIn(packageRoot);
    assert.equal(checkNamed(output, "dependencies").status, "fail");
  });

  test("resolves a package installed in an ancestor node_modules directory", () => {
    const outer = mkdtempSync(join(dir, "outer-"));
    install(outer, "fake-hoisted");
    const packageRoot = packageRootDepending({ "fake-hoisted": "1.0.0" }, join(outer, "node_modules"));
    const { output } = runDoctorIn(packageRoot);
    assert.equal(checkNamed(output, "dependencies").status, "ok");
  });

  test("reports an installed ESM-only package as ok", () => {
    const packageRoot = packageRootDepending({ "fake-esm-only": "1.0.0" });
    install(packageRoot, "fake-esm-only", {
      manifest: { exports: { import: "./index.mjs" } },
      entry: "index.mjs",
    });
    const { output } = runDoctorIn(packageRoot);
    assert.deepEqual(checkNamed(output, "dependencies"), {
      name: "dependencies",
      status: "ok",
      detail: "fake-esm-only",
    });
  });

  test("resolves from the package root, not from the doctor script", () => {
    const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
    const { output: own } = runDoctorIn(repositoryRoot);
    assert.equal(checkNamed(own, "dependencies").status, "ok", "the repository root lacks npm ci");
    const packageRoot = packageRootDepending({ yaml: "2.8.3" });
    const { output } = runDoctorIn(packageRoot);
    assert.deepEqual(checkNamed(output, "dependencies"), {
      name: "dependencies",
      status: "fail",
      detail: `run npm ci in ${packageRoot}`,
    });
  });

  test("fails with the read error when package.json is missing", () => {
    const packageRoot = mkdtempSync(join(dir, "missing-"));
    const { status, output } = runDoctorIn(packageRoot);
    const check = checkNamed(output, "dependencies");
    assert.equal(status, 0);
    assert.equal(check.status, "fail");
    assert.match(check.detail, /ENOENT/);
    assert.match(check.detail, /package\.json/);
    assert.equal(output.verdict, "blocked");
  });

  test("fails when package.json is not JSON", () => {
    const packageRoot = mkdtempSync(join(dir, "broken-"));
    writeFileSync(join(packageRoot, "package.json"), "{ not json");
    const { output } = runDoctorIn(packageRoot);
    assert.equal(checkNamed(output, "dependencies").status, "fail");
  });
});

describe("doctor pi-subagents check", () => {
  const settingsDeclaring = (source) => JSON.stringify({ packages: [source] });
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "reveng-doctor-"));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function packageRootTesting(version) {
    const packageRoot = mkdtempSync(join(dir, "package-"));
    writeFileSync(
      join(packageRoot, "package.json"),
      JSON.stringify({ version: "0.3.0", reveng: { testedWith: { "pi-subagents": version } } }),
    );
    return packageRoot;
  }

  function installIn(scopeDir, settings, version) {
    const installed = join(scopeDir, "npm", "node_modules", "pi-subagents");
    mkdirSync(installed, { recursive: true });
    writeFileSync(join(installed, "package.json"), JSON.stringify({ version }));
    writeFileSync(join(scopeDir, "settings.json"), settings);
  }

  test("reports a project-scope copy at the tested version as ok", () => {
    const workspace = mkdtempSync(join(dir, "workspace-"));
    installIn(join(workspace, ".pi"), settingsDeclaring("npm:pi-subagents"), "0.87.0");
    const { output } = runDoctor({
      packageRoot: packageRootTesting("0.87.0"),
      scripts: dir,
      workspace,
    });
    assert.deepEqual(checkNamed(output, "pi-subagents"), {
      name: "pi-subagents",
      status: "ok",
      detail: "0.87.0",
    });
  });

  test("reports a user-scope copy declared with a version suffix as ok", () => {
    const agentDir = mkdtempSync(join(dir, "agent-"));
    installIn(agentDir, JSON.stringify({ packages: [{ source: "npm:pi-subagents@0.87.0" }] }), "0.87.0");
    const { output } = runDoctor({
      packageRoot: packageRootTesting("0.87.0"),
      scripts: dir,
      workspace: mkdtempSync(join(dir, "workspace-")),
      agentDir,
    });
    assert.equal(checkNamed(output, "pi-subagents").status, "ok");
  });

  test("finds the user-scope copy under HOME when the request names no agentDir", () => {
    const home = mkdtempSync(join(dir, "home-"));
    installIn(join(home, ".pi", "agent"), settingsDeclaring("npm:pi-subagents"), "0.87.0");
    const { output } = runDoctor(
      { packageRoot: packageRootTesting("0.87.0"), scripts: dir },
      { home },
    );
    assert.deepEqual(checkNamed(output, "pi-subagents"), {
      name: "pi-subagents",
      status: "ok",
      detail: "0.87.0",
    });
  });

  test("prefers the project-scope copy over the user-scope copy", () => {
    const workspace = mkdtempSync(join(dir, "workspace-"));
    const agentDir = mkdtempSync(join(dir, "agent-"));
    installIn(join(workspace, ".pi"), settingsDeclaring("npm:pi-subagents"), "0.87.0");
    installIn(agentDir, settingsDeclaring("npm:pi-subagents"), "0.0.1");
    const { output } = runDoctor({
      packageRoot: packageRootTesting("0.87.0"),
      scripts: dir,
      workspace,
      agentDir,
    });
    assert.equal(checkNamed(output, "pi-subagents").status, "ok");
  });

  test("warns with detail unknown when no scope declares pi-subagents", () => {
    const agentDir = mkdtempSync(join(dir, "agent-"));
    installIn(agentDir, settingsDeclaring("npm:another-package"), "0.87.0");
    const { status, output } = runDoctor({
      packageRoot: packageRootTesting("0.87.0"),
      scripts: dir,
      agentDir,
    });
    assert.equal(status, 0);
    assert.deepEqual(checkNamed(output, "pi-subagents"), {
      name: "pi-subagents",
      status: "warn",
      detail: "unknown",
    });
  });

  test("warns with detail unknown when only a similarly named package is declared", () => {
    const agentDir = mkdtempSync(join(dir, "agent-"));
    installIn(agentDir, settingsDeclaring("npm:pi-subagents-extra"), "0.87.0");
    const { output } = runDoctor({
      packageRoot: packageRootTesting("0.87.0"),
      scripts: dir,
      agentDir,
    });
    assert.deepEqual(checkNamed(output, "pi-subagents"), {
      name: "pi-subagents",
      status: "warn",
      detail: "unknown",
    });
  });

  test("warns with detail unknown when the declared copy is not installed", () => {
    const agentDir = mkdtempSync(join(dir, "agent-"));
    writeFileSync(join(agentDir, "settings.json"), settingsDeclaring("npm:pi-subagents"));
    const { output } = runDoctor({
      packageRoot: packageRootTesting("0.87.0"),
      scripts: dir,
      agentDir,
    });
    assert.deepEqual(checkNamed(output, "pi-subagents"), {
      name: "pi-subagents",
      status: "warn",
      detail: "unknown",
    });
  });

  test("warns naming both versions when the copy differs from testedWith", () => {
    const agentDir = mkdtempSync(join(dir, "agent-"));
    installIn(agentDir, settingsDeclaring("npm:pi-subagents"), "0.0.1");
    const { status, output } = runDoctor({
      packageRoot: packageRootTesting("0.87.0"),
      scripts: dir,
      agentDir,
    });
    const check = checkNamed(output, "pi-subagents");
    assert.equal(status, 0);
    assert.equal(check.status, "warn");
    assert.match(check.detail, /0\.0\.1/);
    assert.match(check.detail, /0\.87\.0/);
    assert.equal(output.verdict, "ok");
  });

  test("warns when the installed copy is newer than testedWith", () => {
    const agentDir = mkdtempSync(join(dir, "agent-"));
    installIn(agentDir, settingsDeclaring("npm:pi-subagents"), "0.90.0");
    const { output } = runDoctor({
      packageRoot: packageRootTesting("0.87.0"),
      scripts: dir,
      agentDir,
    });
    assert.deepEqual(checkNamed(output, "pi-subagents"), {
      name: "pi-subagents",
      status: "warn",
      detail: "0.90.0 installed, 0.87.0 tested",
    });
  });
});
