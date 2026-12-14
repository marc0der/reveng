# Reveng ships as a pi package

Reveng used to reach a workspace through `install.sh`, which copied agents, skills and templates
into `~/.config/reveng/`, and `reveng init`, which copied them again into the workspace's
`.claude/`. Reveng now ships as one pi package: a `package.json` at the repository root that
declares the skills under `pi.skills` and the agents under `pi.subagents.agents`. A workspace
adds it with `pi install -l <source>`, which records the package in `.pi/settings.json`. Nothing
is copied into the workspace, and `pi update --extensions` brings an installed package up to
date.

Spike S1 (2026-12-14, pi 1.7.0, pi-subagents 0.87.0) confirmed this with a throwaway package:

- `pi install -l ../pkg` loads the package from a local path without copying it, and records the
  path relative to `.pi/settings.json`. `pi list` shows it under "Project packages".
- A skill under `pi.skills` loads, and runs as `/skill:<name>`.
- An agent under `pi.subagents.agents` resolves by name in a workflow child.
- Project packages load only after project trust. Headless runs need `--approve`.

The spike did not verify a git source. Pi's documentation supports `git:github.com/…`, `https://`
and `ssh://` sources. A `git:file://` source fails: pi reads it as a local path. A local path
serves development; a GitHub source serves users.

## Considered Options

- **Keep `install.sh` and copy into the workspace.** Rejected: copies go stale, the user must
  re-run `init` after each update, and it fights a repository that already has its own shape.
- **User-level install (`pi install` without `-l`).** Allowed, but not the default: the agents
  would load in every pi session, not only in workspaces that use reveng.
