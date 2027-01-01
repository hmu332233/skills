#!/usr/bin/env node
import { migrate } from "./migrate.js";
import { checkbox, confirm, select, Separator } from "@inquirer/prompts";
import { parseArgs } from "node:util";
import {
  listSourceSkills,
  listSourceSkillEntries,
  listRegisteredSkills,
  inspectCandidateSkill,
  addSkill,
  removeBrokenSkillLinks,
  removeRegisteredSkillLinks,
  rootTargetDir,
  projectTargetDir,
  REPO_ROOT,
  SOURCE_CATEGORIES,
  SOURCE_SKILLS_ROOT,
  sourceSkillOrThrow,
  inspectRegisteredSkill,
  type TargetKind,
  type Scope,
  type SourceCategory,
  type SourceSkill,
} from "./core.js";
import {
  add,
  applyUpdates,
  verify,
  originalName,
  checkUpdates,
  customize,
  overlayDiffPairs,
  sync,
  removeSkill,
  type FetchStep,
} from "./store.js";
import { spawnSync } from "node:child_process";
import { join, relative, resolve } from "node:path";
import { readlinkSync, unlinkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

const USAGE = `
Usage: minung-skills <command> [options]

Commands:
  migrate [old-prefix]              Migrate managed home and current project links after sync
  verify                            Verify all generated skill views
  (no command)                      Choose a command interactively
  add <source> [--skill <name>...] [--ref <ref>] [--manual]
                                      Add external skills (owner/repo or git URL) to skills.json.
                                      --manual: only the user can invoke them
  sync                              Fetch every skill in skills.json at its locked commit
  update [name...] [--check|--yes]  Show the diff to each skill's latest commit and choose which to apply
  customize <name> [file...]        Copy upstream files (default SKILL.md) into skills/custom/<name> to edit
  diff <name>                       Show how a custom skill differs from its upstream
  new <name>                        Create skills/local/<name>/SKILL.md
  remove <name> [--yes]             Delete a skill and every global/project link to it
  available                         List skills available in the source repository
  list [--root] [--project] [--claude]
                                      List registered skills (default: both .agents scopes)
  link <name...> --root|--project [--claude]
                                      Register one or more skills as symlinks
  link [--root|--project] [--claude]
                                      Open the interactive registration UI
  unlink [--root|--project] [--claude]
                                      Remove registered skill symlinks via the interactive UI
  clean [--root|--project] [--claude] [--yes]
                                      Remove broken skill symlinks (picks target via UI if no flag)

Options:
  --claude  Use .claude/skills instead of .agents/skills
  --yes     Remove all broken links without prompting
  --help    Show this help message
`.trim();

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    args.push(await select({
      message: "Choose a command",
      choices: [
        { name: "add — Add external skills to skills.json", value: "add" },
        { name: "sync — Fetch skills.json skills at their locked commits", value: "sync" },
        { name: "update — Update external skills to their latest commit", value: "update" },
        { name: "customize — Override files of an external skill", value: "customize" },
        { name: "diff — Show a custom skill's changes against upstream", value: "diff" },
        { name: "new — Create a local skill", value: "new" },
        { name: "remove — Delete a skill and its links", value: "remove" },
        { name: "link — Register skills as symlinks", value: "link" },
        { name: "available — List available source skills", value: "available" },
        { name: "list — List registered skills and their status", value: "list" },
        { name: "unlink — Remove registered skill symlinks", value: "unlink" },
        { name: "clean — Remove broken skill symlinks", value: "clean" },
      ],
    }));
  }

  if (args[0] === "--help" || args[0] === "-h") {
    console.log(USAGE);
    process.exit(0);
  }

  const [cmd, ...rest] = args;

  switch (cmd) {
    case "available":
      cmdAvailable();
      break;
    case "list":
      cmdList(rest);
      break;
    case "add":
      await cmdAddExternal(rest);
      break;
    case "migrate": {
      const dirs = (["agents", "claude"] as const).flatMap(t => [rootTargetDir(t), projectTargetDir(process.cwd(), t)]);
      const moved = migrate(REPO_ROOT, dirs, args[1]);
      console.log(`Migrated ${moved.length} links`);
      break;
    }
    case "verify":
      console.log(`Verified ${verify(REPO_ROOT)} prefixed skills`);
      break;
    case "sync":
      await cmdSync();
      break;
    case "update":
      await cmdUpdate(rest);
      break;
    case "customize":
      await cmdCustomize(rest);
      break;
    case "diff":
      await cmdDiff(rest);
      break;
    case "new":
      cmdNew(rest);
      break;
    case "remove":
      await cmdRemoveSkill(rest);
      break;
    case "link":
      await cmdLink(rest);
      break;
    case "unlink":
      await cmdUnlink(rest);
      break;
    case "clean":
      await cmdClean(rest);
      break;
    default:
      console.error(`Unknown command: "${cmd}"\n\n${USAGE}`);
      process.exit(1);
  }
}

