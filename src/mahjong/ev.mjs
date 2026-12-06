export const defaultEvWeights = {
  fanWeight: 0.18,
  drawsPenalty: 0.03,
  riskPenalty: 0.004,
  highFanBonus: 0.08,
  legalWaitBonus: 0.02,
};

export function calculateExpectedValue(
  simulationResult,
  candidateStrategyData = {},
  weightsInput = {},
) {
  const weights = { ...defaultEvWeights, ...weightsInput };
  const winRate = boundedNumber(simulationResult?.winRate);
  const averageFanOnWin = Math.max(0, Number(simulationResult?.averageFanOnWin ?? 0));
  const averageDrawsToWin = Math.max(0, Number(simulationResult?.averageDrawsToWin ?? 0));
  const highFanWinRate = boundedNumber(simulationResult?.highFanWinRate);
  const legalWaitCount = Math.max(
    0,
    Number(candidateStrategyData?.legalWaitCount ?? simulationResult?.legalWaitCount ?? 0),
  );
  const riskScore = Math.max(
    0,
    Math.min(100, Number(candidateStrategyData?.riskScore ?? simulationResult?.riskScore ?? 0)),
  );

  const baseValue =
    winRate * (1 + averageFanOnWin * weights.fanWeight) -
    averageDrawsToWin * weights.drawsPenalty +
    highFanWinRate * weights.highFanBonus +
    legalWaitCount * weights.legalWaitBonus;
  const riskAdjustedValue = baseValue - riskScore * weights.riskPenalty;

  return {
    baseValue: roundMetric(baseValue),
    riskAdjustedValue: roundMetric(riskAdjustedValue),
    weights,
  };
}

export function roundMetric(value, digits = 4) {
  if (!Number.isFinite(value)) return 0;
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function boundedNumber(value) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}
