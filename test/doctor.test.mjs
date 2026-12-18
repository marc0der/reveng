import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const doctorScript = fileURLToPath(new URL("../scripts/doctor.mjs", import.meta.url));
const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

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

const ABSENT_PACKAGE = "reveng-absent-fake-package";

function packageRootDependingIn(parent, on) {
  const packageRoot = mkdtempSync(join(parent, "package-"));
  writeFileSync(
    join(packageRoot, "package.json"),
    JSON.stringify({ version: "0.3.0", dependencies: on }),
  );
  return packageRoot;
}

function linkInstalled(packageRoot, name) {
  const modules = join(packageRoot, "node_modules");
  mkdirSync(modules, { recursive: true });
  symlinkSync(join(repositoryRoot, "node_modules", name), join(modules, name));
}

function linkMermaid(packageRoot) {
  linkInstalled(packageRoot, "mermaid");
  linkInstalled(packageRoot, "jsdom");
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
    linkMermaid(packageRoot);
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
    linkMermaid(dir);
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

  test("lists checks in the order package, pi-subagents, node, scripts, workspace, dependencies, mermaid, manifest", () => {
    const { output } = runDoctor({ packageRoot: dir, scripts: dir, workspace: dir });
    assert.deepEqual(
      output.checks.map((check) => check.name),
      [
        "package",
        "pi-subagents",
        "node",
        "scripts",
        "workspace",
        "dependencies",
        "mermaid",
        "manifest",
      ],
    );
  });
});

describe("doctor dependencies check", () => {
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "reveng-doctor-"));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const packageRootDepending = (on, parent = dir) => packageRootDependingIn(parent, on);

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
    linkMermaid(packageRoot);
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
        ["mermaid", "fail"],
        ["manifest", "fail"],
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

