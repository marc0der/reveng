import { spawnSync } from "node:child_process";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Document, isScalar, isSeq, parse as parseYaml, visit } from "yaml";
import { fencedBlocks, scanLines, secondLevelHeadings, splitLines } from "./lib/markdown.mjs";
import { runManifestValidator } from "./lib/manifest-validator.mjs";
import { loadMermaidParser } from "./lib/mermaid.mjs";
import { selectFiles } from "./lib/select.mjs";
import { isDirectory, isFile } from "./lib/stat.mjs";
import { parseTemplate } from "./lib/template.mjs";

const MAXIMUM_LISTED_PROBLEMS = 100;
const MAXIMUM_MESSAGE_CHARACTERS = 300;
const MAXIMUM_OUTPUT_BYTES = 61_440;
const REQUIRED_STRING_FIELDS = ["workspace", "document", "template"];
const OPTIONAL_STRING_FIELDS = ["manifest", "promote", "package"];
const ABSOLUTE_PATH_FIELDS = new Set(["workspace", "template", "package"]);
const CITE_FORMS = ["kinds", "files"];
const DEFAULT_MANIFEST = "reveng.yaml";
const ATTEMPTS_DIRECTORY = ".attempts";
const DOCUMENT_EXTENSION = ".md";
const PREVIOUS_SUFFIX = `.previous${DOCUMENT_EXTENSION}`;
const PROBLEMS_SUFFIX = ".problems.json";
const PACKAGE_MANIFEST = "package.json";
const NO_REVISION = "none";
const REPOSITORY_ENVIRONMENT = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
];
const DUBIOUS_OWNERSHIP = "detected dubious ownership";
const UNTRANSLATED_LOCALE = "C";
const MAXIMUM_GIT_OUTPUT_BYTES = 256 * 1024 * 1024;
const STATUS_PREFIX_LENGTH = 3;
const SCRIPTS_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const NEWLINE_BYTE = 0x0a;
const LINE_COUNT_CHUNK_BYTES = 1024 * 1024;
const FRONTMATTER_FENCE = "---";
const PLACEHOLDER_MARKER = /\{\{|\}\}|<!--/g;
const OPEN_CONFLICTS_HEADING = "## Open conflicts";
const SOURCES_HEADING = "## Sources";
const NONE_FOUND = "None found.";
const ID_MENTION = /(?<![A-Za-z0-9])([A-Z]{2,4})-(\d{3})(?![A-Za-z0-9])/g;
const TABLE_ROW_ID = /^ {0,3}\|?[ \t]*([A-Z]{2,4})-(\d{3})[ \t]*(?:\||$)/;
const HEADING_ID = /^ {0,3}###[ \t]+([A-Z]{2,4})-(\d{3}):/;
const DELIMITER_ROW = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const CITATION_USE = /\[[^[\]]+\]\[([^[\]]+)\]/g;
const NOT_ESTABLISHED = "Not established";
const MERMAID_INFO = "mermaid";
const ITEM_END_HEADING = /^ {0,3}#{1,3}(?:[ \t]|$)/;
const MINIMUM_CONFLICT_CITATIONS = 2;
const SOURCE_DEFINITION = /^ {0,3}\[([^[\]]+)\]:[ \t]*(\S.*?)[ \t]*$/;
const LINE_ANCHOR = /^L(\d+)(?:-L(\d+))?$/;
const PATH_ESCAPE_CODES = "20|28|29|23|25";
const UNENCODED_PERCENT = new RegExp(`%(?!${PATH_ESCAPE_CODES})`);
const PATH_ESCAPE = new RegExp(`%(${PATH_ESCAPE_CODES})`, "g");
const LINE_ANCHOR_FORM = "#L<n> or #L<n>-L<m>";
const DEFINITION_FORM = "[id]: <path>#L<n>";
const EXTENSIONS_WITHOUT_ANCHOR = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".bmp",
  ".tif",
  ".tiff",
  ".webp",
  ".svg",
  ".emf",
  ".wmf",
  ".pdf",
  ".doc",
  ".docx",
  ".ppt",
  ".pptx",
  ".xls",
  ".xlsx",
  ".odt",
  ".odp",
  ".ods",
  ".vsd",
  ".vsdx",
]);

function isMapping(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value !== "";
}

function isAbsolutePath(value) {
  return isNonEmptyString(value) && isAbsolute(value);
}

