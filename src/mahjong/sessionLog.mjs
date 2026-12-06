import { createStableStringify, simpleHash } from "./cache.mjs";
import { validateMeld } from "./melds.mjs";
import { DEFAULT_RULE_PACK_ID } from "./rulePacks.mjs";
import { DEFAULT_RULE_CONFIG, mergeRuleConfig } from "./strategy.mjs";
import { createEmptyTableState, normalizeTableState } from "./table.mjs";
import {
  assertTileId,
  cloneCounts,
  createEmptyCounts,
  tileIdFromShort,
  tileShort,
} from "./tiles.mjs";

export const SESSION_SCHEMA_VERSION = 1;
export const SESSION_EVENT_SCHEMA_VERSION = 1;
export const SESSION_STORAGE_KEY = "tingjing.sessions.v1";
export const SESSION_STORAGE_LIMIT = 50;

export const SESSION_EVENT_TYPES = Object.freeze([
  "draw",
  "discard",
  "meld",
  "kong",
  "win",
  "rule-change",
  "image-input",
  "camera-input",
  "manual-edit",
  "analysis",
]);

export const SESSION_ACTORS = Object.freeze(["self", "left", "opposite", "right"]);

let sessionSequence = 0;
let eventSequence = 0;
const stableStringify = createStableStringify();

export function createSession({ initialState = {}, title = "", note = "", tags = [] } = {}) {
  const createdAt = new Date().toISOString();
  const session = {
    id: createId("session"),
    schemaVersion: SESSION_SCHEMA_VERSION,
    createdAt,
    updatedAt: createdAt,
    title: String(title || "练习局").trim(),
    note: note ?? "",
    tags: normalizeTags(tags),
    initialState: normalizeSessionState(initialState),
    events: [],
    undoneEvents: [],
    summary: {
      eventCount: 0,
      decisionCount: 0,
      lastEventAt: "",
    },
  };
  return updateSessionSummary(session);
}

export function createSessionEvent(event = {}) {
  const createdAt = new Date().toISOString();
  const normalized = normalizeSessionEvent({
    id: event.id ?? createId("evt"),
    schemaVersion: SESSION_EVENT_SCHEMA_VERSION,
    createdAt: event.createdAt ?? createdAt,
    type: event.type,
    actor: event.actor ?? "self",
    tile: event.tile ?? null,
    tiles: event.tiles ?? [],
    meld: event.meld ?? null,
    beforeStateHash: event.beforeStateHash ?? "",
    afterStateHash: event.afterStateHash ?? "",
    userDecision: event.userDecision ?? null,
    analysisSnapshot: event.analysisSnapshot ?? null,
    appliedState: event.appliedState ?? event.nextState ?? null,
    nextStatePatch: event.nextStatePatch ?? null,
    rulePackId: event.rulePackId ?? null,
    ruleConfig: event.ruleConfig ?? null,
    note: event.note ?? "",
  });
  return normalized;
}

export function validateSessionEvent(event = {}) {
  const errors = [];
  let normalized;

  try {
    normalized = normalizeSessionEvent(event);
  } catch (error) {
    return { isValid: false, errors: [error.message], warnings: [], event: null };
  }

  if (normalized.schemaVersion !== SESSION_EVENT_SCHEMA_VERSION) {
    errors.push("Session event schemaVersion must be 1.");
  }
  if (!SESSION_EVENT_TYPES.includes(normalized.type)) {
    errors.push(`Unsupported session event type: ${normalized.type}`);
  }
  if (!SESSION_ACTORS.includes(normalized.actor)) {
    errors.push(`Unsupported session actor: ${normalized.actor}`);
  }
  if (["draw", "discard", "win"].includes(normalized.type) && normalized.tile === null) {
    errors.push(`${normalized.type} event requires a tile.`);
  }
  if (["meld", "kong"].includes(normalized.type)) {
    if (!normalized.meld) {
      errors.push(`${normalized.type} event requires a meld.`);
    } else {
      const meldValidation = validateMeld(normalized.meld);
      errors.push(...meldValidation.errors);
      if (normalized.type === "kong" && meldValidation.meld?.type !== "kong") {
        errors.push("kong event must contain a kong meld.");
      }
    }
  }
  if (["image-input", "camera-input", "manual-edit"].includes(normalized.type) && !normalized.appliedState && !normalized.nextStatePatch) {
    errors.push(`${normalized.type} event requires appliedState or nextStatePatch.`);
  }
  if (containsBinaryPayload(normalized)) {
    errors.push("Session event must not contain image base64, blob URLs, or binary image payloads.");
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings: [],
    event: normalized,
  };
}

