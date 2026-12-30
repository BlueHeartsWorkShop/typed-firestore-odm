[English](./releasing.md)

# 릴리스 {#릴리스}

`@blueheartsworkshop/typed-firestore-odm`의 새 버전을 준비하고 검증해 게시하는 절차입니다. [Release 워크플로](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/.github/workflows/release.yml)는 `package.json`에서 버전을 읽고 OIDC Trusted Publishing으로 npm에 게시합니다.

<ReferenceDiagram variant="release-pipeline" locale="ko" />

::: important 릴리스 시작 방법
`main`을 선택하고 **Actions → Release → Run workflow**를 실행합니다. `publish`를 켜면 워크플로가 npm 게시를 먼저 처리한 뒤 태그와 GitHub Release를 생성합니다. 태그 푸시나 GitHub Release 이벤트로는 게시가 시작되지 않습니다.
:::

## 1. 릴리스 커밋 준비 {#_1-릴리스-커밋-준비}

1. [Semantic Versioning](https://semver.org/)에 따라 `package.json`의 `version`을 갱신합니다. 1.0 이전에는 호환성이 깨지는 변경에 minor 버전을 올립니다.
2. `CHANGELOG.md`와 `CHANGELOG.ko.md`에 날짜와 버전이 같은 `## [X.Y.Z] - YYYY-MM-DD` 제목을 추가하고, 같은 변경 사항을 각 언어로 기록합니다. `AGENTS.md`에 기록한 버전도 갱신합니다.
3. 공개 API나 동작이 바뀌면 두 README와 영향받는 가이드를 같은 커밋에서 갱신합니다. 제목, 표, 예제, 안내 상자는 두 언어에서 같은 구조로 유지합니다. 공개 export와 옵션 변경 사항은 [API 레퍼런스](./api.ko.md)에 반영합니다.
4. 릴리스 커밋을 `main`에 병합합니다. 게시할 커밋의 **CI**가 통과했는지 확인합니다.

## 2. 검증 실행 {#_2-검증-실행}

| 워크플로 | 실행 조건 | 도구 버전 | 검증 및 결과 |
| --- | --- | --- | --- |
| [CI](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/.github/workflows/ci.yml) | Pull request 또는 `main`에 푸시 | Node.js 22, pnpm 12, Temurin JDK 25 | Firestore Emulator 테스트를 포함해 아래 공통 검증을 실행합니다. |
| [Release](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/.github/workflows/release.yml) | `main`에서 수동 실행 | Node.js 24, pnpm 12, Temurin JDK 25, `npm install -g npm@latest`로 npm 갱신 | 공통 검증과 빌드된 진입점의 스모크 테스트를 실행한 뒤 게시를 모의 실행하거나 실제 릴리스를 진행합니다. |
| [Deploy Docs](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/.github/workflows/docs.yml) | `main`에 푸시 또는 수동 실행 | Node.js 22, pnpm 12 | `pnpm docs:build`를 실행하고 `docs/.vitepress/dist`를 업로드해 GitHub Pages에 배포합니다. |

세 워크플로 모두 `ubuntu-latest`에서 실행되며 `pnpm install --frozen-lockfile`로 의존성을 설치합니다. **CI**와 **Release**의 공통 검증을 로컬에서 재현하려면 아래 순서대로 실행합니다. 테스트 환경은 [Firestore Emulator 통합 테스트](./testing.ko.md)를 참고합니다.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm check:release
pnpm test
pnpm test:emulator:exec
```

`pnpm check:release`는 `scripts/check-release.mjs`를 실행하며, 아래 검사 중 하나라도 실패하면 오류로 종료합니다.

| 검사 항목 | 통과 조건 |
| --- | --- |
| 변경 이력 버전 | 각 변경 이력 파일에서 처음 나오는 `## [X.Y.Z]` 릴리스 제목의 버전이 `package.json`과 일치해야 합니다. `[Unreleased]`는 건너뜁니다. |
| 영문·국문 문서 쌍 | `README`, `CHANGELOG`, 스크립트에 등록된 각 가이드의 두 언어 파일이 모두 있어야 하며 경로의 대소문자도 정확해야 합니다. |
| 패키지 진입점 | `exports`가 있어야 합니다. 스크립트는 중첩된 대상 객체를 순회하고, `main`, `module`, `types`도 정의돼 있으면 검사합니다. `null`이나 문자열과 객체 이외의 값은 오류로 처리합니다. 문자열 대상은 `dist/` 아래를 가리켜야 합니다. `dist/`가 존재하면 대상도 정확한 대소문자의 경로에 있어야 합니다. |

빌드 후 릴리스 검사를 실행하면 실제 파일까지 확인할 수 있습니다. 번역 간 내용 일치와 `AGENTS.md` 버전은 별도로 검토합니다.

공통 검증이 끝나면 **Release**는 `dist/index.mjs`, `dist/adapters/memory.mjs`, `dist/yaml/runtime.mjs`, `dist/vite/index.mjs`를 ESM으로 가져오고 `dist/index.cjs`, `dist/yaml/runtime.cjs`, `dist/vite/index.cjs`를 CommonJS로 불러옵니다. 로컬에서 npm 패키지에 포함될 파일을 확인하려면 빌드 후 `npm pack --dry-run`을 실행합니다. `package.json`에 지정된 빌드 결과물 `dist/`, 두 README, 두 변경 이력 파일, `LICENSE`가 포함되는지 확인합니다.

## 3. npm Trusted Publishing 초기 설정 {#_3-npm-trusted-publishing-초기-설정}

npm에 아직 등록되지 않은 패키지라면 이 절차를 한 번 수행합니다. 이미 등록된 패키지는 2단계부터 진행합니다.

1. **npm에 패키지를 등록합니다.** 해당 스코프에 게시 권한이 있는 npm 유지보수자 계정으로 로컬에서 로그인하고, 검증을 마친 빌드로 첫 버전을 게시합니다.

   ```sh
   npm login
   npm publish --access public
   ```

2. **GitHub Actions 워크플로를 등록합니다.** npm CLI 11.15.0 이상과 패키지 쓰기 권한 및 2FA가 설정된 npm 계정을 사용합니다. 아래 명령을 실행한 뒤 2FA 인증을 완료합니다. [npm trust CLI 레퍼런스](https://docs.npmjs.com/cli/v11/commands/npm-trust/)를 참고합니다.

   ```sh
   npm trust github @blueheartsworkshop/typed-firestore-odm \
     --repository BlueHeartsWorkShop/typed-firestore-odm \
     --file release.yml \
     --environment npm \
     --allow-publish
   ```

3. **`main`에서 Release를 실행합니다.** 아래의 모의 실행과 게시 절차를 따릅니다. `package.json`이 여전히 1단계에서 로컬로 게시한 버전을 가리키면 **Release**는 npm 업로드를 건너뛰고 빠진 태그와 GitHub Release를 생성합니다. 최초 OIDC 게시와 provenance 생성은 아직 게시되지 않은 버전에서 이뤄집니다.

`release` 작업은 `npm`이라는 GitHub 환경에서 실행됩니다. `id-token: write` 권한으로 GitHub가 OIDC 토큰을 발급하면 npm은 토큰의 저장소, 워크플로 파일명, 환경이 위에서 등록한 값과 일치하는지 확인합니다. 이 과정에서 발급되는 단기 자격 증명으로 게시하며, `--provenance`는 공개 npm 릴리스에 빌드 출처를 기록합니다. [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)을 참고합니다.

## 4. 모의 실행 및 게시 {#_4-모의-실행-및-게시}

1. **Actions → Release → Run workflow**에서 `main`을 선택하고 기본값대로 `publish`를 끈 채 실행합니다. 검증, 스모크 테스트, 게시 모의 실행 로그를 확인합니다.
2. `main`의 버전과 커밋을 확인하고 유지보수자의 게시 승인을 받습니다. `main`에서 **Release**를 다시 실행하되 이번에는 `publish`를 켭니다. 실행할 때마다 선택한 브랜치를 새로 체크아웃하므로 `main`에 새 커밋이 들어왔다면 게시할 커밋을 다시 확인합니다.
3. OIDC로 게시한 버전과 provenance를 [npm](https://www.npmjs.com/package/@blueheartsworkshop/typed-firestore-odm)에서 확인합니다. `vX.Y.Z`가 릴리스 커밋을 가리키고 [GitHub Release](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/releases)에 자동 생성된 릴리스 노트가 있는지 확인합니다. 문서 변경을 포함했다면 **Deploy Docs**의 결과를 별도로 확인합니다.

| 실행 모드 | 게시 동작 | 태그 및 GitHub Release |
| --- | --- | --- |
| `publish: false` | `pnpm publish --access public --no-git-checks --dry-run` | 둘 다 건너뜁니다. |
| `publish: true` | `npm view "${PKG_NAME}@${VERSION}" version`으로 해당 버전을 확인하고 이미 게시됐다면 업로드를 건너뜁니다. 그 외에는 `pnpm publish --access public --no-git-checks --provenance`를 실행합니다. | `v$VERSION`을 생성하고 푸시한 뒤 릴리스 노트를 자동 생성해 GitHub Release를 만듭니다. 태그가 이미 있으면 이 단계 전체를 건너뜁니다. |

버전에 `-`가 포함되면 두 모드 모두 게시 명령에 `--tag next`가 추가되며, 새로 생성하는 GitHub Release는 prerelease로 표시됩니다.

::: warning 일부만 완료된 릴리스 다시 실행하기
npm 업로드가 성공했지만 태그 생성에 실패했다면, 다시 실행하기 전에 `main`이 게시하려던 커밋을 가리키는지 확인합니다. 워크플로는 이미 게시된 npm 버전을 건너뜁니다. 태그가 있고 GitHub Release만 빠졌다면, 태그가 게시하려던 커밋을 가리키는지 확인한 뒤 해당 태그에서 GitHub Release를 생성합니다. 태그가 있으면 워크플로를 다시 실행해도 태그 및 릴리스 단계 전체를 건너뜁니다.
:::