function isStringList(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function requestProblem(message) {
  return { line: 0, check: "request", message };
}

function checkCite(cite) {
  if (cite === undefined) return ["cite: missing"];
  const keys = isMapping(cite) ? Object.keys(cite) : [];
  if (keys.length !== 1 || !CITE_FORMS.includes(keys[0])) {
    return ["cite: must be an object with only kinds or only files"];
  }
  if (!isStringList(cite[keys[0]])) return [`cite.${keys[0]}: must be a list of strings`];
  return [];
}

function stringFieldMessages(request, field) {
  const value = request[field];
  if (!isNonEmptyString(value)) return [`${field}: must be a non-empty string`];
  if (ABSOLUTE_PATH_FIELDS.has(field) && !isAbsolute(value)) return [`${field}: must be an absolute path`];
  return [];
}

function checkFields(request) {
  const messages = [];
  for (const field of REQUIRED_STRING_FIELDS) {
    if (request[field] === undefined) messages.push(`${field}: missing`);
    else messages.push(...stringFieldMessages(request, field));
  }
  messages.push(...checkCite(request.cite));
  for (const field of OPTIONAL_STRING_FIELDS) {
    if (request[field] !== undefined) messages.push(...stringFieldMessages(request, field));
  }
  if (request.promote !== undefined && request.package === undefined) {
    messages.push("package: required when promote is present");
  }
  return messages;
}

function readText(path, field) {
  try {
    return { text: readFileSync(path, "utf8"), messages: [] };
  } catch (error) {
    return { messages: [`${field}: cannot read ${path} (${error.code ?? error.message})`] };
  }
}

function readDocument(request) {
  if (!isAbsolutePath(request.workspace) || !isNonEmptyString(request.document)) {
    return { messages: [] };
  }
  return readText(resolve(request.workspace, request.document), "document");
}

function readTemplate(request) {
  if (!isAbsolutePath(request.template)) return { messages: [] };
  const read = readText(request.template, "template");
  if (read.text === undefined) return read;
  const { template, problems } = parseTemplate(read.text, basename(request.template));
  return { template, messages: problems.map((problem) => `template: ${problem}`) };
}

function evidenceOfKinds(request, manifestPath) {
  const validation = runManifestValidator(SCRIPTS_DIRECTORY, {
    workspace: request.workspace,
    manifest: manifestPath,
  });
  if (validation.failure !== undefined) return { messages: [`manifest: ${validation.failure}`] };
  const { errors } = validation.report;
  if (errors.length > 0) {
    return { messages: errors.map(({ field, message }) => `manifest: ${field}: ${message}`) };
  }
  const read = readText(join(request.workspace, manifestPath), "manifest");
  if (read.text === undefined) return read;
  const { evidence } = parseYaml(read.text);
  const unknownKinds = request.cite.kinds.filter((kind) => !Object.hasOwn(evidence, kind));
  if (unknownKinds.length > 0) {
    return {
      messages: unknownKinds.map(
        (kind) => `cite.kinds: unknown kind ${JSON.stringify(kind)}: evidence of ${manifestPath} does not define it`,
      ),
    };
  }
  const selections = request.cite.kinds.map((kind) => {
    const { paths = [], prepared = [] } = evidence[kind];
    const entries = prepared.length > 0 ? prepared : paths;
    const files = new Set(entries.flatMap((entry) => selectFiles(request.workspace, entry)));
    return { kind, entries, files };
  });
  return {
    messages: [],
    files: new Set(selections.flatMap(({ files }) => [...files])),
    inputs: Object.fromEntries(
      selections.map(({ kind, entries, files }) => [kind, { entries, files: files.size }]),
    ),
  };
}

function readEvidence(request) {
  const { cite, workspace, manifest = DEFAULT_MANIFEST } = request;
  if (checkCite(cite).length > 0 || !isAbsolutePath(workspace)) return { messages: [] };
  if (cite.files !== undefined) {
    return {
      messages: [],
      files: new Set(cite.files.map((file) => resolve(workspace, file))),
      inputs: { files: cite.files },
    };
  }
  if (!isNonEmptyString(manifest)) return { messages: [] };
  return evidenceOfKinds(request, manifest);
}

function readPackageVersion({ promote, package: packageRoot }) {
  if (!isNonEmptyString(promote) || !isAbsolutePath(packageRoot)) return { messages: [] };
  const path = join(packageRoot, PACKAGE_MANIFEST);
  const read = readText(path, "package");
  if (read.text === undefined) return read;
  let manifest;
  try {
    manifest = JSON.parse(read.text);
  } catch (error) {
    return { messages: [`package: ${path} is not valid JSON: ${error.message}`] };
  }
  if (!isNonEmptyString(manifest?.version)) return { messages: [`package: ${path} has no version`] };
  return { messages: [], version: manifest.version };
}

function citationTargets({ workspace, document, promote }, allowedFiles) {
  return {
    workspace,
    baseDirectory: dirname(resolve(workspace, promote ?? document)),
    allowedFiles,
  };
}

function parseRequest(input) {
  let request;
  try {
    request = JSON.parse(input);
  } catch (error) {
    return { problems: [requestProblem(`the request is not valid JSON: ${error.message}`)] };
  }
  if (!isMapping(request)) {
    return { problems: [requestProblem("the request must be a JSON object")] };
  }
  return { request, problems: [] };
}

function checkRequest(request, promotionMessages) {
  const document = readDocument(request);
  const template = readTemplate(request);
  const evidence = readEvidence(request);
  const packageVersion = readPackageVersion(request);
  const messages = [
    ...checkFields(request),
    ...promotionMessages,
    ...document.messages,
    ...template.messages,
    ...evidence.messages,
    ...packageVersion.messages,
  ];
  return {
    problems: messages.map(requestProblem),
    documentText: document.text,
    template: template.template,
    targets: messages.length === 0 ? citationTargets(request, evidence.files) : undefined,
    version: packageVersion.version,
    inputs: evidence.inputs,
  };
}

function documentProblem(check, line, message) {
  return { line, check, message };
}

function checkFrontmatter(lines) {
  if (lines[0].text.trimEnd() !== FRONTMATTER_FENCE) return [];
  const message = "the attempt starts with frontmatter; leave it out, promotion adds it";
  return [documentProblem("frontmatter", 1, message)];
}

function longestIncreasingPositions(values) {
  const lengths = [];
  const previous = [];
  values.forEach((value, index) => {
    lengths[index] = 1;
    previous[index] = -1;
    for (let before = 0; before < index; before += 1) {
      if (values[before] < value && lengths[before] + 1 > lengths[index]) {
        lengths[index] = lengths[before] + 1;
        previous[index] = before;
      }
    }
  });
  const positions = new Set();
  let position = lengths.indexOf(Math.max(...lengths));
  while (position !== -1) {
    positions.add(position);
    position = previous[position];
  }
  return positions;
}

function misplacedHeadings(headings, templateHeadings) {
  const templatePositions = headings.map((heading) => templateHeadings.indexOf(heading.text));
  const inOrder = longestIncreasingPositions(templatePositions);
  return headings.flatMap((heading, index) => {
    if (inOrder.has(index)) return [];
    const previous = templateHeadings[templatePositions[index] - 1];
    const place = previous === undefined ? "first" : `after ${JSON.stringify(previous)}`;
    const quoted = JSON.stringify(heading.text);
    const message = `misplaced heading ${quoted}: the template puts it ${place}`;
    return [documentProblem("heading", heading.line, message)];
  });
}

function checkHeadings(headings, templateHeadings) {
  const problems = [];
  const firstOccurrences = [];
  const seen = new Set();
  for (const heading of headings) {
    const quoted = JSON.stringify(heading.text);
    if (!templateHeadings.includes(heading.text)) {
      const message = `extra heading ${quoted}: the template has no such ## heading`;
      problems.push(documentProblem("heading", heading.line, message));
    } else if (seen.has(heading.text)) {
      const message = `repeated heading ${quoted}: write it once`;
      problems.push(documentProblem("heading", heading.line, message));
    } else {
      seen.add(heading.text);
      firstOccurrences.push(heading);
    }
  }
  for (const text of templateHeadings) {
    if (!seen.has(text)) {
      problems.push(documentProblem("heading", 0, `missing heading ${JSON.stringify(text)}`));
    }
  }
  problems.push(...misplacedHeadings(firstOccurrences, templateHeadings));
  return problems;
}

function sectionBody(lines, headings, index) {
  const next = headings[index + 1];
  return lines.slice(headings[index].line, next === undefined ? lines.length : next.line - 1);
}

function checkEmptySections(lines, headings) {
  return headings.flatMap((heading, index) => {
    const body = sectionBody(lines, headings, index);
    if (body.some((line) => line.text.trim() !== "")) return [];
    const quoted = JSON.stringify(heading.text);
    const message = `empty section ${quoted}: write its content, or None found. or Not established`;
    return [documentProblem("heading", heading.line, message)];
  });
}

function checkPlaceholders(lines) {
  return lines.flatMap(({ number, prose }) =>
    [...prose.matchAll(PLACEHOLDER_MARKER)].map((marker) => {
      const column = marker.index + 1;
      const message = `${JSON.stringify(marker[0])} at column ${column}: fill in or remove it`;
      return documentProblem("placeholder", number, message);
    }),
  );
}

function idProblem(line, message) {
  return documentProblem("id", line, message);
}

function sectionOfEachLine(lines, headings) {
  const headingTexts = new Map(headings.map(({ line, text }) => [line, text]));
  let current;
  return lines.map(({ number }) => {
    current = headingTexts.get(number) ?? current;
    return current;
  });
}

function unescapedPipeIndices(text) {
  const indices = [];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "\\") index += 1;
    else if (text[index] === "|") indices.push(index);
  }
  return indices;
}

