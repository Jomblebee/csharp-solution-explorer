// Pure helpers for the launch-profile dropdown in the Run & Search bar. Free of `vscode` imports so
// the option rules are unit-testable without an extension host; the host maps the sentinel values
// back to the launch profile state (undefined / NO_PROFILE / a name).

/** Dropdown value for "no pin — let the .NET SDK pick the file's first runnable profile". */
export const DEFAULT_PROFILE_VALUE = "__default__";
/** Dropdown value for "run with `--no-launch-profile`". */
export const NO_PROFILE_VALUE = "__none__";
/** Dropdown value that opens the full profile picker (edit, duplicate, delete, new). */
export const EDIT_PROFILES_VALUE = "__edit__";

/** What the user pinned for the startup project. */
export type ProfilePin = { kind: "default" } | { kind: "none" } | { kind: "named"; name: string };

export interface ProfileOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface ProfileChoices {
  options: ProfileOption[];
  /** The value to show as selected. */
  selected: string;
}

/**
 * The dropdown: every runnable profile, then "Default (<first runnable>)" and "No launch profile",
 * then non-`Project` profiles greyed out (shown so it is clear why they are not offered), then
 * "Edit profiles…". A pin whose profile no longer exists selects the default, which is what runs.
 */
export function buildProfileChoices(
  profiles: readonly { name: string; runnable: boolean }[],
  pin: ProfilePin,
): ProfileChoices {
  const runnable = profiles.filter((p) => p.runnable);
  const unsupported = profiles.filter((p) => !p.runnable);
  const defaultName = runnable[0]?.name;

  const options: ProfileOption[] = runnable.map((p) => ({ value: p.name, label: p.name }));
  options.push(
    { value: DEFAULT_PROFILE_VALUE, label: defaultName ? `Default (${defaultName})` : "Default" },
    { value: NO_PROFILE_VALUE, label: "No launch profile" },
  );
  for (const p of unsupported) {
    options.push({ value: `unsupported:${p.name}`, label: `${p.name} (not supported)`, disabled: true });
  }
  options.push({ value: EDIT_PROFILES_VALUE, label: "Edit profiles…" });

  let selected = DEFAULT_PROFILE_VALUE;
  if (pin.kind === "none") {
    selected = NO_PROFILE_VALUE;
  } else if (pin.kind === "named") {
    const wanted = pin.name.toLowerCase();
    selected = runnable.find((p) => p.name.toLowerCase() === wanted)?.name ?? DEFAULT_PROFILE_VALUE;
  }
  return { options, selected };
}
