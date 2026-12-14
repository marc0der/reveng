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

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const RUN_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const RUN_KEY_LITERAL = /\bruns\.run\(\s*(["'`])((?:(?!\1)[^\\])*)\1/g;

function compilesAsAsyncBody(source) {
  try {
    new AsyncFunction("args", "runs", source);
    return true;
  } catch {
    return false;
  }
}

function runKeys(source) {
  return [...source.matchAll(RUN_KEY_LITERAL)]
    .filter(([, quote, key]) => quote !== "`" || !key.includes("${"))
    .map(([, , key]) => key);
}

function checkWorkflowSource(file, source) {
  const failures = [];
  if (!compilesAsAsyncBody(source)) failures.push(`${file}: does not parse as an async function body`);
  if (/\basync\b/.test(source)) failures.push(`${file}: contains async`);
  if (source.includes("import(")) failures.push(`${file}: contains import(`);
  for (const key of runKeys(source)) {
    if (!RUN_KEY_PATTERN.test(key)) failures.push(`${file}: runs.run key ${key} does not match`);
  }
  return failures;
}

function checkWorkflows(root) {
  return listFiles(join(root, "workflows"), (entry) => entry.endsWith(".js")).flatMap((entry) => {
    const file = `workflows/${entry}`;
    return [
      ...checkPrefix(file, entry.replace(/\.js$/, "")),
      ...checkWorkflowSource(file, readFileSync(join(root, file), "utf8")),
    ];
  });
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
    ...checkWorkflows(root),
  ];
}
