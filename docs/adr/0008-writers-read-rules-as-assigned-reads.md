# Writers read the evidence rules and standards as assigned reads

Every agent that writes an analysis, the PRD or a feature specification must apply the same
evidence rules: what counts as evidence, how sources rank, how a claim is cited. It must also
apply the workspace's house standards (`standards` in `reveng.yaml`, spec 005). Children start
bare (ADR 0004): a workspace `AGENTS.md` does not reach them, and `inheritSkills` is off.

The package therefore ships one rules file, `references/evidence-rules.md`, and the workflow
puts it in every writer's closed assignment:

1. **The rules file first.** The workflow resolves its absolute path from the package root and
   lists it before any other file.
2. **Then the standards.** Each file under `standards`, in manifest order.
3. **Then the writer's inputs.** Notes, analyses or the PRD, as the stage defines.

The read audit (ADR 0004) then proves that each writer read the rules and the standards in
full, as it proves full reads of evidence. A writer that skipped the rules blocks the stage.

Evidence readers do not get the rules file. Their task carries a short reading brief, because
a reader writes notes, not claims, and every extra assigned file costs each reader its
context.

These constraints shape the later specs:

- **Keep the rules file small.** Every writer reads it whole, once per run. It holds rules,
  not examples or narrative.
- **An assignment may name a file outside the workspace.** ADR 0004 does not confine an
  assignment to the workspace; the audit compares resolved paths.
- **The rules file says it wins.** A workspace standard can contradict it (the meta repo lists
  its own `evidence-authority.md`). The rules file states that its rules apply where a
  standard contradicts them; a standard may add facts about the workspace's evidence only.
  This depends on the model and is not checked.

## Considered Options

- **A pi skill, attached with the agent's `skills:` field.** Rejected: pi-subagents
  (`buildSkillInjection` in `src/agents/skills.js`, 0.87.0) adds only a catalog entry that
  tells the child to read the skill file. Reading it stays optional, and when the child does
  read it, the audit sees a read outside the assignment.
- **Copy the rules into every agent prompt.** Rejected: eight to ten copies to keep in step,
  and nothing proves the child applied a prompt section.
- **Leave the rules to each workspace's standards.** Rejected: every workspace would need its
  own ranking, written in its own paths, and nothing would keep it in step with the manifest's
  kinds.
