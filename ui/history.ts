export function mergeHistory<T extends { id: string; createdAt: number }>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const records = new Map(existing.map((item) => [item.id, item]));
  for (const item of incoming) records.set(item.id, item);
  return Array.from(records.values()).sort(
    (a, b) =>
      b.createdAt - a.createdAt || (a.id === b.id ? 0 : a.id < b.id ? 1 : -1),
  );
}

/**
 * The model and effort of a workspace's latest real message, or null when it
 * has none. Undefined fields are left out so "Default" stays a CLI default.
 */
export function latestRequest<Effort extends string>(
  runs: readonly {
    workspaceId: string;
    createdAt: number;
    simulation: boolean;
    model?: string | undefined;
    effort?: Effort | undefined;
  }[],
  workspaceId: string,
): { model?: string; effort?: Effort } | null {
  let latest: (typeof runs)[number] | undefined;
  for (const run of runs)
    if (
      run.workspaceId === workspaceId &&
      !run.simulation &&
      (!latest || run.createdAt > latest.createdAt)
    )
      latest = run;
  if (!latest) return null;
  return {
    ...(latest.model ? { model: latest.model } : {}),
    ...(latest.effort ? { effort: latest.effort } : {}),
  };
}
