import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "yaml";

const DEFAULT_MANIFEST = "reveng.yaml";
const TOP_LEVEL_KEYS = ["version", "focus", "standards", "evidence", "lenses", "outputs"];
const REQUIRED_KEYS = ["version", "evidence", "lenses", "outputs"];
const EVIDENCE_KINDS = [
  "screenshots",
  "transcripts",
  "documentation",
  "application-source",
  "database-source",
];
const KIND_KEYS = ["paths", "prepared"];
const KINDS_READ_ONLY_PREPARED = ["screenshots", "transcripts"];
const LENS_NAMES = ["domain", "interaction", "application", "database"];
const OUTPUT_ENDINGS = { analyses: "/", prd: ".md", features: "/" };
const OUTPUT_KEYS = Object.keys(OUTPUT_ENDINGS);
const SUPPORTED_VERSION = 1;

function problem(field, message) {
  return { field, message };
}

function fieldPath(parent, key) {
  return parent === "" ? key : `${parent}.${key}`;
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

function checkKeys(mapping, parent, allowedKeys, requiredKeys) {
  const errors = [];
  for (const key of Object.keys(mapping)) {
    if (!allowedKeys.includes(key)) errors.push(problem(fieldPath(parent, key), "unknown key"));
  }
  for (const key of requiredKeys) {
    if (!Object.hasOwn(mapping, key)) errors.push(problem(fieldPath(parent, key), "missing key"));
  }
  return errors;
}

function checkTopLevel(manifest) {
  const errors = checkKeys(manifest, "", TOP_LEVEL_KEYS, REQUIRED_KEYS);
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

function checkKind(kind, entries) {
  const field = `evidence.${kind}`;
  if (!isMapping(entries)) return [problem(field, "must be a mapping")];
  const errors = checkKeys(entries, field, KIND_KEYS, []);
  let entryCount = 0;
  let listsWellTyped = true;
  for (const key of KIND_KEYS) {
    if (!Object.hasOwn(entries, key)) continue;
    if (isStringList(entries[key])) {
      entryCount += entries[key].length;
    } else {
      errors.push(problem(fieldPath(field, key), "must be a list of strings"));
      listsWellTyped = false;
    }
  }
  if (listsWellTyped && entryCount === 0) {
    errors.push(problem(field, "needs at least one paths or prepared entry"));
  }
  return errors;
}

function checkEvidence(evidence) {
  if (!isMapping(evidence)) return [problem("evidence", "must be a mapping")];
  const kinds = Object.keys(evidence);
  if (kinds.length === 0) return [problem("evidence", "must name at least one kind")];
  return kinds.flatMap((kind) =>
    EVIDENCE_KINDS.includes(kind)
      ? checkKind(kind, evidence[kind])
      : [problem(`evidence.${kind}`, "unknown kind")],
  );
}

function filesAt(path, visitedPaths) {
  try {
    const realPath = realpathSync(path);
    if (visitedPaths.has(realPath)) return [];
    visitedPaths.add(realPath);
    if (statSync(realPath).isFile()) return [path];
    return readdirSync(realPath)
      .filter((name) => !name.startsWith("."))
      .flatMap((name) => filesAt(join(path, name), visitedPaths));
  } catch {
    return [];
  }
}

function selectNamedFiles(workspace, entry) {
  const name = entry.replace(/\/$/, "");
  return name === "" ? [] : filesAt(join(workspace, name), new Set());
}

function entryLists(evidence) {
  if (!isMapping(evidence)) return [];
  return Object.entries(evidence).flatMap(([kind, lists]) =>
    EVIDENCE_KINDS.includes(kind) && isMapping(lists)
      ? KIND_KEYS.filter((key) => isStringList(lists[key])).map((key) => ({
          field: fieldPath(fieldPath("evidence", kind), key),
          entries: lists[key],
        }))
      : [],
  );
}

function checkSelections(evidence, workspace) {
  return entryLists(evidence).flatMap(({ field, entries }) =>
    entries
      .filter((entry) => selectNamedFiles(workspace, entry).length === 0)
      .map((entry) => problem(field, `no file matches ${entry}`)),
  );
}

function checkLenses(lenses, evidence) {
  if (!isMapping(lenses)) return [problem("lenses", "must be a mapping")];
  const definedKinds = isMapping(evidence) ? Object.keys(evidence) : undefined;
  const errors = checkKeys(lenses, "lenses", LENS_NAMES, LENS_NAMES);
  for (const lens of LENS_NAMES) {
    if (!Object.hasOwn(lenses, lens)) continue;
    const field = `lenses.${lens}`;
    if (!isStringList(lenses[lens])) {
      errors.push(problem(field, "must be a list of strings"));
      continue;
    }
    for (const kind of lenses[lens]) {
      if (definedKinds && !definedKinds.includes(kind)) {
        errors.push(problem(field, `evidence does not define ${kind}`));
      }
    }
  }
  return errors;
}

function checkOutputs(outputs) {
  if (!isMapping(outputs)) return [problem("outputs", "must be a mapping")];
  const errors = checkKeys(outputs, "outputs", OUTPUT_KEYS, OUTPUT_KEYS);
  for (const key of OUTPUT_KEYS) {
    if (!Object.hasOwn(outputs, key)) continue;
    const field = `outputs.${key}`;
    if (typeof outputs[key] !== "string") {
      errors.push(problem(field, "must be a string"));
    } else if (!outputs[key].endsWith(OUTPUT_ENDINGS[key])) {
      errors.push(problem(field, `must end in ${OUTPUT_ENDINGS[key]}`));
    }
  }
  return errors;
}

function checkManifest(manifest, workspace) {
  const errors = checkTopLevel(manifest);
  if (Object.hasOwn(manifest, "evidence")) {
    errors.push(...checkEvidence(manifest.evidence));
    errors.push(...checkSelections(manifest.evidence, workspace));
  }
  if (Object.hasOwn(manifest, "lenses")) {
    errors.push(...checkLenses(manifest.lenses, manifest.evidence));
  }
  if (Object.hasOwn(manifest, "outputs")) errors.push(...checkOutputs(manifest.outputs));
  return errors;
}

function lensState(kinds, evidence) {
  if (kinds.length === 0) return { ready: false, reason: "the manifest skips this lens" };
  const distinctKinds = [...new Set(kinds)];
  const unprepared = distinctKinds.filter(
    (kind) =>
      KINDS_READ_ONLY_PREPARED.includes(kind) && (evidence[kind].prepared ?? []).length === 0,
  );
  if (unprepared.length > 0) {
    return { ready: false, reason: `${unprepared.join(" and ")} must be prepared first` };
  }
  return { ready: true, reason: `reads ${distinctKinds.join(", ")}` };
}

function lensStates(manifest, errors) {
  return Object.fromEntries(
    LENS_NAMES.map((lens) => [
      lens,
      errors.length > 0
        ? { ready: false, reason: "the manifest is not valid" }
        : lensState(manifest.lenses[lens], manifest.evidence),
    ]),
  );
}

function checkUnreadKinds(manifest) {
  const readKinds = new Set(LENS_NAMES.flatMap((lens) => manifest.lenses[lens]));
  return Object.keys(manifest.evidence)
    .filter((kind) => !readKinds.has(kind))
    .map((kind) => problem(`evidence.${kind}`, "no lens reads this kind"));
}

const request = JSON.parse(readFileSync(0, "utf8"));
const manifestPath = request.manifest ?? DEFAULT_MANIFEST;
const { manifest, errors: readErrors } = readManifest(
  join(request.workspace, manifestPath),
  manifestPath,
);
const errors = manifest === undefined ? readErrors : checkManifest(manifest, request.workspace);
const warnings = errors.length === 0 ? checkUnreadKinds(manifest) : [];
console.log(
  JSON.stringify({
    valid: errors.length === 0,
    errors,
    warnings,
    lenses: lensStates(manifest, errors),
  }),
);
