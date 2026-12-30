# Unofficial Milky Way Idle for Android

Play [Milky Way Idle](https://www.milkywayidle.com/) in an Android WebView. The app opens the browser game with your usual account. It adds phone controls, animations, reminders and a script manager. **It never plays for you.** This fan project is independent of the game's developers.

[Download the APK](https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android/releases/latest) · [What's new](docs/changelog.md) · [Phone checklist](docs/beta-test.md)

## Install or update

1. On Android 9 or newer, open [GitHub Releases](https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android/releases) and download the APK under **Assets** for the release you want.
2. Open the APK. If Android asks, allow your browser or file manager to install apps from this source. Choose **Install** and sign in on the game's own page.
3. To update, leave the app installed. Download the newer APK from the same release page, open it and choose **Update**.

The features below describe the next release. Check the notes on GitHub to see what's in your APK.

## Classic View and Mobile View

The app opens in **Classic View**, the game's own layout with its sidebar. The first time, a card offers **Mobile View**. Tap the one you want. You can change this in **Settings**, under **App**, and the page follows at once. On a tablet or an unfolded phone both look the same: the game's own layout.

Themes, reminders, sound, vibration, Milky Way Animated, scripts and the floating window work in both views. Back closes open panels before you leave the game. You choose the theme in the same place: Game, Black, Nebula, Ember or Jade.

Mobile View changes these things:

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

## Milky Way Animated, sound and vibration

[Milky Way Animated](app/src/main/assets/bundled/milky-way-animated.user.js) is built in and on by default. Watch your character fight in their costume, with their own weapon, and work with their own tools on skill pages. Tap the gear in a battle or open **Settings** in the game and choose **Milky Way Animated**. The phone version starts at 30 frames per second. You can change that, tone down effects or keep the game's original cards.

In **App settings**, choose whether to show effects when you level up or find a rare item. Under **Vibration**, **Taps and rewards** starts on and **Fights** starts off.

**Sound effects** also start off. The app offers them once. You can set the volume and choose fight, skill and reward sounds separately. Sounds play alongside music and follow the media volume, also while the ringer is off.

## Away from the game

Allow notifications and open **App settings** to choose what reaches you.

* **Reminders** work with the app closed. If your queue should finish before the offline limit, the phone can remind you when it ends. Otherwise it can remind you at the limit, 15 minutes before or an hour before. These times are estimates. The app cannot predict when supplies will run out. For combat or actions without a fixed count it uses the offline limit.
* **Live alerts** include whispers, filled market listings and party battles. They stop when Android pauses the game. **Stay connected in the background** keeps the game running, shows a persistent notification and uses more battery. It starts off. While it is on, both reminders pause.
* **Action queue** is a home screen widget. It shows the last known action and counts down to the estimated stop. It then says **Idle**. It never signs in to check for changes. Tap it to open the game.
* **Floating window** is off by default on phones that support picture in picture. Turn it on, close any menus and go Home while your character is busy. Watch the fight, skill scene or action timer. The floating window keeps the game running and uses battery.

## Scripts

Open **Scripts** from your avatar, or from **More** in Mobile View. Choose **Add script**. Use **Find scripts** to browse Greasy Fork and tap **Install**, or add an HTTPS link, choose a `.js` file or paste code. Toolasha is listed but off on a fresh install. It downloads when you first switch it on.

Switch scripts on or off, change their order or remove them. Reload when prompted to apply changes. Commands added by scripts are in the avatar menu, or under **More** in Mobile View. Links to other sites can open inside the app when an enabled script runs there too.

The app checks linked scripts for updates after the game loads if a check is due. You can also choose **Check for updates** in **Scripts**. For a local script, choose **Replace from a .js file**. Milky Way Animated updates with the APK.

If the game takes too long to load, choose **Start without scripts**. That start also uses Classic View, whatever you have chosen. Open **Scripts** and disable the problem script. Choose **Reload game** from your avatar menu to run the remaining scripts again.

## Privacy

You sign in directly with the game. The app keeps settings, scripts and the last reported queue on your phone. Android can back up scripts and app settings. The backup rules exclude WebView data, queue snapshots and reminders.

**Only install scripts you trust.** They can read and change the game page, including account details, and make network requests. Installing or updating a linked script contacts its source and may download libraries. Milky Way Animated reads incoming game messages and loads public artwork. It sends no commands to the game.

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
node --test --test-isolation=none tools/check-game.test.mjs tools/mods.test.mjs tools/queue.test.mjs tools/feel.test.mjs tools/float.test.mjs
node --test tools/bench/smoke.test.mjs
```

The [bench](tools/bench/README.md) downloads public game files and runs them in a desktop browser with a simulated server. It needs no account. Follow the [release checks](docs/checks.md) to check for changes to the game's public files. Use the [beta checklist](docs/beta-test.md) for the phone tests.

## Support and licence

[Report a problem](https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android/issues) with your app version, Android version and the steps that led to it. Leave out private account details.

The app uses the [MIT licence](LICENSE). The game and its artwork belong to Milky Way Idle.
