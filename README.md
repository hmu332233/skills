# minung-skills

스킬을 관리하는 CLI입니다. 외부 스킬은 출처와 commit만 기록해 두고 받아 오며(업데이트 가능), 외부 스킬의 일부 파일을 커스텀하거나 직접 만든 스킬을 관리할 수 있습니다. 스킬은 agent-visible skills 디렉토리에 symlink로 등록합니다.

## 새 PC에서 시작

```sh
git clone <this repo> && cd skills
npm install && npm run build && npm link
minung-skills sync      # skills.json의 외부 스킬을 lock된 commit으로 받아 옴
```

## Skill Catalog

```txt
skills.json              외부 스킬 목록 (source, path, ref)
skills.lock.json         외부 스킬별 commit
skills/
  local/<skill>/         직접 만든 스킬
  custom/<skill>/        외부 스킬에서 고친 파일만 (overlay)
  private/<skill>/       git에 올리지 않는 스킬 (gitignore)
  deprecated/<skill>/    보관용. discovery와 등록 UI에서 제외
.store/                  gitignore. 외부 스킬 snapshot과 링크 대상
```

| 종류 | 파일 위치 | 링크 대상 |
| --- | --- | --- |
| external | `.store/src/<source>/<commit>/<name>` | `.store/skills/<name>` |
| custom | upstream snapshot + `skills/custom/<name>` | `.store/skills/<name>` |
| local | `skills/local/<name>` | `skills/local/<name>` |
| private | `skills/private/<name>` | `skills/private/<name>` |

직접 만든 스킬은 `minung-skills new <name>`으로 `skills/local/<name>/SKILL.md`를 만들어 시작합니다.

스킬을 지우려면 `minung-skills remove <name>`을 씁니다. external/custom은 `skills.json`, lock, `skills/custom/<name>`, `.store/skills/<name>`을, local은 `skills/local/<name>`을 지웁니다. 지우기 전에 이 스킬을 가리키는 global(`~/.agents/skills`, `~/.claude/skills`)과 현재 디렉토리 project 링크를 보여 주고 확인(기본 No)을 받은 뒤 함께 지웁니다. `--yes`는 확인을 건너뜁니다. private 스킬은 git에 없어 되돌릴 수 없으므로 지원하지 않습니다. 커스텀만 되돌리려면 `skills/custom/<name>`을 지우고 `sync`를 실행합니다.

## External Skills

