# Stage triggers are extension commands

A human starts a reveng stage with a pi command such as `/reveng-analyse`. The package ships a
pi extension (`pi.extensions` in `package.json`) that registers these commands. When a user
types the command, pi runs the extension's handler directly; the model takes no part in the
launch. The handler validates the input, starts the stage's file workflow through the
pi-subagents in-process RPC, waits for the run to complete, and reports the workflow's result.

This replaces the launch step of ADR 0002, where a trigger skill told the model to make one
`subagent` call. In two of nine S4 runs the model did not follow such a skill (ADR 0003,
"Parent reliability"). Everything below the launch is unchanged: file workflows, fresh
children, `runs.all` and model-free `reveng-step` validators.

`/reveng-init` stays a skill. Its interview discovers a repository and proposes a mapping,
which is model work.

Spike S6 (2026-12-15, pi 1.7.0, pi-subagents 0.87.0) registered a command in a throwaway
package and ran the reveng doctor workflow with it, on a copy of the fixture:

- The handler sent `ping`, then `spawn` with `workflow` set to the absolute script path, `cwd`
  and `args`, on `subagents:rpc:v1:request`, and read the replies on
  `subagents:rpc:v1:reply:<requestId>`. The `spawn` reply carries the run id.
- The handler waited for `subagent:async-complete` with that run id. The event carries the
  workflow's return value. The doctor returned `verdict: ok` in 1.4–4 seconds.
- `pi -p --mode json "/<command>" < /dev/null` ran the command and exited after 6 seconds. It
  made no model call: the event stream held no assistant message.
- In RPC mode (`hasUI: true`), pi-subagents posts a `subagent-notify` message for the
  completed run with `triggerTurn`, and that starts a model turn. The extension cancels it: a
  `before_agent_start` handler that sees a `subagent-notify` message for its own run ids calls
  `ctx.abort()`. The turn then ends with `stopReason: "aborted"` and 0 tokens.

These constraints shape the later specs:

- **Async only.** RPC `spawn` refuses `async: false`. The command waits for the completion
  event and must bound that wait.
- **Own the wake.** Without the `before_agent_start` handler, every completion in an
  interactive session costs one model turn. The handler matches the notice by run id and
  depends on the notice's `details.runs[].runId`, which is not a documented contract.
  `testedWith` and a smoke run guard it.
- **Clear every timer.** A pending timer keeps a print-mode process alive until it fires.
- **No dialogs in print mode.** `ctx.hasUI` is false in `pi -p` and JSON mode. Stage commands
  must not ask questions; they read everything they need from the manifest.
- **Model-free smoke runs.** A command needs no model, so a smoke run of a stage launch is
  free and deterministic. Only the workflow's own children call a model.
- **Named workflows exist.** A trusted extension can register named workflow resources
  (`registerWorkflowResource` from `pi-subagents/workflow-resources`), which may use
  `runs.host` host commands. ADR 0002 said a package cannot. Not used yet; a later spec may use
  it instead of running validators through `reveng-step`.

## Considered Options

- **Trigger skills (ADR 0002).** Rejected for stage launches: the model can deviate, and
  every launch costs tokens. Kept for `/reveng-init`.
- **Commands for everything, including init.** Rejected: a scanner can propose evidence
  locations from file types, but judging what a folder holds is model work, and dialogs do
  not work in print mode.
- **Accept the completion wake.** Not chosen: it is cheap, but it gives the model a turn with
  the stage result, where it may act on its own.
