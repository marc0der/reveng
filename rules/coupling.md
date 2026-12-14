# Coupling rules

Files that must change together, in the same commit. No test catches a change that updates one
side and forgets the other.

## RULE-001: README catalogue

When you add, remove or rename an agent or a skill, update the Agents or Skills table and the
Component Map in `README.md`.
*Why:* the README is the only catalogue a user reads; a missing entry hides the component.

## RULE-002: Shipped files

Make sure `install.sh` copies each new file that a workspace needs, and that `reveng init`
copies it into the workspace.
*Why:* a file the installer or `init` leaves out is missing for every user.

## RULE-003: Workspace layout

Keep `templates/workspace-CLAUDE.md`, the Input and Output section of `README.md`, and the input
and output paths in `agents/*/AGENT.md` in agreement.
*Why:* each agent sees only its own file; a path that one side moves breaks the next stage.

## RULE-004: Analysis and PRD contracts

When you change the sections of an analysis in an analyst's `AGENT.md`, update what
`agents/product-manager/AGENT.md` reads from it. When you change the PRD sections, update the
section references in `agents/prd-to-features/AGENT.md`.
*Why:* the consumers cite sections by number and name; a renumbered section feeds them the wrong
content without an error.

## RULE-005: CLI surface

When you change a `reveng` command or flag, update the CLI tables in `README.md` and the help
text in `reveng`.
*Why:* users learn the CLI from the README and `reveng help`; a stale entry sends them to a
command that does not exist.

## RULE-006: AGENTS.md is a runbook

Keep `AGENTS.md` to commands, a map of the repository, and pointers. Never describe how the code
works there; behaviour belongs in `specs/`, `README.md` and `docs/`, and rules in `rules/`.
*Why:* every agent session loads it whole; narration goes stale and costs tokens on every pass.
