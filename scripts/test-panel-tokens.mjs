// Every pv-* color utility used on a screen must be declared in @theme.
//
// Tailwind emits nothing for an unknown color and says nothing about it: the
// phone bar shipped once with `bg-pv-glass` undeclared, so it had no background
// and the page showed through it.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = 'web/src';
const css = await readFile(path.join(ROOT, 'index.css'), 'utf8');
const declared = new Set([...css.matchAll(/--color-(pv-[a-z0-9]+)\s*:/g)].map((match) => match[1]));
assert.ok(declared.size > 5, 'index.css declares the pv-* colors in @theme');

const UTILITY =
  /(?<![\w-])(?:bg|text|border|ring|outline|fill|stroke|divide|accent|caret|decoration|from|via|to)-(pv-[a-z0-9]+)/g;

const missing = [];
for (const entry of await readdir(ROOT, { recursive: true })) {
  if (!/\.(tsx?|css)$/.test(entry)) continue;
  const source = await readFile(path.join(ROOT, entry), 'utf8');
  for (const [utility, color] of source.matchAll(UTILITY)) {
    if (!declared.has(color)) missing.push(`${entry}: ${utility}`);
  }
}
assert.deepEqual(missing, [], 'add --color-<name>: var(--<name>) to @theme in web/src/index.css');

console.log('✓ every pv-* color used on a screen is declared in @theme');
