import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "yaml";

const DEFAULT_MANIFEST = "reveng.yaml";
const TOP_LEVEL_KEYS = ["version", "focus", "standards", "evidence", "lenses", "outputs"];
const REQUIRED_KEYS = ["version", "evidence", "lenses", "outputs"];
const LENS_NAMES = ["domain", "interaction", "application", "database"];
const SUPPORTED_VERSION = 1;

function problem(field, message) {
  return { field, message };
}

function isMapping(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringList(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function readManifest(path, field) {
  let source;
  try {
    source = readFileSync(path, "utf8");
  } catch (error) {
    const message = error.code === "ENOENT" ? "the file does not exist" : error.message;
    return { errors: [problem(field, message)] };
  }
  const document = parseDocument(source);
  if (document.errors.length > 0) {
    const errors = document.errors.map((error) =>
      problem(field, `invalid YAML: ${error.message.split("\n")[0].replace(/:$/, "")}`),
    );
    return { errors };
  }
  const manifest = document.toJS();
  if (!isMapping(manifest)) {
    return { errors: [problem(field, "the document is not a mapping")] };
  }
  return { manifest, errors: [] };
}

function checkTopLevel(manifest) {
  const errors = [];
  for (const key of Object.keys(manifest)) {
    if (!TOP_LEVEL_KEYS.includes(key)) errors.push(problem(key, "unknown key"));
  }
  for (const key of REQUIRED_KEYS) {
    if (!Object.hasOwn(manifest, key)) errors.push(problem(key, "missing key"));
  }
  if (Object.hasOwn(manifest, "version") && manifest.version !== SUPPORTED_VERSION) {
    errors.push(problem("version", `must be ${SUPPORTED_VERSION}`));
  }
  if (Object.hasOwn(manifest, "focus") && typeof manifest.focus !== "string") {
    errors.push(problem("focus", "must be a string"));
  }
  if (Object.hasOwn(manifest, "standards") && !isStringList(manifest.standards)) {
    errors.push(problem("standards", "must be a list of strings"));
  }
  return errors;
}

function lensStates(errors) {
  if (errors.length === 0) return {};
  return Object.fromEntries(
    LENS_NAMES.map((lens) => [lens, { ready: false, reason: "the manifest is not valid" }]),
  );
}

const request = JSON.parse(readFileSync(0, "utf8"));
const manifestPath = request.manifest ?? DEFAULT_MANIFEST;
const { manifest, errors: readErrors } = readManifest(
  join(request.workspace, manifestPath),
  manifestPath,
);
const errors = manifest === undefined ? readErrors : checkTopLevel(manifest);
console.log(
  JSON.stringify({ valid: errors.length === 0, errors, warnings: [], lenses: lensStates(errors) }),
);
