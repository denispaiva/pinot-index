import { test } from 'node:test';
import assert from 'node:assert/strict';

import { computeJourneyScores } from '../src/index.ts';

const matchingVersion = (versionId, eventLabelId, submittedAtMillis = 1000) => ({
  versionId,
  versionNumber: 1,
  sourcePhase: 'matching',
  eventLabelId,
  submittedAtMillis,
});

const vote = (participantId, roundId, eventLabelId, versions) => ({
  participantId,
  roundId,
  finalEventLabelId: eventLabelId,
  rectified: false,
  versions,
});

const emptyPlatformState = { labelWeightIndex: [] };
const leagueContext = { leagueId: 'league-1' };

test('R1/R4: la versión oficial sin fecha conserva su identidad y queda detrás del acierto fechado', () => {
  const result = computeJourneyScores({
    eventId: 'event-1',
    labels: [{ id: 'a', wineId: 'wine-a' }],
    rounds: [{ id: 'round-1', correctEventLabelId: 'a' }],
    players: [
      vote('undated', 'round-1', 'a', [{
        ...matchingVersion('version-undated', 'a', null),
      }]),
      vote('dated', 'round-1', 'a', [
        matchingVersion('version-dated', 'a', 1000),
      ]),
    ],
    leagueContext,
    platformState: emptyPlatformState,
  });

  assert.equal(result.roundScores.length, 2);
  const undated = result.roundScores.find((score) => score.participantId === 'undated');
  const dated = result.roundScores.find((score) => score.participantId === 'dated');
  assert.deepStrictEqual(
    {
      officialVersionId: undated.officialVersionId,
      officialSourcePhase: undated.officialSourcePhase,
      officialSubmittedAtMillis: undated.officialSubmittedAtMillis,
      meritPosition: undated.meritPosition,
    },
    {
      officialVersionId: 'version-undated',
      officialSourcePhase: 'matching',
      officialSubmittedAtMillis: null,
      meritPosition: 2,
    },
  );
  assert.deepStrictEqual(
    {
      officialVersionId: dated.officialVersionId,
      officialSourcePhase: dated.officialSourcePhase,
      officialSubmittedAtMillis: dated.officialSubmittedAtMillis,
      meritPosition: dated.meritPosition,
    },
    {
      officialVersionId: 'version-dated',
      officialSourcePhase: 'matching',
      officialSubmittedAtMillis: 1000,
      meritPosition: 1,
    },
  );
  for (const score of [undated, dated]) {
    assert.equal(score.isCorrect, true);
    assert.equal(score.invalidated, false);
    assert.equal(score.hitPoints, 100);
  }
  assert.equal(undated.speedBonus, 50);
  assert.equal(dated.speedBonus, 100);
});

test('R2/R9: las etiquetas sin vino se distinguen por etiqueta y no generan deltas de vino', () => {
  const result = computeJourneyScores({
    eventId: 'event-2',
    labels: [
      { id: 'a', wineId: '' },
      { id: 'b', wineId: '' },
    ],
    rounds: [
      { id: 'round-1', correctEventLabelId: 'a' },
      { id: 'round-2', correctEventLabelId: 'b' },
    ],
    players: [
      vote('repeat', 'round-1', 'a', [matchingVersion('repeat-1', 'a')]),
      vote('repeat', 'round-2', 'a', [matchingVersion('repeat-2', 'a')]),
      vote('distinct', 'round-1', 'a', [matchingVersion('distinct-1', 'a')]),
      vote('distinct', 'round-2', 'b', [matchingVersion('distinct-2', 'b')]),
    ],
    leagueContext,
    platformState: emptyPlatformState,
  });

  assert.equal(result.roundScores.length, 4);
  for (const participantId of ['repeat', 'distinct']) {
    const scores = result.roundScores.filter((score) => score.participantId === participantId);
    assert.equal(scores.length, 2);
    for (const score of scores) {
      assert.equal(score.selectedWineId, '');
      assert.equal(score.correctWineId, '');
    }
  }
  const repeated = result.roundScores.filter((score) => score.participantId === 'repeat');
  for (const score of repeated) {
    assert.equal(score.invalidated, true);
    assert.equal(score.invalidatedReason, 'duplicate_wine_selection');
    assert.equal(score.isCorrect, false);
    assert.equal(score.hitPoints, 0);
    assert.equal(score.speedBonus, 0);
  }
  const distinct = result.roundScores.filter((score) => score.participantId === 'distinct');
  for (const score of distinct) {
    assert.equal(score.invalidated, false);
    assert.equal(score.isCorrect, true);
    assert.equal(score.hitPoints, 100);
    assert.equal(score.speedBonus, 100);
  }
  assert.deepStrictEqual(result.roundOutcomes, [
    {
      roundId: 'round-1',
      correctEventLabelId: 'a',
      correctWineId: '',
      difficultyMultiplier: 1,
      attemptCount: 1,
      hitCount: 1,
    },
    {
      roundId: 'round-2',
      correctEventLabelId: 'b',
      correctWineId: '',
      difficultyMultiplier: 1,
      attemptCount: 1,
      hitCount: 1,
    },
  ]);
  assert.deepStrictEqual(result.multiplierDeltas, []);
});