function cellCount(text) {
  const trimmed = text.trim();
  const pipes = unescapedPipeIndices(trimmed);
  const leading = pipes[0] === 0 ? 1 : 0;
  const trailing = trimmed.length > 1 && pipes.at(-1) === trimmed.length - 1 ? 1 : 0;
  return pipes.length + 1 - leading - trailing;
}

function holdsTableCells(line) {
  return line !== undefined && line.fence === undefined && unescapedPipeIndices(line.text).length > 0;
}

function startsTable(header, delimiter) {
  return (
    holdsTableCells(header) &&
    holdsTableCells(delimiter) &&
    DELIMITER_ROW.test(delimiter.text) &&
    cellCount(header.text) === cellCount(delimiter.text)
  );
}

function tableBodyRows(lines) {
  const rows = [];
  let index = 0;
  while (index < lines.length) {
    if (startsTable(lines[index], lines[index + 1])) {
      index += 2;
      while (holdsTableCells(lines[index])) {
        rows.push(lines[index]);
        index += 1;
      }
    } else {
      index += 1;
    }
  }
  return rows;
}

function definitionIn(line, prefixes, bodyRowLines) {
  const row = bodyRowLines.has(line.number) ? TABLE_ROW_ID.exec(line.prose) : null;
  const match = row ?? HEADING_ID.exec(line.prose);
  if (match === null || !prefixes.has(match[1])) return undefined;
  const id = `${match[1]}-${match[2]}`;
  return {
    id,
    prefix: match[1],
    number: Number(match[2]),
    line: line.number,
    kind: row === null ? "heading" : "row",
  };
}

