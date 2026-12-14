# Trigger skills start file-based workflows

A human starts each reveng stage with a skill. The skill reads the workspace manifest, then makes
one `subagent` call with `workflow` set to the absolute path of a workflow script in the package,
`cwd` set to the workspace and the manifest values in `args`. The script fans out to fresh agent
children with `runs.all` and returns a compact receipt. The parent never reads evidence or
reports, so its context stays small, and nobody has to remember to open a new session.

Spike S2 (2026-12-14, pi 1.7.0, pi-subagents 0.87.0) confirmed this with a throwaway skill, agent
and workflow, run as `pi -p --approve --mode json "/skill:spike-trigger"`:

- `/skill:<name>` works in print mode. Pi tells the skill its own location, so the skill resolves
  `../../workflows/<name>.js` to an absolute path.
- A file workflow receives `args`, and `runs.all` runs two children of a package agent in
  parallel, in about 20 seconds.
- With a read-only agent and an `output` path per child, the runtime writes each child's final
  response to that file. The agent needs no `write` tool.
- The parent session used about 7,500 tokens. It read the manifest and called the workflow; it
  read no evidence and no report.

These constraints shape the later specs:

- **Tool activation.** The `subagent` tool is not active at start. Without
  `--exclude-tools subagents_enable` (or the `toolActivation` setting), the parent first calls
  `subagents_enable`. The parent also loaded the pi-subagents skill on its own; a trigger skill
  should name the exact call so the model does not need it.
- **Closed stdin.** `pi -p` waits on an open stdin. A scripted run needs `< /dev/null`.
- **`ok` is not success.** In the first run both children refused the task and still returned
  `ok: true`. A stage needs an explicit verdict: an `outputSchema` status field or a gate (S4).
- **Acceptance contract.** pi-subagents adds an acceptance section to a child's prompt unless the
  agent sets `acceptance: { level: "none", reason: … }` or `acceptanceRole: read-only`. Agent
  prompts that fix the exact reply format conflict with it; in the first run the children
  stopped and asked the supervisor instead of working.
- **No named workflows.** Named workflow resources are built in to pi-subagents (`review`,
  `run-ci`, `parallel`); a package cannot register its own. File scripts are raw inputs, so
  `runs.host` is not available to them. Validators must run as child `gate` or
  `acceptance.verify` commands (S4).

## Considered Options

- **The skill orchestrates in its own context.** Rejected: the parent would read evidence and
  grow with every stage, which is the problem this design removes.
- **A model-written workflow block (`workflow: true`).** Rejected: the script would differ from
  run to run. A file script is reviewed once and runs the same way every time.
- **A prompt template with `/prompt-workflow`.** Not chosen: it compiles prompt steps into a
  script, but a trigger also has to read and validate the manifest first.
