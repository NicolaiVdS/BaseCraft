<p align="center"><a href="../../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.de.md">Deutsch</a> · <a href="README.it.md">Italiano</a> · <a href="README.pt.md">Português</a> · <a href="README.nl.md">Nederlands</a> · <a href="README.pl.md">Polski</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<div align="center">

<img src="../logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>데스크톱 데이터베이스 워크벤치. Microsoft Access의 정신을 잇는 오픈 소스 애플리케이션입니다.</strong><br>
테이블, 쿼리, 양식, 보고서를 하나의 파일에 만들 수 있고, 그 파일은 그대로 일반 SQLite 데이터베이스입니다.<br>
Windows · macOS · Linux</p>

<p>
<a href="../../LICENSE"><img alt="라이선스: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="TypeScript로 작성" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="Windows · macOS · Linux에서 실행" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="계정 불필요, 텔레메트리 없음" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="최신 릴리스" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>웹사이트</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">다운로드</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">UI 목업</a></p>

<img src="../images/screenshot.png" alt="버튼과 매출 차트가 있는 BaseCraft 예제 데이터베이스의 시작 메뉴 양식" width="900">

</div>

BaseCraft는 작은 데이터 애플리케이션을 만드는 Access 방식(테이블, 쿼리, 양식, 보고서, 매크로, 코드)을 현대적인 인터페이스로 되살리며, Windows에 얽매이지 않습니다. 데이터베이스에 담긴 모든 것이 **하나의 파일**에 들어 있고, 그 파일은 어떤 SQLite 도구로도 열 수 있는 일반 SQLite 데이터베이스입니다.

> **상태: 초기 개발 단계.** A~F 단계는 프리뷰 0.9.3에서 완료되었으며, Access 가져오기도 포함됩니다. 1.0 이전에는 호환성을 깨는 변경이 있을 수 있습니다.

## 스크린샷

<table>
<tr><td align="center"><img src="../images/orders-form.png" alt="하위 양식이 있는 양식" width="440"><br><sub>하위 양식이 있는 양식</sub></td><td align="center"><img src="../images/report-preview.png" alt="그룹화와 소계가 있는 보고서 미리 보기" width="440"><br><sub>그룹화와 소계가 있는 보고서 미리 보기</sub></td></tr>
<tr><td align="center"><img src="../images/report-design.png" alt="보고서 디자인 보기와 속성 시트" width="440"><br><sub>보고서 디자인 보기와 속성 시트</sub></td><td align="center"><img src="../images/query-design.png" alt="쿼리 디자인" width="440"><br><sub>쿼리 디자인</sub></td></tr>
<tr><td align="center"><img src="../images/relationships.png" alt="관계" width="440"><br><sub>관계</sub></td><td align="center"><img src="../images/datasheet.png" alt="정렬 및 필터를 적용한 데이터시트" width="440"><br><sub>정렬 및 필터를 적용한 데이터시트</sub></td></tr>
<tr><td align="center"><img src="../images/macro-designer.png" alt="매크로 디자이너와 작업 카탈로그" width="440"><br><sub>매크로 디자이너와 작업 카탈로그</sub></td></tr>
</table>

## 왜 BaseCraft인가

데스크톱에서 정형 데이터를 다루는 사람들은 대개 이런 상황에 놓입니다.

- **Excel**은 양식 기반 데이터 입력이나 관계형 데이터를 위해 만들어지지 않았습니다.
- **Access**는 역할을 해내지만 Windows에서만 실행되고, 네트워크로 공유하면 파일이 손상되기 쉽습니다.

목표는 이렇습니다. Excel을 잘 다루는 사람이 코드를 작성하지 않고도 오후 한나절 만에 작은 데이터 입력 애플리케이션(관계가 있는 테이블, 입력 양식, 필터링된 쿼리, 인쇄용 PDF 보고서)을 만들어 동료에게 보낼 수 있어야 합니다.

## 원칙

