export const RESULT_ENTRY_TYPE = "reveng-result";

export function reportResult(pi, ctx, result, runId) {
  pi.appendEntry(RESULT_ENTRY_TYPE, runId === undefined ? result : { ...result, runId });
  if (!ctx.hasUI) process.stderr.write(`${JSON.stringify(result)}\n`);
}

const FIRST_POSSIBLY_WIDE_CODE_POINT = 0x1100;
const CONTROL_OR_SPACE_RUNS = /[\p{Cc}\s]+/gu;

function oneLine(value) {
  return String(value ?? "").replace(CONTROL_OR_SPACE_RUNS, " ").trim();
}

function columnsOf(character) {
  return character.codePointAt(0) >= FIRST_POSSIBLY_WIDE_CODE_POINT ? 2 : 1;
}

function cutToWidth(line, width) {
  let used = 0;
  let cut = "";
  for (const character of line) {
    used += columnsOf(character);
    if (used > width) break;
    cut += character;
  }
  return cut;
}

function describeCheck(check) {
  const { name, status, detail } = check;
  const head = `  ${oneLine(status)} ${oneLine(name)}`;
  const reason = oneLine(detail);
  return reason === "" ? head : `${head}: ${reason}`;
}

function resultLines(data) {
  const { verdict, checks } = data ?? {};
  const checkLines = Array.isArray(checks) ? checks.map(describeCheck) : [];
  return [`reveng: ${oneLine(verdict) || "unknown"}`, ...checkLines];
}

export function renderResultEntry(entry) {
  return {
    render: (width) => resultLines(entry.data).map((line) => cutToWidth(line, width)),
    invalidate() {},
  };
}
