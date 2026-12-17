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

function checkEmptySections(lines, headings) {
  return headings.flatMap((heading, index) => {
    const next = headings[index + 1];
    const body = lines.slice(heading.line, next === undefined ? lines.length : next.line - 1);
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

function checkDocument(documentText, template) {
  const lines = scanLines(splitLines(documentText));
  const headings = secondLevelHeadings(lines);
  return [
    ...checkFrontmatter(lines),
    ...checkHeadings(headings, template.headings),
    ...checkEmptySections(lines, headings),
    ...checkPlaceholders(lines),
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
