# Coupling rules

Files that must change together, in the same commit. No test catches a change that updates one
side and forgets the other.

RULE-001 to RULE-005 are retired with the CLI. Never reuse their numbers.

## RULE-006: AGENTS.md is a runbook

Keep `AGENTS.md` to commands, a map of the repository, and pointers. Never describe how the code
works there; behaviour belongs in `specs/`, `README.md` and `docs/`, and rules in `rules/`.
*Why:* every agent session loads it whole; narration goes stale and costs tokens on every pass.

## RULE-007: Manifest paths follow the layout

Change the resource paths in `package.json` in the same commit that adds, moves or renames a
resource directory that pi loads, such as `skills/` or `agents/`.
*Why:* pi loads only the directories that `package.json` declares, and `checkPackage` notices
only a declared path that is missing, not an undeclared directory.

## RULE-008: Smoke-run resource changes

Smoke-run every change under `skills/`, `agents/`, `workflows/` or `extensions/` before its
commit, and set `testedWith` in `package.json` to the pi and pi-subagents versions of that run in
the same commit.
*Why:* a model-free test cannot show that pi still loads the resource or the extension, and
`testedWith` is the only record of the versions that did.

## RULE-009: Scripts change with their tests

Change a script under `scripts/` in the same commit as its test under `test/`.
*Why:* `reveng-step` runs the script unattended, and a changed script with an old test passes
while behaving differently.

## RULE-010: Evidence kinds change with their ranking

Change the evidence kinds in `scripts/manifest.mjs` and the ranking in
`references/evidence-rules.md` in the same commit.
*Why:* no test compares the validator's kinds with the ranking, so a kind in one and not the
other passes unnoticed.

## RULE-011: Output rules change with the contract checks

Change the conventions in `references/output-rules.md` and the checks in `scripts/contract.mjs`
in the same commit.
*Why:* no test compares the two, so a convention that the checks no longer enforce, or a check
that the conventions never state, passes unnoticed.
