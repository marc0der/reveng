---
id: "004"
created: 2026-12-14
area: ["package", "install", "skills", "agents", "workflows", "docs"]
amends: ["003"]
---

# Pi Package Skeleton — Specification

Amends `specs/003-retire-cli.md`. This spec replaces the README content rule and the AGENTS.md Verify text in its section 3.3. After spec 003, `main` holds no runtime code. This spec makes the repository
root a pi package that a workspace installs with `pi install`. It defines:

- the resource layout and naming;
- one shared model-free step agent, `reveng-step`;
- one diagnostic trigger, `reveng-doctor`, which proves the chain skill → workflow →
  model-free step;
- a fixture workspace;
- the Verify command.

The decisions behind it are in `docs/adr/0001-pi-package-distribution.md`,
`0002-skills-trigger-file-workflows.md` and `0003-validation-as-typed-steps.md`.

## 1. Problem

Every later spec (workspace manifest, lenses, PRD, decompose) needs:

- a place for its skills, agents, workflows, scripts and templates;
- a way to install them;
- a model-free step for its deterministic checks;
- a workspace to run against;
- a command that proves the repository is sound.

Without a skeleton, the first feature spec would have to invent all five at once.

## 2. Rule

- The repository root is a pi package. `package.json` declares the skills in `skills/` and
  the agents in `agents/`. Workflows live in `workflows/`, scripts in `scripts/` and output
  templates in `templates/`.
- Every skill, agent and workflow name starts with `reveng-`.
- `reveng-step` is the only way a workflow runs a package script. Every later deterministic
  step (validation, partitioning, audit) uses it. A step's output is at most 60 KiB.
- `reveng-doctor` checks an installation. No child in its workflow uses a model.
- `fixture/` holds an invented Java/Spring and PostgreSQL application with prepared evidence.
  Each spec smoke-tests against it.
- `node --test` is the Verify command. It needs no pi, no model and no npm dependencies.

## 3. Behaviour

### 3.1 `package.json`

- `"name": "reveng"`, `"version": "0.3.0"`, the `pi-package` keyword, and no `dependencies`.
- `"pi": { "skills": ["./skills"], "subagents": { "agents": ["./agents"] } }`. It declares no
  extensions, prompts or themes.
- `"reveng": { "testedWith": { "pi": "<version>", "pi-subagents": "<version>" } }` records
  the versions the package was last smoke-tested with. Until the first smoke run of the
  package, it holds the versions that spikes S1 to S5 used: pi `1.7.0` and pi-subagents
  `0.87.0`. That smoke run confirms or replaces them.
- In a workspace, `pi install -l <path to reveng>` makes the package's skills and agents available when pi-subagents is installed (`pi install npm:pi-subagents`) and Node 22 or later is on PATH. `pi list` then shows reveng under "Project packages".

### 3.2 `reveng-step`

- `agents/reveng-step.md` defines an agent whose runner is a command, not a model. It
  inherits no project context, global context or skills. It declares no acceptance policy,
  because pi-subagents rejects one on a command runner.
- It reads its task on stdin and uses the first line that holds a JSON object of the form
  `{ "script": <absolute path>, "request": <JSON> }`. It ignores all other text. pi-subagents puts a `<System instructions>` block and a `<Task>` line before the task, and an acceptance section after it. If no line matches, the output is `{ "error": "no request line" }`.
- It runs `script` with Node, gives it `request` as JSON on stdin, and returns the script's
  stdout as the step's output. pi-subagents keeps only the last 64 KiB of a step's output, so
  when the stdout is over 60 KiB the output is `{ "error": "result over 60 KiB" }`. A script
  whose result can be larger writes it to a file named in its request. It prints that path
  and the data the workflow needs to continue, because the workflow sandbox cannot read files.
- If the script exits non-zero or prints nothing, the output is a JSON object with an
  `error` field that holds the script's stderr. The output is never empty.
- The agent definition holds no path into the package. Workflows pass absolute script paths
  that the trigger skill resolves (ADR 0003).

### 3.3 `reveng-doctor`

- `skills/reveng-doctor/SKILL.md` sets `disable-model-invocation: true`. A user starts it with
  `/skill:reveng-doctor`.
