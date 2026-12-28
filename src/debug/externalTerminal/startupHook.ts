// Decides whether a program gets our .NET start-up hook (../startupHook/). Without it the program runs
// as well; only breakpoints on its first lines can be missed.

import * as fsp from "node:fs/promises";
import * as path from "node:path";

/** `hook`, or undefined when `program` (its .dll) must start without it. */
export async function usableStartupHook(hook: string, program: string): Promise<string | undefined> {
  // .NET ends the program when it cannot load a hook, and splits the list at this character.
  if (hook.includes(path.delimiter) || !(await fsp.stat(hook).catch(() => undefined))) {
    return undefined;
  }
  // With hooks switched off, ours could not take itself out again, and .NET programs started from this
  // one would wait for a debugger.
  const runtimeConfig = await fsp.readFile(program.replace(/\.dll$/i, ".runtimeconfig.json"), "utf8").catch(() => "");
  return /"System\.StartupHookProvider\.IsSupported"\s*:\s*"?false/i.test(runtimeConfig) ? undefined : hook;
}
