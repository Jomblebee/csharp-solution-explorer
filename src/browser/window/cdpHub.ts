// One connection to a browser's DevTools protocol, shared by us and any number of clients (js-debug,
// the .NET debug proxy). The pipe has one set of command ids and sessions, so ids are translated and
// every session belongs to whoever opened it. Pure: transports are passed in.

export interface CdpTransport {
  send(text: string): void;
  /** Both are set once, by the hub. */
  onMessage: (text: string) => void;
  onClose: () => void;
}

export interface CdpClient {
  send(text: string): void;
  close(): void;
}

interface CdpMessage {
  id?: number;
  method?: string;
  params?: { sessionId?: string; targetInfo?: { targetId?: string } };
  /** The .NET proxy writes null for "the browser itself". */
  sessionId?: string | null;
  result?: { sessionId?: string };
  error?: { message: string };
}

type Pending =
  | { client: CdpClient; id: number; sessionId?: string }
  | { resolve: (result: unknown) => void; reject: (error: Error) => void };

/** Events only we asked for; a debugger's connection to the browser itself would not have them. */
const OWN_DISCOVERY = /^Target\.target/;

export class CdpHub {
  private nextId = 0;
  private closed = false;
  private readonly pending = new Map<number, Pending>();
  private readonly owners = new Map<string, CdpClient | "own">();
  /** Sessions a client opened on the browser itself; ending them ends everything it attached to. */
  private readonly rootSessions = new Map<string, CdpClient>();
  private readonly clients = new Set<CdpClient>();
  private readonly ownAttaching = new Set<string>();

  constructor(
    private readonly transport: CdpTransport,
    private readonly onEvent: (method: string, params: unknown) => void,
    private readonly onClosed: () => void,
  ) {
    transport.onMessage = (text) => this.receive(text);
    transport.onClose = () => this.end();
  }

  /** Sends a command of our own. */
  command<T = unknown>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error("The browser is closed."));
    }
    return new Promise<T>((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve: resolve as (result: unknown) => void, reject });
      this.transport.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  /** Runs commands inside one page. */
  async inPage(targetId: string, run: (command: (method: string, params?: object) => Promise<unknown>) => Promise<void>): Promise<void> {
    this.ownAttaching.add(targetId);
    let sessionId: string;
    try {
      ({ sessionId } = await this.command<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true }));
    } finally {
      this.ownAttaching.delete(targetId);
    }
    this.owners.set(sessionId, "own");
    try {
      await run((method, params) => this.command(method, params, sessionId));
    } finally {
      await this.command("Target.detachFromTarget", { sessionId }).catch(() => undefined);
      this.owners.delete(sessionId);
    }
  }

  connect(client: CdpClient): void {
    if (this.closed) {
      client.close();
    } else {
      this.clients.add(client);
    }
  }

  receiveFromClient(client: CdpClient, text: string): void {
    if (this.closed || !this.clients.has(client)) {
      return;
    }
    const message = JSON.parse(text) as CdpMessage;
    const sessionId = message.sessionId ?? undefined;
    const id = ++this.nextId;
    this.pending.set(id, { client, id: message.id ?? 0, sessionId });
    this.transport.send(JSON.stringify({ ...message, id, sessionId }));
  }

  /** Detaches the client from every page, or its breakpoints would keep pausing them. */
  disconnect(client: CdpClient): void {
    if (!this.clients.delete(client)) {
      return;
    }
    for (const [sessionId, owner] of [...this.rootSessions]) {
      if (owner === client) {
        this.rootSessions.delete(sessionId);
        void this.command("Target.detachFromTarget", { sessionId }).catch(() => undefined);
      }
    }
    for (const [sessionId, owner] of [...this.owners]) {
      if (owner === client) {
        this.owners.delete(sessionId);
      }
    }
  }

  private receive(text: string): void {
    const message = JSON.parse(text) as CdpMessage;
    if (message.id !== undefined) {
      this.answer(message, message.id);
      return;
    }
    const method = message.method ?? "";
    if (typeof message.sessionId === "string") {
      const owner = this.owners.get(message.sessionId);
      if (owner !== undefined && owner !== "own") {
        this.follow(message, owner);
        owner.send(text);
      }
      return;
    }
    this.onEvent(method, message.params);
    if (OWN_DISCOVERY.test(method)) {
      return;
    }
    const attached = message.params?.sessionId;
    const targetId = message.params?.targetInfo?.targetId;
    if (
      (attached !== undefined && this.owners.get(attached) === "own") ||
      (method === "Target.attachedToTarget" && targetId !== undefined && this.ownAttaching.has(targetId))
    ) {
      return;
    }
    for (const client of this.clients) {
      client.send(text);
    }
  }

  private answer(message: CdpMessage, id: number): void {
    const pending = this.pending.get(id);
    this.pending.delete(id);
    if (!pending) {
      return;
    }
    if ("client" in pending) {
      const opened = message.result?.sessionId;
      if (opened !== undefined && this.clients.has(pending.client)) {
        this.owners.set(opened, pending.client);
        if (pending.sessionId === undefined) {
          this.rootSessions.set(opened, pending.client);
        }
      }
      pending.client.send(JSON.stringify({ ...message, id: pending.id }));
    } else if (message.error) {
      pending.reject(new Error(message.error.message));
    } else {
      pending.resolve(message.result);
    }
  }

  /** Sessions opened from within a client's session (frames, workers) are the client's too. */
  private follow(message: CdpMessage, owner: CdpClient): void {
    const sessionId = message.params?.sessionId;
    if (sessionId === undefined) {
      return;
    }
    if (message.method === "Target.attachedToTarget") {
      this.owners.set(sessionId, owner);
    } else if (message.method === "Target.detachedFromTarget") {
      this.owners.delete(sessionId);
    }
  }

  private end(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const pending of this.pending.values()) {
      if ("reject" in pending) {
        pending.reject(new Error("The browser is closed."));
      }
    }
    this.pending.clear();
    for (const client of this.clients) {
      client.close();
    }
    this.clients.clear();
    this.onClosed();
  }
}
