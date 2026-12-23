// Supplies VS Code with the netcoredbg executable to talk DAP to. The download happens here, on
// the first debug session, rather than at activation — it is ~3.4 MB the user may never need.

import * as path from "node:path";
import * as vscode from "vscode";
import { exists } from "../shared/httpDownload.js";
import { detectRid } from "../languageServer/rid.js";
import { ownsRestart } from "./debugConfig.js";
import { DevServerAdapter, type DevServerCommand } from "./devServerAdapter.js";
import { DebuggerStateStore } from "./debugState.js";
import { ensureDebuggerDownloaded, pruneDebuggerCache } from "./netcoredbgDownloader.js";
import {
  binaryRelPath,
  buildAdapterExecutable,
  debuggerVersionFor,
  DebugRid,
  glibcFromReport,
  NETCOREDBG_VERSION,
  toDebugRid,
} from "./netcoredbgPackage.js";
import { ExternalAttach, NetcoredbgProxyAdapter } from "./netcoredbgProxy.js";

const CONFIG_SECTION = "csharpSolutionExplorer.debug";

export class NetcoredbgDescriptorFactory implements vscode.DebugAdapterDescriptorFactory {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly state: DebuggerStateStore,
    private readonly output: vscode.OutputChannel,
    /** Starts the session's program again once the session has ended; `slowStart`: because it started too slowly. */
    private readonly onRestart: (session: vscode.DebugSession, config: vscode.DebugConfiguration, slowStart?: boolean) => void,
  ) {}

  async createDebugAdapterDescriptor(session: vscode.DebugSession): Promise<vscode.DebugAdapterDescriptor> {
    const restart = ownsRestart(session.configuration)
      ? (config = session.configuration) => this.onRestart(session, config)
      : undefined;
    // Once only: a program that is always this slow would start again and again.
    const slowStart =
      restart && !session.configuration.afterSlowStart ? () => this.onRestart(session, session.configuration, true) : undefined;
    const devServer = session.configuration.devServer as DevServerCommand | undefined;
    if (devServer) {
      this.output.appendLine(`Starting development server: ${devServer.command} ${devServer.args.join(" ")}`);
      this.state.update({ phase: "debugging", activity: undefined, detail: undefined });
      return new vscode.DebugAdapterInlineImplementation(new DevServerAdapter(devServer, restart));
    }
    const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
    const logging = config.get<boolean>("logging", false);

    const binaryPath = await this.resolveBinary(config);
    const { command, args } = buildAdapterExecutable(binaryPath, logging);
    this.output.appendLine(`Starting debug adapter: ${command} ${args.join(" ")}`);
    this.state.update({ phase: "debugging", activity: undefined, detail: undefined });
    // Spawned by us rather than by VS Code, so `threads` responses can be given readable names, and
    // so the disguised-as-launch external-terminal flow can be rewritten into a real attach — see
    // externalAttachFrom() and netcoredbgProxy.ts's rewriteOutgoing().
    return new vscode.DebugAdapterInlineImplementation(
      new NetcoredbgProxyAdapter(command, args, this.output, externalAttachFrom(session.configuration), restart, slowStart),
    );
  }

  private async resolveBinary(config: vscode.WorkspaceConfiguration): Promise<string> {
    const override = config.get<string>("debuggerPath")?.trim();
    if (override) {
      // Accept either the executable itself or the directory it lives in.
      const rid = toDebugRid(detectRid()) ?? "linux-x64";
      const candidate = override.toLowerCase().endsWith("netcoredbg") || override.toLowerCase().endsWith("netcoredbg.exe")
        ? override
        : path.join(override, binaryRelPath(rid));
      if (!(await exists(candidate))) {
        throw new Error(`No netcoredbg executable was found at '${candidate}' (from the debuggerPath setting).`);
      }
      return candidate;
    }

    const rid = requireDebugRid();
    const version = config.get<string>("version")?.trim() || this.versionForSystem(rid);
    this.state.set({ phase: "downloading", rid, version, activity: "Downloading debugger…" });
    const resolved = await ensureDebuggerDownloaded(this.context.globalStorageUri, rid, version);
    this.state.set({ phase: "ready", rid, version });
    void pruneDebuggerCache(this.context.globalStorageUri, version).then((removed) => {
      if (removed.length > 0) {
        this.output.appendLine(`Removed cached debugger versions: ${removed.join(", ")}`);
      }
    });
    return resolved.binaryPath;
  }

  /** The release this system can run; says so in the output when it is not the pinned one. */
  private versionForSystem(rid: DebugRid): string {
    const glibc = rid.startsWith("linux-") ? systemGlibc() : undefined;
    const version = debuggerVersionFor(rid, glibc);
    if (version !== NETCOREDBG_VERSION) {
      this.output.appendLine(`glibc ${glibc} is too old for netcoredbg ${NETCOREDBG_VERSION}; using ${version}.`);
    }
    return version;
  }
}

/** The glibc version this process runs on, read in-process from Node's diagnostic report. */
function systemGlibc(): string | undefined {
  // Without `excludeNetwork` the report resolves the names of open sockets, which can take seconds.
  const report = process.report as (NodeJS.ProcessReport & { excludeNetwork?: boolean }) | undefined;
  if (!report) {
    return undefined;
  }
  const excludeNetwork = report.excludeNetwork;
  report.excludeNetwork = true;
  try {
    return glibcFromReport(report.getReport());
  } finally {
    report.excludeNetwork = excludeNetwork;
  }
}

/**
 * Reads the marker `startDebuggingInExternalTerminal` sets on its disguised-as-launch config
 * (`ownsExternalProcess`, `processId`, `program`) — undefined for every ordinary launch/attach
 * session, which is the common case and leaves `NetcoredbgProxyAdapter` untouched.
 */
function externalAttachFrom(config: vscode.DebugConfiguration): ExternalAttach | undefined {
  if (config.ownsExternalProcess !== true) {
    return undefined;
  }
  return {
    processId: config.processId as number,
    program: config.program as string | undefined,
    withoutDebugging: config.withoutDebugging === true,
    preSessionLog: Array.isArray(config.preSessionLog) ? (config.preSessionLog as string[]) : undefined,
  };
}

/**
 * The current platform's RID, or an actionable error. Samsung publishes only four builds, so Intel
 * Macs, win-arm64 and musl-based Linux have no adapter — better a clear message naming the escape
 * hatch than a 404 or a cryptic loader failure.
 */
export function requireDebugRid(): DebugRid {
  const rid = toDebugRid(detectRid());
  if (rid) {
    return rid;
  }
  const musl = process.platform === "linux" ? " (musl-based distributions are not supported)" : "";
  throw new Error(
    `No netcoredbg build is published for ${process.platform}/${process.arch}${musl}. ` +
      "Build it from source (github.com/Samsung/netcoredbg) and set " +
      "'csharpSolutionExplorer.debug.debuggerPath'.",
  );
}
