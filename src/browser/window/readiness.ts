import * as net from "node:net";
import type { AppAddress } from "./addresses.js";

const POLL_MS = 250;
/** Kestrel opens its addresses one after another; the first one of the profile is the one to show. */
const PREFERRED_GRACE_MS = 1_500;
/** For an address another program held before: time for ours to say where it is, or to fail and end. */
const OCCUPIED_GRACE_MS = 30_000;
/** The same where its output goes to a terminal, so that it cannot tell us; only failing takes time. */
const OCCUPIED_UNREADABLE_GRACE_MS = 5_000;
const CONNECT_TIMEOUT_MS = 2_000;

export type Probe = (address: AppAddress) => Promise<boolean>;

/** Whether something accepts connections there. `localhost` is tried as IPv4 and IPv6. */
export const answers: Probe = async ({ host, port }) => {
  const hosts = host.toLowerCase() === "localhost" ? ["127.0.0.1", "::1"] : [host];
  return (await Promise.all(hosts.map((one) => connects(one, port)))).includes(true);
};

function connects(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: CONNECT_TIMEOUT_MS });
    const done = (result: boolean): void => {
      socket.destroy();
      resolve(result);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });
}

/**
 * Waits, without a limit, until the program answers: a program held at a breakpoint in its start-up
 * code may take minutes. Undefined once `signal` fires, which is when the program ended.
 */
export async function waitForAddress(options: {
  /** In the order of the launch profile. */
  expected: AppAddress[];
  /** What the program said in its output so far; outranks nothing, but may be all there is. */
  announced: () => AppAddress | undefined;
  /** Something answered there before the program started. */
  occupied?: boolean;
  /** The program's output goes to a terminal, where `announced` never finds anything. */
  unreadable?: boolean;
  /** Held at a breakpoint, the program cannot say anything; that time does not count. */
  paused?: () => boolean;
  signal: AbortSignal;
  probe?: Probe;
  occupiedGraceMs?: number;
}): Promise<AppAddress | undefined> {
  const { expected, announced, occupied = false, unreadable = false, paused, signal, probe = answers } = options;
  const occupiedGraceMs = options.occupiedGraceMs ?? (unreadable ? OCCUPIED_UNREADABLE_GRACE_MS : OCCUPIED_GRACE_MS);
  let firstAnswer: number | undefined;
  while (!signal.aborted) {
    const up = await Promise.all(expected.map(probe));
    const index = up.indexOf(true);
    if (signal.aborted) {
      break;
    }
    const said = announced();
    if (said && (index === -1 || occupied)) {
      return said;
    }
    if (occupied && paused?.()) {
      firstAnswer = undefined;
    } else if (index >= 0) {
      const grace = occupied ? occupiedGraceMs : index === 0 ? 0 : PREFERRED_GRACE_MS;
      firstAnswer ??= Date.now();
      if (Date.now() - firstAnswer >= grace) {
        return expected[index];
      }
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return undefined;
}

/** The first address another program already holds. An earlier run may need a moment to let go of it. */
export async function findTakenAddress(
  addresses: AppAddress[],
  patienceMs = 3_000,
  probe: Probe = answers,
): Promise<AppAddress | undefined> {
  const deadline = Date.now() + patienceMs;
  for (;;) {
    const taken = (await Promise.all(addresses.map(probe))).indexOf(true);
    if (taken === -1 || Date.now() >= deadline) {
      return addresses[taken];
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
