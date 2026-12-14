---
name: reveng-doctor
description: Checks a reveng installation by running the doctor workflow. Use only when invoked explicitly.
disable-model-invocation: true
---

# Reveng doctor

1. If neither the `subagent` tool nor the `subagents_enable` tool exists, reply `pi-subagents is not installed` and stop.
2. If the `subagent` tool is absent, call `subagents_enable` once.
3. This skill lives in `skills/reveng-doctor/`. Relative to this file, the workflow is `../../workflows/reveng-doctor.js`, the scripts directory is `../../scripts` and the package root is `../..`. Resolve all three to absolute paths.
4. Call the `subagent` tool exactly once, directly, with `workflow` set to the workflow's absolute path as a string, `async` set to false (never true) and `cwd` set to the current working directory.
5. Set `args` to `{ "scripts": <scripts directory>, "packageRoot": <package root>, "workspace": <current working directory> }`, each as an absolute path.
6. Never paste an inline script and never use `workflow: true`. Read no file, except the pi-subagents skill. Do not stop, steer or answer the workflow children, and do not retry.
7. Write in British English. Reply with the workflow result exactly as returned, and nothing else.
