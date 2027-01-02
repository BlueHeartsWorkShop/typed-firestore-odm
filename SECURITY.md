# Security policy

[한국어](#보안-정책)

## Supported versions

Security fixes are provided for the `1.x` release series.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub Security Advisories for `BlueHeartsWorkShop/typed-firestore-odm`. Include the affected version, environment, reproduction steps, and expected impact. [Report a vulnerability](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/security/advisories/new) · [GitHub reporting guide](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

If GitHub does not offer the private report form, open an issue asking maintainers for a private contact. Keep vulnerability details out of the public issue. [GitHub Issues](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/issues)

## Firestore security boundary

`immutableFields`, `ignoreAttributesAtUpdate`, and client-side schema validation are developer-experience guardrails. They do not authorize or secure requests and are not replacements for Firestore Security Rules. Enforce access control and data integrity requirements in Security Rules and, for trusted server code, in the server's authorization layer.

## 보안 정책

[English](#security-policy)

### 지원 버전

`1.x` 릴리스 계열에 보안 수정 사항을 제공합니다.

### 취약점 제보

`BlueHeartsWorkShop/typed-firestore-odm`의 GitHub Security Advisories에서 취약점을 비공개로 제보해 주세요. 영향을 받는 버전, 환경, 재현 절차, 예상 영향을 포함해 주세요. [취약점 제보](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/security/advisories/new) · [GitHub 제보 안내](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

GitHub에 비공개 신고 양식이 없으면 유지관리자에게 비공개 연락처를 요청하는 이슈를 열어 주세요. 공개 이슈에는 취약점 세부 정보를 적지 마세요. [GitHub Issues](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/issues)

### Firestore 보안 경계

`immutableFields`, `ignoreAttributesAtUpdate`, 클라이언트 측 스키마 검증은 개발 편의를 위한 보호 장치입니다. 요청을 인가하거나 보안을 보장하지 않으며 Firestore Security Rules를 대체하지 않습니다. 접근 제어와 데이터 무결성 요구사항은 Security Rules에, 신뢰된 서버 코드에서는 서버 인가 계층에도 적용하세요.
