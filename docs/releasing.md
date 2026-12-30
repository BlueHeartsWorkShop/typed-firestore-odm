[한국어](./releasing.ko.md)

# Releasing {#releasing}

Prepare, verify, and publish a version of `@blueheartsworkshop/typed-firestore-odm`. The [Release workflow](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/.github/workflows/release.yml) takes the version from `package.json` and publishes to npm through OIDC Trusted Publishing.

<ReferenceDiagram variant="release-pipeline" locale="en" />

::: important Release entry point
Run **Actions → Release → Run workflow** on `main`. With `publish` enabled, the workflow handles npm publishing first, then creates the tag and GitHub Release. A tag push or GitHub Release event does not trigger publishing.
:::

## 1. Prepare the release commit {#_1-prepare-the-release-commit}

1. Set `version` in `package.json` according to [Semantic Versioning](https://semver.org/). Before 1.0, use a minor bump for breaking changes.
2. Add the same dated `## [X.Y.Z] - YYYY-MM-DD` release heading to `CHANGELOG.md` and `CHANGELOG.ko.md`, with matching entries in each language. Update the version recorded in `AGENTS.md`.
3. For public API or behavior changes, update both READMEs and the affected guides in the same commit. Keep headings, tables, examples, and callouts aligned across languages. Review the [API reference](./api.md) for changes to public exports and options.
4. Merge the release commit into `main`. Confirm that **CI** passed for the commit you intend to publish.

## 2. Run the verification gates {#_2-run-the-verification-gates}

| Workflow | Trigger | Toolchain | Verification and output |
| --- | --- | --- | --- |
| [CI](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/.github/workflows/ci.yml) | Pull request or push to `main` | Node.js 22, pnpm 12, Temurin JDK 25 | Runs the shared checks below, including the Firestore Emulator tests. |
| [Release](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/.github/workflows/release.yml) | Manual dispatch on `main` | Node.js 24, pnpm 12, Temurin JDK 25, npm upgraded with `npm install -g npm@latest` | Runs the shared checks, smoke-tests built entrypoints, then performs a publish dry run or a live release. |
| [Deploy Docs](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/.github/workflows/docs.yml) | Push to `main` or manual dispatch | Node.js 22, pnpm 12 | Runs `pnpm docs:build`, uploads `docs/.vitepress/dist`, and deploys it to GitHub Pages. |

All three workflows run on `ubuntu-latest` and install with `pnpm install --frozen-lockfile`. Reproduce the shared **CI** and **Release** checks in this order. See [Firestore Emulator integration tests](./testing.md) for test setup.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm check:release
pnpm test
pnpm test:emulator:exec
```

`pnpm check:release` runs `scripts/check-release.mjs` and exits with an error when any of these checks fail.

| Check | Rule |
| --- | --- |
| Changelog versions | The first `## [X.Y.Z]` release heading in each changelog must match `package.json`. The script skips `[Unreleased]`. |
| Document pairs | Both languages of `README`, `CHANGELOG`, and each guide listed in the script must exist at their exact-case paths. |
| Package entrypoints | `exports` must be present. The script walks nested target objects and checks `main`, `module`, and `types` when present. It rejects `null` and other non-string, non-object targets. Each string target must point under `dist/`. If `dist/` exists, the target must exist at its exact-case path. |

Run the release check after the build so it verifies files on disk. Review translation parity and the `AGENTS.md` version separately.

After the shared checks, **Release** imports `dist/index.mjs`, `dist/adapters/memory.mjs`, `dist/yaml/runtime.mjs`, and `dist/vite/index.mjs` as ESM and loads `dist/index.cjs`, `dist/yaml/runtime.cjs`, and `dist/vite/index.cjs` through CommonJS. To inspect the npm payload locally, run `npm pack --dry-run` after building. Check for the compiled `dist/` files, both READMEs, both changelogs, and `LICENSE`, as listed in `package.json`.

## 3. Bootstrap npm Trusted Publishing {#_3-bootstrap-npm-trusted-publishing}

Perform this setup once for a package that does not yet exist on npm. If the package already exists, start with step 2.

1. **Create the package on npm.** From a verified build, sign in locally as an npm maintainer with publish access to the scope and publish the first version.

   ```sh
   npm login
   npm publish --access public
   ```

2. **Register the GitHub Actions workflow.** Use npm CLI 11.15.0 or later and an npm account with package write access and 2FA enabled. Run the following command and complete the 2FA prompt. See the [npm trust CLI reference](https://docs.npmjs.com/cli/v11/commands/npm-trust/).

   ```sh
   npm trust github @blueheartsworkshop/typed-firestore-odm \
     --repository BlueHeartsWorkShop/typed-firestore-odm \
     --file release.yml \
     --environment npm \
     --allow-publish
   ```

3. **Run Release from `main`.** Follow the dry-run and publish sequence below. If `package.json` still points to the version published locally in step 1, **Release** skips the npm upload and creates the missing tag and GitHub Release. The first OIDC publish and its provenance require a version that is still unpublished.

The `release` job runs in the GitHub environment named `npm`. Its `id-token: write` permission lets GitHub issue the OIDC identity npm verifies against the repository, workflow filename, and environment registered above. The resulting short-lived credential authorizes the publish, and `--provenance` records the build's origin with the public npm release. See [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/).

## 4. Dry run and publish {#_4-dry-run-and-publish}

1. In **Actions → Release → Run workflow**, select `main` and leave `publish` off. This is the default. Inspect the verification, smoke-test, and publish dry-run logs.
2. Confirm the version and commit on `main` and obtain maintainer approval. Dispatch **Release** again from `main` with `publish` enabled. Each dispatch checks out the selected branch anew, so confirm the commit again if `main` advanced.
3. Verify the version and provenance on [npm](https://www.npmjs.com/package/@blueheartsworkshop/typed-firestore-odm) for an OIDC publish. Confirm that `vX.Y.Z` points to the release commit and that the [GitHub Release](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/releases) has the generated notes. Check **Deploy Docs** separately if the release includes documentation changes.

| Mode | Publish behavior | Tag and GitHub Release |
| --- | --- | --- |
| `publish: false` | `pnpm publish --access public --no-git-checks --dry-run` | Skips both. |
| `publish: true` | Checks the exact version with `npm view "${PKG_NAME}@${VERSION}" version` and skips the upload if it already exists. Otherwise runs `pnpm publish --access public --no-git-checks --provenance`. | Creates and pushes `v$VERSION`, then generates GitHub Release notes. An existing tag skips this entire step. |

A version containing `-` adds `--tag next` to the publish command in both modes and marks the GitHub Release as a prerelease when it is created.

::: warning Retrying a partial release
If the npm upload succeeded but tagging failed, verify that `main` still points to the intended release commit before rerunning. The workflow skips the existing npm version. If the tag exists and only the GitHub Release is missing, verify the tag points to the intended commit and create the GitHub Release from that tag. A rerun skips the entire tag and release step once the tag exists.
:::
