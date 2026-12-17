import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

function mirrorWindowOntoGlobal(JSDOM) {
  // An opaque origin makes reading window.localStorage throw, which stops the mirror below.
  const { window } = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "http://localhost/",
  });
  for (const name of Object.getOwnPropertyNames(window)) {
    if (!(name in globalThis)) {
      globalThis[name] = window[name];
    }
  }
}

export async function loadMermaidParser(base) {
  const requireFromBase = createRequire(base);
  mirrorWindowOntoGlobal(requireFromBase("jsdom").JSDOM);
  const { default: mermaid } = await import(pathToFileURL(requireFromBase.resolve("mermaid")).href);
  mermaid.initialize({ startOnLoad: false });
  const { version } = requireFromBase("mermaid/package.json");
  return { parse: (text) => mermaid.parse(text), version };
}
