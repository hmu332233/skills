---
name: diff-review
disable-model-invocation: true
description: 코드 변경을 적용하기 전에 제안 diff와 설명을 로컬 HTML 뷰어로 보여주고 승인을 받는다.
---

# Diff Review

제안할 변경을 **보기 전용** `data.js`로 만들어 뷰어로 보여주고, 실제 파일은 사용자가 승인한 뒤에만 수정한다.

## 워크플로우

1. 대상 파일을 읽고 제안할 변경을 확정한다. 승인 후 적용할 변경이 하나도 빠짐없이 정해져야 끝난다.
2. 그 변경 전부를 아래 스키마의 `/tmp/diff-review-<review-name>.data.js`에 담는다. 뷰어에 보이는 diff가 곧 승인 대상의 전부다.
3. `node --check <data.js 절대경로>`가 성공할 때까지 고친다.
4. 뷰어는 스크립트로 연다. URL 인코딩과 브라우저 실행은 전부 스크립트가 맡는다.

   ```text
   bash <이 SKILL.md의 디렉터리>/scripts/open-review.sh <data.js 절대경로>
   ```

5. 뷰어를 열었다고 알리고 응답을 기다린다.
   - 수정 요청: `data.js`를 고쳐 3번부터 다시 한다.
   - 명시적 승인: 뷰어에 보여준 변경 그대로를 평소의 파일 편집 도구로 적용한다.

뷰어가 비어 보이거나 `viewer.html`·`open-review.sh`를 수정할 때는 [`VIEWER.md`](VIEWER.md)를 읽는다.

## 데이터 스키마

`data.js`는 `window.REVIEW_DATA`에 객체 하나를 할당하는 JavaScript 파일이다. 객체는 유효한 JSON으로 쓴다(키와 문자열 모두 큰따옴표, 줄바꿈은 `\n`).

```js
window.REVIEW_DATA = {
  "title": "로그인 검증 변경 제안",
  "summary": "전체 변경 요약",
  "files": [
    {
      "path": "src/auth/login.ts",
      "explanation": "파일 단위 설명",
      "diff": "--- a/src/auth/login.ts\n+++ b/src/auth/login.ts\n@@ -1,2 +1,3 @@\n ..."
    },
    {
      "path": "src/auth/session.ts",
      "hunks": [
        { "note": "헝크 설명", "diff": "@@ -10,3 +10,4 @@\n ..." }
      ]
    }
  ]
};
```

- `title`, `files`(한 개 이상), `files[].path`는 필수다.
- 파일마다 `diff`와 `hunks` 중 하나를 고른다. 헝크별 설명이 필요하면 `hunks`, 아니면 파일 전체 `diff`.
- `summary`, `explanation`, `note`는 설명할 가치가 있을 때만 넣는다. 일반 텍스트로 표시된다.

## Diff 규칙

보기 전용이므로 느슨한 unified diff면 된다. 헝크의 라인 번호와 개수는 대략적이어도 된다.

- 파일 하나당 `files` 항목 하나.
- 파일 전체 `diff`는 `--- a/<path>`, `+++ b/<path>`, `@@ ... @@` 헤더로 시작한다.
- 신규 파일은 `--- /dev/null`, 삭제 파일은 `+++ /dev/null`을 쓴다.
- `hunks[].diff`가 `@@`로 시작하면 뷰어가 `path`로 파일 헤더를 만든다. 신규·삭제 파일의 헝크는 `/dev/null` 헤더를 직접 포함한다.
