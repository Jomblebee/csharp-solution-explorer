// Notices when an update of the pinned Roslyn server brings or drops something: the names of what it
// advertises, registers and asks us to configure are compared with serverOffer.json. Read from the
// protocol trace, which runIntegration.ts turns on in the `single` scenario. Names only, so the list
// is the same on every system.

import * as assert from "node:assert/strict";
import list from "./serverOffer.json";
import { outputChannelText, scenarioTest, waitFor } from "./harness";

interface Registration {
  method: string;
  registerOptions?: { documentSelector?: { language?: string }[] };
}

interface Offer {
  capabilities: string[];
  registrations: string[];
  options: string[];
}

/** The messages of one kind in the trace, parsed: `header` is what the line says after its level. */
function traced(log: string, header: string): unknown[] {
  return log
    .split(/^(?=\d{4}-\d\d-\d\d )/m)
    .filter((entry) => entry.split("\n")[0].includes(header))
    .map((entry) => JSON.parse(entry.slice(entry.indexOf("\n")).replace(/^\s*(Params|Result): /, "")) as unknown);
}

/** The key paths of a capabilities object; lists and `false` are values, not things offered. */
function names(value: object, prefix = ""): string[] {
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    if (child === false) {
      return [];
    }
    const name = prefix + key;
    return child !== null && typeof child === "object" && !Array.isArray(child) ? [name, ...names(child, `${name}.`)] : [name];
  });
}

const expected: Offer = list;
const unique = (list: string[]): string[] => [...new Set(list)].sort();

function offer(log: string): Offer | undefined {
  const [initialized] = traced(log, "Received response 'initialize ") as { capabilities: object }[];
  const registrations = (traced(log, "Received request 'client/registerCapability ") as { registrations: Registration[] }[])
    .flatMap((params) => params.registrations)
    .map((r) => {
      const languages = unique((r.registerOptions?.documentSelector ?? []).flatMap((filter) => filter.language ?? []));
      return languages.length ? `${r.method} (${languages.join(", ")})` : r.method;
    });
  const options = (traced(log, "Received request 'workspace/configuration ") as { items: { section: string }[] }[])
    .flatMap((params) => params.items)
    .map((item) => item.section.slice(item.section.indexOf("|") + 1));
  // Some registrations only come while the projects load.
  if (!initialized || options.length === 0 || !log.includes("'workspace/projectInitializationComplete")) {
    return undefined;
  }
  return { capabilities: unique(names(initialized.capabilities)), registrations: unique(registrations), options: unique(options) };
}

scenarioTest("single", "the language server offers what docs/language-server.md lists", 600_000, async () => {
  const found = await waitFor("the server's capabilities in the trace", 590_000, () =>
    offer(outputChannelText("C# Language Server").replace(/\r\n/g, "\n")),
  );
  const differences = (Object.keys(found) as (keyof Offer)[]).flatMap((group) => [
    ...found[group].filter((name) => !expected[group].includes(name)).map((name) => `added to ${group}: ${name}`),
    ...expected[group].filter((name) => !found[group].includes(name)).map((name) => `gone from ${group}: ${name}`),
  ]);
  assert.equal(
    differences.length,
    0,
    `What the language server offers has changed:\n  ${differences.join("\n  ")}\n` +
      "Update the feature table in docs/language-server.md, decide whether to use the feature, " +
      "then update test/integration/suite/serverOffer.json.",
  );
});
