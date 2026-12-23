// What F5 does with the browser for one start of a project. Travels in the debug configuration, so
// it is plain data; it never names a program, because a launch.json could write it. Pure.

import type { ResolvedLaunchProfile } from "../../solutionExplorer/parsers/launchSettingsReader.js";
import { isAbsoluteUrl, parseAddresses, type AppAddress } from "./addresses.js";

/** `standalone`: the project is only a browser program; `hosted`: a server that also serves one. */
export type WebAssemblyKind = "standalone" | "hosted";

export interface BrowserPlan {
  /** The project's path: a restart of it gets the same window back. */
  project: string;
  /** Where the program is expected to answer; empty when only its output can tell. */
  addresses: AppAddress[];
  /** Nothing in the project names the address; it is Kestrel's own default. */
  guessed?: boolean;
  /** Another program already answers there, so an answer alone does not mean ours is up. */
  occupied?: boolean;
  launchUrl?: string;
  webAssembly?: WebAssemblyKind;
}

const KESTREL_DEFAULT = "http://localhost:5000";

/** Undefined when no browser is to be opened. */
export function createBrowserPlan(input: {
  project: string;
  profile: Pick<ResolvedLaunchProfile, "launchBrowser" | "launchUrl"> | undefined;
  /** The environment the program gets, on top of the inherited one. */
  env: Record<string, string>;
  inheritedEnv: Record<string, string | undefined>;
  webAssembly?: WebAssemblyKind;
}): BrowserPlan | undefined {
  const { project, profile, webAssembly } = input;
  // Without a browser a WebAssembly project runs nothing at all.
  if (!profile?.launchBrowser && webAssembly !== "standalone") {
    return undefined;
  }
  const configured = parseAddresses(configuredUrls({ ...input.inheritedEnv, ...input.env }));
  // A program without an address of its own may just want a page opened.
  const none = configured.length === 0 && isAbsoluteUrl(profile?.launchUrl);
  return {
    project,
    ...(configured.length > 0 || none ? { addresses: configured } : { addresses: parseAddresses(KESTREL_DEFAULT), guessed: true }),
    launchUrl: profile?.launchUrl,
    webAssembly,
  };
}

function configuredUrls(env: Record<string, string | undefined>): string {
  if (env.ASPNETCORE_URLS) {
    return env.ASPNETCORE_URLS;
  }
  const ports = (scheme: string, value: string | undefined): string[] =>
    (value ?? "").split(";").filter(Boolean).map((port) => `${scheme}://localhost:${port.trim()}`);
  return [...ports("https", env.ASPNETCORE_HTTPS_PORTS), ...ports("http", env.ASPNETCORE_HTTP_PORTS)].join(";");
}
