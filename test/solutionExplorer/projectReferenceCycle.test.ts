import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { findReferencePath } from "../../src/solutionExplorer/projectReferenceCycle.js";

const file = (name: string): string => path.resolve("/repo", name, `${name}.csproj`);

/** Finds the way in a solution given as project → referenced projects, by name. */
async function way(references: Record<string, string[]>, from: string, to: string): Promise<string[] | undefined> {
  const read = async (fsPath: string): Promise<string> => {
    const names = references[path.basename(fsPath, ".csproj")];
    if (!names) {
      throw new Error("no such file");
    }
    return names.map((name) => `<ProjectReference Include="..\\${name}\\${name}.csproj" />`).join("\n");
  };
  const found = await findReferencePath(file(from), file(to), read);
  return found?.map((project) => path.basename(project, ".csproj"));
}

describe("findReferencePath", () => {
  it("finds a direct and an indirect way", async () => {
    const references = { Web: ["Application"], Application: ["Domain"], Domain: [] };
    assert.deepEqual(await way(references, "Application", "Domain"), ["Application", "Domain"]);
    assert.deepEqual(await way(references, "Web", "Domain"), ["Web", "Application", "Domain"]);
  });

  it("finds none against the direction, or past a missing project", async () => {
    const references = { Web: ["Domain", "Missing"], Domain: [] };
    assert.equal(await way(references, "Domain", "Web"), undefined);
    assert.equal(await way(references, "Web", "Other"), undefined);
  });

  it("ends when the solution already has a circle", async () => {
    assert.equal(await way({ A: ["B"], B: ["A"], C: [] }, "A", "C"), undefined);
  });

  it("compares paths without regard to case", async () => {
    assert.deepEqual(await way({ Web: ["DOMAIN"] }, "Web", "Domain"), ["Web", "DOMAIN"]);
  });
});