- **익숙함.** Access와 같은 개체 종류와 개념을 따릅니다. 모든 개체에 디자인 보기와 실행 보기가 있고, QBE 쿼리 그리드, 데이터시트, 속성 시트를 제공합니다.
- **데이터는 당신의 것.** `.basecraft` 파일은 일반 SQLite 데이터베이스입니다. 사용자 테이블은 직접 정한 이름의 실제 SQLite 테이블이며, BaseCraft는 스키마에 사용자 지정 함수나 콜레이션을 넣지 않습니다.
- **기본적으로 안전.** 충돌이 나도 데이터가 손실되지 않으며, 받은 파일의 코드와 매크로는 허용하기 전에는 실행되지 않습니다.
- **혼자 쓸 때는 설치할 것이 없음.** 서버도, Python도, 추가 런타임도 필요 없습니다.
- **다국어.** 인터페이스는 11개 언어(영어, 프랑스어, 스페인어, 독일어, 이탈리아어, 포르투갈어, 네덜란드어, 폴란드어, 일본어, 중국어, 한국어)를 지원하고 다른 언어는 언어 파일로 추가할 수 있으며([docs/translating.md](../translating.md) 참조), 식은 프랑스어 또는 영어로 표시됩니다.

## 현재 동작하는 기능

- 버전이 관리되는 형식과 마이그레이션을 갖춘 `.basecraft` 파일 만들기 및 열기
- 하트비트가 있는 쓰기 잠금. 두 번째 컴퓨터는 파일을 읽기 전용으로 엽니다
- 네트워크 공유 및 동기화 폴더(OneDrive, Dropbox 등) 감지
- 테이블: 디자인 보기(필드 형식, 키, 다중 필드 인덱스, 테이블 유효성 검사 규칙, 무손실 변경), 데이터시트의 테이블 필드 탭
- 데이터시트: 입력, 정렬, 필터, 찾기, 삭제, 행 단위 저장
- 필드 속성: 형식, 기본값, 유효성 검사 규칙 및 유효성 검사 텍스트, 입력 마스크, 조회 필드
- 참조 무결성과 연쇄 동작을 지원하는 관계 창, 식 작성기
- Access 의미 체계를 따르는 식 엔진(파서, 평가기, SQLite 생성기, 도메인 함수 DLookup, DCount, DSum…)
- 쿼리: QBE 그리드와 SQL 보기, 선택, 그룹화, 매개 변수 및 실행 쿼리
- 양식: 디자인 보기, 속성 시트, 컨트롤, 단일 양식, 연속 양식, 데이터시트, 마스터/디테일 하위 양식, 자동 양식
- 보고서: 밴드 디자이너, 그룹화와 합계, 인쇄 미리 보기, PDF 내보내기와 인쇄, 자동 보고서, 식에서 컨트롤 이름 사용, 누적 합계, 중복 내용 숨기기, 필터, 정렬, 페이지 머리글/바닥글 규칙, 페이지 시·되돌릴 때·오류 시 이벤트 (Access와 동일; [Reports](../reports.md) 참조)
- 가져오기: 텍스트 파일(구분 기호 및 고정 너비)과 Excel. 내보내기: 텍스트 파일, Excel, XML, PDF, Word RTF, HTML, dBASE, Word 편지 병합, ODBC 데이터베이스, 개체 하나를 Access로 내보내기. 저장된 데이터 가져오기와 저장된 데이터 내보내기. 개체 잘라내기, 복사, 붙여넣기
- 연결 테이블: 다른 BaseCraft 파일이나 SQLite 파일의 테이블 연결, 연결 테이블 관리자
- 연결된 텍스트 파일(CSV, 구분 기호, 고정 너비)과 Excel 시트(`.xlsx`): 읽기 전용이며 파일이 바뀌면 새로 고침됩니다([docs/linked-files.md](../linked-files.md) 참조)
- Access로 내보내기: 다른 이름으로 저장의 Access 데이터베이스(`.accdb`)가 테이블, 데이터, 관계, 쿼리, 양식, 보고서, 매크로, VBA 코드를 씁니다. Microsoft Access가 있는 Windows가 필요하며, 다른 시스템은 그 PC에서 마무리할 폴더를 씁니다
- 웹 브라우저에서 사용(실험적): Chrome 또는 Edge에서 양식과 보고서를 사용하며, 내 PC나 Docker 또는 Node.js 서버가 제공합니다([docs/web.md](../web.md) 참조)
- 명령줄: `basecraft-cli`는 JSON 스크립트로 데이터베이스를 만들고 수정합니다. 스크립트와 AI 에이전트용입니다([docs/command-line.md](../command-line.md) 참조, 영어)
- 다른 이름으로 저장, 압축 및 복구, `.basecraft` 파일 연결
- 리본, 탐색 창, 탭, 밝은 테마와 어두운 테마
- 파일 › 옵션: 워크스테이션 설정(확인 대화 상자, 최근 데이터베이스, 시작 시 마지막 데이터베이스, 기본 폴더)과 데이터베이스 옵션(메뉴, 바로 가기 메뉴, 특수 키, 상태 표시줄, 탭, 닫을 때 압축), 그리고 Enter 키와 방향 키, 데이터시트의 눈금선, 너비 및 글꼴, 네 자리 연도, 찾기 기본값, 개체 디자이너 기본값(새 필드의 형식과 크기, 자동 인덱스, 자동 조인, 디자이너 글꼴, 선택 동작), 기본 인쇄 여백, 이름 자동 고침(이름 변경의 추적, 수행, 기록) 및 속성 업데이트 옵션