export function appendSessionEvent(session, event) {
  const normalizedSession = normalizeSession(session);
  const validation = validateSessionEvent(event);
  if (!validation.isValid) {
    return { ok: false, errors: validation.errors, session: normalizedSession };
  }
  const updatedAt = new Date().toISOString();
  const next = updateSessionSummary({
    ...normalizedSession,
    updatedAt,
    events: [...normalizedSession.events, validation.event],
    undoneEvents: [],
  });
  return { ok: true, session: next, event: validation.event, errors: [] };
}

export function undoSessionEvent(session) {
  const normalized = normalizeSession(session);
  if (!normalized.events.length) {
    return { ok: false, session: normalized, errors: ["No session event to undo."] };
  }
  const lastEvent = normalized.events.at(-1);
  const next = updateSessionSummary({
    ...normalized,
    updatedAt: new Date().toISOString(),
    events: normalized.events.slice(0, -1),
    undoneEvents: [lastEvent, ...normalized.undoneEvents],
  });
  return { ok: true, session: next, event: lastEvent, errors: [] };
}

export function redoSessionEvent(session) {
  const normalized = normalizeSession(session);
  if (!normalized.undoneEvents.length) {
    return { ok: false, session: normalized, errors: ["No session event to redo."] };
  }
  const [event, ...rest] = normalized.undoneEvents;
  const next = updateSessionSummary({
    ...normalized,
    updatedAt: new Date().toISOString(),
    events: [...normalized.events, event],
    undoneEvents: rest,
  });
  return { ok: true, session: next, event, errors: [] };
}

export function normalizeSession(session = {}) {
  return updateSessionSummary({
    id: session.id ?? createId("session"),
    schemaVersion: Number(session.schemaVersion ?? SESSION_SCHEMA_VERSION),
    createdAt: session.createdAt ?? new Date().toISOString(),
    updatedAt: session.updatedAt ?? session.createdAt ?? new Date().toISOString(),
    title: String(session.title ?? "练习局"),
    note: session.note ?? "",
    tags: normalizeTags(session.tags ?? []),
    initialState: normalizeSessionState(session.initialState ?? {}),
    events: Array.isArray(session.events) ? session.events.map(normalizeSessionEvent) : [],
    undoneEvents: Array.isArray(session.undoneEvents) ? session.undoneEvents.map(normalizeSessionEvent) : [],
    summary: session.summary ?? {},
  });
}

export function normalizeSessionState(state = {}) {
  const tableState = normalizeTableState(state.tableState ?? {});
  const selfMelds = Array.isArray(state.selfMelds) ? clonePlain(state.selfMelds) : clonePlain(tableState.melds ?? []);
  tableState.melds = clonePlain(selfMelds);
  return {
    concealedHand: normalizeCounts(state.concealedHand),
    selfMelds,
    tableState,
    rulePackId: typeof state.rulePackId === "string" && state.rulePackId ? state.rulePackId : DEFAULT_RULE_PACK_ID,
    ruleConfig: mergeRuleConfig(state.ruleConfig ?? DEFAULT_RULE_CONFIG),
  };
}

