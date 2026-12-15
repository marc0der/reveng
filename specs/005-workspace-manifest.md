---
id: "005"
created: 2026-12-15
area: ["package", "init", "skills", "workflows", "workspace", "docs"]
amends: ["004"]
---

# Workspace Manifest and Launcher — Specification

Amends `specs/004-pi-package-skeleton.md`. This spec replaces:

- in section 2, the `reveng-doctor` bullet and the rule that Verify needs no npm dependencies;
- in section 3.1, the rules "no `dependencies`" and "declares no extensions";
- section 3.3 (`reveng-doctor`);
- in section 3.2, the words "that the trigger skill resolves" (the extension resolves the paths);
- in section 3.4, the rule that a workflow's first comment names its trigger skill, and the rule
  that a script uses only Node's standard library (a script may also import the packages in
  `dependencies`);
- in section 4, the AGENTS.md Verify text;
- in section 3.6, the check that a skill names an existing workflow;
- in section 4, the README text about `/skill:reveng-doctor`;
- in section 5, the smoke run.

After spec 004, the package has one trigger, the `/skill:reveng-doctor` skill. A model reads the
skill and launches the doctor workflow. Reveng does not yet know where a workspace keeps its
evidence. This spec adds:

- `reveng.yaml`, a workspace manifest that says where each kind of evidence lives, what each
  lens reads, which house standards apply, the focus and where outputs go;
- a model-free validator for the manifest;
- `/skill:reveng-init`, an interview that writes the manifest;
- a pi extension with a shared launcher, so that a stage starts with a command and no model;
- `/reveng-doctor` as the first command, in place of the doctor skill.

The decisions behind it are in `docs/adr/0006-stage-triggers-are-extension-commands.md`, which
replaces the launch step of `0002-skills-trigger-file-workflows.md`, and in
`docs/adr/0007-stage-wakes-use-the-idle-wake-reservation.md`, which replaces the way ADR 0006
cancels the completion wake.

## 1. Problem

- Every later stage needs to know where the evidence is. Workspaces differ: the meta repo keeps
  source in `sira-reference/`, screenshots in `screenshots/png/` and their mockups in
  `screenshots/html/`. v0.2.1 forced one layout (`screenshots/`, `transcripts/`, `src/`), and
  running it on the meta repo needed a reshaped copy of the repository.
- A trigger skill depends on the model. In spike S4 the parent model did not follow the skill in
  two of nine runs (ADR 0003, "Parent reliability"). Every launch also costs tokens.

## 2. Rule

- `reveng.yaml` at the workspace root is the only place where reveng reads the workspace layout.
  The validator decides whether a manifest is valid. Every command and skill that reads the
  manifest uses it.
- The workspace root is the Git root of pi's working directory. Outside a Git repository, it is
  the working directory itself. When pi's working directory is inside a Git repository but is
  not its root, every stage command reports `blocked` with a `workspace` check, detail
  `start pi at <Git root>`, and `/skill:reveng-init` stops with the same message.
- A stage starts with an extension command. The command runs no model. It starts the stage's
  file workflow, waits for it, and reports the result. Only `/skill:reveng-init` is a skill.
- `/skill:reveng-init` writes only `reveng.proposed.yaml` and `reveng.yaml`. It never writes
  `CLAUDE.md`, `AGENTS.md` or any other file.
- The package may have npm `dependencies`. Verify is `npm ci && node --test`.

## 3. Behaviour

### 3.1 `reveng.yaml`

A YAML document with these top-level keys. Any other key makes the manifest invalid.

```yaml
version: 1
focus: >
  Rule administration in SIRA. Batch rules and the rule engine are out of scope.
standards:
  - docs/standards/simplified-technical-english.md
evidence:
  screenshots:
    paths: [screenshots/png/**/*.png]
    prepared: [screenshots/html/**/*.html]
  transcripts:
    paths: [transcripts/*.vtt]
    prepared: [transcripts/*_curated.txt]
  documentation:
    paths: [docs/synectics-documentation/wiki/**]
  application-source:
    paths: [sira-reference/sirawebsite/**, sira-reference/ruleconfigurationservice/**]
  database-source:
    paths: [sira-reference/SiraDatabase/**]
lenses:
  domain: [transcripts, documentation, screenshots]
  interaction: [screenshots, transcripts, documentation]
  application: [application-source]
  database: [database-source, application-source]
outputs:
  analyses: reveng/analyses/
  prd: reveng/PRD.md
  features: reveng/features/
```

