# F-Droid build migration plan

Assessment date: 2026-12-29  
Working branch: `migration/android-native-bootstrap`  
Protected baseline: `audit/fdroid-assets-v4` at `3b10105c9b93b6346c35f92be15655db86a3af6e`

## Findings from the current source

The current GitHub Actions workflow is not yet a suitable F-Droid build recipe:

1. The repository does not contain an `android/` Gradle project or Gradle wrapper. CI creates it at build time with `npx cap add android`.
2. The workflow depends on Node.js 22, `npm ci`, Python/Pillow, Capacitor CLI, Capacitor Assets, Sharp and other npm packages before Android compilation.
3. The local `gastrack-backup-storage` Capacitor plugin is included through `file:plugins/gastrack-backup-storage`; its Android module is registered by Capacitor during project generation/sync.
4. The custom resource script `scripts/android-native-resources.mjs` edits generated Android XML and copies generated PNG assets into the generated Gradle project.
5. The current workflow therefore builds from a combination of committed source plus a dynamically generated native project. A successful GitHub Actions run does not prove that F-Droid can reproduce the APK offline.

## Progress on 2026-12-29

- Created the isolated branch `migration/android-native-bootstrap` from audited commit `3b10105c9b93b6346c35f92be15655db86a3af6e`.
- Added `.github/workflows/android-native-bootstrap.yml`. It generates the Android project using the locked Capacitor CLI, runs the existing native-resource preparation and verification, syncs the local backup plugin, builds debug and unsigned release APKs, checks the release manifest, and uploads a source archive for review.
- Workflow run [52598038231](https://github.com/AvalonPhoenix486/GasTrack/actions/runs/52598038231) completed successfully. The web build, native resource generation, Capacitor sync, local backup plugin registration, debug/release APK compilation, and release manifest permission check all passed.
- The unsigned release APK was built successfully. The workflow's AAPT2 check confirmed that `READ_EXTERNAL_STORAGE` is absent.
- The downloaded artifact was inspected: it contains the generated Android native source archive, a debug APK, and an unsigned release APK. The native archive includes the Gradle wrapper, app module, manifests, resources and Capacitor-generated Gradle settings. Its relative references to the existing repository's `node_modules/` and `plugins/` are intentional; it is an Android subtree archive, not a standalone repository snapshot.
- The first run used the initial workflow revision, which had read-only contents permission and did not commit the generated tree. The workflow has since been revised on this migration branch to use write permission and commit `android/` on a push. A follow-up push-triggered run is required to exercise that commit step.

## Recommended migration strategy

Prefer a checked-in, reviewed Android Gradle project over generating the Android project from scratch during the F-Droid build.

### Stage A: freeze and review the native project

- Generate the Android project from the exact locked Capacitor versions in `package-lock.json`.
- Register and sync the local backup-storage plugin.
- Run the existing resource-generation scripts and verify the final manifest, icons, splash resources, themes, plugin registration and package ID.
- Commit the resulting Android project source, including the Gradle wrapper and wrapper properties, but excluding build outputs, caches, local SDK paths, machine-specific files, and signing secrets.
- Record the exact Capacitor template/tool versions and the source commit used to generate it.
- Review every generated Gradle file and plugin module before treating the project as source.

This is a deliberate source-layout change, not merely an F-Droid metadata tweak. It must be made on this audit branch and validated with the existing GitHub Actions workflow before any release branch is touched.

### Stage B: remove build-time asset generation

- Keep original artwork and source assets in the repository.
- Generate Android launcher icons, splash images, adaptive icon XML and custom theme resources in a controlled preparation step.
- Commit the reviewed generated Android resource files as source inputs, or provide a deterministic generator that can run with all required tools already available offline.
- Ensure the F-Droid Gradle build does not need to download fonts, images, npm packages, or other assets.
- Preserve the asset provenance and attribution in `ASSET-LICENSES.md`.

### Stage C: make JavaScript/web inputs reproducible

The APK embeds the web application under the Android assets directory. The build must therefore include a reproducible TypeScript/web compilation step or use reviewed generated web assets.

Preferred order:
1. Determine whether the F-Droid build environment can provide all pinned Node tooling and npm dependencies as source libraries/cache inputs under its policy.
2. If not, evaluate committing the compiled web output as a reviewed source artifact generated from the exact source revision, with a CI check that regenerates it and fails on a diff.
3. Do not download npm packages or call remote services during the actual offline build phase.
4. Do not commit `node_modules`, npm caches, Gradle caches, or prebuilt APK/AAB files.

The choice between a fully source-built web bundle and a reviewed generated bundle must be tested in the actual F-Droid buildserver environment. Do not assume that a GitHub Actions cache is available to F-Droid.

### Stage D: dependency and offline-build audit

- Pin and document Node, npm, Java, Gradle wrapper, Android Gradle Plugin, compile SDK, build tools and all dependency versions.
- Audit npm packages, Gradle/Maven dependencies, AndroidX artifacts, native libraries and optional platform packages.
- Resolve the two npm `SEE LICENSE` entries and create complete third-party notices.
- Verify that every Gradle dependency is available to the build without network access during the build phase.
- Check for dynamic version selectors, unpinned downloads, remote scripts, generated binaries, and machine-specific absolute paths.
- Run the F-Droid buildserver recipe with network disabled for the build phase, then inspect and compare the resulting APK.

## Required validation gates

Do not call the app F-Droid-ready until all are true:

- [ ] Android Gradle project and wrapper are committed and reviewed as source.
- [ ] A clean checkout can build the app without `npx cap add android`.
- [ ] The local Capacitor plugin is included and its tests pass.
- [ ] Launcher icons, splash screen, manifest and theme match the currently validated APK.
- [ ] JavaScript/web assets are generated reproducibly without network during the build phase.
- [ ] All Gradle/Maven and npm dependencies are pinned and available under F-Droid buildserver rules.
- [ ] Full source and binary dependency license inventory and notices are complete.
- [ ] The project source-code license is selected by the maintainer and added separately from artwork licensing.
- [ ] A real F-Droid buildserver run succeeds and its output is inspected.
- [ ] F-Droid metadata is validated against the exact source commit and tested recipe.

## Protected boundaries

This plan does not change the app's package ID, version name/code, signing identity, `main`, the `v1.0.0` tag/release, or the open draft PR. It does not submit the app to F-Droid.

The application source-code license is still an owner decision. The artwork license in `ASSET-LICENSES.md` does not license the TypeScript, Java, Gradle, or local plugin source.
