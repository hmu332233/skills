import { registration, views } from "./views.js";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { installSkills, resolveSource, type SkillSource } from "skills";

export type ExternalSkill = {
  /** `owner/repo` for GitHub, otherwise a git URL. */
  source: string;
  /** Skill folder relative to the source repository root. */
  path: string;
  /** Branch or tag to follow. Default branch when absent. */
  ref?: string;
  /** Only the user invokes it: no model or implicit invocation. */
  manual?: boolean;
};

export type Manifest = { sources?: Record<string, { prefix: string }>; skills: Record<string, ExternalSkill> };
export type Lock = Record<string, { commit: string }>;

export const manifestPath = (root: string) => join(root, "skills.json");
export const lockPath = (root: string) => join(root, "skills.lock.json");
const storeDir = (root: string) => join(root, ".store");
/** Only the files that differ from upstream. Its existence makes a skill custom. */
export const overlayDir = (root: string, name: string) => join(root, "skills/custom", name);
/** Stable path links point at; rebuilt from the locked snapshot (+ overlay). */
export const skillDir = (root: string, name: string) => join(storeDir(root), "skills", name);
const isCustom = (root: string, name: string) => existsSync(overlayDir(root, name));

function tempDir(root: string, prefix: string): string {
  mkdirSync(join(storeDir(root), "tmp"), { recursive: true });
  return mkdtempSync(join(storeDir(root), "tmp", `${prefix}-`));
}

function readJson<T>(path: string, fallback: T): T {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : fallback;
}

function writeJson(path: string, value: unknown): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, path);
}

function sortKeys<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).sort(([a], [b]) => a.localeCompare(b))
  );
}

export const readManifest = (root: string) =>
  readJson<Manifest>(manifestPath(root), { skills: {} });
export const readLock = (root: string) => readJson<Lock>(lockPath(root), {});

export function writeManifest(root: string, manifest: Manifest): void {
  writeJson(manifestPath(root), { ...manifest, skills: sortKeys(manifest.skills) });
}

export function writeLock(root: string, lock: Lock): void {
  writeJson(lockPath(root), sortKeys(lock));
}

function storeKey(source: string): string {
  return source
    .replace(/^[a-z+]+:\/\//, "")
    .replace(/\.git$/, "")
    .replace(/[^\w.-]+/g, "__");
}

export function snapshotDir(
  root: string,
  name: string,
  skill: ExternalSkill,
  commit: string
): string {
  return join(storeDir(root), "src", storeKey(skill.source), commit, name);
}

function manifestSource(source: SkillSource): string {
  const { type, url } = source.source;
  return type === "github"
    ? url.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "")
    : url;
}

const quiet = { telemetry: false, config: { telemetry: false } } as const;

/** SHA that `ref` (default branch when absent) points at on the remote. */
function lsRemote(url: string, ref: string | undefined): string {
  const out = spawnSync("git", ["ls-remote", url, ref ?? "HEAD"], { encoding: "utf8" });
  const lines = out.stdout.trim().split("\n").filter(Boolean);
  const line = lines.find((l) => l.endsWith("^{}")) ?? lines[0];
  if (out.status !== 0 || !line) throw new Error(`${url}: cannot resolve ${ref ?? "HEAD"}`);
  return line.split("\t")[0];
}

/**
 * Fetch a source with a known commit. Without a ref, `skills` may read a
 * GitHub repo through a snapshot path that has no commit; pin the default
 * branch's SHA and fetch again in that case.
 */
async function withSource<T>(
  input: string,
  ref: string | undefined,
  fn: (source: SkillSource, commit: string) => Promise<T>
): Promise<T> {
  let source = await resolveSource(input, { ref, ...quiet });
  if (!source.source.commit) {
    const sha = lsRemote(source.source.url, ref);
    await source.dispose();
    source = await resolveSource(input, { ref: sha, ...quiet });
  }
  try {
    const commit = source.source.commit;
    if (!commit) throw new Error(`${input}: could not determine commit`);
    return await fn(source, commit);
  } finally {
    await source.dispose();
  }
}