- `version` is `1`. It is required.
- `focus` is optional text. It states the scope and the exclusions. Every model agent of every
  stage gets it in its task; model-free steps do not.
- `standards` is an optional list of files. Every agent that writes an analysis, the PRD or a
  feature specification reads them before it writes; evidence readers and model-free steps do
  not.
- `evidence` is required and names at least one kind. The kinds are exactly
  `screenshots`, `transcripts`, `documentation`, `application-source` and `database-source`.
  Each kind has:
  - `paths`: the raw evidence;
  - `prepared`: the prepared form of that evidence, such as HTML mockups of screenshots or
    curated transcripts.

  Both are lists of files, directories or globs. A kind needs at least one of the two. A
  directory means every file below it. A glob supports only `*` (any characters except `/`), `?`
  (one character except `/`) and `**` (zero or more directories). A glob that ends in `/**`
  selects every file below that directory; otherwise a glob selects only the files it matches.
  Neither a directory nor a glob selects a file inside a
  directory whose name starts with `.`, unless the entry names that directory. The same holds for a
  file whose name starts with `.`, unless the entry names that file. A path leaves the
  workspace when it resolves outside the workspace root after symbolic links are followed.
  Only files count as matches.
- `lenses` is required and has exactly the keys `domain`, `interaction`, `application` and
  `database`. Each lists the evidence kinds that the lens reads. An empty list means the stage
  skips that lens and records why.
- A lens reads the `prepared` form of a kind when the kind has one, and its `paths` otherwise.
  A lens never reads raw `screenshots` or raw `transcripts`.
- `outputs` is required and has exactly the keys `analyses` (a directory), `prd` (a `.md` file)
  and `features` (a directory). A directory value ends in `/`.

The defaults that `/skill:reveng-init` proposes:

- `lenses` as in the example above, minus every kind that the proposed `evidence` does not
  define; a list that becomes empty is proposed as `[]`;
- `outputs` as `reveng/analyses/`, `reveng/PRD.md` and `reveng/features/`.

### 3.2 Validator

- `scripts/manifest.mjs` follows the script contract of spec 004, section 3.4. Its request is
  `{ "workspace": <absolute path>, "manifest": <path relative to the workspace> }`. The
  `manifest` field defaults to `reveng.yaml`.
- It prints one JSON object:
  `{ "valid": <boolean>, "errors": [...], "warnings": [...], "lenses": {...} }`.
  - Each error and warning has a `field` (a dotted path such as `evidence.transcripts.prepared`)
    and a `message`.
  - `lenses` has one entry per lens: `{ "ready": <boolean>, "reason": <text> }`.
  - `valid` is true when `errors` is empty.
- These are errors:
  - the file is missing or is not a YAML mapping;
  - a missing or unknown key, a wrong type, or a `version` other than `1`;
  - an `evidence` mapping with no kind, a kind with neither `paths` nor `prepared` (or with both
    empty), or an `analyses` or `features` value that does not end in `/`;
  - an evidence kind outside the five;
  - an absolute path, or a path that leaves the workspace;
  - a `paths` or `prepared` entry that matches no file;
  - a `standards` file that does not exist;
  - a lens that names a kind that `evidence` does not define;
  - an evidence entry that could select a file of any name below `analyses` or
    `features`, or the `prd` file (for example `docs/**` or `docs/**/*.html` with
    `docs/reveng/`), judged from the paths alone, whether or not the output exists yet,
    or a `prd` value that does not end in `.md`.
- A lens is not ready when it reads `screenshots` or `transcripts` and that kind has no
  `prepared` entry. The reason names the kind and says that it must be prepared first. A lens
  with an empty list is not ready, and the reason says that the manifest skips it. Neither case
  is an error.
- An evidence kind that no lens reads is a warning.
- A `screenshots` or `transcripts` kind whose `paths` entries match more files than its
  `prepared` entries match is a warning that gives both counts.
- The validator reads only the manifest and file names. It never reads the content of an
  evidence file.

### 3.3 Extension and launcher

- `package.json` declares `"extensions": ["./extensions/index.js"]` under `pi`. Every other
  module in `extensions/` is imported by that file. The extension loads
  without a build step.
