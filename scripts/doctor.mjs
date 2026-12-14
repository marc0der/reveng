import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

function checkPackage(request) {
  try {
    const manifest = JSON.parse(readFileSync(join(request.packageRoot, "package.json"), "utf8"));
    return { name: "package", status: "ok", detail: manifest.version };
  } catch (error) {
    return { name: "package", status: "fail", detail: error.message };
  }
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

const request = JSON.parse(readFileSync(0, "utf8"));
const checks = [checkPackage(request), checkNode(), checkScripts(request)];
const verdict = checks.some((check) => check.status === "fail") ? "blocked" : "ok";
console.log(JSON.stringify({ verdict, checks }));
