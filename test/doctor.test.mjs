import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const doctorScript = fileURLToPath(new URL("../scripts/doctor.mjs", import.meta.url));

function runDoctor(request) {
  const result = spawnSync(process.execPath, [doctorScript], {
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
    const { status, output } = runDoctor({ packageRoot });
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
