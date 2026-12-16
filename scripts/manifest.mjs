import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { parseDocument } from "yaml";

const DEFAULT_MANIFEST = "reveng.yaml";
const TOP_LEVEL_KEYS = ["version", "focus", "standards", "evidence", "lenses", "outputs"];
const REQUIRED_KEYS = ["version", "evidence", "lenses", "outputs"];
const EVIDENCE_KINDS = [
  "screenshots",
  "transcripts",
  "documentation",
  "decisions",
  "application-source",
  "database-source",
];
const KIND_KEYS = ["paths", "prepared"];
const KINDS_READ_ONLY_PREPARED = ["screenshots", "transcripts"];
const LENS_NAMES = ["domain", "interaction", "application", "database"];
const OUTPUT_ENDINGS = { analyses: "/", prd: ".md", features: "/" };
const OUTPUT_KEYS = Object.keys(OUTPUT_ENDINGS);
const FILE_OUTPUT_KEY = "prd";
const SUPPORTED_VERSION = 1;
const GLOB_CHARACTER = /[*?]/;
const DIRECTORY_WILDCARD = "**";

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

function yamlProblem(field, error) {
  return problem(field, `invalid YAML: ${error.message.split("\n")[0].replace(/:$/, "")}`);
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
    return { errors: document.errors.map((error) => yamlProblem(field, error)) };
  }
  let manifest;
  try {
    manifest = document.toJS();
  } catch (error) {
    return { errors: [yamlProblem(field, error)] };
  }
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

function isDotName(name) {
  return name.startsWith(".");
}

function isVisibleName(name) {
  return !isDotName(name);
}

function filesAt(path, { entersName = isVisibleName, visitedPaths, ancestorRealPaths = [] } = {}) {
  try {
    const realPath = realpathSync(path);
    if (visitedPaths?.has(realPath) || ancestorRealPaths.includes(realPath)) return [];
    visitedPaths?.add(realPath);
    if (statSync(realPath).isFile()) return [path];
    const walkBelow = {
      entersName,
      visitedPaths,
      ancestorRealPaths: [...ancestorRealPaths, realPath],
    };
    return readdirSync(realPath)
      .filter(entersName)
      .flatMap((name) => filesAt(join(path, name), walkBelow));
  } catch {
    return [];
  }
}

const segmentMatchers = new Map();

function segmentMatcher(patternSegment) {
  if (!segmentMatchers.has(patternSegment)) {
    const source = [...patternSegment]
      .map((character) => {
        if (character === "*") return ".*";
        if (character === "?") return ".";
        return character.replace(/[\\^$.|+()[\]{}]/, "\\$&");
      })
      .join("");
    segmentMatchers.set(patternSegment, new RegExp(`^${source}$`, "su"));
  }
  return segmentMatchers.get(patternSegment);
}

function matchesName(patternSegment, name) {
  if (isDotName(name) && GLOB_CHARACTER.test(patternSegment[0])) return false;
  return segmentMatcher(patternSegment).test(name);
}

function matchSegments(patternSegments, pathSegments) {
  if (patternSegments.length === 0) return pathSegments.length === 0;
  const [head, ...rest] = patternSegments;
  if (head !== DIRECTORY_WILDCARD) {
    return (
      pathSegments.length > 0 &&
      matchesName(head, pathSegments[0]) &&
      matchSegments(rest, pathSegments.slice(1))
    );
  }
  if (rest.length === 0) return pathSegments.length > 0 && pathSegments.every(isVisibleName);
  for (let skipped = 0; skipped < pathSegments.length; skipped += 1) {
    if (matchSegments(rest, pathSegments.slice(skipped))) return true;
    if (isDotName(pathSegments[skipped])) return false;
  }
  return false;
}

function couldMatchBelow(patternSegments, directorySegments) {
  if (directorySegments.length === 0) return patternSegments.length > 0;
  if (patternSegments.length === 0) return false;
  const [head, ...rest] = patternSegments;
  if (head !== DIRECTORY_WILDCARD) {
    return (
      matchesName(head, directorySegments[0]) &&
      couldMatchBelow(rest, directorySegments.slice(1))
    );
  }
  if (rest.length === 0) return directorySegments.every(isVisibleName);
  const firstDotIndex = directorySegments.findIndex(isDotName);
  const reach = firstDotIndex === -1 ? directorySegments.length : firstDotIndex;
  for (let skipped = 0; skipped <= reach; skipped += 1) {
    if (couldMatchBelow(rest, directorySegments.slice(skipped))) return true;
  }
  return false;
}

