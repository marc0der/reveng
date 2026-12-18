const FENCE_OPENING = /^(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSING = /^(`{3,}|~{3,})[ \t]*$/;
const MAXIMUM_BLOCK_INDENT = 3;
const LIST_ITEM_MARKER = /^([-+*]|\d{1,9}[.)])( +)/;
const MAXIMUM_MARKER_SPACES = 4;
const LEADING_SPACES = /^ */;
const SECOND_LEVEL_HEADING = /^ {0,3}##(?:[ \t]|$)/;
const CLOSING_HASHES = /[ \t]+#+[ \t]*$/;
export const TABLE_ROW = /^ {0,3}\|/;
const DELIMITER_ROW = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const BLANK_LINE = /^[ \t]*$/;
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const LIST_ITEM_OR_BLOCK_QUOTE = /^ {0,3}(?:>|(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$))/;
const BACKTICK_RUN = /`+/y;
const BACKTICK_RUNS = /`+/g;
const HTML_COMMENT_OPENING = /^ {0,3}<!--/;
const HTML_COMMENT_CLOSING = "-->";

function indentOf(text) {
  return LEADING_SPACES.exec(text)[0].length;
}

function fenceLine(text, containerColumn, pattern) {
  const indent = indentOf(text);
  if (indent < containerColumn || indent - containerColumn > MAXIMUM_BLOCK_INDENT) return null;
  const match = pattern.exec(text.slice(indent));
  return match === null ? null : { marker: match[1], info: match[2] };
}

function openingFence(text, containerColumn) {
  const opening = fenceLine(text, containerColumn, FENCE_OPENING);
  if (opening === null || (opening.marker[0] === "`" && opening.info.includes("`"))) return null;
  return opening;
}

function closesFence(text, openFence) {
  const closing = fenceLine(text, openFence.containerColumn, FENCE_CLOSING);
  return (
    closing !== null &&
    closing.marker[0] === openFence.marker[0] &&
    closing.marker.length >= openFence.marker.length
  );
}

function listItemContentColumn(text, containerColumn) {
  const indent = indentOf(text);
  if (indent - containerColumn > MAXIMUM_BLOCK_INDENT) return undefined;
  const match = LIST_ITEM_MARKER.exec(text.slice(indent));
  if (match === null) return undefined;
  const startsBlank = BLANK_LINE.test(text.slice(indent + match[0].length));
  const spaces = startsBlank || match[2].length > MAXIMUM_MARKER_SPACES ? 1 : match[2].length;
  return indent + match[1].length + spaces;
}

function backtickRunLengthAt(text, index) {
  BACKTICK_RUN.lastIndex = index;
  return BACKTICK_RUN.exec(text)[0].length;
}

function closingRunStart(text, from, length) {
  for (const run of text.slice(from).matchAll(BACKTICK_RUNS)) {
    if (run[0].length === length) return from + run.index;
  }
  return -1;
}

function blankCodeSpans(text) {
  let blanked = "";
  let index = 0;
  while (index < text.length) {
    if (text[index] === "\\") {
      blanked += text.slice(index, index + 2);
      index += 2;
    } else if (text[index] === "`") {
      const length = backtickRunLengthAt(text, index);
      const closing = closingRunStart(text, index + length, length);
      if (closing === -1) {
        blanked += text.slice(index, index + length);
        index += length;
      } else {
        const end = closing + length;
        blanked += text.slice(index, end).replace(/[^\n]/g, " ");
        index = end;
      }
    } else {
      blanked += text[index];
      index += 1;
    }
  }
  return blanked;
}

export function splitLines(text) {
  return text.replace(/\r\n/g, "\n").split("\n");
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

export function holdsTableCells(text) {
  return unescapedPipeIndices(text).length > 0;
}

export function startsTable(headerText, delimiterText) {
  return (
    holdsTableCells(headerText) &&
    holdsTableCells(delimiterText) &&
    DELIMITER_ROW.test(delimiterText) &&
    cellCount(headerText) === cellCount(delimiterText)
  );
}

function isSingleLineBlock(text) {
  return ATX_HEADING.test(text) || TABLE_ROW.test(text);
}

function startsParagraph(text) {
  return BLANK_LINE.test(text) || isSingleLineBlock(text) || LIST_ITEM_OR_BLOCK_QUOTE.test(text);
}

function scanParagraph(paragraph) {
  const prose = blankCodeSpans(paragraph.map((line) => line.text).join("\n")).split("\n");
  return paragraph.map((line, index) => ({ ...line, fence: undefined, prose: prose[index] }));
}

export function scanLines(lines) {
  const scanned = [];
  const listItemColumns = [];
  let paragraph = [];
  let openFence;
  let insideComment = false;
  let insideTable = false;
  const containerColumn = () => listItemColumns.at(-1) ?? 0;
  const endParagraph = () => {
    scanned.push(...scanParagraph(paragraph));
    paragraph = [];
  };
  lines.forEach((text, index) => {
    const number = index + 1;
    const blank = BLANK_LINE.test(text);
    if (openFence !== undefined) {
      if (blank || indentOf(text) >= openFence.containerColumn) {
        scanned.push({ number, text, fence: openFence.fence, prose: "" });
        if (closesFence(text, openFence)) {
          openFence.fence.closingLine = number;
          openFence = undefined;
        }
        return;
      }
      openFence = undefined;
    }
    if (insideComment || HTML_COMMENT_OPENING.test(text)) {
      endParagraph();
      scanned.push({ number, text, fence: undefined, prose: text, comment: true });
      insideComment = !text.includes(HTML_COMMENT_CLOSING);
      insideTable &&= holdsTableCells(text);
      return;
    }
    if (!blank) {
      while (listItemColumns.length > 0 && indentOf(text) < containerColumn()) listItemColumns.pop();
    }
    const opening = openingFence(text, containerColumn());
    if (opening !== null) {
      endParagraph();
      insideTable = false;
      const fence = { info: opening.info.trim(), line: number };
      openFence = { marker: opening.marker, containerColumn: containerColumn(), fence };
      scanned.push({ number, text, fence, prose: "" });
      return;
    }
    const contentColumn = listItemContentColumn(text, containerColumn());
    if (contentColumn !== undefined) listItemColumns.push(contentColumn);
    insideTable = insideTable ? holdsTableCells(text) : startsTable(text, lines[index + 1] ?? "");
    if (insideTable || startsParagraph(text)) endParagraph();
    paragraph.push({ number, text });
    if (blank || insideTable || isSingleLineBlock(text)) endParagraph();
  });
  endParagraph();
  return scanned;
}

function withoutIndent(text, indent) {
  return text.slice(Math.min(indent, indentOf(text)));
}

export function fencedBlocks(scannedLines) {
  const blocks = [];
  for (const line of scannedLines) {
    const { fence } = line;
    if (fence === undefined || line.number === fence.closingLine) continue;
    if (line.number === fence.line) {
      blocks.push({ info: fence.info, line: line.number, indent: indentOf(line.text), content: [] });
    } else {
      const block = blocks.at(-1);
      block.content.push({ ...line, text: withoutIndent(line.text, block.indent) });
    }
  }
  return blocks.map(({ info, line, content }) => ({ info, line, content }));
}

function headingText(text) {
  return text.slice(indentOf(text)).replace(CLOSING_HASHES, "").trimEnd();
}

export function secondLevelHeadings(scannedLines) {
  return scannedLines
    .filter(
      (line) => line.fence === undefined && !line.comment && SECOND_LEVEL_HEADING.test(line.text),
    )
    .map((line) => ({ line: line.number, text: headingText(line.text) }));
}
