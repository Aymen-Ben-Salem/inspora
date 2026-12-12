// Work an effect keeps for a grid's life: the inks it picked, the edges it found, the lines it laid. readGrid gives one
// grid per source and size, so a value kept on it is dropped with the picture, and a drag of a setting the work doesn't
// hang on draws again without it.

/** The values kept per grid, by key. */
export type Kept<T> = WeakMap<Uint8Array, Map<string, T>>;

/** The value kept on `grid` under `key`, made the first time it is asked for: the `most` last used are kept a grid. */
export function keptFor<T>(store: Kept<T>, grid: Uint8Array, key: string, make: () => T, most = 4): T {
  let byKey = store.get(grid);
  if (!byKey) store.set(grid, (byKey = new Map()));
  let value = byKey.get(key);
  if (value === undefined) value = make();
  else byKey.delete(key);
  byKey.set(key, value);
  if (byKey.size > most) byKey.delete(byKey.keys().next().value!);
  return value;
}

/**
 * keptFor for work made between checkpoints: the kept value at once, else `make`'s, kept once it is done. A layout
 * stopped at a checkpoint (a newer request, or Cancel) rejects and keeps nothing.
 */
export async function keptLaidOut<T>(store: Kept<T>, grid: Uint8Array, key: string, make: () => Promise<T>, most = 4): Promise<T> {
  const value = store.get(grid)?.get(key) ?? (await make());
  return keptFor(store, grid, key, () => value, most);
}
