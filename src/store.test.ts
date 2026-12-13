import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative as relativeTo } from "node:path";
import {
  add,
  applyUpdates,
  checkUpdates,
  customize,
  overlayDir,
  overlayDiffPairs,
  readLock,
  readManifest,
  removeSkill,
  skillDir,
  snapshotDir,
  sync,
  type FetchStep,
} from "./store.js";

process.env.DISABLE_TELEMETRY = "1";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function commitSkill(upstream: string, body: string, extra?: string): string {
  mkdirSync(join(upstream, "skills/foo"), { recursive: true });
  if (extra) writeFileSync(join(upstream, "skills/foo", extra), "extra\n");
  writeFileSync(
    join(upstream, "skills/foo/SKILL.md"),
    `---\nname: foo\ndescription: test skill\n---\n${body}\n`
  );
  git(upstream, "add", "-A");
  git(upstream, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", body);
  return git(upstream, "rev-parse", "HEAD");
}

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "store-test-"));
  const upstream = join(base, "upstream");
  const root = join(base, "repo");
  mkdirSync(upstream);
  mkdirSync(root);
  git(upstream, "init", "-q", "-b", "main");
  return { base, upstream, root, url: `file://${upstream}` };
}

const skillBody = (root: string, commit: string) =>
  readFileSync(
    join(snapshotDir(root, "foo", readManifest(root).skills.foo, commit), "SKILL.md"),
    "utf8"
  );

