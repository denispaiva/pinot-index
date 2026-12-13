// Adaptador de simulación: valida un escenario ficticio, lo traduce a la
// entrada del motor y devuelve el resultado del motor sin recalcular nada.
//
// El puntaje lo calcula solamente `computeJourneyScores`. Este módulo no
// contiene ninguna fórmula de scoring: valida, traduce identificadores y
// fechas, y ordena la clasificación por el `finalScore` que devuelve el motor.
// Contrato HTTP en docs/api.md.

/** Versión del contrato HTTP. Avanza por separado de la versión del motor. */
export const CONTRACT_VERSION = '2.0.0';

/** Techo de fecha admitido por el contrato del motor: 9999-12-31T23:59:59.999Z. */
const MAX_ADMITTED_MILLIS = 253402300799999;

/** Límites del escenario. Se controlan antes de llamar al motor (docs/api.md § Límites). */
export const LIMITS = Object.freeze({
  bodyBytes: 64 * 1024,
  labels: 32,
  rounds: 32,
  participants: 100,
  votes: 1000,
  versionsPerVote: 10,
  difficultyEntries: 32,
  idLength: 64,
});

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// RFC 3339 con zona explícita. Sin zona, `Date.parse` interpreta la hora local
// del servidor y el mismo escenario daría otro orden de mérito en otra máquina.
const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

export class SimulationError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

class Issues {
  constructor() {
    this.list = [];
  }
  add(path, issue) {
    if (this.list.length < 50) this.list.push({ path, issue });
  }
  get empty() {
    return this.list.length === 0;
  }
}

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function checkKeys(object, allowed, path, issues) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) issues.add(`${path}/${key}`, 'campo no admitido');
  }
}

function checkId(value, path, issues) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value) || value.length > LIMITS.idLength) {
    issues.add(path, `identificador inválido: 1 a ${LIMITS.idLength} caracteres [A-Za-z0-9._-], empieza con letra o dígito`);
    return false;
  }
  return true;
}

function checkArray(value, path, max, issues, { min = 0 } = {}) {
  if (!Array.isArray(value)) {
    issues.add(path, 'debe ser un arreglo');
    return false;
  }
  if (value.length < min) {
    issues.add(path, `debe tener al menos ${min} elemento(s)`);
    return false;
  }
  if (value.length > max) {
    issues.add(path, `supera el límite de ${max} elementos`);
    return false;
  }
  return true;
}

function parseTimestamp(value, path, issues) {
  if (value === null) return null;
  const match = typeof value === 'string' ? TIMESTAMP_PATTERN.exec(value) : null;
  const millis = match ? Date.parse(value) : NaN;
  if (!match || !Number.isFinite(millis)) {
    issues.add(path, 'debe ser null o una fecha RFC 3339 con zona, por ejemplo 2026-03-14T20:15:30.250Z');
    return undefined;
  }
  // Date.parse acepta 2026-02-31 y lo corre de mes: se exige que la fecha exista.
  const [, year, month, day] = match;
  const calendar = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (calendar.getUTCMonth() !== Number(month) - 1 || calendar.getUTCDate() !== Number(day)) {
    issues.add(path, 'la fecha no existe en el calendario');
    return undefined;
  }
  if (millis < 0 || millis > MAX_ADMITTED_MILLIS) {
    issues.add(path, 'fuera del rango admitido: 1970-01-01T00:00:00Z a 9999-12-31T23:59:59.999Z');
    return undefined;
  }
  return millis;
}

function checkNumber(value, path, issues, { min, max, integer = false, nullable = false }) {
  if (value === null && nullable) return true;
  if (typeof value !== 'number' || !Number.isFinite(value) || (integer && !Number.isInteger(value))) {
    issues.add(path, `debe ser un número${integer ? ' entero' : ''}${nullable ? ' o null' : ''}`);
    return false;
  }
  if (value < min || value > max) {
    issues.add(path, `debe estar entre ${min} y ${max}`);
    return false;
  }
  return true;
}

/**
 * Valida el cuerpo y arma la entrada del motor (`ResolvedEventInput`).
 * Lanza `SimulationError` con todas las observaciones encontradas.
 */
