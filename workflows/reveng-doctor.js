// Started by the /reveng-doctor command. Expects args: scripts, packageRoot, workspace.
let step;
try {
  step = await runs.run("doctor", {
    agent: "reveng-step",
    task: JSON.stringify({
      script: args.scripts + "/doctor.mjs",
      request: {
        scripts: args.scripts,
        packageRoot: args.packageRoot,
        workspace: args.workspace,
      },
    }),
  });
} catch (error) {
  step = { error: error.message };
}

try {
  const result = JSON.parse((step.output || "").trim());
  if (result && result.verdict) return result;
} catch {}

return {
  verdict: "blocked",
  checks: [
    {
      name: "step",
      status: "fail",
      detail: step.output || step.error || "no step output",
    },
  ],
};