function collectDefinitions(lines, prefixes) {
  const bodyRowLines = new Set(tableBodyRows(lines).map(({ number }) => number));
  return lines.flatMap((line) => definitionIn(line, prefixes, bodyRowLines) ?? []);
}

function checkDefinitions(definitions, sections, declared) {
  const firstLines = new Map();
  const counts = new Map();
  return definitions.flatMap(({ id, prefix, number, line, kind }) => {
    const { section, diagram } = declared[prefix];
    const problems = [];
    if (sections[line - 1] !== section) {
      problems.push(idProblem(line, `${id} is defined outside ${JSON.stringify(section)}: define it there`));
    }
    if (firstLines.has(id)) {
      const message = `${id} is defined again: its first definition is on line ${firstLines.get(id)}`;
      problems.push(idProblem(line, message));
    } else {
      firstLines.set(id, line);
      const expected = (counts.get(prefix) ?? 0) + 1;
      counts.set(prefix, expected);
      if (number !== expected) {
        const next = `${prefix}-${String(expected).padStart(3, "0")}`;
        const message = `${id} should be ${next}: number each prefix from 001 in definition order, without gaps`;
        problems.push(idProblem(line, message));
      }
    }
    if (diagram && kind === "row") {
      const message = `${id} is defined in a table row: define each ${prefix} item with a ### heading`;
      problems.push(idProblem(line, message));
    }
    return problems;
  });
}

function isMermaidFence(line) {
  return line.fence?.info === MERMAID_INFO;
}

function referenceText(line) {
  return isMermaidFence(line) ? line.text : line.prose;
}

function checkReferences(lines, definitions, prefixes) {
  const defined = new Set(definitions.map(({ id }) => id));
  return lines.flatMap((line) =>
    [...referenceText(line).matchAll(ID_MENTION)]
      .filter((mention) => prefixes.has(mention[1]) && !defined.has(mention[0]))
      .map((mention) => {
        const message = `${mention[0]} is referenced but not defined: define it, or correct the reference`;
        return idProblem(line.number, message);
      }),
  );
}

function contentLines(section) {
  return section.filter((line) => line.text.trim() !== "");
}

function saysOnlyNoneFound(content) {
  return content.length === 1 && content[0].text.trim() === NONE_FOUND;
}

function checkConflictSection(heading, section, conflictPrefix) {
  const rows = tableBodyRows(section);
  if (rows.length > 0) {
    return rows
      .filter((row) => TABLE_ROW_ID.exec(row.prose)?.[1] !== conflictPrefix)
      .map((row) => {
        const message = `a row of ${JSON.stringify(heading.text)} does not start with a ${conflictPrefix} ID: give each conflict one`;
        return idProblem(row.number, message);
      });
  }
  const content = contentLines(section);
  if (content.length === 0 || saysOnlyNoneFound(content)) return [];
  const message = `${JSON.stringify(heading.text)} has no row: write only ${NONE_FOUND} when the document has no open conflict`;
  return [idProblem(heading.line, message)];
}

