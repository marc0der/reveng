const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSING = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const SECOND_LEVEL_HEADING = /^##[ \t]+\S/;
export const TABLE_ROW = /^ {0,3}\|/;
const BLANK_LINE = /^[ \t]*$/;
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const LIST_ITEM_OR_BLOCK_QUOTE = /^ {0,3}(?:>|(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$))/;
const BACKTICK_RUN = /`+/y;
const BACKTICK_RUNS = /`+/g;

function opensFence(match) {
  return match !== null && !(match[1][0] === "`" && match[2].includes("`"));
}

function closesFence(line, marker) {
  const match = FENCE_CLOSING.exec(line);
  return match !== null && match[1][0] === marker[0] && match[1].length >= marker.length;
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
  let paragraph = [];
  let marker;
  let fence;
  const endParagraph = () => {
    scanned.push(...scanParagraph(paragraph));
    paragraph = [];
  };
  lines.forEach((text, index) => {
    const number = index + 1;
    if (marker !== undefined) {
      scanned.push({ number, text, fence, prose: "" });
      if (closesFence(text, marker)) marker = undefined;
      return;
    }
    const opening = FENCE_OPENING.exec(text);
    if (opensFence(opening)) {
      endParagraph();
      marker = opening[1];
      fence = { info: opening[2].trim(), line: number };
      scanned.push({ number, text, fence, prose: "" });
      return;
    }
    if (startsParagraph(text)) endParagraph();
    paragraph.push({ number, text });
    if (BLANK_LINE.test(text) || isSingleLineBlock(text)) endParagraph();
  });
  endParagraph();
  return scanned;
}

export function fencedBlocks(scannedLines) {
  const blocks = [];
  for (const line of scannedLines) {
    if (line.fence === undefined) continue;
    if (line.number === line.fence.line) {
      const marker = FENCE_OPENING.exec(line.text)[1];
      blocks.push({ info: line.fence.info, line: line.number, marker, inside: [] });
    } else {
      blocks.at(-1).inside.push(line);
    }
  }
  return blocks.map(({ info, line, marker, inside }) => {
    const closed = inside.length > 0 && closesFence(inside.at(-1).text, marker);
    return { info, line, content: closed ? inside.slice(0, -1) : inside };
  });
}

export function secondLevelHeadings(scannedLines) {
  return scannedLines
    .filter((line) => line.fence === undefined && SECOND_LEVEL_HEADING.test(line.text))
    .map((line) => ({ line: line.number, text: line.text.trimEnd() }));
}
