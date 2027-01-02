# Contributing

[한국어](#기여-안내)

Use Node.js 22.18 or later (required by the build and test tools; the published package supports 20 or later), pnpm, and Java 25 for Firestore Emulator tests. Install the locked dependencies and run the project checks:

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm check:release
pnpm test
pnpm test:emulator:exec
pnpm docs:build
```

See the [CI workflow](./.github/workflows/ci.yml) and [release guide](./docs/releasing.md).

## Pull request checklist

- [ ] Keep the change focused and describe its user impact.
- [ ] Run the relevant verification commands and include the results.
- [ ] Keep English and Korean documentation in 1:1 parity, including examples and warnings.
- [ ] Update both `CHANGELOG.md` and `CHANGELOG.ko.md` for user-facing changes.

## 기여 안내

[English](#contributing)

Node.js 22.18 이상(빌드·테스트 도구의 요구이며, 배포 패키지는 20 이상을 지원합니다), pnpm, Firestore Emulator 테스트용 Java 25를 사용합니다. 잠금 파일에 지정된 의존성을 설치하고 프로젝트 검증을 실행합니다.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm check:release
pnpm test
pnpm test:emulator:exec
pnpm docs:build
```

[CI 워크플로](./.github/workflows/ci.yml)와 [릴리스 안내](./docs/releasing.md)를 참고하세요.

### PR 체크리스트

- [ ] 변경 범위를 필요한 부분으로 한정하고 사용자 영향을 설명합니다.
- [ ] 관련 검증 명령을 실행하고 결과를 기록합니다.
- [ ] 예제와 경고를 포함해 영문·한국어 문서의 1:1 대응을 유지합니다.
- [ ] 사용자에게 보이는 변경이면 `CHANGELOG.md`와 `CHANGELOG.ko.md`를 함께 갱신합니다.
