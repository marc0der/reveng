# Validators run as model-free typed steps

Each analysis report must meet an output contract: mandatory headings, citations, a parsable
Mermaid diagram. Prompt rules alone do not enforce this, so a validator script checks every
report. The validator runs as a typed step: a pi-subagents agent whose runner is a command, not
a model. The workflow chains each lens as its own lane: lens → check → if blocked, one
correction lens run with the problems in its brief → check. The check prints one JSON verdict
(`{ "verdict": "ok" | "blocked", "problems": [...] }`), which the script reads from the step's
output. Lens agents carry `acceptance: { level: "none", … }`; the check step is the only
verdict.

Spike S4 (2026-12-14, pi 1.7.0 from Nix, pi-subagents 0.87.0) ran this end to end. A good
lens passed on the first check. A lens that was forced to fail its first check received the
problems, wrote a second report and passed. Each check took about one second and used no
model tokens.

These constraints shape the later specs:

- **Command path.** A typed step resolves a relative `runner.command` against the workspace,
  not the agent file. The package therefore uses `command: node` with a short inline loader
  in `args`. The loader reads `{ script, request }` from stdin and runs `script`. The
  trigger skill resolves the validator's absolute path in the package, and the workflow
  passes it on.
- **One output path per child.** A workflow refuses two children that write the same output
  path. A correction writes `<lens>.attempt2.md`, and the receipt names the final report.
  The spec must decide how the passing attempt reaches the canonical path. The check step
  is deterministic, so it can copy the file.
- **Feedback stays out of the child's sight until needed.** The lens does not see the
  validator command. The correction brief carries the problems as text.

## Considered Options

- **Typed gate (`gate: { command, output: "json" }`).** Rejected: the background runner could
  not load `typebox/compile` to check the JSON, so every gated child failed. The cause is the
  Nix-packaged, Bun-compiled pi, which has no pi package root for the runner. An npm-installed
  pi might work, but the design must not depend on how pi was installed.
- **Plain gate or `acceptance.verify`.** Rejected: a gate implies the `verified` acceptance
  level, so the child must also return an acceptance report. Correct reports were rejected
  because that report left out an evidence item (`no-staged-files`), even with `evidence: []`.
  The failure message names only the gate, not the validator's problems. The gate command also
  appears in the child's prompt, so the child sees the contract before it writes.
- **`runs.host` host steps.** Not available: only the built-in named workflows may use them
  (see ADR 0002).
- **Validation by a reviewer model.** Kept for judgement, not for the contract. A script is
  deterministic, quick and free; adversarial review comes later and checks substance.

## Parent reliability

In two of the nine spike runs, the parent model did not follow the trigger skill:

- It started the workflow in the background.
- It read the workflow file and pasted it inline as `workflow: true`.
- It stopped the run.
- It answered a child's question and steered the child.

After the skill named each forbidden action explicitly ("never `workflow: true`", "do not
stop, steer or answer the children"), the next five runs complied. The model still launches
the workflow. Spec 004 must decide whether trigger skills accept this risk or need a launch
path that does not depend on the model, for example a pi command registered by an extension.
