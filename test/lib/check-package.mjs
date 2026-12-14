import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "./frontmatter.mjs";

function listFiles(dir, pick) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(pick).sort();
}

function checkDeclaredPaths(root, manifest) {
  const declared = [
    ...(manifest.pi?.skills ?? []),
    ...(manifest.pi?.subagents?.agents ?? []),
  ];
  return declared
    .filter((path) => !existsSync(join(root, path)))
    .map((path) => `missing path ${path}`);
}

function checkFrontmatter(root, relativeFile) {
  const frontmatter = parseFrontmatter(readFileSync(join(root, relativeFile), "utf8"));
  if (!frontmatter) return [`${relativeFile}: no frontmatter`];
  const failures = [];
  if (!frontmatter.name) failures.push(`${relativeFile}: no name`);
  if (!frontmatter.description) failures.push(`${relativeFile}: no description`);
  return failures;
}

function resourceFiles(root) {
  const skillFiles = listFiles(join(root, "skills"), (entry) =>
    existsSync(join(root, "skills", entry, "SKILL.md")),
  ).map((entry) => `skills/${entry}/SKILL.md`);
  const agentFiles = listFiles(join(root, "agents"), (entry) => entry.endsWith(".md")).map(
    (entry) => `agents/${entry}`,
  );
  return [...skillFiles, ...agentFiles];
}

export function checkPackage(root) {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  return [
    ...checkDeclaredPaths(root, manifest),
    ...resourceFiles(root).flatMap((file) => checkFrontmatter(root, file)),
  ];
}
