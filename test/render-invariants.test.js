import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

async function parse(file) {
  const src = await readFile(join(root, file), 'utf8');
  return acorn.parse(src, { ecmaVersion: 2023, sourceType: 'module' });
}

/** Every function declaration in a module, by name. */
function functionsByName(ast) {
  const out = new Map();
  for (const node of ast.body) {
    const fn =
      node.type === 'FunctionDeclaration' ? node
      : node.type === 'ExportNamedDeclaration' && node.declaration?.type === 'FunctionDeclaration' ? node.declaration
      : null;
    if (fn?.id) out.set(fn.id.name, fn);
  }
  return out;
}

/** Count calls to a named function anywhere inside a node. */
function countCalls(node, name) {
  let n = 0;
  (function walk(x) {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(walk);
    if (x.type === 'CallExpression' && x.callee?.type === 'Identifier' && x.callee.name === name) n++;
    for (const k of Object.keys(x)) {
      if (k !== 'type' && k !== 'start' && k !== 'end') walk(x[k]);
    }
  })(node);
  return n;
}

/* The selection ring has to be drawn ABOVE the Brigadier branch, because that
   branch returns early for any Brigadier with a portrait — which is all six of
   them. When the call was moved up there, the original below it was not
   deleted, so every selected non-Brigadier drew its ring twice.

   It was invisible: the ring is opaque and strokes the same path, so the
   result is pixel-identical and no screenshot or colour eval could catch it.
   Only counting the calls finds it. Hence a static assertion — the failure
   mode is "someone re-adds a call after the branch", and that is exactly what
   this reads. */
test('drawUnit draws the selection ring exactly once', async () => {
  const ast = await parse('js/render-units.js');
  const drawUnit = functionsByName(ast).get('drawUnit');
  assert.ok(drawUnit, 'drawUnit not found — was it renamed?');
  assert.equal(
    countCalls(drawUnit, 'drawSelectionRing'),
    1,
    'drawUnit must call drawSelectionRing once. Two calls means the pre-Brigadier ' +
      'call and the original below the early-return both survive; zero means ' +
      'Brigadiers have lost their selection ring again.'
  );
});

test('drawColumnUnitPair draws the selection ring exactly once', async () => {
  const ast = await parse('js/render-units.js');
  const fn = functionsByName(ast).get('drawColumnUnitPair');
  assert.ok(fn, 'drawColumnUnitPair not found — was it renamed?');
  assert.equal(countCalls(fn, 'drawSelectionRing'), 1);
});

/* The Brigadier branch returns early, so anything that must apply to EVERY
   marker has to be reachable from that path too. Decorations were extracted
   into drawMarkerDecorations precisely so the early return could not skip the
   concealment veil, the turn-only pip and the asterisk again. */
test('drawUnit routes marker decorations through the shared helper', async () => {
  const ast = await parse('js/render-units.js');
  const drawUnit = functionsByName(ast).get('drawUnit');
  assert.ok(
    countCalls(drawUnit, 'drawMarkerDecorations') >= 1,
    'drawUnit no longer calls drawMarkerDecorations — the Brigadier early return ' +
      'will silently skip the concealment veil and status pips.'
  );
});