describe("doctor mermaid check", () => {
  const SAMPLE = "flowchart LR\n  A --> B";
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "reveng-doctor-"));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const packageRootDepending = (on) => packageRootDependingIn(dir, on);

  function installFakeMermaid(packageRoot, source, version = "1.2.3") {
    linkInstalled(packageRoot, "jsdom");
    const installed = join(packageRoot, "node_modules", "mermaid");
    mkdirSync(installed, { recursive: true });
    writeFileSync(
      join(installed, "package.json"),
      JSON.stringify({ name: "mermaid", version, type: "module", main: "index.mjs" }),
    );
    writeFileSync(join(installed, "index.mjs"), source);
  }

  const runDoctorIn = (packageRoot) => runDoctor({ packageRoot, scripts: dir });
  const mermaidCheck = (output) => checkNamed(output, "mermaid");

  test("reports the bundled parser as ok with its version", () => {
    const { version } = JSON.parse(
      readFileSync(join(repositoryRoot, "node_modules", "mermaid", "package.json"), "utf8"),
    );
    const { status, output } = runDoctorIn(repositoryRoot);
    assert.equal(status, 0);
    assert.deepEqual(mermaidCheck(output), {
      name: "mermaid",
      status: "ok",
      detail: `mermaid ${version}`,
    });
  });

  test("reports mermaid and jsdom linked into a package root as ok, and the verdict ok", () => {
    const packageRoot = packageRootDepending({});
    linkMermaid(packageRoot);
    const { output } = runDoctorIn(packageRoot);
    assert.equal(mermaidCheck(output).status, "ok");
    assert.equal(output.verdict, "ok");
  });

  test("loads the parser from the package root, not from the doctor script", () => {
    const packageRoot = packageRootDepending({});
    const { status, output } = runDoctorIn(packageRoot);
    assert.equal(status, 0);
    assert.equal(checkNamed(output, "dependencies").status, "ok");
    assert.equal(mermaidCheck(output).status, "fail");
    assert.match(mermaidCheck(output).detail, /jsdom/);
    assert.equal(output.verdict, "blocked");
  });

  test("fails when jsdom is installed and mermaid is not", () => {
    const packageRoot = packageRootDepending({});
    linkInstalled(packageRoot, "jsdom");
    const { output } = runDoctorIn(packageRoot);
    assert.equal(mermaidCheck(output).status, "fail");
    assert.match(mermaidCheck(output).detail, /mermaid/);
  });

  test("initialises the parser without startOnLoad, parses the sample and reports the version", () => {
    const packageRoot = packageRootDepending({});
    installFakeMermaid(
      packageRoot,
      "export default {\n" +
        '  initialize(config) { if (config?.startOnLoad !== false) throw new Error("startOnLoad is on"); },\n' +
        `  async parse(text) { if (text !== ${JSON.stringify(SAMPLE)}) throw new Error("parsed " + JSON.stringify(text)); return {}; },\n` +
        "};\n",
      "4.5.6",
    );
    const { output } = runDoctorIn(packageRoot);
    assert.deepEqual(mermaidCheck(output), {
      name: "mermaid",
      status: "ok",
      detail: "mermaid 4.5.6",
    });
  });

  test("mirrors a jsdom window onto the globals before mermaid loads", () => {
    const packageRoot = packageRootDepending({});
    installFakeMermaid(
      packageRoot,
      'if (typeof globalThis.window?.document?.createElement !== "function") throw new Error("no window at load");\n' +
        'if (typeof globalThis.document?.createElement !== "function") throw new Error("no document at load");\n' +
        "export default { initialize() {}, async parse() {} };\n",
    );
    const { output } = runDoctorIn(packageRoot);
    assert.equal(mermaidCheck(output).status, "ok");
  });

  test("fails with the parser error when the sample does not parse", () => {
    const packageRoot = packageRootDepending({});
    installFakeMermaid(
      packageRoot,
      'export default { initialize() {}, async parse() { throw new Error("no flowchart here"); } };\n',
    );
    const { status, output } = runDoctorIn(packageRoot);
    assert.equal(status, 0);
    assert.deepEqual(mermaidCheck(output), {
      name: "mermaid",
      status: "fail",
      detail: "no flowchart here",
    });
    assert.equal(output.verdict, "blocked");
  });

  test("fails with the error when mermaid throws as it loads", () => {
    const packageRoot = packageRootDepending({});
    installFakeMermaid(packageRoot, 'throw new Error("cannot load mermaid");\n');
    const { output } = runDoctorIn(packageRoot);
    assert.deepEqual(mermaidCheck(output), {
      name: "mermaid",
      status: "fail",
      detail: "cannot load mermaid",
    });
  });

  test("fails with the dependencies detail, and loads nothing, when dependencies fail", () => {
    const packageRoot = packageRootDepending({ [ABSENT_PACKAGE]: "1.0.0" });
    installFakeMermaid(
      packageRoot,
      'import { writeFileSync } from "node:fs";\n' +
        'writeFileSync(new URL("loaded", import.meta.url), "");\n' +
        "export default { initialize() {}, async parse() {} };\n",
    );
    const { status, output } = runDoctorIn(packageRoot);
    assert.equal(status, 0);
    assert.deepEqual(mermaidCheck(output), {
      name: "mermaid",
      status: "fail",
      detail: `run npm ci in ${packageRoot}`,
    });
    assert.equal(mermaidCheck(output).detail, checkNamed(output, "dependencies").detail);
    assert.equal(existsSync(join(packageRoot, "node_modules", "mermaid", "loaded")), false);
    assert.equal(output.verdict, "blocked");
  });
});

