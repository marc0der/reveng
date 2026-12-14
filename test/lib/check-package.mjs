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

const PREFIX = "reveng-";

function checkPrefix(file, name) {
  return name.startsWith(PREFIX) ? [] : [`${file}: name ${name} lacks ${PREFIX} prefix`];
}

function checkFrontmatter(root, resource) {
  const { file, directory } = resource;
  const frontmatter = parseFrontmatter(readFileSync(join(root, file), "utf8"));
  if (!frontmatter) return [`${file}: no frontmatter`];
  const failures = [];
  if (!frontmatter.name) failures.push(`${file}: no name`);
  else {
    failures.push(...checkPrefix(file, frontmatter.name));
    if (directory && frontmatter.name !== directory) {
      failures.push(`${file}: name ${frontmatter.name} differs from directory ${directory}`);
    }
  }
  if (!frontmatter.description) failures.push(`${file}: no description`);
  return failures;
}

function checkWorkflowNames(root) {
  return listFiles(join(root, "workflows"), (entry) => entry.endsWith(".js")).flatMap((entry) =>
    checkPrefix(`workflows/${entry}`, entry.replace(/\.js$/, "")),
  );
}

function resourceFiles(root) {
  const skillFiles = listFiles(join(root, "skills"), (entry) =>
    existsSync(join(root, "skills", entry, "SKILL.md")),
  ).map((entry) => ({ file: `skills/${entry}/SKILL.md`, directory: entry }));
  const agentFiles = listFiles(join(root, "agents"), (entry) => entry.endsWith(".md")).map(
    (entry) => ({ file: `agents/${entry}` }),
  );
  return [...skillFiles, ...agentFiles];
}

export function checkPackage(root) {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  return [
    ...checkDeclaredPaths(root, manifest),
    ...resourceFiles(root).flatMap((resource) => checkFrontmatter(root, resource)),
    ...checkWorkflowNames(root),
  ];
}
