import type {
  AccumulatorDelta,
  MultiplierDelta,
  PlayerRoundDetail,
  PlayerRoundScore,
  PlayerScore,
  ResolvedEventInput,
  RoundOutcome,
  ScoringResult,
} from './types';

const PRIOR_WEIGHT = 30;

const MULTIPLIER_WHEN_FIELD_ABSENT = 1.8;

const MULTIPLIER_WHEN_DOC_ABSENT = 1;

const PRIOR_HIT_RATE_WITHOUT_LABELS = 0.2;

const HIT_POINTS = 100;
const SPEED_BUDGET_CENTS = 2000;
const DIFFICULTY_BUDGET_CENTS = 500;

const MAX_MULTIPLIER_STEP = 0.05;

const MAX_PERSISTABLE_MILLIS = 253402300799999;

type PlayRow = {
  participantId: string;
  roundId: string;
  finalLabel: string;
  finalWine: string;
  rectified: boolean;
  officialMillis: number;
  officialVersionId: string | null;
  officialSourcePhase: 'matching' | 'rectification' | null;
  invalidated: boolean;
};

type RoundTally = {
  picked: string;
  correct: boolean;
  invalidated: boolean;
  rectified: boolean;
  base: number;
  bonus: number;
  difficultyBonus: number;
  merit: number;
};

function roundBudgetCents(
  totalCents: number,
  roundIndex: number,
  roundCount: number,
): number {
  if (roundCount === 0) return 0;
  const quotient = Math.floor(totalCents / roundCount);
  return quotient + (roundIndex < totalCents % roundCount ? 1 : 0);
}

function resolveOfficialVote(
  versions: ResolvedEventInput['players'][number]['versions'],
  finalLabel: string,
): Pick<
  PlayRow,
  'officialMillis' | 'officialVersionId' | 'officialSourcePhase'
> {
  let officialMillis = Number.MAX_SAFE_INTEGER;
  let officialVersionId: string | null = null;
  let officialSourcePhase: 'matching' | 'rectification' | null = null;

  for (const version of versions) {
    if (version.eventLabelId === finalLabel) {
      officialMillis = version.submittedAtMillis ?? officialMillis;
      officialVersionId = version.versionId;
      officialSourcePhase =
        version.sourcePhase === 'rectification' ? 'rectification' : 'matching';
      break;
    }
  }

  return { officialMillis, officialVersionId, officialSourcePhase };
}

function markDuplicateWineSelections(plays: PlayRow[]): void {
  const byParticipant = new Map<string, PlayRow[]>();
  for (const play of plays) {
    const list = byParticipant.get(play.participantId) ?? [];
    list.push(play);
    byParticipant.set(play.participantId, list);
  }

  for (const list of byParticipant.values()) {
    const usage = new Map<string, number>();
    const keyOf = (play: PlayRow): string =>
      play.finalWine || `label:${play.finalLabel}`;
    for (const play of list) {
      usage.set(keyOf(play), (usage.get(keyOf(play)) ?? 0) + 1);
    }
    for (const play of list) {
      if (usage.get(keyOf(play))! >= 2) {
        play.invalidated = true;
      }
    }
  }
}

function meritPositions(correctPlays: PlayRow[]): Map<string, number> {
  const merit = new Map<string, number>();
  let position = 0;
  let lastMillis = -1;

  correctPlays.forEach((play, index) => {
    if (play.officialMillis !== lastMillis) {
      position = index + 1;
      lastMillis = play.officialMillis;
    }
    merit.set(play.participantId, position);
  });

  return merit;
}

