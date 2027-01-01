import {
  existsSync,
  lstatSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { join, resolve, basename } from "node:path";
import { readManifest, verify } from "./store.js";
import { registration } from "./views.js";

// Match only links to this repository. Never infer ownership from a basename alone.
export function migrate(root: string, dirs: string[], oldPrefix = "") {
  verify(root);
  const manifest = readManifest(root);
  const moves: {
    old: string;
    dest: string;
    target: string;
    link: string;
    create: boolean;
  }[] = [];
  for (const dir of new Set(dirs)) {
    for (const [name, skill] of Object.entries(manifest.skills)) {
      const next = registration(manifest, name);
      if (next.prefix === oldPrefix) continue;
      const prev = registration(
        {
          ...manifest,
          sources: oldPrefix ? { [skill.source]: { prefix: oldPrefix } } : {},
        },
        name,
      );
      const old = join(dir, prev.name);
      if (!lstatSync(old, { throwIfNoEntry: false })?.isSymbolicLink())
        continue;
      const link = readlinkSync(old);
      if (resolve(dir, link) !== join(root, ".store", prev.path)) continue;
      const dest = join(dir, next.name);
      const target = join(root, ".store", next.path);
      const occupied = lstatSync(dest, { throwIfNoEntry: false });
      if (
        !existsSync(join(target, "SKILL.md")) ||
        (occupied &&
          (!occupied.isSymbolicLink() ||
            resolve(dir, readlinkSync(dest)) !== target))
      )
        throw new Error("Cannot migrate to " + dest);
      moves.push({ old, dest, target, link, create: !occupied });
    }
  }
  const undo: (() => void)[] = [];
  try {
    for (const { dest, target, create } of moves)
      if (create) {
        symlinkSync(target, dest, "dir");
        undo.push(() => unlinkSync(dest));
      }
    for (const { old, link } of moves) {
      if (readlinkSync(old) !== link) throw new Error("Link changed: " + old);
      unlinkSync(old);
      undo.push(() => symlinkSync(link, old, "dir"));
    }
  } catch (error) {
    for (const restore of undo.reverse()) restore();
    throw error;
  }
  return moves.map((m) => basename(m.dest));
}
