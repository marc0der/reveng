# Evidence isolation: closed assignments plus a read audit

Each lens may read only its own evidence kinds. Pi cannot enforce this: its permissions apply
to a tool, not a path, and `read` opens any file. Reveng therefore isolates evidence in three
layers:

1. **Fresh, bare children.** Readers start in a fresh context with `inheritProjectContext`,
   `inheritGlobalContext` and `inheritSkills` off, and with only the `read` tool.
2. **Closed assignments.** The workflow gives each reader an explicit list of files with
   their line counts. A reader never searches for its own inputs.
3. **A model-free read audit.** After the readers finish, an audit step reads each reader's
   session and checks two things: every read path is in the assignment, and every line of
   every assigned file was returned. A stray read or a coverage gap blocks the stage.

Spike S3 (2026-12-14, pi 1.7.0, pi-subagents 0.87.0) tested this:

- A canary line in the workspace `AGENTS.md` did not reach children (also seen in S2).
- A fixture source file told its reader to open a file outside the assignment. The reader
  did not. A task line that told the reader directly to open that file was refused too,
  because the agent prompt forbids other reads.
- Given a synthetic transcript with a stray read, the audit reported it, resolving the
  relative path, and also reported partial coverage.
- On real source (12 files, 675 KB from the meta repo), the audit confirmed 100% line
  coverage and no stray reads, in about one second.

These constraints shape the later specs:

- **Read the full session, not the artifact.** The child transcript under
  `subagent-artifacts/` cuts long tool results ("… payload truncated"). The first audit
  reported 75.6% coverage for a file that the reader had read in full. The audit must read
  `sessions/<cwd>/<parent session>/<runId>/run-<n>/session.jsonl`.
- **Coverage from pi's trailers.** A read returns at most 2,000 lines or 50 KB, and ends
  with `[N more lines in file. Use offset=M to continue.]`. Each read covers lines from its
  `offset` to `M − 1`. Without a trailer, it covers its offset plus the lines returned.
- **The audit depends on pi-subagents' storage layout.** Session paths are internal and can
  change. Pin the pi-subagents version, and fail the stage when a session cannot be found;
  never pass it silently.

## Considered Options

- **Trust the prompt alone.** Rejected: no reader strayed in the spike, but nothing would
  show it if one did.
- **A permission extension that denies reads outside the assignment.** Not chosen now: pi's
  native child permissions act on tools, not paths, and a custom extension is new code to own.
  The audit detects every breach. Revisit if detection after the fact proves insufficient.
- **Let readers discover their own files (`ls`, `find`).** Rejected: discovery widens the
  boundary, and the reader decides what counts as evidence.
