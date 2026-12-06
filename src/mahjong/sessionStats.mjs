import { normalizeSession } from "./sessionLog.mjs";

export function analyzeSessionStats(session) {
  const normalized = normalizeSession(session);
  const events = normalized.events;
  const analysisEvents = events.filter((event) => event.type === "analysis" || event.analysisSnapshot);
  const discardEvents = events.filter((event) => event.type === "discard");
  const meldEvents = events.filter((event) => event.type === "meld" || event.type === "kong");
  const decisionEvents = events.filter((event) => event.type === "discard" && event.actor === "self");

  const riskValues = analysisEvents.map((event) => readMetric(event, ["riskScore", "recommendedRiskScore"])).filter(isFiniteNumber);
  const evValues = analysisEvents.map((event) => readMetric(event, ["ev", "riskAdjustedValue", "estimatedValue"])).filter(isFiniteNumber);
  const shantenValues = analysisEvents.map((event) => readMetric(event, ["shantenAfter", "shanten"])).filter(isFiniteNumber);
  const recommendationComparisons = decisionEvents
    .map((event) => {
      const selected = normalizeDiscardLabel(event.userDecision?.discard ?? event.tile);
      const recommended = normalizeDiscardLabel(event.analysisSnapshot?.recommendedDiscard ?? event.analysisSnapshot?.discard);
      if (!selected || !recommended) return null;
      return selected === recommended;
    })
    .filter((item) => item !== null);

  const modeUsage = {
    quickWin: 0,
    balanced: 0,
    bigHand: 0,
    defense: 0,
  };
  events.forEach((event) => {
    const mode = event.userDecision?.mode ?? event.analysisSnapshot?.selectedMode ?? event.analysisSnapshot?.mode;
    if (Object.prototype.hasOwnProperty.call(modeUsage, mode)) modeUsage[mode] += 1;
  });

  const warnings = [];
  if (!analysisEvents.length) warnings.push("记录当前分析事件后，统计面板会显示风险、EV 和向听趋势。");
  if (!recommendationComparisons.length) warnings.push("记录实际打牌与系统推荐后，才能计算推荐一致率。");

  return {
    eventCount: events.length,
    decisionCount: decisionEvents.length,
    discardCount: discardEvents.length,
    meldCount: meldEvents.length,
    averageRiskScore: average(riskValues),
    averageEv: average(evValues),
    recommendationMatchRate: recommendationComparisons.length
      ? recommendationComparisons.filter(Boolean).length / recommendationComparisons.length
      : null,
    modeUsage,
    riskTrend: buildTrend(analysisEvents, ["riskScore", "recommendedRiskScore"]),
    shantenTrend: buildTrend(analysisEvents, ["shantenAfter", "shanten"]),
    evTrend: buildTrend(analysisEvents, ["ev", "riskAdjustedValue", "estimatedValue"]),
    warnings,
  };
}

function buildTrend(events, keys) {
  return events
    .map((event, index) => {
      const value = readMetric(event, keys);
      return isFiniteNumber(value)
        ? {
            eventIndex: index,
            value,
            createdAt: event.createdAt,
          }
        : null;
    })
    .filter(Boolean);
}

function readMetric(event, keys) {
  const sources = [
    event.analysisSnapshot,
    event.analysisSnapshot?.recommendedCandidate,
    event.analysisSnapshot?.candidate,
    event.userDecision,
  ];
  for (const source of sources) {
    if (!source) continue;
    for (const key of keys) {
      if (isFiniteNumber(source[key])) return Number(source[key]);
    }
  }
  return null;
}

function average(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function isFiniteNumber(value) {
  return Number.isFinite(Number(value));
}

function normalizeDiscardLabel(value) {
  if (value === null || value === undefined) return null;
  return String(value);
}
