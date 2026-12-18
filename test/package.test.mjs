import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkExtension, checkPackage } from "./lib/check-package.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const packageEntries = ["package.json", "extensions", "skills", "agents", "workflows", "scripts", "templates", "references"];
const copies = [];

after(() => {
  for (const copy of copies) rmSync(copy, { recursive: true, force: true });
});

function copyPackage() {
  const copy = mkdtempSync(join(tmpdir(), "reveng-package-"));
  copies.push(copy);
  for (const entry of packageEntries) {
    cpSync(join(repositoryRoot, entry), join(copy, entry), { recursive: true });
  }
  return copy;
}

function rewrite(copy, file, change) {
  const path = join(copy, file);
  writeFileSync(path, change(readFileSync(path, "utf8")));
}

function withRunner(copy, change) {
  rewrite(copy, "agents/reveng-step.md", (text) =>
    text.replace(/^runner: (.*)$/m, (_, json) => `runner: ${JSON.stringify(change(JSON.parse(json)))}`),
  );
}

describe("checkPackage", () => {
  test("accepts the repository root", () => {
    assert.deepEqual(checkPackage(repositoryRoot), []);
  });

  test("names a missing skills path", () => {
    const copy = copyPackage();
    rmSync(join(copy, "skills"), { recursive: true });
    assert.ok(checkPackage(copy).includes("missing path ./skills"));
  });

  test("names a missing agents path", () => {
    const copy = copyPackage();
    rmSync(join(copy, "agents"), { recursive: true });
    assert.ok(checkPackage(copy).includes("missing path ./agents"));
  });

  test("names a missing extension entry", () => {
    const copy = copyPackage();
    rmSync(join(copy, "extensions"), { recursive: true });
    assert.deepEqual(checkPackage(copy), ["missing path ./extensions/index.js"]);
  });

  test("names a missing extension entry beside present extension modules", () => {
    const copy = copyPackage();
    rmSync(join(copy, "extensions/index.js"));
    assert.deepEqual(checkPackage(copy), ["missing path ./extensions/index.js"]);
  });

  test("names every missing declared path in one run", () => {
    const copy = copyPackage();
    rmSync(join(copy, "extensions"), { recursive: true });
    rmSync(join(copy, "skills"), { recursive: true });
    assert.deepEqual(checkPackage(copy), ["missing path ./extensions/index.js", "missing path ./skills"]);
  });

  test("declares the extension entry and the ES module type", () => {
    const manifest = JSON.parse(readFileSync(join(repositoryRoot, "package.json"), "utf8"));
    assert.deepEqual(manifest.pi.extensions, ["./extensions/index.js"]);
    assert.equal(manifest.type, "module");
  });

  test("names a skill without frontmatter", () => {
    const copy = copyPackage();
    writeFileSync(join(copy, "skills/reveng-init/SKILL.md"), "No frontmatter here.\n");
    assert.deepEqual(checkPackage(copy), ["skills/reveng-init/SKILL.md: no frontmatter"]);
  });

  test("names an agent without frontmatter", () => {
    const copy = copyPackage();
    writeFileSync(join(copy, "agents/reveng-step.md"), "No frontmatter here.\n");
    assert.deepEqual(checkPackage(copy), [
      "agents/reveng-step.md: no frontmatter",
      "workflows/reveng-doctor.js: names unknown agent reveng-step",
    ]);
  });

  test("names a skill without a name", () => {
    const copy = copyPackage();
    rewrite(copy, "skills/reveng-init/SKILL.md", (text) => text.replace(/^name:.*\n/m, ""));
    assert.deepEqual(checkPackage(copy), ["skills/reveng-init/SKILL.md: no name"]);
  });

  test("names an agent without a description", () => {
    const copy = copyPackage();
    rewrite(copy, "agents/reveng-step.md", (text) => text.replace(/^description:.*\n/m, ""));
    assert.deepEqual(checkPackage(copy), ["agents/reveng-step.md: no description"]);
  });

  test("names an agent without a name", () => {
    const copy = copyPackage();
    rewrite(copy, "agents/reveng-step.md", (text) => text.replace(/^name:.*\n/m, ""));
    assert.deepEqual(checkPackage(copy), [
      "agents/reveng-step.md: no name",
      "workflows/reveng-doctor.js: names unknown agent reveng-step",
    ]);
  });

  test("names a skill without a description", () => {
    const copy = copyPackage();
    rewrite(copy, "skills/reveng-init/SKILL.md", (text) => text.replace(/^description:.*\n/m, ""));
    assert.deepEqual(checkPackage(copy), ["skills/reveng-init/SKILL.md: no description"]);
  });

  test("names an agent whose name lacks the prefix", () => {
    const copy = copyPackage();
    rewrite(copy, "agents/reveng-step.md", (text) => text.replace(/^name:.*$/m, "name: step"));
    assert.deepEqual(checkPackage(copy), [
      "agents/reveng-step.md: name step lacks reveng- prefix",
      "workflows/reveng-doctor.js: names unknown agent reveng-step",
    ]);
  });

  test("names a skill whose directory and name lack the prefix", () => {
    const copy = copyPackage();
    renameSync(join(copy, "skills/reveng-init"), join(copy, "skills/init"));
    rewrite(copy, "skills/init/SKILL.md", (text) =>
      text.replace(/^name:.*$/m, "name: init"),
    );
    assert.deepEqual(checkPackage(copy), ["skills/init/SKILL.md: name init lacks reveng- prefix"]);
  });

  test("names a workflow file that lacks the prefix", () => {
    const copy = copyPackage();
    renameSync(join(copy, "workflows/reveng-doctor.js"), join(copy, "workflows/doctor.js"));
    assert.deepEqual(checkPackage(copy), ["workflows/doctor.js: name doctor lacks reveng- prefix"]);
  });

  test("names a skill whose name differs from its directory", () => {
    const copy = copyPackage();
    rewrite(copy, "skills/reveng-init/SKILL.md", (text) =>
      text.replace(/^name:.*$/m, "name: reveng-other"),
    );
    assert.deepEqual(checkPackage(copy), [
      "skills/reveng-init/SKILL.md: name reveng-other differs from directory reveng-init",
    ]);
  });

  test("names a workflow that does not parse", () => {
    const copy = copyPackage();
    rewrite(copy, "workflows/reveng-doctor.js", (text) => `${text}\n)`);
    assert.deepEqual(checkPackage(copy), [
      "workflows/reveng-doctor.js: does not parse as an async function body",
    ]);
  });

  test("names a workflow that contains async", () => {
    const copy = copyPackage();
    rewrite(copy, "workflows/reveng-doctor.js", (text) => `// async is banned\n${text}`);
    assert.deepEqual(checkPackage(copy), ["workflows/reveng-doctor.js: contains async"]);
  });

  test("names a workflow that contains a dynamic import", () => {
    const copy = copyPackage();
    rewrite(copy, "workflows/reveng-doctor.js", (text) => `${text}\nimport("node:fs");\n`);
    assert.deepEqual(checkPackage(copy), ["workflows/reveng-doctor.js: contains import("]);
  });

  test("names a runs.run key that does not match the pattern", () => {
    const copy = copyPackage();
    rewrite(copy, "workflows/reveng-doctor.js", (text) => text.replace('"doctor"', '"bad key"'));
    assert.deepEqual(checkPackage(copy), [
      "workflows/reveng-doctor.js: runs.run key bad key does not match",
    ]);
  });

  for (const [label, key] of [["a 129-character", "a".repeat(129)], ["the dot-led", ".doctor"]]) {
    test(`names ${label} runs.run key`, () => {
      const copy = copyPackage();
      rewrite(copy, "workflows/reveng-doctor.js", (text) => text.replace('"doctor"', `"${key}"`));
      assert.deepEqual(checkPackage(copy), [
        `workflows/reveng-doctor.js: runs.run key ${key} does not match`,
      ]);
    });
  }

  test("accepts a runs.run key of 128 characters", () => {
    const copy = copyPackage();
    rewrite(copy, "workflows/reveng-doctor.js", (text) => text.replace('"doctor"', `"${"a".repeat(128)}"`));
    assert.deepEqual(checkPackage(copy), []);
  });

  test("accepts a workflow comment with the word asynchronously", () => {
    const copy = copyPackage();
    rewrite(copy, "workflows/reveng-doctor.js", (text) => `// runs the doctor asynchronously\n${text}`);
    assert.deepEqual(checkPackage(copy), []);
  });

  test("names a script that does not parse as an ES module", () => {
    const copy = copyPackage();
    writeFileSync(join(copy, "scripts/broken.mjs"), "export const = ;\n");
    assert.deepEqual(checkPackage(copy), ["scripts/broken.mjs: does not parse as an ES module"]);
  });

  for (const script of ["broken.js", "common.cjs"]) {
    test(`names script ${script} that is not an .mjs ES module`, () => {
      const copy = copyPackage();
      writeFileSync(join(copy, "scripts", script), "export const ok = true;\n");
      assert.deepEqual(checkPackage(copy), [`scripts/${script}: is not an .mjs ES module`]);
    });
  }

  describe("script imports", () => {
    function copyWithScript(source) {
      const copy = copyPackage();
      writeFileSync(join(copy, "scripts/probe.mjs"), source);
      return copy;
    }

    const outsideDependencies = (name) => `scripts/probe.mjs: imports ${name}, which is not in dependencies`;

    test("names a script that imports left-pad", () => {
      const copy = copyWithScript('import pad from "left-pad";\n');
      assert.deepEqual(checkPackage(copy), [
        "scripts/probe.mjs: imports left-pad, which is not in dependencies",
      ]);
    });

    test("names a module below scripts/lib that imports marked", () => {
      const copy = copyPackage();
      writeFileSync(join(copy, "scripts/lib/extra.mjs"), 'import { marked } from "marked";\n');
      assert.deepEqual(checkPackage(copy), ["scripts/lib/extra.mjs: imports marked, which is not in dependencies"]);
    });

    for (const [label, source] of [
      ["a single-quoted import", "import pad from 'left-pad';\n"],
      ["a namespace import", 'import * as pad from "left-pad";\n'],
      ["a side-effect import", 'import "left-pad";\n'],
      ["a multi-line named import", 'import {\n  pad,\n  trim,\n} from "left-pad";\n'],
      ["a named re-export", 'export { pad } from "left-pad";\n'],
      ["a star re-export", 'export * from "left-pad";\n'],
      ["a dynamic import", 'const pad = await import("left-pad");\n'],
      ["a subpath import", 'import pad from "left-pad/lib/pad.js";\n'],
    ]) {
      test(`names a package outside dependencies in ${label}`, () => {
        assert.deepEqual(checkPackage(copyWithScript(source)), [outsideDependencies("left-pad")]);
      });
    }

    test("names the scope of a scoped package", () => {
      const copy = copyWithScript('import tool from "@scope/tool/sub/path.js";\n');
      assert.deepEqual(checkPackage(copy), [outsideDependencies("@scope/tool")]);
    });

    test("names a package once for a static and a dynamic import", () => {
      const copy = copyWithScript('import pad from "left-pad";\nawait import("left-pad");\n');
      assert.deepEqual(checkPackage(copy), [outsideDependencies("left-pad")]);
    });

    test("names every package outside dependencies", () => {
      const copy = copyWithScript('import pad from "left-pad";\nimport tool from "@scope/tool";\n');
      assert.deepEqual(checkPackage(copy), [outsideDependencies("left-pad"), outsideDependencies("@scope/tool")]);
    });

    test("accepts an import of yaml", () => {
      assert.deepEqual(checkPackage(copyWithScript('import { parse } from "yaml";\n')), []);
    });

    test("accepts a subpath and a dynamic import of a dependency", () => {
      const copy = copyWithScript('import { isMap } from "yaml/util";\nawait import("yaml");\n');
      assert.deepEqual(checkPackage(copy), []);
    });

    test("accepts a package that package.json lists in dependencies", () => {
      const copy = copyWithScript('import pad from "left-pad";\n');
      rewrite(copy, "package.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.dependencies["left-pad"] = "1.3.0";
        return JSON.stringify(manifest);
      });
      assert.deepEqual(checkPackage(copy), []);
    });

    test("accepts built-in modules with and without the node: prefix", () => {
      const source = [
        'import { join } from "node:path";',
        'import { readFile } from "fs/promises";',
        'import { test } from "node:test";',
        "",
      ].join("\n");
      assert.deepEqual(checkPackage(copyWithScript(source)), []);
    });

    test("accepts relative imports", () => {
      const source = 'import other from "./other.mjs";\nimport parent from "../lib/parent.mjs";\n';
      assert.deepEqual(checkPackage(copyWithScript(source)), []);
    });

    test("ignores a static import written in a comment", () => {
      const source = '// import pad from "left-pad";\n/*\n * import tool from "@scope/tool";\n */\n';
      assert.deepEqual(checkPackage(copyWithScript(source)), []);
    });

    test("names an import of a script that does not parse only as a parse failure", () => {
      const copy = copyWithScript('import pad from "left-pad";\nexport const = ;\n');
      assert.deepEqual(checkPackage(copy), ["scripts/probe.mjs: does not parse as an ES module"]);
    });
  });

  describe("extension load-time imports", () => {
    function copyWithExtensionFile(source, file = "extensions/probe.js") {
      const copy = copyPackage();
      mkdirSync(dirname(join(copy, file)), { recursive: true });
      writeFileSync(join(copy, file), source);
      return copy;
    }

    const atLoadTime = (file, name) => `${file}: imports ${name} at load time`;

    test("names an extension file that imports yaml", () => {
      const copy = copyWithExtensionFile('import { parse } from "yaml";\n');
      assert.deepEqual(checkPackage(copy), [atLoadTime("extensions/probe.js", "yaml")]);
    });

    for (const [label, source] of [
      ["a single-quoted import", "import { parse } from 'yaml';\n"],
      ["a side-effect import", 'import "yaml";\n'],
      ["a namespace import", 'import * as yaml from "yaml";\n'],
      ["a named re-export", 'export { parse } from "yaml";\n'],
      ["a subpath import", 'import { isMap } from "yaml/util";\n'],
    ]) {
      test(`names yaml in ${label}`, () => {
        const copy = copyWithExtensionFile(source);
        assert.deepEqual(checkPackage(copy), [atLoadTime("extensions/probe.js", "yaml")]);
      });
    }

    test("names a package once for two static imports", () => {
      const copy = copyWithExtensionFile('import { parse } from "yaml";\nimport { isMap } from "yaml/util";\n');
      assert.deepEqual(checkPackage(copy), [atLoadTime("extensions/probe.js", "yaml")]);
    });

    test("names the file below extensions that imports yaml", () => {
      const copy = copyWithExtensionFile('import { parse } from "yaml";\n', "extensions/lib/probe.js");
      assert.deepEqual(checkPackage(copy), [atLoadTime("extensions/lib/probe.js", "yaml")]);
    });

    test("names every extension file that imports yaml, in file order", () => {
      const copy = copyWithExtensionFile('import { parse } from "yaml";\n', "extensions/b.js");
      writeFileSync(join(copy, "extensions/a.js"), 'import { parse } from "yaml";\n');
      assert.deepEqual(checkPackage(copy), [
        atLoadTime("extensions/a.js", "yaml"),
        atLoadTime("extensions/b.js", "yaml"),
      ]);
    });

    test("names a scoped dependency by its scope", () => {
      const copy = copyWithExtensionFile('import tool from "@scope/tool/sub/path.js";\n');
      rewrite(copy, "package.json", (text) => {
        const manifest = JSON.parse(text);
        manifest.dependencies["@scope/tool"] = "1.0.0";
        return JSON.stringify(manifest);
      });
      assert.deepEqual(checkPackage(copy), [atLoadTime("extensions/probe.js", "@scope/tool")]);
    });

    test("accepts a dynamic import of a dependency", () => {
      const copy = copyWithExtensionFile('export const load = () => import("yaml");\n');
      assert.deepEqual(checkPackage(copy), []);
    });

    test("accepts relative and built-in static imports", () => {
      const source = 'import { join } from "node:path";\nimport { findGitRoot } from "./paths.js";\n';
      assert.deepEqual(checkPackage(copyWithExtensionFile(source)), []);
    });

    test("accepts a static import of a package that is not a dependency", () => {
      assert.deepEqual(checkPackage(copyWithExtensionFile('import pad from "left-pad";\n')), []);
    });

    test("ignores a static import written in a comment", () => {
      assert.deepEqual(checkPackage(copyWithExtensionFile('// import { parse } from "yaml";\n')), []);
    });

    test("ignores a script that imports yaml", () => {
      const copy = copyPackage();
      writeFileSync(join(copy, "scripts/probe.mjs"), 'import { parse } from "yaml";\n');
      assert.deepEqual(checkPackage(copy), []);
    });
  });

  test("names an agent runner that is not JSON", () => {
    const copy = copyPackage();
    rewrite(copy, "agents/reveng-step.md", (text) => text.replace(/^runner:.*$/m, "runner: node step"));
    assert.deepEqual(checkPackage(copy), ["agents/reveng-step.md: runner is not JSON"]);
  });

  for (const value of ["/opt/step", "./step", "../step", "step.js", "step.mjs", "step.cjs"]) {
    test(`names runner argument ${value}`, () => {
      const copy = copyPackage();
      withRunner(copy, (runner) => ({ ...runner, args: [...runner.args, value] }));
      assert.deepEqual(checkPackage(copy), [`agents/reveng-step.md: runner holds path ${value}`]);
    });
  }

  for (const command of ["/usr/bin/node", "./node", "../node", "node.mjs"]) {
    test(`names runner command ${command}`, () => {
      const copy = copyPackage();
      withRunner(copy, (runner) => ({ ...runner, command }));
      assert.deepEqual(checkPackage(copy), [`agents/reveng-step.md: runner holds path ${command}`]);
    });
  }

  test("names a workflow agent that no agent file defines", () => {
    const copy = copyPackage();
    rewrite(copy, "workflows/reveng-doctor.js", (text) =>
      text.replace('"reveng-step"', '"reveng-missing"'),
    );
    assert.deepEqual(checkPackage(copy), [
      "workflows/reveng-doctor.js: names unknown agent reveng-missing",
    ]);
  });

  test("names a workflow script that is not in scripts", () => {
    const copy = copyPackage();
    rewrite(copy, "workflows/reveng-doctor.js", (text) => text.replace("/doctor.mjs", "/missing.mjs"));
    assert.deepEqual(checkPackage(copy), [
      "workflows/reveng-doctor.js: names missing script missing.mjs",
    ]);
  });

  test("names a workflow script with a .js extension that is not in scripts", () => {
    const copy = copyPackage();
    rewrite(copy, "workflows/reveng-doctor.js", (text) => text.replace("/doctor.mjs", "/doctor.js"));
    assert.deepEqual(checkPackage(copy), [
      "workflows/reveng-doctor.js: names missing script doctor.js",
    ]);
  });

  test("names a nested agent whose name lacks the prefix", () => {
    const copy = copyPackage();
    mkdirSync(join(copy, "agents/nested"));
    cpSync(join(copy, "agents/reveng-step.md"), join(copy, "agents/nested/step.md"));
    rewrite(copy, "agents/nested/step.md", (text) => text.replace(/^name:.*$/m, "name: step"));
    assert.deepEqual(checkPackage(copy), ["agents/nested/step.md: name step lacks reveng- prefix"]);
  });

  test("ignores a chain file in agents", () => {
    const copy = copyPackage();
    writeFileSync(join(copy, "agents/flow.chain.md"), "No frontmatter here.\n");
    assert.deepEqual(checkPackage(copy), []);
  });

  test("names a nested skill whose name lacks the prefix", () => {
    const copy = copyPackage();
    cpSync(join(copy, "skills/reveng-init"), join(copy, "skills/group/init"), { recursive: true });
    rewrite(copy, "skills/group/init/SKILL.md", (text) =>
      text.replace(/^name:.*$/m, "name: init"),
    );
    assert.deepEqual(checkPackage(copy), [
      "skills/group/init/SKILL.md: name init lacks reveng- prefix",
    ]);
  });

  test("names a nested workflow file that lacks the prefix", () => {
    const copy = copyPackage();
    mkdirSync(join(copy, "workflows/nested"));
    cpSync(join(copy, "workflows/reveng-doctor.js"), join(copy, "workflows/nested/doctor.js"));
    assert.deepEqual(checkPackage(copy), [
      "workflows/nested/doctor.js: name doctor lacks reveng- prefix",
    ]);
  });
});

