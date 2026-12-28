// How a project is run without the debugger: the options of `dotnet run`. Pure.

export interface RunOptions {
  configuration: string;
  /** Only for a project with several target frameworks. */
  framework?: string;
  /** The launch profile chosen for the project; without one the SDK takes the first of the file. */
  profile?: string;
  /** Run without any launch profile. */
  noProfile?: boolean;
}

/** The options `dotnet run` and `dotnet watch run` share. */
export function runArguments({ configuration, framework, profile, noProfile }: RunOptions): string[] {
  return [
    "-c",
    configuration,
    ...(framework ? ["--framework", framework] : []),
    ...(noProfile ? ["--no-launch-profile"] : profile ? ["--launch-profile", profile] : []),
  ];
}
