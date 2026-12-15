# Stage wakes use the idle-wake reservation

A stage command runs no model (ADR 0006). pi-subagents still posts notices about the stage's
run, and a notice can start a model turn. ADR 0006 cancelled that turn with `ctx.abort()` in a
`before_agent_start` handler. That abort has two side effects:

- In a session with a UI, pi-subagents reads every aborted run as a user stop (Esc). Until the
  next run starts, it only appends later notices. A background run that ends after a stage
  command then wakes nobody.
- The cancelled notice stays in the session. At the next prompt, the model reads the stage
  result and its "Parent action: … resume the already-authorized parent task" line.

Reveng therefore stops the wake before it starts, and filters the notices out of the context:

1. **Reservation.** pi-subagents shares an idle-wake reservation with other extensions
   (`Symbol.for("pi.idle-wake.v1")`, a `WeakMap` from the session manager to
   `{ sessionId, sentAt }`). While `sentAt` is under 10 seconds old and the parent is idle,
   pi-subagents appends a turn-starting notice without a turn, because it assumes another
   extension's wake is starting the run. The launcher sets `sentAt` when a child of its own run
   completes (`subagent:async-complete` with `parentWorkflowRunId` set to its run id), and just
   before it sends `stop` for its own run. It clears the reservation 2 seconds later, or when a
   run starts.
2. **Context filter.** A `context` handler drops every notice about the launcher's runs:
   `subagent-notify` whose `details.runs` are all its own, and
   `subagent-incremental-child-notify` whose text names its run (`Workflow run: <id>`).
3. **No control notices.** The launcher starts each run with `control: { enabled: false }`.
4. **Fallback.** If a notice about its own run still starts a turn, the `before_agent_start`
   guard of ADR 0006 cancels it. This costs no tokens, but it leaves the user-stop hold.

Spike S7 (2026-12-15, pi 1.7.0, pi-subagents 0.87.0) tested this in RPC mode (`hasUI: true`) on
a copy of the fixture, with a throwaway extension and one-child workflows:

| Scenario | Model turns | Hold after |
|---|---|---|
| Own run, abort (ADR 0006), then another run completes | 1 aborted, 0 for the other run | Yes: the other notice was only appended |
| Own run, reservation, then another run completes | 0 for own, 1 for the other run | No |
| Own run with a failing child (reservation) | 0 | No |
| Own run stopped, reservation taken before `stop` | 0 | No |
| Own run stopped, no reservation before `stop` | 1, cancelled by the fallback | Yes |
| Own run completes while another run is still active | 0 for own, 1 when the other ends | No |
| Prompt after own runs | Own notices dropped; no own run id in the provider request | — |

The workflow's `subagent-notify` arrives before its own `subagent:async-complete` event, so that
event comes too late to reserve. The child's `subagent:async-complete` comes before both the
child notice and the workflow notice.

These constraints shape the later specs:

- **Undocumented shape.** pi-subagents names the shared reservation in its extension API
  documentation ("Host session lifetime and completion wakes"), but not its key, value or
  10-second window. `testedWith` and a smoke run guard it.
- **Collision window.** For up to 2 seconds after each child of a stage run completes, another
  run's turn-starting notice is only appended. A grouped notice that reports a stage run and
  another run is appended too, and stays in the context. Both are rare at stage pace.
- **Children first.** A run whose final notice follows no child completion, for example a
  workflow that fails before its first child, gets no reservation. The fallback cancels its
  turn and leaves the hold.
- **Text match.** The child notice carries its run id only in its text.

## Considered Options

- **Abort in `before_agent_start` (ADR 0006).** Rejected as the main path: it sets the
  user-stop hold and leaves the notice in the context. Kept as the fallback.
- **Hold the reservation for the whole run.** Rejected: for a stage that runs an hour, every
  other run's completion in that hour would wake nobody.
- **Reserve on the workflow's own `subagent:async-complete`.** Rejected: the notice comes first.
- **A quiet schedule (`scheduleOrigin.quiet`).** Not available: RPC `spawn` does not accept it,
  and it silences only completed runs, not failures.
- **A model-free provider response.** Not available: pi has no hook that ends a run without a
  provider call or an abort.
