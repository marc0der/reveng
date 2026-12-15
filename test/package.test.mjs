import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkPackage } from "./lib/check-package.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const packageEntries = ["package.json", "extensions", "skills", "agents", "workflows", "scripts", "templates"];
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
    writeFileSync(join(copy, "skills/reveng-doctor/SKILL.md"), "No frontmatter here.\n");
    assert.deepEqual(checkPackage(copy), ["skills/reveng-doctor/SKILL.md: no frontmatter"]);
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
    rewrite(copy, "skills/reveng-doctor/SKILL.md", (text) => text.replace(/^name:.*\n/m, ""));
    assert.deepEqual(checkPackage(copy), ["skills/reveng-doctor/SKILL.md: no name"]);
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
    rewrite(copy, "skills/reveng-doctor/SKILL.md", (text) => text.replace(/^description:.*\n/m, ""));
    assert.deepEqual(checkPackage(copy), ["skills/reveng-doctor/SKILL.md: no description"]);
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
    renameSync(join(copy, "skills/reveng-doctor"), join(copy, "skills/doctor"));
    rewrite(copy, "skills/doctor/SKILL.md", (text) =>
      text.replace(/^name:.*$/m, "name: doctor"),
    );
    assert.deepEqual(checkPackage(copy), ["skills/doctor/SKILL.md: name doctor lacks reveng- prefix"]);
  });

  test("names a workflow file that lacks the prefix", () => {
    const copy = copyPackage();
    renameSync(join(copy, "workflows/reveng-doctor.js"), join(copy, "workflows/doctor.js"));
    assert.deepEqual(checkPackage(copy), [
      "workflows/doctor.js: name doctor lacks reveng- prefix",
      "skills/reveng-doctor/SKILL.md: names missing workflow reveng-doctor.js",
    ]);
  });

  test("names a skill whose name differs from its directory", () => {
    const copy = copyPackage();
    rewrite(copy, "skills/reveng-doctor/SKILL.md", (text) =>
      text.replace(/^name:.*$/m, "name: reveng-other"),
    );
    assert.deepEqual(checkPackage(copy), [
      "skills/reveng-doctor/SKILL.md: name reveng-other differs from directory reveng-doctor",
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

  test("names a skill workflow that does not exist", () => {
    const copy = copyPackage();
    rewrite(copy, "skills/reveng-doctor/SKILL.md", (text) =>
      text.replace("workflows/reveng-doctor.js", "workflows/reveng-missing.js"),
    );
    assert.deepEqual(checkPackage(copy), [
      "skills/reveng-doctor/SKILL.md: names missing workflow reveng-missing.js",
    ]);
  });

  test("names a nested skill workflow that does not exist", () => {
    const copy = copyPackage();
    rewrite(copy, "skills/reveng-doctor/SKILL.md", (text) =>
      text.replace("workflows/reveng-doctor.js", "workflows/nested/reveng-doctor.js"),
    );
    assert.deepEqual(checkPackage(copy), [
      "skills/reveng-doctor/SKILL.md: names missing workflow nested/reveng-doctor.js",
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
    cpSync(join(copy, "skills/reveng-doctor"), join(copy, "skills/group/doctor"), { recursive: true });
    rewrite(copy, "skills/group/doctor/SKILL.md", (text) =>
      text.replace(/^name:.*$/m, "name: doctor"),
    );
    assert.deepEqual(checkPackage(copy), [
      "skills/group/doctor/SKILL.md: name doctor lacks reveng- prefix",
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
