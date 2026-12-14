# AGENTS.md

The runbook for agents working in this repository: what it holds, how to verify a change, and
where the rules live. It does not describe how the code works — read the code, `specs/` and the
agent and skill files for that.

## What this is

Reveng reverse-engineers legacy applications into four analyses (domain, interaction,
application and database), a Product Requirements Document (PRD) synthesised from them, and
feature specifications decomposed from the PRD. Today a Bash CLI, `reveng`, runs its agents and
skills through Claude Code. `install.sh` installs the CLI with the agents, skills, hooks,
workspace template and container config.

## Map

| Path | Holds |
|------|-------|
| `reveng` | The whole CLI |
| `install.sh` | Copies the CLI, agents, skills, hooks, workspace template and container config into place |
| `agents/<name>/AGENT.md` | The agents: curator, four analysts, PRD synthesis, decomposition |
| `skills/<name>/SKILL.md` | The skills the agents invoke |
| `hooks/hooks.json` | Hook configuration |
| `templates/workspace-CLAUDE.md` | The guidance file `reveng init` writes into a workspace |
| `container/` | The devcontainer `Dockerfile` and `devcontainer.json` |
| `specs/` | Numbered specs, in the order they were decided |
| `docs/adr/` | Decision records, created with the first one |
| `rules/` | The project rules |

## Verify

The full verification command:

```bash
bash -n reveng install.sh && shellcheck reveng install.sh
```

On NixOS without a global `shellcheck`:

```bash
nix-shell -p shellcheck --run 'bash -n reveng install.sh && shellcheck reveng install.sh'
```

There is no test suite yet. A change to an agent, skill or template is verified by running the
affected command in a workspace and reading its output.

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
