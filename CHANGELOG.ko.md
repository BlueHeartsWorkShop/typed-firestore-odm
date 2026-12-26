# 변경 이력

[English](./CHANGELOG.md)

이 프로젝트의 주요 변경 사항을 기록합니다. 형식은 [Keep a Changelog](https://keepachangelog.com/ko/1.1.0/)를 따르며, 버전은 [Semantic Versioning](https://semver.org/lang/ko/spec/v2.0.0.html)을 준수합니다.

## [Unreleased]

## [0.1.0] - 2026-12-27

클린룸 방식으로 새로 작성한 첫 릴리스입니다.

### Added

- Standard Schema v1(Zod v4, Valibot, ArkType 등) 기반 `base` / `get` / `set` 스키마를 받는 `defineModel`.
- `Collection`, `Document`, 불변 `TypedQuery` 빌더, 타입 안전 서브컬렉션, `CollectionGroup`.
- `raw`, `get`, `create`, `set`, `update`, `archive` 모드와 복원 변환을 갖춘 컨버터 파이프라인: 읽기 필터, 불변 필드, update 제외 필드, ID·부모 ID 주입, 자동 타임스탬프, 읽기/쓰기 검증.
- 트랜잭션 기반 보관·복원과 영구 삭제(`purge`)를 지원하는 `ArchiveCollection` 소프트 삭제.
- `runTypedTransaction`과 `createTypedBatch`.
- `WithFieldValue` 타입을 지원하는 SDK 독립 필드 값(`serverTimestamp`, `increment`, `arrayUnion`, `arrayRemove`, `deleteField`).
- 어댑터: Firebase Admin SDK(`typed-firestore-odm/admin`), Firebase Web SDK(`typed-firestore-odm/web`), 인메모리.
- Zod 헬퍼(`typed-firestore-odm/zod`).
- ESM·CommonJS 빌드. `firebase-admin`, `firebase`, `zod`는 선택적 peer dependency.

[Unreleased]: https://github.com/blueheart0/typed-firestore-odm/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/blueheart0/typed-firestore-odm/releases/tag/v0.1.0
