// The Linux part of `npm run pr:check`: the unit, integration and UI tests in a container, on a copy
// of the working tree. The container never sees the checkout or its node_modules; only the logs and
// screenshots of failures come back. It works in memory and keeps its downloads in the user's cache
// folder, so apart from the image nothing is left on Docker's disk, which is small on a Mac.

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { toolCache } from "./codeqlBundle.js";
import { baseImage, dotnetChannel, linuxResults, type LinuxPart, type Options, type Result } from "./parts.js";
import { finished, root, streamTree } from "./snapshot.js";

/** One at a time on this machine: runs share the downloads and the CPUs. */
const NAME = "cse-pr-check";
/** Of this, up to WORK_SPACE holds the files: working copy, node_modules, VS Code, build output. */
const MEMORY = "6g";
const WORK_SPACE = "4g";
const downloads = path.join(toolCache(process.platform, process.env, homedir()), "linux");
const context = path.join(__dirname, "linux");
export const linuxReports = path.join(root, ".vscode-test", "pr-check", "linux");

const read = (...file: string[]): string => readFileSync(path.join(root, ...file), "utf8");
const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });

const buildArgs = (): string[] => [
  `DOTNET_CHANNEL=${dotnetChannel(read(".github", "workflows", "integration.yml"))}`,
  `NODE_MAJOR=${read(".nvmrc").trim()}`,
  `RUNNER_UID=${(process.platform === "linux" && process.getuid?.()) || 1001}`,
];

/** The image's tag follows what it is built from, so a change of any of it builds a new one. */
function image(): string {
  const hash = createHash("sha256");
  for (const part of [...buildArgs(), read("scripts", "prCheck", "linux", "Dockerfile"), read("scripts", "prCheck", "linux", "run.sh")]) {
    hash.update(`${part}\0`);
  }
  return `${NAME}:${hash.digest("hex").slice(0, 12)}`;
}

/** Why the Linux part cannot run here; undefined when Docker answers. */
export function noDocker(): string | undefined {
  const result = docker("version", "--format", "{{.Server.Version}}");
  if (result.error) {
    return "Docker is not installed";
  }
  return result.status === 0 ? undefined : "Docker is not running";
}

/** What has to be downloaded first, as a question; undefined when the image is there. */
export function missingImage(): string | undefined {
  return docker("image", "inspect", image()).status === 0
    ? undefined
    : `The Docker image ${image()} (about 550 MB to download): Microsoft's .NET SDK image on Ubuntu, Node.js, the libraries of VS Code.\n` +
        "  Its first run also downloads VS Code for Linux, the C# language server and the debugger (about 300 MB).";
}

/** Free space on Docker's disk in MB, as a container of `from` sees it. */
function freeDisk(from: string): number {
  const result = docker("run", "--rm", "--log-driver=none", from, "df", "--output=avail", "--block-size=1M", "/");
  return Number(result.stdout.trim().split("\n").pop());
}

/** What building needs on top of the base image, and what must stay free for other containers. */
const BUILD_SPACE_MB = 1000;
const RESERVE_MB = 1000;

async function logged(args: string[], log: string): Promise<void> {
  const output = createWriteStream(log, { flags: "a" });
  const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(output, { end: false });
  child.stderr.pipe(output, { end: false });
  await finished(`docker ${args[0]}`, child).finally(() => output.end());
}

export async function buildImage(log: string): Promise<void> {
  // Earlier versions of this image; one that a container still uses stays.
  for (const tag of docker("images", "--format", "{{.Repository}}:{{.Tag}}", NAME).stdout.split("\n").filter(Boolean)) {
    docker("rmi", tag);
  }
  const base = baseImage(read("scripts", "prCheck", "linux", "Dockerfile"), dotnetChannel(read(".github", "workflows", "integration.yml")));
  const hadBase = docker("image", "inspect", base).status === 0;
  if (!hadBase) {
    await logged(["pull", base], log);
  }
  // Docker's disk is a small one of its own on a Mac, and a full one stops the user's databases.
  const free = freeDisk(base);
  if (!(free >= BUILD_SPACE_MB + RESERVE_MB)) {
    if (!hadBase) {
      docker("rmi", base);
    }
    throw new Error(
      `Docker's disk has ${free} MB left, ${BUILD_SPACE_MB + RESERVE_MB} MB are needed. "docker system df" shows what takes the space; ` +
        '"docker image prune" removes untagged images',
    );
  }
  await logged(["build", "--tag", image(), ...buildArgs().flatMap((arg) => ["--build-arg", arg]), context], log);
}

/** A warning when Docker's disk is nearly full, which would also hit the user's other containers. */
export function lowDockerDisk(): string | undefined {
  const free = freeDisk(image());
  return free < RESERVE_MB ? `Docker's disk has only ${free} MB left, which can stop your other containers; see "docker system df".` : undefined;
}

export async function runLinux(parts: readonly LinuxPart[], options: Options, log: string): Promise<Result[]> {
  const state = docker("container", "inspect", "--format", "{{.State.Running}}", NAME);
  if (state.status === 0 && state.stdout.trim() === "true") {
    const note = `another run is using the container ${NAME}; wait for it, or end it with: docker rm -f ${NAME}`;
    return parts.map((part) => ({ part, state: "failed", note }));
  }
  docker("rm", "--force", NAME);
  const remove = (): void => void docker("rm", "--force", NAME);
  const interrupted = (): void => {
    remove();
    process.exit(130);
  };
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);
  rmSync(linuxReports, { recursive: true, force: true });
  mkdirSync(linuxReports, { recursive: true });
  mkdirSync(downloads, { recursive: true });
  const env = ["CSE_IT_GREP", "CSE_IT_SCENARIOS", "CSE_VSCODE_VERSION", "CSE_UI_PARALLEL"].filter((name) => process.env[name]);
  try {
    const output = createWriteStream(log, { flags: "a" });
    const child = spawn(
      "docker",
      [
        "run", "--interactive", "--init", "--log-driver=none", "--name", NAME, `--cpus=${options.cpus}`, `--memory=${MEMORY}`,
        "--tmpfs", `/home/runner:exec,mode=1777,size=${WORK_SPACE}`, "--tmpfs", "/tmp:exec,mode=1777,size=1g",
        "--volume", `${downloads}:/downloads`, "--volume", `${linuxReports}:/reports`,
        ...env.flatMap((name) => ["--env", name]),
        "--env", `CSE_PR_UI_FILTER=${options.uiFilter ?? ""}`,
        image(), "bash", "/usr/local/bin/run-checks", ...parts.map((part) => part.slice("linux:".length)),
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    child.stdout.pipe(output, { end: false });
    child.stderr.pipe(output, { end: false });
    // If the container ends early, its exit code says more than the broken pipe.
    child.stdin.on("error", () => undefined);
    await Promise.allSettled([streamTree(child.stdin), finished("docker run", child)]);
    await new Promise<void>((resolve) => output.end(resolve));
    return linuxResults(readFileSync(log, "utf8"), parts);
  } finally {
    remove();
    process.removeListener("SIGINT", interrupted);
    process.removeListener("SIGTERM", interrupted);
  }
}
