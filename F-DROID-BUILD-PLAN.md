# F-Droid build migration plan

Assessment date: 2026-12-29  
Working branch: `migration/android-native-bootstrap`  
Protected baseline: `audit/fdroid-assets-v4` at `3b10105c9b93b6346c35f92be15655db86a3af6e`

## Confirmed findings

The prior build did not have a committed Android Gradle project. CI generated it with `npx cap add android`, then prepared custom resources, synced Capacitor and built APKs. The build depends on Node/npm and Python tooling before Gradle compilation, so a successful GitHub Actions build alone does not prove F-Droid offline reproducibility.

The local plugin is `file:plugins/gastrack-backup-storage`. Generated Gradle settings refer to `../node_modules/@capacitor/android`, `../node_modules/@capacitor/app`, and `../plugins/gastrack-backup-storage/android`. These paths are expected to resolve from a full repository checkout after locked npm dependencies are installed.

## Progress on 2026-12-29

- Created isolated branch `migration/android-native-bootstrap` from audited baseline `3b10105c9b93b6346c35f92be15655db86a3af6e`. Protected branches, tags, release, signing identity, and draft PR remain unchanged.
- Bootstrap run [52598038231](https://github.com/AvalonPhoenix486/GasTrack/actions/runs/52598038231) proved the generated Android project builds: `npm ci`, web build, native resource generation, Capacitor sync, local backup plugin registration, Debug and unsigned Release APKs, and AAPT2 permission validation all passed.
- The first automatic source-commit attempts exposed Git's handling of ignored build directories. The workflow's staging logic was corrected to enumerate only source/configuration files and explicitly include required generated Capacitor registry/configuration files.
- Run [52609650872](https://github.com/AvalonPhoenix486/GasTrack/actions/runs/52609650872) then passed every step, including the guarded commit of the Android project. The generated native project is now committed at [`4dd67718c0b8273133a8c7d659ea8caa0d4e261e`](https://github.com/AvalonPhoenix486/GasTrack/commit/4dd67718c0b8273133a8c7d659ea8caa0d4e261e).
- The committed `android/` tree includes the Gradle wrapper scripts/JAR/properties, Gradle settings/build files, app manifest and Java entry point, reviewed launcher/splash/theme resources, Capacitor configuration/plugin registry, and the generated Cordova compatibility module configuration. Build outputs, caches, local SDK paths, and signing secrets are excluded.
- Follow-up cleanup removed unused Google Services Gradle plugin resolution and Capacitor's sample tests (the sample instrumented test asserted the wrong application ID). These changes are isolated to the migration branch.
- The project still uses the locked npm dependencies for Capacitor Android, Capacitor App, and the local `gastrack-backup-storage` plugin. The generated Gradle settings point into `node_modules` and the repository's `plugins/` folder; this is a known remaining F-Droid build-system dependency, not an offline-build pass.
- The successful run's artifact [gastrack-android-native-bootstrap](https://github.com/AvalonPhoenix486/GasTrack/actions/runs/52609650872/artifacts/18184255279) was downloaded and inspected. Artifact ZIP SHA-256: `62915e4ff27321a0d12c7633e97050b8f1cb30427a44179f7932eb79a2a3cc09`.
- Unsigned Release APK: 6,300,310 bytes; SHA-256 `ec8bf14f0c0127be916a3654917cb9e5e6a35f04b73eaa849bc883d2076f3eaf`. This matches the previously audited unsigned APK. It is unsigned and not for distribution.
- App ID `com.avalonphoenix486.gastrack`, versionCode `1`, versionName `1.0` remain unchanged. The release APK again passed the check that `READ_EXTERNAL_STORAGE` is absent.
- Current branch head before the next clean-checkout validation is `9128fb95fd4a9f7bd6a30efd14a6168f73f1f2b9`.
- The project source license is `GPL-3.0-or-later`; original artwork is separately documented as `CC BY-SA 4.0`; Gelasio is separately identified under `OFL-1.1`. Complete third-party notices remain outstanding.

## Stage A: freeze and review the native project

- [x] Generate the Android project from the locked Capacitor versions in `package-lock.json`.
- [x] Register and sync the local backup-storage plugin.
- [x] Run native resource preparation and verification.
- [x] Commit the generated Android Gradle project and wrapper as source, excluding build outputs, caches, local SDK paths, machine-specific files, and signing secrets.
- [x] Record the generator versions and exact source commit.
- [x] Review the generated Gradle files, manifest, plugin registry, native resources, and wrapper configuration.
- [ ] Validate a fresh checkout builds using the committed project without running `npx cap add android`.

The next push-triggered validation is deliberately a documentation-only commit: it reruns CI against the branch with the committed Android project already present, so the workflow must reuse that project rather than generate a new one.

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
