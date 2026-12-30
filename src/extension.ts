import * as vscode from 'vscode';
import { IdlIndex, Hit } from './index';
import { Decl, Kind, ParsedFile, Pos, scopeAt } from './parser';

const LANG = 'omg.idl';
const SCOPED_NAME = /(::)?[A-Za-z_]\w*(::[A-Za-z_]\w*)*/;

const SYMBOL_KIND: Record<Kind, vscode.SymbolKind> = {
  module: vscode.SymbolKind.Namespace,
  struct: vscode.SymbolKind.Struct,
  union: vscode.SymbolKind.Struct,
  exception: vscode.SymbolKind.Struct,
  bitset: vscode.SymbolKind.Struct,
  enum: vscode.SymbolKind.Enum,
  bitmask: vscode.SymbolKind.Enum,
  enumerator: vscode.SymbolKind.EnumMember,
  typedef: vscode.SymbolKind.TypeParameter,
  const: vscode.SymbolKind.Constant,
  native: vscode.SymbolKind.TypeParameter,
  interface: vscode.SymbolKind.Interface,
  valuetype: vscode.SymbolKind.Class,
  eventtype: vscode.SymbolKind.Event,
  component: vscode.SymbolKind.Class,
  home: vscode.SymbolKind.Class,
  porttype: vscode.SymbolKind.Interface,
  connector: vscode.SymbolKind.Class,
};

const toPos = (p: Pos) => new vscode.Position(p.line, p.character);
const toRange = (a: Pos, b: Pos) => new vscode.Range(toPos(a), toPos(b));
const location = (h: Hit) => new vscode.Location(vscode.Uri.file(h.file), toRange(h.decl.nameStart, h.decl.nameEnd));

export function activate(ctx: vscode.ExtensionContext): void {
  const index = new IdlIndex();
  const decoder = new TextDecoder();

  const readFromDisk = async (uri: vscode.Uri) => {
    if (uri.scheme !== 'file') return;
    // An open editor's text is newer than the disk copy.
    if (vscode.workspace.textDocuments.some((d) => d.uri.fsPath === uri.fsPath && d.isDirty)) return;
    try { index.set(uri.fsPath, decoder.decode(await vscode.workspace.fs.readFile(uri))); }
    catch { index.delete(uri.fsPath); }
  };
  const fromDocument = (doc: vscode.TextDocument) => {
    if (doc.languageId === LANG && doc.uri.scheme === 'file') index.set(doc.uri.fsPath, doc.getText());
  };

  // Files open at startup are indexed first so the editor in front works right away.
  vscode.workspace.textDocuments.forEach(fromDocument);
  const ready = vscode.workspace.findFiles('**/*.idl').then((uris) => Promise.all(uris.map(readFromDisk)));

  const watcher = vscode.workspace.createFileSystemWatcher('**/*.idl');
  ctx.subscriptions.push(
    watcher,
    watcher.onDidCreate(readFromDisk),
    watcher.onDidChange(readFromDisk),
    watcher.onDidDelete((uri) => index.delete(uri.fsPath)),
    vscode.workspace.onDidOpenTextDocument(fromDocument),
    vscode.workspace.onDidChangeTextDocument((e) => fromDocument(e.document)),
    // Closing an unsaved editor drops its edits: go back to what is on disk.
    vscode.workspace.onDidCloseTextDocument((doc) => { if (doc.languageId === LANG) void readFromDisk(doc.uri); }),
  );

  const current = (doc: vscode.TextDocument): ParsedFile =>
    index.files.get(doc.uri.fsPath) ?? index.set(doc.uri.fsPath, doc.getText());

  // The scoped name under the cursor, cut after the segment the cursor is on,
  // so clicking `geo` in `geo::Point` goes to the module.
  const resolveAt = async (doc: vscode.TextDocument, position: vscode.Position) => {
    const range = doc.getWordRangeAtPosition(position, SCOPED_NAME);
    if (!range) return undefined;
    await ready;
    const word = doc.getText(range);
    const cut = word.indexOf('::', doc.offsetAt(position) - doc.offsetAt(range.start));
    const name = cut > 0 ? word.slice(0, cut) : word;
    const scope = scopeAt(current(doc), doc.offsetAt(position));
    const hits = index.rank(index.lookup(name, scope), doc.uri.fsPath);
    return { hits, range: new vscode.Range(range.start, range.start.translate(0, name.length)) };
  };

  const selector: vscode.DocumentSelector = { language: LANG };

  ctx.subscriptions.push(
    vscode.languages.registerDefinitionProvider(selector, {
      async provideDefinition(doc, position) {
        const r = await resolveAt(doc, position);
        return r?.hits.map(location);
      },
    }),

    vscode.languages.registerReferenceProvider(selector, {
      async provideReferences(doc, position, context) {
        const r = await resolveAt(doc, position);
        if (!r?.hits.length) return [];
        const uses = index.references(r.hits[0].decl.fqn)
          .map((u) => new vscode.Location(vscode.Uri.file(u.file), toRange(u.start, u.end)));
        return context.includeDeclaration ? [...r.hits.map(location), ...uses] : uses;
      },
    }),

    vscode.languages.registerHoverProvider(selector, {
      async provideHover(doc, position) {
        const r = await resolveAt(doc, position);
        const d = r?.hits[0]?.decl;
        if (!d) return undefined;
        const md = new vscode.MarkdownString().appendCodeblock(`${d.kind} ${d.fqn}`, LANG);
        if (d.doc) md.appendMarkdown('\n\n').appendText(d.doc);
        return new vscode.Hover(md, r.range);
      },
    }),

    vscode.languages.registerDocumentLinkProvider(selector, {
      async provideDocumentLinks(doc) {
        await ready;
        const parsed = current(doc);
        return parsed.includes.flatMap((inc) => {
          const target = index.resolveInclude(doc.uri.fsPath, inc);
          return target ? [new vscode.DocumentLink(toRange(inc.start, inc.end), vscode.Uri.file(target))] : [];
        });
      },
    }),

    vscode.languages.registerDocumentSymbolProvider(selector, {
      provideDocumentSymbols(doc) {
        return outline(current(doc).decls);
      },
    }),

    vscode.languages.registerWorkspaceSymbolProvider({
      async provideWorkspaceSymbols(query) {
        await ready;
        return index.search(query).map((h) => new vscode.SymbolInformation(
          h.decl.name, SYMBOL_KIND[h.decl.kind], h.decl.scope, location(h)));
      },
    }),
  );
}

// Nest declarations by range containment, which follows the file's own braces.
function outline(decls: Decl[]): vscode.DocumentSymbol[] {
  const roots: vscode.DocumentSymbol[] = [];
  const stack: vscode.DocumentSymbol[] = [];
  const sorted = [...decls].sort((a, b) => a.start.line - b.start.line || a.start.character - b.start.character);
  for (const d of sorted) {
    const sym = new vscode.DocumentSymbol(
      d.name, d.forward ? 'forward' : d.kind, SYMBOL_KIND[d.kind],
      toRange(d.start, d.end), toRange(d.nameStart, d.nameEnd));
    // Equal ranges (`typedef long A, B;`) are siblings, not parent and child.
    while (stack.length && (!stack[stack.length - 1].range.contains(sym.range) || stack[stack.length - 1].range.isEqual(sym.range))) stack.pop();
    (stack.length ? stack[stack.length - 1].children : roots).push(sym);
    stack.push(sym);
  }
  return roots;
}

export function deactivate(): void {}
