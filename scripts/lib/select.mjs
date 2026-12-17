import { readdirSync, realpathSync, statSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";

const GLOB_CHARACTER = /[*?]/;
export const DIRECTORY_WILDCARD = "**";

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

export function matchSegments(patternSegments, pathSegments) {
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

export function couldMatchBelow(patternSegments, directorySegments) {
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

export function isEmptyEntry(entry) {
  return entry.replace(/\/$/, "") === "";
}

export function patternSegmentsOf(entry) {
  const normalised = posix.normalize(entry.replace(/\/$/, ""));
  return normalised === "." ? [] : normalised.split("/");
}

export function isGlob(patternSegments) {
  return patternSegments.some((segment) => GLOB_CHARACTER.test(segment));
}

export function walkStart(workspace, patternSegments) {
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

export function selectFiles(workspace, entry) {
  if (isEmptyEntry(entry)) return [];
  const patternSegments = patternSegmentsOf(entry);
  return isGlob(patternSegments)
    ? selectGlobbedFiles(workspace, patternSegments)
    : filesAt(walkStart(workspace, patternSegments), { visitedPaths: new Set() });
}
