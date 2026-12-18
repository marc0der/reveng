import { statSync } from "node:fs";

function statTests(path, test) {
  try {
    return test(statSync(path));
  } catch {
    return false;
  }
}

export function isFile(path) {
  return statTests(path, (stats) => stats.isFile());
}

export function isDirectory(path) {
  return statTests(path, (stats) => stats.isDirectory());
}
