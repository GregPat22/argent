import { createHash } from "node:crypto";
import { DomainError } from "./domain.js";
import { jsonObject, object as isJsonObject } from "./judging-content.js";
import { readAtBase, type DirectoryIdentity } from "./base-commit.js";
import type { Store } from "./store.js";

export const COMMAND_CONFIG_PATH = "argent.json";
export const COMMAND_CONFIG_POLICY = "argent-local-commands-v1";
export const COMMAND_CONFIG_LIMITS = Object.freeze({
  bytes: 64 << 10,
  arguments: 64,
  argumentBytes: 4 << 10,
  timeoutMs: 10000,
});
const ACTIONS = ["setup", "run", "test"] as const;
type Action = (typeof ACTIONS)[number];
type Command = Readonly<{ argv: readonly string[] }>;
export type LocalCommandConfig = Readonly<{
  version: 1;
  commands: Readonly<Partial<Record<Action, Command>>>;
}>;
type FileDescriptor = Readonly<{
  kind: "local-command-config";
  config: LocalCommandConfig;
  source: Readonly<{
    path: typeof COMMAND_CONFIG_PATH;
    baseSha: string;
    blobId: string;
    sha256: string;
  }>;
  approvalCandidate: Readonly<{ identity: string; policyVersion: string }>;
}>;
export const COMMAND_SUGGESTION_POLICY = "argent-npm-suggestion-v1";
const NPM_INPUTS = Object.freeze([
  "package.json",
  "package-lock.json",
] as const);
type SuggestedDescriptor = Readonly<{
  kind: "local-command-suggestion";
  config: LocalCommandConfig;
  source: Readonly<{
    baseSha: string;
    rule: "npm";
    version: 1;
    inputs: typeof NPM_INPUTS;
  }>;
  approvalCandidate: Readonly<{ identity: string; policyVersion: string }>;
}>;
export type LocalCommandConfigDescriptor = FileDescriptor | SuggestedDescriptor;

const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const invalid = () =>
  new DomainError(409, "Invalid local command configuration");
const unsafe = () =>
  new DomainError(
    409,
    "Local command configuration source is unsafe or changed",
  );
const limit = () =>
  new DomainError(413, "Local command configuration exceeds limits");
const decode = (bytes: Buffer) =>
  new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(bytes);

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw invalid();
  return value as Record<string, unknown>;
}

/** Pure schema validation. Never converts values to strings or executes argv. */
export function parseLocalCommandConfig(bytes: Buffer): LocalCommandConfig {
  if (bytes.length > COMMAND_CONFIG_LIMITS.bytes) throw limit();
  let value: Record<string, unknown>;
  try {
    value = object(JSON.parse(decode(bytes)) as unknown);
  } catch {
    throw invalid();
  }
  if (
    value.version !== 1 ||
    Object.keys(value).length !== 2 ||
    !Object.hasOwn(value, "version") ||
    !Object.hasOwn(value, "commands")
  )
    throw invalid();
  const supplied = object(value.commands);
  if (
    Object.keys(supplied).length === 0 ||
    Object.keys(supplied).some(
      (name) => !ACTIONS.some((action) => action === name),
    )
  )
    throw invalid();
  const commands: Partial<Record<Action, Command>> = {};
  for (const action of ACTIONS) {
    if (!Object.hasOwn(supplied, action)) continue;
    const command = object(supplied[action]);
    if (
      Object.keys(command).length !== 1 ||
      !Object.hasOwn(command, "argv") ||
      !Array.isArray(command.argv) ||
      command.argv.length === 0
    )
      throw invalid();
    if (command.argv.length > COMMAND_CONFIG_LIMITS.arguments) throw limit();
    const argv: string[] = [];
    for (const argument of command.argv as unknown[]) {
      if (
        typeof argument !== "string" ||
        argument.includes("\0") ||
        // JSON permits escaped lone surrogates; UTF-8 encoding would silently
        // replace them and change the argument a later process receives.
        /[\uD800-\uDFFF]/u.test(argument)
      )
        throw invalid();
      if (Buffer.byteLength(argument) > COMMAND_CONFIG_LIMITS.argumentBytes)
        throw limit();
      argv.push(argument);
    }
    if (!argv[0]!.trim()) throw invalid();
    commands[action] = Object.freeze({ argv: Object.freeze(argv) });
  }
  return Object.freeze({ version: 1, commands: Object.freeze(commands) });
}

const NPM_CONFIG = parseLocalCommandConfig(
  Buffer.from(
    JSON.stringify({
      version: 1,
      commands: {
        setup: { argv: ["npm", "ci"] },
        test: { argv: ["npm", "test"] },
      },
    }),
  ),
);

function hasNpmTestScript(bytes: Buffer): boolean {
  const manifest = jsonObject(bytes);
  if (!manifest)
    throw new DomainError(
      409,
      "Cannot read package.json for suggested commands",
    );
  const scripts = manifest.scripts;
  if (
    !Object.hasOwn(manifest, "scripts") ||
    !isJsonObject(scripts) ||
    !Object.hasOwn(scripts, "test")
  )
    return false;
  return typeof scripts.test === "string" && scripts.test.trim().length > 0;
}

/** Versioned identity for review, not an approval or permission to execute. */
export function commandConfigCandidateIdentity(
  repository: Readonly<DirectoryIdentity>,
  contentSha256: string,
  policyVersion: string,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "argent-command-config-approval-v1",
        repository.path,
        repository.device,
        repository.inode,
        contentSha256,
        policyVersion,
      ]),
    )
    .digest("hex");
}

function fields(value: unknown, keys: string[]) {
  const row = object(value);
  if (
    Object.keys(row).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(row, key))
  )
    throw invalid();
  return row;
}