- The skill resolves the absolute paths of `workflows/reveng-doctor.js` and `scripts/` from its
  own location. It makes exactly one `subagent` call: the workflow path as a string,
  `async: false`, `cwd` set to the workspace, and the scripts directory, the package root and the workspace path in `args`. Following ADR 0003 ("Parent reliability"), it names the forbidden actions: no
  inline script, no `workflow: true`, no reading files except the pi-subagents skill, no stop, steer, answer or retry.
- The workflow runs one `reveng-step` child with `scripts/doctor.mjs`. It returns the
  script's JSON object unchanged. If the step output is not a JSON object with a `verdict`, it
  returns `{ "verdict": "blocked", "checks": [ { "name": "step", "status": "fail",
  "detail": <the step output or error> } ] }`. The script prints one
  JSON object, `{ "verdict": "ok" | "blocked", "checks": [ ... ] }`. Each check has a `name`,
  a `status` (`ok`, `warn` or `fail`) and a `detail`:
  - `package`: the reveng version from `package.json`.
  - `pi-subagents`: the `version` in the `package.json` of the copy that pi installed for
    the scope whose settings declare `npm:pi-subagents`. The doctor checks the workspace's
    `.pi/settings.json` first, then `~/.pi/agent/settings.json`; the user-scope copy is under
    `~/.pi/agent/npm/node_modules/` and the project-scope copy under the workspace's
    `.pi/npm/node_modules/`. The request can name the user agent directory; without one, the
    doctor uses `~/.pi/agent`. A version that cannot be found is a `warn` with detail
    `unknown`. A difference from `testedWith` is a `warn`, not a
    `fail` (ADR 0004 makes the audit fail closed on its own).
  - `node`: the Node version running the script.
  - `scripts`: the scripts directory exists and is readable.
  - `workspace`: the workspace path, and whether it is a Git repository. A workspace is a Git
    repository when it holds `.git`. A non-Git workspace is a `warn`.

  `package` is `fail` when `package.json` cannot be read. `node` is `fail` below Node 22,
  and `ok` otherwise. `scripts` is `fail` when the directory cannot be listed. The verdict is
  `blocked` when any check is `fail`.
- The skill replies with the workflow result and nothing else.
- If neither `subagent` nor `subagents_enable` exists, the skill replies `pi-subagents is not installed` and stops.

### 3.4 Workflows and scripts

- A workflow is a plain JavaScript statement body for the pi-subagents workflow sandbox. It
  uses top-level `await` or Promise chains. It never contains the word `async` or `import(`,
  and its `runs.run` keys match `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`. It
  receives every path through `args`. Its first lines are a comment that names its trigger
  skill and the `args` it expects.
- A script is a Node ES module that uses only Node's standard library. It reads one JSON
  request on stdin, writes one JSON result on stdout, and exits 0 whenever it wrote a
  result, including a `blocked` verdict or a `fail` check. A non-zero exit means the script
  itself failed.
- `templates/` holds only a `README.md` that states its purpose. The output-contract spec
  fills it.

### 3.5 Fixture

- `fixture/` is an invented order-approval application, about 20 files, with no real client
  material. It provides at least one input for each lens:
  - HTML mockups of two or three screens;
  - one interview transcript summary;
  - one documentation page;
  - Spring source: controllers, a service, JPA entities and Thymeleaf templates;
  - PostgreSQL source: a schema, a PL/pgSQL function and a trigger.
- It contains no `.js`, `.mjs` or `.cjs` files, so `node --test` never picks it up.
- It has its own `AGENTS.md` with a line that contains `CANARY`, for isolation checks
  (ADR 0004).
- It is a directory in this repository. A smoke run never runs inside it. It copies
  `fixture/` to a new temporary directory outside the repository, runs `git init` there, and
  installs reveng in the copy. Every output
  directory a later spec writes under `fixture/` is gitignored too.

### 3.6 Verify

- `node --test` from the repository root runs every file that Node's default test patterns match, including every `.js`, `.mjs` and `.cjs` file under `test/`. Tests write broken inputs to their temporary directory and never store them under `test/`. It exits 0 on a sound
  tree.