describe("checkPackage evidence rules", () => {
  const RULES_FILE = "references/evidence-rules.md";
  const HEADINGS = [
    "## 1. Evidence",
    "## 2. Claims",
    "## 3. Ranking",
    "## 4. Rules per kind",
    "## 5. Conflicts",
    "## 6. Citations",
  ];
  const KINDS = ["screenshots", "transcripts", "documentation", "decisions", "application-source", "database-source"];

  test("names a missing evidence rules file", () => {
    const copy = copyPackage();
    rmSync(join(copy, RULES_FILE));
    assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: missing`]);
  });

  for (const heading of HEADINGS) {
    test(`names a missing heading ${heading}`, () => {
      const copy = copyPackage();
      rewrite(copy, RULES_FILE, (text) => text.replace(`${heading}\n`, "\n"));
      assert.ok(checkPackage(copy).includes(`${RULES_FILE}: no heading ${heading}`));
    });
  }

  test("names only the heading that is missing", () => {
    const copy = copyPackage();
    rewrite(copy, RULES_FILE, (text) => text.replace("## 5. Conflicts\n", "\n"));
    assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: no heading ## 5. Conflicts`]);
  });

  test("names a heading demoted to a lower level", () => {
    const copy = copyPackage();
    rewrite(copy, RULES_FILE, (text) => text.replace("## 5. Conflicts\n", "### 5. Conflicts\n"));
    assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: no heading ## 5. Conflicts`]);
  });

  for (const kind of KINDS) {
    test(`names a ranking without ${kind}`, () => {
      const copy = copyPackage();
      rewrite(copy, RULES_FILE, (text) => {
        const [before, after] = text.split("## 4. Rules per kind");
        return `${before.replaceAll(`\`${kind}\``, kind)}## 4. Rules per kind${after}`;
      });
      assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: ranking does not name ${kind}`]);
    });
  }

  test("takes a kind named outside the ranking as not ranked", () => {
    const copy = copyPackage();
    rewrite(copy, RULES_FILE, (text) => {
      const [before, after] = text.split("## 3. Ranking");
      const [ranking, rest] = after.split("## 4. Rules per kind");
      return `${before}## 3. Ranking${ranking.replaceAll("`decisions`", "decisions")}## 4. Rules per kind${rest}\nOnly \`decisions\` here.\n`;
    });
    assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: ranking does not name decisions`]);
  });

  test("names every missing heading and kind in one run", () => {
    const copy = copyPackage();
    writeFileSync(join(copy, RULES_FILE), "# Evidence rules\n\n## 3. Ranking\n\n`screenshots`\n");
    assert.deepEqual(checkPackage(copy), [
      ...HEADINGS.filter((heading) => heading !== "## 3. Ranking").map(
        (heading) => `${RULES_FILE}: no heading ${heading}`,
      ),
      ...KINDS.filter((kind) => kind !== "screenshots").map((kind) => `${RULES_FILE}: ranking does not name ${kind}`),
    ]);
  });

  test("names a missing ranking heading without naming every kind", () => {
    const copy = copyPackage();
    rewrite(copy, RULES_FILE, (text) => text.replace("## 3. Ranking\n", "\n"));
    assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: no heading ## 3. Ranking`]);
  });

  test("reads a last ranking section to the end of the file", () => {
    const copy = copyPackage();
    const otherHeadings = HEADINGS.filter((heading) => heading !== "## 3. Ranking").join("\n\n");
    const ranking = KINDS.filter((kind) => kind !== "decisions").map((kind) => `\`${kind}\``).join("\n");
    writeFileSync(join(copy, RULES_FILE), `# Evidence rules\n\n${otherHeadings}\n\n## 3. Ranking\n\n${ranking}`);
    assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: ranking does not name decisions`]);
  });
});

describe("checkPackage output rules", () => {
  const RULES_FILE = "references/output-rules.md";
  const EVIDENCE_FILE = "references/evidence-rules.md";
  const HEADINGS = [
    "## 1. Template",
    "## 2. IDs",
    "## 3. Citations",
    "## 4. Open conflicts",
    "## 5. Diagrams",
    "## 6. Corrections",
  ];

  test("names a missing output rules file", () => {
    const copy = copyPackage();
    rmSync(join(copy, RULES_FILE));
    assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: missing`]);
  });

  for (const heading of HEADINGS) {
    test(`names a missing heading ${heading}`, () => {
      const copy = copyPackage();
      rewrite(copy, RULES_FILE, (text) => text.replace(`${heading}\n`, "\n"));
      assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: no heading ${heading}`]);
    });
  }

  test("names a heading demoted to a lower level", () => {
    const copy = copyPackage();
    rewrite(copy, RULES_FILE, (text) => text.replace("## 4. Open conflicts\n", "### 4. Open conflicts\n"));
    assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: no heading ## 4. Open conflicts`]);
  });

  test("names a heading whose number is wrong", () => {
    const copy = copyPackage();
    rewrite(copy, RULES_FILE, (text) => text.replace("## 5. Diagrams\n", "## 7. Diagrams\n"));
    assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: no heading ## 5. Diagrams`]);
  });

  test("names every missing heading in the order of the sections", () => {
    const copy = copyPackage();
    writeFileSync(join(copy, RULES_FILE), "# Output rules\n");
    assert.deepEqual(
      checkPackage(copy),
      HEADINGS.map((heading) => `${RULES_FILE}: no heading ${heading}`),
    );
  });

  test("reads a heading that ends in spaces or a carriage return", () => {
    const copy = copyPackage();
    rewrite(copy, RULES_FILE, (text) => text.replace("## 2. IDs\n", "## 2. IDs  \r\n"));
    assert.deepEqual(checkPackage(copy), []);
  });

  test("takes a heading of the evidence rules as no heading of the output rules", () => {
    const copy = copyPackage();
    rewrite(copy, RULES_FILE, (text) => text.replace("## 3. Citations\n", "\n"));
    rewrite(copy, EVIDENCE_FILE, (text) => `${text}\n## 3. Citations\n`);
    assert.deepEqual(checkPackage(copy), [`${RULES_FILE}: no heading ## 3. Citations`]);
  });

  test("names the evidence rules file before the output rules file", () => {
    const copy = copyPackage();
    rmSync(join(copy, RULES_FILE));
    rmSync(join(copy, EVIDENCE_FILE));
    assert.deepEqual(checkPackage(copy), [`${EVIDENCE_FILE}: missing`, `${RULES_FILE}: missing`]);
  });
});

