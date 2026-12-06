// Casos de referencia (examples/reference-cases) contra el paquete compilado.
//
// Lo esperado de cada caso salió de capturas del motor anterior a la
// extracción, no de este paquete: si el paquete cambia un puntaje, estas
// pruebas fallan. Requiere `npm run build`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

import { compareToExpected } from './support/reference-compare.mjs';

const engine = createRequire(import.meta.url)('../lib/main.js');
const dir = new URL('../examples/reference-cases/', import.meta.url);
const cases = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));

test('hay 13 casos de referencia y cubren R1 a R11 y FR-002', () => {
  assert.equal(cases.length, 13);
  const rules = new Set(cases.flatMap((c) => c.rules));
  for (const rule of ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'FR-002']) {
    assert.ok(rules.has(rule), `ningún caso cubre ${rule}`);
  }
});

for (const c of cases) {
  test(`${c.id}: el paquete reproduce lo esperado`, () => {
    const result = engine.computeJourneyScores(structuredClone(c.engineInput));
    assert.deepStrictEqual(compareToExpected(result, c.expected), []);
  });
}

test('control negativo: la comparación detecta un punto de diferencia', () => {
  const c = cases.find((x) => x.id === 'ref-07-difficulty-history');
  const result = engine.computeJourneyScores(structuredClone(c.engineInput));
  result.roundScores[0].hitPoints += 1;
  result.playerScores[0].finalScore += 1;
  const differences = compareToExpected(result, c.expected);
  assert.deepStrictEqual(
    differences.map((d) => `${d.section}:${d.key}`),
    ['plays:p-ana/round-1', 'players:p-ana'],
  );
});

test('control negativo: la comparación detecta un participante de más', () => {
  const c = cases.find((x) => x.id === 'ref-01-happy-path');
  const result = engine.computeJourneyScores(structuredClone(c.engineInput));
  result.accumulatorDeltas.push({ ...result.accumulatorDeltas[0], participantId: 'p-extra' });
  assert.ok(compareToExpected(result, c.expected).some((d) => d.section === 'accumulatorDeltas'));
});
