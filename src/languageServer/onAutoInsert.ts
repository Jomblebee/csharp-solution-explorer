/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Ported from dotnet/vscode-csharp (MIT), src/lsptoolshost/autoInsert/onAutoInsertFeature.ts and
// onAutoInsert.ts, simplified to one feature class.
//
// Roslyn's `textDocument/_vs_onAutoInsert` is what turns a typed `///` above a member into the
// `<summary>`/`<param>`/`<returns>` skeleton, continues a `///` comment on Enter, and moves the closing
// brace when Enter is pressed between `{}`. It is not part of LSP, so vscode-languageclient knows
// nothing of it: the client has to announce the capability, keep the trigger characters the server
// registers, and ask after each typed change.

import { randomUUID } from "node:crypto";
import * as vscode from "vscode";
import {
  ClientCapabilities,
  DocumentSelector,
  DynamicFeature,
  FeatureState,
  FormattingOptions,
  InsertTextFormat,
  ProtocolRequestType,
  RegistrationData,
  ServerCapabilities,
  TextDocumentRegistrationOptions,
  TextEdit,
  Command,
  TextDocumentIdentifier,
  Position,
} from "vscode-languageclient";
import { LanguageClient } from "vscode-languageclient/node";
import { autoInsertTrigger } from "./onAutoInsertTrigger.js";

const METHOD = "textDocument/_vs_onAutoInsert";

interface OnAutoInsertOptions {
  _vs_triggerCharacters?: string[];
}
type OnAutoInsertRegistrationOptions = TextDocumentRegistrationOptions & OnAutoInsertOptions;

interface OnAutoInsertParams {
  _vs_textDocument: TextDocumentIdentifier;
  _vs_position: Position;
  _vs_ch: string;
  _vs_options: FormattingOptions;
}

interface OnAutoInsertResponse {
  _vs_textEditFormat: InsertTextFormat;
  _vs_textEdit: TextEdit;
  command?: Command;
}

const requestType = new ProtocolRequestType<
  OnAutoInsertParams,
  OnAutoInsertResponse | null,
  never,
  void,
  OnAutoInsertRegistrationOptions
>(METHOD);

/** Keeps the server's onAutoInsert registrations; Roslyn registers it statically or dynamically. */
class OnAutoInsertFeature implements DynamicFeature<OnAutoInsertRegistrationOptions> {
  readonly registrationType = requestType;
  private readonly registrations = new Map<string, OnAutoInsertRegistrationOptions>();

  constructor(private readonly client: LanguageClient) {}

  fillClientCapabilities(capabilities: ClientCapabilities): void {
    const textDocument = (capabilities.textDocument ??= {}) as Record<string, unknown>;
    textDocument["_vs_onAutoInsert"] = { dynamicRegistration: true };
  }

  initialize(capabilities: ServerCapabilities, documentSelector: DocumentSelector | undefined): void {
    const provider = (capabilities as { _vs_onAutoInsertProvider?: OnAutoInsertOptions })._vs_onAutoInsertProvider;
    if (provider && documentSelector) {
      this.registrations.set(randomUUID(), { ...provider, documentSelector });
    }
  }

  register(data: RegistrationData<OnAutoInsertRegistrationOptions>): void {
    if (data.registerOptions.documentSelector) {
      this.registrations.set(data.id, data.registerOptions);
    }
  }

  unregister(id: string): void {
    this.registrations.delete(id);
  }

  clear(): void {
    this.registrations.clear();
  }

  getState(): FeatureState {
    const registrations = this.registrations.size > 0;
    const matches = vscode.workspace.textDocuments.some((document) => this.triggerCharacters(document));
    return { kind: "document", id: METHOD, registrations, matches };
  }

  /** The trigger characters registered for this document, if any. */
  triggerCharacters(document: vscode.TextDocument): string[] | undefined {
    for (const options of this.registrations.values()) {
      const selector = options.documentSelector;
      if (
        selector &&
        vscode.languages.match(this.client.protocol2CodeConverter.asDocumentSelector(selector), document) > 0
      ) {
        return options._vs_triggerCharacters;
      }
    }
    return undefined;
  }
}

/**
 * Adds onAutoInsert to a client that has not started yet. It listens to the didChange notifications
 * the client sends (not to VS Code's change event), so the server has the change before it is asked.
 */
export function enableOnAutoInsert(client: LanguageClient): void {
  const feature = new OnAutoInsertFeature(client);
  client.registerFeature(feature);

  let pending = new vscode.CancellationTokenSource();
  client.getFeature("textDocument/didChange").onNotificationSent(async ({ params }) => {
    const [change, ...more] = params.contentChanges;
    if (!change || more.length > 0 || !("range" in change)) {
      return;
    }
    const uri = client.protocol2CodeConverter.asUri(params.textDocument.uri);
    const document = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (!document) {
      return;
    }
    const trigger = autoInsertTrigger(change, feature.triggerCharacters(document));
    if (!trigger) {
      return;
    }

    pending.cancel();
    pending.dispose();
    pending = new vscode.CancellationTokenSource();
    const token = pending.token;
    try {
      const response = await client.sendRequest(
        requestType,
        {
          _vs_textDocument: { uri: params.textDocument.uri },
          _vs_position: trigger.position,
          _vs_ch: trigger.ch,
          _vs_options: formattingOptions(document),
        },
        token,
      );
      if (response && !token.isCancellationRequested) {
        await applyResponse(uri, response);
      }
    } catch (error) {
      if (!token.isCancellationRequested) {
        client.warn(`onAutoInsert failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  });
}

async function applyResponse(uri: vscode.Uri, response: OnAutoInsertResponse): Promise<void> {
  const { range, newText } = response._vs_textEdit;
  const target = new vscode.Range(range.start.line, range.start.character, range.end.line, range.end.character);
  let textEdit: vscode.TextEdit | vscode.SnippetTextEdit;
  if (response._vs_textEditFormat === InsertTextFormat.Snippet) {
    const snippet = vscode.SnippetTextEdit.replace(target, new vscode.SnippetString(newText));
    // Roslyn has already indented the snippet; VS Code must not re-indent it. The property is newer
    // than the VS Code API this extension targets (1.91); older versions ignore it.
    (snippet as { keepWhitespace?: boolean }).keepWhitespace = true;
    textEdit = snippet;
  } else {
    textEdit = vscode.TextEdit.replace(target, newText);
  }
  const edit = new vscode.WorkspaceEdit();
  edit.set(uri, [textEdit]);
  await vscode.workspace.applyEdit(edit);
  if (response.command) {
    await vscode.commands.executeCommand(response.command.command, ...(response.command.arguments ?? []));
  }
}

/** Tab size and spaces as the editor uses them, also when indentation is detected per file. */
function formattingOptions(document: vscode.TextDocument): FormattingOptions {
  const settings = vscode.workspace.getConfiguration("editor", document);
  const editor = settings.get<boolean>("detectIndentation")
    ? vscode.window.visibleTextEditors.find((e) => e.document === document)
    : undefined;
  const tabSize = (editor?.options.tabSize as number | undefined) ?? settings.get<number>("tabSize") ?? 4;
  const insertSpaces =
    (editor?.options.insertSpaces as boolean | undefined) ?? settings.get<boolean>("insertSpaces") ?? true;
  return FormattingOptions.create(tabSize, insertSpaces);
}
