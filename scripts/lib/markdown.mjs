const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSING = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const SECOND_LEVEL_HEADING = /^##[ \t]+\S/;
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
        blanked += " ".repeat(end - index);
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

export function scanLines(lines) {
  let marker;
  let fence;
  return lines.map((text, index) => {
    const number = index + 1;
    if (marker !== undefined) {
      const inside = { number, text, fence, prose: "" };
      if (closesFence(text, marker)) marker = undefined;
      return inside;
    }
    const opening = FENCE_OPENING.exec(text);
    if (opensFence(opening)) {
      marker = opening[1];
      fence = { info: opening[2].trim(), line: number };
      return { number, text, fence, prose: "" };
    }
    return { number, text, fence: undefined, prose: blankCodeSpans(text) };
  });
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