- `test/package.test.mjs` fails, and names the cause, when:
  - a path declared in `package.json` is missing;
  - a skill or agent lacks frontmatter, a `name` or a `description`;
  - a skill, agent or workflow name lacks the `reveng-` prefix;
  - a skill's `name` differs from its directory;
  - a workflow does not parse as an async function body, contains `async` or `import(`, or
    uses a `runs.run` key that does not match the key pattern;
  - a script does not parse as an ES module;
  - an agent definition's `runner.command` or `runner.args` holds a string that starts with `/`, `./` or `../`, or that ends in `.js`, `.mjs` or `.cjs`;
  - a workflow names an agent that no file in `agents/` defines, or a script that is not in `scripts/`; a skill names a workflow file that does not exist.
- Each script has a test that runs it with a JSON request and checks its JSON result.
  `scripts/doctor.mjs` is tested for every status each check can take, as listed above. The
  paths it inspects are passed in its request.
- `scripts/doctor.mjs` exits 0 when its verdict is `blocked`.
- `workflows/reveng-doctor.js` is run as an async function body with a stub `runs.run`. The
  stub returns a verdict, an `error` object and an empty output in turn, and the test checks
  each return value.
- `reveng-step` is tested by running its command with stdin in the shape pi-subagents sends (a `<System instructions>` block, a `<Task>` line, the task, then an appended section), with stdin that holds no request line,
  a failing script, a silent script and a script that prints 70 KiB.

## 4. Documentation

- `AGENTS.md`:
  - "What this is" describes the pi package.
  - The Map lists `package.json`, `skills/`, `agents/`, `workflows/`, `scripts/`,
    `templates/`, `fixture/`, `test/`, `docs/adr/`, `specs/` and `rules/`.
  - Verify becomes `node --test`, plus the manual smoke run from section 5.
- `README.md` gains:
  - the prerequisites: pi, pi-subagents and Node on PATH, at the versions in `testedWith`;
  - how to install the package into a workspace;
  - how to run `/skill:reveng-doctor`;
  - what the doctor's children can do: one Node script, no model;
  - a pointer to pi's containerisation docs for untrusted workspaces;
  - that no analysis trigger exists yet.
- `rules/coupling.md` adds:
  - `package.json` resource paths change together with the directory layout;
  - every change under `skills/`, `agents/` or `workflows/` is smoke-run before it is committed, and the same commit sets `testedWith` to the versions of that run;
  - a script changes together with its test.

## 5. Testing

- `node --test` exits 0 on the committed tree.
- `test/package.test.mjs` builds broken copies of the package in a temporary directory and
  shows a named failure for each case in section 3.6.
- Manual smoke run, against the fixture (it calls the parent model once):

  ```bash
  ws=$(mktemp -d) && cp -r fixture/. "$ws" && cd "$ws" && git init -q && pi install -l <path to reveng> --approve
  pi -p --approve --mode json --exclude-tools subagents_enable "/skill:reveng-doctor" < /dev/null
  ```

  Expected results:
  - The final message holds a JSON verdict, `ok` (or `blocked` with the failing check named).
  - In the JSON event stream, the parent makes exactly one `subagent` call, with a workflow
    path string and `async: false`.
  - The parent makes no `read`, `bash`, `edit` or `write` call, except one `read` of the
    pi-subagents `SKILL.md`. A second run without `--exclude-tools subagents_enable` meets
    the same expectations, plus one `subagents_enable` call.
  - The only workflow child is `reveng-step`.

## 6. Accepted risks

- **The parent model can still deviate from the trigger skill** (ADR 0003). The doctor's smoke
  run shows it early. The workspace-manifest spec decides the long-term launch path.
- **A GitHub install is documented, not tested.** The smoke run uses a local path (ADR 0001).
- **Version drift is advisory.** A package cannot pin pi-subagents. The doctor warns, and the
  read audit fails closed (ADR 0004).
- **No automated end-to-end test.** The smoke run needs a model and credentials, so it stays
  manual.

## 7. Out of scope

- The workspace manifest and `reveng-init`.
- The evidence skill, output templates, validators, partition and audit steps.
- Any lens, PRD or decompose behaviour.
- Porting prompts or skills from `v0.2.1`.
- Publishing to npm.
