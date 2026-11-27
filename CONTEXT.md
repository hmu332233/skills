# Minung Skills

This context describes the language used by the skill repository and its CLI.

## Language

**Source Skill Catalog**:
Every skill this repository manages: external and custom skills declared in `skills.json`, plus local and private skills under `skills/`. Excluded skills live under `skills/deprecated/`.
_Avoid_: Registered skills, installed skills

**Local Skill**:
A skill authored and maintained in this repository for the owner's own use. Local skills live under `skills/local/`.
_Avoid_: Custom skill, my skill

**External Skill**:
A skill whose files come from an outside source repository. The repository records only its source and path in `skills.json` and the commit in `skills.lock.json`; the files are fetched into `.store/`.
_Avoid_: Imported skill, copied skill, vendored skill

**Custom Skill**:
An external skill with an overlay: the files under `skills/custom/<name>/` replace or add to the upstream files. Updates 3-way merge upstream changes into the overlay, using the locked commit as the base.
_Avoid_: Fork, modified copy

**Skill Lock File**:
`skills.lock.json`, the commit each external skill is pinned to. It is also the merge base for custom skills.
_Avoid_: Registration state

**Skill Store**:
`.store/`, the gitignored cache that holds immutable per-commit snapshots and the stable `.store/skills/<name>` paths that registrations point at. It can always be rebuilt with `sync`.
_Avoid_: Catalog

**Excluded Catalog Directory**:
A directory under `skills/` that is intentionally omitted from discovery and registration flows even if it contains skills. Excluded directories are not exposed through fallback CLI options.
_Avoid_: Category

**Registered Skill Set**:
The target collection of skill entries under an agent-visible skills directory, such as `.agents/skills` or `.claude/skills`. It stays flat by skill name even when the source catalog is categorized.
_Avoid_: Source skills, catalog

**Skill Registration**:
Creating a target entry that points at a source skill so an agent can discover and use it. In this repository, registration is conceptually distinct from copying skill files.
_Avoid_: Copy, duplicate, vendor, install

**UI-first CLI**:
A command-line interface whose default entrypoint opens an interactive command menu, with skill registration available through `link`, while still keeping non-interactive commands available for automation and fallback use.
_Avoid_: UI-only CLI
