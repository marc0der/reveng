import { createLauncher } from "./launcher.js";
import { RESULT_ENTRY_TYPE, renderResultEntry, reportResult } from "./report.js";
import { STAGES } from "./stages.js";

export default function reveng(pi) {
  const { launch } = createLauncher(pi);
  pi.registerEntryRenderer(RESULT_ENTRY_TYPE, renderResultEntry);
  for (const stage of STAGES) {
    pi.registerCommand(stage.command, {
      description: stage.description,
      handler: async (_args, ctx) => {
        const { result, runId } = await launch(stage, ctx);
        reportResult(pi, ctx, result, runId);
      },
    });
  }
}