외부 스킬은 레포에 파일을 복사하지 않습니다. `skills.json`에 출처를, `skills.lock.json`에 commit을 기록하고, 파일은 gitignore된 `.store/src/<source>/<commit>/<name>`에 받아 둡니다. 링크는 commit이 바뀌어도 유지되는 `.store/skills/<name>`을 가리킵니다. 받아 오기는 [`skills`](https://github.com/vercel-labs/skills) 패키지의 programmatic API를 씁니다.

```sh
minung-skills add mattpocock/skills                 # 레포의 스킬을 골라서 추가
minung-skills add mattpocock/skills --skill tdd     # 이름으로 바로 추가
minung-skills add https://github.com/o/r/tree/main/skills/x
minung-skills add owner/repo --ref v1.2             # 브랜치/태그 고정
minung-skills sync                                  # 새 PC: lock된 commit으로 모두 받아 옴
minung-skills update [name...]                      # 업데이트 목록에서 diff를 골라 본 뒤 반영할 스킬 선택
minung-skills update --check                        # 업데이트 목록에서 diff를 골라 보고 끝냄
minung-skills update --check tdd                    # 지정한 스킬의 diff를 바로 출력
minung-skills update --yes                          # 묻지 않고 전부 반영 (자동화용)
```

`update`는 각 스킬의 ref 최신 commit을 `.store`에 받은 뒤 업데이트 목록을 출력합니다. 터미널에서는 목록에서 스킬을 고르면 이전 commit과의 diff가 git pager로 열리고, `q`로 닫으면 목록으로 돌아옵니다. 스킬 이름을 지정하면 그 스킬의 diff를 바로 출력합니다. 터미널이 아니면 `--check`는 목록만, `update`는 모든 diff를 출력합니다. 그다음 checkbox(기본 전부 체크)에서 고른 스킬만 `skills.lock.json`을 갱신합니다. commit만 바뀌고 파일이 그대로인 스킬은 목록, diff, checkbox에 나오지 않고 lock만 함께 갱신됩니다. 스킬은 에이전트가 따르는 지시문이므로 반영 전에 diff를 읽는 것을 기본 흐름으로 둡니다. 받아 오기에 실패한 스킬은 lock을 그대로 둡니다. 이전 snapshot이 `.store`에 없으면 diff 대신 안내를 출력하므로, 새 PC에서는 `sync` 후 `update`를 실행합니다.

`add --manual`로 추가하거나 `skills.json`에 `"manual": true`를 적은 스킬은 사용자만 호출할 수 있습니다. manual 스킬은 `.store/skills/<name>`을 만들 때 upstream 파일 위에 SKILL.md frontmatter의 `disable-model-invocation: true`와 `agents/openai.yaml`의 `policy.allow_implicit_invocation: false`를 자동으로 넣습니다(파일이 없으면 생성). 파일을 복사해 두지 않으므로 update 때 충돌이 나지 않습니다. manual을 끄려면 `skills.json`에서 `manual`을 지우고 `sync`합니다. custom 스킬이 overlay로 가진 파일에는 넣지 않으므로 그 파일에 직접 적습니다.

`sync`는 여러 번 실행해도 결과가 같습니다. lock 항목이 없는 스킬(`skills.json`을 직접 편집한 경우)은 현재 commit으로 받아 lock에 기록합니다. 받아 온 외부 스킬은 `available`, `link`에서 `External` 그룹으로 보입니다.

### Custom Skills

외부 스킬의 일부 파일을 고쳐 쓰려면 `customize`를 씁니다. 고친 파일만 `skills/custom/<name>/`에 저장되고, 이 디렉토리가 있으면 그 스킬은 custom입니다.

```sh
minung-skills customize tdd                 # upstream SKILL.md를 skills/custom/tdd/로 복사
minung-skills customize tdd notes.md        # upstream에 없는 파일은 빈 파일로 생성
minung-skills diff tdd                      # upstream과 내 수정의 diff
```

`.store/skills/<name>`은 upstream 파일 복사본에 overlay 파일을 symlink로 얹은 디렉토리라서, overlay 파일 편집은 바로 반영됩니다. overlay 파일을 추가/삭제한 뒤에는 `sync`를 실행합니다.

`update`는 upstream이 바꾼 overlay 파일을 `git merge-file`로 3-way merge합니다(base = 이전 lock commit). 충돌이 나면 overlay 파일에 `<<<<<<<` 마커를 남기고 lock은 새 commit으로 올립니다. 마커를 해결하면 끝입니다. upstream에서 삭제된 파일은 overlay에 추가 파일로 남습니다. customize를 되돌리려면 `skills/custom/<name>`을 지우고 `sync`를 실행합니다.

## Registration Targets

등록 대상은 flat 구조를 유지합니다.

- root/global: `~/.agents/skills/<skill-name>`
- project/local: `현재 작업 디렉토리/.agents/skills/<skill-name>`
- root/global + Claude: `~/.claude/skills/<skill-name>`
- project/local + Claude: `현재 작업 디렉토리/.claude/skills/<skill-name>`

등록은 파일 복사가 아니라 source skill directory를 가리키는 symlink 생성입니다.

## 설치

```sh
npm install
npm run build
npm link
```

설치 후 어느 디렉토리에서든 실행할 수 있습니다.

```sh
minung-skills
```

## Interactive UI

기본 실행은 하위 명령과 설명을 보여주는 선택 메뉴를 엽니다. 방향키로 고르고 Enter로 실행합니다.

```sh
minung-skills
```

선택 가능한 명령:

- `add`: 외부 스킬을 `skills.json`에 추가하고 받아 옴
- `sync`: `skills.json`의 외부 스킬을 lock된 commit으로 받아 옴
- `link`: 스킬을 symlink로 등록
- `available`: 등록 가능한 source skill 목록 조회
- `list`: 등록된 스킬과 상태 조회
- `unlink`: 등록된 스킬 symlink 제거
- `clean`: 깨진 스킬 symlink 정리

`link` 선택 후 흐름 (`minung-skills link`로 바로 진입 가능):

```txt
1. 등록 대상 선택
2. Local / Imported 그룹에서 스킬 multi-select
3. 확인 후 symlink 등록
```

대상이 이미 같은 이름의 항목을 가지고 있으면 선택할 수 없고 상태가 표시됩니다.

| 상태 | 의미 |
| --- | --- |
| `registered` | 이 저장소의 현재 source skill을 가리키는 정상 symlink |
| `broken` | symlink가 가리키는 대상이 사라짐 |
| `external` | symlink가 이 저장소의 expected source skill이 아닌 다른 위치를 가리킴 |
| `not-symlink` | 같은 이름의 일반 파일 또는 디렉토리가 있음 |

CLI는 `external`, `not-symlink` 항목을 자동 수정하지 않습니다. `broken` symlink는 interactive UI에서 확인 후 정리할 수 있고, `clean` 명령으로도 정리할 수 있습니다.

## Commands

스크립트와 fallback 용도로 명령형 인터페이스도 유지합니다.

```sh
minung-skills available
```

등록 가능한 source skill을 카테고리별로 출력합니다. `deprecated`는 출력하지 않습니다.

```sh
minung-skills list
minung-skills list --root
minung-skills list --project
minung-skills list --project --claude
```

등록 대상의 현재 상태를 inspect합니다.

```sh
minung-skills link <name...> --root
minung-skills link <name...> --project
minung-skills link <name...> --project --claude
```

예:

```sh
minung-skills link kaku-cli --project
minung-skills link local/herdr-cli --project --claude
```

스킬 이름은 보통 `<skill-name>`만 쓰면 됩니다. 같은 이름이 여러 카테고리에 존재하면 `<category>/<skill-name>` 형식을 사용합니다.

이름 없이 `link`를 실행하면 등록 대상은 옵션으로 고정하고 스킬 선택은 UI로 진행합니다.

```sh
minung-skills link --project
minung-skills link --root --claude
```

Broken symlink만 정리하려면 `clean`을 사용합니다.

```sh
minung-skills clean
minung-skills clean --root
minung-skills clean --project
minung-skills clean --root --claude
minung-skills clean --project --yes
```

목적지 flag(`--root`/`--project`) 없이 `clean`을 실행하면 `link`와 동일한 목적지 select UI가 떠서 대상을 고릅니다. (`--root --project`를 함께 주면 기존처럼 에러입니다.)

`clean`은 삭제 전에 broken symlink 목록을 보여준 뒤, 각 항목을 `이름 -> 가리키던 경로`로 표시한 checkbox를 엽니다. 모든 항목이 기본 체크되어 있으므로 남기고 싶은 것만 해제하고 나머지를 정리하면 됩니다. 선택한 항목만 삭제되고, 실제 삭제된 목록이 다시 출력됩니다. 아무것도 선택하지 않으면 아무것도 삭제하지 않습니다.

`--yes`를 쓰면 UI 없이 broken symlink 전체를 즉시 삭제하며(자동화용), broken 목록과 삭제 목록은 그대로 출력합니다. `broken` 링크가 없으면 UI 없이 안내 후 종료합니다. `external`/`not-symlink` 항목은 `clean` 대상이 아닙니다.

정상 등록된 symlink를 해제하려면 `unlink`를 사용합니다.

```sh
minung-skills unlink
minung-skills unlink --root
minung-skills unlink --project
minung-skills unlink --root --claude
minung-skills unlink --claude
```

목적지 flag 없이 실행하면 삭제할 위치를 먼저 고릅니다. `--claude`만 사용하면 project/global `.claude/skills` 중 하나를 고릅니다. 목적지가 정해지면 현재 `registered` 상태인 스킬만 Local / Imported / Taste 그룹으로 보여주며, checkbox에서 삭제할 링크를 선택합니다.

최종 확인에는 선택한 스킬 이름이 모두 표시되고 기본값은 No입니다. 확인 후에도 각 항목이 여전히 `registered`인지 다시 검사하며, 상태가 달라진 항목은 건너뛰고 나머지만 삭제합니다. `unlink`는 `broken`, `external`, `not-symlink`, 원본 스킬 디렉토리, 비어 있는 대상 디렉토리를 삭제하지 않습니다. 스킬 이름 인자와 `--yes`는 지원하지 않습니다.

## 주의사항

- symlink는 이 저장소의 절대 경로를 가리킵니다. 저장소 위치를 옮기거나 source skill 경로를 바꾸면 기존 링크가 `broken`이 될 수 있습니다.
- 같은 이름의 대상 항목이 이미 있으면 덮어쓰지 않습니다.
- Windows 환경은 지원 대상으로 보지 않습니다.

## 출처별 접두사

`skills.json`의 `sources`에 출처별로 접두사를 지정합니다. 예를 들어
`"sources": { "backnotprop/pstack": { "prefix": "pstack-" } }`을 설정하면
`swarm`은 `pstack-swarm`으로 등록됩니다. 원본 키, lock, overlay 경로는 그대로입니다.

```sh
minung-skills sync       # 원본과 등록용 사본 생성 및 검증
minung-skills verify     # 현재 등록용 사본 재검증
minung-skills migrate    # 기존에 등록한 링크만 새 이름으로 이관
```

- `migrate`는 홈과 현재 프로젝트의 `.agents/skills`, `.claude/skills`에서 이 저장소의 기존 경로와 이름이 일치하는 링크만 처리합니다. 다른 프로젝트는 해당 디렉터리에서 실행하세요. 대상 이름이 이미 다른 파일을 가리키면 이관 전에 중단합니다.
- 접두사를 바꾸거나 제거하면 `sync` 직후 `minung-skills migrate pstack-`처럼 이전 접두사를 지정합니다. 이관 전까지 예전 링크가 끊길 수 있습니다. 이때 `clean`을 먼저 실행하면 이관할 링크가 사라집니다.
- `link`, `unlink`, `remove`는 등록 이름을 사용합니다. `update`, `customize`, `diff`는 원본 이름도 받습니다. 접두사가 있는 커스텀 스킬은 편집 후 `sync`해야 사본에 반영됩니다.
- `.store/views/<source>/<name>`은 자동 생성됩니다. Markdown의 스킬 이름, 명령, 상대 링크, 일부 pstack 표현을 변환합니다. 호출 정책과 부속 파일을 보존하며 검증 실패 시 새 사본을 게시하지 않습니다.
- `verify`는 로컬 원본과 사본의 파일 구성, 권한, 내용, 메타데이터 및 인식한 참조를 비교합니다. 자연어의 의미, 원격 저장소에만 있는 문서, 에이전트의 실제 호출 동작은 검증 범위 밖입니다.
