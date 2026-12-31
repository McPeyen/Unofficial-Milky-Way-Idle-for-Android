# Unofficial Milky Way Idle for Android

Play [Milky Way Idle](https://www.milkywayidle.com/) on Android with your usual account. The app adds phone controls, animations, character shortcuts and a script manager. **It never plays for you.** This fan project is independent of the game's developers.

[Download the APK](https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android/releases/latest) · [What's new](docs/changelog.md) · [Phone checklist](docs/beta-test.md)

## Install or update

1. On Android 9 or newer, open [GitHub Releases](https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android/releases) and download the APK under **Assets** for the release you want.
2. Open the APK. If Android asks, allow your browser or file manager to install apps from this source. Choose **Install** and sign in on the game's own page.
3. To update from 1.0 or later, leave the app installed. Download the newer APK from the same release page, open it and choose **Update**.

**Coming from 0.60 or older?** Version 1.0 is a new app with a new signature, so it installs beside the old one. **If you play as a guest, first open Settings in the game in the old app and write down your guest password**, or you lose your character with the old app. Then sign in to the new one, add your scripts again and check that everything works. Then uninstall the old app.

This page describes version 1.1. **About** in **App settings** shows the version you have.

## Classic View and Mobile View

The app opens in **Classic View**, the game's own layout with its sidebar. The first time, a card offers **Mobile View**. Tap the one you want. You can change this in **Settings**, under **App**, and the page follows at once. On a tablet or an unfolded phone, both views use the game's own layout.

Themes, vibration, Milky Way Animated, scripts and the floating window work in both views. Back closes open panels before you leave the game. To see your characters before you leave, turn on **Back goes to character select** under **App**. Choose Game, Black, Nebula, Ember or Jade under **App**.

### Mobile View controls

* **One line at the top** shows your avatar, current action, progress and coins. You can see the time left for timed actions and your health in a fight. Tap the line or pull it down for the full header. Tap **Idle** to return to your last skill.
* **Chat** slides up over the page. A number marks whispers and mentions. A dot marks other new messages. Tap a whisper preview to open the conversation.
* **The bottom bar** holds up to three page shortcuts. It takes the place of the sidebar. Open **More** and hold an icon to add or remove it.

**App settings** in **More** and in your avatar's menu opens the same **App** tab on the game's Settings page.

### Landscape mode

In Mobile View, turn the phone sideways and the fight or skill scene fills the height of the screen. Your pinned pages sit in a strip on the left. Chat opens from the right. A small line in the corner shows the current action. Tap it for the full header.

### Pop-ups from the bottom

In Mobile View, item menus and dialogs come up from the bottom, within reach of your thumb. Pull one down, tap beside it or press Back to close it. Back closes the top one first. For a question that means no.

### Page motion

In Mobile View, pages slide in from the side of the icon you tapped. Swipe sideways to move between your pinned pages. New items fly into the bag. Android's **Remove animations** setting switches all of this off. A swipe skips pages that ask the game's server for something, such as the guild. Tap those.

## Milky Way Animated and vibration

[Milky Way Animated](app/src/main/assets/bundled/milky-way-animated.user.js) is built in and on by default. Watch your character fight in their costume, with their own weapon, and work with their own tools on skill pages. Fighters stop attacking when the last enemy falls.

To change the animations, open **Settings** in the game and choose the **Milky Way Animated** tab. The phone version starts at 30 frames per second. You can change that, tone down effects or keep the game's original cards. **Scenery** has three steps: **Simple** shows cards without a background, **Advanced** one quiet place under a plain sky (the default) and **Full** a whole world, with the Milky Way across the sky, islands far away, and water, leaves and lamps in motion.

In **App settings**, choose whether to show effects when you level up or find a rare item. Under **Vibration**, **Taps and rewards** starts on and **Fights** starts off.

## Characters on your home screen

Open a character once so the app remembers them. To add all your characters at once, visit the game's character page.

The **Characters** widget shows up to four portraits. Tap a portrait to open the game on that character. The widget never refreshes on a timer.

Add the widget from either place.

* On your home screen, open the widget list and choose **Characters**.
* In the game, open **Settings** and choose the **App** tab. Under **Home screen**, tap **Add character widget**.

Press and hold the app icon to see shortcuts for the same characters. Many phones show three of them there. Tap a shortcut to play or drag it to your home screen.

## Away from the game

The game page stops when you leave the app unless you use the floating window. After a minute, the game's connection closes too. It connects again by itself when you come back. The app does nothing in the background and sends no notifications.

On phones that support picture in picture, **Floating window** is off by default. Turn it on in **App settings**, close any menus and go Home while your character is busy. You can watch the fight, skill scene or action timer. The window keeps the game running and uses battery.

## Scripts

Open **Scripts** from your avatar, or from **More** in Mobile View. Choose **Add script**. Use **Find scripts** to browse Greasy Fork and tap **Install**, or add an HTTPS link, choose a `.js` file or paste code. Toolasha is listed but off on a fresh install. It downloads when you first switch it on.

Switch scripts on or off, change their order or remove them. Reload when prompted to apply changes. Commands added by scripts are in the avatar menu, or under **More** in Mobile View. Links to other sites can open inside the app when an enabled script runs there too.

The app checks linked scripts for updates after the game loads if a check is due. You can also choose **Check for updates** in **Scripts**. For a local script, choose **Replace from a .js file**. Milky Way Animated comes with the app and takes later versions from [Greasy Fork](https://greasyfork.org/en/scripts/614091-milky-way-animated) in the same way.

If the game takes too long to load, choose **Start without scripts**. That start also uses Classic View, whatever you have chosen. Open **Scripts** and disable the problem script. Choose **Reload game** from your avatar menu to run the remaining scripts again.

## Privacy

You sign in directly with the game. The app keeps settings, scripts and character details on your phone. Android can back up scripts and app settings. The backup excludes WebView data.

**Only install scripts you trust.** They can read and change the game page, including account details, and make network requests. Installing or updating a linked script contacts its source and may download libraries. The app asks Greasy Fork for a later version of Milky Way Animated about twice a day while you use it. Milky Way Animated reads incoming game messages and loads public artwork. It sends no commands to the game.

## Build

Use JDK 21 and Android SDK Platform 35. Run the Gradle wrapper from the project root. On Windows use `.\gradlew.bat` in place of `./gradlew`.

```sh
./gradlew :app:assembleDebug
```

The APK at `app/build/outputs/apk/debug/app-debug.apk` installs alongside the release with its own data.

[PageMods.kt](app/src/main/java/com/mcpeyen/unofficialmilkywayidle/PageMods.kt) joins the [page scripts](app/src/main/assets/mods) for the WebView. The app already includes Milky Way Animated. To refresh it from a separate build, run `node tools/bundle-milky-way-animated.mjs path/to/milky-way-animated.app.user.js` before building the APK.

## Test

Use Node 24 for the page tests. Run these from the project root.

```sh
./gradlew :app:testDebugUnitTest
node --test --test-isolation=none tools/check-game.test.mjs tools/mods.test.mjs tools/feel.test.mjs tools/float.test.mjs
node --test tools/bench/smoke.test.mjs
```

The [bench](tools/bench/README.md) downloads public game files and runs them in a desktop browser with a simulated server. It needs no account. Follow the [release checks](docs/checks.md) to check for changes to the game's public files. Use the [beta checklist](docs/beta-test.md) for the phone tests.

## Support and licence

[Report a problem](https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android/issues) with your app version, Android version and the steps that led to it. Leave out private account details.

The app uses the [MIT licence](LICENSE). The game and its artwork belong to Milky Way Idle.
