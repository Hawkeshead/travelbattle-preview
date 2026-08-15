#!/usr/bin/env node
// Verifies that every reference in TRIAGE.md still resolves.
//
// TRIAGE.md used to cite bugs by line number. Those drifted twice — once when
// the codebase moved to ES modules, and again during the visual overhaul — and
// both times the document silently sent readers to unrelated code. A line
// number encodes a fact nobody is maintaining.
//
// References are now `file` → `symbol`. A symbol survives everything except
// being renamed or deleted, and both of those SHOULD invalidate a finding — so
// this check fails the build rather than letting the document rot.
//
// Run:  node tools/check-doc-anchors.mjs

import { readFile, access, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Every top-level document, not just TRIAGE.md — ASSETS.md and README.md cite
// code too, and an anchor nobody checks rots exactly like a line number does.
const docs = (await readdir(root)).filter((f) => f.endsWith('.md')).sort();

// `js/foo.js` → `barBaz`, `qux`     (one or more backticked symbols)
// `js/foo.js` → `barBaz`, `qux`     (one or more backticked anchors)
//
// index.html is included deliberately. Findings about layout and tap targets
// anchor to CSS selectors, and leaving those out meant the document's promise
// that references are checked was true of the JS and quietly false of the
// markup — the half most likely to be restyled.
const REF = /`((?:(?:js|data|tools|test|tests)\/[\w.-]+|index\.html))`\s*(?:→|->)\s*((?:`[^`\n]+`(?:\s*,\s*)?)+)/g;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* An anchor is either a JS identifier or a CSS selector / attribute snippet.
   Identifiers must match on WORD BOUNDARIES: a plain substring test reports
   success for a symbol renamed to something longer — `foo` is "found" inside
   `fooRenamed` — which is precisely the case this check exists to catch, and
   it passed that case until it was fixed.

   Selectors like `#hudIcons button` or `env(safe-area-inset-*)` contain
   spaces, parens and stars, so a word-boundary test is meaningless for them;
   they are matched literally. Whitespace is allowed to vary, because CSS gets
   reformatted and a reformat is not a rename. */
function resolves(src, anchor) {
  if (/^[\w$.]+$/.test(anchor)) {
    return new RegExp(`(?<![\\w$])${escapeRe(anchor)}(?![\\w$])`).test(src);
  }
  // Selectors need a boundary too, for the same reason identifiers do:
  // without it, renaming `.log-tab` to `.log-tabX` still "resolves". The
  // boundary class includes `-` here (a hyphen continues a CSS identifier)
  // but must NOT for JS above, where `foo-bar` is two identifiers subtracted
  // and `foo` really does occur.
  const body = escapeRe(anchor).replace(/\s+/g, '\\s+');
  return new RegExp(`(?<![\\w-])${body}(?![\\w-])`).test(src);
}

const broken = [];
let refs = 0;

for (const docName of docs) {
 const doc = await readFile(join(root, docName), 'utf8');
 for (const [, file, symbolBlob] of doc.matchAll(REF)) {
  let src;
  try {
    await access(join(root, file));
    src = await readFile(join(root, file), 'utf8');
  } catch {
    broken.push(`${docName} cites ${file} — file does not exist`);
    continue;
  }
  for (const [, symbol] of symbolBlob.matchAll(/`([^`\n]+)`/g)) {
    refs++;
    if (!resolves(src, symbol)) {
      broken.push(`${docName} cites ${file} — no anchor "${symbol}"`);
    }
  }
 }
}

if (broken.length) {
  console.error('\nDocumentation references that no longer resolve:\n');
  for (const b of broken) console.error(`  ${b}`);
  console.error(
    `\n${broken.length} stale reference(s). Either the finding was fixed and should move to\n` +
      `the "Fixed" section, or something was renamed and the reference needs updating.\n`
  );
  process.exit(1);
}

console.log(`Doc anchors OK — ${refs} symbol reference(s) across ${docs.length} file(s), all resolve.`);
