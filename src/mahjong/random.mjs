export function createSeededRandom(seed = 1) {
  let state = normalizeSeed(seed);
  return function nextRandom() {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export function shuffleWithSeed(array, rng = createSeededRandom()) {
  const shuffled = [...array];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

export function sampleWithoutReplacement(pool, count, rng = createSeededRandom()) {
  const shuffled = shuffleWithSeed(pool, rng);
  return shuffled.slice(0, Math.max(0, Math.min(count, shuffled.length)));
}

function normalizeSeed(seed) {
  if (Number.isInteger(seed)) {
    return seed >>> 0;
  }
  const text = String(seed ?? 1);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
