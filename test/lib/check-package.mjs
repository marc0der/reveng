import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseTemplate } from "../../scripts/lib/template.mjs";
import { createFakePi } from "./fake-pi.mjs";
import { parseFrontmatter } from "./frontmatter.mjs";
import { compileWorkflow } from "./workflow.mjs";

function listFiles(dir, pick) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(pick).sort();
}

function listFilesRecursive(root, dir, pick) {
  const path = join(root, dir);
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return listFilesRecursive(root, file, pick);
      return entry.isFile() && pick(entry.name) ? [file] : [];
    });
}

function workflowFiles(root) {
  return listFilesRecursive(root, "workflows", (name) => name.endsWith(".js"));
}

function checkDeclaredPaths(root, manifest) {
  const declared = [
    ...(manifest.pi?.extensions ?? []),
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

const RELATIVE_OR_ABSOLUTE_PATH = /^(\/|\.\/|\.\.\/)/;
const SCRIPT_FILE = /\.(js|mjs|cjs)$/;

function checkRunner(file, runnerText) {
  if (runnerText === undefined) return [];
  let runner;
  try {
    runner = JSON.parse(runnerText);
  } catch {
    return [`${file}: runner is not JSON`];
  }
  const { command, args } = runner ?? {};
  return [command, ...(Array.isArray(args) ? args : [])]
    .filter((value) => typeof value === "string")
    .filter((value) => RELATIVE_OR_ABSOLUTE_PATH.test(value) || SCRIPT_FILE.test(value))
    .map((value) => `${file}: runner holds path ${value}`);
}

function checkFrontmatter(root, resource) {
  const { file, directory, isAgent } = resource;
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
  if (isAgent) failures.push(...checkRunner(file, frontmatter.runner));
  return failures;
}

const RUN_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const RUN_KEY_LITERAL = /\bruns\.run\(\s*(["'`])((?:(?!\1)[^\\])*)\1/g;

function compilesAsAsyncBody(source) {
  try {
    compileWorkflow(source);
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
  return workflowFiles(root).flatMap((file) => [
    ...checkPrefix(file, basename(file, ".js")),
    ...checkWorkflowSource(file, readFileSync(join(root, file), "utf8")),
  ]);
}

const STATIC_IMPORT = /^[ \t]*(?:import|export)\b(?:[^"'`;]*?\bfrom)?\s*(["'])([^"'\n]+)\1/gm;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g;

function staticImports(source) {
  return capturedGroups(source, STATIC_IMPORT, 2);
}

function dynamicImports(source) {
  return capturedGroups(source, DYNAMIC_IMPORT, 2);
}

function packageName(specifier) {
  const segments = specifier.split("/");
  return segments.slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
}

function packageNames(specifiers) {
  const names = specifiers
    .filter((specifier) => !RELATIVE_OR_ABSOLUTE_PATH.test(specifier) && !isBuiltin(specifier))
    .map(packageName);
  return [...new Set(names)];
}

function importedPackages(source) {
  return packageNames([...staticImports(source), ...dynamicImports(source)]);
}

function checkScripts(root, dependencies) {
  return listFiles(join(root, "scripts"), (entry) => SCRIPT_FILE.test(entry)).flatMap((entry) => {
    const file = `scripts/${entry}`;
    if (!entry.endsWith(".mjs")) return [`${file}: is not an .mjs ES module`];
    const { status } = spawnSync(process.execPath, ["--check", join(root, file)]);
    if (status !== 0) return [`${file}: does not parse as an ES module`];
    return importedPackages(readFileSync(join(root, file), "utf8"))
      .filter((name) => !dependencies.includes(name))
      .map((name) => `${file}: imports ${name}, which is not in dependencies`);
  });
}

function checkExtensionImports(root, dependencies) {
  return listFilesRecursive(root, "extensions", (name) => SCRIPT_FILE.test(name)).flatMap((file) =>
    packageNames(staticImports(readFileSync(join(root, file), "utf8")))
      .filter((name) => dependencies.includes(name))
      .map((name) => `${file}: imports ${name} at load time`),
  );
}

function resourceFiles(root) {
  const skillFiles = listFilesRecursive(root, "skills", (name) => name === "SKILL.md")
    .filter((file) => dirname(file) !== "skills")
    .map((file) => ({ file, directory: basename(dirname(file)) }));
  const agentFiles = listFilesRecursive(
    root,
    "agents",
    (name) => name.endsWith(".md") && !name.endsWith(".chain.md"),
  ).map((file) => ({ file, isAgent: true }));
  return [...skillFiles, ...agentFiles];
}

const AGENT_PROPERTY = /\bagent\s*:\s*(["'`])([^"'`]*)\1/g;
const SCRIPT_LITERAL = /(["'`])([^"'`\n]*\.(?:js|mjs|cjs))\1/g;

function capturedGroups(source, pattern, group) {
  return [...source.matchAll(pattern)].map((match) => match[group]);
}

function agentNames(root) {
  return resourceFiles(root)
    .filter((resource) => resource.isAgent)
    .map((resource) => parseFrontmatter(readFileSync(join(root, resource.file), "utf8"))?.name);
}

function checkWorkflowReferences(root) {
  const knownAgents = agentNames(root);
  return workflowFiles(root).flatMap((file) => {
    const source = readFileSync(join(root, file), "utf8");
    const unknownAgents = capturedGroups(source, AGENT_PROPERTY, 2).filter(
      (agent) => !knownAgents.includes(agent),
    );
    const missingScripts = capturedGroups(source, SCRIPT_LITERAL, 2)
      .map((literal) => basename(literal))
      .filter((script) => !existsSync(join(root, "scripts", script)));
    return [
      ...unknownAgents.map((agent) => `${file}: names unknown agent ${agent}`),
      ...missingScripts.map((script) => `${file}: names missing script ${script}`),
    ];
  });
}

async function extensionFailures(root) {
  const load = (file) => import(pathToFileURL(join(root, "extensions", file)).href);
  const pi = createFakePi();
  (await load("index.js")).default(pi);
  const { STAGES } = await load("stages.js");
  const { RESULT_ENTRY_TYPE } = await load("report.js");
  const unprefixedCommands = [...pi.commands.keys()]
    .filter((command) => !command.startsWith(PREFIX))
    .map((command) => `extensions/index.js: command ${command} lacks ${PREFIX} prefix`);
  const missingWorkflows = STAGES.filter(
    (stage) => !existsSync(join(root, "workflows", stage.workflow)),
  ).map(
    (stage) => `extensions/stages.js: command ${stage.command} names missing workflow ${stage.workflow}`,
  );
  const missingRenderer = pi.renderers.has(RESULT_ENTRY_TYPE)
    ? []
    : [`extensions/index.js: no entry renderer for ${RESULT_ENTRY_TYPE}`];
  return [...unprefixedCommands, ...missingWorkflows, ...missingRenderer];
}

// Node caches modules by URL, so check each root once per process.
export async function checkExtension(root) {
  try {
    return await extensionFailures(root);
  } catch (error) {
    return [`extensions: cannot be loaded: ${error.message.split("\n")[0]}`];
  }
}

const EVIDENCE_RULES = "references/evidence-rules.md";
const EVIDENCE_RULES_HEADINGS = [
  "## 1. Evidence",
  "## 2. Claims",
  "## 3. Ranking",
  "## 4. Rules per kind",
  "## 5. Conflicts",
  "## 6. Citations",
];
const OUTPUT_RULES = "references/output-rules.md";
const OUTPUT_RULES_HEADINGS = [
  "## 1. Template",
  "## 2. IDs",
  "## 3. Citations",
  "## 4. Open conflicts",
  "## 5. Diagrams",
  "## 6. Corrections",
];
const RANKING_HEADING = "## 3. Ranking";
const RANKED_KINDS = [
  "screenshots",
  "transcripts",
  "documentation",
  "decisions",
  "application-source",
  "database-source",
];

function rankingLines(lines) {
  const start = lines.indexOf(RANKING_HEADING);
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return end === -1 ? rest : rest.slice(0, end);
}

function readRulesLines(root, file) {
  const path = join(root, file);
  if (!existsSync(path)) return undefined;
  return readFileSync(path, "utf8").split("\n").map((line) => line.trimEnd());
}

function missingHeadingProblems(file, lines, headings) {
  return headings
    .filter((heading) => !lines.includes(heading))
    .map((heading) => `${file}: no heading ${heading}`);
}

function checkEvidenceRules(root) {
  const lines = readRulesLines(root, EVIDENCE_RULES);
  if (lines === undefined) return [`${EVIDENCE_RULES}: missing`];
  const missingHeadings = missingHeadingProblems(EVIDENCE_RULES, lines, EVIDENCE_RULES_HEADINGS);
  const ranking = rankingLines(lines)?.join("\n");
  const unrankedKinds =
    ranking === undefined
      ? []
      : RANKED_KINDS.filter((kind) => !ranking.includes(`\`${kind}\``)).map(
          (kind) => `${EVIDENCE_RULES}: ranking does not name ${kind}`,
        );
  return [...missingHeadings, ...unrankedKinds];
}

function checkOutputRules(root) {
  const lines = readRulesLines(root, OUTPUT_RULES);
  if (lines === undefined) return [`${OUTPUT_RULES}: missing`];
  return missingHeadingProblems(OUTPUT_RULES, lines, OUTPUT_RULES_HEADINGS);
}

const TEMPLATES = "templates";
const TEMPLATES_README = `${TEMPLATES}/README.md`;

function isTemplateFile(file) {
  return dirname(file) === TEMPLATES && file.endsWith(".md");
}

function checkTemplates(root) {
  const files = listFilesRecursive(root, TEMPLATES, () => true).filter((file) => file !== TEMPLATES_README);
  const firstDeclarer = new Map();
  const failures = [];
  for (const file of files) {
    if (!isTemplateFile(file)) {
      failures.push(`${file}: neither README.md nor a template`);
      continue;
    }
    const { template, problems } = parseTemplate(readFileSync(join(root, file), "utf8"), basename(file));
    failures.push(...problems.map((problem) => `${file}: ${problem}`));
    for (const prefix of Object.keys(template.ids)) {
      if (firstDeclarer.has(prefix)) {
        failures.push(`${file}: prefix ${prefix} is also declared by ${firstDeclarer.get(prefix)}`);
      } else {
        firstDeclarer.set(prefix, file);
      }
    }
  }
  return failures;
}

export function checkPackage(root) {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const dependencies = Object.keys(manifest.dependencies ?? {});
  return [
    ...checkDeclaredPaths(root, manifest),
    ...resourceFiles(root).flatMap((resource) => checkFrontmatter(root, resource)),
    ...checkWorkflows(root),
    ...checkScripts(root, dependencies),
    ...checkExtensionImports(root, dependencies),
    ...checkWorkflowReferences(root),
    ...checkEvidenceRules(root),
    ...checkOutputRules(root),
    ...checkTemplates(root),
  ];
}
