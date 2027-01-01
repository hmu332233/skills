import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { REPO_ROOT } from "./core.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  readlinkSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convert } from "./views.js";
import { migrate } from "./migrate.js";
import {
  removeSkill,
  materialize,
  readManifest,
  snapshotDir,
  writeManifest,
  writeLock,
  verify,
  syncedSkills,
  applyUpdates,
  readLock,
} from "./store.js";

test("transform commands, references and dynamic names without changing other tokens", () => {
  const names = new Set(["arena", "why", "principle-test"]);
  const text =
    "/arena /why. **arena** ../why/SKILL.md ../<name>/SKILL.md **principle-<title>** **test** principle skill";
  assert.equal(
    convert(text, names, "ps-"),
    "/ps-arena /ps-why. **ps-arena** ../ps-why/SKILL.md ../ps-<name>/SKILL.md **ps-principle-<title>** **ps-principle-test** principle skill",
  );
  const fixed =
    "arena runners /loop why https://example.com/arena /tmp/arena /arena/example /arena.ts /ps-arena";
  assert.equal(convert(fixed, names, "ps-"), fixed);
  assert.throws(() => convert("../unknown/SKILL.md", names, "ps-"));
});

test("verify views, reject corruption and failed updates, migrate only owned links", (t) => {
  const root = mkdtempSync(join(tmpdir(), "views-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const skill = { source: "org/repo", path: "skills/foo", manual: true };
  const manifest = {
    sources: { "org/repo": { prefix: "ps-" } },
    skills: { foo: skill },
  };
  writeManifest(root, manifest);
  writeLock(root, { foo: { commit: "v1" } });
  const src = snapshotDir(root, "foo", skill, "v1");
  mkdirSync(src, { recursive: true });
  const md = "---\nname: foo\ndescription: /foo\npaths: ['*.ts']\n---\n/foox";
  writeFileSync(join(src, "SKILL.md"), md);
  writeFileSync(join(src, "run"), "exit", { mode: 0o755 });
  materialize(root);
  const [{ name, path }] = syncedSkills(root);
  assert.equal(name, "ps-foo");
  assert.equal(verify(root), 1);
  const file = join(path, "SKILL.md");
  const output = readFileSync(file, "utf8");
  assert.match(output, /disable-model-invocation: true/);
  assert.match(
    readFileSync(join(path, "agents/openai.yaml"), "utf8"),
    /allow_implicit_invocation: false/,
  );
  assert.equal(readFileSync(join(src, "SKILL.md"), "utf8"), md);
  writeFileSync(file, output + "tampered");
  assert.throws(() => verify(root));
  materialize(root);
  assert.equal(readFileSync(file, "utf8"), output);
  const bad = snapshotDir(root, "foo", skill, "v2");
  mkdirSync(bad, { recursive: true });
  writeFileSync(join(bad, "SKILL.md"), md + " ../gone/SKILL.md");
  assert.throws(
    () =>
      applyUpdates(root, [
        {
          name: "foo",
          from: "v1",
          to: "v2",
          fromDir: src,
          toDir: bad,
          changes: [],
        },
      ]),
    /Missing sibling/,
  );
  assert.equal(readLock(root).foo.commit, "v1");
  assert.equal(verify(root), 1);
  const dir = join(root, "links");
  mkdirSync(dir);
  const old = join(root, ".store/skills/foo");
  symlinkSync(old, join(dir, "foo"));
  symlinkSync(src, join(dir, name));
  assert.throws(() => migrate(root, [dir]));
  assert.equal(readlinkSync(join(dir, "foo")), old);
  rmSync(join(dir, name));
  assert.deepEqual(migrate(root, [dir]), [name]);
  assert.equal(readlinkSync(join(dir, name)), path);
  assert.deepEqual(migrate(root, [dir]), []);
  assert.ok(!existsSync(join(dir, "foo")));
  mkdirSync(join(root, "skills/local/ps-foo"), { recursive: true });
  assert.throws(() => materialize(root), /collision/);
  assert.equal(readFileSync(file, "utf8"), output);
  writeManifest(root, { skills: readManifest(root).skills });
  materialize(root);
  assert.deepEqual(migrate(root, [dir], "ps-"), ["foo"]);
});

test("playbooks, inline references and literal exceptions", () => {
  const names = new Set(["arena", "poteto-mode", "principle-test"]);
  assert.equal(
    convert(
      "run `arena` via poteto-mode (principle-test) [Eval](../poteto-mode/playbooks/eval.md)",
      names,
      "ps-",
    ),
    "run `ps-arena` via ps-poteto-mode (ps-principle-test) [Eval](../ps-poteto-mode/playbooks/eval.md)",
  );
  const literal = "or `arena` in any directory, file, or prompt";
  assert.equal(convert(literal, names, "ps-"), literal);
});

test("failed manifest publication restores catalog, lock and registered view", (t) => {
  const root = mkdtempSync(join(tmpdir(), "publish-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const skill = { source: "org/repo", path: "skills/foo" };
  writeManifest(root, {
    sources: { "org/repo": { prefix: "ps-" } },
    skills: { foo: skill },
  });
  writeLock(root, { foo: { commit: "v1" } });
  const src = snapshotDir(root, "foo", skill, "v1");
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "SKILL.md"), "---\nname: foo\n---\nbody");
  materialize(root);
  const link = join(root, "ps-foo");
  symlinkSync(syncedSkills(root)[0].path, link);
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (
      to === join(root, "skills.json") &&
      String(from).endsWith("/skills.json")
    )
      throw new Error("injected failure");
    rename(from, to);
  };
  syncBuiltinESMExports();
  try {
    assert.throws(() => removeSkill(root, "foo"), /injected failure/);
  } finally {
    fs.renameSync = rename;
    syncBuiltinESMExports();
  }
  assert.ok(existsSync(join(link, "SKILL.md")));
  assert.ok(readManifest(root).skills.foo);
  assert.equal(readLock(root).foo.commit, "v1");
  assert.equal(verify(root), 1);
});

// After sync, exercise the actual locked corpus without relying on any home registrations.
test("all cached pstack skills preserve policies and resolve sibling documents", (t) => {
  const manifest = readManifest(REPO_ROOT);
  const source = "backnotprop/pstack";
  const prefix = manifest.sources?.[source]?.prefix;
  const names = Object.keys(manifest.skills).filter(
    (n) => manifest.skills[n].source === source,
  );
  if (
    !prefix ||
    !existsSync(join(REPO_ROOT, ".store/views/backnotprop__pstack"))
  )
    return t.skip("run sync to populate views");
  verify(REPO_ROOT);
  for (const name of names) {
    const src = join(REPO_ROOT, ".store/skills", name);
    const dest = join(
      REPO_ROOT,
      ".store/views/backnotprop__pstack",
      prefix + name,
    );
    const policy = "agents/openai.yaml";
    if (existsSync(join(src, policy)))
      assert.deepEqual(
        readFileSync(join(dest, policy)),
        readFileSync(join(src, policy)),
      );
    for (const file of fs.readdirSync(src, {
      recursive: true,
      encoding: "utf8",
    })) {
      if (!file.endsWith(".md")) continue;
      const original = readFileSync(join(src, file), "utf8");
      const output = readFileSync(join(dest, file), "utf8");
      for (const [, target, rest] of original.matchAll(
        /\.\.\/([\w-]+)\/([\w./-]+\.md)/g,
      )) {
        if (!names.includes(target)) continue;
        const link = "../" + prefix + target + "/" + rest;
        assert.ok(output.includes(link), file + " " + link);
        assert.ok(existsSync(join(dest, file, "..", link)), link);
      }
    }
  }
});
