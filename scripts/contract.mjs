import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { scanLines, secondLevelHeadings, splitLines } from "./lib/markdown.mjs";
import { parseTemplate } from "./lib/template.mjs";

const MAXIMUM_LISTED_PROBLEMS = 100;
const MAXIMUM_MESSAGE_CHARACTERS = 300;
const MAXIMUM_OUTPUT_BYTES = 61_440;
const REQUIRED_STRING_FIELDS = ["workspace", "document", "template"];
const OPTIONAL_STRING_FIELDS = ["manifest", "promote", "package"];
const CITE_FORMS = ["kinds", "files"];
const FRONTMATTER_FENCE = "---";
const PLACEHOLDER_MARKER = /\{\{|\}\}|<!--/g;
const OPEN_CONFLICTS_HEADING = "## Open conflicts";
const NO_CONFLICTS = "None found.";
const ID_MENTION = /(?<![A-Za-z0-9])([A-Z]{2,4})-(\d{3})(?![A-Za-z0-9])/g;
const TABLE_ROW = /^ {0,3}\|/;
const TABLE_ROW_ID = /^ {0,3}\|[ \t]*([A-Z]{2,4})-(\d{3})[ \t]*(?:\||$)/;
const HEADING_ID = /^ {0,3}###[ \t]+([A-Z]{2,4})-(\d{3}):/;
const DELIMITER_ROW = /^ {0,3}\|[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const CITATION_USE = /\[[^[\]]+\]\[[^[\]]+\]/g;
const NOT_ESTABLISHED = "Not established";
const ITEM_END_HEADING = /^ {0,3}#{1,3}(?:[ \t]|$)/;
const MINIMUM_CONFLICT_CITATIONS = 2;

function isMapping(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value !== "";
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

function checkFields(request) {
  const messages = [];
  for (const field of REQUIRED_STRING_FIELDS) {
    if (request[field] === undefined) messages.push(`${field}: missing`);
    else if (!isNonEmptyString(request[field])) messages.push(`${field}: must be a non-empty string`);
  }
  messages.push(...checkCite(request.cite));
  for (const field of OPTIONAL_STRING_FIELDS) {
    if (request[field] !== undefined && !isNonEmptyString(request[field])) {
      messages.push(`${field}: must be a non-empty string`);
    }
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
  if (!isNonEmptyString(request.workspace) || !isNonEmptyString(request.document)) {
    return { messages: [] };
  }
  return readText(resolve(request.workspace, request.document), "document");
}

function readTemplate(request) {
  if (!isNonEmptyString(request.template)) return { messages: [] };
  const read = readText(request.template, "template");
  if (read.text === undefined) return read;
  const { template, problems } = parseTemplate(read.text, basename(request.template));
  return { template, messages: problems.map((problem) => `template: ${problem}`) };
}

function checkRequest(input) {
  let request;
  try {
    request = JSON.parse(input);
  } catch (error) {
    return { problems: [requestProblem(`the request is not valid JSON: ${error.message}`)] };
  }
  if (!isMapping(request)) {
    return { problems: [requestProblem("the request must be a JSON object")] };
  }
  const document = readDocument(request);
  const template = readTemplate(request);
  const messages = [...checkFields(request), ...document.messages, ...template.messages];
  return {
    problems: messages.map(requestProblem),
    documentText: document.text,
    template: template.template,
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

function definitionIn(line, prefixes) {
  const row = TABLE_ROW_ID.exec(line.prose);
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
  return lines.flatMap((line) => definitionIn(line, prefixes) ?? []);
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

function referenceText(line) {
  return line.fence?.info === "mermaid" ? line.text : line.prose;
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

function isDelimiterRow(line) {
  return line !== undefined && DELIMITER_ROW.test(line.prose);
}

function isTableRow(line) {
  return line !== undefined && TABLE_ROW.test(line.prose);
}

function bodyRows(section) {
  return section.filter((line, index) => {
    if (!isTableRow(line)) return false;
    const isHeader = isDelimiterRow(section[index + 1]);
    const isDelimiter = isDelimiterRow(line) && isTableRow(section[index - 1]);
    return !isHeader && !isDelimiter;
  });
}

function checkConflictSection(heading, section, conflictPrefix) {
  const rows = bodyRows(section);
  if (rows.length > 0) {
    return rows
      .filter((row) => TABLE_ROW_ID.exec(row.prose)?.[1] !== conflictPrefix)
      .map((row) => {
        const message = `a row of ${JSON.stringify(heading.text)} does not start with a ${conflictPrefix} ID: give each conflict one`;
        return idProblem(row.number, message);
      });
  }
  const content = section.filter((line) => line.text.trim() !== "");
  if (content.length === 0 || (content.length === 1 && content[0].text.trim() === NO_CONFLICTS)) return [];
  const message = `${JSON.stringify(heading.text)} has no row: write only ${NO_CONFLICTS} when the document has no open conflict`;
  return [idProblem(heading.line, message)];
}

function openConflictSections(lines, headings) {
  return headings.flatMap((heading, index) =>
    heading.text === OPEN_CONFLICTS_HEADING
      ? [{ heading, body: sectionBody(lines, headings, index) }]
      : [],
  );
}

function checkConflictSections(sections, conflictPrefix) {
  return sections.flatMap(({ heading, body }) => checkConflictSection(heading, body, conflictPrefix));
}

function checkIds(lines, headings, template, prefixes, definitions) {
  return [
    ...checkDefinitions(definitions, sectionOfEachLine(lines, headings), template.ids),
    ...checkReferences(lines, definitions, prefixes),
    ...checkConflictSections(openConflictSections(lines, headings), template.conflictPrefix),
  ];
}

function citationProblem(line, message) {
  return documentProblem("citation", line, message);
}

function citationCount(line) {
  return line.prose.match(CITATION_USE)?.length ?? 0;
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

function checkCitations(lines, headings, definitions) {
  const conflictRows = openConflictSections(lines, headings).flatMap(({ heading, body }) =>
    bodyRows(body).map((row) => ({ heading, row })),
  );
  const conflictRowLines = new Set(conflictRows.map(({ row }) => row.number));
  return [
    ...checkItemCitations(lines, definitions, conflictRowLines),
    ...checkConflictCitations(conflictRows),
  ];
}

function checkDocument(documentText, template) {
  const lines = scanLines(splitLines(documentText));
  const headings = secondLevelHeadings(lines);
  const prefixes = new Set(Object.keys(template.ids));
  const definitions = collectDefinitions(lines, prefixes);
  return [
    ...checkFrontmatter(lines),
    ...checkHeadings(headings, template.headings),
    ...checkEmptySections(lines, headings),
    ...checkPlaceholders(lines),
    ...checkIds(lines, headings, template, prefixes, definitions),
    ...checkCitations(lines, headings, definitions),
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

const request = checkRequest(readFileSync(0, "utf8"));
const problems =
  request.problems.length > 0 ? request.problems : checkDocument(request.documentText, request.template);
process.stdout.write(renderResult(orderProblems(problems), null));
