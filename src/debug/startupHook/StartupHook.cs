using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

/// <summary>
/// .NET runs this before Main when F5 starts a program in a terminal: the debugger attaches to the
/// running program, and without a pause here the first lines would be over by then.
/// .NET asks for exactly this name, outside a namespace.
/// </summary>
internal class StartupHook
{
    private const string Hooks = "DOTNET_STARTUP_HOOKS";

    /// <summary>Attaching takes a second or two; after this the program runs without the debugger.</summary>
    private const int LimitSeconds = 30;

    public static void Initialize()
    {
        // Programs this one starts must not wait. The wrapper script puts this hook in front of the user's own.
        string hooks = Environment.GetEnvironmentVariable(Hooks) ?? "";
        int separator = hooks.IndexOf(Path.PathSeparator);
        Environment.SetEnvironmentVariable(Hooks, separator < 0 ? null : hooks.Substring(separator + 1));

        Stopwatch waited = Stopwatch.StartNew();
        while (!Debugger.IsAttached && waited.Elapsed.TotalSeconds < LimitSeconds)
        {
            Thread.Sleep(20);
        }
    }
}
