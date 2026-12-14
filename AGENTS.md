# AGENTS.md

The runbook for agents working in this repository: what it holds, how to verify a change, and
where the rules live. It does not describe how reveng works — read `specs/` and `docs/adr/` for
that.

## What this is

Reveng reverse-engineers legacy applications into four analyses (domain, interaction,
application and database), a Product Requirements Document (PRD) synthesised from them, and
feature specifications decomposed from the PRD. Reveng is being rebuilt as a pi package. The
Bash CLI ended at tag `v0.2.1`; read its files with `git show v0.2.1:<path>`, and list them with
`git ls-tree -r --name-only v0.2.1`.

## Map

| Path | Holds |
|------|-------|
| `README.md` | The user-facing overview and the project status |
| `specs/` | Numbered specs, in the order they were decided |
| `docs/adr/` | Decision records |
| `rules/` | The project rules |
| `assets/` | The mascot image |

## Verify

There is no code to verify until the package skeleton lands
(`specs/004-pi-package-skeleton.md`).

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
