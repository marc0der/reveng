---
id: "003"
created: 2026-12-14
area: ["cli", "install", "init", "runner", "sandbox", "agents", "skills", "hooks", "docs"]
supersedes: ["001", "002"]
---

# Retire the CLI — Specification

Supersedes `specs/001-reveng-cli.md` and `specs/002-workspace-distribution.md`. Reveng today is
a Bash CLI that runs Claude Code agents and skills, installed by `install.sh` and copied into a
workspace by `reveng init`. Reveng is being rebuilt as a pi package, which later specs define
(see `docs/adr/0001-pi-package-distribution.md`). This spec ends the CLI. The last CLI version
gets a release tag, and every CLI runtime file leaves `main`, so the pi package can use the
repository root without a transition layout.

## 1. Problem

Two reveng implementations cannot share `main` cleanly:

- pi-subagents loads every Markdown file under a package's agents directory. The Claude Code
  `agents/<name>/AGENT.md` files would load as pi agents if the package used `agents/`.
- Keeping the CLI would force the pi package into a subdirectory such as `pi/`. When the CLI
  goes, the package would need a second, breaking move to the root.
- `main` would carry two sets of docs, two install paths and two sandboxes. Readers and
  agents working on the repository could not tell which one is current.

The CLI's content, its prompts and analysis structure, still matters: later specs port it.
Its runtime does not.

## 2. Rule

- The last commit that holds the CLI sets the CLI version to `0.2.1` and carries the
  annotated tag `v0.2.1` (message `Release 0.2.1`), pushed to `origin` before the deletion
  commit is pushed. This is the final CLI feature release. If a Claude Code change breaks it, a `v0.2.x` fix release cut from `v0.2.1` may pin `CLAUDE_CODE_VERSION`; `main` still holds no CLI.
- The next commit deletes every CLI runtime file from `main` and, in the same commit, makes every change in section 3.3.
- Later specs port prompts and skills from `v0.2.1`. They read the files from the tag, not
  from `main`.
- Until the pi package ships a trigger that writes an analysis (the `reveng-doctor` diagnostic does not count), `main` has no working pipeline. The README
  says so and names `v0.2.1` as the version to use.

## 3. Behaviour

### 3.1 Final CLI release

- `reveng version` at tag `v0.2.1` prints `reveng 0.2.1`.
- `git show v0.2.1:<path>` returns every file this spec deletes, unchanged apart from the
  version string.
- A new user installs with `git checkout v0.2.1 && ./install.sh`; a user with an earlier install adds `--update`. The README on `main` gives both commands.

### 3.2 Deletion from `main`

After this spec, `main` no longer holds:

- `reveng`
- `install.sh`
- `container/` (`Dockerfile`, `devcontainer.json`)
- `hooks/` (`hooks.json`)
- `agents/` (all eight Claude Code agents)
- `skills/` (`curate-transcript`, `image-to-html`, `validate-mermaid`)
- `templates/` (`workspace-CLAUDE.md`)

`main` keeps `LICENSE`, `assets/`, `docs/`, `rules/`, `specs/`, `AGENTS.md`, `CLAUDE.md`,
`README.md` and `.gitignore`.

### 3.3 Repository after deletion

- `README.md` is rewritten. It keeps the mascot. It rewrites the tagline, Purpose and Lineage so that none says reveng extends or wraps Claude Code or ships as a CLI, and Lineage adds that the CLI ended at `v0.2.1`, and states that:
  - reveng is being rebuilt as a pi package;
  - `main` has no working pipeline yet;
  - the final CLI is tag `v0.2.1`, with install steps;
  - the design decisions are in `docs/adr/`.

  It holds only the mascot, a one-line description, Purpose, Lineage and a Status section
  that makes the four statements above, including the `v0.2.1` install steps. Every other
  current section is removed, including Permissions, Prerequisites, Installation,
  Uninstall, CLI Commands, Local Development, Project Structure, Input and Output,
  Component Map, Skills, Agents, Pipeline and Troubleshooting.
- `AGENTS.md`:
  - "What this is" describes the rebuild.
  - The Map lists only the paths that remain.
  - Verify states that there is no code to verify until the package skeleton lands.
  - The Rules list is unchanged.
- `rules/coupling.md` drops the rules that name deleted files: the README catalogue, shipped
  files, workspace layout, analysis and PRD contracts, and CLI surface. It keeps the rule that `AGENTS.md` is a runbook. Later specs add couplings for the pi package. RULE-006 keeps its number. Numbers 001 to 005 are retired and never reused.
- `rules/prompts.md` adds `workflows/` to its scope line; its rules are otherwise unchanged.
- `.gitignore` is unchanged.

## 4. Documentation

`README.md`, `AGENTS.md` and `rules/coupling.md`, as in section 3.3. Specs `001` and `002`
stay in `specs/` as history. This spec's `supersedes` key records that they no longer apply.

## 5. Testing

- `git cat-file -t v0.2.1` prints `tag`, and `git ls-remote --tags origin v0.2.1` prints
  one line. `git show v0.2.1:reveng | grep -c 'VERSION="0.2.1"'` prints `1`.
- At `v0.2.1`, `bash -n ./reveng`, `bash -n ./install.sh` and `shellcheck reveng install.sh` all exit 0.
- `git diff --stat v0.2.1^ v0.2.1` lists only `reveng` and `README.md`. The release commit
  changes the version string in `reveng`, the `reveng version` example in `README.md`, and the
  README install block, which becomes `git clone https://github.com/marc0der/reveng`,
  `cd reveng`, `git checkout v0.2.1`, `./install.sh`.
- On `main`, `git ls-files reveng install.sh container hooks templates/workspace-CLAUDE.md skills/curate-transcript skills/image-to-html skills/validate-mermaid 'agents/*/AGENT.md'` prints nothing.
- `grep -rn "reveng init\|reveng synth\|reveng sandbox\|install.sh" README.md AGENTS.md
  rules/` finds nothing, except the install steps for `v0.2.1` in the README.
- At `v0.2.1`, `REVENG_BIN_DIR=$(mktemp -d) REVENG_CONFIG_DIR=$(mktemp -d) ./install.sh` exits 0.
- Every relative Markdown link target and every `src` attribute in `README.md` and `AGENTS.md`, without any `#fragment`, exists as a file or directory (`test -e`).
- `grep -c 'git checkout v0.2.1' README.md` prints at least `1`. `grep -n 'pi package'
  README.md` and `grep -n 'docs/adr/' README.md` each find a line. Every path in the
  `AGENTS.md` Map table exists (`test -e`).

## 6. Accepted risks

- **`main` has no working pipeline** until the pi package ships a trigger that writes an analysis (the `reveng-doctor` diagnostic does not count). Anyone who runs
  reveng from `main` must use `v0.2.1` meanwhile. The README says so.
- **Porting needs `git show`.** Prompts are no longer in the working tree. Section 3.2 lists every deleted path. Each porting spec names the `v0.2.1` paths it reads, and `git ls-tree -r --name-only v0.2.1` is the full index.
- **The tag can move.** A tag is not immutable. Do not move `v0.2.1` once it is pushed.

## 7. Out of scope

- The pi package layout, the package manifest and any pi resource (later specs).
- Porting any agent, skill or template content.
- Publishing a GitHub release for `v0.2.1` beyond the tag.
- Changes to `docs/adr/`, `rules/specs.md` or `rules/commits.md`.
