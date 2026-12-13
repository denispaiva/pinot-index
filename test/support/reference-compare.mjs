// Compara un ScoringResult con lo esperado de un caso de referencia
// (examples/reference-cases). Devuelve la lista de diferencias; vacía si
// coincide campo por campo. Lo usan las pruebas del motor, las de la API y la
// verificación de la edición pública, para que todas juzguen igual.
import { isDeepStrictEqual } from 'node:util';

export function project(result) {
  const plays = {};
  for (const s of result.roundScores) {
    const key = `${s.participantId}/${s.roundId}`;
    // Una clave repetida haría que el último pisara al primero sin aviso.
    if (key in plays) plays[`${key}#duplicate`] = true;
    plays[key] = {
      isCorrect: s.isCorrect,
      invalidated: s.invalidated,
      invalidatedReason: s.invalidatedReason,
      rectified: s.rectified,
      hitPoints: s.hitPoints,
      speedBonus: s.speedBonus,
      difficultyBonus: s.difficultyBonus,
      meritPosition: s.meritPosition,
      difficultyMultiplier: s.difficultyMultiplier,
      selectedEventLabelId: s.selectedEventLabelId,
      selectedWineId: s.selectedWineId,
      correctEventLabelId: s.correctEventLabelId,
      correctWineId: s.correctWineId,
      officialVersionId: s.officialVersionId,
      officialSourcePhase: s.officialSourcePhase,
      officialSubmittedAtMillis: s.officialSubmittedAtMillis,
    };
  }
  const players = {};
  for (const p of result.playerScores) {
    players[p.participantId] = {
      correctCount: p.correctCount,
      totalBase: p.totalBase,
      totalBonus: p.totalBonus,
      totalDifficultyBonus: p.totalDifficultyBonus,
      finalScore: p.finalScore,
      rounds: p.rounds.map((r) => ({
        roundId: r.roundId,
        pickedEventLabelId: r.pickedEventLabelId,
        correct: r.correct,
        invalidated: r.invalidated,
        rectified: r.rectified,
        base: r.base,
        bonus: r.bonus,
        difficultyBonus: r.difficultyBonus,
        meritPosition: r.meritPosition,
      })),
    };
  }
  const rounds = {};
  for (const r of result.roundOutcomes) {
    rounds[r.roundId] = {
      correctEventLabelId: r.correctEventLabelId,
      correctWineId: r.correctWineId,
      difficultyMultiplier: r.difficultyMultiplier,
      attemptCount: r.attemptCount,
      hitCount: r.hitCount,
    };
  }
  const difficultyUpdates = {};
  for (const d of result.multiplierDeltas) {
    difficultyUpdates[d.wineId] = {
      attempts: d.attempts,
      hits: d.hits,
      priorWeight: d.priorWeight,
      priorHitRate: d.priorHitRate,
      bayesianHitRate: d.bayesianHitRate,
      difficulty: d.difficulty,
      difficultyMultiplier: d.difficultyMultiplier,
    };
  }
  return { plays, players, rounds, difficultyUpdates };
}

export function compareToExpected(result, expected) {
  const actual = project(result);
  const differences = [];
  for (const section of ['plays', 'players', 'rounds', 'difficultyUpdates']) {
    const keys = new Set([...Object.keys(actual[section]), ...Object.keys(expected[section])]);
    for (const key of [...keys].sort()) {
      if (!isDeepStrictEqual(actual[section][key], expected[section][key])) {
        differences.push({ section, key, actual: actual[section][key], expected: expected[section][key] });
      }
    }
  }
  // Los montos de acumulado repiten el puntaje final de cada participante.
  for (const delta of result.accumulatorDeltas) {
    const player = expected.players[delta.participantId];
    if (!player || delta.totalScore !== player.finalScore || delta.correctCount !== player.correctCount || delta.events !== 1) {
      differences.push({ section: 'accumulatorDeltas', key: delta.participantId, actual: delta, expected: player ?? null });
    }
  }
  if (result.accumulatorDeltas.length !== Object.keys(expected.players).length) {
    differences.push({ section: 'accumulatorDeltas', key: '(cantidad)', actual: result.accumulatorDeltas.length, expected: Object.keys(expected.players).length });
  }
  return differences;
}
