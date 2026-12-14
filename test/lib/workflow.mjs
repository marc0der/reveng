const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

export function compileWorkflow(source) {
  return new AsyncFunction("args", "runs", source);
}
