// One-shot tokens that tell an external-terminal attach's *original* start apart from VS Code's
// Restart of that same session.
//
// Restart does not re-run the command that spawned the program: VS Code terminates the session and
// starts a new one from the *same* configuration — whose `processId` names the process it has just
// killed. Re-attaching to that dead pid is what surfaces as `configurationDone : 0x80070057`. The
// configuration carries a token that only the first resolve consumes, so a config arriving with a
// spent token can only be a restart, and the flow can respawn instead of re-attaching.
//
// Pure — no `vscode` import — so the decision itself stays unit-testable, the way f5Policy.ts keeps
// the F5 ownership decision out of the API-bound code.

import type { TerminalHost } from "./attachTerminal.js";

let counter = 0;
const unspent = new Set<string>();

/** Issues a token for a configuration about to be started. */
export function newAttachToken(): string {
  const token = `attach-${++counter}`;
  unspent.add(token);
  return token;
}

/** True when `token` is being used for the first time (the original start rather than a restart). */
function consumeAttachToken(token: string | undefined): boolean {
  return token !== undefined && unspent.delete(token);
}

/** The markers `startDebuggingInExternalTerminal` puts on the configuration it starts. */
export interface ExternalAttachMarkers {
  ownsExternalProcess?: boolean;
  attachToken?: string;
  terminalHost?: TerminalHost;
}

/**
 * Where to respawn the program, for a configuration arriving at the debug configuration provider —
 * or `undefined` when it should simply be passed through.
 *
 * A configuration that is not ours (a hand-authored `attach`, say) is never touched. Ours is passed
 * through exactly once, on the start that issued its token; any later arrival of the same
 * configuration is VS Code restarting the session, and names a process id that no longer exists.
 *
 * Defaults to the external window when the host is missing or unrecognised, matching
 * `spawnForAttach`'s own default — a restart that opens the wrong kind of terminal still runs the
 * program, while refusing to restart would not.
 */
export function restartHostFor(config: ExternalAttachMarkers): TerminalHost | undefined {
  if (config.ownsExternalProcess !== true || consumeAttachToken(config.attachToken)) {
    return undefined;
  }
  return config.terminalHost === "integrated" ? "integrated" : "external";
}

/** Drops a token whose session never started, so it cannot pile up unspent. */
export function discardAttachToken(token: string): void {
  unspent.delete(token);
}
