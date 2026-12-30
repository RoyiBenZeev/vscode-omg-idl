// Workspace-wide symbol index and IDL name resolution. No vscode import.
import * as path from 'path';
import { Decl, Include, ParsedFile, Pos, parse, scopeAt } from './parser';

export interface Hit { file: string; decl: Decl }
export interface RefHit { file: string; start: Pos; end: Pos }

export class IdlIndex {
  readonly files = new Map<string, ParsedFile>();
  private byName?: Map<string, Hit[]>;

  set(file: string, text: string): ParsedFile {
    const parsed = parse(text);
    this.files.set(file, parsed);
    this.byName = undefined;
    return parsed;
  }

  delete(file: string): void {
    if (this.files.delete(file)) this.byName = undefined;
  }

  private names(): Map<string, Hit[]> {
    if (!this.byName) {
      this.byName = new Map();
      const put = (key: string, hit: Hit) => {
        const list = this.byName!.get(key);
        if (list) list.push(hit); else this.byName!.set(key, [hit]);
      };
      for (const [file, parsed] of this.files) {
        for (const decl of parsed.decls) {
          put(decl.fqn, { file, decl });
          // IDL puts enumerators in the enum's enclosing scope; keep Enum::Value working too.
          if (decl.kind === 'enumerator') {
            const outer = decl.scope.includes('::') ? decl.scope.slice(0, decl.scope.lastIndexOf('::')) : '';
            put(outer ? `${outer}::${decl.name}` : decl.name, { file, decl });
          }
        }
      }
    }
    return this.byName;
  }

  // IDL scoped-name lookup: '::A::B' is absolute; otherwise search from `scope` outwards.
  lookup(name: string, scope: string): Hit[] {
    const map = this.names();
    if (name.startsWith('::')) return map.get(name.slice(2)) ?? [];
    for (let s = scope; ; s = s.includes('::') ? s.slice(0, s.lastIndexOf('::')) : '') {
      const hits = map.get(s ? `${s}::${name}` : name);
      if (hits) return hits;
      if (!s) return [];
    }
  }

  // Real definitions beat forward declarations; then same file, files it includes, the rest.
  // Only the best tier is kept, so vendored copies of a file don't show up as duplicate targets.
  rank(hits: Hit[], fromFile: string): Hit[] {
    if (hits.length < 2) return hits;
    const closure = this.includeClosure(fromFile);
    const tier = (h: Hit) => (h.decl.forward ? 3 : 0) + (h.file === fromFile ? 0 : closure.has(h.file) ? 1 : 2);
    const best = Math.min(...hits.map(tier));
    return hits.filter((h) => tier(h) === best);
  }

  // Resolve an #include against indexed files: next to the including file first, then any
  // indexed file whose path ends with the include path, preferring the closest one on disk.
  resolveInclude(fromFile: string, inc: Include): string | undefined {
    const rel = path.normalize(inc.path);
    const sibling = path.join(path.dirname(fromFile), rel);
    if (this.files.has(sibling)) return sibling;
    const suffix = path.sep + rel;
    let best: string | undefined;
    let bestScore = -1;
    for (const file of this.files.keys()) {
      if (!file.endsWith(suffix)) continue;
      const score = commonPrefix(file, fromFile);
      if (score > bestScore) { best = file; bestScore = score; }
    }
    return best;
  }

  includeClosure(file: string): Set<string> {
    const seen = new Set<string>();
    const todo = [file];
    while (todo.length) {
      const f = todo.pop()!;
      for (const inc of this.files.get(f)?.includes ?? []) {
        const target = this.resolveInclude(f, inc);
        if (target && !seen.has(target)) { seen.add(target); todo.push(target); }
      }
    }
    return seen;
  }

  // Every use, in any file, of a name that resolves to `fqn`. Each segment of a scoped
  // name counts on its own: `geo::Point` is a use of `geo` and of `geo::Point`.
  references(fqn: string): RefHit[] {
    const last = fqn.slice(fqn.lastIndexOf(':') + 1);
    const out: RefHit[] = [];
    for (const [file, parsed] of this.files) {
      for (const ref of parsed.refs) {
        ref.segments.forEach((seg, i) => {
          if (seg.name !== last) return;   // cheap filter before the scoped lookup
          const name = (ref.absolute ? '::' : '') + ref.segments.slice(0, i + 1).map((s) => s.name).join('::');
          if (this.lookup(name, scopeAt(parsed, ref.offset)).some((h) => h.decl.fqn === fqn)) {
            out.push({ file, start: seg.start, end: seg.end });
          }
        });
      }
    }
    return out;
  }

  search(query: string, limit = 500): Hit[] {
    const q = query.toLowerCase();
    const out: Hit[] = [];
    for (const [file, parsed] of this.files) {
      for (const decl of parsed.decls) {
        if (decl.kind === 'module' || decl.forward) continue;
        if (decl.fqn.toLowerCase().includes(q)) { out.push({ file, decl }); if (out.length >= limit) return out; }
      }
    }
    return out;
  }
}

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}
