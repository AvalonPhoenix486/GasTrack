# F-Droid readiness assessment

Assessment date: 2026-12-29  
Audited revision: `5fe1dbb696580f47b3183583908310707437870f`  
Branch: `audit/fdroid-assets-v4`

## Current decision

**Not ready for submission to the main F-Droid repository.** The Android build and storage tests pass, and the release APK no longer requests broad external-storage read permission. The application source license and original artwork provenance are now documented. Dependency notices, full privacy review, and the F-Droid build recipe remain unresolved.

This document is an audit record, not a license grant or permission to publish a release.

## Confirmed technical results

- GitHub Actions Android build succeeded on the audited revision.
- Instrumented backup-storage tests passed on API 28, 29, and 35.
- The unsigned release APK was built and inspected.
- APK permissions include `INTERNET` and `WRITE_EXTERNAL_STORAGE` (limited to API 28); `READ_EXTERNAL_STORAGE` is absent from the final APK permission list.
- The app ID is `com.avalonphoenix486.gastrack`, version name `1.0`, version code `1`.
- The npm dependency audit reported zero known vulnerabilities in the run recorded for this revision.
- The lockfile contains 171 npm package entries. License metadata is present for 170 entries; the local `gastrack-backup-storage` package is project code and declares `GPL-3.0-or-later`. Two `@trapezedev` entries identify their license only as `SEE LICENSE`. The exact `@trapezedev/project` 7.1.13 source revision contains a package-level MIT `LICENSE` file. The exact `@trapezedev/gradle-parse` 7.1.13 source revision has no corresponding package-level license file in the repository tree, so its `SEE LICENSE` declaration remains unresolved until the published tarball and included JAR notices are inspected. Do not close the third-party notice gate based only on repository-level metadata.
- A project-level `LICENSE` file was added on the audit branch with the maintainer-selected `GPL-3.0-or-later` license. The root and local-plugin package metadata declare the same SPDX identifier.
- The Android project is generated during CI by Capacitor rather than committed as a complete Gradle project.

## Legal and licensing gates

### 1. Project source license: owner decision required

The repository has no declared project license. F-Droid requires a clearly identified FOSS license for the application. The project owner selected **GNU General Public License v3.0 or later**. The complete license text is in the root `LICENSE` file, and the SPDX identifier is `GPL-3.0-or-later`. The same license is declared in the root `package.json` and the local backup plugin's package metadata.

The local `gastrack-backup-storage` plugin is project code and is covered by GPL-3.0-or-later; its package metadata now declares the same SPDX identifier.

### 2. Artwork and font provenance: artwork documented, font identified

The project maintainer confirmed that the original GasTrack visual identity and artwork were created by the project team and are not third-party asset-pack material. The project has documented the original artwork under **CC BY-SA 4.0** in `ASSET-LICENSES.md`, including attribution and scope. This license permits redistribution and adaptation, including commercially, subject to attribution and share-alike.

The Gelasio typeface is a separate third-party component, not original GasTrack artwork. Upstream identifies it as designed by Eben Sorkin and licensed under SIL Open Font License 1.1 (`OFL-1.1`). The project now records its source and license in `ASSET-LICENSES.md`. The exact font file/version used by the asset-generation workflow still needs to be pinned and its license notice preserved if the font software itself is redistributed. <https://github.com/SorkinType/Gelasio>

### 3. Third-party package license review

The npm lockfile reports the following license identifiers across the dependency tree:

`0BSD`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `BlueOak-1.0.0`, `ISC`, `LGPL-3.0-or-later`, `MIT`, and `Unlicense`, plus two `SEE LICENSE` entries and the local plugin with no license field.

This is a preliminary metadata inventory only. It is not a legal compatibility determination. In particular:
- Inspect the actual license texts for `@trapezedev/gradle-parse` and `@trapezedev/project`.
- Confirm the applicable licenses and notices for Sharp/libvips and platform-specific optional packages.
- Generate and review a complete notices bundle for npm, Android/Gradle, and any packaged native libraries.
- Confirm that all shipped assets permit redistribution under F-Droid's policy.

## Build reproducibility gates

The current GitHub workflow is a successful CI build, not proof of an F-Droid-compatible reproducible build.

The current process:
1. Installs Node dependencies using `npm ci`.
2. Generates the Android project using `npx cap add android`.
3. Generates native resources and synchronizes Capacitor.
4. Builds Debug and unsigned Release APKs with Gradle.

Before submission:
- Create a documented, pinned command-line build recipe that works from a clean source checkout.
- Test it in the F-Droid buildserver environment, with network access unavailable during the actual build phase.
- Verify that Gradle wrapper, Android Gradle Plugin, Maven dependencies, npm packages, generated resources, and all build tools are obtained through acceptable reproducible sources.
- Ensure no prebuilt binary is silently copied into the APK from an unreviewed source.
- Compare the F-Droid-built APK with an independently produced build and investigate expected nondeterminism.
- Keep generated artifacts out of source control unless the final build recipe explicitly requires a reviewed source artifact.

## Privacy and permissions

The inspected APK requests `INTERNET`; that permission alone does not establish that user data is transmitted. A previous source inspection did not find common analytics/ad SDK markers or obvious external endpoints in the inspected web assets, but that inspection was partial. Before submission, complete a source and dependency review covering native code, transitive dependencies, network requests, and any telemetry behavior.

The storage permission change is validated by the release APK audit. The legacy write permission remains restricted to API 28; the broad read permission is absent.

## F-Droid metadata

Do not create or submit a final metadata entry until the project license and asset redistribution rights are resolved. At minimum, the eventual metadata needs the correct SPDX license identifier, public source repository, full commit hash, version name/code, and a tested build recipe.

## Next implementation plan

The migration steps and technical findings for the native project, offline web assets, dependency pinning, and F-Droid buildserver validation are tracked in [F-DROID-BUILD-PLAN.md](F-DROID-BUILD-PLAN.md). The Android Gradle project is currently generated during CI and is not committed as source; this is a primary reproducibility blocker.

## Evidence

- Android workflow: https://github.com/AvalonPhoenix486/GasTrack/actions/runs/52592736320
- Dependency/assets validation workflow: https://github.com/AvalonPhoenix486/GasTrack/actions/runs/52592736309
- Audited commit: https://github.com/AvalonPhoenix486/GasTrack/commit/5fe1dbb696580f47b3183583908310707437870f
- F-Droid inclusion policy: https://f-droid.org/docs/Inclusion_Policy/
- F-Droid build metadata reference: https://f-droid.org/docs/Build_Metadata_Reference/

## Protected state

This assessment does not merge the draft PR, change `main`, modify the `v1.0.0` tag/release, alter app signing identity, or grant a license to the project or its assets.
