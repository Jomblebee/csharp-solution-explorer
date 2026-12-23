// Reads CodeQL's results (SARIF) and tells which are new, as GitHub's pull request check does. Pure:
// no IO, unit-tested.

export type Severity = "critical" | "high" | "medium" | "low" | "error" | "warning" | "note";

export interface Alert {
  rule: string;
  severity: Severity;
  path: string;
  line: number;
  message: string;
  /** The same for an alert that only moved within its file. */
  fingerprint: string;
}

interface SarifRule {
  id: string;
  defaultConfiguration?: { level?: string };
  properties?: { "security-severity"?: string; "problem.severity"?: string };
}

interface SarifRun {
  tool: { driver: { rules?: SarifRule[] }; extensions?: { rules?: SarifRule[] }[] };
  results?: {
    ruleId: string;
    message: { text?: string };
    locations?: { physicalLocation?: { artifactLocation?: { uri?: string }; region?: { startLine?: number } } }[];
    partialFingerprints?: Record<string, string>;
  }[];
}

/** GitHub's names for a security score; other rules have their problem severity. */
function severityOf(rule: SarifRule | undefined): Severity {
  const score = Number(rule?.properties?.["security-severity"]);
  if (score > 0) {
    return score >= 9 ? "critical" : score >= 7 ? "high" : score >= 4 ? "medium" : "low";
  }
  const level = rule?.properties?.["problem.severity"] ?? rule?.defaultConfiguration?.level;
  return level === "error" ? "error" : level === "recommendation" || level === "note" ? "note" : "warning";
}

/** On one line; "[this value](1)" links to a related location, and there is one line for each of them. */
function plainMessage(text: string): string {
  const lines = text.replace(/\[([^\]]*)\]\(\d+\)/g, "$1").split("\n").map((line) => line.trim());
  return [...new Set(lines)].join(" ").trim();
}

export function readAlerts(sarif: string): Alert[] {
  return (JSON.parse(sarif) as { runs: SarifRun[] }).runs.flatMap((run) => {
    const rules = new Map([run.tool.driver, ...(run.tool.extensions ?? [])].flatMap((t) => t.rules ?? []).map((r) => [r.id, r]));
    return (run.results ?? []).map((result) => {
      const location = result.locations?.[0]?.physicalLocation;
      return {
        rule: result.ruleId,
        severity: severityOf(rules.get(result.ruleId)),
        path: decodeURIComponent(location?.artifactLocation?.uri ?? "?"),
        line: location?.region?.startLine ?? 1,
        message: plainMessage(result.message.text ?? ""),
        fingerprint: result.partialFingerprints?.primaryLocationLineHash ?? "",
      };
    });
  });
}

/** The alerts of `head` that `base` does not have. */
export function newAlerts(head: readonly Alert[], base: readonly Alert[]): Alert[] {
  const key = (alert: Alert): string => [alert.rule, alert.path, alert.fingerprint].join("\n");
  const known = new Map<string, number>();
  for (const alert of base) {
    known.set(key(alert), (known.get(key(alert)) ?? 0) + 1);
  }
  return head.filter((alert) => {
    const left = known.get(key(alert)) ?? 0;
    known.set(key(alert), left - 1);
    return left <= 0;
  });
}

/**
 * Whether an alert fails the check of a pull request: the thresholds of the ruleset on main (Settings
 * > Rules: security alerts "High or higher", other alerts "Errors"), which are also GitHub's defaults.
 */
export function blocks(alert: Alert): boolean {
  return ["critical", "high", "error"].includes(alert.severity);
}

/** One line per alert, those that fail the check first. */
export function describeAlerts(alerts: readonly Alert[]): string[] {
  return [...alerts]
    .sort((a, b) => Number(blocks(b)) - Number(blocks(a)) || a.path.localeCompare(b.path) || a.line - b.line)
    .map((a) => `${blocks(a) ? "✘" : "!"} ${a.path}:${a.line}  ${a.rule} (${a.severity})  ${a.message}`);
}

const LANGUAGES = {
  "javascript-typescript": /\.(?:[cm]?[jt]s|[jt]sx|html?)$|(?:^|\/)(?:package|tsconfig[^/]*)\.json$/,
  actions: /^\.github\/|(?:^|\/)action\.ya?ml$/,
  csharp: /\.(?:cs|cshtml|razor|csproj|props|targets|slnx?)$|(?:^|\/)(?:global\.json|nuget\.config)$/i,
};
export type Language = keyof typeof LANGUAGES;

/** The languages of GitHub's default setup for this repository. */
export const ALL_LANGUAGES = Object.keys(LANGUAGES) as Language[];

/** The languages that can have new alerts, given the files changed since the base. */
export function changedLanguages(files: readonly string[]): Language[] {
  return ALL_LANGUAGES.filter((language) => files.some((file) => LANGUAGES[language].test(file)));
}