export function buildEngineInput(body, supportedEngineVersion) {
  const issues = new Issues();
  if (!isPlainObject(body)) {
    throw new SimulationError(422, 'validation_failed', 'El cuerpo debe ser un objeto JSON.', [
      { path: '', issue: 'debe ser un objeto' },
    ]);
  }
  checkKeys(body, ['engineVersion', 'scenario'], '', issues);

  if (body.engineVersion !== undefined && body.engineVersion !== supportedEngineVersion) {
    throw new SimulationError(
      422,
      'unsupported_engine_version',
      `La versión de motor solicitada no está disponible. Versiones admitidas: ${supportedEngineVersion}.`,
      [{ path: '/engineVersion', issue: `admitidas: ${supportedEngineVersion}` }],
    );
  }

  const scenario = body.scenario;
  if (!isPlainObject(scenario)) {
    issues.add('/scenario', 'debe ser un objeto');
    throw new SimulationError(422, 'validation_failed', 'El escenario no es válido.', issues.list);
  }
  checkKeys(scenario, ['id', 'labels', 'rounds', 'votes', 'difficultyIndex'], '/scenario', issues);

  // Tamaño primero: un escenario fuera de límites no se valida ni se calcula.
  const oversized = [];
  for (const [key, max] of [['labels', LIMITS.labels], ['rounds', LIMITS.rounds], ['votes', LIMITS.votes], ['difficultyIndex', LIMITS.difficultyEntries]]) {
    if (Array.isArray(scenario[key]) && scenario[key].length > max) {
      oversized.push({ path: `/scenario/${key}`, issue: `supera el límite de ${max} elementos` });
    }
  }
  if (Array.isArray(scenario.votes)) {
    scenario.votes.forEach((vote, i) => {
      if (Array.isArray(vote?.versions) && vote.versions.length > LIMITS.versionsPerVote) {
        oversized.push({ path: `/scenario/votes/${i}/versions`, issue: `supera el límite de ${LIMITS.versionsPerVote} elementos` });
      }
    });
  }
  if (oversized.length) {
    throw new SimulationError(422, 'scenario_too_large', 'El escenario supera los límites de tamaño.', oversized.slice(0, 50));
  }

  const scenarioId = scenario.id === undefined ? 'scenario' : scenario.id;
  checkId(scenarioId, '/scenario/id', issues);

  // --- Etiquetas ---------------------------------------------------------
  const labels = [];
  const labelIds = new Set();
  if (checkArray(scenario.labels, '/scenario/labels', LIMITS.labels, issues, { min: 1 })) {
    scenario.labels.forEach((label, i) => {
      const path = `/scenario/labels/${i}`;
      if (!isPlainObject(label)) return issues.add(path, 'debe ser un objeto');
      checkKeys(label, ['id', 'wineId'], path, issues);
      const okId = checkId(label.id, `${path}/id`, issues);
      if (okId && labelIds.has(label.id)) issues.add(`${path}/id`, 'etiqueta repetida');
      if (label.wineId !== null) checkId(label.wineId, `${path}/wineId`, issues);
      if (okId) labelIds.add(label.id);
      labels.push({ id: label.id, wineId: label.wineId ?? '' });
    });
  }

  // --- Rondas (el orden del arreglo es el orden de juego) -----------------
  const rounds = [];
  const roundIds = new Set();
  if (checkArray(scenario.rounds, '/scenario/rounds', LIMITS.rounds, issues, { min: 1 })) {
    scenario.rounds.forEach((round, i) => {
      const path = `/scenario/rounds/${i}`;
      if (!isPlainObject(round)) return issues.add(path, 'debe ser un objeto');
      checkKeys(round, ['id', 'correctLabelId'], path, issues);
      if (checkId(round.id, `${path}/id`, issues)) {
        if (roundIds.has(round.id)) issues.add(`${path}/id`, 'ronda repetida');
        roundIds.add(round.id);
      }
      if (checkId(round.correctLabelId, `${path}/correctLabelId`, issues) && !labelIds.has(round.correctLabelId)) {
        issues.add(`${path}/correctLabelId`, 'no corresponde a ninguna etiqueta del escenario');
      }
      rounds.push({ id: round.id, correctEventLabelId: round.correctLabelId });
    });
  }

  // --- Votos -------------------------------------------------------------
  const players = [];
  const participants = new Set();
  const plays = new Set();
  const warnings = [];
  if (checkArray(scenario.votes, '/scenario/votes', LIMITS.votes, issues)) {
    scenario.votes.forEach((vote, i) => {
      const path = `/scenario/votes/${i}`;
      if (!isPlainObject(vote)) return issues.add(path, 'debe ser un objeto');
      checkKeys(vote, ['participantId', 'roundId', 'finalLabelId', 'rectified', 'versions'], path, issues);
      const okParticipant = checkId(vote.participantId, `${path}/participantId`, issues);
      if (okParticipant) participants.add(vote.participantId);
      if (checkId(vote.roundId, `${path}/roundId`, issues) && !roundIds.has(vote.roundId)) {
        issues.add(`${path}/roundId`, 'no corresponde a ninguna ronda del escenario');
      }
      const playKey = `${vote.participantId}\u0000${vote.roundId}`;
      if (plays.has(playKey)) issues.add(path, 'ya hay un voto de este participante en esta ronda');
      plays.add(playKey);
      if (vote.finalLabelId !== null && checkId(vote.finalLabelId, `${path}/finalLabelId`, issues) && !labelIds.has(vote.finalLabelId)) {
        issues.add(`${path}/finalLabelId`, 'no corresponde a ninguna etiqueta del escenario');
      }
      if (typeof vote.rectified !== 'boolean') issues.add(`${path}/rectified`, 'debe ser true o false');

      const versions = [];
      if (checkArray(vote.versions, `${path}/versions`, LIMITS.versionsPerVote, issues)) {
        let previousNumber = 0;
        const versionIds = new Set();
        vote.versions.forEach((version, j) => {
          const vpath = `${path}/versions/${j}`;
          if (!isPlainObject(version)) return issues.add(vpath, 'debe ser un objeto');
          checkKeys(version, ['id', 'number', 'phase', 'labelId', 'submittedAt'], vpath, issues);
          if (checkId(version.id, `${vpath}/id`, issues)) {
            if (versionIds.has(version.id)) issues.add(`${vpath}/id`, 'versión repetida en este voto');
            versionIds.add(version.id);
          }
          if (checkNumber(version.number, `${vpath}/number`, issues, { min: 1, max: 1000, integer: true })) {
            if (version.number <= previousNumber) {
              issues.add(`${vpath}/number`, 'las versiones van en orden estrictamente creciente de número');
            }
            previousNumber = version.number;
          }
          if (version.phase !== 'matching' && version.phase !== 'rectification') {
            issues.add(`${vpath}/phase`, 'debe ser "matching" o "rectification"');
          }
          if (checkId(version.labelId, `${vpath}/labelId`, issues) && !labelIds.has(version.labelId)) {
            issues.add(`${vpath}/labelId`, 'no corresponde a ninguna etiqueta del escenario');
          }
          const millis = parseTimestamp(version.submittedAt === undefined ? 'missing' : version.submittedAt, `${vpath}/submittedAt`, issues);
          versions.push({
            versionId: version.id,
            versionNumber: version.number,
            sourcePhase: version.phase,
            eventLabelId: version.labelId,
            submittedAtMillis: millis ?? null,
          });
        });
      }

      if (issues.empty && vote.finalLabelId !== null) {
        if (!versions.some((v) => v.eventLabelId === vote.finalLabelId)) {
          warnings.push({
            path,
            code: 'no_official_version',
            message: 'Ninguna versión coincide con la selección final: la jugada queda sin voto oficial y al fondo del orden de mérito (R1).',
          });
        }
        const first = versions[0];
        if (first && vote.rectified !== (vote.finalLabelId !== first.eventLabelId)) {
          warnings.push({
            path: `${path}/rectified`,
            code: 'rectified_differs_from_versions',
            message: 'rectified no coincide con comparar la selección final contra la primera versión. El motor usa el valor recibido.',
          });
        }
      }

      players.push({
        participantId: vote.participantId,
        roundId: vote.roundId,
        finalEventLabelId: vote.finalLabelId ?? '',
        rectified: vote.rectified,
        versions,
      });
    });
    if (participants.size > LIMITS.participants) {
      issues.add('/scenario/votes', `supera el límite de ${LIMITS.participants} participantes`);
    }
  }

  // --- Historial de dificultad (estado previo del índice por vino) --------
  const labelWeightIndex = [];
  const indexedWines = new Set();
  const index = scenario.difficultyIndex === undefined ? [] : scenario.difficultyIndex;
  if (checkArray(index, '/scenario/difficultyIndex', LIMITS.difficultyEntries, issues)) {
    const wines = new Set(labels.map((l) => l.wineId).filter(Boolean));
    index.forEach((entry, i) => {
      const path = `/scenario/difficultyIndex/${i}`;
      if (!isPlainObject(entry)) return issues.add(path, 'debe ser un objeto');
      checkKeys(entry, ['wineId', 'attempts', 'hits', 'priorHitRate', 'difficultyMultiplier'], path, issues);
      if (checkId(entry.wineId, `${path}/wineId`, issues)) {
        if (!wines.has(entry.wineId)) issues.add(`${path}/wineId`, 'no corresponde al vino de ninguna etiqueta del escenario');
        if (indexedWines.has(entry.wineId)) issues.add(`${path}/wineId`, 'vino repetido en el índice');
        indexedWines.add(entry.wineId);
      }
      const okAttempts = checkNumber(entry.attempts, `${path}/attempts`, issues, { min: 0, max: 1e6, integer: true });
      if (checkNumber(entry.hits, `${path}/hits`, issues, { min: 0, max: 1e6, integer: true }) && okAttempts && entry.hits > entry.attempts) {
        issues.add(`${path}/hits`, 'no puede superar attempts');
      }
      if (!('priorHitRate' in entry)) issues.add(`${path}/priorHitRate`, 'obligatorio: número entre 0 y 1, o null si el registro no lo trae');
      else checkNumber(entry.priorHitRate, `${path}/priorHitRate`, issues, { min: 0, max: 1, nullable: true });
      if (!('difficultyMultiplier' in entry)) issues.add(`${path}/difficultyMultiplier`, 'obligatorio: número entre 1 y 2, o null si el registro no lo trae');
      else checkNumber(entry.difficultyMultiplier, `${path}/difficultyMultiplier`, issues, { min: 1, max: 2, nullable: true });
      labelWeightIndex.push({
        wineId: entry.wineId,
        attempts: entry.attempts,
        hits: entry.hits,
        priorHitRate: entry.priorHitRate ?? null,
        difficultyMultiplier: entry.difficultyMultiplier ?? null,
      });
    });
  }

  if (!issues.empty) {
    throw new SimulationError(422, 'validation_failed', 'El escenario no es válido.', issues.list);
  }

  return {
    engineInput: {
      eventId: scenarioId,
      labels,
      rounds,
      players,
      // El motor recibe la Liga pero no la usa en el cálculo.
      leagueContext: { leagueId: 'simulation' },
      platformState: { labelWeightIndex },
    },
    warnings,
  };
}

