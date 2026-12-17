import { spawnSync } from "node:child_process";
import { join } from "node:path";

function isValidatorReport(value) {
  return (
    Array.isArray(value?.errors) &&
    Array.isArray(value.warnings) &&
    typeof value.lenses === "object" &&
    value.lenses !== null
  );
}

export function runManifestValidator(scriptsDirectory, request) {
  const result = spawnSync(process.execPath, [join(scriptsDirectory, "manifest.mjs")], {
    input: JSON.stringify(request),
    encoding: "utf8",
  });
  if (result.error !== undefined) {
    return { failure: result.error.message };
  }
  const stderr = result.stderr.trim();
  if (result.status !== 0) {
    const exit = result.signal ?? `status ${result.status}`;
    return { failure: stderr || `manifest.mjs exited with ${exit}` };
  }
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {}
  if (isValidatorReport(report)) {
    return { report };
  }
  return { failure: stderr || "manifest.mjs printed no report" };
}
