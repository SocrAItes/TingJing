import { countTiles, tileIdFromShort, tileShort } from "./tiles.mjs";
import { STRATEGY_LABELS, STRATEGY_MODES } from "./strategy.mjs";
import { normalizeDiscard } from "./review.mjs";

export const TRAINING_SCHEMA_VERSION = 1;

let trainingSequence = 0;

export function createTrainingQuestionFromSnapshot(snapshot, options = {}) {
  const mode = options.mode ?? snapshot?.analysis?.selectedMode ?? STRATEGY_MODES.BALANCED;
  const strategy = snapshot?.analysis?.strategyResult ?? {};
  const candidates = Array.isArray(strategy.candidates) ? strategy.candidates : [];
  const best =
    strategy.routes?.[mode]?.candidate ??
    strategy.routes?.[STRATEGY_MODES.BALANCED]?.candidate ??
    candidates[0] ??
    null;

  if (!best) {
    return {
      id: createId("training"),
      schemaVersion: TRAINING_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      sourceReviewId: snapshot?.id ?? null,
      prompt: "当前场景缺少候选弃牌，无法生成标准训练题。",
      difficulty: "hard",
      tags: ["数据不足"],
      state: clonePlain(snapshot?.state ?? {}),
      answer: {
        bestDiscard: null,
        acceptedDiscards: [],
        mode,
        explanation: "缺少系统候选弃牌数据。",
      },
      metrics: {},
      errors: ["缺少候选弃牌数据。"],
    };
  }

  const acceptedCandidates = selectAcceptedCandidates(candidates, best, mode, options);
  const simulationBest = getSimulationBest(strategy, snapshot);
  const difficulty = estimateDifficulty({ candidates, best, acceptedCandidates, simulationBest, mode });
  const modeLabel = STRATEGY_LABELS[mode] ?? "平衡路线";

  return {
    id: createId("training"),
    schemaVersion: TRAINING_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    sourceReviewId: snapshot?.id ?? null,
    prompt: `这手牌${modeLabel}应该打哪张？`,
    difficulty,
    tags: [...new Set([...(snapshot?.tags ?? []), modeLabel, difficulty])],
    state: {
      concealedHand: [...(snapshot?.state?.concealedHand ?? [])],
      selfMelds: clonePlain(snapshot?.state?.selfMelds ?? []),
      tableState: clonePlain(snapshot?.state?.tableState ?? {}),
      rulePackId: snapshot?.state?.rulePackId ?? null,
      ruleConfig: clonePlain(snapshot?.state?.ruleConfig ?? {}),
    },
    answer: {
      bestDiscard: tileShort(best.discardId),
      acceptedDiscards: acceptedCandidates.map((candidate) => tileShort(candidate.discardId)),
      mode,
      explanation: buildAnswerExplanation(best, modeLabel, simulationBest),
    },
    metrics: {
      shanten: best.shantenAfter,
      effectiveRemaining: best.actualRemainingCount,
      legalWaitRemaining: best.legalWaitRemaining,
      riskScore: best.riskScore,
      ev: best.simulation?.riskAdjustedValue ?? best.riskAdjustedValue ?? null,
    },
  };
}

export function gradeTrainingAnswer(question, selectedDiscard) {
  const selectedId = normalizeDiscard(selectedDiscard);
  const selectedShort = selectedId === null ? null : tileShort(selectedId);
  const concealed = question?.state?.concealedHand ?? [];
  if (!Array.isArray(concealed) || concealed.length !== 34) {
    return {
      isCorrect: false,
      score: 0,
      grade: "wrong",
      error: "训练题缺少有效暗手。",
      explanation: "这道题的数据不完整，无法判分。",
    };
  }
  if (selectedId === null || concealed[selectedId] <= 0) {
    return {
      isCorrect: false,
      score: 0,
      grade: "wrong",
      error: "选择的牌不在暗手中。",
      explanation: "答题选择必须来自当前暗手，不能选择不存在的牌或副露中的牌。",
    };
  }

  const best = question.answer?.bestDiscard ?? null;
  const accepted = question.answer?.acceptedDiscards ?? [];
  if (selectedShort === best) {
    return {
      isCorrect: true,
      score: 100,
      grade: "correct",
      explanation: `选择 ${selectedShort} 正确。${question.answer?.explanation ?? ""}`,
    };
  }
  if (accepted.includes(selectedShort)) {
    return {
      isCorrect: true,
      score: 82,
      grade: "acceptable",
      explanation: `选择 ${selectedShort} 可以接受，但最佳答案是 ${best}。${question.answer?.explanation ?? ""}`,
    };
  }
  return {
    isCorrect: false,
    score: 20,
    grade: "wrong",
    explanation: `选择 ${selectedShort} 不推荐。本题最佳答案是 ${best}；${question.answer?.explanation ?? "请优先比较向听、进张、合法听口和危险度。"}`,
  };
}

function selectAcceptedCandidates(candidates, best, mode, options) {
  if (!options.allowMultipleAcceptedAnswers) return [best];
  const bestScore = Number(best.routeScores?.[mode] ?? 0);
  const bestEv = Number(best.simulation?.riskAdjustedValue ?? best.riskAdjustedValue ?? NaN);
  return candidates
    .filter((candidate) => {
      if (candidate.discardId === best.discardId) return true;
      const scoreClose = bestScore - Number(candidate.routeScores?.[mode] ?? 0) <= 5;
      const ev = Number(candidate.simulation?.riskAdjustedValue ?? candidate.riskAdjustedValue ?? NaN);
      const evClose = Number.isFinite(bestEv) && Number.isFinite(ev) && bestEv - ev <= 0.03;
      return scoreClose || evClose;
    })
    .slice(0, 4);
}

function estimateDifficulty({ candidates, best, acceptedCandidates, simulationBest }) {
  const closeChoices = acceptedCandidates.length;
  const simulationConflict = simulationBest && simulationBest.discardId !== best.discardId;
  const risk = Number(best.riskScore ?? 0);
  if (simulationConflict || closeChoices >= 3 || risk >= 70) return "hard";
  if (closeChoices === 2 || candidates.length >= 6 || risk >= 45) return "medium";
  return "easy";
}

function getSimulationBest(strategy, snapshot) {
  const bestId =
    snapshot?.analysis?.simulationResult?.bestByRiskAdjustedValue ??
    strategy?.simulation?.bestByRiskAdjustedValue ??
    null;
  if (bestId === null) return null;
  return (strategy.candidates ?? []).find((candidate) => candidate.discardId === bestId) ?? null;
}

function buildAnswerExplanation(best, modeLabel, simulationBest) {
  const parts = [
    `${modeLabel}推荐打 ${best.discardLabel ?? tileShort(best.discardId)}，向听 ${best.shantenAfter}，实际进张 ${best.actualRemainingCount ?? 0} 张，合法听口剩余 ${best.legalWaitRemaining ?? 0} 张，危险度 ${best.riskScore ?? 0}。`,
  ];
  if (best.simulation) {
    parts.push(`模拟胡率 ${Math.round(best.simulation.winRate * 1000) / 10}%，风险修正 EV ${Number(best.simulation.riskAdjustedValue).toFixed(3)}。`);
  }
  if (simulationBest && simulationBest.discardId !== best.discardId) {
    parts.push(`模拟推荐为 ${simulationBest.discardLabel ?? tileShort(simulationBest.discardId)}，本题存在规则与模拟的取舍。`);
  }
  return parts.join("");
}

function createId(prefix) {
  trainingSequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${trainingSequence.toString(36)}`;
}

function clonePlain(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}
