# AGENTS.md

`typed-firestore-odm` 저장소에서 작업하는 코딩 에이전트를 위한 안내입니다.

## 프로젝트 개요

- Standard Schema v1, 컨버터 파이프라인, Admin/Web/Memory 어댑터를 갖춘 타입 안전 Firestore ODM
- 버전: `1.2.0`
- 런타임: Node.js >= 20, 패키지 매니저: pnpm 12
- 빌드: `tsdown`으로 ESM + CJS 이중 빌드 및 타입 선언 생성
- 라이선스: MIT, 클린룸 구현

## 저장소 구조

| 경로 | 내용 |
| --- | --- |
| `src/index.ts` | 코어 엔트리포인트 (`.`) |
| `src/core/` | 모델, 컬렉션, 문서, 컬렉션 그룹, 아카이브, 트랜잭션 |
| `src/converters/` | 컨버터 파이프라인 |
| `src/schema/` | Standard Schema v1 검증 유틸리티 |
| `src/types/` | Firestore·스키마·경로 타입, 필드 값 sentinel |
| `src/adapters/` | `admin.ts`(`./admin`), `web.ts`(`./web`), `memory.ts`(코어에 포함), 공용 타입 |
| `src/zod/` | Zod 헬퍼 (`./zod`) |
| `tests/unit/` | 단위 테스트 |
| `tests/emulator/` | Firestore Emulator 통합 테스트 |
| `docs/` | 영문 `*.md` / 국문 `*.ko.md` 문서 |
| `scripts/check-release.mjs` | 릴리스 정합성 점검 |

## 엔트리포인트 격리 규칙

- `src/index.ts`는 직접·간접 어느 경로로도 `firebase-admin`, `firebase`, `zod`를 **절대 import하지 않습니다**.
- `src/adapters/index.ts`는 admin·web 어댑터를 re-export하므로 코어에서 import하지 않습니다. 코어는 `adapters/types`(타입 전용)와 `adapters/memory`만 사용합니다.
- SDK 코드는 `src/adapters/admin.ts`, `src/adapters/web.ts`에, Zod 코드는 `src/zod/`에만 둡니다.
- 새 엔트리포인트는 `tsdown.config.ts`의 `entry`와 `package.json`의 `exports`를 함께 수정합니다.
- 세 패키지는 선택적 peer dependency로 유지합니다.

## 검증 명령

```sh
pnpm check:release        # 버전, 변경 이력, 문서 쌍, exports 점검
pnpm typecheck
pnpm build
pnpm test
pnpm test:emulator:exec   # Java 25 필요
```

- 어댑터나 트랜잭션 동작을 바꾸면 에뮬레이터 테스트까지 실행합니다.
- `dist/`의 exports 경로를 확인하려면 `pnpm build` 뒤에 `pnpm check:release`를 실행합니다.

## 릴리스·문서 동기화 체크리스트

- [ ] `package.json`의 `version` 갱신
- [ ] `README.md` / `README.ko.md` 동시 갱신 (예제는 `src/`의 실제 시그니처와 일치)
- [ ] `CHANGELOG.md` / `CHANGELOG.ko.md`에 `## [X.Y.Z] - YYYY-MM-DD` 추가
- [ ] `docs/{architecture,api,converters,adapters,releasing}.md`와 대응하는 `.ko.md` 갱신
- [ ] `AGENTS.md`의 버전·구조·명령 갱신
- [ ] `pnpm check:release && pnpm typecheck && pnpm build && pnpm test && pnpm test:emulator:exec` 통과
- [ ] `pnpm build` 후 `pnpm check:release` 재실행

배포 절차는 [docs/releasing.ko.md](./docs/releasing.ko.md)를 따릅니다. 게시·태그·push는 사용자가 요청한 경우에만 수행합니다.