async function cmdAddExternal(args: string[]): Promise<void> {
  const usage = "Usage: minung-skills add <source> [--skill <name>...] [--ref <ref>] [--manual]";
  let values: { skill?: string[]; ref?: string; manual?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args,
      options: {
        skill: { type: "string", multiple: true },
        ref: { type: "string" },
        manual: { type: "boolean", default: false },
      },
      strict: true,
      allowPositionals: true,
    }));
  } catch (err: unknown) {
    console.error(`Error: ${(err as Error).message}\n\n${usage}`);
    process.exit(1);
  }
  if (positionals.length !== 1) {
    console.error(usage);
    process.exit(1);
  }

  console.log(`Fetching ${positionals[0]}...`);
  const { added, existing } = await add(REPO_ROOT, positionals[0], {
    ref: values.ref,
    manual: values.manual,
    choose: (candidates) =>
      values.skill ??
      (candidates.length === 1
        ? [candidates[0].name]
        : checkbox({
            message: "Select skills to add",
            choices: candidates.map((c) => ({
              name: `${c.name}  (${c.path})`,
              value: c.name,
            })),
            required: true,
            pageSize: 20,
          })),
  });

  for (const name of added) console.log(`✓ Added ${name}`);
  for (const name of existing) console.log(`= ${name} already in skills.json`);
}

async function withProgress<T>(
  run: (onFetch: (step: FetchStep) => void) => Promise<T>
): Promise<T> {
  const tty = process.stderr.isTTY;
  try {
    return await run(({ done, total, source }) => {
      const line = `[${done}/${total}] Fetching sources...${source ? ` (fetched ${source})` : ""}`;
      process.stderr.write(tty ? `\r\x1b[K${line}` : `${line}\n`);
    });
  } finally {
    if (tty) process.stderr.write("\r\x1b[K");
  }
}

async function cmdSync(): Promise<void> {
  const { fetched, unchanged } = await withProgress((onFetch) => sync(REPO_ROOT, onFetch));
  for (const name of fetched) console.log(`✓ Fetched ${name}`);
  console.log(`${fetched.length} fetched, ${unchanged.length} up to date.`);
}