- The extension finds its own package root, `workflows/` and `scripts/` from its own location.
  It passes absolute paths to every workflow.
- The extension imports no package from `dependencies` when it loads. It registers every
  command even when no package in `dependencies` resolves.
- Before `ping`, the launcher compares pi's working directory with its Git root. Below the root,
  it reports the `workspace` check and starts nothing.
- The launcher, shared by every stage command:
  - starts a workflow through the pi-subagents RPC (`spawn` on `subagents:rpc:v1:request`,
    ADR 0006). The request names the workflow by absolute path, with `cwd` set to the
    workspace root, the stage's `args` and `control: { enabled: false }`;
  - if the `spawn` reply is a refusal, reports at once a `blocked` verdict with a `spawn` check
    whose detail is the refusal's code and message, and waits for nothing;
  - if the run ends with a status other than `completed`, reports a `blocked` verdict with a
    `run` check that names the status;
  - waits for the `subagent:async-complete` event that carries the run id from the `spawn`
    reply, and returns the workflow's result;
  - gives up after a time limit that each command sets: it sends `stop` for its run, waits up
    to 10 seconds for the reply, and reports a `blocked` verdict with a `timeout` check whose
    detail says whether the stop was acknowledged;
  - leaves no timer behind except a reservation release of at most 2 seconds, and no listener
    except the handlers that the extension registers once at load, so a print-mode run exits
    within 2 seconds of the end of the command;
  - keeps its run id after the command ends, until the completion notice for that run
    arrives. It takes pi-subagents' idle-wake reservation when a child of its run completes
    and just before it sends `stop` for its run, and releases it 2 seconds later or when a run
    starts (ADR 0007). A notice about its run or the run's children (`subagent-notify` matched
    by `details.runs[].runId`, `subagent-incremental-child-notify` matched by its
    `Workflow run: <id>` line) then starts no model turn and leaves pi-subagents out of its
    user-stop hold. After the command, a completion of any other background run still starts
    a model turn, except inside the collision window of ADR 0007;
  - cancels, as a fallback, any model turn that a notice about its own run still starts. It
    never cancels a turn that anything else starts, nor a grouped notice that also reports
    another run.
- No pi-subagents notice about the command's run reaches the model in a later turn: a `context`
  handler drops each notice whose runs are all the launcher's own. A grouped notice that also
  reports another run stays. The session keeps these notices across a `/reload` or a resumed
  session, but the extension then starts again with no run ids. The launcher's own runs
  therefore also include every run that a result entry in the session names.
- If pi-subagents does not answer a `ping` within 5 seconds, the command reports
  `{ "verdict": "blocked", "checks": [ { "name": "pi-subagents", "status": "fail", "detail": "pi-subagents is not installed" } ] }`
  and starts nothing.
- A command reports its result in two ways. In the TUI and RPC modes, it adds the result to the
  session as a custom entry, which pi keeps out of the model's context and RPC mode reports as an
  `entry_appended` event. The extension registers an entry renderer for that entry type, so the
  TUI shows the verdict and every check. In print mode, with or without `--mode json`, it writes
  the result as one line of JSON to stderr, with both a Node-run and a Bun-compiled pi (a
  Bun-compiled pi sends `console.log` output to stdout); stdout stays empty in text mode and
  holds only the event stream in JSON mode. The entry also holds the run id when the command
  started a run. In print mode, the command adds that entry too, so that a resumed session
  knows the run.
- A command asks no question. It reads everything it needs from its arguments and the manifest.

### 3.4 `/reveng-doctor`

- The extension registers the `reveng-doctor` command. `skills/reveng-doctor/` is deleted.
- The command runs `workflows/reveng-doctor.js` through the launcher, with a time limit of
  2 minutes. The workflow, its `args`, `reveng-step` and the checks of spec 004, section 3.3,
  stay as they are, plus two checks, except that the workflow's first comment names the
  `/reveng-doctor` command.
- The new checks are `dependencies` and `manifest`. `dependencies` is `ok` when every package in
  `dependencies` resolves from the package root, and `fail` with detail
  `run npm ci in <package root>` otherwise; the doctor still reports every other check, and
  `manifest` is then `fail` with the same detail. `scripts/doctor.mjs` runs the validator on the
  workspace's `reveng.yaml`:
  - no `reveng.yaml`: `warn`, detail `no reveng.yaml; run /skill:reveng-init`;
  - not valid: `fail`, with the first three errors as the detail;
  - valid, with any lens not ready: `warn`, naming those lenses;
  - valid, with every lens ready and no warning: `ok`; valid, with a warning: `warn`, naming the
    first warning.