function isEmptyEntry(entry) {
  return entry.replace(/\/$/, "") === "";
}

function patternSegmentsOf(entry) {
  const normalised = posix.normalize(entry.replace(/\/$/, ""));
  return normalised === "." ? [] : normalised.split("/");
}

function isGlob(patternSegments) {
  return patternSegments.some((segment) => GLOB_CHARACTER.test(segment));
}

function walkStart(workspace, patternSegments) {
  const wildcardIndex = patternSegments.findIndex((segment) => GLOB_CHARACTER.test(segment));
  const literalSegments =
    wildcardIndex === -1 ? patternSegments : patternSegments.slice(0, wildcardIndex);
  return join(workspace, ...literalSegments);
}

function selectGlobbedFiles(workspace, patternSegments) {
  const entersName = (name) =>
    isVisibleName(name) || patternSegments.some((segment) => matchesName(segment, name));
  return filesAt(walkStart(workspace, patternSegments), { entersName }).filter((path) =>
    matchSegments(patternSegments, relative(workspace, path).split(sep)),
  );
}

function selectFiles(workspace, entry) {
  if (isEmptyEntry(entry)) return [];
  const patternSegments = patternSegmentsOf(entry);
  return isGlob(patternSegments)
    ? selectGlobbedFiles(workspace, patternSegments)
    : filesAt(walkStart(workspace, patternSegments), { visitedPaths: new Set() });
}

function isInside(root, path) {
  const relation = relative(root, path);
  return relation !== ".." && !relation.startsWith(`..${sep}`);
}

function realPathOfNearestAncestor(path) {
  try {
    return realpathSync(path);
  } catch {
    return realPathOfNearestAncestor(dirname(path));
  }
}

function resolvesOutside(realRoot, path) {
  return !isInside(realRoot, realPathOfNearestAncestor(path));
}

function absolutePathMessage(entry) {
  return `${entry} is an absolute path`;
}

function leavesWorkspaceMessage(entry) {
  return `${entry} leaves the workspace`;
}

