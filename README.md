# Unofficial [Milky Way Idle](https://www.milkywayidle.com) for Android!

*This is not developed by or affiliated with Milky Way Idle's original creator.*

<p align="center">
  <a href="https://www.milkywayidle.com"><img src="fastlane/metadata/android/en-US/images/logo.png" width="150" alt="Milky Way Idle Logo"></a>
</p>

[![GitHub release](https://img.shields.io/github/v/release/McPeyen/Unofficial-Milky-Way-Idle-for-Android?style=flat-square)](https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android/releases)
[![Steam](https://img.shields.io/badge/Steam-Store-blue?style=flat-square)](https://store.steampowered.com/app/3224420/Milky_Way_Idle/)
[![Discord](https://img.shields.io/badge/Discord-Join-7289DA?style=flat-square&logo=discord)](https://discord.com/invite/AmQP4JTNhN)
[![Reddit](https://img.shields.io/badge/Reddit-Community-FF4500?style=flat-square&logo=reddit)](https://www.reddit.com/r/milkywayidle)

**This is an unofficial Android client for Milky Way Idle with an inbuilt script manager!**

## Milky Way Idle Features

Step into Milky Way Idle, a multiplayer idle game that combines classic RPG elements with automated progression and an active community. Level up skills, manage resources, craft equipment, and battle monsters - all while progressing effortlessly, even when offline.

* **Automated Progression:** Queue up a sequence of actions with offline progress of 10+ hours (or days!). No manual grinding - plan smart and play at your own pace.
* **Level Up Skills:** Level up 10 non-combat skills and 7 combat skills. Choose how to allocate your time and resources to optimize your growth.
* **Gather And Craft:** Gather resources and craft them into consumables, equipment, and more.
* **AFK Combat:** Battle monsters, bosses, and dungeons with diverse combat styles while fully AFK. Auto-activate consumables and abilities with configurable conditions.
* **Multiplayer:** Trade valuable items, party up for dungeons, socialize in guilds, and climb the leaderboards.
* **Long-Term Depth:** Unlock hundreds of items, hunt rare drops, enhance your equipment. Enjoy content designed to last months or even years.
* **Active Development:** New features and updates arrive every 1-2 months to expand your journey.

## Unofficial Milky Way Idle for Android Features

- **Made for phones:** The game's side menu becomes a bar at the bottom of the screen, within reach of your thumb.
  - *More* opens every other page. Hold an icon there to add it to the bar or take it off
  - Back closes whatever is open in the game first, and then leaves the app
  - Prefer the game's own menu? Switch *Bottom navigation* off in *App settings*

- **Animated fights and skills:** [Living Combat](app/src/main/assets/bundled) is built in and switched on, with settings that suit phones. Change them with the gear in a battle, or switch it off under *Scripts*

- **Level-ups and rare finds:** A short effect and a vibration when something special happens

- **Alerts:** Notifications when you go idle, get a whisper, sell something on the market and more. Pick the ones you want in *App settings*
  - They arrive while the app is still in memory. Android may close it after a while
  - Android pauses the game soon after you leave the app, and then no alerts arrive. *Stay connected in the background* keeps it running. It is off by default, shows a permanent notification and uses more battery

- **Themes:** Game, Black, Nebula, Ember and Jade

- **Script Manager:** Run userscripts to enhance your gameplay experience. Open it with *More → Scripts*, or from the menu behind your avatar
  - Browse Greasy Fork inside the app and press *Install*
  - Add a script from a link, from a `.js` file, or by writing or pasting code
  - Switch scripts on and off, update, reorder, replace and remove them
  - Scripts that also work on other sites, such as combat simulators, run on those sites when you open them from the game
  - A script that fails says so in the list

- **Toolasha ready to go:** [Toolasha](https://greasyfork.org/en/scripts/562662-toolasha) is in the list but switched off. It downloads when you switch it on

Everything the app adds is for display only. It never plays for you.

## Installation

Download the latest APK release file from this GitHub repository. It needs Android 9 or newer.

## Support

Any changes to the scripts (e.g. enabling, disabling, adding a new one) will require a game reload to take effect. The app offers one when you leave the Script Manager.

If a script stops the game from loading, start it once without scripts from the screen that says it is taking too long.

Whisper me (*McPeyen*) in game or raise an issue here with any problems.

## Building

The project builds with JDK 21 and the Android SDK:

```
./gradlew :app:assembleDebug
./gradlew :app:testDebugUnitTest
```

The debug version installs next to the released app. `tools/bundle-living-combat.mjs` puts a new version of Living Combat into the app.

## Screenshots

### Mobile
[<img src="fastlane/metadata/android/en-US/images/phoneScreenshots/00.png" width=160>](fastlane/metadata/android/en-US/images/phoneScreenshots/00.png)
[<img src="fastlane/metadata/android/en-US/images/phoneScreenshots/01.png" width=160>](fastlane/metadata/android/en-US/images/phoneScreenshots/01.png)
[<img src="fastlane/metadata/android/en-US/images/phoneScreenshots/02.png" width=160>](fastlane/metadata/android/en-US/images/phoneScreenshots/02.png)
[<img src="fastlane/metadata/android/en-US/images/phoneScreenshots/03.png" width=160>](fastlane/metadata/android/en-US/images/phoneScreenshots/03.png)
[<img src="fastlane/metadata/android/en-US/images/phoneScreenshots/04.png" width=160>](fastlane/metadata/android/en-US/images/phoneScreenshots/04.png)
[<img src="fastlane/metadata/android/en-US/images/phoneScreenshots/05.png" width=160>](fastlane/metadata/android/en-US/images/phoneScreenshots/05.png)
[<img src="fastlane/metadata/android/en-US/images/phoneScreenshots/06.png" width=160>](fastlane/metadata/android/en-US/images/phoneScreenshots/06.png)
[<img src="fastlane/metadata/android/en-US/images/phoneScreenshots/07.png" width=160>](fastlane/metadata/android/en-US/images/phoneScreenshots/07.png)
[<img src="fastlane/metadata/android/en-US/images/phoneScreenshots/08.png" width=160>](fastlane/metadata/android/en-US/images/phoneScreenshots/08.png)

## Privacy Policy

Unofficial Milky Way Idle for Android is simply a wrapper application for https://www.milkywayidle.com.
This app collects no data from the user.

## License

[MIT License](https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android/blob/main/LICENSE)
