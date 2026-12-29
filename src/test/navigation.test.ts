import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as path from 'path';
import { parse, scopeAt } from '../parser';
import { IdlIndex } from '../index';

const SHAPES = `
#ifndef SHAPES_IDL
#define SHAPES_IDL
#include "units/Length.idl"

// Geometry types.
module shapes {
  // Colors a shape can have.
  enum Color {
    @value(1) RED,
    GREEN, // trailing, not a doc
    BLUE
  };

  struct Circle;   // forward declaration

  @mutable
  @doc("A point on a plane.")
  struct Point {
    @key @id(1) units::Meters x;
    @id(2) units::Meters y;
  };

  typedef sequence<Point, 16> PointSeq, Polygon[4];
  const long MAX_POINTS = 16;

  module detail {
    struct Circle {
      Point center;
      Color fill;
    };
  };

  union Value switch (long) {
    case 1: Point p;
    default: long v;
  };
};
#endif
`;

const LENGTH = `
module units {
  typedef double Meters;
};
`;

test('parses declarations with scopes and kinds', () => {
  const f = parse(SHAPES);
  const byFqn = new Map(f.decls.map((d) => [d.fqn + (d.forward ? '#fwd' : ''), d]));
  for (const fqn of ['shapes', 'shapes::Color', 'shapes::Color::RED', 'shapes::Color::GREEN', 'shapes::Color::BLUE',
    'shapes::Circle#fwd', 'shapes::Point', 'shapes::PointSeq', 'shapes::Polygon', 'shapes::MAX_POINTS',
    'shapes::detail', 'shapes::detail::Circle', 'shapes::Value']) {
    assert.ok(byFqn.has(fqn), `missing ${fqn}; got ${[...byFqn.keys()].join(', ')}`);
  }
  assert.equal(f.decls.filter((d) => d.kind === 'enumerator').length, 3);
  // Struct members are not declarations.
  assert.ok(!f.decls.some((d) => d.name === 'x' || d.name === 'center'));
  assert.equal(byFqn.get('shapes::Value')!.kind, 'union');
});

test('positions, ranges and docs', () => {
  const f = parse(SHAPES);
  const point = f.decls.find((d) => d.fqn === 'shapes::Point')!;
  const lines = SHAPES.split('\n');
  assert.equal(lines[point.nameStart.line].slice(point.nameStart.character, point.nameEnd.character), 'Point');
  assert.match(lines[point.start.line], /@mutable/);
  assert.match(lines[point.end.line], /^\s*};/);
  assert.equal(point.doc, 'A point on a plane.');
  assert.equal(f.decls.find((d) => d.fqn === 'shapes::Color')!.doc, 'Colors a shape can have.');
  assert.equal(f.decls.find((d) => d.fqn === 'shapes')!.doc, 'Geometry types.');
  // A trailing comment must not become the next declaration's doc.
  assert.equal(f.decls.find((d) => d.name === 'BLUE')!.doc, undefined);
  assert.equal(f.decls.find((d) => d.fqn === 'shapes::Circle' && d.forward)!.doc, undefined);
});

test('includes and scopeAt', () => {
  const f = parse(SHAPES);
  assert.deepEqual(f.includes.map((i) => i.path), ['units/Length.idl']);
  const inc = f.includes[0];
  assert.equal(SHAPES.split('\n')[inc.start.line].slice(inc.start.character, inc.end.character), 'units/Length.idl');
  assert.equal(scopeAt(f, SHAPES.indexOf('Point center')), 'shapes::detail::Circle');
  assert.equal(scopeAt(f, SHAPES.indexOf('const long')), 'shapes');
  assert.equal(scopeAt(f, 0), '');
});

test('lookup follows IDL scoping rules', () => {
  const idx = new IdlIndex();
  const root = path.join(path.sep, 'ws', 'idl');
  idx.set(path.join(root, 'shapes.idl'), SHAPES);
  idx.set(path.join(root, 'units', 'Length.idl'), LENGTH);
  const fqns = (name: string, scope: string) => idx.lookup(name, scope).map((h) => h.decl.fqn + (h.decl.forward ? '#fwd' : ''));

  // Relative name from an inner scope walks outward.
  assert.deepEqual(fqns('Point', 'shapes::detail::Circle'), ['shapes::Point']);
  assert.deepEqual(fqns('Meters', 'shapes::Point'), []);
  assert.deepEqual(fqns('units::Meters', 'shapes::Point'), ['units::Meters']);
  assert.deepEqual(fqns('::units::Meters', 'shapes::Point'), ['units::Meters']);
  // The inner Circle shadows the outer forward declaration.
  assert.deepEqual(fqns('Circle', 'shapes::detail'), ['shapes::detail::Circle']);
  // Enumerators resolve in the enclosing scope and as Enum::Value.
  assert.deepEqual(fqns('RED', 'shapes'), ['shapes::Color::RED']);
  assert.deepEqual(fqns('Color::RED', 'shapes'), ['shapes::Color::RED']);
  assert.deepEqual(fqns('shapes::GREEN', ''), ['shapes::Color::GREEN']);
});

test('include resolution and ranking prefer the included copy', () => {
  const idx = new IdlIndex();
  const app = path.join(path.sep, 'ws', 'app', 'src');
  const vendor = path.join(path.sep, 'ws', 'vendor', 'copy', 'src');
  const mine = path.join(app, 'shapes.idl');
  idx.set(mine, SHAPES);
  idx.set(path.join(app, 'units', 'Length.idl'), LENGTH);
  idx.set(path.join(vendor, 'units', 'Length.idl'), LENGTH);   // vendored duplicate

  assert.equal(idx.resolveInclude(mine, parse(SHAPES).includes[0]), path.join(app, 'units', 'Length.idl'));

  // A file in another folder still resolves 'units/Length.idl' by path suffix.
  const other = path.join(path.sep, 'ws', 'app', 'gen', 'x.idl');
  idx.set(other, '#include "units/Length.idl"\nmodule m { units::Meters d; };');
  assert.equal(idx.resolveInclude(other, idx.files.get(other)!.includes[0]), path.join(app, 'units', 'Length.idl'));

  const hits = idx.lookup('units::Meters', 'shapes');
  assert.equal(hits.length, 2);
  assert.deepEqual(idx.rank(hits, mine).map((h) => h.file), [path.join(app, 'units', 'Length.idl')]);

  // A definition in another file beats a forward declaration in this one.
  const fwd = path.join(app, 'fwd.idl');
  idx.set(fwd, 'module shapes { struct Point; };');
  assert.deepEqual(idx.rank(idx.lookup('shapes::Point', ''), fwd).map((h) => [h.file, h.decl.forward]), [[mine, false]]);
});

test('search skips modules and forward declarations', () => {
  const idx = new IdlIndex();
  idx.set('/a.idl', SHAPES);
  const names = idx.search('circle').map((h) => h.decl.fqn);
  assert.deepEqual(names, ['shapes::detail::Circle']);
});
