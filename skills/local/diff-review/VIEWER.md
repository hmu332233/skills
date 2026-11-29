# Viewer

[`SKILL.md`](SKILL.md)에서 넘어오는 두 갈래: 뷰어가 비어 보일 때, 그리고 `viewer.html`·`scripts/open-review.sh`를 수정할 때.

## 뷰어가 비어 보일 때

뷰어는 데이터를 `file://` script로 읽고, diff2html과 highlight.js 테마를 CDN(jsdelivr)에서 받는다. 그래서 다음 세 조건이 모두 필요하다.

- 기본 브라우저가 Chrome 또는 Safari다. Firefox는 뷰어 디렉터리 밖의 로컬 스크립트를 차단할 수 있다.
- 뷰어가 `file://`로 열렸다. http 페이지에서는 브라우저가 `file://` script를 차단하므로 `open-review.sh`로만 연다.
- 네트워크가 연결되어 있다.

## 뷰어·스크립트를 수정한 뒤

`scripts/open-review.sh <skill-dir>/sample.data.js`로 열어 아래 항목이 전부 참일 때 수정이 끝난다. 샘플은 수정·신규·삭제·한글 사례를 담고 있다.

- 표시: 제목, 요약, 모든 파일과 diff가 보이고 브라우저 콘솔 오류가 없다.
- 레이아웃: 데스크톱에서는 diff가 왼쪽, 파일·헝크 설명이 오른쪽에 같은 행으로 보인다. 좁은 화면에서는 diff 다음에 설명이 쌓인다.
- 오버플로: 긴 코드 줄은 diff 영역 안에서만 가로 스크롤되고 페이지 전체는 가로 스크롤이 없다.
- 테마: diff 영역은 페이지 테마와 무관하게 항상 다크모드다. 배경은 One Dark Pro Darker의 `#23272e`, 구문색은 highlight.js Atom One Dark 공식 리터럴.
- 상호작용: side-by-side/line-by-line 전환, 코드 폰트 선택(기본값 JetBrains Mono), 파일 접기/펼치기가 동작한다.
