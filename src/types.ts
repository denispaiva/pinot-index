export interface EventLabel {
  id: string;
  wineId: string;
}

export interface RoundInput {
  id: string;
  correctEventLabelId: string;
}

export interface VersionRecord {
  versionId: string;
  versionNumber: number;
  sourcePhase: 'matching' | 'rectification';
  eventLabelId: string;
  submittedAtMillis: number | null;
}

export interface PlayerVote {
  participantId: string;
  roundId: string;
  finalEventLabelId: string;
  rectified: boolean;
  versions: VersionRecord[];
}

export interface LabelWeightIndexEntry {
  wineId: string;
  attempts: number;
  hits: number;
  priorHitRate: number | null;
  difficultyMultiplier: number | null;
}

export interface LeagueContext {
  leagueId: string;
}

export interface PlatformState {
  labelWeightIndex: LabelWeightIndexEntry[];
}

export interface ResolvedEventInput {
  eventId: string;
  labels: EventLabel[];
  rounds: RoundInput[];
  players: PlayerVote[];
  leagueContext: LeagueContext;
  platformState: PlatformState;
}

export interface PlayerRoundScore {
  participantId: string;
  roundId: string;
  selectedEventLabelId: string;
  selectedWineId: string;
  correctEventLabelId: string;
  correctWineId: string;
  isCorrect: boolean;
  invalidated: boolean;
  invalidatedReason: 'duplicate_wine_selection' | null;
  rectified: boolean;
  hitPoints: number;
  speedBonus: number;
  difficultyBonus: number;
  meritPosition: number | null;
  difficultyMultiplier: number;
  officialVersionId: string | null;
  officialSourcePhase: 'matching' | 'rectification' | null;
  officialSubmittedAtMillis: number | null;
}

export interface PlayerRoundDetail {
  roundId: string;
  pickedEventLabelId: string;
  correct: boolean;
  invalidated: boolean;
  rectified: boolean;
  base: number;
  bonus: number;
  difficultyBonus: number;
  meritPosition: number;
}

export interface PlayerScore {
  participantId: string;
  correctCount: number;
  totalBase: number;
  totalBonus: number;
  totalDifficultyBonus: number;
  finalScore: number;
  rounds: PlayerRoundDetail[];
}

export interface RoundOutcome {
  roundId: string;
  correctEventLabelId: string;
  correctWineId: string;
  difficultyMultiplier: number;
  attemptCount: number;
  hitCount: number;
}

export interface MultiplierDelta {
  wineId: string;
  attempts: number;
  hits: number;
  priorWeight: number;
  priorHitRate: number;
  bayesianHitRate: number;
  difficulty: number;
  difficultyMultiplier: number;
}

export interface AccumulatorDelta {
  participantId: string;
  totalScore: number;
  correctCount: number;
  events: number;
}

export interface ScoringResult {
  roundScores: PlayerRoundScore[];
  playerScores: PlayerScore[];
  roundOutcomes: RoundOutcome[];
  multiplierDeltas: MultiplierDelta[];
  accumulatorDeltas: AccumulatorDelta[];
}
