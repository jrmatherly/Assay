/** Best for me's next offset: the server leaves hidden jobs out, so count only the jobs still shown. */
export function bestForMeOffset(loaded: { id: number }[], hidden: ReadonlySet<number>): number {
  return loaded.filter((j) => !hidden.has(j.id)).length;
}

/** "Load more" for a list whose order can change between pages: skip jobs already shown. */
export function appendUnique<T extends { id: number }>(shown: T[], next: T[]): T[] {
  const seen = new Set(shown.map((j) => j.id));
  return [...shown, ...next.filter((j) => !seen.has(j.id))];
}
