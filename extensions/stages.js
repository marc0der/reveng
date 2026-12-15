export const STAGES = [
  {
    command: "reveng-doctor",
    description: "Check that reveng can run in this workspace, without a model",
    workflow: "reveng-doctor.js",
    timeLimitMs: 120000,
    args: ({ scripts, packageRoot, workspace }) => ({ scripts, packageRoot, workspace }),
  },
];