## 로드맵

| 단계 | 내용 |
|---|---|
| **A — Excel 대체** ✅ | 테이블, 관계와 식, 쿼리(QBE + SQL), 양식, PDF 내보내기가 있는 보고서, CSV/Excel 가져오기 및 내보내기, 설치 프로그램 |
| **B — 자동화와 배포** ✅ | 이벤트, 매크로, AutoExec, 런타임 모드(`.basecraftr`: 디자인 접근 없이 데이터베이스 실행) |
| **C — 함께 작업** ✅ | PostgreSQL, SQL Server, SQLite, Access의 연결 테이블, 분할 데이터베이스와 낙관적 잠금이 적용된 공유 데이터 파일, 패스스루 쿼리, 서버로의 마이그레이션 마법사 |
| **D — Python** ✅ | VBA 대신 BaseCraft 개체를 다루는 Python 코드(Pyodide): 모듈, 직접 실행 창, 이벤트, 식 안의 Python 함수, 매크로를 Python으로 변환 |
| **E — Access 가져오기** ✅ | `.mdb` / `.accdb`의 테이블, 데이터, 관계, 쿼리, 양식, 보고서, 매크로, 연결된 테이블은 다시 연결, VBA는 Python으로 변환(변환할 수 없는 부분은 TODO로 표시), 가져오기 보고서 포함. 모든 것을 파일 자체에서 읽습니다(Windows, macOS, Linux. 보호된 VBA 프로젝트는 읽지 않음). Microsoft Access(Windows)나 그것으로 만든 내보내기 폴더도 계속 사용할 수 있습니다 |
| **F — 양식과 보고서의 남은 기능** ✅ | 탭 순서, 테마, 이미지, 차트(ECharts) |
| **G — 브라우저에서 실행** (실험적, 0.9.0) | 웹 브라우저에서 양식과 보고서 사용(디자인 제외), PostgreSQL 또는 SQL Server 백엔드, 계정과 권한 |

계획에 없는 것: VBA 실행(가져올 때 Python으로 변환), 여러 사람의 동시 디자인, 웹 브라우저에서의 디자인, 모바일 버전.

## 다운로드

