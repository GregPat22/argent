import { constants } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { effortLevels, type Effort, type LocalAgent } from "../domain.js";

export interface ModelChoice {
  id: string;
  label: string;
  efforts: readonly Effort[];
}

export type ModelCatalog = Record<
  LocalAgent,
  {
    models: ModelChoice[];
    icon?: string;
  }
>;

// These private CLI formats can change. They supply display hints only. Never
// expose paths, account metadata, prompts or arbitrary cache strings to the UI.
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
const list = (value: unknown) =>
  Array.isArray(value) ? value.map(object) : [];
const maxBytes = 2 * 1024 * 1024;
async function read(path: string) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxBytes) return {};
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(buffer);
    if (bytesRead !== stat.size) return {};
    return object(JSON.parse(buffer.toString("utf8", 0, bytesRead)));
  } finally {
    await file.close();
  }
}

function levels(options: unknown, key: string) {
  const values = list(options).map((row) => row[key]);
  return effortLevels.filter((level) => values.includes(level));
}

const fresh = (timestamp: number, now: number) =>
  timestamp <= now && now - timestamp < 86_400_000;

async function claude(directory: string, now: number) {
  // Don't mix accounts when the CLI has left several catalogs behind.
  const names = (await readdir(directory)).filter((name) =>
    /^[a-z0-9-]+-cc\.json$/i.test(name),
  );
  if (names.length !== 1) return [];
  const data = await read(join(directory, names[0]!));
  if (
    data.version !== 2 ||
    typeof data.fetchedAt !== "number" ||
    !fresh(data.fetchedAt, now)
  )
    return [];
  const catalog = object(data.catalog);
  if (catalog.surface !== "cc") return [];
  const models: ModelChoice[] = [];
  for (const row of list(object(catalog.config).models)) {
    if (row.section !== "main" || typeof row.id !== "string") continue;
    const match = /^claude-([a-z]{2,12})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(
      row.id,
    );
    if (!match || models.some((m) => m.id === row.id)) continue;
    const family = match[1]!;
    const label =
      family[0]!.toUpperCase() +
      family.slice(1) +
      " " +
      match[2] +
      (match[3] ? "." + match[3] : "");
    models.push({
      id: row.id,
      label,
      efforts: levels(object(row.thinking).effort_options, "id"),
    });
    if (models.length === 5) break;
  }
  return models;
}

async function codex(path: string, now: number) {
  const data = await read(path);
  if (
    typeof data.fetched_at !== "string" ||
    !fresh(Date.parse(data.fetched_at), now)
  )
    return [];
  const families = new Map<string, ModelChoice>();
  for (const row of list(data.models)) {
    if (row.visibility !== "list" || typeof row.slug !== "string") continue;
    const match = /^gpt-(\d{1,2}(?:\.\d{1,2})?)(?:-([a-z]{2,12}))?$/.exec(
      row.slug,
    );
    if (!match) continue;
    const family = match[2] ?? "";
    const previous = families.get(family);
    if (
      previous &&
      previous.id.localeCompare(row.slug, "en", { numeric: true }) >= 0
    )
      continue;
    const label =
      "GPT-" +
      match[1] +
      (family ? " " + family[0]!.toUpperCase() + family.slice(1) : "");
    families.set(family, {
      id: row.slug,
      label,
      efforts: levels(row.supported_reasoning_levels, "effort"),
    });
  }
  return [...families.values()].slice(0, 5);
}

export async function readModelCatalog(
  home: string,
  claudeHome = join(home, ".claude"),
  now = Date.now(),
): Promise<ModelCatalog> {
  const [anthropic, openai] = await Promise.all([
    claude(join(claudeHome, "cache", "model-catalog"), now).catch(() => []),
    codex(join(home, ".codex", "models_cache.json"), now).catch(() => []),
  ]);
  return { "claude-code": { models: anthropic }, codex: { models: openai } };
}