function sectionsNamed(lines, headings, text) {
  return headings.flatMap((heading, index) =>
    heading.text === text ? [{ heading, body: sectionBody(lines, headings, index) }] : [],
  );
}

function checkConflictSections(sections, conflictPrefix) {
  return sections.flatMap(({ heading, body }) => checkConflictSection(heading, body, conflictPrefix));
}

function checkIds(lines, headings, template, prefixes, definitions) {
  return [
    ...checkDefinitions(definitions, sectionOfEachLine(lines, headings), template.ids),
    ...checkReferences(lines, definitions, prefixes),
    ...checkConflictSections(sectionsNamed(lines, headings, OPEN_CONFLICTS_HEADING), template.conflictPrefix),
  ];
}

function citationProblem(line, message) {
  return documentProblem("citation", line, message);
}

function citationUses(line) {
  return [...line.prose.matchAll(CITATION_USE)].map((use) => ({ id: use[1], line: line.number }));
}

function citationCount(line) {
  return citationUses(line).length;
}

function citesOrAdmitsAbsence(lines) {
  return lines.some((line) => citationCount(line) > 0 || line.prose.includes(NOT_ESTABLISHED));
}

function itemLines(lines, { line, kind }) {
  if (kind === "row") return [lines[line - 1]];
  const following = lines.slice(line);
  const end = following.findIndex(
    (candidate) => candidate.fence === undefined && ITEM_END_HEADING.test(candidate.text),
  );
  return end === -1 ? following : following.slice(0, end);
}

function checkItemCitations(lines, definitions, conflictRowLines) {
  return definitions
    .filter(({ line }) => !conflictRowLines.has(line))
    .flatMap((definition) => {
      if (citesOrAdmitsAbsence(itemLines(lines, definition))) return [];
      const message = `${definition.id} has no citation: cite it with [label][id], or write ${NOT_ESTABLISHED}`;
      return [citationProblem(definition.line, message)];
    });
}

function checkConflictCitations(conflictRows) {
  return conflictRows.flatMap(({ heading, row }) => {
    const count = citationCount(row);
    if (count >= MINIMUM_CONFLICT_CITATIONS) return [];
    const message = `a row of ${JSON.stringify(heading.text)} holds ${count} of the ${MINIMUM_CONFLICT_CITATIONS} citations it needs: cite each claim`;
    return [citationProblem(row.number, message)];
  });
}

function sourceDefinitionIn(line) {
  const match = line.fence === undefined ? SOURCE_DEFINITION.exec(line.text) : null;
  if (match === null) return undefined;
  const anchorStart = match[2].indexOf("#");
  if (anchorStart === -1) return { id: match[1], line: line.number, path: match[2], anchor: undefined };
  return {
    id: match[1],
    line: line.number,
    path: match[2].slice(0, anchorStart),
    anchor: match[2].slice(anchorStart + 1),
  };
}

function checkSourceLines(sources) {
  return sources.flatMap(({ body }) => {
    const content = contentLines(body);
    if (saysOnlyNoneFound(content)) return [];
    return content
      .filter((line) => sourceDefinitionIn(line) === undefined)
      .map((line) => {
        const message = `this line of ${JSON.stringify(SOURCES_HEADING)} is no definition: write ${DEFINITION_FORM}, or only ${NONE_FOUND}`;
        return citationProblem(line.number, message);
      });
  });
}

function pathMessages({ id, path }) {
  const messages = [];
  if (path === "") messages.push(`[${id}] has no path: write ${DEFINITION_FORM}`);
  if (/\s/.test(path)) messages.push(`[${id}] has a space in its path: write it as %20`);
  if (/[()]/.test(path)) messages.push(`[${id}] has a parenthesis in its path: write ( as %28 and ) as %29`);
  if (UNENCODED_PERCENT.test(path)) {
    messages.push(`[${id}] has a % in its path that starts no %20, %28, %29, %23 or %25: write it as %25`);
  }
  return messages;
}

