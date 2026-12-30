// Lightweight OMG IDL declaration scanner. No vscode import, so it is unit-testable.
// It is not a validating parser: it finds what navigation needs (declarations,
// their scopes and ranges, docs, #include lines) and skips everything else.

export interface Pos { line: number; character: number }

export type Kind =
  | 'module' | 'struct' | 'union' | 'enum' | 'enumerator' | 'bitmask' | 'bitset'
  | 'typedef' | 'const' | 'native' | 'interface' | 'exception' | 'valuetype'
  | 'eventtype' | 'component' | 'home' | 'porttype' | 'connector';

export interface Decl {
  name: string;
  fqn: string;            // scoped name without leading '::', e.g. geo::Point
  kind: Kind;
  scope: string;          // fqn of the enclosing scope ('' at file level)
  forward: boolean;       // `struct Foo;`
  nameStart: Pos;
  nameEnd: Pos;
  start: Pos;             // first annotation / keyword of the declaration
  end: Pos;               // after the closing '}' or ';'
  doc?: string;
}

export interface Include { path: string; start: Pos; end: Pos }   // range of the path text
export interface ScopeRange { fqn: string; start: number; end: number } // body offsets

// A use of a (possibly scoped) name, e.g. `geo::Point` in a member type.
// Each segment keeps its own range so `geo` and `Point` can be matched separately.
export interface Ref {
  absolute: boolean;      // written with a leading '::'
  offset: number;         // offset of the first segment, for scopeAt
  segments: { name: string; start: Pos; end: Pos }[];
}

export interface ParsedFile { decls: Decl[]; includes: Include[]; scopes: ScopeRange[]; refs: Ref[] }

interface Tok { t: string; s: number; e: number; doc?: string }

const TYPE_KW = new Set<string>([
  'struct', 'union', 'enum', 'bitmask', 'bitset', 'interface', 'exception',
  'valuetype', 'eventtype', 'component', 'home', 'porttype', 'connector',
]);
const IDENT = /^[A-Za-z_]\w*$/;
// Words that are never a reference to a user type.
const KEYWORDS = new Set<string>([
  ...TYPE_KW, 'module', 'typedef', 'const', 'native', 'switch', 'case', 'default',
  'sequence', 'string', 'wstring', 'map', 'fixed', 'long', 'short', 'unsigned', 'double',
  'float', 'boolean', 'char', 'wchar', 'octet', 'int8', 'uint8', 'int16', 'uint16', 'int32',
  'uint32', 'int64', 'uint64', 'any', 'void', 'in', 'out', 'inout', 'oneway', 'raises',
  'attribute', 'readonly', 'abstract', 'local', 'custom', 'truncatable', 'supports',
  'public', 'private', 'factory', 'bitfield', 'TRUE', 'FALSE', 'Object', 'ValueBase',
]);
// A name followed by one of these, right after a type, is the declarator (`Point p;`), not a use.
const DECLARATOR_END = new Set([';', ',', '[', '=', ')']);

