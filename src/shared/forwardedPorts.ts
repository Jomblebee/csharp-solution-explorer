import type { Memento } from "vscode";

const KEY = "csharpSolutionExplorer.forwardedPorts";

/**
 * The ports forwarded from a remote window, by purpose. VS Code never drops one from its Ports list, not
 * even when the window is loaded again, so a new one each time would fill the list.
 */
export class ForwardedPorts {
  constructor(private readonly state: Pick<Memento, "get" | "update">) {}

  get(purpose: string): number | undefined {
    return this.state.get<Record<string, number>>(KEY, {})[purpose];
  }

  async set(purpose: string, port: number | undefined): Promise<void> {
    if (this.get(purpose) !== port) {
      const { [purpose]: _, ...others } = this.state.get<Record<string, number>>(KEY, {});
      await this.state.update(KEY, port === undefined ? others : { ...others, [purpose]: port });
    }
  }
}