function anchorMessages({ id, path, anchor }) {
  const extension = extname(path).toLowerCase();
  if (EXTENSIONS_WITHOUT_ANCHOR.has(extension)) {
    return anchor === undefined ? [] : [`[${id}] cites a ${extension} file: leave out the line anchor`];
  }
  if (anchor === undefined) return [`[${id}] has no line anchor: write ${LINE_ANCHOR_FORM}`];
  const range = LINE_ANCHOR.exec(anchor);
  if (range === null) {
    return [`[${id}] has the line anchor ${JSON.stringify(`#${anchor}`)}: write ${LINE_ANCHOR_FORM}, and a # in the path as %23`];
  }
  if (BigInt(range[1]) === 0n) return [`[${id}] has the line anchor #${anchor}: lines start at L1`];
  if (range[2] !== undefined && BigInt(range[1]) > BigInt(range[2])) {
    return [`[${id}] has the line anchor #${anchor}: n must not be above m`];
  }
  return [];
}

function decodePath(path) {
  return path.replace(PATH_ESCAPE, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
}

function lineCountOf(file) {
  if (!isFile(file)) return undefined;
  let descriptor;
  try {
    descriptor = openSync(file, "r");
    const chunk = Buffer.alloc(LINE_COUNT_CHUNK_BYTES);
    let count = 0;
    let lastByte;
    for (let read = readSync(descriptor, chunk); read > 0; read = readSync(descriptor, chunk)) {
      const bytes = chunk.subarray(0, read);
      for (let at = bytes.indexOf(NEWLINE_BYTE); at !== -1; at = bytes.indexOf(NEWLINE_BYTE, at + 1)) {
        count += 1;
      }
      lastByte = bytes[read - 1];
    }
    const endsInsideLine = lastByte !== undefined && lastByte !== NEWLINE_BYTE;
    return endsInsideLine ? count + 1 : count;
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function lastCitedLine(path, anchor) {
  if (anchor === undefined || EXTENSIONS_WITHOUT_ANCHOR.has(extname(path).toLowerCase())) return undefined;
  const range = LINE_ANCHOR.exec(anchor);
  if (range === null) return undefined;
  const first = BigInt(range[1]);
  const last = BigInt(range[2] ?? range[1]);
  return first === 0n || first > last ? undefined : last;
}

function targetMessages({ id, path, anchor }, { workspace, baseDirectory, allowedFiles }) {
  if (path === "") return [];
  const file = resolve(baseDirectory, decodePath(path));
  const shown = relative(workspace, file);
  const lineCount = lineCountOf(file);
  if (lineCount === undefined) return [`[${id}] cites ${shown}, which is not a readable file`];
  const messages = [];
  const cited = lastCitedLine(path, anchor);
  if (cited !== undefined && cited > BigInt(lineCount)) {
    const lines = `${lineCount} ${lineCount === 1 ? "line" : "lines"}`;
    messages.push(`[${id}] cites line ${cited} of ${shown}, which has ${lines}`);
  }
  if (!allowedFiles.has(file)) {
    messages.push(`[${id}] cites ${shown}, which this request does not allow as evidence`);
  }
  return messages;
}

function checkSourceDefinitions(definitions, usedIds, targets) {
  const firstLines = new Map();
  return definitions.flatMap((definition) => {
    const { id, line } = definition;
    const messages = [
      ...pathMessages(definition),
      ...anchorMessages(definition),
      ...targetMessages(definition, targets),
    ];
    if (firstLines.has(id)) {
      messages.unshift(`[${id}] is defined again: its first definition is on line ${firstLines.get(id)}`);
    } else {
      firstLines.set(id, line);
      if (!usedIds.has(id)) messages.unshift(`[${id}] is defined but no [label][${id}] uses it: use it, or remove the definition`);
    }
    return messages.map((message) => citationProblem(line, message));
  });
}

function checkSources(lines, headings, targets) {
  const sources = sectionsNamed(lines, headings, SOURCES_HEADING);
  const definitions = sources.flatMap(({ body }) => body.flatMap((line) => sourceDefinitionIn(line) ?? []));
  const definitionLines = new Set(definitions.map(({ line }) => line));
  const uses = lines.filter(({ number }) => !definitionLines.has(number)).flatMap(citationUses);
  const definedIds = new Set(definitions.map(({ id }) => id));
  const usedIds = new Set(uses.map(({ id }) => id));
  const undefinedUses = uses
    .filter(({ id }) => !definedIds.has(id))
    .map(({ id, line }) => {
      const message = `[${id}] is cited but not defined: define it in ${JSON.stringify(SOURCES_HEADING)}, or correct the citation`;
      return citationProblem(line, message);
    });
  return [
    ...checkSourceLines(sources),
    ...checkSourceDefinitions(definitions, usedIds, targets),
    ...undefinedUses,
  ];
}

function checkCitations(lines, headings, definitions, targets) {
  const conflictRows = sectionsNamed(lines, headings, OPEN_CONFLICTS_HEADING).flatMap(({ heading, body }) =>
    tableBodyRows(body).map((row) => ({ heading, row })),
  );
  const conflictRowLines = new Set(conflictRows.map(({ row }) => row.number));
  return [
    ...checkItemCitations(lines, definitions, conflictRowLines),
    ...checkConflictCitations(conflictRows),
    ...checkSources(lines, headings, targets),
  ];
}

function mermaidProblem(line, message) {
  return documentProblem("mermaid", line, message);
}

function checkItemDiagrams(lines, template, definitions) {
  return definitions
    .filter(({ prefix, kind }) => kind === "heading" && template.ids[prefix].diagram)
    .filter((definition) => !itemLines(lines, definition).some(isMermaidFence))
    .map(({ id, line }) => {
      const message = `${id} has no diagram: add a fenced block with the info string ${MERMAID_INFO} below its heading`;
      return mermaidProblem(line, message);
    });
}

async function checkDiagramSyntax(blocks) {
  if (blocks.length === 0) return [];
  const { parse } = await loadMermaidParser(import.meta.url);
  const problems = [];
  for (const { line, content } of blocks) {
    try {
      await parse(content.map(({ text }) => text).join("\n"));
    } catch (error) {
      problems.push(mermaidProblem(line, `this ${MERMAID_INFO} block does not parse: ${error.message}`));
    }
  }
  return problems;
}

async function checkDocument(documentText, template, targets) {
  const lines = scanLines(splitLines(documentText));
  const headings = secondLevelHeadings(lines);
  const prefixes = new Set(Object.keys(template.ids));
  const definitions = collectDefinitions(lines, prefixes);
  const diagramBlocks = fencedBlocks(lines).filter(({ info }) => info === MERMAID_INFO);
  return [
    ...checkFrontmatter(lines),
    ...checkHeadings(headings, template.headings),
    ...checkEmptySections(lines, headings),
    ...checkPlaceholders(lines),
    ...checkIds(lines, headings, template, prefixes, definitions),
    ...checkCitations(lines, headings, definitions, targets),
    ...checkItemDiagrams(lines, template, definitions),
    ...(await checkDiagramSyntax(diagramBlocks)),
  ];
}

function cutMessage(message) {
  const characters = Array.from(message);
  if (characters.length <= MAXIMUM_MESSAGE_CHARACTERS) return message;
  return characters.slice(0, MAXIMUM_MESSAGE_CHARACTERS).join("");
}

function orderProblems(problems) {
  return problems
    .map((problem) => ({ ...problem, message: cutMessage(problem.message) }))
    .sort((first, second) => first.line - second.line);
}

function renderResult(orderedProblems, promoted) {
  const verdict = orderedProblems.length === 0 ? "ok" : "blocked";
  let listed = Math.min(orderedProblems.length, MAXIMUM_LISTED_PROBLEMS);
  for (;;) {
    const line = `${JSON.stringify({
      verdict,
      problems: orderedProblems.slice(0, listed),
      omitted: orderedProblems.length - listed,
      promoted,
    })}\n`;
    if (listed === 0 || Buffer.byteLength(line) <= MAXIMUM_OUTPUT_BYTES) return line;
    listed -= 1;
  }
}

function promotePathOf({ workspace, promote }) {
  if (!isAbsolutePath(workspace) || !isNonEmptyString(promote)) return undefined;
  return resolve(workspace, promote);
}

function previousPathOf(promotePath) {
  return join(dirname(promotePath), ATTEMPTS_DIRECTORY, `${basename(promotePath, DOCUMENT_EXTENSION)}${PREVIOUS_SUFFIX}`);
}

function setAsidePreviousDocument(promotePath) {
  if (!isFile(promotePath)) return;
  const previousPath = previousPathOf(promotePath);
  mkdirSync(dirname(previousPath), { recursive: true });
  renameSync(promotePath, previousPath);
}

// A rename replaces a symlink itself, so only the directories of a moved path are resolved.
function pathWithRealDirectory(path) {
  return join(realPathOr(dirname(path), dirname(path)), basename(path));
}

function moveMessages({ workspace, document }, promotePath) {
  if (promotePath === undefined || !isNonEmptyString(document)) return [];
  const documentPath = resolve(workspace, document);
  const checkedFile = realPathOr(documentPath, documentPath);
  const movedPaths = [promotePath, previousPathOf(promotePath)].map(pathWithRealDirectory);
  return movedPaths.includes(checkedFile) ? ["promote: the move would change the document"] : [];
}

function writeProblemsFile({ workspace, document, promote }, orderedProblems) {
  if (!isAbsolutePath(workspace) || ![document, promote].every(isNonEmptyString)) return;
  const file = `${resolve(workspace, document)}${PROBLEMS_SUFFIX}`;
  if (!isDirectory(dirname(file))) return;
  writeFileSync(file, `${JSON.stringify(orderedProblems, null, 2)}\n`);
}

function provenanceBlock(fields) {
  const yamlDocument = new Document({ reveng: fields });
  visit(yamlDocument, {
    Map(_, map) {
      if (map.items.every(({ value }) => isScalar(value) || isSeq(value))) map.flow = true;
    },
  });
  return `${FRONTMATTER_FENCE}\n${yamlDocument.toString({ lineWidth: 0 })}${FRONTMATTER_FENCE}\n`;
}

function runGit(directory, args) {
  const environment = { ...process.env };
  for (const name of REPOSITORY_ENVIRONMENT) delete environment[name];
  environment.LC_ALL = UNTRANSLATED_LOCALE;
  const result = spawnSync("git", ["-C", directory, "--no-optional-locks", ...args], {
    encoding: "utf8",
    env: environment,
    maxBuffer: MAXIMUM_GIT_OUTPUT_BYTES,
  });
  const succeeded = result.error === undefined && result.status === 0;
  return succeeded ? { stdout: result.stdout } : { stderr: result.stderr ?? "" };
}

function pathsGitListsAsChanged(workspace) {
  const toplevel = runGit(workspace, ["rev-parse", "--show-toplevel"]).stdout?.replace(/\n$/, "");
  const status = runGit(workspace, [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--ignored=matching",
    "--no-renames",
  ]).stdout;
  if (toplevel === undefined || status === undefined) return undefined;
  return new Set(
    status
      .split("\0")
      .filter((entry) => entry !== "")
      .map((entry) => resolve(toplevel, entry.slice(STATUS_PREFIX_LENGTH))),
  );
}

function isEqualOrBelowAny(file, directoriesAndFiles) {
  for (let path = file; ; path = dirname(path)) {
    if (directoriesAndFiles.has(path)) return true;
    if (dirname(path) === path) return false;
  }
}

function anyAllowedFileChanged({ workspace, allowedFiles }) {
  const changed = pathsGitListsAsChanged(workspace);
  if (changed === undefined) return true;
  const realWorkspace = realpathSync(workspace);
  return [...allowedFiles].some((file) => {
    const pathAsWritten = resolve(realWorkspace, relative(workspace, file));
    return [pathAsWritten, realPathOr(file, pathAsWritten)].some((path) => isEqualOrBelowAny(path, changed));
  });
}

function realPathOr(file, fallback) {
  try {
    return realpathSync(file);
  } catch {
    return fallback;
  }
}

function gitState(targets) {
  const revision = runGit(targets.workspace, ["rev-parse", "--verify", "HEAD"]).stdout?.trim();
  if (revision !== undefined) return { revision, dirty: anyAllowedFileChanged(targets) };
  const insideWorkTree = runGit(targets.workspace, ["rev-parse", "--is-inside-work-tree"]);
  const refusedAsDubious = insideWorkTree.stderr?.includes(DUBIOUS_OWNERSHIP) === true;
  return { revision: NO_REVISION, dirty: insideWorkTree.stdout?.trim() === "true" || refusedAsDubious };
}

function writePromotedDocument(promotePath, checked) {
  const { revision, dirty } = gitState(checked.targets);
  const provenance = provenanceBlock({
    document: checked.template.document,
    version: checked.version,
    revision,
    dirty,
    generated: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    inputs: checked.inputs,
  });
  mkdirSync(dirname(promotePath), { recursive: true });
  writeFileSync(promotePath, `${provenance}${checked.documentText}`);
}

async function main() {
  const parsed = parseRequest(readFileSync(0, "utf8"));
  const { request } = parsed;
  const promotePath = request === undefined ? undefined : promotePathOf(request);
  const promotionMessages = request === undefined ? [] : moveMessages(request, promotePath);
  if (promotePath !== undefined && promotionMessages.length === 0) setAsidePreviousDocument(promotePath);
  const checked = request === undefined ? parsed : checkRequest(request, promotionMessages);
  const problems =
    checked.problems.length > 0
      ? checked.problems
      : await checkDocument(checked.documentText, checked.template, checked.targets);
  const orderedProblems = orderProblems(problems);
  if (request !== undefined) writeProblemsFile(request, orderedProblems);
  const passes = orderedProblems.length === 0 && promotePath !== undefined;
  if (passes) writePromotedDocument(promotePath, checked);
  process.stdout.write(renderResult(orderedProblems, passes ? request.promote : null));
}

await main();