/**
 * Clasificación por `finalScore` descendente. Regla del adaptador, no del
 * motor: el motor no ordena participantes. Los empates comparten posición
 * (1, 1, 3) y no se desempatan; dentro de un empate la lista sigue el orden
 * de unidades de código de `participantId`, que no depende del runtime.
 *
 * No es un podio completo: el puesto coincide con uno que dependa solo del
 * puntaje, pero no desempata la lista por aciertos ni por nombre visible, y no
 * incluye a quien no votó (docs/api.md § Clasificación).
 */
export function classify(playerScores) {
  const sorted = [...playerScores].sort(
    (a, b) => b.finalScore - a.finalScore || (a.participantId < b.participantId ? -1 : a.participantId > b.participantId ? 1 : 0),
  );
  let position = 0;
  let previous;
  return sorted.map((player, i) => {
    if (player.finalScore !== previous) {
      position = i + 1;
      previous = player.finalScore;
    }
    return {
      position,
      participantId: player.participantId,
      finalScore: player.finalScore,
      correctCount: player.correctCount,
      totalBase: player.totalBase,
      totalBonus: player.totalBonus,
      totalDifficultyBonus: player.totalDifficultyBonus,
    };
  });
}

/** Crea el simulador sobre un motor ya cargado (`require('pinot-index')`). */
export function createSimulator(engine) {
  if (typeof engine?.computeJourneyScores !== 'function' || typeof engine?.ENGINE_VERSION !== 'string') {
    throw new TypeError('El motor no expone computeJourneyScores y ENGINE_VERSION');
  }
  return function simulate(body) {
    const { engineInput, warnings } = buildEngineInput(body, engine.ENGINE_VERSION);
    // El motor recibe una copia: la entrada que se devuelve es la que entró.
    const result = engine.computeJourneyScores(structuredClone(engineInput));
    return {
      contractVersion: CONTRACT_VERSION,
      engine: { name: 'pinot-index', version: engine.ENGINE_VERSION },
      scenarioId: engineInput.eventId,
      classification: classify(result.playerScores),
      result,
      engineInput,
      warnings,
    };
  };
}
