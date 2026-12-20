// Roslyn's `window/_roslyn_showToast` notification, which roslynClient.ts shows as a VS Code message.
// Pure, so the mapping is unit-tested.

/** The parameters of Roslyn's `window/_roslyn_showToast` notification. */
export interface RoslynToast {
  /** LSP MessageType: 1 error, 2 warning, 3 info, 4 log. */
  messageType?: number;
  message?: string;
  commands?: { title?: string; command?: string; arguments?: unknown[] }[];
}

/** Roslyn's command for "Show C# logs", which is Microsoft's extension's; here it opens our channel. */
export const SHOW_CSHARP_LOGS_COMMAND = "csharp.showOutputWindow";

/** Which `showXMessage` a Roslyn toast maps to; a log-level toast is not shown. */
export function toastSeverity(messageType: number | undefined): "error" | "warning" | "info" | undefined {
  switch (messageType) {
    case 1:
      return "error";
    case 2:
      return "warning";
    case 3:
      return "info";
    default:
      return undefined;
  }
}
