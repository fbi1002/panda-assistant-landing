---
name: app-release
description: Build, validate, and prepare the Panda delivery-assistant web app and Android APK for a user-requested release. Use when changing app versions, syncing Android assets, building APKs, or diagnosing release-build problems.
---

# App release workflow

Use this workflow for the Panda delivery-assistant app in this repository. Do not publish, tag, commit, or push unless the user explicitly requests that action.

## Before building

1. Read the current Git status and preserve unrelated or user-authored changes.
2. Read `package.json`, `src/features/delivery/app-version.ts`, and `android/app/build.gradle` for the current version and Android version code.
3. If changing the version, update all authoritative version fields and keep the service-worker cache, app label, and manifests aligned. Use the repository checks to find omissions rather than guessing.

## Validate and build the web app

Run the relevant checks for the change. For a release candidate, use:

```sh
npm run check:version
npm run check:encoding
npx tsc --noEmit
npm run lint
npm run test:hud
npm run build
node scripts/android-sync.mjs
```

The static export is written to `out/`. `scripts/android-sync.mjs` copies it into `android/app/src/main/assets/public` and injects the native bridge. Do not hand-edit generated files in that assets directory as a substitute for changing their source.

## Build and verify Android

1. From `android/`, build the requested variant with the installed Gradle executable or the repository's Gradle wrapper if present:

   ```sh
   gradle --no-daemon assembleDebug
   ```

   For a release build, use `assembleRelease` only when the required signing flow is available.
2. Confirm the generated APK's `versionName`, `versionCode`, and application label match the project configuration. Record its file size and SHA-256 checksum.
3. Treat a debug APK as a development/test artifact. Do not describe an unsigned release APK as installable or signed.
4. The tagged GitHub Actions workflow in `.github/workflows/release.yml` builds and signs release APKs using repository secrets. Do not expose, request, or replace signing secrets. If signing is unavailable, report the blocker instead of bypassing it.
5. If no Gradle executable or wrapper is available, stop the Android build and report the missing prerequisite; do not substitute a stale APK.

## Publishing boundaries

- Only publish an APK or create a release when explicitly requested.
- Before publishing, verify that the artifact being uploaded is the newly built APK, not an older file with a current-looking filename.
- After publishing, compare the remote file's SHA-256 (or download and hash it) with the local artifact and report the exact version and result.
- Website source and APK downloads may live on a separate branch or repository history. Inspect the target branch and update only the explicitly requested target; do not merge unrelated histories or force-push.
