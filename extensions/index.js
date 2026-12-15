import "./paths.js";
import { RESULT_ENTRY_TYPE, renderResultEntry } from "./report.js";

export default function reveng(pi) {
  pi.registerEntryRenderer(RESULT_ENTRY_TYPE, renderResultEntry);
}