export function normalizeSessionEvent(event = {}) {
  return {
    id: String(event.id ?? createId("evt")),
    schemaVersion: Number(event.schemaVersion ?? SESSION_EVENT_SCHEMA_VERSION),
    createdAt: event.createdAt ?? new Date().toISOString(),
    type: String(event.type ?? ""),
    actor: String(event.actor ?? "self"),
    tile: event.tile === null || event.tile === undefined || event.tile === "" ? null : tileShort(normalizeTileId(event.tile)),
    tiles: Array.isArray(event.tiles) ? event.tiles.map((tile) => tileShort(normalizeTileId(tile))) : [],
    meld: event.meld ? clonePlain(event.meld) : null,
    beforeStateHash: event.beforeStateHash ?? "",
    afterStateHash: event.afterStateHash ?? "",
    userDecision: clonePlain(event.userDecision ?? null),
    analysisSnapshot: clonePlain(event.analysisSnapshot ?? null),
    appliedState: event.appliedState ? normalizeSessionState(event.appliedState) : null,
    nextStatePatch: clonePlain(event.nextStatePatch ?? null),
    rulePackId: typeof event.rulePackId === "string" ? event.rulePackId : null,
    ruleConfig: event.ruleConfig ? mergeRuleConfig(event.ruleConfig) : null,
    note: event.note ?? "",
  };
}

export function hashSessionState(state) {
  return simpleHash(stableStringify(normalizeSessionState(state)));
}

export function sessionContainsForbiddenPayload(session) {
  return containsBinaryPayload(session);
}

export function saveSession(session, options = {}) {
  const validation = validateSession(session);
  if (!validation.isValid) {
    return { ok: false, error: validation.errors.join(" "), items: loadSessions(options) };
  }
  return saveSessionItem(validation.session, options);
}

export function loadSessions(options = {}) {
  const loaded = loadSessionCollection(options);
  return loaded.items;
}

export function loadSessionById(id, options = {}) {
  return loadSessions(options).find((session) => session.id === id) ?? null;
}

export function deleteSession(id, options = {}) {
  const loaded = loadSessionCollection(options);
  if (!loaded.ok) return { ok: false, error: loaded.error, items: [] };
  return writeSessionCollection(loaded.items.filter((session) => session.id !== id), options);
}

export function clearSessions(options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return { ok: false, error: "localStorage unavailable." };
  try {
    storage.removeItem(SESSION_STORAGE_KEY);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export function serializeSessions({ sessions = [] } = {}) {
  return JSON.stringify(
    {
      app: "TingJing",
      schemaVersion: SESSION_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      sessions: sessions.map(normalizeSession),
    },
    null,
    2,
  );
}

export function deserializeSessions(json) {
  let data;
  try {
    data = typeof json === "string" ? JSON.parse(json) : json;
  } catch (error) {
    return { ok: false, sessions: [], imported: 0, skipped: 0, errors: [`Session JSON parse failed: ${error.message}`] };
  }
  const errors = [];
  if (!data || data.app !== "TingJing") errors.push("Imported data is not a TingJing export.");
  if (data?.schemaVersion !== SESSION_SCHEMA_VERSION) errors.push("Session schemaVersion mismatch.");

  const incoming = Array.isArray(data?.sessions) ? data.sessions : [];
  const sessions = [];
  let skipped = 0;
  const seen = new Set();
  incoming.forEach((item) => {
    const validation = validateSession(item);
    if (!validation.isValid || seen.has(validation.session.id)) {
      skipped += 1;
      errors.push(...validation.errors);
      return;
    }
    seen.add(validation.session.id);
    sessions.push(validation.session);
  });

  return {
    ok: errors.length === 0 || sessions.length > 0,
    sessions,
    imported: sessions.length,
    skipped,
    errors,
  };
}

export function exportSessions(options = {}) {
  return serializeSessions({ sessions: loadSessions(options) });
}

export function importSessions(json, options = {}) {
  const parsed = deserializeSessions(json);
  if (!parsed.ok && parsed.sessions.length === 0) {
    return { ok: false, imported: 0, skipped: parsed.skipped, errors: parsed.errors, items: loadSessions(options) };
  }
  if (options.overwrite) clearSessions(options);
  const loaded = loadSessionCollection(options);
  if (!loaded.ok) return { ok: false, imported: 0, skipped: 0, errors: [loaded.error], items: [] };
  const existingIds = new Set(loaded.items.map((session) => session.id));
  const fresh = parsed.sessions.filter((session) => !existingIds.has(session.id));
  const skipped = parsed.skipped + (parsed.sessions.length - fresh.length);
  const write = writeSessionCollection(trimRecent([...fresh, ...loaded.items]), options);
  return {
    ok: write.ok,
    imported: fresh.length,
    skipped,
    errors: write.ok ? parsed.errors : [...parsed.errors, write.error],
    items: write.items,
  };
}

export function validateSession(session = {}) {
  const errors = [];
  let normalized;
  try {
    normalized = normalizeSession(session);
  } catch (error) {
    return { isValid: false, errors: [error.message], session: null };
  }
  if (!normalized.id) errors.push("Session id is required.");
  if (normalized.schemaVersion !== SESSION_SCHEMA_VERSION) errors.push("Session schemaVersion must be 1.");
  if (!normalized.initialState) errors.push("Session initialState is required.");
  if (containsBinaryPayload(normalized)) errors.push("Session must not contain image base64 or blob URLs.");
  normalized.events.forEach((event, index) => {
    const result = validateSessionEvent(event);
    if (!result.isValid) errors.push(`Event ${index}: ${result.errors.join(" ")}`);
  });
  return { isValid: errors.length === 0, errors, session: normalized };
}

function saveSessionItem(session, options = {}) {
  const loaded = loadSessionCollection(options);
  if (!loaded.ok) return { ok: false, error: loaded.error, items: [] };
  const withoutDuplicate = loaded.items.filter((item) => item.id !== session.id);
  return writeSessionCollection(trimRecent([session, ...withoutDuplicate]), options);
}

function loadSessionCollection(options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return { ok: false, items: [], error: "localStorage unavailable." };
  try {
    const raw = storage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return { ok: true, items: [] };
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed) ? parsed.map(normalizeSession).filter((session) => !containsBinaryPayload(session)) : [];
    return { ok: true, items };
  } catch (error) {
    return { ok: true, items: [], error: `Session storage is corrupted and was ignored: ${error.message}` };
  }
}

function writeSessionCollection(items, options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return { ok: false, error: "localStorage unavailable.", items: [] };
  try {
    const trimmed = trimRecent(items);
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(trimmed));
    return { ok: true, items: trimmed };
  } catch (error) {
    return { ok: false, error: error.message, items: [] };
  }
}

