export function createStableStringify() {
  return function stableStringify(value) {
    if (value === null) return "null";
    if (value === undefined) return "undefined";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") {
      if (Number.isNaN(value)) return "NaN";
      if (value === Infinity) return "Infinity";
      if (value === -Infinity) return "-Infinity";
      return String(value);
    }
    if (typeof value === "string") return JSON.stringify(value);
    if (typeof value === "function") return "function";
    if (Array.isArray(value)) {
      return "[" + value.map((item) => stableStringify(item)).join(",") + "]";
    }
    if (typeof value === "object") {
      const keys = Object.keys(value).filter(
        (key) => value[key] !== undefined && typeof value[key] !== "function",
      );
      keys.sort();
      return "{" + keys.map((key) => JSON.stringify(key) + ":" + stableStringify(value[key])).join(",") + "}";
    }
    return String(value);
  };
}

export function simpleHash(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charCodeAt(i);
    hash = ((hash << 5) - hash + char) | 0;
  }
  return (hash >>> 0).toString(36);
}

export function createCacheKey(value) {
  return createStableStringify()(value);
}

export function createCache(config = {}) {
  const maxEntries = Math.max(1, Number(config.maxEntries) || 50);
  const store = new Map();
  let hits = 0;
  let misses = 0;

  return {
    get maxEntries() {
      return maxEntries;
    },
    get size() {
      return store.size;
    },
    get hits() {
      return hits;
    },
    get misses() {
      return misses;
    },
    get stats() {
      return { size: store.size, maxEntries, hits, misses };
    },
    has(key) {
      return store.has(key);
    },
    get(key) {
      if (!store.has(key)) {
        misses += 1;
        return undefined;
      }
      const entry = store.get(key);
      store.delete(key);
      store.set(key, entry);
      hits += 1;
      return entry.value;
    },
    set(key, value) {
      if (store.has(key)) {
        store.delete(key);
      } else if (store.size >= maxEntries) {
        const oldest = store.keys().next().value;
        store.delete(oldest);
      }
      store.set(key, { value, timestamp: Date.now() });
    },
    delete(key) {
      return store.delete(key);
    },
    clear() {
      store.clear();
      hits = 0;
      misses = 0;
    },
  };
}

export const defaultCacheConfig = {
  maxEntries: 50,
};