export function computeJourneyScores(input: ResolvedEventInput): ScoringResult {
  const labels = new Map(input.labels.map((label) => [label.id, label]));

  const plays: PlayRow[] = [];
  for (const vote of input.players) {
    const finalLabel = vote.finalEventLabelId;
    if (!finalLabel) continue;

    plays.push({
      participantId: vote.participantId,
      roundId: vote.roundId,
      finalLabel,
      finalWine: labels.get(finalLabel)?.wineId ?? '',
      rectified: vote.rectified,
      invalidated: false,
      ...resolveOfficialVote(vote.versions, finalLabel),
    });
  }

  markDuplicateWineSelections(plays);

  const priorHitRateDefault =
    labels.size > 0 ? 1 / labels.size : PRIOR_HIT_RATE_WITHOUT_LABELS;
  const indexByWine = new Map<
    string,
    { attempts: number; hits: number; priorHitRate: number; multiplier: number }
  >();
  for (const entry of input.platformState.labelWeightIndex) {
    indexByWine.set(entry.wineId, {
      attempts: entry.attempts,
      hits: entry.hits,
      priorHitRate: entry.priorHitRate ?? priorHitRateDefault,
      multiplier: entry.difficultyMultiplier ?? MULTIPLIER_WHEN_FIELD_ABSENT,
    });
  }
  const currentMultiplier = (wineId: string): number =>
    indexByWine.get(wineId)?.multiplier ?? MULTIPLIER_WHEN_DOC_ABSENT;

  const roundScores: PlayerRoundScore[] = [];
  const roundOutcomes: RoundOutcome[] = [];
  const perParticipant = new Map<string, Map<string, RoundTally>>();
  const indexDeltaByWine = new Map<
    string,
    { attempts: number; hits: number }
  >();

  for (const [roundIndex, round] of input.rounds.entries()) {
    const correctLabelId = round.correctEventLabelId;
    const correctWineId = labels.get(correctLabelId)?.wineId ?? '';
    const multiplier = currentMultiplier(correctWineId);

    const roundPlays = plays.filter((play) => play.roundId === round.id);
    const correctPlays = roundPlays
      .filter((play) => !play.invalidated && play.finalLabel === correctLabelId)
      .sort(
        (a, b) =>
          a.officialMillis - b.officialMillis ||
          a.participantId.localeCompare(b.participantId),
      );

    const merits = meritPositions(correctPlays);
    const attemptCount = roundPlays.filter((play) => !play.invalidated).length;

    for (const play of roundPlays) {
      const correct = !play.invalidated && play.finalLabel === correctLabelId;
      const merit = merits.get(play.participantId) ?? 0;
      const base = correct ? HIT_POINTS : 0;
      const speedBudgetCents = roundBudgetCents(
        SPEED_BUDGET_CENTS,
        roundIndex,
        input.rounds.length,
      );
      const bonus =
        correct && merit > 0 && !play.rectified
          ? Math.round(speedBudgetCents / merit) / 100
          : 0;
      const difficultyBudgetCents = roundBudgetCents(
        DIFFICULTY_BUDGET_CENTS,
        roundIndex,
        input.rounds.length,
      );
      const normalizedDifficulty = Math.min(1, Math.max(0, multiplier - 1));
      const difficultyBonus = correct
        ? Math.round(difficultyBudgetCents * normalizedDifficulty) / 100
        : 0;

      const tallies =
        perParticipant.get(play.participantId) ?? new Map<string, RoundTally>();
      tallies.set(round.id, {
        picked: play.finalLabel,
        correct,
        invalidated: play.invalidated,
        rectified: play.rectified,
        base,
        bonus,
        difficultyBonus,
        merit,
      });
      perParticipant.set(play.participantId, tallies);

      roundScores.push({
        participantId: play.participantId,
        roundId: round.id,
        selectedEventLabelId: play.finalLabel,
        selectedWineId: play.finalWine,
        correctEventLabelId: correctLabelId,
        correctWineId,
        isCorrect: correct,
        invalidated: play.invalidated,
        invalidatedReason: play.invalidated ? 'duplicate_wine_selection' : null,
        rectified: play.rectified,
        hitPoints: base,
        speedBonus: bonus,
        difficultyBonus,
        meritPosition: merit || null,
        difficultyMultiplier: multiplier,
        officialVersionId: play.officialVersionId,
        officialSourcePhase: play.officialSourcePhase,
        officialSubmittedAtMillis:
          Number.isFinite(play.officialMillis) &&
          play.officialMillis < MAX_PERSISTABLE_MILLIS
            ? play.officialMillis
            : null,
      });
    }

    roundOutcomes.push({
      roundId: round.id,
      correctEventLabelId: correctLabelId,
      correctWineId,
      difficultyMultiplier: multiplier,
      attemptCount,
      hitCount: correctPlays.length,
    });

    if (correctWineId) {
      const delta = indexDeltaByWine.get(correctWineId) ?? {
        attempts: 0,
        hits: 0,
      };
      delta.attempts += attemptCount;
      delta.hits += correctPlays.length;
      indexDeltaByWine.set(correctWineId, delta);
    }
  }

  const multiplierDeltas: MultiplierDelta[] = [];
  for (const [wineId, delta] of indexDeltaByWine) {
    const previous = indexByWine.get(wineId) ?? {
      attempts: 0,
      hits: 0,
      priorHitRate: priorHitRateDefault,
      multiplier: currentMultiplier(wineId),
    };
    const attempts = previous.attempts + delta.attempts;
    const hits = previous.hits + delta.hits;
    const bayes =
      (PRIOR_WEIGHT * previous.priorHitRate + hits) / (PRIOR_WEIGHT + attempts);
    const difficulty = 1 - bayes;
    const targetMultiplier = 1 + difficulty;
    const lowerBound = Math.max(1, previous.multiplier - MAX_MULTIPLIER_STEP);
    const upperBound = Math.min(2, previous.multiplier + MAX_MULTIPLIER_STEP);
    const lowerCents = Math.ceil((lowerBound - Number.EPSILON) * 100);
    const upperCents = Math.floor((upperBound + Number.EPSILON) * 100);
    const progressiveMultiplierCents = Math.min(
      upperCents,
      Math.max(lowerCents, Math.round(targetMultiplier * 100)),
    );

    multiplierDeltas.push({
      wineId,
      attempts,
      hits,
      priorWeight: PRIOR_WEIGHT,
      priorHitRate: previous.priorHitRate,
      bayesianHitRate: Math.round(bayes * 10000) / 10000,
      difficulty: Math.round(difficulty * 10000) / 10000,
      difficultyMultiplier: progressiveMultiplierCents / 100,
    });
  }

  const playerScores: PlayerScore[] = [];
  const accumulatorDeltas: AccumulatorDelta[] = [];
  for (const [participantId, tallies] of perParticipant) {
    let correctCount = 0;
    let totalBase = 0;
    let totalBonusCents = 0;
    let totalDifficultyBonusCents = 0;
    const rounds: PlayerRoundDetail[] = [];
    for (const [roundId, tally] of tallies) {
      correctCount += tally.correct ? 1 : 0;
      totalBase += tally.base;
      totalBonusCents += Math.round(tally.bonus * 100);
      totalDifficultyBonusCents += Math.round(tally.difficultyBonus * 100);
      rounds.push({
        roundId,
        pickedEventLabelId: tally.picked,
        correct: tally.correct,
        invalidated: tally.invalidated,
        rectified: tally.rectified,
        base: tally.base,
        bonus: tally.bonus,
        difficultyBonus: tally.difficultyBonus,
        meritPosition: tally.merit,
      });
    }
    const totalBonus = totalBonusCents / 100;
    const totalDifficultyBonus = totalDifficultyBonusCents / 100;
    const finalScore =
      (totalBase * 100 + totalBonusCents + totalDifficultyBonusCents) / 100;

    playerScores.push({
      participantId,
      correctCount,
      totalBase,
      totalBonus,
      totalDifficultyBonus,
      finalScore,
      rounds,
    });
    accumulatorDeltas.push({
      participantId,
      totalScore: finalScore,
      correctCount,
      events: 1,
    });
  }

  return {
    roundScores,
    playerScores,
    roundOutcomes,
    multiplierDeltas,
    accumulatorDeltas,
  };
}
