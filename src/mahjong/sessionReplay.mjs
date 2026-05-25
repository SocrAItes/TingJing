import { createReviewSnapshot } from "./review.mjs";
import { createTrainingQuestionFromSnapshot } from "./training.mjs";
import {
  createEmptyTableState,
  normalizeTableState,
  validateTableState,
} from "./table.mjs";
import { normalizeMeld, validateMeld } from "./melds.mjs";
import {
  addTile,
  cloneCounts,
  removeTile,
  tileIdFromShort,
  tileShort,
} from "./tiles.mjs";
import {
  hashSessionState,
  normalizeSession,
  normalizeSessionState,
  validateSessionEvent,
} from "./sessionLog.mjs";

export function applySessionEvent(state, event) {
  const current = normalizeSessionState(state);
  const validation = validateSessionEvent(event);
  if (!validation.isValid) {
    return { ok: false, state: current, errors: validation.errors, warnings: [] };
  }

  const normalizedEvent = validation.event;
  const next = cloneState(current);
  const errors = [];
  const warnings = [];

  try {
    if (normalizedEvent.type === "draw") {
      applyDraw(next, normalizedEvent);
    } else if (normalizedEvent.type === "discard") {
      applyDiscard(next, normalizedEvent);
    } else if (normalizedEvent.type === "meld" || normalizedEvent.type === "kong") {
      applyMeld(next, normalizedEvent);
    } else if (normalizedEvent.type === "rule-change") {
      applyRuleChange(next, normalizedEvent);
    } else if (["image-input", "camera-input", "manual-edit"].includes(normalizedEvent.type)) {
      applyStateReplacement(next, normalizedEvent);
    } else if (normalizedEvent.type === "win" || normalizedEvent.type === "analysis") {
      // These events annotate the timeline and do not mutate the game state.
    }
  } catch (error) {
    errors.push(error.message);
  }

  const tableValidation = validateTableState(next.concealedHand, next.tableState);
  if (!tableValidation.isValid) errors.push(...tableValidation.errors);
  next.tableState = tableValidation.tableState ?? next.tableState;
  next.selfMelds = next.tableState.melds ?? next.selfMelds;

  return {
    ok: errors.length === 0,
    state: next,
    errors,
    warnings,
    beforeStateHash: hashSessionState(current),
    afterStateHash: hashSessionState(next),
  };
}

export function rebuildStateAtEvent(session, eventIndex = session?.events?.length ?? 0) {
  const normalized = normalizeSession(session);
  const limit = Math.max(0, Math.min(Number(eventIndex) || 0, normalized.events.length));
  let state = normalizeSessionState(normalized.initialState);
  const warnings = [];
  for (let index = 0; index < limit; index += 1) {
    const result = applySessionEvent(state, normalized.events[index]);
    warnings.push(...result.warnings);
    if (!result.ok) {
      return {
        ok: false,
        state,
        appliedEvents: index,
        failedIndex: index,
        errors: result.errors,
        warnings,
      };
    }
    state = result.state;
  }
  return {
    ok: true,
    state,
    appliedEvents: limit,
    failedIndex: null,
    errors: [],
    warnings,
  };
}

export function getCurrentSessionState(session) {
  return rebuildStateAtEvent(session, session?.events?.length ?? 0);
}

export function createReviewSnapshotFromSessionStep(session, eventIndex, options = {}) {
  const replay = rebuildStateAtEvent(session, eventIndex);
  if (!replay.ok) {
    return {
      ok: false,
      snapshot: null,
      errors: replay.errors,
    };
  }
  const normalized = normalizeSession(session);
  const title = options.title ?? `${normalized.title} #${eventIndex}`;
  const snapshot = createReviewSnapshot({
    concealedHand: replay.state.concealedHand,
    selfMelds: replay.state.selfMelds,
    tableState: replay.state.tableState,
    rulePackId: replay.state.rulePackId,
    ruleConfig: replay.state.ruleConfig,
    strategyResult: options.strategyResult ?? {},
    simulationResult: options.simulationResult ?? null,
    selectedMode: options.selectedMode,
    title,
    tags: [...(normalized.tags ?? []), "时间线"],
    note: options.note ?? normalized.note,
  });
  return { ok: true, snapshot, state: replay.state, errors: [] };
}

