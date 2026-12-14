const FIELD = /^([\w-]+):\s*(.*)$/;
const QUOTED = /^(['"])(.*)\1$/;

export function parseFrontmatter(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") return null;
  const end = lines.indexOf("---", 1);
  if (end === -1) return null;
  const fields = {};
  for (const line of lines.slice(1, end)) {
    const match = FIELD.exec(line);
    if (!match) continue;
    const value = match[2].trim();
    fields[match[1]] = value.replace(QUOTED, "$2");
  }
  return fields;
}
