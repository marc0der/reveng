# Coupling rules

Files that must change together, in the same commit. No test catches a change that updates one
side and forgets the other.

RULE-001 to RULE-005 are retired with the CLI. Never reuse their numbers.

## RULE-006: AGENTS.md is a runbook

Keep `AGENTS.md` to commands, a map of the repository, and pointers. Never describe how the code
works there; behaviour belongs in `specs/`, `README.md` and `docs/`, and rules in `rules/`.
*Why:* every agent session loads it whole; narration goes stale and costs tokens on every pass.