export function parse(text: string): ParsedFile {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  const pos = (off: number): Pos => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= off) lo = mid; else hi = mid - 1; }
    return { line: lo, character: off - lineStarts[lo] };
  };

  const includes: Include[] = [];
  const toks = tokenize(text, pos, includes);
  const decls: Decl[] = [];
  const scopes: ScopeRange[] = [];
  // One entry per open '{'; named entries are scopes, `decl` gets its end on '}'.
  const stack: { fqn?: string; decl?: Decl; bodyStart: number }[] = [];
  const curScope = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].fqn !== undefined) return stack[i].fqn!; return ''; };
  const join = (s: string, n: string) => (s ? `${s}::${n}` : n);

  let stmt: Tok | undefined;      // first token of the current declaration
  let annDoc: string | undefined; // text from @doc(...)
  const declNames = new Set<number>(); // offsets of declaration name tokens

  const add = (kind: Kind, nameTok: Tok, scope: string, forward = false): Decl => {
    declNames.add(nameTok.s);
    const first = stmt ?? nameTok;
    const d: Decl = {
      name: nameTok.t, fqn: join(scope, nameTok.t), kind, scope, forward,
      nameStart: pos(nameTok.s), nameEnd: pos(nameTok.e),
      start: pos(first.s), end: pos(nameTok.e),
      doc: annDoc ?? first.doc,
    };
    decls.push(d);
    return d;
  };
  // Skip a balanced (...) / <...> / [...] group starting at k; returns the index after it.
  const skipGroup = (k: number): number => {
    const open = toks[k].t, close = open === '(' ? ')' : open === '<' ? '>' : ']';
    let depth = 0;
    for (; k < toks.length; k++) {
      if (toks[k].t === open) depth++;
      else if (toks[k].t === close && --depth === 0) return k + 1;
    }
    return k;
  };
  const endStmt = () => { stmt = undefined; annDoc = undefined; };

  for (let k = 0; k < toks.length; k++) {
    const tok = toks[k];
    const t = tok.t;

    if (t === ';') { endStmt(); continue; }
    if (t === '{') { stack.push({ bodyStart: tok.e }); endStmt(); continue; }
    if (t === '}') {
      const top = stack.pop();
      if (top?.fqn !== undefined) scopes.push({ fqn: top.fqn, start: top.bodyStart, end: tok.s });
      if (top?.decl) top.decl.end = pos((toks[k + 1]?.t === ';' ? toks[k + 1] : tok).e);
      endStmt();
      continue;
    }

    stmt ??= tok;

    if (t === '@') {
      const name = toks[k + 1]?.t;
      let j = k + 2;
      if (toks[j]?.t === '(') {
        const after = skipGroup(j);
        if (name === 'doc') {
          const strs = toks.slice(j + 1, after - 1).filter((x) => x.t.startsWith('"')).map((x) => unquote(x.t));
          if (strs.length) annDoc = strs.join('');
        }
        j = after;
      }
      k = j - 1;
      continue;
    }

    const next = toks[k + 1];
    const scope = curScope();

    if (t === 'module' && next && IDENT.test(next.t)) {
      const d = add('module', next, scope);
      k++;
      if (toks[k + 1]?.t === '{') { stack.push({ fqn: d.fqn, decl: d, bodyStart: toks[k + 1].e }); k++; endStmt(); }
      continue;
    }

    if (TYPE_KW.has(t) && next && IDENT.test(next.t)) {
      // Find the body '{' or a forward-declaration ';' (skipping `: Base`, `switch (...)`, ...).
      let j = k + 2;
      while (j < toks.length && toks[j].t !== '{' && toks[j].t !== ';') j = toks[j].t === '(' || toks[j].t === '<' ? skipGroup(j) : j + 1;
      if (toks[j]?.t === ';') { add(t as Kind, next, scope, true).end = pos(toks[j].e); k = j; endStmt(); continue; }
      const d = add(t as Kind, next, scope);
      if (j >= toks.length) { k = j; continue; }
      if (t === 'enum' || t === 'bitmask') {
        // Enumerators: the identifier right before each ',' or the closing '}'.
        const close = matchingBrace(toks, j, skipGroup);
        for (let m = j + 1; m < close; m++) {
          if (toks[m].t === '(') { m = skipGroup(m) - 1; continue; }
          if (IDENT.test(toks[m].t) && (toks[m + 1]?.t === ',' || m + 1 === close)) {
            const e = toks[m];
            declNames.add(e.s);
            decls.push({
              name: e.t, fqn: join(d.fqn, e.t), kind: 'enumerator', scope: d.fqn, forward: false,
              nameStart: pos(e.s), nameEnd: pos(e.e), start: pos(e.s), end: pos(e.e), doc: e.doc,
            });
          }
        }
        k = toks[close + 1]?.t === ';' ? close + 1 : close;
        d.end = pos(toks[k].e);
        endStmt();
        continue;
      }
      stack.push({ fqn: d.fqn, decl: d, bodyStart: toks[j].e });
      k = j;
      endStmt();
      continue;
    }

    if (t === 'typedef') {
      // Declarators: identifiers at depth 0 followed by ',', ';' or '['.
      let j = k + 1;
      const names: Tok[] = [];
      while (j < toks.length && toks[j].t !== ';') {
        const x = toks[j].t;
        if (x === '(' || x === '<' || x === '[') { j = skipGroup(j); continue; }
        const after = toks[j + 1]?.t;
        if (IDENT.test(x) && (after === ',' || after === ';' || after === '[')) names.push(toks[j]);
        j++;
      }
      for (const nm of names) add('typedef', nm, scope).end = pos((toks[j] ?? nm).e);
      k = j;
      endStmt();
      continue;
    }

    if (t === 'const') {
      let j = k + 1;
      while (j < toks.length && toks[j].t !== '=' && toks[j].t !== ';') j = toks[j].t === '<' ? skipGroup(j) : j + 1;
      const nameTok = toks[j - 1];
      while (j < toks.length && toks[j].t !== ';') j++;
      if (nameTok && IDENT.test(nameTok.t)) add('const', nameTok, scope).end = pos((toks[j] ?? nameTok).e);
      k = j;
      endStmt();
      continue;
    }

    if (t === 'native' && next && IDENT.test(next.t)) { add('native', next, scope); k++; continue; }
  }

  return { decls, includes, scopes, refs: collectRefs(toks, declNames, pos) };
}