async function cmdUpdate(args: string[]): Promise<void> {
  const usage = "Usage: minung-skills update [name...] [--check|--yes]";
  let values: { check?: boolean; yes?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args,
      options: {
        check: { type: "boolean", default: false },
        yes: { type: "boolean", default: false },
      },
      strict: true,
      allowPositionals: true,
    }));
  } catch (err: unknown) {
    console.error(`Error: ${(err as Error).message}\n\n${usage}`);
    process.exit(1);
  }
  if (values.check && values.yes) {
    console.error("Error: specify either --check or --yes, not both.");
    process.exit(1);
  }

  const short = (commit?: string) => commit?.slice(0, 7) ?? "(none)";
  await withProgress((onFetch) => sync(REPO_ROOT, onFetch));
  const { pending, current, failed } = await withProgress((onFetch) =>
    checkUpdates(REPO_ROOT, positionals.length > 0 ? positionals.map(n => originalName(REPO_ROOT, n)) : undefined, onFetch)
  );

  const unchanged = pending.filter((entry) => entry.fromDir && entry.changes?.length === 0);
  const changed = pending.filter((entry) => !unchanged.includes(entry));

  const label = (entry: (typeof changed)[number]) => {
    const status = !entry.fromDir
      ? "previous snapshot missing"
      : `${entry.changes?.length} file${entry.changes?.length === 1 ? "" : "s"} changed`;
    const merges = entry.merges?.length ? ` (custom: merges ${entry.merges.join(", ")})` : "";
    return `${entry.name}  ${short(entry.from)} → ${short(entry.to)}  ${status}${merges}`;
  };
  const showDiff = (entry: (typeof changed)[number], pager: boolean) => {
    console.log(`\n━━ ${label(entry)}`);
    if (!entry.fromDir) {
      console.log("(previous snapshot not in .store; run sync first to see the diff)");
      return;
    }
    gitDiff(relative(REPO_ROOT, entry.fromDir), relative(REPO_ROOT, entry.toDir), pager);
  };

  for (const entry of changed) console.log(`  ${label(entry)}`);
  for (const entry of failed) console.error(`✗ ${entry.name}: ${entry.error}`);
  console.log(
    `\n${changed.length} with file changes, ${unchanged.length} with only a new commit, ` +
      `${current.length} up to date, ${failed.length} failed.`
  );

  const browse =
    changed.length > 0 && !values.yes && positionals.length === 0 &&
    process.stdin.isTTY && process.stdout.isTTY;
  if (browse) {
    let last: string | undefined;
    while (true) {
      last = await select({
        message: "View a diff (q closes it)",
        choices: [
          ...changed.map((entry) => ({ name: label(entry), value: entry.name })),
          { name: values.check ? "Done" : "Continue to apply", value: "" },
        ],
        default: last,
        pageSize: 20,
      });
      if (!last) break;
      showDiff(changed.find((entry) => entry.name === last)!, true);
    }
  } else if (values.check && positionals.length === 0) {
    if (changed.length > 0) console.log("Diff: minung-skills update --check <name...>");
  } else {
    for (const entry of changed) showDiff(entry, false);
  }

  if (pending.length > 0 && !values.check) {
    const chosen =
      values.yes || changed.length === 0
        ? changed.map((entry) => entry.name)
        : await checkbox({
            message: "Select updates to apply",
            choices: changed.map((entry) => ({
              name: label(entry),
              value: entry.name,
              checked: true,
            })),
          });
    const selected = changed.filter((entry) => chosen.includes(entry.name));
    const result = applyUpdates(REPO_ROOT, [...selected, ...unchanged]);
    for (const entry of selected.filter((e) => result.applied.includes(e.name))) {
      console.log(`✓ ${entry.name}  ${short(entry.from)} → ${short(entry.to)}`);
    }
    const moved = unchanged.filter((e) => result.applied.includes(e.name)).length;
    if (moved > 0) console.log(`✓ ${moved} with only a new commit: lock moved`);
    for (const { name, files } of result.conflicts) {
      console.error(
        `⚠ ${name}: merge conflicts in ${files
          .map((f) => `skills/custom/${name}/${f}`)
          .join(", ")}. Resolve the <<<<<<< markers there.`
      );
    }
    for (const { name, files } of result.orphaned) {
      console.log(`⚠ ${name}: upstream deleted ${files.join(", ")}; kept as custom files.`);
    }
    for (const { name, reason } of result.skipped) console.error(`✗ ${name}: ${reason}`);
    if (selected.length === 0 && moved === 0) console.log("No updates applied.");
  }
  if (failed.length > 0) process.exit(1);
}

