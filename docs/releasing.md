[한국어](./releasing.ko.md)

# Releasing

How to prepare and publish a version of `typed-firestore-odm`. Related: [Architecture](./architecture.md) · [API reference](./api.md)

![Release pipeline](./images/releasing-pipeline-en.svg)

## Release checklist

- [ ] The working tree is clean and on `main`.
- [ ] The version follows [Semantic Versioning](https://semver.org/) (before 1.0, breaking changes bump the minor version).
- [ ] `package.json`, both changelogs, both READMEs and `AGENTS.md` are updated.
- [ ] Both languages of every changed document are updated.
- [ ] All verification commands pass.
- [ ] The package contents are reviewed (`npm pack --dry-run`).
- [ ] Publishing is approved by the maintainer.

## Bilingual documentation policy

- Each document in `docs/` is a pair: `<name>.md` (English) and `<name>.ko.md` (Korean), linked at the top.
- Both change in the **same commit**, with the same headings, tables, code samples and warnings.
- Code, identifiers, paths and commands are identical in both.
- `README.md` / `README.ko.md` and `CHANGELOG.md` / `CHANGELOG.ko.md` are pairs too.
- A change to public exports, options or behavior under `src/` requires updating [api](./api.md) and any affected guide.

## Version bump workflow

1. **`package.json`** — change `version`.
2. **`CHANGELOG.md`** — add a dated section:

   ```markdown
   ## [0.2.0] - YYYY-MM-DD
   ### Added
   ### Changed
   ### Fixed
   ### Removed
   ```

3. **`CHANGELOG.ko.md`** — add the matching section with the same entries in Korean.
4. **`AGENTS.md`** — update the recorded version and anything about structure or commands that changed.

Also update `README.md` and `README.ko.md` when usage changes.

## Verification

| Command | Checks | Requires |
| --- | --- | --- |
| `pnpm check:release` | Versions, document pairs, export targets | — |
| `pnpm typecheck` | `tsc --noEmit` | — |
| `pnpm build` | ESM, CJS and declarations in `dist/` | — |
| `pnpm test` | Unit tests | — |
| `pnpm test:emulator:exec` | Admin and Web integration tests | JDK 21, network for `npx` |

`pnpm check:release` runs `scripts/check-release.mjs`, which fails if:

- the newest released `## [X.Y.Z]` heading in either changelog differs from the `package.json` version (`[Unreleased]` is ignored);
- either language of `README`, `CHANGELOG` or a `docs/` guide is missing (file names are case-sensitive);
- an `exports`, `main`, `module` or `types` target is outside `dist/`, or is missing from a built `dist/`.

It does not check `AGENTS.md` or whether the two languages say the same thing. Run it again after `build`, so that export files are actually verified.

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

The package publishes `dist`, `README.md` and `LICENSE` (the `files` field in `package.json`).

## GitHub Actions Release Workflow

A reusable GitHub Actions workflow (`/.github/workflows/release.yml`) orchestrates the release process. It is triggered manually from the **Actions** tab with an optional `publish` input (default `false`):

- **`publish = false`** (dry run): validates the build, runs typecheck, build, and all tests, then performs a dry-run publish. No tag or GitHub Release is created.
- **`publish = true`**: full release. After successful verification, the workflow publishes to npm with provenance, creates a Git tag `v$VERSION` (skipping if already exists), and creates a GitHub Release with generated notes.

The workflow enforces `if: github.ref == 'refs/heads/main'` and uses npm OIDC Trusted Publishing via the `npm` GitHub environment (no `NPM_TOKEN` secret required). See `.github/workflows/release.yml` for the full definition.

## Publish

```sh
git commit -am "chore: release vX.Y.Z"
git tag vX.Y.Z
git push origin main vX.Y.Z
pnpm publish --access public
```

`git commit -a` does not include new files; `git add` them first. Publishing to npm cannot be cleanly undone, so publish only after the checklist is complete.
