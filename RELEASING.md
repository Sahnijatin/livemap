# Releasing

How to publish a new version of `livemap` to npm. A release is published by pushing a version tag: `.github/workflows/release.yml` checks the package and publishes it.

## One-time setup

1. On npmjs.com, open the `livemap` package's **Settings**, then **Trusted Publisher**, and choose **GitHub Actions** with:
   - Organization or user: `Sahnijatin`
   - Repository: `livemap`
   - Workflow filename: `release.yml`
   - Environment: `npm`
2. Optional: in the GitHub repository's **Settings**, then **Environments**, open `npm` (it is created by the first release run) and add yourself as a required reviewer. Each publish then waits for your approval.

No npm token is stored in GitHub. npm checks that the publish comes from this workflow and adds a provenance statement to the package.

## Before you publish

1. Set the version in `package.json` and `package-lock.json` (for example `0.3.0`), and add a matching entry at the top of `CHANGELOG.md`. Merge that to `main`.
2. Make sure CI is green on `main`.

## Publish

```sh
git checkout main && git pull
git tag v0.3.0
git push origin v0.3.0
```

The Release workflow then:

1. Fails if the tag does not match the version in `package.json`.
2. Builds, packs and installs the tarball, and runs the smoke test on Ubuntu and macOS (`npm run smoke`).
3. Builds again, checks licenses and the bundle budget, runs `npm publish --dry-run`, and publishes.

If a step fails, nothing is published. Fix it on `main`, delete the tag (`git push origin :refs/tags/v0.3.0` and `git tag -d v0.3.0`) and tag again.

## Publishing by hand

If the workflow cannot be used, publish from a clean checkout of `main` on your own machine (Node 20 or later):

```sh
npm ci
npm --prefix ui ci
npm run build
npm run licenses:check
npm run smoke
npm publish --dry-run   # check it lists only package.json, README.md, LICENSE and dist/
npm login               # once per machine; opens the browser
npm publish
git tag v0.3.0 && git push origin v0.3.0
```

A tag pushed after a manual publish starts the workflow too; its publish step then fails because the version already exists, which is harmless.

## After publishing

- Check the package page: https://www.npmjs.com/package/livemap
- Check the published version: `npm view livemap version`
- Try it in an empty folder: `npx livemap@latest --help`
- A broken release can be deprecated with `npm deprecate livemap@<version> "<reason>"`. Unpublishing is only possible within 72 hours and is best avoided.
