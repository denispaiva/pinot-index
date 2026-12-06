import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { findImpurities } from './io-guard.mts';

const SOURCES = ['../src/index.ts', '../src/types.ts'];

for (const relative of SOURCES) {
  test(`${relative} no tiene I/O ni dependencias ambientales`, () => {
    const path = fileURLToPath(new URL(relative, import.meta.url));
    const findings = findImpurities(readFileSync(path, 'utf8'));
    assert.deepStrictEqual(
      findings,
      [],
      `${relative}: ${findings.map((f) => `${f.kind} → ${f.match}`).join('; ')}`,
    );
  });
}

test('el detector no está roto: reconoce una impureza inyectada', () => {
  const findings = findImpurities(
    'const t = Date.now();\nfetch("http://x");\n',
  );
  assert.ok(
    findings.length > 0,
    'el detector no reportó una impureza evidente',
  );
});
