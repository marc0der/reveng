import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

function checkPackage(request) {
  try {
    const manifest = JSON.parse(readFileSync(join(request.packageRoot, "package.json"), "utf8"));
    return { name: "package", status: "ok", detail: manifest.version };
  } catch (error) {
    return { name: "package", status: "fail", detail: error.message };
  }
}

const PI_SUBAGENTS_SOURCE = "npm:pi-subagents";

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function declaresPiSubagents(settingsPath) {
  try {
    const packages = readJson(settingsPath).packages;
    return packages.some((entry) => {
      const source = typeof entry === "string" ? entry : entry?.source;
      return (
        typeof source === "string" &&
        (source === PI_SUBAGENTS_SOURCE || source.startsWith(`${PI_SUBAGENTS_SOURCE}@`))
      );
    });
  } catch {
    return false;
  }
}

function installedPiSubagentsVersion(request) {
  const installedManifest = ["npm", "node_modules", "pi-subagents", "package.json"];
  const agentDir = request.agentDir ?? join(homedir(), ".pi", "agent");
  const scopes = [];
  if (typeof request.workspace === "string") {
    scopes.push(join(request.workspace, ".pi"));
  }
  scopes.push(agentDir);
  const declaringScope = scopes.find((scope) => declaresPiSubagents(join(scope, "settings.json")));
  if (declaringScope === undefined) {
    return undefined;
  }
  try {
    return readJson(join(declaringScope, ...installedManifest)).version;
  } catch {
    return undefined;
  }
}

function testedPiSubagentsVersion(request) {
  try {
    return readJson(join(request.packageRoot, "package.json")).reveng.testedWith["pi-subagents"];
  } catch {
    return undefined;
  }
}

function checkPiSubagents(request) {
  const installed = installedPiSubagentsVersion(request);
  if (typeof installed !== "string") {
    return { name: "pi-subagents", status: "warn", detail: "unknown" };
  }
  const tested = testedPiSubagentsVersion(request);
  if (installed !== tested) {
    return {
      name: "pi-subagents",
      status: "warn",
      detail: `${installed} installed, ${tested ?? "no version"} tested`,
    };
  }
  return { name: "pi-subagents", status: "ok", detail: installed };
}

const MINIMUM_NODE_MAJOR = 22;

function checkNode() {
  const major = Number(process.version.slice(1).split(".")[0]);
  return {
    name: "node",
    status: major < MINIMUM_NODE_MAJOR ? "fail" : "ok",
    detail: process.version,
  };
}

function checkScripts(request) {
  try {
    readdirSync(request.scripts);
    return { name: "scripts", status: "ok", detail: request.scripts };
  } catch (error) {
    return { name: "scripts", status: "fail", detail: error.message };
  }
}

function checkWorkspace(request) {
  const isGitRepository =
    typeof request.workspace === "string" && existsSync(join(request.workspace, ".git"));
  return {
    name: "workspace",
    status: isGitRepository ? "ok" : "warn",
    detail: `${request.workspace} is ${isGitRepository ? "a" : "not a"} Git repository`,
  };
}

function resolvesFrom(requireFromPackage, name) {
  try {
    requireFromPackage.resolve(name);
    return true;
  } catch (error) {
    // An installed package that exports no require entry, such as an ESM-only one, still resolves.
    return error.code === "ERR_PACKAGE_PATH_NOT_EXPORTED";
  }
}

function checkDependencies(request) {
  try {
    const packageManifest = join(request.packageRoot, "package.json");
    const names = Object.keys(readJson(packageManifest).dependencies ?? {});
    const requireFromPackage = createRequire(packageManifest);
    if (!names.every((name) => resolvesFrom(requireFromPackage, name))) {
      return {
        name: "dependencies",
        status: "fail",
        detail: `run npm ci in ${request.packageRoot}`,
      };
    }
    return {
      name: "dependencies",
      status: "ok",
      detail: names.length === 0 ? "none" : names.join(", "),
    };
  } catch (error) {
    return { name: "dependencies", status: "fail", detail: error.message };
  }
}

const request = JSON.parse(readFileSync(0, "utf8"));
const checks = [
  checkPackage(request),
  checkPiSubagents(request),
  checkNode(),
  checkScripts(request),
  checkWorkspace(request),
  checkDependencies(request),
];
const verdict = checks.some((check) => check.status === "fail") ? "blocked" : "ok";
console.log(JSON.stringify({ verdict, checks }));
