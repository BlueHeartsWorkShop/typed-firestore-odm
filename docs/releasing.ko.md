[English](./releasing.md)

# 릴리스

`typed-firestore-odm` 버전을 준비하고 배포하는 방법이다. 관련 문서: [아키텍처](./architecture.ko.md) · [API 레퍼런스](./api.ko.md)

![릴리스 파이프라인](./images/releasing-pipeline-ko.svg)

## 릴리스 체크리스트

- [ ] working tree가 깨끗하고 `main`에 있다.
- [ ] 버전이 [Semantic Versioning](https://semver.org/)을 따른다(1.0 이전의 breaking change는 minor 버전을 올린다).
- [ ] `package.json`, 두 changelog, 두 README, `AGENTS.md`를 갱신했다.
- [ ] 변경한 모든 문서의 두 언어를 갱신했다.
- [ ] 모든 검증 명령이 통과한다.
- [ ] 패키지 내용을 확인했다(`npm pack --dry-run`).
- [ ] maintainer가 배포를 승인했다.

## 이중 언어 문서 정책

- `docs/`의 모든 문서는 `<name>.md`(영어)와 `<name>.ko.md`(한국어) 한 쌍이며 상단에서 서로 링크한다.
- 두 파일은 **같은 커밋**에서 함께 바꾸고, 제목, 표, 코드 예제, 경고를 동일하게 유지한다.
- 코드, 식별자, 경로, 명령은 두 언어에서 똑같이 쓴다.
- `README.md` / `README.ko.md`와 `CHANGELOG.md` / `CHANGELOG.ko.md`도 한 쌍이다.
- `src/`의 public export, 옵션, 동작이 바뀌면 [api](./api.ko.md)와 영향받는 가이드를 갱신한다.

## 버전 업데이트 절차

1. **`package.json`** — `version`을 바꾼다.
2. **`CHANGELOG.md`** — 날짜가 있는 섹션을 추가한다.

   ```markdown
   ## [0.2.0] - YYYY-MM-DD
   ### Added
   ### Changed
   ### Fixed
   ### Removed
   ```

3. **`CHANGELOG.ko.md`** — 같은 항목을 한국어로 담은 섹션을 추가한다.
4. **`AGENTS.md`** — 기록된 버전과 바뀐 구조·명령을 갱신한다.

사용법이 바뀌면 `README.md`와 `README.ko.md`도 갱신한다.

## 검증

| 명령 | 확인 내용 | 필요 환경 |
| --- | --- | --- |
| `pnpm check:release` | 버전, 문서 쌍, export 대상 | — |
| `pnpm typecheck` | `tsc --noEmit` | — |
| `pnpm build` | `dist/`의 ESM, CJS, 타입 선언 | — |
| `pnpm test` | 단위 테스트 | — |
| `pnpm test:emulator:exec` | Admin·Web 통합 테스트 | JDK 21, `npx`용 네트워크 |

`pnpm check:release`는 `scripts/check-release.mjs`를 실행하며 다음 경우에 실패한다.

- 두 changelog 중 하나의 최신 릴리스 `## [X.Y.Z]` 제목이 `package.json` 버전과 다르다(`[Unreleased]`는 무시).
- `README`, `CHANGELOG`, `docs/` 가이드의 두 언어 중 하나가 없다(파일 이름은 대소문자 구분).
- `exports`, `main`, `module`, `types` 대상이 `dist/` 밖에 있거나, 빌드된 `dist/`에 없다.

`AGENTS.md`와 두 언어의 내용 일치는 검사하지 않는다. export 파일까지 확인되도록 `build` 뒤에 다시 실행한다.

```sh
pnpm install --frozen-lockfile
pnpm check:release
pnpm typecheck
pnpm build
pnpm check:release
pnpm test
pnpm test:emulator:exec
npm pack --dry-run
```

패키지에는 `dist`, `README.md`, `LICENSE`가 배포된다(`package.json`의 `files` 필드).

## GitHub Actions 릴리스 워크플로우

GitHub Actions 워크플로우 (`/.github/workflows/release.yml`)는 수동으로 실행하는 릴리스 워크플로우입니다. **Actions** 탭에서 `publish` 입력값(기본 `false`)와 함께 워크를 디스패치합니다:

- **`publish = false`** (드라이 런): 빌드 검증, 타입 체크, 빌드 및 모든 테스트를 수행한 뒤 드라이 런 publish을 진행합니다. 태그나 GitHub Release는 생성되지 않습니다.
- **`publish = true`**: 풀 릴리스. 검증이 성공하면 npm에 프로벤런스와 함께 게시하고, 태그 `v$VERSION`을 생성(이미 존재하면 건너뜀), 그리고 생성된 노트로 GitHub Release를 생성합니다.

워크플로우는 `github.ref == 'refs/heads/main'`을 강제하며, `npm` GitHub environment와 OIDC Trusted Publishing을 사용합니다(`NPM_TOKEN` 시크릿 불필요). `.github/workflows/release.yml` 전체 정의는 해당 파일을 참조하세요.

## 배포

```sh
git commit -am "chore: release vX.Y.Z"
git tag vX.Y.Z
git push origin main vX.Y.Z
pnpm publish --access public
```

`git commit -a`는 새 파일을 포함하지 않으므로 먼저 `git add`한다. npm 배포는 깔끔하게 되돌릴 수 없으므로 체크리스트를 마친 뒤에만 배포한다.