test('R8: un índice sin prior usa el prior del evento y conserva su historia', () => {
  const result = computeJourneyScores({
    eventId: 'event-3',
    labels: [
      { id: 'a', wineId: 'wine-a' },
      { id: 'b', wineId: 'wine-b' },
    ],
    rounds: [{ id: 'round-1', correctEventLabelId: 'a' }],
    players: [
      vote('player-1', 'round-1', 'a', [matchingVersion('version-1', 'a')]),
    ],
    leagueContext,
    platformState: {
      labelWeightIndex: [{
        wineId: 'wine-a',
        attempts: 4,
        hits: 1,
        priorHitRate: null,
        difficultyMultiplier: 1.2,
      }],
    },
  });

  assert.deepStrictEqual(result.multiplierDeltas, [{
    wineId: 'wine-a',
    attempts: 5,
    hits: 2,
    priorWeight: 30,
    priorHitRate: 0.5,
    bayesianHitRate: 0.4857,
    difficulty: 0.5143,
    difficultyMultiplier: 1.51,
  }]);
  assert.equal(result.roundScores.length, 1);
  assert.equal(result.roundScores[0].difficultyMultiplier, 1.2);
  assert.equal(result.roundScores[0].hitPoints, 120);
});

const index = (wineId, difficultyMultiplier, attempts = 0, hits = 0) => ({
  wineId,
  attempts,
  hits,
  priorHitRate: null,
  difficultyMultiplier,
});

const score = (result, participantId, roundId = 'round-1') =>
  result.roundScores.find(
    (row) => row.participantId === participantId && row.roundId === roundId,
  );

test('R3: acierta solo quien elige la etiqueta correcta y no quedó invalidado', () => {
  const result = computeJourneyScores({
    eventId: 'event-r3',
    labels: [
      { id: 'a', wineId: 'wine-a' },
      { id: 'b', wineId: 'wine-b' },
    ],
    rounds: [{ id: 'round-1', correctEventLabelId: 'a' }],
    players: [
      vote('right', 'round-1', 'a', [matchingVersion('right-1', 'a', 1000)]),
      vote('wrong', 'round-1', 'b', [matchingVersion('wrong-1', 'b', 500)]),
    ],
    leagueContext,
    platformState: emptyPlatformState,
  });

  const right = score(result, 'right');
  const wrong = score(result, 'wrong');
  assert.equal(right.isCorrect, true);
  assert.equal(wrong.isCorrect, false);
  assert.equal(wrong.invalidated, false);
  assert.equal(wrong.hitPoints, 0);
  assert.equal(wrong.speedBonus, 0);
  assert.equal(wrong.meritPosition, null);
  assert.equal(right.meritPosition, 1);
});

const tieRound = (players) =>
  computeJourneyScores({
    eventId: 'event-r4-ties',
    labels: [{ id: 'a', wineId: 'wine-a' }],
    rounds: [{ id: 'round-1', correctEventLabelId: 'a' }],
    players,
    leagueContext,
    platformState: emptyPlatformState,
  });

const meritAndBonus = (result, ids) =>
  ids.map((id) => [id, score(result, id).meritPosition, score(result, id).speedBonus]);

test('R4: fechas válidas iguales comparten posición y bonus, y la posición siguiente salta', () => {
  const players = [
    vote('zeta', 'round-1', 'a', [matchingVersion('zeta-1', 'a', 5000)]),
    vote('alfa', 'round-1', 'a', [matchingVersion('alfa-1', 'a', 5000)]),
    vote('medio', 'round-1', 'a', [matchingVersion('medio-1', 'a', 7000)]),
    vote('primero', 'round-1', 'a', [matchingVersion('primero-1', 'a', 1000)]),
  ];
  const ids = ['primero', 'alfa', 'zeta', 'medio'];
  const expected = [['primero', 1, 100], ['alfa', 2, 50], ['zeta', 2, 50], ['medio', 4, 25]];

  assert.deepStrictEqual(meritAndBonus(tieRound(players), ids), expected);
  assert.deepStrictEqual(meritAndBonus(tieRound([...players].reverse()), ids), expected);
});