describe("doctor manifest check", () => {
  const NO_MANIFEST_DETAIL = "no reveng.yaml; run /skill:reveng-init";
  const repositoryScripts = join(repositoryRoot, "scripts");
  const ALL_LENSES_READ_DOCUMENTATION = {
    domain: ["documentation"],
    interaction: ["documentation"],
    application: ["documentation"],
    database: ["documentation"],
  };
  const READY_MANIFEST = {
    version: 1,
    evidence: { documentation: { paths: ["docs/"] } },
    lenses: ALL_LENSES_READ_DOCUMENTATION,
    outputs: { analyses: "reveng/analyses/", prd: "reveng/PRD.md", features: "reveng/features/" },
  };
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "reveng-doctor-"));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function workspaceHolding(manifest, files = { "docs/overview.md": "" }) {
    const workspace = mkdtempSync(join(dir, "workspace-"));
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(workspace, name)), { recursive: true });
      writeFileSync(join(workspace, name), content);
    }
    if (manifest !== undefined) {
      const text = typeof manifest === "string" ? manifest : JSON.stringify(manifest);
      writeFileSync(join(workspace, "reveng.yaml"), text);
    }
    return workspace;
  }

  const runDoctorOn = (workspace, overrides = {}) =>
    runDoctor({ packageRoot: repositoryRoot, scripts: repositoryScripts, workspace, ...overrides });

  const manifestCheck = (output) => checkNamed(output, "manifest");

  function validatorReport(workspace) {
    const result = spawnSync(process.execPath, [join(repositoryScripts, "manifest.mjs")], {
      input: JSON.stringify({ workspace }),
      encoding: "utf8",
    });
    return JSON.parse(result.stdout);
  }

  const describeFinding = ({ field, message }) => `${field}: ${message}`;

  function scriptsHoldingValidator(source) {
    const scripts = mkdtempSync(join(dir, "scripts-"));
    writeFileSync(join(scripts, "manifest.mjs"), source);
    return scripts;
  }

  describe("without a manifest", () => {
    test("warns to run init when the workspace holds no reveng.yaml", () => {
      const { status, output } = runDoctorOn(workspaceHolding(undefined));
      assert.equal(status, 0);
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "warn",
        detail: NO_MANIFEST_DETAIL,
      });
      assert.equal(output.verdict, "ok");
    });

    test("warns to run init when the request names no workspace", () => {
      const { output } = runDoctor({ packageRoot: repositoryRoot, scripts: repositoryScripts });
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "warn",
        detail: NO_MANIFEST_DETAIL,
      });
    });

    test("looks for reveng.yaml in the workspace, not in the package root", () => {
      const packageRoot = mkdtempSync(join(dir, "package-"));
      writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ version: "0.3.0" }));
      writeFileSync(join(packageRoot, "reveng.yaml"), JSON.stringify(READY_MANIFEST));
      const { output } = runDoctorOn(workspaceHolding(undefined), { packageRoot });
      assert.equal(manifestCheck(output).detail, NO_MANIFEST_DETAIL);
    });
  });

  describe("when dependencies fail", () => {
    function packageRootMissingDependency() {
      const packageRoot = mkdtempSync(join(dir, "package-"));
      writeFileSync(
        join(packageRoot, "package.json"),
        JSON.stringify({ version: "0.3.0", dependencies: { [ABSENT_PACKAGE]: "1.0.0" } }),
      );
      return packageRoot;
    }

    test("fails with the dependencies detail, and blocks the verdict", () => {
      const packageRoot = packageRootMissingDependency();
      const { status, output } = runDoctorOn(workspaceHolding(READY_MANIFEST), { packageRoot });
      assert.equal(status, 0);
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "fail",
        detail: `run npm ci in ${packageRoot}`,
      });
      assert.equal(manifestCheck(output).detail, checkNamed(output, "dependencies").detail);
      assert.equal(output.verdict, "blocked");
    });

    test("fails before it looks for reveng.yaml", () => {
      const packageRoot = packageRootMissingDependency();
      const { output } = runDoctorOn(workspaceHolding(undefined), { packageRoot });
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "fail",
        detail: `run npm ci in ${packageRoot}`,
      });
    });

    test("runs no validator", () => {
      const scripts = scriptsHoldingValidator(
        'import { writeFileSync } from "node:fs";\n' +
          'writeFileSync(new URL("ran", import.meta.url), ""); process.exit(1);\n',
      );
      const { output } = runDoctorOn(workspaceHolding(READY_MANIFEST), {
        packageRoot: packageRootMissingDependency(),
        scripts,
      });
      assert.doesNotMatch(manifestCheck(output).detail, /manifest\.mjs/);
      assert.equal(existsSync(join(scripts, "ran")), false);
    });
  });

  describe("with a valid manifest", () => {
    test("reports ok when every lens is ready and the validator has no warning", () => {
      const workspace = workspaceHolding(READY_MANIFEST);
      const report = validatorReport(workspace);
      assert.deepEqual([report.valid, report.warnings], [true, []], "the manifest is not clean");
      const { status, output } = runDoctorOn(workspace);
      assert.equal(status, 0);
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "ok",
        detail: "reveng.yaml is valid",
      });
      assert.equal(output.verdict, "ok");
    });

    describe("with lenses that are not ready", () => {
      const NOT_READY_MANIFEST = {
        ...READY_MANIFEST,
        evidence: {
          documentation: { paths: ["docs/"] },
          transcripts: { paths: ["transcripts/"] },
        },
        lenses: {
          domain: ["transcripts"],
          interaction: ["documentation"],
          application: [],
          database: ["documentation"],
        },
      };
      const FILES = { "docs/overview.md": "", "transcripts/interview.vtt": "" };

      test("warns naming each lens that is not ready, with its reason, in lens order", () => {
        const workspace = workspaceHolding(NOT_READY_MANIFEST, FILES);
        const { lenses } = validatorReport(workspace);
        assert.deepEqual(
          Object.entries(lenses).map(([lens, state]) => [lens, state.ready]),
          [
            ["domain", false],
            ["interaction", true],
            ["application", false],
            ["database", true],
          ],
        );
        const { status, output } = runDoctorOn(workspace);
        assert.equal(status, 0);
        assert.deepEqual(manifestCheck(output), {
          name: "manifest",
          status: "warn",
          detail: `not ready: domain (${lenses.domain.reason}); application (${lenses.application.reason})`,
        });
        assert.equal(output.verdict, "ok");
      });

      test("names the lenses, not the validator warning, when both exist", () => {
        const workspace = workspaceHolding(NOT_READY_MANIFEST, FILES);
        const { warnings } = validatorReport(workspace);
        assert.ok(warnings.length > 0, "the manifest draws no warning");
        const { output } = runDoctorOn(workspace);
        assert.match(manifestCheck(output).detail, /^not ready: /);
        assert.ok(!manifestCheck(output).detail.includes(warnings[0].message));
      });

      test("names a lens that the manifest skips", () => {
        const workspace = workspaceHolding({
          ...READY_MANIFEST,
          lenses: { ...ALL_LENSES_READ_DOCUMENTATION, database: [] },
        });
        const { lenses } = validatorReport(workspace);
        const { output } = runDoctorOn(workspace);
        assert.equal(manifestCheck(output).status, "warn");
        assert.equal(manifestCheck(output).detail, `not ready: database (${lenses.database.reason})`);
      });
    });

    test("warns with the first validator warning when every lens is ready", () => {
      const workspace = workspaceHolding(
        {
          ...READY_MANIFEST,
          evidence: {
            documentation: { paths: ["docs/"] },
            "application-source": { paths: ["src/"] },
            "database-source": { paths: ["db/"] },
          },
        },
        { "docs/overview.md": "", "src/app.txt": "", "db/schema.txt": "" },
      );
      const report = validatorReport(workspace);
      assert.ok(report.warnings.length >= 2, "the manifest draws fewer than two warnings");
      assert.ok(Object.values(report.lenses).every((state) => state.ready));
      const { status, output } = runDoctorOn(workspace);
      assert.equal(status, 0);
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "warn",
        detail: describeFinding(report.warnings[0]),
      });
      assert.equal(output.verdict, "ok");
    });
  });

  describe("with an invalid manifest", () => {
    test("fails with the error as field and message, and blocks the verdict", () => {
      const workspace = workspaceHolding({ ...READY_MANIFEST, version: 2 });
      const { errors } = validatorReport(workspace);
      assert.equal(errors.length, 1);
      const { status, output } = runDoctorOn(workspace);
      assert.equal(status, 0);
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "fail",
        detail: describeFinding(errors[0]),
      });
      assert.match(manifestCheck(output).detail, /^version: /);
      assert.equal(output.verdict, "blocked");
    });

    test("names only the first three errors, joined by a semicolon", () => {
      const workspace = workspaceHolding({
        ...READY_MANIFEST,
        version: 2,
        focus: 7,
        standards: "docs/standards.md",
        unknown: true,
      });
      const { errors } = validatorReport(workspace);
      assert.ok(errors.length > 3, "the manifest draws three errors or fewer");
      const { output } = runDoctorOn(workspace);
      assert.equal(
        manifestCheck(output).detail,
        errors.slice(0, 3).map(describeFinding).join("; "),
      );
    });

    test("names both errors when the manifest has two", () => {
      const workspace = workspaceHolding({ ...READY_MANIFEST, version: 2, focus: 7 });
      const { errors } = validatorReport(workspace);
      assert.equal(errors.length, 2);
      const { output } = runDoctorOn(workspace);
      assert.equal(manifestCheck(output).detail, errors.map(describeFinding).join("; "));
    });

    test("fails when reveng.yaml is not a YAML mapping", () => {
      const workspace = workspaceHolding("- docs/\n- src/\n");
      const { errors } = validatorReport(workspace);
      const { output } = runDoctorOn(workspace);
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "fail",
        detail: errors.map(describeFinding).join("; "),
      });
    });

    test("reads the manifest of the workspace named in the request", () => {
      const clean = workspaceHolding(READY_MANIFEST);
      const broken = workspaceHolding({ ...READY_MANIFEST, version: 2 });
      assert.equal(manifestCheck(runDoctorOn(clean).output).status, "ok");
      assert.equal(manifestCheck(runDoctorOn(broken).output).status, "fail");
    });
  });

  describe("when the validator cannot report", () => {
    const withValidator = (source) =>
      runDoctorOn(workspaceHolding(READY_MANIFEST), { scripts: scriptsHoldingValidator(source) });

    test("fails with the stderr of a validator that exits non-zero", () => {
      const { status, output } = withValidator(
        'process.stderr.write("cannot parse the manifest\\n"); process.exit(3);\n',
      );
      assert.equal(status, 0);
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "fail",
        detail: "cannot parse the manifest",
      });
      assert.equal(output.verdict, "blocked");
    });

    test("fails with the stderr even when the validator also printed a valid report", () => {
      const { output } = withValidator(
        'console.log(JSON.stringify({ valid: true, errors: [], warnings: [], lenses: {} }));' +
          'process.stderr.write("crashed late\\n"); process.exit(1);\n',
      );
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "fail",
        detail: "crashed late",
      });
    });

    test("names the exit status when a non-zero exit leaves no stderr", () => {
      const { output } = withValidator("process.exit(3);\n");
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "fail",
        detail: "manifest.mjs exited with status 3",
      });
    });

    test("fails with the spawn error when the validator output exceeds the buffer", () => {
      const { status, output } = withValidator('process.stdout.write("x".repeat(2 * 1024 * 1024));\n');
      assert.equal(status, 0);
      assert.equal(manifestCheck(output).status, "fail");
      assert.match(manifestCheck(output).detail, /ENOBUFS/);
    });

    test("names the signal when the validator is killed", () => {
      const { output } = withValidator('process.kill(process.pid, "SIGKILL");\n');
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "fail",
        detail: "manifest.mjs exited with SIGKILL",
      });
    });

    for (const [label, stdout] of [
      ["nothing", ""],
      ["text that is not JSON", "not json"],
      ["an empty object", "{}"],
      ["null", "null"],
      ["an array", "[]"],
      ["a report without errors", '{"warnings":[],"lenses":{}}'],
      ["a report without warnings", '{"errors":[],"lenses":{}}'],
      ["a report without lenses", '{"errors":[],"warnings":[]}'],
      ["a report whose lenses is null", '{"errors":[],"warnings":[],"lenses":null}'],
    ]) {
      test(`fails when the validator exits 0 and prints ${label}`, () => {
        const { status, output } = withValidator(`process.stdout.write(${JSON.stringify(stdout)});\n`);
        assert.equal(status, 0);
        assert.deepEqual(manifestCheck(output), {
          name: "manifest",
          status: "fail",
          detail: "manifest.mjs printed no report",
        });
        assert.equal(output.verdict, "blocked");
      });
    }

    test("names the stderr when the validator exits 0 and prints no JSON", () => {
      const { output } = withValidator(
        'process.stderr.write("no output today\\n"); console.log("not json");\n',
      );
      assert.equal(manifestCheck(output).detail, "no output today");
    });

    test("gives the validator the workspace in its request", () => {
      const workspace = workspaceHolding(READY_MANIFEST);
      const scripts = scriptsHoldingValidator(
        'import { readFileSync } from "node:fs";\n' +
          'process.stderr.write(readFileSync(0, "utf8")); process.exit(1);\n',
      );
      const { output } = runDoctorOn(workspace, { scripts });
      assert.deepEqual(JSON.parse(manifestCheck(output).detail), { workspace });
    });

    test("runs manifest.mjs from the scripts directory of the request", () => {
      const scripts = scriptsHoldingValidator(
        'console.log(JSON.stringify({ valid: true, errors: [], warnings: [], lenses: {} }));\n',
      );
      const { output } = runDoctorOn(workspaceHolding(READY_MANIFEST), { scripts });
      assert.deepEqual(manifestCheck(output), {
        name: "manifest",
        status: "ok",
        detail: "reveng.yaml is valid",
      });
    });

    test("fails when the scripts directory holds no manifest.mjs", () => {
      const { output } = runDoctorOn(workspaceHolding(READY_MANIFEST), {
        scripts: mkdtempSync(join(dir, "scripts-")),
      });
      assert.equal(manifestCheck(output).status, "fail");
      assert.match(manifestCheck(output).detail, /manifest\.mjs/);
    });

    test("fails without throwing when the request names no scripts directory", () => {
      const { status, output } = runDoctor({
        packageRoot: repositoryRoot,
        workspace: workspaceHolding(READY_MANIFEST),
      });
      assert.equal(status, 0);
      assert.equal(manifestCheck(output).status, "fail");
      assert.equal(output.verdict, "blocked");
    });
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
    const packageRoot = packageRootTesting("0.87.0");
    linkMermaid(packageRoot);
    const { status, output } = runDoctor({ packageRoot, scripts: dir, agentDir });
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