function trimRecent(items, limit = SESSION_STORAGE_LIMIT) {
  return [...items]
    .map(normalizeSession)
    .sort((left, right) => String(right.updatedAt ?? right.createdAt).localeCompare(String(left.updatedAt ?? left.createdAt)))
    .slice(0, limit);
}

function updateSessionSummary(session) {
  const decisionCount = session.events.filter((event) => event.type === "discard" && event.actor === "self").length;
  const lastEvent = session.events.at(-1);
  return {
    ...session,
    summary: {
      eventCount: session.events.length,
      decisionCount,
      lastEventAt: lastEvent?.createdAt ?? "",
    },
  };
}

function normalizeCounts(value) {
  if (Array.isArray(value) && value.length === 34 && value.every((count) => Number.isInteger(count) && count >= 0)) {
    return cloneCounts(value);
  }
  if (Array.isArray(value)) {
    const counts = createEmptyCounts();
    value.forEach((tile) => {
      const id = normalizeTileId(tile);
      counts[id] += 1;
    });
    return counts;
  }
  return createEmptyCounts();
}

function normalizeTileId(tile) {
  if (Number.isInteger(tile)) {
    assertTileId(tile);
    return tile;
  }
  if (typeof tile === "string") return tileIdFromShort(tile);
  if (tile && Number.isInteger(tile.id)) return normalizeTileId(tile.id);
  throw new RangeError(`Invalid tile: ${String(tile)}`);
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) return [...new Set(tags.map((tag) => String(tag).trim()).filter(Boolean))].slice(0, 12);
  return String(tags ?? "")
    .split(/[,\s，、]+/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 12);
}

function containsBinaryPayload(value, seen = new Set()) {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") {
    return value.startsWith("blob:") || value.includes("data:image") || value.includes(";base64,") || value.includes("base64");
  }
  if (typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  return Object.values(value).some((item) => containsBinaryPayload(item, seen));
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function clonePlain(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function createId(prefix) {
  const sequence = prefix === "evt" ? (eventSequence += 1) : (sessionSequence += 1);
  return `${prefix}-${Date.now().toString(36)}-${sequence.toString(36)}`;
}