test('R4: los votos sin fecha van detrás de los fechados y empatan entre sí', () => {
  const players = [
    vote('sin-fecha-b', 'round-1', 'a', [matchingVersion('b-1', 'a', null)]),
    vote('fechado', 'round-1', 'a', [matchingVersion('f-1', 'a', 9_000_000)]),
    vote('sin-fecha-a', 'round-1', 'a', [matchingVersion('a-1', 'a', null)]),
    vote('techo', 'round-1', 'a', [matchingVersion('t-1', 'a', 253402300799999)]),
  ];
  const ids = ['fechado', 'techo', 'sin-fecha-a', 'sin-fecha-b'];
  const expected = [['fechado', 1, 100], ['techo', 2, 50], ['sin-fecha-a', 3, 33], ['sin-fecha-b', 3, 33]];

  const result = tieRound(players);
  assert.deepStrictEqual(meritAndBonus(result, ids), expected);
  assert.deepStrictEqual(meritAndBonus(tieRound([...players].reverse()), ids), expected);
  assert.deepStrictEqual(
    ['sin-fecha-a', 'sin-fecha-b'].map((id) => [score(result, id).isCorrect, score(result, id).officialSubmittedAtMillis]),
    [[true, null], [true, null]],
  );
});

test('R5: el puntaje base es round(100 × multiplicador) si acierta y 0 si no', () => {
  const result = computeJourneyScores({
    eventId: 'event-r5',
    labels: [
      { id: 'a', wineId: 'wine-a' },
      { id: 'b', wineId: 'wine-b' },
    ],
    rounds: [{ id: 'round-1', correctEventLabelId: 'a' }],
    players: [
      vote('right', 'round-1', 'a', [matchingVersion('right-1', 'a')]),
      vote('wrong', 'round-1', 'b', [matchingVersion('wrong-1', 'b')]),
    ],
    leagueContext,
    platformState: { labelWeightIndex: [index('wine-a', 1.237)] },
  });

  assert.equal(score(result, 'right').hitPoints, 124);
  assert.equal(score(result, 'right').difficultyMultiplier, 1.237);
  assert.equal(score(result, 'wrong').hitPoints, 0);
});

test('R6: el bonus es round(100 / posición de mérito), no una función del tiempo', () => {
  const result = computeJourneyScores({
    eventId: 'event-r6',
    labels: [{ id: 'a', wineId: 'wine-a' }],
    rounds: [{ id: 'round-1', correctEventLabelId: 'a' }],
    players: [
      vote('first', 'round-1', 'a', [matchingVersion('first-1', 'a', 1000)]),
      vote('second', 'round-1', 'a', [matchingVersion('second-1', 'a', 1001)]),
      vote('third', 'round-1', 'a', [matchingVersion('third-1', 'a', 3_601_001)]),
      vote('fourth', 'round-1', 'a', [matchingVersion('fourth-1', 'a', 3_601_002)]),
      vote('fifth', 'round-1', 'a', [matchingVersion('fifth-1', 'a', 3_601_003)]),
      vote('sixth', 'round-1', 'a', [matchingVersion('sixth-1', 'a', 3_601_004)]),
    ],
    leagueContext,
    platformState: emptyPlatformState,
  });

  assert.deepStrictEqual(
    ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'].map((id) => [
      score(result, id).meritPosition,
      score(result, id).speedBonus,
    ]),
    [[1, 100], [2, 50], [3, 33], [4, 25], [5, 20], [6, 17]],
  );
});

test('R7: sin documento de índice el multiplicador es 1; con documento sin el campo es 1,8', () => {
  const result = computeJourneyScores({
    eventId: 'event-r7',
    labels: [
      { id: 'a', wineId: 'wine-no-doc' },
      { id: 'b', wineId: 'wine-no-field' },
      { id: 'c', wineId: 'wine-with-field' },
    ],
    rounds: [
      { id: 'round-1', correctEventLabelId: 'a' },
      { id: 'round-2', correctEventLabelId: 'b' },
      { id: 'round-3', correctEventLabelId: 'c' },
    ],
    players: [
      vote('p', 'round-1', 'a', [matchingVersion('p-1', 'a')]),
      vote('p', 'round-2', 'b', [matchingVersion('p-2', 'b')]),
      vote('p', 'round-3', 'c', [matchingVersion('p-3', 'c')]),
    ],
    leagueContext,
    platformState: {
      labelWeightIndex: [
        index('wine-no-field', null),
        index('wine-with-field', 1.37),
      ],
    },
  });

  assert.deepStrictEqual(
    result.roundOutcomes.map((outcome) => outcome.difficultyMultiplier),
    [1, 1.8, 1.37],
  );
  assert.deepStrictEqual(
    ['round-1', 'round-2', 'round-3'].map((roundId) => score(result, 'p', roundId).hitPoints),
    [100, 180, 137],
  );
});