BaseCraft는 무료 오픈 소스 소프트웨어입니다([AGPL-3.0](../../LICENSE)). Windows, macOS, Linux용 프리뷰 빌드는 [릴리스 페이지](https://github.com/gdsolutions-dev/BaseCraft/releases)에 있습니다. 초기 프리뷰이므로 중요한 데이터는 백업해 두세요.

- **Windows:** `BaseCraft-x.y.z-win-x64.exe`(설치 프로그램) 또는 `.zip`(휴대용). 빌드는 SARL IN SET이 서명했습니다. 인증서가 새것이라 한동안 Windows SmartScreen이 경고할 수 있습니다. *추가 정보*를 선택한 다음 *실행*을 선택하세요.
- **macOS(Apple silicon):** `BaseCraft-x.y.z-mac-arm64.dmg` 또는 `.zip`, Apple의 서명 및 공증을 받았습니다. macOS에서 경고 없이 열립니다(Mac에서 0.8.0 버전으로 확인했습니다).
- **Linux:** `BaseCraft-x.y.z-linux-amd64.deb`(`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`), `BaseCraft-x.y.z-linux-x86_64.AppImage`(실행 권한을 부여한 다음 실행) 또는 `.tar.gz`. ARM64용도 제공됩니다: `-linux-arm64.deb`, `-linux-arm64.AppImage`, `-linux-arm64.tar.gz`. **아직 ARM 기기에서 테스트하지 않았습니다.** 문제가 있으면 이슈로 알려 주세요.

### 런타임 모드: `.basecraftr` 파일

Access의 `.accdr`와 마찬가지로, 확장명 **`.basecraftr`**로 저장한 데이터베이스는 BaseCraft에서 **런타임 모드**로 열립니다. 디자인 보기도 디자인 도구도 없고, Access 가져오기도 없으며, 실행 모드가 항상 켜져 있고, Shift 키로 시작 옵션을 건너뛸 수도 없습니다. 파일 형식은 `.basecraft`(일반 SQLite 데이터베이스)와 같으므로 사용자가 설치할 것은 BaseCraft뿐입니다. BaseCraft는 무료입니다.

1. **데이터베이스를 준비합니다.** BaseCraft의 파일 › 옵션 › 현재 데이터베이스에서 **응용 프로그램 제목**을 설정하고, **양식 표시**에서 열 때 표시할 양식을 선택합니다. 사용자가 양식 안에만 머물러야 한다면 **탐색 창 표시**를 해제합니다. `AutoExec`라는 이름의 매크로는 열 때마다 시작 양식 다음에 실행됩니다.
2. **미리 확인합니다.** **실행 모드로 열기**를 선택한 다음 데이터베이스를 닫고 다시 엽니다. 여는 동안 Shift 키를 누르고 있으면 시작 옵션을 건너뜁니다.
3. **런타임용으로 저장합니다.** 파일 › **런타임용으로 저장 (.basecraftr)**. 검증된 복사본을 만들고, 작업 중인 데이터베이스는 열린 채로 둡니다. 디자인할 때 쓸 `.basecraft` 파일은 보관하세요.
4. **`.basecraftr` 파일을 사용자에게 전달합니다.** 사용자는 [Releases 페이지](https://github.com/gdsolutions-dev/BaseCraft/releases)에서 BaseCraft를 설치합니다. 두 번 클릭하면 런타임 모드로 열립니다(BaseCraft가 `.basecraftr`를 등록하며, Linux에서는 `application/x-basecraft-runtime`을 선언합니다).
5. **매크로와 실행 쿼리:** 각 사용자가 **콘텐츠 사용**을 한 번 클릭하거나, 관리자가 폴더를 신뢰할 수 있는 폴더로 지정합니다(아래 참조).
6. **여러 사용자:** **데이터베이스 분할**로 데이터베이스를 분할한 다음 데이터 파일과 프런트 엔드를 공유 폴더에 둡니다. 프런트 엔드는 런타임용으로 저장하세요. BaseCraft는 공유 폴더의 `.basecraftr` 프런트 엔드를 로컬 복사본에서 엽니다. 공유 폴더의 프런트 엔드를 교체하면 각 워크스테이션이 다음에 열 때 새 버전을 가져옵니다.
7. **BaseCraft를 업데이트한 후:** `.basecraft`를 한 번 열어 업그레이드한 다음 다시 런타임용으로 저장합니다. `.basecraftr` 데이터베이스는 형식을 업그레이드하지 않으며, 업그레이드가 필요하면 열지 않습니다.

런타임 모드는 디자인 변경을 막을 뿐 데이터를 보호하지는 않습니다. `.basecraftr` 파일은 여전히 일반 SQLite 데이터베이스이며, 데이터베이스에서 숨기지 않는 한 탐색 창에 모든 개체가 표시됩니다. Access에서는 `.accdb`의 이름을 `.accdr`로 바꾸지만, BaseCraft에서는 파일 › 런타임용으로 저장을 사용합니다. 검증된 복사본(`VACUUM INTO`)을 만들고 `.basecraft`는 디자인용으로 열린 채로 둡니다.


### 매크로, 실행 쿼리, 신뢰할 수 있는 폴더

열어 본 데이터베이스에서 실행 쿼리, Python, 그리고 데이터베이스에 쓰거나 밖으로 나가는 매크로 동작(SetValue, RunSQL, RunCode, SetWarnings, Echo, 가져오기와 내보내기, 메일, 인쇄, 모듈 열기, 개체 복사·삭제·이름 바꾸기·저장)은 보안 표시줄에서 **콘텐츠 사용**(« Activer le contenu »)을 클릭하거나 파일이 관리자가 승인한 폴더에 있을 때까지 차단됩니다. Access와 같이 안전한 동작만 쓰는 매크로(양식이나 보고서 열기, 메시지 상자, 필터, 임시 변수 등)는 AutoExec을 포함해 바로 실행됩니다. 0.3 이전에 만든 데이터베이스 중 저장된 실행 쿼리가 있는 것은 한 번 확인을 요청합니다.

관리자는 BaseCraft가 읽기만 하는 시스템 파일에 신뢰할 수 있는 폴더를 나열합니다.

- Windows: `%ProgramData%\BaseCraft\trust.json`
- macOS: `/Library/Application Support/BaseCraft/trust.json`
- Linux: `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

이 파일이 있는 폴더는 관리자에게만 쓰기 권한을 주어 만드세요. 그렇지 않으면 모든 사용자가 자기 폴더를 신뢰 대상으로 지정할 수 있습니다.

### 새 버전 알림

BaseCraft는 스스로 네트워크에 연결하지 않습니다. 처음 시작할 때 새 버전이 나오면 알려 드릴지 한 번, 강제 없이 묻습니다. '예'라고 답하기 전까지는 '아니요'입니다. 파일 › 옵션 › 일반 › 새 버전에서 바꿀 수 있으며, **지금 확인**도 그곳에 있습니다. 켜져 있으면 BaseCraft는 기본 프로세스에서 이 저장소의 공개 릴리스 목록(`api.github.com/repos/gdsolutions-dev/BaseCraft/releases`)을 하루에 최대 한 번 GitHub에 요청합니다. 쿠키도 식별자도 없고, 일반적인 `User-Agent`를 사용하며, 최대 10초, 최대 1MB입니다. 사용자나 데이터베이스에 관한 정보는 전송되지 않으며, 다른 웹 페이지와 마찬가지로 GitHub에는 IP 주소가 보입니다. 실패해도 아무 표시가 없습니다. 더 새로운 버전이 있으면 눈에 띄지 않는 막대가 알려 주며, **새로운 기능**(해당 릴리스 페이지를 브라우저에서 엽니다), **나중에**, **이 버전 건너뛰기**를 쓸 수 있습니다. BaseCraft는 아무것도 내려받거나 설치하지 않습니다. 릴리스 노트에 표시 `<!-- basecraft:important -->`(데이터 손실 또는 보안)가 있으면 더 눈에 띄는 막대가 나타나며 영구적으로 건너뛸 수 없습니다. 런타임 데이터베이스(`.basecraftr`), 명령줄, 웹 서버, 브라우저는 확인하지 않습니다. 관리자는 위의 신뢰할 수 있는 폴더 파일에 `"updateCheck": false`를 넣어 모든 사용자의 알림을 끌 수 있습니다.

## 소스에서 빌드

요구 사항: [Node.js](https://nodejs.org/) 24 이상(BaseCraft는 내장 `node:sqlite`를 사용합니다).

```sh
npm install
npm run dev        # start the app in development mode
npm test           # unit tests (Vitest)
npm run typecheck  # TypeScript checks
npm run e2e        # end-to-end tests (Playwright + Electron)
npm run dist:win   # Windows installer and zip, in dist/ (run on Windows)
npm run dist:linux # Linux .deb, AppImage and tar.gz (x64 and ARM64), in dist/ (run on Linux)
npm run dist:mac   # macOS dmg and zip (arm64), in dist/ (run on macOS)
```

스택: Electron, React, TypeScript, Vite, Glide Data Grid, SQLite.

## 문서

- [UI 목업](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)

## 라이선스

[GNU Affero General Public License v3.0](../../LICENSE).

Microsoft Access는 Microsoft Corporation의 상표입니다. BaseCraft는 독립 프로젝트이며 Microsoft와 제휴하거나 Microsoft의 보증을 받은 것이 아닙니다.