function gitDiff(from: string, to: string, pager = false): void {
  const args = ["diff", "--no-index", "--color=auto", from, to];
  spawnSync("git", pager ? args : ["--no-pager", ...args], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
}

async function cmdCustomize(args: string[]): Promise<void> {
  const [name, ...files] = args;
  if (!name) {
    console.error("Usage: minung-skills customize <name> [file...]");
    process.exit(1);
  }
  const { copied, created, existing } = customize(
    REPO_ROOT,
    originalName(REPO_ROOT, name),
    files.length > 0 ? files : ["SKILL.md"]
  );
  for (const file of copied) console.log(`✓ Copied ${file} from upstream`);
  for (const file of created) console.log(`✓ Created ${file} (not in upstream)`);
  for (const file of existing) console.log(`= ${file} already customized`);
  console.log(`Edit skills/custom/${originalName(REPO_ROOT, name)}/. Run sync to refresh generated views.`);
}

async function cmdDiff(args: string[]): Promise<void> {
  if (args.length !== 1) {
    console.error("Usage: minung-skills diff <name>");
    process.exit(1);
  }
  for (const [from, to] of overlayDiffPairs(REPO_ROOT, originalName(REPO_ROOT, args[0]))) gitDiff(from, to);
}

async function cmdRemoveSkill(args: string[]): Promise<void> {
  const usage = "Usage: minung-skills remove <name> [--yes]";
  let values: { yes?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args,
      options: { yes: { type: "boolean", default: false } },
      strict: true,
      allowPositionals: true,
    }));
  } catch (err: unknown) {
    console.error(`Error: ${(err as Error).message}\n\n${usage}`);
    process.exit(1);
  }
  if (positionals.length !== 1) {
    console.error(usage);
    process.exit(1);
  }

  const skill = sourceSkillOrThrow(positionals[0]);
  if (skill.category === "private") {
    console.error(
      `Error: ${skill.name} is private and not in git, so removing it cannot be undone. Delete skills/private/${skill.name} yourself.`
    );
    process.exit(1);
  }

  const links = (["root", "project"] as const)
    .flatMap((scope) => (["agents", "claude"] as const).map((target) => ({ scope, target })))
    .map((destination) => ({ destination, dir: targetDir(destination) }))
    .filter(({ dir }, index, all) => all.findIndex(item => item.dir === dir) === index)
    .filter(({ dir }) => inspectRegisteredSkill(dir, skill.name).status === "registered");
  const what =
    skill.category === "local"
      ? `skills/local/${skill.name}`
      : `${skill.category} skill in skills.json${skill.category === "custom" ? ` and skills/custom/${skill.name}` : ""}`;

  console.log(`Remove ${skill.name}:`);
  console.log(`  ${what}`);
  for (const { destination } of links) {
    console.log(`  link ${destinationLabel(destination)}/${skill.name}`);
  }
  if (!values.yes && !(await confirm({ message: "Remove?", default: false }))) {
    console.log("Cancelled.");
    return;
  }

  if (skill.category !== "local") removeSkill(REPO_ROOT, originalName(REPO_ROOT, skill.name));
  for (const { dir } of links) {
    const path = join(dir, skill.name);
    if (resolve(dir, readlinkSync(path)) === skill.path) unlinkSync(path);
  }
  if (skill.category === "local") rmSync(skill.path, { recursive: true });
  console.log(`✓ Removed ${skill.name} (${links.length} link(s))`);
}

function cmdNew(args: string[]): void {
  const [name] = args;
  if (args.length !== 1 || !/^[a-z0-9][a-z0-9._-]*$/.test(name)) {
    console.error("Usage: minung-skills new <name>  (lowercase letters, digits, . _ -)");
    process.exit(1);
  }
  const existing = listSourceSkillEntries().find((skill) => skill.name === name);
  if (existing) {
    console.error(`Error: "${name}" already exists as ${existing.category}/${name}`);
    process.exit(1);
  }
  const dir = join(SOURCE_SKILLS_ROOT, "local", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: TODO: what this skill does and when to use it.\n---\n\n# ${name}\n`,
    { flag: "wx" }
  );
  console.log(`✓ Created skills/local/${name}/SKILL.md`);
}