export function createTrainingQuestionFromSessionStep(session, eventIndex, options = {}) {
  const review = createReviewSnapshotFromSessionStep(session, eventIndex, options);
  if (!review.ok) {
    return { ok: false, question: null, errors: review.errors };
  }
  const question = createTrainingQuestionFromSnapshot(review.snapshot, {
    mode: options.mode ?? options.selectedMode,
    includeSimulation: true,
    allowMultipleAcceptedAnswers: true,
  });
  return {
    ok: !question.errors?.length,
    question,
    errors: question.errors ?? [],
  };
}

function applyDraw(state, event) {
  if (event.actor !== "self") {
    throw new Error("Only self draw events are replayed in v1.8.");
  }
  state.concealedHand = addTile(state.concealedHand, tileIdFromShort(event.tile));
}

function applyDiscard(state, event) {
  const tileId = tileIdFromShort(event.tile);
  if (event.actor === "self") {
    if (state.concealedHand[tileId] <= 0) {
      throw new Error(`Cannot discard ${event.tile}; it is not in concealed hand.`);
    }
    state.concealedHand = removeTile(state.concealedHand, tileId);
    state.tableState.myDiscards = [...(state.tableState.myDiscards ?? []), tileId];
    return;
  }
  const opponent = findOpponent(state.tableState, event.actor);
  opponent.discards = [...(opponent.discards ?? []), tileId];
}

function applyMeld(state, event) {
  const validation = validateMeld({ ...event.meld, owner: event.actor });
  if (!validation.isValid) throw new Error(validation.errors.join(" "));
  const meld = normalizeMeld({ ...validation.meld, owner: event.actor });
  if (event.actor === "self") {
    const tilesToRemove = event.tiles.length ? event.tiles.map(tileIdFromShort) : meld.tiles;
    for (const tileId of tilesToRemove) {
      if (state.concealedHand[tileId] <= 0) {
        throw new Error(`Cannot use ${tileShort(tileId)} for self meld; it is not in concealed hand.`);
      }
      state.concealedHand = removeTile(state.concealedHand, tileId);
    }
    state.selfMelds = [...state.selfMelds, meld];
    state.tableState.melds = [...(state.tableState.melds ?? []), meld];
    return;
  }
  const opponent = findOpponent(state.tableState, event.actor);
  opponent.melds = [...(opponent.melds ?? []), meld];
}

function applyRuleChange(state, event) {
  if (event.rulePackId) state.rulePackId = event.rulePackId;
  if (event.ruleConfig) state.ruleConfig = event.ruleConfig;
}

function applyStateReplacement(state, event) {
  const next = event.appliedState
    ? normalizeSessionState(event.appliedState)
    : normalizeSessionState({
        ...state,
        ...(event.nextStatePatch ?? {}),
      });
  state.concealedHand = next.concealedHand;
  state.selfMelds = next.selfMelds;
  state.tableState = next.tableState;
  state.rulePackId = next.rulePackId;
  state.ruleConfig = next.ruleConfig;
}

function findOpponent(tableState, actor) {
  const normalized = normalizeTableState(tableState ?? createEmptyTableState());
  const opponent = normalized.opponents.find((item) => item.id === actor);
  if (!opponent) throw new Error(`Unknown opponent actor: ${actor}`);
  tableState.opponents = normalized.opponents;
  tableState.melds = normalized.melds;
  tableState.myDiscards = normalized.myDiscards;
  tableState.visibleTiles = normalized.visibleTiles;
  tableState.remainingWallCount = normalized.remainingWallCount;
  return tableState.opponents.find((item) => item.id === actor);
}

function cloneState(state) {
  const normalized = normalizeSessionState(state);
  return {
    concealedHand: cloneCounts(normalized.concealedHand),
    selfMelds: clonePlain(normalized.selfMelds),
    tableState: clonePlain(normalized.tableState),
    rulePackId: normalized.rulePackId,
    ruleConfig: clonePlain(normalized.ruleConfig),
  };
}

function clonePlain(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}
