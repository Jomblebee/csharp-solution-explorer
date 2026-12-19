// The startup project kept per solution, as in Visual Studio. Pure, so it is unit-tested;
// `launchProfileState.ts` persists the map.

/** The map with `project` as `solution`'s startup project; undefined removes the entry. */
export function withStartupProject(
  map: Readonly<Record<string, string>>,
  solution: string,
  project: string | undefined,
): Record<string, string> {
  const next = { ...map };
  if (project === undefined) {
    delete next[solution];
  } else {
    next[solution] = project;
  }
  return next;
}

/**
 * The startup project of `solution`. A value from before startup projects were kept per solution
 * (`legacy`) goes to the first solution that has none yet; `migrated` says the map changed.
 */
export function takeStartupProject(
  map: Readonly<Record<string, string>>,
  solution: string,
  legacy: string | undefined,
): { project: string | undefined; map: Record<string, string>; migrated: boolean } {
  if (map[solution] !== undefined || legacy === undefined) {
    return { project: map[solution], map: { ...map }, migrated: false };
  }
  return { project: legacy, map: { ...map, [solution]: legacy }, migrated: true };
}
