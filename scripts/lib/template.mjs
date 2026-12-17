import { parseDocument } from "yaml";

const FRONTMATTER_FENCE = "---";
const REQUIRED_KEYS = ["document", "ids"];
const ENTRY_KEYS = ["section", "diagram", "conflicts"];
const BOOLEAN_KEYS = ["diagram", "conflicts"];
const PREFIX_FORM = /^[A-Z]{2,4}$/;
const OPEN_CONFLICTS = "## Open conflicts";
const SOURCES = "## Sources";
const CLOSING_HEADINGS = [OPEN_CONFLICTS, SOURCES];
const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSING = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const SECOND_LEVEL_HEADING = /^##[ \t]+\S/;

function isMapping(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeYamlError(error) {
  return error.message.split("\n")[0].replace(/:$/, "");
}

function splitFrontmatter(lines) {
  if (lines[0] !== FRONTMATTER_FENCE) return { body: lines };
  const end = lines.indexOf(FRONTMATTER_FENCE, 1);
  if (end === -1) return { body: lines };
  return { source: lines.slice(1, end).join("\n"), body: lines.slice(end + 1) };
}

function readFrontmatter(source) {
  if (source === undefined) {
    return { problems: [`no YAML frontmatter between two ${FRONTMATTER_FENCE} lines`] };
  }
  const yaml = parseDocument(source);
  if (yaml.errors.length > 0) {
    const problems = yaml.errors.map((error) => `invalid YAML frontmatter: ${describeYamlError(error)}`);
    return { problems };
  }
  let frontmatter;
  try {
    frontmatter = yaml.toJS();
  } catch (error) {
    return { problems: [`invalid YAML frontmatter: ${describeYamlError(error)}`] };
  }
  if (!isMapping(frontmatter)) return { problems: ["frontmatter is not a mapping"] };
  return { frontmatter, problems: [] };
}

function opensFence(match) {
  return match !== null && !(match[1][0] === "`" && match[2].includes("`"));
}

function closesFence(line, fence) {
  const match = FENCE_CLOSING.exec(line);
  return match !== null && match[1][0] === fence[0] && match[1].length >= fence.length;
}

function secondLevelHeadings(body) {
  const headings = [];
  let fence;
  for (const line of body) {
    if (fence !== undefined) {
      if (closesFence(line, fence)) fence = undefined;
      continue;
    }
    const opening = FENCE_OPENING.exec(line);
    if (opensFence(opening)) fence = opening[1];
    else if (SECOND_LEVEL_HEADING.test(line)) headings.push(line.trimEnd());
  }
  return headings;
}

function readEntry(prefix, entry, headings) {
  const field = `ids.${prefix}`;
  const problems = [];
  if (!PREFIX_FORM.test(prefix)) {
    problems.push(`${field}: the prefix must be 2 to 4 capital letters`);
  }
  if (!isMapping(entry)) {
    problems.push(`${field}: must be a mapping`);
    return { problems };
  }
  for (const key of Object.keys(entry)) {
    if (!ENTRY_KEYS.includes(key)) problems.push(`${field}.${key}: unknown key`);
  }
  for (const key of BOOLEAN_KEYS) {
    if (Object.hasOwn(entry, key) && typeof entry[key] !== "boolean") {
      problems.push(`${field}.${key}: must be true or false`);
    }
  }
  const { section } = entry;
  if (typeof section !== "string") {
    problems.push(`${field}.section: must be the ## heading where the items are defined`);
  } else if (section === SOURCES) {
    problems.push(`${field}.section: must not be ${SOURCES}`);
  } else if (!headings.includes(section)) {
    problems.push(`${field}.section: ${section} is not a ## heading of the body`);
  }
  const value = {
    section: typeof section === "string" ? section : undefined,
    diagram: entry.diagram === true,
    conflicts: entry.conflicts === true,
  };
  return { problems, value };
}

function readIds(ids, headings) {
  const read = { ids: {}, problems: [] };
  for (const [prefix, entry] of Object.entries(ids)) {
    const { problems, value } = readEntry(prefix, entry, headings);
    read.problems.push(...problems);
    if (value !== undefined) read.ids[prefix] = value;
  }
  return read;
}

function checkConflicts(ids) {
  const entries = Object.entries(ids);
  const conflictPrefixes = entries.filter(([, entry]) => entry.conflicts).map(([prefix]) => prefix);
  const problems = [];
  if (conflictPrefixes.length !== 1) {
    problems.push(`ids: exactly one prefix must have conflicts: true, found ${conflictPrefixes.length}`);
  }
  for (const [prefix, entry] of entries) {
    if (entry.conflicts && entry.section !== OPEN_CONFLICTS) {
      problems.push(`ids.${prefix}.section: the conflicts prefix must name ${OPEN_CONFLICTS}`);
    }
    if (!entry.conflicts && entry.section === OPEN_CONFLICTS) {
      problems.push(`ids.${prefix}.section: only the conflicts prefix may name ${OPEN_CONFLICTS}`);
    }
  }
  return { problems, conflictPrefix: conflictPrefixes.length === 1 ? conflictPrefixes[0] : null };
}

function checkClosingHeadings(headings) {
  const lastTwo = headings.slice(-CLOSING_HEADINGS.length);
  const closes =
    lastTwo.length === CLOSING_HEADINGS.length &&
    lastTwo.every((heading, index) => heading === CLOSING_HEADINGS[index]);
  if (closes) return [];
  return [`the last two ## headings must be ${OPEN_CONFLICTS} and ${SOURCES}, in that order`];
}

function checkKeys(frontmatter) {
  const missing = REQUIRED_KEYS.filter((key) => !Object.hasOwn(frontmatter, key));
  const unknown = Object.keys(frontmatter).filter((key) => !REQUIRED_KEYS.includes(key));
  return [...missing.map((key) => `missing key ${key}`), ...unknown.map((key) => `unknown key ${key}`)];
}

function checkDocumentName(frontmatter, fileName) {
  if (!Object.hasOwn(frontmatter, "document")) return [];
  const expected = fileName.replace(/\.md$/, "");
  if (frontmatter.document === expected) return [];
  const found = JSON.stringify(frontmatter.document);
  return [`document: ${found} must equal the file name without .md, ${expected}`];
}

export function parseTemplate(text, fileName) {
  const { source, body } = splitFrontmatter(text.replace(/\r\n/g, "\n").split("\n"));
  const headings = secondLevelHeadings(body);
  const template = { document: null, ids: {}, conflictPrefix: null, headings };
  const { frontmatter, problems } = readFrontmatter(source);
  if (frontmatter === undefined) return { template, problems };
  problems.push(...checkKeys(frontmatter), ...checkDocumentName(frontmatter, fileName));
  if (typeof frontmatter.document === "string") template.document = frontmatter.document;
  if (Object.hasOwn(frontmatter, "ids") && !isMapping(frontmatter.ids)) {
    problems.push("ids: must be a mapping");
  } else if (Object.hasOwn(frontmatter, "ids")) {
    const read = readIds(frontmatter.ids, headings);
    const conflicts = checkConflicts(read.ids);
    template.ids = read.ids;
    template.conflictPrefix = conflicts.conflictPrefix;
    problems.push(...read.problems, ...conflicts.problems);
  }
  problems.push(...checkClosingHeadings(headings));
  return { template, problems };
}
