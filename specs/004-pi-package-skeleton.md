---
id: "004"
created: 2026-12-14
area: ["package", "install", "skills", "agents", "workflows", "docs"]
related: ["003"]
---

# Pi Package Skeleton — Specification

After `specs/003-retire-cli.md`, `main` holds no runtime code. This spec makes the repository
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
  step (validation, partitioning, audit) uses it.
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
  the versions the package was last smoke-tested with.
- In a workspace, `pi install -l <path to reveng>` makes the package's skills and agents
  available. `pi list` then shows reveng under "Project packages".

### 3.2 `reveng-step`

- `agents/reveng-step.md` defines an agent whose runner is a command, not a model. It
  inherits no project context, global context or skills. It declares no acceptance policy,
  because pi-subagents rejects one on a command runner.
- It reads its task on stdin and uses the first line that holds a JSON object of the form
  `{ "script": <absolute path>, "request": <JSON> }`. It ignores any other text that
  pi-subagents appends.
- It runs `script` with Node, gives it `request` as JSON on stdin, and returns the script's
  stdout as the step's output.
- If the script exits non-zero or prints nothing, the output is a JSON object with an
  `error` field that holds the script's stderr. The output is never empty.
- The agent definition holds no path into the package. Workflows pass absolute script paths
  that the trigger skill resolves (ADR 0003).

### 3.3 `reveng-doctor`

- `skills/reveng-doctor/SKILL.md` sets `disable-model-invocation: true`. A user starts it with
  `/skill:reveng-doctor`.
- The skill resolves the absolute paths of `workflows/reveng-doctor.js` and `scripts/` from its
  own location. It makes exactly one `subagent` call: the workflow path as a string,
  `async: false`, `cwd` set to the workspace, and the scripts directory and package root in
  `args`. Following ADR 0003 ("Parent reliability"), it names the forbidden actions: no
  inline script, no `workflow: true`, no reading files, no stop, steer, answer or retry.
- The workflow runs one `reveng-step` child with `scripts/doctor.mjs`. The script prints one
  JSON object, `{ "verdict": "ok" | "blocked", "checks": [ ... ] }`. Each check has a `name`,
  a `status` (`ok`, `warn` or `fail`) and a `detail`:
  - `package`: the reveng version from `package.json`.
  - `pi-subagents`: the installed version. A difference from `testedWith` is a `warn`, not a
    `fail` (ADR 0004 makes the audit fail closed on its own).
  - `node`: the Node version running the script.
  - `scripts`: the scripts directory exists and is readable.
  - `workspace`: the workspace path, and whether it is a Git repository. A non-Git workspace
    is a `warn`.

  The verdict is `blocked` when any check is `fail`.
- The skill replies with the workflow result and nothing else.

### 3.4 Workflows and scripts

- A workflow is a plain JavaScript statement body for the pi-subagents workflow sandbox. It
  receives every path through `args`. Its first lines are a comment that names its trigger
  skill and the `args` it expects.
- A script is a Node ES module that uses only Node's standard library. It reads one JSON
  request on stdin and writes one JSON result on stdout.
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
- It is a directory in this repository, not a separate Git repository. Running
  `pi install -l` inside it writes `fixture/.pi/`, which is gitignored. Every output
  directory a later spec writes under `fixture/` is gitignored too.

### 3.6 Verify

- `node --test` from the repository root runs every `test/*.test.mjs`. It exits 0 on a sound
  tree.
- `test/package.test.mjs` fails, and names the cause, when:
  - a path declared in `package.json` is missing;
  - a skill or agent lacks frontmatter, a `name` or a `description`;
  - a skill, agent or workflow name lacks the `reveng-` prefix;
  - a skill's `name` differs from its directory;
  - a workflow does not parse as an async function body;
  - a script does not parse as an ES module;
  - an agent definition holds a relative path to a script.
- Each script has a test that runs it with a JSON request and checks its JSON result.
  `scripts/doctor.mjs` is tested for each check status.
- `reveng-step` is tested by running its command with a task that has trailing appended text,
  a failing script and a silent script.

## 4. Documentation

- `AGENTS.md`:
  - "What this is" describes the pi package.
  - The Map lists `package.json`, `skills/`, `agents/`, `workflows/`, `scripts/`,
    `templates/`, `fixture/`, `test/`, `docs/adr/`, `specs/` and `rules/`.
  - Verify becomes `node --test`, plus the manual smoke run from section 5.
- `README.md` gains:
  - how to install the package into a workspace;
  - how to run `/skill:reveng-doctor`;
  - what the doctor's children can do: one Node script, no model;
  - a pointer to pi's containerisation docs for untrusted workspaces;
  - that no analysis trigger exists yet.
- `rules/coupling.md` adds:
  - `package.json` resource paths change together with the directory layout;
  - `testedWith` changes together with any change that relies on pi or pi-subagents
    behaviour;
  - a script changes together with its test.
- `.gitignore` adds `fixture/.pi/`.

## 5. Testing

- `node --test` exits 0 on the committed tree.
- `test/package.test.mjs` builds broken copies of the package in a temporary directory and
  shows a named failure for each case in section 3.6.
- Manual smoke run, against the fixture (it calls the parent model once):

  ```bash
  cd fixture && pi install -l .. --approve
  pi -p --approve --mode json --exclude-tools subagents_enable "/skill:reveng-doctor" < /dev/null
  ```

  Expected results:
  - The final message holds a JSON verdict, `ok` (or `blocked` with the failing check named).
  - In the JSON event stream, the parent makes exactly one `subagent` call, with a workflow
    path string and `async: false`.
  - The parent makes no `read` call on any file under `fixture/`.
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
