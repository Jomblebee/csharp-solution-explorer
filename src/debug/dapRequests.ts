// The extension's own requests to netcoredbg, whose answers VS Code never sees.

export interface DapBody {
  [key: string]: unknown;
}

export interface DapAnswer {
  success: boolean;
  message?: string;
  body?: DapBody;
}

/** Asks netcoredbg. Never rejects: a request that cannot be answered any more has failed. */
export type DapRequest = (command: string, args: object) => Promise<DapAnswer>;

/** Far above the numbers VS Code gives its own requests, or one of them could get our answer. */
const FIRST_SEQ = 1_000_000_000;

export class OwnRequests {
  private seq = FIRST_SEQ;
  private readonly open = new Map<number, (answer: DapAnswer) => void>();
  private ended = false;

  constructor(private readonly write: (message: object) => void) {}

  readonly request: DapRequest = (command, args) => {
    if (this.ended) {
      return Promise.resolve({ success: false, message: "The debug session has ended." });
    }
    const seq = this.seq++;
    return new Promise((resolve) => {
      this.open.set(seq, resolve);
      this.write({ seq, type: "request", command, arguments: args });
    });
  };

  /** True when the message answers one of our requests, so it is not for VS Code. */
  take(message: unknown): boolean {
    const { type, request_seq } = message as { type?: unknown; request_seq?: unknown };
    const resolve = type === "response" ? this.open.get(request_seq as number) : undefined;
    if (!resolve) {
      return false;
    }
    this.open.delete(request_seq as number);
    resolve(message as DapAnswer);
    return true;
  }

  /** netcoredbg answers nothing any more. */
  end(): void {
    this.ended = true;
    this.open.forEach((resolve) => resolve({ success: false, message: "The debug session has ended." }));
    this.open.clear();
  }
}
