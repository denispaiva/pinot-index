// POST /v2/simulations por HTTP real, contra un servidor en un puerto efímero.
// Requiere `npm run build`: la API usa el paquete compilado (lib/main.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

import { createServer } from '../api/server.mjs';
import { LIMITS } from '../api/simulation.mjs';
import { compareToExpected } from './support/reference-compare.mjs';

const engine = createRequire(import.meta.url)('../lib/main.js');
const readJson = (relative) => JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));
const example = readJson('../examples/simulation-request.json');
const refDir = new URL('../examples/reference-cases/', import.meta.url);
const cases = readdirSync(refDir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(new URL(f, refDir), 'utf8')));

let server;
let base;
const logged = [];
before(async () => {
  server = createServer({ engine, log: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

async function post(body, { path = '/v2/simulations', type = 'application/json', method = 'POST' } = {}) {
  const originalLog = console.log;
  console.log = (...args) => logged.push(args.join(' '));
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': type },
      body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  } finally {
    // La línea de registro se escribe al terminar la respuesta.
    await new Promise((resolve) => setImmediate(resolve));
    console.log = originalLog;
  }
}

const clone = (value) => structuredClone(value);

for (const c of cases) {
  test(`${c.id}: por HTTP reproduce lo esperado y coincide con el paquete directo`, async () => {
    const { status, json } = await post(c.request);
    assert.equal(status, 200);
    assert.deepStrictEqual(json.engine, { name: 'pinot-index', version: engine.ENGINE_VERSION });
    // El adaptador arma la misma entrada que el camino golden.
    assert.deepStrictEqual(json.engineInput, c.engineInput);
    assert.deepStrictEqual(compareToExpected(json.result, c.expected), []);
    assert.deepStrictEqual(json.result, engine.computeJourneyScores(clone(c.engineInput)));
  });
}

test('jornada de ejemplo: puntajes calculados a mano', async () => {
  const { status, json } = await post(example);
  assert.equal(status, 200);
  assert.equal(json.contractVersion, '2.0.0');
  assert.equal(json.engine.version, '2.0.0');

  const play = (p, r) => json.result.roundScores.find((s) => s.participantId === p && s.roundId === r);
  // Empate: el mismo instante escrito en dos zonas horarias comparte mérito 1.
  assert.deepStrictEqual([play('ana', 'r-1').meritPosition, play('beto', 'r-1').meritPosition], [1, 1]);
  assert.deepStrictEqual([play('ana', 'r-1').speedBonus, play('beto', 'r-1').speedBonus], [6.67, 6.67]);
  // Rectificación: acierta con mérito 3 (después del empate) y pierde el bonus.
  assert.deepStrictEqual(
    { merit: play('caro', 'r-1').meritPosition, base: play('caro', 'r-1').hitPoints, bonus: play('caro', 'r-1').speedBonus },
    { merit: 3, base: 100, bonus: 0 },
  );
  // Vino repetido entre rondas: las dos jugadas de dani quedan invalidadas.
  for (const r of ['r-1', 'r-2']) {
    assert.equal(play('dani', r).invalidated, true);
    assert.equal(play('dani', r).invalidatedReason, 'duplicate_wine_selection');
  }
  // Dificultad con historial: la base sigue en 100 y el plus queda separado.
  assert.equal(play('ana', 'r-2').hitPoints, 100);
  assert.equal(play('ana', 'r-2').difficultyBonus, 0.84);
  assert.equal(play('beto', 'r-2').speedBonus, 3.34);

  assert.deepStrictEqual(
    json.classification.map((c) => [c.position, c.participantId, c.finalScore, c.correctCount]),
    [
      [1, 'beto', 314.18, 3],
      [2, 'ana', 214.18, 2],
      [3, 'caro', 206.66, 2],
      [4, 'dani', 0, 0],
    ],
  );
  const outcome = Object.fromEntries(json.result.roundOutcomes.map((r) => [r.roundId, [r.attemptCount, r.hitCount, r.difficultyMultiplier]]));
  assert.deepStrictEqual(outcome, { 'r-1': [3, 3, 1], 'r-2': [3, 2, 1.5], 'r-3': [3, 2, 1] });
  // R8: (30 × prior + aciertos) / (30 + intentos), prior por defecto 1/4.
  const update = Object.fromEntries(json.result.multiplierDeltas.map((d) => [d.wineId, [d.attempts, d.hits, d.bayesianHitRate, d.difficultyMultiplier]]));
  assert.deepStrictEqual(update, {
    'wine-norte': [3, 3, 0.3182, 1.05],
    'wine-sur': [23, 6, 0.2547, 1.55],
    'wine-este': [3, 2, 0.2879, 1.05],
  });
  assert.deepStrictEqual(json.warnings, []);
});

test('2.0: la API expone por separado base, velocidad y dificultad', async () => {
  const { status, json } = await post(example);
  assert.equal(status, 200);
  const ana = json.result.playerScores.find((score) => score.participantId === 'ana');
  assert.equal(typeof ana.totalDifficultyBonus, 'number');
  assert.equal(
    ana.finalScore,
    ana.totalBase + ana.totalBonus + ana.totalDifficultyBonus,
  );
  assert.ok(ana.rounds.every((round) => typeof round.difficultyBonus === 'number'));
});

test('la respuesta de ejemplo documentada es la que devuelve la API', async () => {
  const { json } = await post(example);
  assert.deepStrictEqual(json, readJson('../examples/simulation-response.json'));
});

test('clasificación: los empates comparten posición y la siguiente salta', async () => {
  const single = (participantId, roundId, labelId, submittedAt) => ({
    participantId,
    roundId,
    finalLabelId: labelId,
    rectified: false,
    versions: [{ id: `${participantId}-${roundId}`, number: 1, phase: 'matching', labelId, submittedAt }],
  });
  // ana y beto aciertan cada uno una ronda con mérito 1: 100 + 10 cada uno.
  const { status, json } = await post({
    scenario: {
      labels: [{ id: 'l-1', wineId: 'wine-norte' }, { id: 'l-2', wineId: 'wine-sur' }],
      rounds: [{ id: 'r-1', correctLabelId: 'l-1' }, { id: 'r-2', correctLabelId: 'l-2' }],
      votes: [
        single('beto', 'r-2', 'l-2', '2026-03-14T20:10:00Z'),
        single('ana', 'r-1', 'l-1', '2026-03-14T20:00:00Z'),
        single('caro', 'r-1', 'l-2', '2026-03-14T20:00:01Z'),
      ],
    },
  });
  assert.equal(status, 200);
  assert.equal(json.scenarioId, 'scenario');
  assert.deepStrictEqual(
    json.classification.map((c) => [c.position, c.participantId, c.finalScore]),
    [
      [1, 'ana', 110],
      [1, 'beto', 110],
      [3, 'caro', 0],
    ],
  );
});

test('advertencias que no cambian el cálculo', async () => {
  const body = clone(example);
  const vote = body.scenario.votes.find((v) => v.participantId === 'caro' && v.roundId === 'r-1');
  vote.rectified = false;
  const { status, json } = await post(body);
  assert.equal(status, 200);
  assert.deepStrictEqual(json.warnings.map((w) => w.code), ['rectified_differs_from_versions']);
  // El motor usa el valor recibido: sin rectificación, caro conserva la velocidad de mérito 3.
  assert.equal(json.result.roundScores.find((s) => s.participantId === 'caro' && s.roundId === 'r-1').speedBonus, 2.22);
});

test('referencias inválidas: 422 con la ruta de cada problema', async () => {
  const body = clone(example);
  body.scenario.votes[0].roundId = 'r-9';
  body.scenario.votes[1].versions[0].labelId = 'l-9';
  body.scenario.rounds[2].correctLabelId = 'l-9';
  body.scenario.difficultyIndex[0].wineId = 'wine-ninguno';
  body.scenario.votes.push(clone(body.scenario.votes[4]));
  const { status, json } = await post(body);
  assert.equal(status, 422);
  assert.equal(json.error.code, 'validation_failed');
  assert.deepStrictEqual(json.error.details.map((d) => d.path).sort(), [
    '/scenario/difficultyIndex/0/wineId',
    '/scenario/rounds/2/correctLabelId',
    '/scenario/votes/0/roundId',
    '/scenario/votes/1/versions/0/labelId',
    '/scenario/votes/11',
  ]);
});

test('tipos y valores inválidos', async () => {
  const body = clone(example);
  body.scenario.votes[0].rectified = 'no';
  body.scenario.votes[1].versions[0].submittedAt = '2026-03-14 20:00:10';
  body.scenario.votes[2].versions[1].number = 1;
  body.scenario.votes[3].versions[0].phase = 'review';
  body.scenario.difficultyIndex[0].hits = 30;
  body.scenario.difficultyIndex[0].difficultyMultiplier = 3;
  body.scenario.extra = true;
  const { status, json } = await post(body);
  assert.equal(status, 422);
  assert.deepStrictEqual(json.error.details.map((d) => d.path).sort(), [
    '/scenario/difficultyIndex/0/difficultyMultiplier',
    '/scenario/difficultyIndex/0/hits',
    '/scenario/extra',
    '/scenario/votes/0/rectified',
    '/scenario/votes/1/versions/0/submittedAt',
    '/scenario/votes/2/versions/1/number',
    '/scenario/votes/3/versions/0/phase',
  ]);
});

test('versión de motor no soportada: 422 explícito', async () => {
  const { status, json } = await post({ ...clone(example), engineVersion: '0.2.0' });
  assert.equal(status, 422);
  assert.equal(json.error.code, 'unsupported_engine_version');
  assert.match(json.error.message, /2\.0\.0/);
});

test('sin engineVersion usa la única versión disponible y la informa', async () => {
  const body = clone(example);
  delete body.engineVersion;
  const { status, json } = await post(body);
  assert.equal(status, 200);
  assert.equal(json.engine.version, engine.ENGINE_VERSION);
});

test('límites: cuerpo demasiado grande y escenario demasiado grande', async () => {
  const big = await post(JSON.stringify({ scenario: { id: 'x', pad: 'a'.repeat(LIMITS.bodyBytes) } }));
  assert.equal(big.status, 413);
  assert.equal(big.json.error.code, 'payload_too_large');

  const body = clone(example);
  body.scenario.labels = Array.from({ length: LIMITS.labels + 1 }, (_, i) => ({ id: `l-${i + 1}`, wineId: `wine-${i + 1}` }));
  const many = await post(body);
  assert.equal(many.status, 422);
  assert.equal(many.json.error.code, 'scenario_too_large');
  assert.deepStrictEqual(many.json.error.details.map((d) => d.path), ['/scenario/labels']);

  const versions = clone(example);
  versions.scenario.votes[0].versions = Array.from({ length: LIMITS.versionsPerVote + 1 }, (_, i) => ({
    id: `v${i + 1}`, number: i + 1, phase: 'matching', labelId: 'l-1', submittedAt: null,
  }));
  const deep = await post(versions);
  assert.equal(deep.json.error.code, 'scenario_too_large');
  assert.deepStrictEqual(deep.json.error.details.map((d) => d.path), ['/scenario/votes/0/versions']);
});

test('errores de protocolo: JSON inválido, tipo de contenido, método y ruta', async () => {
  assert.equal((await post('{"scenario":')).json.error.code, 'invalid_json');
  assert.equal((await post(example, { type: 'text/plain' })).status, 415);
  assert.equal((await post(null, { method: 'GET' })).status, 405);
  assert.equal((await post(example, { path: '/v2/otra' })).status, 404);
});

test('el registro no contiene el cuerpo de la solicitud', async () => {
  const body = clone(example);
  body.scenario.id = 'marca-unica-del-registro';
  logged.length = 0;
  await post(body);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /^POST \/v2\/simulations 200 /);
  assert.ok(!logged.some((line) => line.includes('marca-unica-del-registro') || line.includes('wine-norte')));
});
