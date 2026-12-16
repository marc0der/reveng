# AGENTS.md

The runbook for agents working in this repository: what it holds, how to verify a change, and
where the rules live. It does not describe how reveng works — read `specs/` and `docs/adr/` for
that.

## What this is

The repository root is a pi package that a workspace installs with `pi install -l`. Reveng
reverse-engineers legacy applications into four analyses (domain, interaction, application and
database), a Product Requirements Document (PRD) synthesised from them, and feature
specifications decomposed from the PRD. The Bash CLI ended at tag `v0.2.1`; read its files with
`git show v0.2.1:<path>`, and list them with `git ls-tree -r --name-only v0.2.1`.

## Map

| Path | Holds |
|------|-------|
| `README.md` | The user-facing overview and the project status |
| `package.json` | The pi package manifest and the `testedWith` versions |
| `extensions/` | The pi extension and its stage commands, such as `/reveng-doctor` |
| `skills/` | The skills, such as `reveng-init` |
| `agents/` | The agents, including the model-free `reveng-step` |
| `workflows/` | The pi-subagents workflows |
| `scripts/` | The Node scripts that `reveng-step` runs |
| `templates/` | The output templates |
| `references/` | Rules that writing agents read in full |
| `fixture/` | The invented application that smoke runs use |
| `reveng.yaml` | Not in this repository: the workspace manifest at a workspace root (`specs/005-workspace-manifest.md`, section 3.1) |
| `test/` | The `node --test` tests |
| `specs/` | Numbered specs, in the order they were decided |
| `docs/adr/` | Decision records |
| `rules/` | The project rules |

## Verify

Run from the repository root:

```bash
npm ci && node --test
```

Smoke runs. Run each in a copy of the fixture made with this line (`<path to reveng>` is this
repository):

```bash
ws=$(mktemp -d) && cp -r fixture/. "$ws" && cd "$ws" && git init -q && pi install -l <path to reveng> --approve
```

Run 1, the doctor, calls no model:

```bash
pi -p --approve --mode json "/reveng-doctor" < /dev/null
```

Run 2, init in print mode, calls the model:

```bash
pi -p --approve --mode json "/skill:reveng-init" < /dev/null
```

Runs 3 and 4, and the expected results of every run, are in `specs/005-workspace-manifest.md`,
section 5.

## Branch

Commit on the current branch. On a detached `HEAD`, check out `main` first.

## Rules

The rules directory is `rules/`. Read every file there before you change anything:

- `rules/specs.md` — naming, structuring and relating specs under `specs/`
- `rules/commits.md` — commit messages and staging
- `rules/coupling.md` — files that must change together
- `rules/prompts.md` — writing agents, skills and templates

Each rule states one checkable requirement and why it exists. Cite a rule as
`rules/<file>.md, RULE-NNN`. A rule carries no severity: a finding's severity comes from the
consequence of the breach.