function containmentMessage(entry, startPath, realRoot) {
  if (isAbsolute(entry)) return absolutePathMessage(entry);
  if (resolvesOutside(realRoot, startPath)) return leavesWorkspaceMessage(entry);
  return undefined;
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

function selectionMessage(entry, workspace, realRoot) {
  const message = containmentMessage(
    entry,
    walkStart(workspace, patternSegmentsOf(entry)),
    realRoot,
  );
  if (message !== undefined) return message;
  const files = selectFiles(workspace, entry);
  if (files.some((file) => resolvesOutside(realRoot, file))) return leavesWorkspaceMessage(entry);
  return files.length === 0 ? `no file matches ${entry}` : undefined;
}

function checkSelections(evidence, workspace, realRoot) {
  return entryLists(evidence).flatMap(({ field, entries }) =>
    entries.flatMap((entry) => {
      const message = selectionMessage(entry, workspace, realRoot);
      return message === undefined ? [] : [problem(field, message)];
    }),
  );
}

function isExistingFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function placedEntries(manifest) {
  const standards = isStringList(manifest.standards)
    ? manifest.standards.map((entry) => ({ field: "standards", entry, mustBeFile: true }))
    : [];
  const outputs = isMapping(manifest.outputs)
    ? OUTPUT_KEYS.filter((key) => typeof manifest.outputs[key] === "string").map((key) => ({
        field: `outputs.${key}`,
        entry: manifest.outputs[key],
      }))
    : [];
  return [...standards, ...outputs];
}

function placementMessage({ entry, mustBeFile }, workspace, realRoot) {
  const path = join(workspace, entry);
  const message = containmentMessage(entry, path, realRoot);
  if (message !== undefined || !mustBeFile) return message;
  return isExistingFile(path) ? undefined : `${entry} is not an existing file`;
}

function checkPlacements(manifest, workspace, realRoot) {
  return placedEntries(manifest).flatMap((placed) => {
    const message = placementMessage(placed, workspace, realRoot);
    return message === undefined ? [] : [problem(placed.field, message)];
  });
}

function workspaceSegments(path, workspace) {
  if (isEmptyEntry(path) || isAbsolute(path)) return undefined;
  const resolvedPath = resolve(workspace, path);
  if (!isInside(workspace, resolvedPath)) return undefined;
  const relation = relative(workspace, resolvedPath);
  return relation === "" ? [] : relation.split(sep);
}

function entryPatterns(entry, workspace) {
  const segments = workspaceSegments(entry, workspace);
  if (segments === undefined) return [];
  return isGlob(segments) ? [segments] : [segments, [...segments, DIRECTORY_WILDCARD]];
}

function judgedOutputs(outputs, workspace) {
  if (!isMapping(outputs)) return [];
  return OUTPUT_KEYS.flatMap((key) => {
    const value = outputs[key];
    const wellShaped = typeof value === "string" && value.endsWith(OUTPUT_ENDINGS[key]);
    const segments = wellShaped ? workspaceSegments(value, workspace) : undefined;
    return segments === undefined ? [] : [{ key, segments }];
  });
}

function couldSelectOutput(patterns, { key, segments }) {
  const couldSelect = key === FILE_OUTPUT_KEY ? matchSegments : couldMatchBelow;
  return patterns.some((pattern) => couldSelect(pattern, segments));
}

function outputOverlapMessage(entry, outputKey) {
  return `${entry} could select a file that reveng writes to outputs.${outputKey}`;
}

function checkOutputOverlaps(manifest, workspace) {
  const outputs = judgedOutputs(manifest.outputs, workspace);
  return entryLists(manifest.evidence).flatMap(({ field, entries }) =>
    entries.flatMap((entry) => {
      const patterns = entryPatterns(entry, workspace);
      return outputs
        .filter((output) => couldSelectOutput(patterns, output))
        .map(({ key }) => problem(field, outputOverlapMessage(entry, key)));
    }),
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
  const realRoot = realpathSync(workspace);
  const errors = checkTopLevel(manifest);
  if (Object.hasOwn(manifest, "evidence")) {
    errors.push(...checkEvidence(manifest.evidence));
    errors.push(...checkSelections(manifest.evidence, workspace, realRoot));
  }
  if (Object.hasOwn(manifest, "lenses")) {
    errors.push(...checkLenses(manifest.lenses, manifest.evidence));
  }
  if (Object.hasOwn(manifest, "outputs")) errors.push(...checkOutputs(manifest.outputs));
  errors.push(...checkPlacements(manifest, workspace, realRoot));
  errors.push(...checkOutputOverlaps(manifest, workspace));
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

function distinctFileCount(workspace, entries) {
  const files = entries.flatMap((entry) => selectFiles(workspace, entry));
  return new Set(files.map((file) => realPathOfNearestAncestor(file))).size;
}

function fileCountText(count) {
  return `${count} ${count === 1 ? "file" : "files"}`;
}

function checkUnpreparedCounts(manifest, workspace) {
  return Object.keys(manifest.evidence)
    .filter((kind) => KINDS_READ_ONLY_PREPARED.includes(kind))
    .flatMap((kind) => {
      const { paths = [], prepared = [] } = manifest.evidence[kind];
      const rawCount = distinctFileCount(workspace, paths);
      const preparedCount = distinctFileCount(workspace, prepared);
      if (rawCount <= preparedCount) return [];
      const selected = `paths select ${fileCountText(rawCount)}`;
      const message = `${selected} but prepared selects ${fileCountText(preparedCount)}`;
      return [problem(`evidence.${kind}`, message)];
    });
}

function checkWarnings(manifest, workspace) {
  return [...checkUnreadKinds(manifest), ...checkUnpreparedCounts(manifest, workspace)];
}

const request = JSON.parse(readFileSync(0, "utf8"));
const manifestPath = request.manifest ?? DEFAULT_MANIFEST;
const { manifest, errors: readErrors } = readManifest(
  join(request.workspace, manifestPath),
  manifestPath,
);
const errors = manifest === undefined ? readErrors : checkManifest(manifest, request.workspace);
const warnings = errors.length === 0 ? checkWarnings(manifest, request.workspace) : [];
console.log(
  JSON.stringify({
    valid: errors.length === 0,
    errors,
    warnings,
    lenses: lensStates(manifest, errors),
  }),
);
