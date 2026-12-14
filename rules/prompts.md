# Prompt rules

For every agent, skill, workflow and template under `agents/`, `skills/`, `workflows/` and
`templates/`, and for the documentation in this repository.

## RULE-001: British English

Write in British English, and instruct agents to write their output in British English.
*Why:* one spelling convention keeps generated documents consistent from run to run.

## RULE-002: Stack-agnostic

Never assume a language, framework, database or runtime. Make the agent discover what the target
holds, then adapt to it. Name stacks only as examples.
*Why:* reveng serves legacy estates built on many stacks; a hard-coded stack fails every other.

## RULE-003: No assumed documentation

Never assume the target has documentation. Make the agent derive its findings from the evidence
it is given.
*Why:* legacy systems are often undocumented, or their documents are out of date.
