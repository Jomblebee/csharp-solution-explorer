// Writes a large C# solution that is full of errors, warnings and messages, so the Error List can be
// tried in a real VS Code the way a big repository fills it: the build's entries, the language
// server's live ones, many projects and files.
//
//   npm run sample:error-list-stress                          # 40 projects × 50 files
//   npm run sample:error-list-stress -- --projects 80 --files 100 --errors 20
//
// Then open it with the launch configuration "Run Extension (Error List stress solution)" and build
// it, or let the language server analyse the whole solution. The folder (samples/ErrorListStress) is
// git-ignored and written anew each run.
//
// Every file reports the same kinds of entries, each a few times: compiler warnings (unused variables,
// nullable, obsolete, unreachable code, missing XML comments), .NET analyzer rules (all of them on,
// via AnalysisMode All) and code-style messages from the language server. `--errors` files also hold
// a compiler error each, spread over the projects.

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";

const root = path.resolve(__dirname, "..", "..");
const outDir = path.join(root, "samples", "ErrorListStress");

const WORDS = ["Order", "Customer", "Invoice", "Payment", "Shipment", "Catalog", "Account", "Report", "Session", "Inventory", "Pricing", "Audit"];
const LAYERS = ["Api", "Core", "Domain", "Infrastructure", "Worker"];

interface Options {
  projects: number;
  files: number;
  errors: number;
}

function parseOptions(args: string[]): Options {
  const options: Options = { projects: 40, files: 50, errors: 10 };
  for (let i = 0; i < args.length; i++) {
    const key = args[i].replace(/^--/, "") as keyof Options;
    const value = Number(args[i + 1]);
    if (!(key in options) || !Number.isInteger(value) || value < 0) {
      throw new Error(`Unknown option or value: ${args[i]} ${args[i + 1] ?? ""}\nOptions: --projects N --files N --errors N`);
    }
    options[key] = value;
    i++;
  }
  return options;
}

/** The installed SDK's own target framework (net10.0 for SDK 10.0.x), so the solution builds here. */
function targetFramework(): string {
  const version = execFileSync("dotnet", ["--version"], { encoding: "utf8" }).trim();
  return `net${version.split(".")[0]}.0`;
}

function projectName(index: number): string {
  return `Stress.${WORDS[index % WORDS.length]}.${LAYERS[index % LAYERS.length]}${String(index + 1).padStart(3, "0")}`;
}

function csproj(framework: string): string {
  return `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFramework>${framework}</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <!-- Many warnings on purpose: every .NET analyzer rule on, XML comments required. -->
    <AnalysisMode>All</AnalysisMode>
    <GenerateDocumentationFile>true</GenerateDocumentationFile>
    <EnforceCodeStyleInBuild>false</EnforceCodeStyleInBuild>
  </PropertyGroup>

</Project>
`;
}

/** A class with a few of each kind of entry; `withError` adds a compiler error (CS0103). */
function classFile(namespace: string, className: string, withError: boolean): string {
  const error = withError
    ? `
    public int Broken()
    {
        return undefinedValue + 1;
    }
`
    : "";
  return `using System.Globalization;
using System.Text;

namespace ${namespace};

public class ${className}
{
    private readonly List<string> _items = new List<string>();

    public string Name { get; set; }
    public string Description { get; set; }
    public ${className}? Parent { get; set; }

    [Obsolete("Use LoadAsync instead.")]
    public void Load()
    {
    }

    public int Count(string value)
    {
        int unused;
        int assigned = 42;
        var text = value.ToString();
        text = value.Trim();
        Load();
        return value.Length;
    }

    public string Format(int number)
    {
        return number.ToString() + string.Format("{0}", number);
    }

    public async Task<int> RunAsync(Stream stream)
    {
        await Task.Delay(1);
        var buffer = new byte[16];
        await stream.ReadAsync(buffer, 0, buffer.Length);
        return buffer.Length;
    }

    public string Describe(${className} other)
    {
        return other.Name.ToUpper() + Parent.Name;
    }

    public void Add(string item)
    {
        _items.Add(item);
        return;
        Console.WriteLine("unreachable");
    }

    public bool Matches(string left, string right)
    {
        return left.ToLower() == right.ToLower();
    }
${error}}
`;
}

function main(): void {
  const options = parseOptions(process.argv.slice(2));
  const framework = targetFramework();
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const total = options.projects * options.files;
  // Spread the error files evenly over all files.
  const errorEvery = options.errors > 0 ? Math.max(1, Math.floor(total / options.errors)) : Infinity;
  const projectPaths: string[] = [];
  let fileIndex = 0;
  for (let p = 0; p < options.projects; p++) {
    const name = projectName(p);
    const dir = path.join(outDir, "src", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${name}.csproj`), csproj(framework));
    projectPaths.push(`src/${name}/${name}.csproj`);
    for (let f = 0; f < options.files; f++, fileIndex++) {
      const folder = WORDS[f % WORDS.length];
      const className = `${WORDS[(f + p) % WORDS.length]}Service${String(f + 1).padStart(3, "0")}`;
      mkdirSync(path.join(dir, folder), { recursive: true });
      const withError = fileIndex % errorEvery === 0 && fileIndex / errorEvery < options.errors;
      writeFileSync(path.join(dir, folder, `${className}.cs`), classFile(`${name}.${folder}`, className, withError));
    }
  }
  writeFileSync(
    path.join(outDir, "ErrorListStress.slnx"),
    `<Solution>\n  <Folder Name="/src/">\n${projectPaths.map((project) => `    <Project Path="${project}" />`).join("\n")}\n  </Folder>\n</Solution>\n`,
  );
  console.log(
    `Wrote ${path.relative(root, outDir)}: ${options.projects} projects, ${total} files, ${Math.min(options.errors, total)} with an error (${framework}).`,
  );
  console.log('Open it with the launch configuration "Run Extension (Error List stress solution)".');
}

main();
