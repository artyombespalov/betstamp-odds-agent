/** Stable Map-based group-by. */
export function groupBy<T, K>(items: readonly T[], key: (t: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const existing = map.get(k);
    // Spread + set to honor the project's no-mutation rule literally.
    // O(n) per group; n is small (≤80 records) so the cost is irrelevant.
    map.set(k, existing ? [...existing, item] : [item]);
  }
  return map;
}