- The verdict rule of spec 004 still holds: `blocked` when any check is `fail`.

### 3.5 `/skill:reveng-init`

- `skills/reveng-init/SKILL.md` sets `disable-model-invocation: true`. A user starts it with
  `/skill:reveng-init`.
- The skill:
  1. Finds the workspace root. If `reveng.yaml` exists, it loads it as the starting point.
  2. Explores the repository: the directory tree, file counts and sizes per directory and file
     type, and the names of files. It may read a README or an agent guide as a hint, but it
     treats the layout as the evidence. It reads no evidence file in full.
  3. Proposes a manifest. It maps each folder it finds to an evidence kind, a `prepared` form
     where one exists, the default `lenses` and `outputs`, and any files whose names look like
     house standards. It makes no assumption about the stack or about documentation; it
     proposes only what it finds.
  4. Checks that the validator runs, then writes the proposal to `reveng.proposed.yaml` and
     runs the validator on it.
  5. Shows the user the proposal, any validator errors and warnings and, when `reveng.yaml`
     exists, what changes. It asks the user to confirm or correct the mapping, and to state the
     focus, the standards and the outputs.
  6. Applies the user's corrections, writes `reveng.proposed.yaml` again and runs the validator
     again.
  7. When the user confirms and the validator reports `valid`, renames `reveng.proposed.yaml` to
     `reveng.yaml`.
- The skill runs the validator as `node <package>/scripts/manifest.mjs` with the request on
  stdin. It never writes `reveng.yaml` while the validator reports errors.
- If the validator cannot run, the skill shows its error and the `npm ci` hint, writes
  nothing, and stops.
- In print mode, the run ends after step 5, because nobody answers. `reveng.proposed.yaml` holds
  the proposal and `reveng.yaml` is unchanged.
- The skill writes in British English. It never writes any file except `reveng.proposed.yaml`
  and `reveng.yaml`.

### 3.6 Package and Verify

- `package.json`:
  - lists a YAML parser under `dependencies`;
  - keeps `"version": "0.3.0"`;
  - declares `extensions` as in section 3.3.
- `package-lock.json` is committed. Verify is `npm ci && node --test` from the repository root.
- A workflow's first comment names the command or skill that starts it, and the `args` it
  expects.
- `test/package.test.mjs` fails, and names the cause, when:
  - an extension command names a workflow that does not exist;
  - the extension registers a command whose name lacks the `reveng-` prefix;
  - a script imports a package that is not in `dependencies`;
  - the extension registers no entry renderer for its result entry type;
  - the extension imports a package from `dependencies` at load time.
- `scripts/manifest.mjs` is tested for every error, warning and lens state in section 3.2, and
  for `dir/**` selecting every file below `dir/`.
  Every test builds its workspace in a temporary directory.
- `scripts/doctor.mjs` is tested for each `manifest` status in section 3.4.
- The launcher is tested without pi, with a stand-in for pi's command registry and event bus:
  - the `spawn` request names the workflow by absolute path, with `cwd`, `args` and
    `control: { enabled: false }`;
  - a completion for another run id is ignored;
  - a refused `spawn` reports `blocked` at once with a `spawn` check;
  - a run that ends with a status other than `completed` reports `blocked` with a `run` check;
  - the time limit reports `blocked`;
  - the time limit sends `stop` for its own run;
  - no timer stays active more than 2 seconds after the command ends, and no listener except
    the load-time handlers;
  - a completion of a child of its own run, and its own `stop`, take the idle-wake
    reservation, which is released after 2 seconds or at the next run start; a completion of
    another run takes none;
  - the fallback cancels only a turn started by a notice about its own run, not a grouped
    notice that also reports another run;
  - a notice about its own run is dropped from the model's context, and a grouped notice that
    also reports another run is kept;
  - after `session_start`, a newly loaded extension drops a notice about a run that a result
    entry in the session names;
  - a missing `ping` reply reports that pi-subagents is not installed;
  - a working directory below the Git root reports `blocked` with detail
    `start pi at <Git root>` and sends no `spawn`.