function cmdAvailable(): void {
  const skills = listSourceSkillEntries();
  if (skills.length === 0) {
    console.log("(no skills found)");
    return;
  }

  for (const category of SOURCE_CATEGORIES) {
    const categorySkills = skills.filter((skill) => skill.category === category);
    if (categorySkills.length === 0) continue;
    console.log(`[${category}]`);
    categorySkills.forEach((skill) => console.log(`  ${skill.name}`));
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case "registered":
      return "✓ registered";
    case "broken":
      return "✗ broken";
    case "external":
      return "⚠ external";
    case "not-symlink":
      return "⚠ not-symlink";
    default:
      return status;
  }
}

function targetLabel(scope: Scope, target: TargetKind): string {
  const dir = target === "claude" ? ".claude/skills" : ".agents/skills";
  return scope === "root" ? `~/${dir}` : dir;
}

function cmdList(args: string[]): void {
  let values: { root?: boolean; project?: boolean; claude?: boolean };
  try {
    ({ values } = parseArgs({
      args,
      options: {
        root: { type: "boolean", default: false },
        project: { type: "boolean", default: false },
        claude: { type: "boolean", default: false },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err: unknown) {
    console.error(
      `Error: ${(err as Error).message}\n\nUsage: minung-skills list [--root] [--project] [--claude]`
    );
    process.exit(1);
  }

  // Show both when neither or both flags are specified
  const showRoot = values.root || (!values.root && !values.project);
  const showProject = values.project || (!values.root && !values.project);
  const target: TargetKind = values.claude ? "claude" : "agents";

  if (showRoot) {
    console.log(`[root] ${targetLabel("root", target)}`);
    const entries = listRegisteredSkills(rootTargetDir(target));
    if (entries.length === 0) {
      console.log("  (empty)");
    } else {
      for (const e of entries) {
        console.log(`  ${e.name}  [${statusLabel(e.status)}]`);
      }
    }
  }

  if (showProject) {
    if (showRoot) console.log();
    const projDir = projectTargetDir(process.cwd(), target);
    console.log(`[project] ${projDir}`);
    const entries = listRegisteredSkills(projDir);
    if (entries.length === 0) {
      console.log("  (empty)");
    } else {
      for (const e of entries) {
        console.log(`  ${e.name}  [${statusLabel(e.status)}]`);
      }
    }
  }
}

async function cmdLink(args: string[]): Promise<void> {
  const usage = "Usage: minung-skills link <name...> --root|--project [--claude]";
  let values: { root?: boolean; project?: boolean; claude?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args,
      options: {
        root: { type: "boolean", default: false },
        project: { type: "boolean", default: false },
        claude: { type: "boolean", default: false },
      },
      strict: true,
      allowPositionals: true,
    }));
  } catch (err: unknown) {
    console.error(`Error: ${(err as Error).message}\n\n${usage}`);
    process.exit(1);
  }

  if (values.root && values.project) {
    console.error("Error: specify either --root or --project, not both.");
    process.exit(1);
  }

  if (positionals.length === 0) {
    const scope = values.root ? "root" : values.project ? "project" : undefined;
    const target: TargetKind = values.claude ? "claude" : "agents";
    await cmdInteractive(scope ? { scope, target } : undefined);
    return;
  }

  if (!values.root && !values.project) {
    console.error("Error: specify either --root or --project.");
    process.exit(1);
  }

  const scope: Scope = values.root ? "root" : "project";
  const target: TargetKind = values.claude ? "claude" : "agents";
  const label = targetLabel(scope, target);
  const successes: string[] = [];
  const failures: string[] = [];

  for (const name of positionals) {
    try {
      const sourceSkill = addSkill(name, scope, target);
      successes.push(sourceSkill.name);
      console.log(
        `✓ Registered "${sourceSkill.name}" → ${label}/${sourceSkill.name}`
      );
    } catch (err: unknown) {
      failures.push(name);
      console.error(`✗ Failed "${name}": ${(err as Error).message}`);
    }
  }

  if (failures.length > 0) {
    const available = listSourceSkills();
    if (available.length > 0) {
      console.error(`Available skills: ${available.join(", ")}`);
    }
  }

  console.log(
    `Summary: ${successes.length} succeeded, ${failures.length} failed.`
  );
  if (successes.length > 0) {
    console.log(`Succeeded: ${successes.join(", ")}`);
  }
  if (failures.length > 0) {
    console.error(`Failed: ${failures.join(", ")}`);
    process.exit(1);
  }
}

async function cmdClean(args: string[]): Promise<void> {
  const usage = "Usage: minung-skills clean --root|--project [--claude] [--yes]";
  let values: {
    root?: boolean;
    project?: boolean;
    claude?: boolean;
    yes?: boolean;
  };

  try {
    ({ values } = parseArgs({
      args,
      options: {
        root: { type: "boolean", default: false },
        project: { type: "boolean", default: false },
        claude: { type: "boolean", default: false },
        yes: { type: "boolean", default: false },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err: unknown) {
    console.error(`Error: ${(err as Error).message}\n\n${usage}`);
    process.exit(1);
  }

  if (values.root && values.project) {
    console.error("Error: specify either --root or --project, not both.");
    process.exit(1);
  }

  const destination: Destination =
    !values.root && !values.project
      ? await chooseDestination()
      : {
          scope: values.root ? "root" : "project",
          target: values.claude ? "claude" : "agents",
        };

  await cleanBrokenLinks(destination, { skipConfirmation: values.yes });
}

async function cmdUnlink(args: string[]): Promise<void> {
  const usage = "Usage: minung-skills unlink [--root|--project] [--claude]";
  let values: { root?: boolean; project?: boolean; claude?: boolean };

  try {
    ({ values } = parseArgs({
      args,
      options: {
        root: { type: "boolean", default: false },
        project: { type: "boolean", default: false },
        claude: { type: "boolean", default: false },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err: unknown) {
    console.error(`Error: ${(err as Error).message}\n\n${usage}`);
    process.exit(1);
  }

  if (values.root && values.project) {
    console.error("Error: specify either --root or --project, not both.");
    process.exit(1);
  }

  const scope = values.root ? "root" : values.project ? "project" : undefined;
  const destination: Destination = scope
    ? { scope, target: values.claude ? "claude" : "agents" }
    : await chooseDestination({
        message: "Remove from?",
        target: values.claude ? "claude" : undefined,
      });

  await removeRegisteredLinks(destination);
}

type Destination = {
  scope: Scope;
  target: TargetKind;
};

function destinationKey(destination: Destination): string {
  return `${destination.scope}:${destination.target}`;
}

function parseDestinationKey(value: string): Destination {
  const [scope, target] = value.split(":");
  return { scope: scope as Scope, target: target as TargetKind };
}

function destinationLabel(destination: Destination): string {
  return targetLabel(destination.scope, destination.target);
}

function targetDir(destination: Destination): string {
  return destination.scope === "root"
    ? rootTargetDir(destination.target)
    : projectTargetDir(process.cwd(), destination.target);
}

function categoryLabel(category: SourceCategory): string {
  switch (category) {
    case "external":
      return "External";
    case "custom":
      return "Custom";
    case "local":
      return "Local";
    case "private":
      return "Private";
  }
}

function candidateStatusLabel(status: string): string {
  switch (status) {
    case "registered":
      return "registered";
    case "broken":
      return "exists: broken";
    case "external":
      return "exists: external";
    case "not-symlink":
      return "exists: not symlink";
    default:
      return status;
  }
}

function groupedSkillChoices(skills: SourceSkill[], destination: Destination) {
  const dir = targetDir(destination);
  const choices: (
    | Separator
    | {
        name: string;
        value: string;
        disabled?: boolean | string;
      }
  )[] = [];

  for (const category of SOURCE_CATEGORIES) {
    const categorySkills = skills.filter((skill) => skill.category === category);
    if (categorySkills.length === 0) continue;

    if (choices.length > 0) choices.push(new Separator());
    choices.push(new Separator(categoryLabel(category)));

    for (const skill of categorySkills) {
      const status = inspectCandidateSkill(dir, skill.name).status;
      const disabled =
        status === "missing" ? undefined : candidateStatusLabel(status);

      choices.push({
        name:
          status === "missing"
            ? skill.name
            : `${skill.name} (${candidateStatusLabel(status)})`,
        value: `${skill.category}/${skill.name}`,
        disabled,
      });
    }
  }

  return choices;
}

function selectableChoiceCount(
  choices: ReturnType<typeof groupedSkillChoices>
): number {
  return choices.filter((choice) => "value" in choice && !choice.disabled)
    .length;
}

function printBlockedSkillSummary(
  skills: SourceSkill[],
  destination: Destination
): void {
  const dir = targetDir(destination);
  console.log(`No selectable skills for ${destinationLabel(destination)}.`);
  console.log("Existing target entries block every source skill:");

  for (const category of SOURCE_CATEGORIES) {
    const categorySkills = skills.filter((skill) => skill.category === category);
    const blocked = categorySkills
      .map((skill) => ({
        skill,
        status: inspectCandidateSkill(dir, skill.name).status,
      }))
      .filter((entry) => entry.status !== "missing");

    if (blocked.length === 0) continue;

    console.log(`[${category}]`);
    for (const entry of blocked) {
      console.log(
        `  ${entry.skill.name}  [${candidateStatusLabel(entry.status)}]`
      );
    }
  }
}

function brokenSkillsForDestination(destination: Destination) {
  return listRegisteredSkills(targetDir(destination)).filter(
    (entry) => entry.status === "broken"
  );
}

function registeredSkillsForDestination(destination: Destination) {
  const registeredNames = new Set(
    listRegisteredSkills(targetDir(destination))
      .filter((entry) => entry.status === "registered")
      .map((entry) => entry.name)
  );

  return listSourceSkillEntries().filter((skill) =>
    registeredNames.has(skill.name)
  );
}

function groupedRegisteredSkillChoices(skills: SourceSkill[]) {
  const choices: (Separator | { name: string; value: string })[] = [];

  for (const category of SOURCE_CATEGORIES) {
    const categorySkills = skills.filter((skill) => skill.category === category);
    if (categorySkills.length === 0) continue;

    if (choices.length > 0) choices.push(new Separator());
    choices.push(new Separator(categoryLabel(category)));
    choices.push(
      ...categorySkills.map((skill) => ({
        name: skill.name,
        value: skill.name,
      }))
    );
  }

  return choices;
}

async function removeRegisteredLinks(destination: Destination): Promise<void> {
  const skills = registeredSkillsForDestination(destination);
  if (skills.length === 0) {
    console.log(
      `No registered skill links in ${destinationLabel(destination)}.`
    );
    return;
  }

  const selected = await checkbox({
    message: `Select skills to remove from ${destinationLabel(destination)}`,
    choices: groupedRegisteredSkillChoices(skills),
    required: true,
    pageSize: 20,
  });

  const proceed = await confirm({
    message: `Remove ${selected.join(", ")} from ${destinationLabel(
      destination
    )}?`,
    default: false,
  });

  if (!proceed) {
    console.log("Cancelled.");
    return;
  }

  const result = removeRegisteredSkillLinks(targetDir(destination), selected);

  if (result.removed.length > 0) {
    console.log(`Removed ${result.removed.length} skill link(s):`);
    for (const entry of result.removed) {
      console.log(`  ${entry.name}`);
    }
  }

  if (result.skipped.length > 0) {
    console.error(`Skipped ${result.skipped.length} skill link(s):`);
    for (const entry of result.skipped) {
      const detail = entry.error ?? `status changed to ${entry.status}`;
      console.error(`  ${entry.name}: ${detail}`);
    }
    process.exit(1);
  }
}

function printBrokenSkills(destination: Destination): void {
  const broken = brokenSkillsForDestination(destination);
  if (broken.length === 0) {
    console.log(`No broken skill links in ${destinationLabel(destination)}.`);
    return;
  }

  console.log(`Broken skill links in ${destinationLabel(destination)}:`);
  for (const entry of broken) {
    console.log(`  ${entry.name}${entry.target ? ` -> ${entry.target}` : ""}`);
  }
}

async function cleanBrokenLinks(
  destination: Destination,
  options: { skipConfirmation?: boolean } = {}
): Promise<boolean> {
  const broken = brokenSkillsForDestination(destination);

  if (broken.length === 0) {
    console.log(`No broken skill links in ${destinationLabel(destination)}.`);
    return false;
  }

  printBrokenSkills(destination);

  if (options.skipConfirmation) {
    return printRemoved(removeBrokenSkillLinks(targetDir(destination)));
  }

  const selected = await checkbox({
    message: `Select broken links to remove from ${destinationLabel(
      destination
    )}`,
    choices: broken.map((entry) => ({
      name: `${entry.name}${entry.target ? ` -> ${entry.target}` : ""}`,
      value: entry.name,
      checked: true,
    })),
  });

  if (selected.length === 0) {
    console.log("No links removed.");
    return false;
  }

  return printRemoved(removeBrokenSkillLinks(targetDir(destination), selected));
}

function printRemoved(removed: ReturnType<typeof removeBrokenSkillLinks>): boolean {
  if (removed.length === 0) {
    console.log("No links removed.");
    return false;
  }

  console.log(`Removed ${removed.length} broken link(s):`);
  for (const entry of removed) {
    console.log(`  ${entry.name}${entry.target ? ` -> ${entry.target}` : ""}`);
  }

  return true;
}

async function chooseDestination(
  options: { message?: string; target?: TargetKind } = {}
): Promise<Destination> {
  const choices = [
    {
      name: "Project .agents/skills",
      value: destinationKey({ scope: "project", target: "agents" }),
      target: "agents" as const,
    },
    {
      name: "Global ~/.agents/skills",
      value: destinationKey({ scope: "root", target: "agents" }),
      target: "agents" as const,
    },
    {
      name: "Project .claude/skills",
      value: destinationKey({ scope: "project", target: "claude" }),
      target: "claude" as const,
    },
    {
      name: "Global ~/.claude/skills",
      value: destinationKey({ scope: "root", target: "claude" }),
      target: "claude" as const,
    },
  ].filter((choice) => !options.target || choice.target === options.target);

  const key = await select({
    message: options.message ?? "Register to?",
    choices,
  });

  return parseDestinationKey(key);
}

async function cmdInteractive(initialDestination?: Destination): Promise<void> {
  const skills = listSourceSkillEntries();
  if (skills.length === 0) {
    console.log("(no skills found)");
    return;
  }

  const destination = initialDestination ?? (await chooseDestination());
  let choices = groupedSkillChoices(skills, destination);
  if (selectableChoiceCount(choices) === 0) {
    printBlockedSkillSummary(skills, destination);
    if (brokenSkillsForDestination(destination).length === 0) return;

    const cleaned = await cleanBrokenLinks(destination);
    if (!cleaned) return;

    choices = groupedSkillChoices(skills, destination);
    if (selectableChoiceCount(choices) === 0) {
      printBlockedSkillSummary(skills, destination);
      return;
    }
  }

  const selected = await checkbox({
    message: `Select skills for ${destinationLabel(destination)}`,
    choices,
    required: true,
    pageSize: 20,
  });

  const proceed = await confirm({
    message: `Register ${selected.length} skill(s) to ${destinationLabel(
      destination
    )}?`,
    default: true,
  });

  if (!proceed) {
    console.log("Cancelled.");
    return;
  }

  const successes: string[] = [];
  const failures: string[] = [];

  for (const name of selected) {
    try {
      const sourceSkill = addSkill(name, destination.scope, destination.target);
      successes.push(sourceSkill.name);
      console.log(
        `✓ Registered "${sourceSkill.name}" → ${destinationLabel(
          destination
        )}/${sourceSkill.name}`
      );
    } catch (err: unknown) {
      failures.push(name);
      console.error(`✗ Failed "${name}": ${(err as Error).message}`);
    }
  }

  console.log(
    `Summary: ${successes.length} succeeded, ${failures.length} failed.`
  );
  if (failures.length > 0) {
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  if ((err as Error).name === "ExitPromptError") {
    console.log("Cancelled.");
    return;
  }

  console.error(`Error: ${(err as Error).message}`);
  process.exit(1);
});
