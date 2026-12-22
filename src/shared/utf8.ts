/**
 * Decodes a file that is written back after an edit. A plain `TextDecoder` drops a UTF-8 byte order mark,
 * so the file would lose it; here it stays as the first character, and `TextEncoder` writes it again.
 * `JSON.parse` does not accept that character.
 */
export function decodeUtf8KeepingBom(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}