function digest(value: unknown, pattern: RegExp) {
  if (typeof value !== "string" || pattern.exec(value)?.[0] !== value)
    throw invalid();
  return value;
}

/** Rebuild the same closed schema at the persistence and desktop boundaries. */
export function parseCommandDescriptor(
  value: unknown,
): LocalCommandConfigDescriptor {
  const row = fields(value, ["kind", "config", "source", "approvalCandidate"]);
  const candidate = fields(row.approvalCandidate, [
    "identity",
    "policyVersion",
  ]);
  const identity = digest(candidate.identity, /^[a-f0-9]{64}$/);
  const config = parseLocalCommandConfig(
    Buffer.from(JSON.stringify(row.config)),
  );
  if (row.kind === "local-command-suggestion") {
    const source = fields(row.source, ["baseSha", "rule", "version", "inputs"]);
    if (
      candidate.policyVersion !== COMMAND_SUGGESTION_POLICY ||
      source.rule !== "npm" ||
      source.version !== 1 ||
      JSON.stringify(source.inputs) !== JSON.stringify(NPM_INPUTS) ||
      JSON.stringify(config) !== JSON.stringify(NPM_CONFIG)
    )
      throw invalid();
    return npmDescriptor(digest(source.baseSha, SHA), identity);
  }
  const source = fields(row.source, ["path", "baseSha", "blobId", "sha256"]);
  const baseSha = digest(source.baseSha, SHA);
  const blobId = digest(source.blobId, SHA);
  if (
    row.kind !== "local-command-config" ||
    candidate.policyVersion !== COMMAND_CONFIG_POLICY ||
    source.path !== COMMAND_CONFIG_PATH ||
    blobId.length !== baseSha.length
  )
    throw invalid();
  return Object.freeze({
    kind: "local-command-config",
    config,
    source: Object.freeze({
      path: COMMAND_CONFIG_PATH,
      baseSha,
      blobId,
      sha256: digest(source.sha256, /^[a-f0-9]{64}$/),
    }),
    approvalCandidate: Object.freeze({
      identity,
      policyVersion: COMMAND_CONFIG_POLICY,
    }),
  });
}

function npmDescriptor(baseSha: string, identity: string): SuggestedDescriptor {
  return Object.freeze({
    kind: "local-command-suggestion",
    config: NPM_CONFIG,
    source: Object.freeze({
      baseSha,
      rule: "npm",
      version: 1,
      inputs: NPM_INPUTS,
    }),
    approvalCandidate: Object.freeze({
      identity,
      policyVersion: COMMAND_SUGGESTION_POLICY,
    }),
  });
}

/** A fresh base may reuse the same approved source and commands in its repository. */
export function sameCommandApproval(
  left: LocalCommandConfigDescriptor,
  right: LocalCommandConfigDescriptor,
): boolean {
  if (
    left.approvalCandidate.identity !== right.approvalCandidate.identity ||
    left.approvalCandidate.policyVersion !==
      right.approvalCandidate.policyVersion ||
    JSON.stringify(left.config) !== JSON.stringify(right.config)
  )
    return false;
  if (left.kind === "local-command-suggestion") return right.kind === left.kind;
  return (
    right.kind === left.kind &&
    left.source.blobId === right.source.blobId &&
    left.source.sha256 === right.source.sha256
  );
}

/** Resolve the fixed config or npm markers at the stored workspace base. */
export async function readLocalCommandConfig(
  store: Store,
  worktreeRoot: string,
  workspaceId: string,
  requestedSignal?: AbortSignal,
): Promise<LocalCommandConfigDescriptor | null> {
  return readAtBase(
    store,
    worktreeRoot,
    workspaceId,
    {
      textBytes: COMMAND_CONFIG_LIMITS.bytes,
      timeoutMs: COMMAND_CONFIG_LIMITS.timeoutMs,
      timedOut: () =>
        new DomainError(408, "Local command configuration read timed out"),
      unsafe,
    },
    async (base) => {
      const entryAtBase = async (path: string): Promise<string | null> => {
        const entry = await base.entry(path);
        if (!entry) return null;
        if (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode))
          throw unsafe();
        return entry.oid;
      };
      const readBlob = (blobId: string) =>
        base.blob(blobId, COMMAND_CONFIG_LIMITS.bytes, limit);
      const blobId = await entryAtBase(COMMAND_CONFIG_PATH);
      if (blobId) {
        const bytes = await readBlob(blobId);
        const config = parseLocalCommandConfig(bytes);
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        return Object.freeze({
          kind: "local-command-config",
          config,
          source: Object.freeze({
            path: COMMAND_CONFIG_PATH,
            baseSha: base.baseSha,
            blobId,
            sha256,
          }),
          approvalCandidate: Object.freeze({
            identity: commandConfigCandidateIdentity(
              base.repository,
              sha256,
              COMMAND_CONFIG_POLICY,
            ),
            policyVersion: COMMAND_CONFIG_POLICY,
          }),
        }) satisfies LocalCommandConfigDescriptor;
      }
      const lockId = await entryAtBase("package-lock.json");
      const manifestId = lockId && (await entryAtBase("package.json"));
      if (!lockId || !manifestId) return null;
      if ((await base.objectType(lockId)) !== "blob") throw unsafe();
      const bytes = await readBlob(manifestId);
      if (!hasNpmTestScript(bytes)) return null;
      const commandDigest = createHash("sha256")
        .update(JSON.stringify(["npm", 1, NPM_CONFIG.commands]))
        .digest("hex");
      return npmDescriptor(
        base.baseSha,
        commandConfigCandidateIdentity(
          base.repository,
          commandDigest,
          COMMAND_SUGGESTION_POLICY,
        ),
      );
    },
    requestedSignal,
  );
}
