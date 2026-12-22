/**
 * A stand-in for the "vscode" module, so that code which only needs a few of its functions runs under
 * the Node test runner. Everything exists and does nothing; a test fills in what it looks at.
 * Import this first, and the module under test with `await import(...)`.
 */
import Module from "node:module";

/** Anything: a namespace, a function, or a class to extend or construct. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function anything(overrides: Record<string, unknown> = {}): any {
  const known = new Map<PropertyKey, unknown>(Object.entries(overrides));
  return new Proxy(function () {}, {
    get: (target, key) => {
      if (key === "prototype" || typeof key === "symbol") {
        return Reflect.get(target, key);
      }
      if (key === "then") {
        return undefined;
      }
      if (!known.has(key)) {
        known.set(key, anything());
      }
      return known.get(key);
    },
    set: (_, key, value) => {
      known.set(key, value);
      return true;
    },
    apply: () => anything(),
  });
}

// `import * as vscode` copies the module's own properties, so the namespaces and classes are listed.
const NAMES = [
  "commands", "window", "workspace", "languages", "env", "debug", "tasks", "tests", "extensions", "l10n",
  "Uri", "Range", "Position", "Selection", "Location", "TreeItem", "ThemeIcon", "ThemeColor", "EventEmitter",
  "MarkdownString", "RelativePattern", "DataTransferItem", "Disposable", "CancellationTokenSource", "ShellExecution",
  "ProcessExecution", "Task", "Diagnostic", "CodeAction", "CodeActionKind", "WorkspaceEdit", "FileDecoration",
  "TreeItemCollapsibleState", "ViewColumn", "FileType", "ProgressLocation", "StatusBarAlignment", "ConfigurationTarget",
  "DiagnosticSeverity", "TaskScope", "QuickPickItemKind", "QuickInputButtons", "ExtensionMode", "FileSystemError",
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const vscode: Record<string, any> = Object.fromEntries(NAMES.map((name) => [name, anything()]));

const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const load = loader._load;
loader._load = (request, ...rest) => (request === "vscode" ? vscode : load(request, ...rest));
