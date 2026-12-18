import { parseDocument } from "yaml";

export function isMapping(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isStringList(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function describeYamlError(error) {
  return error.message.split("\n")[0].replace(/:$/, "");
}

// `mapping` is undefined when valid YAML holds something other than a mapping.
export function readYamlMapping(source) {
  const document = parseDocument(source);
  if (document.errors.length > 0) {
    return { yamlErrors: document.errors.map(describeYamlError) };
  }
  let value;
  try {
    value = document.toJS();
  } catch (error) {
    return { yamlErrors: [describeYamlError(error)] };
  }
  return { mapping: isMapping(value) ? value : undefined, yamlErrors: [] };
}