test("add records the skill and its commit, then sync on a fresh store is a no-op twice", async () => {
  const { base, upstream, root, url } = fixture();
  try {
    const v1 = commitSkill(upstream, "v1");

    const added = await add(root, url, { choose: (c) => c.map((s) => s.name) });
    assert.deepEqual(added, { added: ["foo"], existing: [] });
    assert.deepEqual(readManifest(root).skills.foo, { source: url, path: "skills/foo" });
    assert.deepEqual(readLock(root), { foo: { commit: v1 } });
    assert.match(skillBody(root, v1), /v1/);

    rmSync(join(root, ".store"), { recursive: true });
    assert.deepEqual(await sync(root), { fetched: ["foo"], unchanged: [] });
    assert.match(skillBody(root, v1), /v1/);
    assert.deepEqual(await sync(root), { fetched: [], unchanged: ["foo"] });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("sync fetches the locked commit even after upstream moves", async () => {
  const { base, upstream, root, url } = fixture();
  try {
    const v1 = commitSkill(upstream, "v1");
    await add(root, url, { choose: () => ["foo"] });
    commitSkill(upstream, "v2");

    rmSync(join(root, ".store"), { recursive: true });
    await sync(root);
    assert.deepEqual(readLock(root), { foo: { commit: v1 } });
    assert.match(skillBody(root, v1), /v1/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("sync locks a hand-written manifest entry at the current commit", async () => {
  const { base, upstream, root, url } = fixture();
  try {
    const v1 = commitSkill(upstream, "v1");
    writeFileSync(
      join(root, "skills.json"),
      JSON.stringify({ skills: { foo: { source: url, path: "skills/foo" } } })
    );
    assert.deepEqual(await sync(root), { fetched: ["foo"], unchanged: [] });
    assert.deepEqual(readLock(root), { foo: { commit: v1 } });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("checkUpdates fetches and diffs without moving the lock; applyUpdates moves it", async () => {
  const { base, upstream, root, url } = fixture();
  try {
    const v1 = commitSkill(upstream, "v1");
    await add(root, url, { choose: () => ["foo"] });
    const v2 = commitSkill(upstream, "v2", "extra.md");

    const check = await checkUpdates(root);
    assert.deepEqual(
      check.pending.map(({ name, from, to, changes }) => ({ name, from, to, changes })),
      [{ name: "foo", from: v1, to: v2, changes: ["M SKILL.md", "A extra.md"] }]
    );
    assert.deepEqual(readLock(root), { foo: { commit: v1 } });
    assert.match(skillBody(root, v2), /v2/);

    applyUpdates(root, check.pending);
    assert.deepEqual(readLock(root), { foo: { commit: v2 } });
    assert.deepEqual(await checkUpdates(root, ["foo"]), {
      pending: [],
      current: ["foo"],
      failed: [],
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("checkUpdates reports a skill that disappears upstream as failed", async () => {
  const { base, upstream, root, url } = fixture();
  try {
    const v1 = commitSkill(upstream, "v1");
    await add(root, url, { choose: () => ["foo"] });
    commitSkill(upstream, "v2", "keep.md");
    git(upstream, "rm", "-rq", "skills/foo");
    mkdirSync(join(upstream, "other"));
    writeFileSync(join(upstream, "other/SKILL.md"), "---\nname: other\ndescription: x\n---\n");
    git(upstream, "add", "-A");
    git(upstream, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "rm");

    const result = await checkUpdates(root);
    assert.equal(result.failed.length, 1);
    assert.deepEqual(result.pending, []);
    assert.deepEqual(readLock(root), { foo: { commit: v1 } });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("sync and checkUpdates report each source fetch before it starts", async () => {
  const { base, upstream, root, url } = fixture();
  const other = join(base, "other");
  const otherUrl = `file://${other}`;
  try {
    mkdirSync(other);
    git(other, "init", "-q", "-b", "main");
    commitSkill(upstream, "v1");
    commitSkill(other, "v1");
    writeFileSync(
      join(root, "skills.json"),
      JSON.stringify({
        skills: {
          foo: { source: url, path: "skills/foo" },
          bar: { source: otherUrl, path: "skills/foo" },
          baz: { source: url, path: "skills/foo" },
        },
      })
    );
    const assertSteps = (steps: FetchStep[]) => {
      assert.deepEqual(steps.map(({ done, total }) => [done, total]), [[0, 2], [1, 2], [2, 2]]);
      assert.deepEqual(steps.map((step) => step.source).slice(1).sort(), [otherUrl, url].sort());
    };

    const synced: FetchStep[] = [];
    assert.deepEqual((await sync(root, (step) => synced.push(step))).fetched, ["foo", "baz", "bar"]);
    assertSteps(synced);

    const resynced: FetchStep[] = [];
    await sync(root, (step) => resynced.push(step));
    assert.deepEqual(resynced, []);

    const checked: FetchStep[] = [];
    const check = await checkUpdates(root, undefined, (step) => checked.push(step));
    assert.deepEqual(check.current, ["foo", "baz", "bar"]);
    assertSteps(checked);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("an upstream commit outside the skill reports no changes and still moves the lock", async () => {
  const { base, upstream, root, url } = fixture();
  try {
    commitSkill(upstream, "v1");
    await add(root, url, { choose: () => ["foo"] });
    writeFileSync(join(upstream, "README.md"), "unrelated\n");
    git(upstream, "add", "-A");
    git(upstream, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "readme");
    const v2 = git(upstream, "rev-parse", "HEAD");

    const check = await checkUpdates(root);
    assert.deepEqual(check.pending.map(({ to, changes }) => ({ to, changes })), [
      { to: v2, changes: [] },
    ]);
    applyUpdates(root, check.pending);
    assert.deepEqual(readLock(root), { foo: { commit: v2 } });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("checkUpdates rejects names that are not in skills.json", async () => {
  const { base, root } = fixture();
  try {
    await assert.rejects(checkUpdates(root, ["nope"]), /Not in skills.json: nope/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

const lines = (...l: string[]) => l.join("\n");
const built = (root: string) => readFileSync(join(skillDir(root, "foo"), "SKILL.md"), "utf8");
const overlay = (root: string) => join(overlayDir(root, "foo"), "SKILL.md");

async function customFixture(upstreamV1: string) {
  const fx = fixture();
  const v1 = commitSkill(fx.upstream, upstreamV1);
  await add(fx.root, fx.url, { choose: () => ["foo"] });
  customize(fx.root, "foo", ["SKILL.md"]);
  return { ...fx, v1 };
}

test("external skills resolve through a stable path that follows updates", async () => {
  const { base, upstream, root, url } = fixture();
  try {
    commitSkill(upstream, "v1");
    await add(root, url, { choose: () => ["foo"] });
    assert.match(built(root), /v1/);
    commitSkill(upstream, "v2");
    applyUpdates(root, (await checkUpdates(root)).pending);
    assert.match(built(root), /v2/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("customize copies upstream files into the overlay and edits show up live", async () => {
  const { base, root, v1 } = await customFixture("v1");
  try {
    const link = join(skillDir(root, "foo"), "SKILL.md");
    assert.ok(lstatSync(link).isSymbolicLink());
    assert.equal(readFileSync(overlay(root), "utf8"), skillBody(root, v1));

    writeFileSync(overlay(root), "mine\n");
    assert.equal(built(root), "mine\n");
    assert.deepEqual(overlayDiffPairs(root, "foo"), [
      [relativeTo(root, join(snapshotDir(root, "foo", readManifest(root).skills.foo, v1), "SKILL.md")), "skills/custom/foo/SKILL.md"],
    ]);

    assert.deepEqual(customize(root, "foo", ["SKILL.md", "notes.md"]), {
      copied: [],
      created: ["notes.md"],
      existing: ["SKILL.md"],
    });
    assert.ok(existsSync(join(skillDir(root, "foo"), "notes.md")));

    rmSync(join(root, ".store"), { recursive: true });
    await sync(root);
    assert.equal(built(root), "mine\n");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("update merges upstream changes into the overlay", async () => {
  const { base, upstream, root } = await customFixture(lines("a", "b", "c"));
  try {
    writeFileSync(overlay(root), readFileSync(overlay(root), "utf8").replace("a\n", "MINE\n"));
    const v2 = commitSkill(upstream, lines("a", "b", "THEIRS"));

    const check = await checkUpdates(root);
    assert.deepEqual(check.pending[0].merges, ["SKILL.md"]);
    const result = applyUpdates(root, check.pending);
    assert.deepEqual(result, { applied: ["foo"], conflicts: [], orphaned: [], skipped: [] });
    assert.deepEqual(readLock(root), { foo: { commit: v2 } });
    assert.match(built(root), /MINE\nb\nTHEIRS/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a conflicting update leaves markers in the overlay and moves the base", async () => {
  const { base, upstream, root } = await customFixture(lines("a", "b", "c"));
  try {
    writeFileSync(overlay(root), readFileSync(overlay(root), "utf8").replace("b\n", "MINE\n"));
    const v2 = commitSkill(upstream, lines("a", "THEIRS", "c"));

    const result = applyUpdates(root, (await checkUpdates(root)).pending);
    assert.deepEqual(result.conflicts, [{ name: "foo", files: ["SKILL.md"] }]);
    assert.deepEqual(readLock(root), { foo: { commit: v2 } });
    assert.match(readFileSync(overlay(root), "utf8"), /<<<<<<< custom\nMINE\n=======\nTHEIRS\n>>>>>>> upstream/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("an update that does not touch overlay files leaves them alone", async () => {
  const { base, upstream, root } = await customFixture("v1");
  try {
    writeFileSync(overlay(root), "mine\n");
    commitSkill(upstream, "v1", "extra.md");
    const check = await checkUpdates(root);
    assert.deepEqual(check.pending[0].merges, []);
    applyUpdates(root, check.pending);
    assert.equal(built(root), "mine\n");
    assert.ok(existsSync(join(skillDir(root, "foo"), "extra.md")));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("removeSkill drops the manifest entry, lock, overlay and stable path", async () => {
  const { base, root } = await customFixture("v1");
  try {
    removeSkill(root, "foo");
    assert.deepEqual(readManifest(root), { skills: {} });
    assert.deepEqual(readLock(root), {});
    assert.ok(!existsSync(overlayDir(root, "foo")));
    assert.ok(!existsSync(skillDir(root, "foo")));
    assert.throws(() => removeSkill(root, "foo"), /Not in skills.json: foo/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("manual skills get the invocation flag and openai.yaml policy on top of upstream", async () => {
  const { base, upstream, root, url } = fixture();
  try {
    commitSkill(upstream, "v1");
    await add(root, url, { manual: true, choose: () => ["foo"] });
    assert.deepEqual(readManifest(root).skills.foo, { source: url, path: "skills/foo", manual: true });
    assert.match(built(root), /^---\nname: foo\ndescription: test skill\ndisable-model-invocation: true\n---\nv1/);
    const yaml = join(skillDir(root, "foo"), "agents/openai.yaml");
    assert.equal(
      readFileSync(yaml, "utf8"),
      'interface:\n  display_name: "foo"\npolicy:\n  allow_implicit_invocation: false\n'
    );

    mkdirSync(join(upstream, "skills/foo/agents"), { recursive: true });
    writeFileSync(join(upstream, "skills/foo/agents/openai.yaml"), 'interface:\n  display_name: "Foo"\n');
    commitSkill(upstream, "v2");
    applyUpdates(root, (await checkUpdates(root)).pending);
    assert.equal(
      readFileSync(yaml, "utf8"),
      'interface:\n  display_name: "Foo"\npolicy:\n  allow_implicit_invocation: false\n'
    );
    assert.equal(built(root).match(/disable-model-invocation/g)?.length, 1);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("skills are added as a plain link to upstream by default", async () => {
  const { base, upstream, root, url } = fixture();
  try {
    commitSkill(upstream, "v1");
    await add(root, url, { choose: () => ["foo"] });
    assert.deepEqual(readManifest(root).skills.foo, { source: url, path: "skills/foo" });
    assert.ok(lstatSync(skillDir(root, "foo")).isSymbolicLink());
    assert.doesNotMatch(built(root), /disable-model-invocation/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("manual leaves overlay files to the user", async () => {
  const { base, root } = await customFixture("v1");
  try {
    writeFileSync(overlay(root), "mine\n");
    customize(root, "foo", []);
    assert.equal(built(root), "mine\n");
    assert.ok(lstatSync(join(skillDir(root, "foo"), "SKILL.md")).isSymbolicLink());
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
