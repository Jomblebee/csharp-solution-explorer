// The extension names itself as `editor.defaultFormatter` in `contributes.configurationDefaults`,
// which means a bare string in package.json has to keep matching this extension's identity and the
// languages it actually registers providers for. Nothing at build time checks that, so the values
// live here and a manifest test asserts them.

/** What VS Code resolves `editor.defaultFormatter` against: `<publisher>.<name>` from package.json. */
export const EXTENSION_ID = "jomblebee.jomblebee-csharp-solution-explorer";

/**
 * Languages the extension claims as the default formatter. Both come from the language server:
 * Roslyn formats C# itself, and Razor formatting is a round trip through VS Code's HTML service
 * (docs/razor-formatting.md). `razor` is deliberately absent — that id belongs to another
 * extension, and claiming a language we have no provider for makes VS Code report "cannot format".
 */
export const FORMATTER_LANGUAGES = ["csharp", "aspnetcorerazor"] as const;

interface ManifestLike {
  publisher?: string;
  name?: string;
  contributes?: {
    languages?: { id?: string }[];
    configurationDefaults?: Record<string, unknown>;
  };
}

const LANGUAGE_BLOCK = /^\[(.+)\]$/;

/** Returns one message per problem found in a manifest's `configurationDefaults`; empty means fine. */
export function validateConfigurationDefaults(manifest: ManifestLike): string[] {
  const expectedId = `${manifest.publisher}.${manifest.name}`;
  const contributed = new Set((manifest.contributes?.languages ?? []).map((language) => language.id));
  const problems: string[] = [];

  for (const [key, value] of Object.entries(manifest.contributes?.configurationDefaults ?? {})) {
    const language = LANGUAGE_BLOCK.exec(key)?.[1];
    if (language === undefined || typeof value !== "object" || value === null) {
      continue; // configurationDefaults may also carry plain settings, which are not ours to check.
    }
    const formatter = (value as Record<string, unknown>)["editor.defaultFormatter"];
    if (formatter === undefined) {
      continue;
    }
    if (formatter !== expectedId) {
      problems.push(`[${language}] sets editor.defaultFormatter to ${String(formatter)}, expected ${expectedId}`);
    }
    if (!contributed.has(language)) {
      problems.push(`[${language}] is claimed as the default formatter but is not a contributed language`);
    }
  }
  return problems;
}
