// NuGet without the network: packages in a folder feed inside the test workspace, and a test double
// extension that answers the nuget.org requests of the extension (search and version lists), whose
// address cannot be configured.

import { mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { crc32 } from "node:zlib";
import { uiRoot } from "./vscode.js";

export const PACKAGE = "Uitest.Alpha";
export const VERSIONS = ["1.0.0", "2.0.0"];

/** A zip archive without compression, which is all a .nupkg needs to be. */
function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    header.copy(entry, 6, 4, 30);
    entry.writeUInt32LE(offset, 42);
    parts.push(header, Buffer.from(name), data);
    directory.push(entry, Buffer.from(name));
    offset += header.length + name.length + data.length;
  }
  const size = Buffer.concat(directory).length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}

/** Writes the feed and the NuGet.config that makes it the only source, with a cache of its own. */
export function writeFeed(workspace: string): void {
  const feed = path.join(workspace, ".packages", "feed");
  mkdirSync(feed, { recursive: true });
  for (const version of VERSIONS) {
    writeFileSync(
      path.join(feed, `${PACKAGE}.${version}.nupkg`),
      zip({
        [`${PACKAGE}.nuspec`]: `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd"><metadata><id>${PACKAGE}</id><version>${version}</version><authors>test</authors><description>Test package</description></metadata></package>`,
        "lib/netstandard2.0/_._": "",
      }),
    );
  }
  writeFileSync(
    path.join(workspace, "NuGet.config"),
    `<configuration>
  <config><add key="globalPackagesFolder" value=".packages/cache" /></config>
  <packageSources><clear /><add key="local" value=".packages/feed" /></packageSources>
  <fallbackPackageFolders><clear /></fallbackPackageFolders>
</configuration>
`,
  );
}

const DOUBLE = `
const PACKAGE = ${JSON.stringify(PACKAGE)};
const VERSIONS = ${JSON.stringify(VERSIONS)};
exports.activate = () => {
  const real = globalThis.fetch;
  const json = (body) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  globalThis.fetch = async (input, init) => {
    const url = String(input.url ?? input);
    if (url === "https://api.nuget.org/v3/index.json") {
      return json({ resources: [
        { "@id": "https://nuget.invalid/search", "@type": "SearchQueryService" },
        { "@id": "https://nuget.invalid/registrations/", "@type": "RegistrationsBaseUrl/3.6.0" },
      ] });
    }
    if (url.startsWith("https://nuget.invalid/search")) {
      return json({ data: [{ id: PACKAGE, version: VERSIONS.at(-1), description: "Test package", totalDownloads: 1 }] });
    }
    if (url === "https://api.nuget.org/v3-flatcontainer/" + PACKAGE.toLowerCase() + "/index.json") {
      return json({ versions: VERSIONS });
    }
    if (url.startsWith("https://api.nuget.org/") || url.startsWith("https://nuget.invalid/")) {
      return new Response("", { status: 404 });
    }
    return real(input, init);
  };
};
`;

/** The folder of the test double extension. */
export function fakeNugetExtension(): string {
  const folder = path.join(uiRoot, "fake-nuget");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, "package.json"),
    JSON.stringify({ name: "fake-nuget", publisher: "uitest", version: "0.0.0", engines: { vscode: "^1.0.0" }, main: "./extension.js", activationEvents: ["*"] }),
  );
  writeFileSync(path.join(folder, "extension.js"), DOUBLE);
  return folder;
}
