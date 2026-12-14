# Commit rules

For every commit to this repository.

## RULE-001: Conventional Commits

Write `<type>(<scope>): <subject>`. Types are `feat`, `fix`, `docs`, `style`, `refactor`, `perf`,
`test`, `build`, `ci`, `chore`. Mark a breaking change with `!` after the type or scope. Write the
subject in the imperative mood, lowercase, at most 50 characters, with no trailing period. Keep
the body optional and at most 3 bulleted lines.
*Why:* `git log --oneline` reads as the changelog.

## RULE-002: One concern per commit

Split separable concerns into separate commits, in dependency order.
*Why:* a revert or a bisect must not take an unrelated change with it.

## RULE-003: Explicit staging

Stage explicit paths. Never `git add -A` or `git add .`.
*Why:* a blanket add stages local working files such as the roadmap and loop artifacts.

## RULE-004: No AI attribution

Never add a `Co-Authored-By` trailer for an AI, or any other AI-generated footer, to a commit
message or pull request.
*Why:* the author owns the change; tool footers add noise to the history.

## RULE-005: No local working files

Never commit `ROADMAP.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS.md`, `PROMPT_*.md`, `ralph.yaml`
or anything under `.ralph/`.
*Why:* they track local progress, not decisions; `.gitignore` lists them, but `git add -f` gets
past it.
