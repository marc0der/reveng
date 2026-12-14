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
| `skills/` | The trigger skills |
| `agents/` | The agents, including the model-free `reveng-step` |
| `workflows/` | The pi-subagents workflows |
| `scripts/` | The Node scripts that `reveng-step` runs |
| `templates/` | The output templates |
| `fixture/` | The invented application that smoke runs use |
| `test/` | The `node --test` tests |
| `specs/` | Numbered specs, in the order they were decided |
| `docs/adr/` | Decision records |
| `rules/` | The project rules |
| `assets/` | The mascot image |

## Verify

Run from the repository root:

```bash
node --test
```

Smoke run, which calls the parent model once (`<path to reveng>` is this repository):

```bash
ws=$(mktemp -d) && cp -r fixture/. "$ws" && cd "$ws" && git init -q && pi install -l <path to reveng> --approve
pi -p --approve --mode json --exclude-tools subagents_enable "/skill:reveng-doctor" < /dev/null
```

The expected results are in `specs/004-pi-package-skeleton.md`, section 5.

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
