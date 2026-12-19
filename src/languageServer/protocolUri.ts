// How document URIs travel to the Roslyn server. Kept free of `vscode` (it takes the URI's own
// `toString`) so it is unit-tested.
//
// Source-generated documents (scheme `roslyn-source-generated`, e.g. the output of `[GeneratedRegex]`)
// carry their identity in the query: `…?documentId=…&hintName=…&assemblyPath=…`. VS Code's default
// `Uri.toString()` percent-encodes `=` and `&` there, and Roslyn can then no longer read the URI back.
// That broke two things: Go to Definition into generated code opened nothing, and every
// `workspace/diagnostic` request failed ("Could not get documentId from ?documentId%3D…") once the
// client sent such a document's result id back, so after six failures the client stopped pulling and
// the Problems panel froze on part of the solution. Microsoft's C# extension sends every URI
// unencoded; here only these documents are, so file URIs (and paths such as "C# Solution Explorer")
// keep the encoding the server has always received.

/** The URI scheme of Roslyn's source-generated documents. */
export const SOURCE_GENERATED_SCHEME = "roslyn-source-generated";

export interface UriLike {
  scheme: string;
  toString(skipEncoding?: boolean): string;
}

/** The URI as the server expects it. */
export function toProtocolUri(uri: UriLike): string {
  return uri.scheme === SOURCE_GENERATED_SCHEME ? uri.toString(true) : uri.toString();
}
