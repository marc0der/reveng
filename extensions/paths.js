import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const WORKFLOWS_DIR = join(PACKAGE_ROOT, "workflows");
export const SCRIPTS_DIR = join(PACKAGE_ROOT, "scripts");

export function findGitRoot(cwd) {
  let directory = realpathSync(cwd);
  while (!existsSync(join(directory, ".git"))) {
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
  return directory;
}
