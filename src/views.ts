import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { parse } from "yaml";
import type { Manifest } from "./store.js";

export function registration(manifest: Manifest, name: string) {
  const source = manifest.skills[name].source;
  const prefix = manifest.sources?.[source]?.prefix;
  if (prefix === undefined)
    return { name, path: join("skills", name), prefix: "" };
  if (
    typeof prefix !== "string" ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*-$/.test(prefix) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ||
    (prefix + name).length > 64
  )
    throw new Error(`Invalid prefix or skill name: ${prefix}${name}`);
  const key = source.replace(/[^\w.-]+/g, "__");
  if (!key || /^\.+$/.test(key)) throw new Error(`Invalid source: ${source}`);
  return {
    name: prefix + name,
    path: join("views", key, prefix + name),
    prefix,
  };
}

function files(root: string): string[] {
  return readdirSync(root)
    .flatMap((name) => {
      const path = join(root, name);
      return statSync(path).isDirectory()
        ? files(path).map((f) => join(name, f))
        : [name];
    })
    .sort();
}

// Only change known skill tokens. A path segment, URL or model role is not a command.
export function convert(
  text: string,
  names: Set<string>,
  prefix: string,
  primary?: string,
): string {
  if (primary) {
    const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    if (!header || parse(header[1]).name !== primary)
      throw new Error(`Unexpected SKILL.md name: ${primary}`);
    text =
      header[0].replace(
        /^name:[ \t]*['"]?[a-z0-9-]+['"]?[ \t]*$/m,
        "name: " + prefix + primary,
      ) + text.slice(header[0].length);
  }
  text = text.replace(
    /\*\*([a-z0-9-]+)\*\*(?= principle skill)/g,
    (all, short) =>
      names.has("principle-" + short) ? "**principle-" + short + "**" : all,
  );
  // In the evaluation playbook these literals are forbidden words, not calls.
  text = text.replace(/`([\w-]+)`/g, (all, name, pos) =>
    names.has(name) &&
    !text
      .slice(pos + all.length)
      .startsWith(" in any directory, file, or prompt")
      ? "`" + prefix + name + "`"
      : all,
  );
  text = text.replace(
    /(?<![\w/:.-])(principle-[\w-]+|poteto-mode|show-me-your-work(?= trail)|unslop(?=, optionally)|benchmark-checklist(?=\]\(\.\.\/))(?![\w-])/g,
    (name) => (names.has(name) ? prefix + name : name),
  );
  return text
    .replace(
      /(\.\.\/)([\w-]+)(?=\/)|(?<![\w.:/+-])(\/)([\w-]+)(?![\w/-]|\.\w)|(\*\*)([\w-]+)(?=\*\*)/g,
      (whole, rel, a, slash, b, bold, c) => {
        const name = a ?? b ?? c;
        if (
          rel &&
          !names.has(name) &&
          text.includes("../" + name + "/SKILL.md")
        )
          throw new Error(`Missing sibling skill: ${name}`);
        return names.has(name) ? (rel ?? slash ?? bold) + prefix + name : whole;
      },
    )
    .replace(/\.\.\/<name>\/SKILL\.md/g, "../" + prefix + "<name>/SKILL.md")
    .replace(/(?<![\w-])principle-(?=<title>|\*)/g, prefix + "principle-");
}

function check(condition: boolean, where: string) {
  if (!condition) throw new Error("View verification failed: " + where);
}

// Independently compare ordered edges and allow only prefix insertions.
function verifyMarkdown(
  before: string,
  after: string,
  names: Set<string>,
  prefix: string,
  file: string,
) {
  before = before.replace(
    /\*\*([a-z0-9-]+)\*\* principle skill/g,
    (all, short) =>
      names.has("principle-" + short)
        ? "**principle-" + short + "** principle skill"
        : all,
  );
  const edges = (s: string, pre: string) => {
    const result: string[] = [];
    for (const m of s.matchAll(
      /\.\.\/([\w-]+)\/|(?:^|[^\w.:/+\-])\/([\w-]+)(?![\w/-]|\.\w)|\*\*([\w-]+)\*\*/gm,
    )) {
      const target = m[1] ?? m[2] ?? m[3];
      const raw = target.slice(pre.length);
      if (target.startsWith(pre) && names.has(raw))
        result.push((m[1] ? "link:" : m[2] ? "cmd:" : "bold:") + raw);
    }
    return result;
  };
  check(
    JSON.stringify(edges(before, "")) === JSON.stringify(edges(after, prefix)),
    file + " dependencies",
  );
  if (before === after) return;
  let i = 0;
  for (let j = 0; j < after.length;) {
    if (
      after.startsWith(prefix, j) &&
      (!before.startsWith(prefix, i) || after.startsWith(prefix + prefix, j))
    ) {
      check(
        /(?:name: |\/|\*\*|`|[ (\[])$/.test(
          before.slice(Math.max(0, i - 8), i),
        ),
        file + " unexpected insertion",
      );
      j += prefix.length;
    } else {
      check(before[i] === after[j], file + " round trip");
      i++;
      j++;
    }
  }
  check(i === before.length, file);
}

export function views(
  root: string,
  store: string,
  manifest: Manifest,
  build = false,
) {
  const entries = Object.keys(manifest.skills);
  const used = new Set(entries);
  const expected: string[] = [];
  const links: string[] = [];
  let count = 0;
  for (const name of entries) {
    const reg = registration(manifest, name);
    if (!reg.prefix) continue;
    const source = manifest.skills[name].source;
    const names = new Set(
      entries.filter((n) => manifest.skills[n].source === source),
    );
    check(
      !used.has(reg.name) &&
        !["local", "private"].some((c) =>
          existsSync(join(root, "skills", c, reg.name)),
        ),
      reg.name + " collision",
    );
    used.add(reg.name);
    const from = join(store, "skills", name),
      to = join(store, reg.path);
    const list = files(from);
    check(list.includes("SKILL.md"), name);
    if (build) {
      mkdirSync(to, { recursive: true });
      cpSync(from, to, { recursive: true, dereference: true });
    }
    for (const file of list) {
      const src = join(from, file),
        dest = join(to, file);
      expected.push(join(reg.path.slice("views/".length), file));
      const original = readFileSync(src);
      if (file.endsWith(".md")) {
        const text = original.toString();
        const output = convert(
          text,
          names,
          reg.prefix,
          file === "SKILL.md" ? name : undefined,
        );
        if (build && text !== output) writeFileSync(dest, output);
        const actual = readFileSync(dest, "utf8");
        check(actual === output, dest);
        for (const link of actual.matchAll(/\]\((\.\.\/([\w-]+)\/[^)#\s]+)/g)) {
          if (names.has(link[2]))
            throw new Error("Unconverted link: " + link[1]);
          if (link[2].startsWith(reg.prefix))
            links.push(join(dirname(dest), link[1]));
        }
        if (file === "SKILL.md") {
          const {
            name: originalName,
            description: originalDescription,
            ...policy
          } = parse(text.split(/^---\r?$/m)[1]);
          const {
            name: publishedName,
            description,
            ...publishedPolicy
          } = parse(actual.split(/^---\r?$/m)[1]);
          check(
            publishedName === reg.name &&
              JSON.stringify(policy) === JSON.stringify(publishedPolicy),
            dest + " metadata",
          );
        }
        verifyMarkdown(text, actual, names, reg.prefix, dest);
      } else check(original.equals(readFileSync(dest)), dest);
      check(
        (statSync(src).mode & 0o777) === (statSync(dest).mode & 0o777),
        dest,
      );
    }
    count++;
  }
  for (const target of links) check(existsSync(target), target);
  const dir = join(store, "views");
  const found = existsSync(dir) ? files(dir) : [];
  check(
    JSON.stringify(found) === JSON.stringify(expected.sort()),
    "file inventory",
  );
  return count;
}
