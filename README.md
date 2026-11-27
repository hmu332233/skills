# minung-skills

이 저장소의 `skills/` 카탈로그에 있는 스킬을 agent-visible skills 디렉토리에 심볼릭 링크로 등록하는 CLI입니다.

## Source Skill Catalog

원본 스킬은 `skills/` 아래에서 관리합니다.

```txt
skills/
  local/
    <skill>/
      SKILL.md
  imported/
    <skill>/
      SKILL.md
      provenance.json
  deprecated/
    <skill>/
      SKILL.md
```

- `skills/local`: 직접 만들어서 관리하는 스킬
- `skills/imported`: 외부에서 가져온 스킬
- `skills/private`: git에 올리지 않는 스킬 (gitignore)
- `skills/deprecated`: 보관용 스킬. CLI discovery와 등록 UI에서 제외됩니다.

`skills/imported/<skill>/provenance.json`은 imported skill의 canonical provenance입니다.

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

- `add`: 스킬을 symlink로 등록
- `available`: 등록 가능한 source skill 목록 조회
- `list`: 등록된 스킬과 상태 조회
- `remove`: 등록된 스킬 symlink 제거
- `clean`: 깨진 스킬 symlink 정리

`add` 선택 후 흐름 (`minung-skills add`로 바로 진입 가능):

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
minung-skills add <name...> --root
minung-skills add <name...> --project
minung-skills add <name...> --project --claude
```

예:

```sh
minung-skills add kaku-cli --project
minung-skills add imported/grill-me --project --claude
```

스킬 이름은 보통 `<skill-name>`만 쓰면 됩니다. 같은 이름이 여러 카테고리에 존재하면 `<category>/<skill-name>` 형식을 사용합니다.

이름 없이 `add`를 실행하면 등록 대상은 옵션으로 고정하고 스킬 선택은 UI로 진행합니다.

```sh
minung-skills add --project
minung-skills add --root --claude
```

Broken symlink만 정리하려면 `clean`을 사용합니다.

```sh
minung-skills clean
minung-skills clean --root
minung-skills clean --project
minung-skills clean --root --claude
minung-skills clean --project --yes
```

목적지 flag(`--root`/`--project`) 없이 `clean`을 실행하면 `add`와 동일한 목적지 select UI가 떠서 대상을 고릅니다. (`--root --project`를 함께 주면 기존처럼 에러입니다.)

`clean`은 삭제 전에 broken symlink 목록을 보여준 뒤, 각 항목을 `이름 -> 가리키던 경로`로 표시한 checkbox를 엽니다. 모든 항목이 기본 체크되어 있으므로 남기고 싶은 것만 해제하고 나머지를 정리하면 됩니다. 선택한 항목만 삭제되고, 실제 삭제된 목록이 다시 출력됩니다. 아무것도 선택하지 않으면 아무것도 삭제하지 않습니다.

`--yes`를 쓰면 UI 없이 broken symlink 전체를 즉시 삭제하며(자동화용), broken 목록과 삭제 목록은 그대로 출력합니다. `broken` 링크가 없으면 UI 없이 안내 후 종료합니다. `external`/`not-symlink` 항목은 `clean` 대상이 아닙니다.

정상 등록된 symlink를 해제하려면 `remove`를 사용합니다.

```sh
minung-skills remove
minung-skills remove --root
minung-skills remove --project
minung-skills remove --root --claude
minung-skills remove --claude
```

목적지 flag 없이 실행하면 삭제할 위치를 먼저 고릅니다. `--claude`만 사용하면 project/global `.claude/skills` 중 하나를 고릅니다. 목적지가 정해지면 현재 `registered` 상태인 스킬만 Local / Imported / Taste 그룹으로 보여주며, checkbox에서 삭제할 링크를 선택합니다.

최종 확인에는 선택한 스킬 이름이 모두 표시되고 기본값은 No입니다. 확인 후에도 각 항목이 여전히 `registered`인지 다시 검사하며, 상태가 달라진 항목은 건너뛰고 나머지만 삭제합니다. `remove`는 `broken`, `external`, `not-symlink`, 원본 스킬 디렉토리, 비어 있는 대상 디렉토리를 삭제하지 않습니다. 스킬 이름 인자와 `--yes`는 지원하지 않습니다.

## 주의사항

- symlink는 이 저장소의 절대 경로를 가리킵니다. 저장소 위치를 옮기거나 source skill 경로를 바꾸면 기존 링크가 `broken`이 될 수 있습니다.
- 같은 이름의 대상 항목이 이미 있으면 덮어쓰지 않습니다.
- Windows 환경은 지원 대상으로 보지 않습니다.
