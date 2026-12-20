[← Documentation](README.md) · [← C# Language Server](language-server.md)

# Razor formatting: how the protocol actually works

This document records how `.razor` / `.cshtml` formatting is split between the Roslyn language
server and this extension, and — more importantly — **what was verified, against which version**.
Razor tooling has moved twice in recent releases, so when you bump `ROSLYN_LS_VERSION` in
[`src/languageServer/roslynPackage.ts`](../src/languageServer/roslynPackage.ts), re-check the
claims below rather than assuming they still hold.

## Versions this was verified against

| | |
| --- | --- |
| Roslyn language server | `5.10.0-1.26359.5` |
| Razor tooling inside it | `11.1.0-preview.26359.5` (same source commit `4d24fd6c`) |
| Equivalent `vscode-csharp` release train | 2.147.x ([#9519](https://github.com/dotnet/vscode-csharp/pull/9519), 2026-07-10) |

The pin has moved on since (the current one is `ROSLYN_LS_VERSION`). For the build pinned in
December 2026 ([vscode-csharp#10051](https://github.com/dotnet/vscode-csharp/pull/10051)) the package
layout and Razor cohost files were checked; the protocol claims below have not been re-verified
against a later build.

Two independent checks were used and agreed: the upstream sources (`dotnet/vscode-csharp` and
`dotnet/roslyn`, at the commit that pins this exact Roslyn version, not just `main`), and an IL
read of the shipped assemblies in the download cache.

## Cohosting is still the architecture

It is easy to conclude from the release notes that cohosting is gone. It is not.

- **What did change:** `rzls` — the separate Razor language server process — was removed
  ([vscode-csharp#8810](https://github.com/dotnet/vscode-csharp/pull/8810)), and Razor became a
  built-in feature of the Roslyn language server
  ([vscode-csharp#9277](https://github.com/dotnet/vscode-csharp/pull/9277), 2026-05-13). The
  `dotnet/razor` repository is archived; the tooling now lives in `dotnet/roslyn` under
  `src/Razor/src/Razor/src/**`.
- **What did not change:** the *non*-cohosting mode is what was deleted. Cohosting is the
  surviving design and is still named that way — `[CohostEndpoint(...)]`,
  `Microsoft.CodeAnalysis.Razor.CohostingShared`, 30+ `Cohost*Endpoint` types in
  `Microsoft.VisualStudioCode.RazorExtension.dll`. The `UseRazorCohostServer` feature flag
  survives only as a telemetry constant, hard-coded to `true`.

This is why [`razorEndpoints.ts`](../src/languageServer/razor/razorEndpoints.ts) is written the way
it is, and why the `csharp`-only static `documentSelector` in
[`roslynClient.ts`](../src/languageServer/roslynClient.ts) is still correct: Razor capabilities are
registered *dynamically* by the server.

## The server does not format HTML — we do

This is the single most important fact here.

`RazorFormattingService` runs the pipeline `HtmlFormattingPass → RazorFormattingPass →
CSharpFormattingPass`, and `HtmlFormattingPass` is a **consumer of edits that came from the
client**, not an HTML formatter. The assemblies' own XML docs say so:

- `HtmlOnTypeFormattingPass` — *"Gets edits **in Html files**, and returns edits to Razor files,
  with nicely formatted Html"*
- `LineInfo.FixedIndentLevel` — *"The indent level that **the Html formatter applied** to this line"*
- `FormattingUtilities.FixHtmlTextEdits` — *"Sometimes **the Html language server** will send back
  an edit that contains a tilde…"*

There is no server-side HTML formatter in any shipped assembly. And the round-trip is not
optional — `CohostDocumentFormattingEndpoint` bails out entirely when the client does not answer:

```csharp
var htmlResult = await TryGetHtmlFormattingEditsAsync(request, razorDocument, cancellationToken);
if (htmlResult is not { } htmlEdits)
{
    _logger.LogDebug($"Didn't get any edits back from Html");
    return null;                       // no formatting at all — there is no C#-only fallback
}
```

The matching log string is in the binary verbatim: *"Didn't get any ranges back from Html.
Returning null so we can abandon the whole thing"*.

**Consequence:** if VS Code's HTML formatter is unavailable — most realistically because the user
set `html.format.enable: false` — Razor files do not get formatted **at all**, not merely "without
the HTML part".

### The "new formatting engine" made this stricter, not looser

The old engine was deleted when
[razor#11415](https://github.com/dotnet/razor/pull/11415) turned the new one on by default
(2025-01-25), which is why the `razor.languageServer.useNewFormattingEngine` flag no longer exists.
Then [razor#11646](https://github.com/dotnet/razor/pull/11646) ("Don't format if we didn't get a
response from the Html formatter", 2025-03-20) added the bail-out above, because *"the new
formatting engine doesn't format things nicely if we don't get a response from Html"*.

## The wire protocol

The server wraps the original LSP params in an envelope and sends it **to the client** as a
request. The envelope is `HtmlForwardedRequest<T>`:

```json
{
  "textDocument": { "uri": "file:///…/Counter.razor" },
  "checksum": "<string>",
  "request": { /* the verbatim LSP params */ }
}
```

Three fields, no `hostDocumentVersion`. Note the URI is the **`.razor` document**, not the virtual
HTML document — resolving it to the projected buffer is the client's job. This matches
`Forwarded<T>` in [`razorEndpoints.ts`](../src/languageServer/razor/razorEndpoints.ts), which every
other forwarded feature already uses.

### Method names

| Server endpoint | Method sent to the client |
| --- | --- |
| `CohostDocumentFormattingEndpoint` | `textDocument/formatting` |
| `CohostOnTypeFormattingEndpoint` | `textDocument/onTypeFormatting` |
| `CohostRangeFormattingEndpoint` | **`textDocument/formatting`** |

**There is deliberately no `textDocument/rangeFormatting` handler on the client.** Range formatting
builds a whole-document `DocumentFormattingParams` server-side, discards the range, and filters the
result afterwards — upstream's comment: *"our formatting engine can't deal with relative formatting
results"*. Upstream registers only the two handlers as well. Selecting a block and running **Format
Selection** therefore arrives here as `textDocument/formatting`.

### Coordinates: return them unchanged

Edits are returned in projected-HTML coordinates and the **server** maps them back. The generated
HTML replaces every C# region with `~` tildes at identical offsets, so the two documents are
positionally 1:1 and the server can call `razorSourceText.GetTextChange(htmlEdit)` directly.
Mapping on the client would map twice.

### On-type trigger characters

From `RazorFormattingService`'s static constructor:

| | |
| --- | --- |
| `firstTriggerCharacter` | `}` |
| `moreTriggerCharacter` | `;`, `\n`, `{` |

`>` is **not** an on-type formatting trigger (it only triggers auto-insert). Anything outside the
set is rejected server-side with *"Unexpected trigger character"*.

### Capability gating

`GetRegistrations` on each formatting endpoint checks the client's
`textDocument.<feature>.dynamicRegistration` capability and returns an empty registration array if
it is not `true` — the endpoint then never registers and Razor formatting silently never happens.
`vscode-languageclient` advertises all three by default and this extension does not override client
capabilities, so no action is needed; just don't start filtering capabilities.

The dynamic registration uses document filter `language: aspnetcorerazor`,
`pattern: **/*.{razor,cshtml}`.

## Two upstream workarounds we have to copy

Both come from `dotnet/vscode-csharp`'s `src/razor/src/formatting/formattingHandler.ts` and both
exist because of VS Code bugs, not Razor bugs:

1. **Use the range formatter for whole-document formatting.** Call
   `vscode.executeFormatRangeProvider` over the entire document rather than
   `vscode.executeFormatDocumentProvider` — the document formatter does not respect HTML settings
   ([microsoft/vscode#191395](https://github.com/microsoft/vscode/issues/191395)).
2. **Clamp returned edit ranges.** The HTML language service sometimes returns an end position past
   the end of the document ([microsoft/vscode#175298](https://github.com/microsoft/vscode/issues/175298)),
   which throws when the server applies it.

## C# formatting needs no client code

`Microsoft.CodeAnalysis.LanguageServer.Protocol.dll` implements `FormatDocumentHandler`,
`FormatDocumentRangeHandler` and `FormatDocumentOnTypeHandler`. Roslyn formats `.cs` entirely on its
own and the client passes those capabilities straight through, so `.cs` formatting works as soon as
the server runs and the extension is selected as `editor.defaultFormatter`.

## Razor settings the server asks for

`CohostConfigurationChangedService` pulls exactly four sections in one `workspace/configuration`
batch, using editorconfig-style snake_case names:

- `razor.format.code_block_brace_on_next_line`
- `razor.format.attribute_indent_style`
- `razor.completion.commit_elements_with_space`
- `html.auto_closing_tags`

`resolveServerConfig` in [`roslynClient.ts`](../src/languageServer/roslynClient.ts) answers `null`
for all of them, so the server keeps its defaults (`CodeBlockBraceOnNextLine: false`,
`AttributeIndentStyle: AlignWithFirst`, `FormatOnType: true`, `FormatOnPaste: true`). That is fine
for formatting to work; surfacing them as extension settings is possible but has not been done.

Note that `razor.format.enable` is a `//TODO:` upstream — **there is no way to disable Razor
formatting server-side today.**

## Sources

- [`CohostDocumentFormattingEndpoint.cs`](https://github.com/dotnet/roslyn/blob/main/src/Razor/src/Razor/src/Microsoft.CodeAnalysis.Razor.CohostingShared/Formatting/CohostDocumentFormattingEndpoint.cs)
- [`CohostRangeFormattingEndpoint.cs`](https://github.com/dotnet/roslyn/blob/main/src/Razor/src/Razor/src/Microsoft.CodeAnalysis.Razor.CohostingShared/Formatting/CohostRangeFormattingEndpoint.cs)
- [`CohostOnTypeFormattingEndpoint.cs`](https://github.com/dotnet/roslyn/blob/main/src/Razor/src/Razor/src/Microsoft.CodeAnalysis.Razor.CohostingShared/Formatting/CohostOnTypeFormattingEndpoint.cs)
- [`HtmlRequestInvoker.cs`](https://github.com/dotnet/roslyn/blob/main/src/Razor/src/Razor/src/Microsoft.VisualStudioCode.RazorExtension/Services/HtmlRequestInvoker.cs) — the envelope
- [`RazorFormattingService.cs`](https://github.com/dotnet/roslyn/blob/main/src/Razor/src/Razor/src/Microsoft.CodeAnalysis.Remote.Razor/Formatting/RazorFormattingService.cs) — the pass pipeline
- [`CohostConfigurationChangedService.cs`](https://github.com/dotnet/roslyn/blob/main/src/Razor/src/Razor/src/Microsoft.VisualStudioCode.RazorExtension/Services/CohostConfigurationChangedService.cs)
- vscode-csharp client side: [`razorEndpoints.ts`](https://github.com/dotnet/vscode-csharp/blob/main/src/lsptoolshost/razor/razorEndpoints.ts), [`formattingHandler.ts`](https://github.com/dotnet/vscode-csharp/blob/main/src/razor/src/formatting/formattingHandler.ts)
- Architecture moves: [vscode-csharp#8469](https://github.com/dotnet/vscode-csharp/pull/8469), [#8810](https://github.com/dotnet/vscode-csharp/pull/8810), [#9277](https://github.com/dotnet/vscode-csharp/pull/9277) · [razor#13021](https://github.com/dotnet/razor/issues/13021) (archival), [#13140](https://github.com/dotnet/razor/issues/13140)
- Formatting engine: [razor#11415](https://github.com/dotnet/razor/pull/11415), [#11646](https://github.com/dotnet/razor/pull/11646)