## 4. Documentation

- `README.md`:
  - replaces `/skill:reveng-doctor` with `/reveng-doctor`, and says that it runs no model;
  - describes `/skill:reveng-init` and `reveng.yaml`, with the example from section 3.1;
  - says that a local install (`pi install -l <path>`) needs `npm ci` in the reveng checkout
    first, because pi does not install a local package's dependencies.
- `AGENTS.md`:
  - the Map adds `extensions/` and `reveng.yaml`;
  - Verify becomes `npm ci && node --test`, plus the smoke runs in section 5.
- `rules/coupling.md` RULE-008 covers changes under `extensions/` too.

## 5. Testing

- `npm ci && node --test` exits 0 on the committed tree.
- Smoke runs, each against a copy of the fixture (spec 004, section 3.5). Start each with:

  ```bash
  ws=$(mktemp -d) && cp -r fixture/. "$ws" && cd "$ws" && git init -q && pi install -l <path to reveng> --approve
  ```

  1. Doctor, no model:

     ```bash
     pi -p --approve --mode json "/reveng-doctor" < /dev/null
     ```

     - The run exits 0 within 60 seconds.
     - Stderr holds one JSON line with a verdict. `manifest` is `warn` with
       `no reveng.yaml; run /skill:reveng-init`.
     - Stdout holds only JSON events.
     - The event stream holds no assistant message.
  2. Init in print mode (calls the model):

     ```bash
     pi -p --approve --mode json "/skill:reveng-init" < /dev/null
     ```

     - `reveng.proposed.yaml` exists and the validator reports it `valid`.
     - It maps `evidence/screens/*.html` as `prepared` screenshots,
       `evidence/interviews/` as `prepared` transcripts, `evidence/docs/` as documentation,
       `evidence/source/app/` as application source and `evidence/source/db/` as database
       source. The Thymeleaf templates under `evidence/source/app/` are not screenshots.
     - `reveng.yaml` does not exist. No other file in the workspace changed.
  3. Doctor after init: copy `reveng.proposed.yaml` to `reveng.yaml` and run smoke 1 again.
     `manifest` is `ok`.
  4. Doctor in RPC mode, no model: send `{"type":"prompt","message":"/reveng-doctor"}` to
     `pi --mode rpc --approve`. The event stream holds one `entry_appended` event with the
     result, and no `agent_start` and no assistant message. A background `subagent` run that
     ends more than 2 seconds after `/reveng-doctor` still starts a model turn. A second prompt
     after the command sends no text from the run's notices to the provider.
- Manual run on the meta repo (`main`): run `/skill:reveng-init` in the TUI, confirm the mapping,
  then run `/reveng-doctor`. `manifest` is `ok` or `warn` only.

## 6. Accepted risks

- **The wake suppression depends on undocumented details** (ADR 0007): the shape and 10-second
  window of pi-subagents' idle-wake reservation, `details.runs[].runId` on the completion
  notice, and the `Workflow run: <id>` line of the child notice. If pi-subagents changes one,
  stage notices start turns again; the fallback cancels them at no token cost but leaves the
  user-stop hold. Smoke run 4 and `testedWith` catch it.
- **Collision window.** For up to 2 seconds after each child of a stage run completes, another
  run's notice wakes nobody, and a grouped notice that reports a stage run and another run stays
  in the context (ADR 0007).
- **Runs without children.** A stage run whose final notice follows no child completion gets no
  reservation; the fallback cancels its turn and leaves the user-stop hold.
- **Init quality depends on the model.** The proposal can map a folder to the wrong kind. The
  user confirms every mapping, and the validator checks the structure, not the meaning.
- **Globs are checked when the validator runs.** Evidence added later is picked up; evidence
  removed later makes the manifest invalid at the next check.
- **A local install needs `npm ci` by hand.** pi installs dependencies only for git and npm
  sources.

## 7. Out of scope

- Any stage that reads evidence: lenses, `/reveng-analyse`, the PRD and `/reveng-decompose`.
- Preparing evidence (Spec 013). This spec only records `prepared` paths and reports a lens as
  not ready.
- Named workflow resources and `runs.host` (ADR 0006). `reveng-step` stays the way to run a
  script.
- The evidence skill and the output contract (Spec 006).
- Publishing to npm.