describe("checkPackage templates", () => {
  const SAMPLE = readFileSync(join(repositoryRoot, "test/contract/sample-analysis.md"), "utf8");
  const SAMPLE_PATH = "templates/sample-analysis.md";

  function addTemplate(copy, path, text = SAMPLE) {
    mkdirSync(dirname(join(copy, path)), { recursive: true });
    writeFileSync(join(copy, path), text);
  }

  function changedSample(from, to) {
    assert.ok(SAMPLE.includes(from), `the sample holds ${from}`);
    return SAMPLE.replace(from, to);
  }

  function withSampleTemplate(text) {
    const copy = copyPackage();
    addTemplate(copy, SAMPLE_PATH, text);
    return copy;
  }

  function otherTemplate(document, { itm = "ITM", flw = "FLW", scn = "SCN" } = {}) {
    return SAMPLE.replace("document: sample-analysis", `document: ${document}`)
      .replaceAll("ITM", itm)
      .replaceAll("FLW", flw)
      .replaceAll("SCN", scn);
  }

  test("accepts the sample template unchanged", () => {
    assert.deepEqual(checkPackage(withSampleTemplate(SAMPLE)), []);
  });

  test("takes templates/README.md as no template", () => {
    const copy = copyPackage();
    writeFileSync(join(copy, "templates/README.md"), "# Templates\n\nNo frontmatter here.\n");
    assert.deepEqual(checkPackage(copy), []);
  });

  const BREACHES = [
    {
      name: "a missing key",
      text: () => changedSample("document: sample-analysis\n", ""),
      problems: ["missing key document"],
    },
    {
      name: "an unknown key",
      text: () => changedSample("document: sample-analysis\n", "document: sample-analysis\nauthor: me\n"),
      problems: ["unknown key author"],
    },
    {
      name: "a prefix outside the capital letter form",
      text: () => changedSample("  ITM: {", "  itm: {"),
      problems: ["ids.itm: the prefix must be 2 to 4 capital letters"],
    },
    {
      name: "no conflicts prefix",
      text: () => changedSample(", conflicts: true", ""),
      problems: [
        "ids: exactly one prefix must have conflicts: true, found 0",
        "ids.SCN.section: only the conflicts prefix may name ## Open conflicts",
      ],
    },
    {
      name: "a conflicts prefix outside the open conflicts section",
      text: () => changedSample('SCN: { section: "## Open conflicts"', 'SCN: { section: "## 2. Items"'),
      problems: ["ids.SCN.section: the conflicts prefix must name ## Open conflicts"],
    },
    {
      name: "a section that is not a heading of the body",
      text: () => changedSample('"## 2. Items"', '"## 9. Missing"'),
      problems: ["ids.ITM.section: ## 9. Missing is not a ## heading of the body"],
    },
    {
      name: "the wrong last two headings",
      text: () => changedSample("## Sources\n", "## Appendix\n"),
      problems: ["the last two ## headings must be ## Open conflicts and ## Sources, in that order"],
    },
  ];

  for (const { name, text, problems } of BREACHES) {
    test(`names ${name}, prefixed with the template path`, () => {
      assert.deepEqual(
        checkPackage(withSampleTemplate(text())),
        problems.map((problem) => `${SAMPLE_PATH}: ${problem}`),
      );
    });
  }

  test("names a document that differs from the file name", () => {
    const copy = copyPackage();
    addTemplate(copy, "templates/other.md");
    assert.deepEqual(checkPackage(copy), [
      'templates/other.md: document: "sample-analysis" must equal the file name without .md, other',
    ]);
  });

  test("names a prefix that two templates declare, with both paths", () => {
    const copy = withSampleTemplate(SAMPLE);
    addTemplate(copy, "templates/second.md", otherTemplate("second", { flw: "FLX", scn: "SCX" }));
    assert.deepEqual(checkPackage(copy), [
      `templates/second.md: prefix ITM is also declared by ${SAMPLE_PATH}`,
    ]);
  });

  test("names a shared conflicts prefix", () => {
    const copy = withSampleTemplate(SAMPLE);
    addTemplate(copy, "templates/second.md", otherTemplate("second", { itm: "ITX", flw: "FLX" }));
    assert.deepEqual(checkPackage(copy), [
      `templates/second.md: prefix SCN is also declared by ${SAMPLE_PATH}`,
    ]);
  });

  test("names every shared prefix, in the order of the ids", () => {
    const copy = withSampleTemplate(SAMPLE);
    addTemplate(copy, "templates/second.md", otherTemplate("second"));
    assert.deepEqual(checkPackage(copy), [
      `templates/second.md: prefix ITM is also declared by ${SAMPLE_PATH}`,
      `templates/second.md: prefix FLW is also declared by ${SAMPLE_PATH}`,
      `templates/second.md: prefix SCN is also declared by ${SAMPLE_PATH}`,
    ]);
  });

  test("names the first template that declares a prefix for each later one", () => {
    const copy = withSampleTemplate(SAMPLE);
    addTemplate(copy, "templates/second.md", otherTemplate("second", { flw: "FLX", scn: "SCX" }));
    addTemplate(copy, "templates/third.md", otherTemplate("third", { flw: "FLY", scn: "SCY" }));
    assert.deepEqual(checkPackage(copy), [
      `templates/second.md: prefix ITM is also declared by ${SAMPLE_PATH}`,
      `templates/third.md: prefix ITM is also declared by ${SAMPLE_PATH}`,
    ]);
  });

  test("accepts templates that declare different prefixes", () => {
    const copy = withSampleTemplate(SAMPLE);
    addTemplate(copy, "templates/second.md", otherTemplate("second", { itm: "ITX", flw: "FLX", scn: "SCX" }));
    assert.deepEqual(checkPackage(copy), []);
  });

  test("names a file that is neither README.md nor a template", () => {
    const copy = copyPackage();
    writeFileSync(join(copy, "templates/notes.txt"), "Not a template.\n");
    assert.deepEqual(checkPackage(copy), ["templates/notes.txt: neither README.md nor a template"]);
  });

  test("names a Markdown file below a subdirectory of templates", () => {
    const copy = copyPackage();
    addTemplate(copy, "templates/nested/sample-analysis.md");
    assert.deepEqual(checkPackage(copy), ["templates/nested/sample-analysis.md: neither README.md nor a template"]);
  });

  test("takes only the README.md of templates itself as no template", () => {
    const copy = copyPackage();
    addTemplate(copy, "templates/nested/README.md", "# Nested\n");
    assert.deepEqual(checkPackage(copy), ["templates/nested/README.md: neither README.md nor a template"]);
  });

  test("names every failure of every file in one run, each with its own path", () => {
    const copy = copyPackage();
    addTemplate(copy, "templates/a.md", otherTemplate("a", { itm: "ITA", flw: "FLA", scn: "SCA" }).replace("ids:\n", "extra: 1\nids:\n"));
    addTemplate(copy, "templates/b.md", otherTemplate("c", { itm: "ITB", flw: "FLB", scn: "SCB" }));
    writeFileSync(join(copy, "templates/notes.txt"), "Not a template.\n");
    assert.deepEqual(checkPackage(copy), [
      "templates/a.md: unknown key extra",
      'templates/b.md: document: "c" must equal the file name without .md, b',
      "templates/notes.txt: neither README.md nor a template",
    ]);
  });
});

