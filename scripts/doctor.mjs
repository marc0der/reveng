import { readFileSync } from "node:fs";
import { join } from "node:path";

function checkPackage(request) {
  try {
    const manifest = JSON.parse(readFileSync(join(request.packageRoot, "package.json"), "utf8"));
    return { name: "package", status: "ok", detail: manifest.version };
  } catch (error) {
    return { name: "package", status: "fail", detail: error.message };
  }
}

const request = JSON.parse(readFileSync(0, "utf8"));
const checks = [checkPackage(request)];
const verdict = checks.some((check) => check.status === "fail") ? "blocked" : "ok";
console.log(JSON.stringify({ verdict, checks }));
