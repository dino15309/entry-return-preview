# Build and release a brand-new iDrive 7 preview

## Upstream references

- [iDrive 7 apps, pinned source](https://github.com/cauliflowermossgrape/idrive7-apps/tree/15736131e39186c15e5e7641c525fbed6d63db68): compare the generated manifest and resource layout of a small, manual-launch foreground app. Reference the implementation; do not inherit capabilities or unrelated permissions.
- [MGU Store publishing contract](https://github.com/robertnisipeanu/mgu-store/blob/mgu-deploy%400.8.35/docs/PUBLISHING.md): source package layout, ID7 targets, catalog and package integrity.
- [Store's own package manifest](https://github.com/robertnisipeanu/mgu-store/blob/mgu-deploy%400.8.35/apps/robertn_store/package/package.json) and [packer](https://github.com/robertnisipeanu/mgu-store/blob/mgu-deploy%400.8.35/tools/oap_pack.js): known reference for required fields versus archive membership. Record the tested versions; do not infer installed versions from an available update listing.
- [Store Phone access documentation](https://github.com/robertnisipeanu/mgu-store/blob/mgu-deploy%400.8.35/native/mgu-updater/README.md#phone-page): parked testing and selectable updater logs.

## Regression gates

1. Validate the exact authored archive and final built manifest, not just loose files: version, separate ID and UUIDs, ID7 support, manual launch, and only preview resources.
2. **0.1.0 regression:** package.json lacked `files`; the real packer failed on `forEach`. The packer's file list must retain the built runner, JS and RHMI resources. Exercise the real linker and packer offline.
3. **0.1.1 regression:** linking against the car's stock SDK succeeded, but BMW rejected the manifest. Validate the presence and types of `oapAppSettings.maxDiskUsage`, `cpuLimit`, `memoryThresholdKB`, `userLoginRequired` and `priority`; compare the complete built manifest with a working small ID7 app. A synthetic SDK test proves packaging, not BMW acceptance.
4. **0.1.2 regression:** the car's SDK linked the archive, then BMW App Manager rejected it with `No manifest.json found`. Require the separate, UI-only SOME/IP manifest in source and the linked archive. Check that `oapAppSettings.someipManifest` points to it and that `files` includes it and the other platform metadata.
5. Keep published artifacts authored-only. Do not include BMW SDK binaries, car logs, tokens, private machine details, or locally linked packages. Verify checksum, size and a clean unauthenticated download before advancing the catalog.
6. A parked test is still required for acceptance, tile rendering, knob highlight versus press, and exact removal. On failure, keep the updater receipt. Avoid retries on a deterministic error.

## Phone-first workflow

GitHub holds the source, changes, and versioned install candidates. Use a GitHub PR for review and a build check before updating the existing public HTTPS catalog. Pushes to main and pull requests run the pinned Store linker and packer on Node 8.9.4 and 8.16.2. They check the archive, built manifest and resources, and run regressions for all three packaging failures. The only SDK input is a synthetic donor created for the test. The same workflow validates the starter on both runtimes.

To get a candidate, use GitHub **Actions → Preview packaging → Run workflow** on main (use GitHub in Safari if your phone app does not show that button). Both jobs should pass and their downloadable authored-only archives should have the same SHA-256. An already-published version reuses its exact existing bytes. A change to that version's source fails until you assign a new version consistently in all three manifests.

A passing run does not publish. Catalog promotion is deliberately separate: upload the checked source archive and update the catalog with its ID, version, size and SHA-256 in one reviewed change. Never publish a synthetic linked output. Once a candidate is published, use the Store phone page to refresh the same catalog URL, install the exact new version while parked, and export the updater log if needed. There is no reason for the phone-side workflow to require a tower, laptop, or Tailscale connection.

## 0.1.2 parked candidate

The build fills the five missing settings using the pinned Store app manifest as a reference. The actual linker and packer were exercised on both Node 8 runtimes with a synthetic donor. The app JavaScript and UI resources are unchanged. See the [test receipt](validation-0.1.2.json). BMW App Manager acceptance and exact removal still require parked testing.


## 0.1.3 parked candidate

Compared the package layout against [Robert's published ID7 app](https://github.com/robertnisipeanu/idrive-apps/tree/547f0e2a3f37fec98d232eb7443ede367bc70d56/apps/robertn_waze_cluster/package) and the [iDrive 7 Apps package builder](https://github.com/cauliflowermossgrape/idrive7-apps/blob/15736131e39186c15e5e7641c525fbed6d63db68/kit/tools/build.py#L630-L656). This preview uses their installation file layout, not their full capability sets:

- `manifest.json`: iDrive 7 screen, resource and entry point interfaces and normal app lifecycle; no vehicle, diagnostics, network, Seats or Comfort interfaces.
- `permissions.json`: normal, app-scoped OAP lifecycle entries only; no change to the platform's trust requirements.
- `npm-shrinkwrap.json`: matching app ID and version, no npm dependencies. The head unit still supplies its own SDK through the Store.
- `config/base.json`: enables the SDK's native screen and tile loading, with no other runtime configuration.

The app ID, UUIDs, JavaScript, icon, text and layout are unchanged. GitHub runs the pinned linker and packer on both Node 8 versions with a synthetic donor. The check compares the exact archived files and policy after linking, but does not exercise BMW's installer or the screen on a car. Test only while parked. If the installer reports another deterministic error, capture the Store log rather than retrying the same artifact.

## 0.1.4 startup candidate

0.1.3 displayed **Loading app** indefinitely on a touchscreen launch. The rotary did not highlight its launcher tile. The preview was removed. The two symptoms may have different causes.

0.1.4 registers foreground status, acknowledges SDK initialization, and preserves the first matching launch request or recovers it from the SDK. It coalesces duplicate launches while opening or visible. The SDK logger records each fixed startup milestone once and the first failing stage without exception text, identifiers, or networking. The tile descriptor, layout, Adaptive/Fixed behavior, and permissions carry over from 0.1.3. [Lifecycle reference](https://github.com/robertnisipeanu/idrive-apps/blob/547f0e2a3f37fec98d232eb7443ede367bc70d56/apps/robertn_waze_cluster/src/robertn_waze_cluster.js#L184-L211)

The pinned Store linker and packer generate a synthetic linked archive. Tests load that archive's generated `runner.js` and linked JavaScript. The synthetic host covers early, recovered and normal launches, duplicate and mismatched events, foreground and visibility reports, focus, press and Back, failure reporting and shutdown. Only the authored source archive appears in the catalog.

After a separately approved parked install, test these in order:

1. Before tapping, rotate through the native **launcher**. Record whether the preview tile highlights and whether adjacent tiles highlight. This is separate from input within the preview.
2. Cold-launch the preview once by touch. Record whether **Loading app** clears and the single native screen starts on **Saved: Adaptive**. If it stalls, preserve the available app startup messages and note the last milestone and first failing stage.
3. On the screen, rotate to **Fixed**. Confirm it previews without committing. Press **Back**, reopen, and confirm the saved value is still Adaptive. Press Fixed to commit, then confirm Back leaves the page. Record **in-app** rotary behavior separately.
4. Use the normal Store removal for the preview ID only, then check the preview is gone and other apps remain healthy. Keep the exact version and sanitized results. The packaged mock does not establish stock SDK behavior, launcher focus or native input delivery.

## 0.1.6 naming release

Drive Routines is the display name in the Store catalog, native launcher and page heading. The launcher and heading resolve the same title in en_GB and en_US. The app ID, tile and resource UUIDs, Store source URL, compact G22 icon, and UI-only runtime carry forward from 0.1.5.

During a separately authorized parked check, refresh the existing Store source and confirm **Drive Routines 0.1.6**. After updating, verify the launcher name and icon size. Try rotary highlight in the launcher before tapping. Open the tile and verify the **Drive Routines** heading. Turn to Fixed to preview it, press to save, and use Back to leave the screen. Offline checks establish the shipped names and resource wiring. Native display and rotary behavior require the parked check.

## 0.1.7 startup release

The app requests foreground status before acknowledging readiness without waiting for the status promise. It reports visibility before opening and accepts input once the screen is visible. It handles stack changes and repaints the saved choice on HMI restoration. Missing RHMI gets an acknowledgement without opening a page. Fixed SDK log messages identify startup, status and opening failures. A ten-second limit applies to each startup step and the wait for a visible screen. A failed open allows a fresh user launch.

Parked check: refresh the existing Store source and confirm Drive Routines 0.1.7. Follow the Store prompts. Try rotary focus on the tile, then press once. Record whether the heading appears and how long it takes. If rotary focus fails, try touch separately. Highlight Fixed, verify Adaptive remains saved, then press to select Fixed. Use Back, reopen and check the saved value within the same app session. If loading persists, record the time, input method and last available ERUI milestone. The offline tests use a synthetic SDK. Native startup and input require an in-car check.

The [0.1.6 catalog](https://github.com/dino15309/entry-return-preview/blob/69b7437d8ea0664c91f843c0b547bb61d88a2883/catalog.json) and versioned archive remain available for reference.

## 0.1.8 startup tracing

A screenless start acknowledges once and can bind a later RHMI host on entry execution. The manager must supply exactly one matching UUID from the app description. The app emits bounded startup milestones to stderr and, once available, the SDK logger. Config flags show unknown when unavailable. The standard linker path remains in use because the stock donor could not be fingerprinted offline.

While parked, refresh the existing source and confirm Drive Routines 0.1.8. Follow the Store prompts. Note the time of one launch and the input method. Open Settings → Logs → journal and download that item promptly. Keep the lines matching Drive Routines 0.1.8, ERUI, deano_entry_return_preview or the new install UID and nearby exceptions. Keep the updater receipt separately. If the screen opens, verify preview, selection, Back and reopen. The first marker runs inside the authored bundle, after the stock loader begins.

## 0.1.9 readiness

The app acknowledges SDK initialization once before loading screen resources. It accepts one manager entry matching its declared UUID even when the entry name is absent. A pending tap survives a screenless start. A new foreground visibility event or tap can resume setup when RHMI becomes available. The current startup record contains at most 64 distinct milestones in the app data directory under deano_entry_return_preview.log. A new process replaces the previous record.

While parked, confirm Drive Routines 0.1.9 in the existing Store source and follow the update prompts. Tap once and note the UTC time. Check Adaptive and Fixed preview, selection, Back and reopening. If loading persists, save the phone journal promptly. The app-local record can be read separately through the existing authorized operator workflow. Save it before another launch. The synthetic SDK tests cover timing and resource failures. Native rendering requires a parked check.

## 0.1.10 native settings preview

Entry Return uses a native list and seat illustration. Highlighting previews Adaptive or Fixed. Selection lasts for the current process. Startup binds callbacks, loads resources and maps the tile before acknowledgement. Setup errors still allow acknowledgement. The startup watchdog records a delay and permits late initialization.

While parked, confirm 0.1.10, launch once and test focus, selection, Back and reopening. If loading persists, preserve the app-local startup log before another launch. Offline tests used a simulated SDK.