describe("checkExtension", () => {
  const ANOTHER_STAGE = [
    "  {",
    '    command: "reveng-other",',
    '    description: "Another stage",',
    '    workflow: "reveng-absent.js",',
    "    timeLimitMs: 1,",
    "    args: () => ({}),",
    "  },",
    "];",
    "",
  ].join("\n");

  function withExtraCommand(copy, name) {
    rewrite(copy, "extensions/index.js", (text) =>
      text.replace(
        "export default function reveng(pi) {",
        `export default function reveng(pi) {\n  pi.registerCommand("${name}", { handler() {} });`,
      ),
    );
  }

  function withStageCommand(copy, command) {
    rewrite(copy, "extensions/stages.js", (text) =>
      text.replace('command: "reveng-doctor"', `command: "${command}"`),
    );
  }

  function withStageWorkflow(copy, workflow) {
    rewrite(copy, "extensions/stages.js", (text) =>
      text.replace('workflow: "reveng-doctor.js"', `workflow: "${workflow}"`),
    );
  }

  function withAnotherStage(copy) {
    rewrite(copy, "extensions/stages.js", (text) => text.replace(/\];\n$/, ANOTHER_STAGE));
  }

  function withoutEntryRenderer(copy) {
    rewrite(copy, "extensions/index.js", (text) =>
      text.replace(/^ *pi\.registerEntryRenderer\(.*\n/m, ""),
    );
  }

  test("accepts the repository root", async () => {
    assert.deepEqual(await checkExtension(repositoryRoot), []);
  });

  test("accepts an unchanged copy of the package", async () => {
    assert.deepEqual(await checkExtension(copyPackage()), []);
  });

  test("names a stage command that lacks the prefix", async () => {
    const copy = copyPackage();
    withStageCommand(copy, "doctor");
    assert.deepEqual(await checkExtension(copy), ["extensions/index.js: command doctor lacks reveng- prefix"]);
  });

  test("names a command that the extension registers outside its stages", async () => {
    const copy = copyPackage();
    withExtraCommand(copy, "extra");
    assert.deepEqual(await checkExtension(copy), ["extensions/index.js: command extra lacks reveng- prefix"]);
  });

  test("names every command that lacks the prefix, in registration order", async () => {
    const copy = copyPackage();
    withExtraCommand(copy, "extra");
    withStageCommand(copy, "doctor");
    assert.deepEqual(await checkExtension(copy), [
      "extensions/index.js: command extra lacks reveng- prefix",
      "extensions/index.js: command doctor lacks reveng- prefix",
    ]);
  });

  for (const command of ["doctor", "x-reveng-doctor", "reveng"]) {
    test(`names command ${command}, which does not start with reveng-`, async () => {
      const copy = copyPackage();
      withExtraCommand(copy, command);
      assert.deepEqual(await checkExtension(copy), [
        `extensions/index.js: command ${command} lacks reveng- prefix`,
      ]);
    });
  }

  test("names a stage whose workflow file does not exist", async () => {
    const copy = copyPackage();
    withStageWorkflow(copy, "reveng-missing.js");
    assert.deepEqual(await checkExtension(copy), [
      "extensions/stages.js: command reveng-doctor names missing workflow reveng-missing.js",
    ]);
  });

  test("names a stage whose workflow file was removed", async () => {
    const copy = copyPackage();
    rmSync(join(copy, "workflows/reveng-doctor.js"));
    assert.deepEqual(await checkExtension(copy), [
      "extensions/stages.js: command reveng-doctor names missing workflow reveng-doctor.js",
    ]);
  });

  test("names only the stages whose workflow is missing", async () => {
    const copy = copyPackage();
    withAnotherStage(copy);
    assert.deepEqual(await checkExtension(copy), [
      "extensions/stages.js: command reveng-other names missing workflow reveng-absent.js",
    ]);
  });

  test("names every stage whose workflow is missing, in table order", async () => {
    const copy = copyPackage();
    withAnotherStage(copy);
    withStageWorkflow(copy, "reveng-gone.js");
    assert.deepEqual(await checkExtension(copy), [
      "extensions/stages.js: command reveng-doctor names missing workflow reveng-gone.js",
      "extensions/stages.js: command reveng-other names missing workflow reveng-absent.js",
    ]);
  });

  test("names a result entry type that has no renderer", async () => {
    const copy = copyPackage();
    withoutEntryRenderer(copy);
    assert.deepEqual(await checkExtension(copy), ["extensions/index.js: no entry renderer for reveng-result"]);
  });

  test("names a result entry type whose renderer is registered for another type", async () => {
    const copy = copyPackage();
    rewrite(copy, "extensions/index.js", (text) =>
      text.replace("registerEntryRenderer(RESULT_ENTRY_TYPE,", 'registerEntryRenderer("reveng-other",'),
    );
    assert.deepEqual(await checkExtension(copy), ["extensions/index.js: no entry renderer for reveng-result"]);
  });

  function withRenamedEntryType(copy) {
    rewrite(copy, "extensions/report.js", (text) =>
      text.replace('RESULT_ENTRY_TYPE = "reveng-result"', 'RESULT_ENTRY_TYPE = "reveng-renamed"'),
    );
  }

  test("accepts a renderer that the extension registers for a renamed entry type", async () => {
    const copy = copyPackage();
    withRenamedEntryType(copy);
    assert.deepEqual(await checkExtension(copy), []);
  });

  test("names the renamed entry type when its renderer is not registered", async () => {
    const copy = copyPackage();
    withRenamedEntryType(copy);
    withoutEntryRenderer(copy);
    assert.deepEqual(await checkExtension(copy), ["extensions/index.js: no entry renderer for reveng-renamed"]);
  });

  test("names every kind of failure in one run", async () => {
    const copy = copyPackage();
    withExtraCommand(copy, "extra");
    withStageWorkflow(copy, "reveng-gone.js");
    withoutEntryRenderer(copy);
    assert.deepEqual(await checkExtension(copy), [
      "extensions/index.js: command extra lacks reveng- prefix",
      "extensions/stages.js: command reveng-doctor names missing workflow reveng-gone.js",
      "extensions/index.js: no entry renderer for reveng-result",
    ]);
  });

  test("names an extension module that is missing", async () => {
    const copy = copyPackage();
    rmSync(join(copy, "extensions/stages.js"));
    const failures = await checkExtension(copy);
    assert.equal(failures.length, 1);
    assert.match(failures[0], /^extensions: cannot be loaded: .*stages\.js/);
  });

  test("names an extension without a package entry file", async () => {
    const copy = copyPackage();
    rmSync(join(copy, "extensions/index.js"));
    const failures = await checkExtension(copy);
    assert.equal(failures.length, 1);
    assert.match(failures[0], /^extensions: cannot be loaded: .*index\.js/);
  });

  test("names a factory that throws, by the first line of its message", async () => {
    const copy = copyPackage();
    writeFileSync(
      join(copy, "extensions/index.js"),
      'export default function reveng() {\n  throw new Error("boom\\nsecond line");\n}\n',
    );
    assert.deepEqual(await checkExtension(copy), ["extensions: cannot be loaded: boom"]);
  });
});
