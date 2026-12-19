using System.Text.RegularExpressions;

namespace TaskFlow.Domain.Validation;

/// <summary>
/// Allowed tag names. Uses a source-generated regex on purpose: the generated document is what the
/// integration suite needs to check that full-solution diagnostics keep coming.
/// </summary>
public static partial class TagNamePattern
{
    [GeneratedRegex("^[a-z0-9-]{1,32}$")]
    public static partial Regex Instance();

    public static bool IsValid(string name) => Instance().IsMatch(name);
}