test('R10: el puntaje final del participante es la suma de bases y bonus de sus rondas', () => {
  const result = computeJourneyScores({
    eventId: 'event-r10',
    labels: [
      { id: 'a', wineId: 'wine-a' },
      { id: 'b', wineId: 'wine-b' },
      { id: 'c', wineId: 'wine-c' },
      { id: 'd', wineId: 'wine-d' },
    ],
    rounds: [
      { id: 'round-1', correctEventLabelId: 'a' },
      { id: 'round-2', correctEventLabelId: 'b' },
      { id: 'round-3', correctEventLabelId: 'c' },
    ],
    players: [
      vote('p', 'round-1', 'a', [matchingVersion('p-1', 'a', 1000)]),
      vote('p', 'round-2', 'b', [matchingVersion('p-2', 'b', 2000)]),
      vote('p', 'round-3', 'd', [matchingVersion('p-3', 'd', 3000)]),
      vote('q', 'round-2', 'b', [matchingVersion('q-2', 'b', 1000)]),
    ],
    leagueContext,
    platformState: { labelWeightIndex: [index('wine-b', 1.5)] },
  });

  const p = result.playerScores.find((row) => row.participantId === 'p');
  assert.deepStrictEqual(
    {
      correctCount: p.correctCount,
      totalBase: p.totalBase,
      totalBonus: p.totalBonus,
      finalScore: p.finalScore,
    },
    { correctCount: 2, totalBase: 250, totalBonus: 150, finalScore: 400 },
  );
  assert.deepStrictEqual(
    p.rounds.map((round) => [round.roundId, round.base, round.bonus, round.meritPosition]),
    [['round-1', 100, 100, 1], ['round-2', 150, 50, 2], ['round-3', 0, 0, 0]],
  );
  assert.deepStrictEqual(
    result.accumulatorDeltas.find((row) => row.participantId === 'p'),
    { participantId: 'p', totalScore: 400, correctCount: 2, events: 1 },
  );
});

test('R11: el motor usa la respuesta que el consumidor ya resolvió y no inventa un fallback', () => {
  const result = computeJourneyScores({
    eventId: 'event-r11',
    labels: [{ id: 'a', wineId: 'wine-a' }],
    rounds: [
      { id: 'round-1', correctEventLabelId: 'a' },
      { id: 'round-2', correctEventLabelId: '' },
    ],
    players: [
      vote('p', 'round-1', 'a', [matchingVersion('p-1', 'a')]),
      vote('q', 'round-2', 'a', [matchingVersion('q-2', 'a')]),
    ],
    leagueContext,
    platformState: emptyPlatformState,
  });

  assert.equal(score(result, 'p', 'round-1').correctEventLabelId, 'a');
  assert.equal(score(result, 'p', 'round-1').isCorrect, true);
  const unresolved = score(result, 'q', 'round-2');
  assert.equal(unresolved.correctEventLabelId, '');
  assert.equal(unresolved.isCorrect, false);
  assert.equal(unresolved.hitPoints, 0);
  assert.deepStrictEqual(
    result.multiplierDeltas.map((delta) => delta.wineId),
    ['wine-a'],
  );
});

test('FR-002: cambiar de selección en la revisión anula el bonus y no toca acierto, base ni mérito', () => {
  const result = computeJourneyScores({
    eventId: 'event-fr002',
    labels: [
      { id: 'a', wineId: 'wine-a' },
      { id: 'b', wineId: 'wine-b' },
    ],
    rounds: [{ id: 'round-1', correctEventLabelId: 'a' }],
    players: [
      {
        ...vote('changed', 'round-1', 'a', [
          matchingVersion('changed-1', 'b', 500),
          {
            versionId: 'changed-2',
            versionNumber: 2,
            sourcePhase: 'rectification',
            eventLabelId: 'a',
            submittedAtMillis: 900,
          },
        ]),
        rectified: true,
      },
      vote('steady', 'round-1', 'a', [matchingVersion('steady-1', 'a', 1000)]),
    ],
    leagueContext,
    platformState: emptyPlatformState,
  });

  const changed = score(result, 'changed');
  assert.deepStrictEqual(
    [changed.isCorrect, changed.hitPoints, changed.meritPosition, changed.speedBonus],
    [true, 100, 1, 0],
  );
  assert.equal(changed.officialSourcePhase, 'rectification');
  const steady = score(result, 'steady');
  assert.deepStrictEqual([steady.meritPosition, steady.speedBonus], [2, 50]);
});
