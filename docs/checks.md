# Before a release

Raise `versionCode` and `versionName` in `app/build.gradle.kts` and add the text to `docs/changelog.md` and `fastlane`. After the checks below, sign the build with `powershell -ExecutionPolicy Bypass -File tools\sign-release.ps1` and attach `app-release.apk` to the release on GitHub.

Run these from the app repo after bundling Milky Way Animated. Use Node 24.

```sh
node --test tools/check-game.test.mjs tools/mods.test.mjs
node tools/check-game.mjs
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

The Node tests run offline. If the sandbox blocks subprocesses, add `--test-isolation=none` after `--test`. The live check reads the public page, manifest and JS and CSS chunks in memory. Use `--json` for machine-readable results.

| Exit | What to do |
| --- | --- |
| 0 | The names are present. Test the debug APK too. A name can survive a change in meaning or position. |
| 1 | Follow each file and line under `app/src/main/assets/`. Find the current name in the public build, check how the game uses it and update the selector or handler. Keep class stems without build hashes. Check optional extras too. For Milky Way Animated, carry the fix into its source before the next bundle. Rerun both Node checks. |
| 2 | The check could not finish. Check the error, connection and manifest paths, then retry. |

On the APK, change between Classic View and Mobile View, rotate the phone, open More and press Back. Check that Classic View has the game’s own sidebar, header and chat. Try the affected page with its optional extras enabled. Put the Characters widget on the home screen and tap a character: with the app closed, and with another character playing.

Turn off the phone's animations for the Android tests. Otherwise the loading screen never comes to rest. Run one class at a time.

After an update of the game, go through [what we press](what-we-press.md) and run `node --test tools/bench/tap.test.mjs`. A page or button may now contact the server.

For a missing panel, inspect `window.__mwiApp.health()` and the `[MWI app]` warnings. An active feature waits three seconds for a missing element while the game is visible. It can restart when the element returns. Three exceptions disable it until reload.