/** Copy one skill out of a fetched source into its immutable snapshot dir. */
async function extract(
  root: string,
  source: SkillSource,
  name: string,
  skill: ExternalSkill,
  commit: string
): Promise<void> {
  const dest = snapshotDir(root, name, skill, commit);
  if (existsSync(dest)) return;

  const info = source.skills.find((s) => (s.path ?? ".") === skill.path);
  if (!info) {
    const shadow = source.skills.find((s) => s.duplicates?.includes(skill.path));
    throw new Error(
      shadow
        ? `${name}: "${skill.path}" declares the same name as "${shadow.path}", which skills installs instead`
        : `${name}: no skill at "${skill.path}" in ${skill.source}@${commit}`
    );
  }

  const staging = tempDir(root, name);
  try {
    const result = await installSkills(source, {
      cwd: staging,
      skills: [info.name],
      agents: ["universal"],
      mode: "copy",
      lockfile: false,
      duplicates: "first",
      ...quiet,
    });
    if (result.failed.length > 0 || result.installed.length !== 1) {
      throw new Error(
        `${name}: install failed: ${result.failed.map((f) => f.message).join("; ")}`
      );
    }

    mkdirSync(dirname(dest), { recursive: true });
    renameSync(result.installed[0].path, dest);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export type SyncResult = { fetched: string[]; unchanged: string[] };
/** `source` is the one that just finished; absent on the first step, before any finish. */
export type FetchStep = { done: number; total: number; source?: string };

/**
 * Run `fn` for every source group at once and return the results in group
 * order. Every group finishes before the first error is thrown.
 */
async function eachSource<T>(
  groups: Map<string, string[]>,
  onFetch: ((step: FetchStep) => void) | undefined,
  fn: (input: string, ref: string | undefined, names: string[]) => Promise<T>
): Promise<T[]> {
  const total = groups.size;
  let done = 0;
  if (total > 0) onFetch?.({ done, total });
  const settled = await Promise.allSettled(
    [...groups].map(async ([key, names]) => {
      const [input, ref] = JSON.parse(key) as [string, string | null];
      try {
        return await fn(input, ref ?? undefined, names);
      } finally {
        onFetch?.({ done: ++done, total, source: input });
      }
    })
  );
  const failure = settled.find((s) => s.status === "rejected");
  if (failure) throw failure.reason;
  return settled.map((s) => (s as PromiseFulfilledResult<T>).value);
}

/**
 * Make `.store` hold a snapshot of every manifest skill at its locked commit.
 * Skills without a lock entry are resolved from their ref and get one.
 */
export async function sync(
  root: string,
  onFetch?: (step: FetchStep) => void
): Promise<SyncResult> {
  const { skills } = readManifest(root);
  const lock = readLock(root);
  const result: SyncResult = { fetched: [], unchanged: [] };

  const groups = new Map<string, string[]>();
  for (const [name, skill] of Object.entries(skills)) {
    const commit = lock[name]?.commit;
    if (commit && existsSync(snapshotDir(root, name, skill, commit))) {
      result.unchanged.push(name);
      continue;
    }
    const key = JSON.stringify([skill.source, commit ?? skill.ref ?? null]);
    groups.set(key, [...(groups.get(key) ?? []), name]);
  }

  const fetched = await eachSource(groups, onFetch, (input, ref, names) =>
    withSource(input, ref, async (source, commit) => {
      for (const name of names) await extract(root, source, name, skills[name], commit);
      return { names, commit };
    })
  );
  for (const { names, commit } of fetched) {
    for (const name of names) {
      lock[name] = { commit };
      result.fetched.push(name);
    }
  }

  for (const name of Object.keys(lock)) {
    if (!(name in skills)) delete lock[name];
  }
  materialize(root, lock, readManifest(root), "lock");
  return result;
}

const MANUAL_FLAG = "disable-model-invocation: true";

/**
 * Turn off model invocation in a built skill: the SKILL.md frontmatter flag
 * and the Codex `agents/openai.yaml` policy. Overlay files (symlinks) are the
 * user's to edit and are left alone.
 */
function applyManual(dir: string, name: string): void {
  const skillMd = join(dir, "SKILL.md");
  if (!lstatSync(skillMd).isSymbolicLink()) {
    const text = readFileSync(skillMd, "utf8");
    const end = text.startsWith("---\n") ? text.indexOf("\n---", 3) : -1;
    if (end === -1) throw new Error(`${name}: SKILL.md has no frontmatter`);
    const front = text.slice(0, end + 1);
    const next = /^disable-model-invocation:.*$/m.test(front)
      ? front.replace(/^disable-model-invocation:.*$/m, MANUAL_FLAG)
      : `${front}${MANUAL_FLAG}\n`;
    writeFileSync(skillMd, next + text.slice(end + 1));
  }

  const yaml = join(dir, "agents/openai.yaml");
  if (!existsSync(yaml)) {
    mkdirSync(dirname(yaml), { recursive: true });
    writeFileSync(
      yaml,
      `interface:\n  display_name: "${name}"\npolicy:\n  allow_implicit_invocation: false\n`
    );
  } else if (!lstatSync(yaml).isSymbolicLink()) {
    const text = readFileSync(yaml, "utf8");
    writeFileSync(
      yaml,
      /^\s*allow_implicit_invocation:.*$/m.test(text)
        ? text.replace(/^(\s*)allow_implicit_invocation:.*$/m, "$1allow_implicit_invocation: false")
        : /^policy:\s*$/m.test(text)
          ? text.replace(/^policy:\s*$/m, "policy:\n  allow_implicit_invocation: false")
          : `${text.replace(/\n?$/, "\n")}policy:\n  allow_implicit_invocation: false\n`
    );
  }
}

/**
 * Rebuild `.store/skills/<name>` for every manifest skill. A plain external
 * skill is a symlink to its locked snapshot. Otherwise it is a copy of the
 * snapshot with each overlay file replaced by a symlink into
 * `skills/custom/<name>` (so overlay edits are live), then `applyManual`.
 */
export function materialize(
  root: string,
  lock = readLock(root),
  manifest = readManifest(root),
  persist?: "both" | "lock"
): void {
  const staging = tempDir(root, "catalog");
  const { skills } = manifest;
  const dir = join(staging, "skills");
  mkdirSync(dir);
  mkdirSync(join(staging, "views"));
  try {
    for (const [name, skill] of Object.entries(skills)) {
      const commit = lock[name]?.commit;
      const snapshot = commit && snapshotDir(root, name, skill, commit);
      if (!snapshot || !existsSync(snapshot)) continue;

      const built = join(dir, name);
      if (isCustom(root, name) || skill.manual) {
        cpSync(snapshot, built, { recursive: true });
        for (const file of isCustom(root, name) ? listFiles(overlayDir(root, name)) : []) {
          rmSync(join(built, file), { force: true });
          mkdirSync(dirname(join(built, file)), { recursive: true });
          symlinkSync(join(overlayDir(root, name), file), join(built, file));
        }
        if (skill.manual) applyManual(built, name);
      } else {
        symlinkSync(snapshot, built, "dir");
      }
    }
    views(root, staging, manifest, true);
    const parts = ["skills", "views"];
    if (persist === "both") {
      writeManifest(staging, manifest);
      parts.push("skills.json");
    }
    if (persist) {
      writeLock(staging, lock);
      parts.push("skills.lock.json");
    }
    const undo: (() => void)[] = [];
    try {
      for (const part of parts) {
        const live = join(part.endsWith(".json") ? root : storeDir(root), part);
        const backup = join(staging, "old-" + part);
        if (existsSync(live)) {
          renameSync(live, backup);
          undo.push(() => renameSync(backup, live));
        }
        renameSync(join(staging, part), live);
        undo.push(() => renameSync(live, join(staging, part)));
      }
    } catch (error) {
      for (const restore of undo.reverse()) restore();
      throw error;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function verify(root: string) {
  return views(root, storeDir(root), readManifest(root));
}

function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

/** `A`/`M`/`D` per file between two snapshot dirs. */
export function diffSnapshots(from: string, to: string): string[] {
  const before = new Set(listFiles(from));
  const after = new Set(listFiles(to));
  const changes: string[] = [];
  for (const file of [...new Set([...before, ...after])].sort()) {
    if (!before.has(file)) changes.push(`A ${file}`);
    else if (!after.has(file)) changes.push(`D ${file}`);
    else if (!readFileSync(join(from, file)).equals(readFileSync(join(to, file))))
      changes.push(`M ${file}`);
  }
  return changes;
}

export type PendingUpdate = {
  name: string;
  from?: string;
  to: string;
  /** Snapshot of `from`, when it is in `.store` to compare against. */
  fromDir?: string;
  toDir: string;
  changes?: string[];
  /** Overlay files that upstream also changed; applying merges them. */
  merges?: string[];
};

const sameFile = (a: string, b: string) =>
  existsSync(a) === existsSync(b) &&
  (!existsSync(a) || readFileSync(a).equals(readFileSync(b)));

/** Overlay files whose upstream version differs between two snapshots. */
function overlayFilesChanged(root: string, name: string, fromDir: string, toDir: string) {
  return isCustom(root, name)
    ? listFiles(overlayDir(root, name)).filter(
        (file) => !sameFile(join(fromDir, file), join(toDir, file))
      )
    : [];
}

export type UpdateCheck = {
  pending: PendingUpdate[];
  current: string[];
  failed: { name: string; error: string }[];
};

/**
 * Fetch the latest commit of each skill's ref into `.store` without touching
 * the lock, so the caller can review the change before `applyUpdates`.
 */
export async function checkUpdates(
  root: string,
  names?: string[],
  onFetch?: (step: FetchStep) => void
): Promise<UpdateCheck> {
  const { skills } = readManifest(root);
  const lock = readLock(root);
  const selected = names ?? Object.keys(skills);
  const unknown = selected.filter((name) => !(name in skills));
  if (unknown.length > 0) throw new Error(`Not in skills.json: ${unknown.join(", ")}`);

  const groups = new Map<string, string[]>();
  for (const name of selected) {
    const key = JSON.stringify([skills[name].source, skills[name].ref ?? null]);
    groups.set(key, [...(groups.get(key) ?? []), name]);
  }

  const parts = await eachSource(groups, onFetch, async (input, ref, group) => {
    const result: UpdateCheck = { pending: [], current: [], failed: [] };
    try {
      await withSource(input, ref, async (source, to) => {
        for (const name of group) {
          const from = lock[name]?.commit;
          if (from === to) {
            result.current.push(name);
            continue;
          }
          try {
            await extract(root, source, name, skills[name], to);
          } catch (err: unknown) {
            result.failed.push({ name, error: (err as Error).message });
            continue;
          }
          const fromDir = from && snapshotDir(root, name, skills[name], from);
          const toDir = snapshotDir(root, name, skills[name], to);
          result.pending.push(
            fromDir && existsSync(fromDir)
              ? {
                  name,
                  from,
                  to,
                  fromDir,
                  toDir,
                  changes: diffSnapshots(fromDir, toDir),
                  merges: overlayFilesChanged(root, name, fromDir, toDir),
                }
              : { name, from, to, toDir }
          );
        }
      });
    } catch (err: unknown) {
      for (const name of group) result.failed.push({ name, error: (err as Error).message });
    }
    return result;
  });

  return {
    pending: parts.flatMap((part) => part.pending),
    current: parts.flatMap((part) => part.current),
    failed: parts.flatMap((part) => part.failed),
  };
}

export type ApplyResult = {
  applied: string[];
  /** Overlay files left with conflict markers. Their skill is still applied. */
  conflicts: { name: string; files: string[] }[];
  /** Overlay files whose upstream file was deleted; kept as added files. */
  orphaned: { name: string; files: string[] }[];
  skipped: { name: string; reason: string }[];
};

/**
 * Move the lock to each update's commit. For a custom skill, first 3-way merge
 * the upstream change into every overlay file (base = old commit), so the
 * overlay stays relative to the new base even when the merge conflicts.
 */
export function applyUpdates(root: string, updates: PendingUpdate[]): ApplyResult {
  const lock = readLock(root);
  const backups = new Map<string, Buffer>();
  try {
    const result: ApplyResult = { applied: [], conflicts: [], orphaned: [], skipped: [] };

    for (const update of updates) {
      if (isCustom(root, update.name)) {
        if (!update.fromDir) {
          result.skipped.push({
            name: update.name,
            reason: "previous snapshot not in .store to merge from; run sync first",
          });
          continue;
        }
        const conflicted: string[] = [];
        const orphaned: string[] = [];
        for (const file of overlayFilesChanged(root, update.name, update.fromDir, update.toDir)) {
          const theirs = join(update.toDir, file);
          if (!existsSync(theirs)) {
            orphaned.push(file);
            continue;
          }
          const base = join(update.fromDir, file);
          const empty = join(tempDir(root, "empty"), "empty");
          if (!existsSync(base)) writeFileSync(empty, "");
          const overlay = join(overlayDir(root, update.name), file);
          backups.set(overlay,readFileSync(overlay));
          const merge = spawnSync("git", [
            "merge-file",
            "-L", "custom", "-L", `base ${update.from?.slice(0, 7)}`, "-L", `upstream ${update.to.slice(0, 7)}`,
            join(overlayDir(root, update.name), file),
            existsSync(base) ? base : empty,
            theirs,
          ]);
          rmSync(dirname(empty), { recursive: true, force: true });
          if (merge.error || merge.status === null || merge.status > 127) {
            throw new Error(`${update.name}/${file}: git merge-file failed: ${merge.stderr}`);
          }
          if (merge.status > 0) conflicted.push(file);
        }
        if (conflicted.length > 0) result.conflicts.push({ name: update.name, files: conflicted });
        if (orphaned.length > 0) result.orphaned.push({ name: update.name, files: orphaned });
      }
      lock[update.name] = { commit: update.to };
      result.applied.push(update.name);
    }

    materialize(root, lock, readManifest(root), "lock");
    return result;
  } catch (error) {
    for (const [file, data] of backups) writeFileSync(file, data);
    throw error;
  }
}

/** Drop an external or custom skill: manifest, lock, overlay and stable path. */
export function removeSkill(root: string, name: string): void {
  const manifest = readManifest(root);
  if (!manifest.skills[name]) throw new Error(`Not in skills.json: ${name}`);
  delete manifest.skills[name];
  const lock = readLock(root);
  delete lock[name];
  materialize(root, lock, manifest, "both");
  rmSync(overlayDir(root, name), { recursive: true, force: true });
}

/**
 * Make `name` custom by copying each upstream file (or an empty file, for one
 * upstream lacks) into its overlay. Files already in the overlay are kept.
 */
export function customize(
  root: string,
  name: string,
  files: string[]
): { copied: string[]; created: string[]; existing: string[] } {
  const snapshot = lockedSnapshot(root, name);
  const result = { copied: [] as string[], created: [] as string[], existing: [] as string[] };
  for (const file of files) {
    const dest = join(overlayDir(root, name), file);
    if (!dest.startsWith(overlayDir(root, name) + "/")) throw new Error(`Invalid path: ${file}`);
    if (existsSync(dest)) {
      result.existing.push(file);
      continue;
    }
    mkdirSync(dirname(dest), { recursive: true });
    if (existsSync(join(snapshot, file))) {
      cpSync(join(snapshot, file), dest);
      result.copied.push(file);
    } else {
      writeFileSync(dest, "");
      result.created.push(file);
    }
  }
  materialize(root);
  return result;
}

/** [upstream, overlay] path pairs relative to `root`, for `git diff --no-index`. */
export function overlayDiffPairs(root: string, name: string): [string, string][] {
  if (!isCustom(root, name)) throw new Error(`${name} is not customized`);
  const snapshot = lockedSnapshot(root, name);
  return listFiles(overlayDir(root, name)).map((file) => [
    existsSync(join(snapshot, file)) ? relative(root, join(snapshot, file)) : "/dev/null",
    relative(root, join(overlayDir(root, name), file)),
  ]);
}

function lockedSnapshot(root: string, name: string): string {
  const skill = readManifest(root).skills[name];
  if (!skill) throw new Error(`Not in skills.json: ${name}`);
  const commit = readLock(root)[name]?.commit;
  const snapshot = commit && snapshotDir(root, name, skill, commit);
  if (!snapshot || !existsSync(snapshot)) throw new Error(`${name} is not synced; run sync first`);
  return snapshot;
}

export type Candidate = { name: string; path: string; description: string };

/**
 * Add skills from `input` to the manifest and fetch them.
 * `choose` picks among the skills the source offers.
 */
export async function add(
  root: string,
  input: string,
  options: {
    ref?: string;
    /** Mark added skills manual: no model or implicit invocation. */
    manual?: boolean;
    choose: (candidates: Candidate[]) => Promise<string[]> | string[];
  }
): Promise<{ added: string[]; existing: string[] }> {
  const manifest = readManifest(root);
  const lock = readLock(root);
  const added: string[] = [];
  const existing: string[] = [];

  await withSource(input, options.ref, async (source, commit) => {

    const candidates = source.skills
      .filter((s) => s.path !== undefined)
      .map((s) => ({ name: s.name, path: s.path!, description: s.description }));
    if (candidates.length === 0) throw new Error(`${input}: no skills found`);

    const picked = await options.choose(candidates);
    for (const name of picked) {
      const candidate = candidates.find((c) => c.name === name);
      if (!candidate) throw new Error(`${input}: no skill named "${name}"`);

      const skill: ExternalSkill = {
        source: manifestSource(source),
        path: candidate.path,
        ...(options.ref ? { ref: options.ref } : {}),
        ...(options.manual ? { manual: true } : {}),
      };
      const current = manifest.skills[name];
      if (current) {
        if (current.source !== skill.source || current.path !== skill.path) {
          throw new Error(
            `${name}: already in skills.json from ${current.source}/${current.path}`
          );
        }
        existing.push(name);
        continue;
      }

      await extract(root, source, name, skill, commit);
      manifest.skills[name] = skill;
      lock[name] = { commit };
      added.push(name);
    }
  });

  materialize(root, lock, manifest, "both");
  return { added, existing };
}

/** Every manifest skill that has been materialized, at its stable path. */
export function syncedSkills(root: string) {
  const manifest = readManifest(root);
  return Object.keys(manifest.skills).map(original => {
    const { name, path } = registration(manifest, original);
    return { name, path: join(storeDir(root), path), custom: isCustom(root, original) };
  }).filter(({ path }) => existsSync(path));
}

export function originalName(root: string, name: string) {
  const manifest = readManifest(root);
  return Object.keys(manifest.skills).find(n => registration(manifest, n).name === name) ?? name;
}