// Every name use that is not a keyword, inside an annotation, a declaration name or a
// declarator (member, parameter, typedef or const name).
function collectRefs(toks: Tok[], declNames: Set<number>, pos: (o: number) => Pos): Ref[] {
  const refs: Ref[] = [];
  for (let k = 0; k < toks.length; k++) {
    if (toks[k].t === '@') {
      // Skip the annotation name and its arguments: `@verbatim(language="c")`, `@key`.
      k++;
      if (toks[k + 1]?.t === '(') {
        for (let depth = 0, m = k + 1; m < toks.length; m++) {
          if (toks[m].t === '(') depth++;
          else if (toks[m].t === ')' && --depth === 0) { k = m; break; }
        }
      }
      continue;
    }
    const first = k;
    const absolute = toks[k].t === '::';
    let j = absolute ? k + 1 : k;
    if (!IDENT.test(toks[j]?.t ?? '')) continue;
    const segs: Tok[] = [toks[j]];
    while (toks[j + 1]?.t === '::' && IDENT.test(toks[j + 2]?.t ?? '')) { j += 2; segs.push(toks[j]); }
    k = j;
    const prev = toks[first - 1];
    const next = toks[j + 1];
    if (segs.length === 1 && !absolute && (KEYWORDS.has(segs[0].t) || declNames.has(segs[0].s))) continue;
    if (next && DECLARATOR_END.has(next.t) && prev && (prev.t === '>' || (IDENT.test(prev.t) && prev.t !== 'case'))) continue;
    refs.push({
      absolute,
      offset: segs[0].s,
      segments: segs.map((s) => ({ name: s.t, start: pos(s.s), end: pos(s.e) })),
    });
  }
  return refs;
}

// Index of the '}' matching the '{' at j (enum bodies hold no nested braces).
function matchingBrace(toks: Tok[], j: number, skipGroup: (k: number) => number): number {
  for (let m = j + 1; m < toks.length; m++) {
    if (toks[m].t === '(') { m = skipGroup(m) - 1; continue; }
    if (toks[m].t === '}') return m;
  }
  return toks.length - 1;
}

// Innermost scope whose body contains `offset` ('' at file level).
export function scopeAt(file: ParsedFile, offset: number): string {
  let best: ScopeRange | undefined;
  for (const s of file.scopes) {
    if (s.start <= offset && offset <= s.end && (!best || s.start >= best.start)) best = s;
  }
  return best?.fqn ?? '';
}

function unquote(s: string): string {
  return s.slice(1, -1).replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
}

function tokenize(text: string, pos: (o: number) => Pos, includes: Include[]): Tok[] {
  const toks: Tok[] = [];
  let comments: string[] = [];
  let lastTokLine = -1;
  let i = 0;
  const n = text.length;
  const push = (t: string, s: number, e: number) => {
    const tok: Tok = { t, s, e };
    if (comments.length) { tok.doc = comments.join('\n').trim() || undefined; comments = []; }
    toks.push(tok);
    lastTokLine = pos(e).line;
  };

  while (i < n) {
    const c = text[i];
    if (c === '\n') {
      // A blank line detaches a comment from the declaration below it.
      if (comments.length && /^\n[ \t\r]*\n/.test(text.slice(i, i + 64))) comments = [];
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { i++; continue; }

    if (c === '/' && text[i + 1] === '/') {
      let j = text.indexOf('\n', i);
      if (j < 0) j = n;
      // A comment on the same line as code is a trailing comment, not a doc comment.
      if (pos(i).line !== lastTokLine) comments.push(text.slice(i + 2, j).replace(/^\/?\s?/, ''));
      i = j;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      let j = text.indexOf('*/', i + 2);
      j = j < 0 ? n : j + 2;
      if (pos(i).line !== lastTokLine) {
        const body = text.slice(i + 2, j - 2).replace(/^\*/, '');
        comments.push(body.split('\n').map((l) => l.replace(/^\s*\*?\s?/, '')).join('\n'));
      }
      i = j;
      continue;
    }

    if (c === '#' && /^[ \t]*$/.test(text.slice(text.lastIndexOf('\n', i - 1) + 1, i))) {
      // Preprocessor line (with '\' continuations).
      let j = i;
      while (j < n && text[j] !== '\n') j += text[j] === '\\' && text[j + 1] === '\n' ? 2 : 1;
      const m = /^#\s*include\s*([<"])([^>"]+)[>"]/.exec(text.slice(i, j));
      if (m) {
        const ps = i + m[0].length - 1 - m[2].length;
        includes.push({ path: m[2], start: pos(ps), end: pos(ps + m[2].length) });
      }
      comments = [];
      i = j;
      continue;
    }

    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      push(text.slice(i, j + 1), i, Math.min(j + 1, n));
      i = j + 1;
      continue;
    }

    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /\w/.test(text[j])) j++;
      push(text.slice(i, j), i, j);
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w.]/.test(text[j])) j++;
      push(text.slice(i, j), i, j);
      i = j;
      continue;
    }
    if (c === ':' && text[i + 1] === ':') { push('::', i, i + 2); i += 2; continue; }
    push(c, i, i + 1);
    i++;
  }
  return toks;
}
