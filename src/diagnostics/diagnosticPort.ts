import { promises as fs } from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { NetTraceReader } from "./netTrace.js";

/**
 * Talks to the port every .NET program opens for diagnostic tools: a Unix socket in the temporary folder, or
 * a named pipe on Windows (https://github.com/dotnet/diagnostics/blob/main/documentation/design-docs/ipc-protocol.md).
 */

const MAGIC = Buffer.from("DOTNET_IPC_V1\0");
const HEADER_LENGTH = 20;
const EVENT_PIPE = 0x02;
const COLLECT_TRACING_2 = 0x03;
const SERVER = 0xff;
const OK = 0x00;
const FORMAT_NETTRACE = 1;
const VERBOSE = 5;

/** Which events of which provider a program is to report. */
export interface EventSource {
  provider: string;
  keywords: bigint;
  argument?: string;
  /** MB the program may use to hold events that were not sent yet. */
  bufferSize: number;
}

/** The address of a program's port, or undefined while it has none (just started, ended, or no .NET program). */
export async function findDiagnosticPort(pid: number): Promise<string | undefined> {
  if (process.platform === "win32") {
    return `\\\\.\\pipe\\dotnet-diagnostic-${pid}`;
  }
  // .NET takes TMPDIR as it is, and /tmp/ without it. The name ends with the program's start time.
  const folder = process.env.TMPDIR || "/tmp/";
  const names = (await fs.readdir(folder).catch(() => [])).filter((n) => n.startsWith(`dotnet-diagnostic-${pid}-`) && n.endsWith("-socket"));
  // An ended program with the same pid may have left its socket behind.
  const dated = await Promise.all(names.map(async (name) => ({ name, time: (await fs.stat(path.join(folder, name)).catch(() => undefined))?.mtimeMs ?? 0 })));
  const newest = dated.sort((a, b) => b.time - a.time)[0];
  return newest && path.join(folder, newest.name);
}

function request(source: EventSource): Buffer {
  const text = (value: string): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32LE(value.length + 1);
    return Buffer.concat([length, Buffer.from(`${value}\0`, "utf16le")]);
  };
  const start = Buffer.alloc(13);
  start.writeUInt32LE(source.bufferSize, 0);
  start.writeUInt32LE(FORMAT_NETTRACE, 4);
  start.writeUInt8(0, 8); // no list of methods at the end
  start.writeUInt32LE(1, 9); // providers
  const provider = Buffer.alloc(12);
  provider.writeBigUInt64LE(source.keywords, 0);
  provider.writeUInt32LE(VERBOSE, 8);
  const payload = Buffer.concat([start, provider, text(source.provider), text(source.argument ?? "")]);
  const header = Buffer.alloc(HEADER_LENGTH);
  MAGIC.copy(header);
  header.writeUInt16LE(HEADER_LENGTH + payload.length, 14);
  header.writeUInt8(EVENT_PIPE, 16);
  header.writeUInt8(COLLECT_TRACING_2, 17);
  return Buffer.concat([header, payload]);
}

export interface EventSubscription {
  /** Resolves when the program has ended or `stop` was called; rejects when it cannot be read. */
  done: Promise<void>;
  stop(): void;
}

/** Reports events of the program behind `port` until it ends. Closing the connection ends the session. */
export function subscribe(port: string, source: EventSource, onEvent: ConstructorParameters<typeof NetTraceReader>[0]): EventSubscription {
  const socket = net.connect(port);
  let answer = Buffer.alloc(0);
  let reader: NetTraceReader | undefined;
  const done = new Promise<void>((resolve, reject) => {
    socket.on("connect", () => socket.write(request(source)));
    socket.on("data", (chunk: Buffer) => {
      try {
        if (reader) {
          reader.push(chunk);
          return;
        }
        answer = Buffer.concat([answer, chunk]);
        const size = answer.length >= HEADER_LENGTH ? answer.readUInt16LE(14) : Infinity;
        if (answer.length < size) {
          return;
        }
        if (answer[16] !== SERVER || answer[17] !== OK) {
          throw new Error("the program refused to report its events");
        }
        reader = new NetTraceReader(onEvent);
        reader.push(answer.subarray(size));
      } catch (error) {
        reject(error as Error);
        socket.destroy();
      }
    });
    socket.on("error", (error) => (reader ? resolve() : reject(error)));
    socket.on("close", () => resolve());
  });
  return { done, stop: () => socket.destroy() };
}
