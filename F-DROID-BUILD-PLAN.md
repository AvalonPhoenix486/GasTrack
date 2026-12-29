# F-Droid build migration plan

Assessment date: 2026-12-29  
Working branch: `migration/android-native-bootstrap`  
Protected baseline: `audit/fdroid-assets-v4` at `3b10105c9b93b6346c35f92be15655db86a3af6e`

## Confirmed findings

The prior build did not have a committed Android Gradle project. CI generated it with `npx cap add android`, then prepared custom resources, synced Capacitor and built APKs. The build depends on Node/npm and Python tooling before Gradle compilation, so a successful GitHub Actions build alone does not prove F-Droid offline reproducibility.

The local plugin is `file:plugins/gastrack-backup-storage`. Generated Gradle settings refer to `../node_modules/@capacitor/android`, `../node_modules/@capacitor/app`, and `../plugins/gastrack-backup-storage/android`. These paths are expected to resolve from a full repository checkout after locked npm dependencies are installed.

## Progress on 2026-12-29

- Created isolated branch `migration/android-native-bootstrap` from audited baseline `3b10105c9b93b6346c35f92be15655db86a3af6e`.
- The first bootstrap workflow run, [52598038231](https://github.com/AvalonPhoenix486/GasTrack/actions/runs/52598038231), completed successfully.
- Confirmed successful steps: `npm ci` (152 packages audited, zero vulnerabilities in this run), web TypeScript build, Capacitor Android project generation, native resource generation, Capacitor sync, local backup plugin registration, Debug and unsigned Release APK builds, and AAPT2 validation that `READ_EXTERNAL_STORAGE` is absent.
- The build completed with Gradle 8.14.3 and Android Gradle Plugin 8.13.0. The generated project retains app ID `com.avalonphoenix486.gastrack`, versionCode `1`, and versionName `1.0`.
- Artifact [gastrack-android-native-bootstrap](https://github.com/AvalonPhoenix486/GasTrack/actions/runs/52598038231/artifacts/18179190750) was downloaded and inspected. It contains the generated Android source archive, Debug APK, and unsigned Release APK. Artifact ZIP SHA-256: `89a3968967c6da2399207c8380316c26dd6237d1e95c7ffe35594c0d9d49f205`.
- Unsigned Release APK SHA-256: `ec8bf14f0c0127be916a3654917cb9e5e6a35f04b73eaa849bc883d2076f3eaf`. This matches the previously audited unsigned APK. It is not signed and is not for distribution.
- The archive includes Gradle wrapper scripts/JAR/properties, app Gradle configuration, manifest, generated resources, and Capacitor settings. It intentionally excludes build outputs and caches. It is an Android subtree archive, not a standalone repository snapshot.
- The first workflow run used commit `b76ed0b6cf37074f050c3290d79d0b6d255326be`, before the generated-source commit step was added. Current branch head is `36f80ec2e81e35ba9e7e10e20b0600ba4f1f7fee`; the current workflow grants contents write permission and includes a guarded commit step for the generated `android/` source tree. A new push-triggered run is required to validate that step.
- The project source license decision is no longer pending: the maintainer selected GPL-3.0-or-later for project source and the local plugin. Original artwork is separately documented as CC BY-SA 4.0; Gelasio is separately identified under OFL-1.1. Third-party notices remain incomplete.

## Stage A: freeze and review the native project

- Generate the Android project from the locked Capacitor versions in `package-lock.json`.
- Register and sync the local backup-storage plugin.
- Run native resource preparation and verification.
- Commit the generated Android Gradle project and wrapper as source, excluding build outputs, caches, local SDK paths, machine-specific files, and signing secrets.
- Record the generator versions and exact source commit.
- Review Gradle files, manifests, plugin module, generated resources, and binary wrapper provenance.
- Validate a clean checkout can build without `npx cap add android`.

The current workflow now contains a guarded source-commit step on this isolated branch. This step must pass before Stage A is considered complete.

## Stage B: remove build-time asset generation

- Keep original artwork and source assets in the repository.
- Commit reviewed launcher icons, splash images, adaptive icon XML, and theme resources, or prove a deterministic generator can run with all tools available offline.
- Ensure the F-Droid Gradle build does not download fonts, images, npm packages, or other assets.
- Preserve provenance and attribution in `ASSET-LICENSES.md`.

## Stage C: make JavaScript/web inputs reproducible

The APK embeds the web application under Android assets. The build therefore needs a reproducible TypeScript/web compilation step or reviewed generated web assets.

1. Determine whether F-Droid's build environment can provide all pinned Node tooling and npm dependencies as acceptable source inputs/cache.
2. If not, evaluate committing compiled web output as a reviewed generated source artifact, with CI regenerating it and failing on a diff.
3. Do not download npm packages or call remote services during the actual offline build phase.
4. Do not commit `node_modules`, npm caches, Gradle caches, or prebuilt APK/AAB files.

The final choice must be tested in the actual F-Droid buildserver environment.

## Stage D: dependency and offline-build audit

- Pin and document Node, npm, Java, Gradle wrapper, Android Gradle Plugin, compile SDK, build tools, and all dependency versions.
- Audit npm packages, Gradle/Maven dependencies, AndroidX artifacts, native libraries, and optional platform packages.
- Resolve both npm `SEE LICENSE` entries and produce complete third-party notices.
- Verify all Gradle dependencies are available without network access during the build phase.
- Check dynamic version selectors, unpinned downloads, remote scripts, generated binaries, and machine-specific absolute paths.
- Run the F-Droid buildserver recipe with network disabled during the build phase, then inspect and compare the resulting APK.

## Required validation gates

Do not call the app F-Droid-ready until all are true:

- [ ] Generated Android Gradle project and wrapper are committed and reviewed as source.
- [ ] A clean checkout builds without `npx cap add android`.
- [ ] Local Capacitor plugin is included and its tests pass.
- [ ] Launcher icons, splash screen, manifest, and theme match the validated APK.
- [ ] Web assets are reproducible without network during the build phase.
- [ ] Gradle/Maven and npm dependencies are pinned and available under F-Droid buildserver rules.
- [ ] Full source and binary dependency license inventory and notices are complete.
- [ ] GPL-3.0-or-later source licensing and separate artwork/font licensing are correctly represented.
- [ ] A real F-Droid buildserver run succeeds and its output is inspected.
- [ ] F-Droid metadata is validated against the exact source commit and tested recipe.

## Protected boundaries

This plan does not change the app ID, version name/code, signing identity, `main`, the `v1.0.0` tag/release, or the open draft PR. It does not submit the app to F-Droid.
