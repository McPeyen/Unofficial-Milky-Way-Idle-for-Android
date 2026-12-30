# Next steps: the big release

Written on 30 December 2026, after an audit of the app, Milky Way Animated and landscape mode.

## State on 30 December 2026, evening

Everything below is on the local branch `mobile-overhaul`; nothing is pushed.

| Milestone | State |
|---|---|
| 1. Safe ground | Done. `tools/check-game.mjs`, self-defence, Milky Way Animated in its own local repo (`Projects/Milky-Way-Animated`) |
| 2. Milky Way Animated finished | The ten repairs, the last review round (7.5 to 8.5) and the repair pass are done. Two builds from one command. Open: measurements over an hour, a look in the live game |
| 3. The new frame | Done. After the user's first test it is called Mobile View, is off by default, includes the bottom bar, and is offered once on a card. App settings are a tab in the game. Tried on an emulator with Android 14. Open: the user's second test, the real Toolasha and MWITools |
| 4. Feel | Motion, sound (27 effects) and vibration are in. Sounds were silent for everyone whose ringer is off, and too quiet; both repaired. Open: the user's ears, an hour of fighting |
| 5. Beyond the window | Reminders and widget are done and tested on the phone. The floating window works, but fights were too slow in it (15 pictures a second) |
| 6. Beta and release | README, store text, changelog and tester checklist are written. Open: the user's yes, push, pre-release |

Learnt on the way: the game marks messages that follow a scripted click as automated. Nothing of ours may press anything
that asks the server outside a real tap; `tools/bench/tap.test.mjs` keeps watch.

## Decided

| Question | Decision |
|---|---|
| Milky Way Animated | One source with its own git repo, two builds: Greasy Fork for desktop, and the app with extras |
| Redesign | We own the frame (header, navigation, chat, pop-ups, landscape, motion). The game's pages inside it only get colours, spacing and touch fixes |
| Landscape | Theatre mode |
| Extras | Sound and haptics, floating fight window, queue and offline alarms, gestures and motion |
| Quality bar for Milky Way Animated | Repair the ten known faults, one last round with all six reviewers, one repair pass for anything under 8 |
| Layout | Two views: Classic View, the game's own layout, is the default. Mobile View is ours, with the bottom bar in place of the sidebar. A card offers it once |
| App settings | A tab on the game's own Settings page, no Android screen |
| Sound | Off, offered once on a card. Follows the media volume, not the ringer |
| Release | One big release. The user tests an APK after every milestone, then a public beta for about a week |

Always: display only, nothing is ever sent to the game, no automation. Nothing is pushed before the user has tested it.

## What the audit found

**The app**
- `mobile-overhaul` is 24 commits ahead of `main`, all committed, none pushed. The APK in `app/build` is from 00:04 on 30 December, older than most of them.
- Everything visible is injected into the game's page, and that stays so: the fights, cards and pages only exist there. Native code is for what a page cannot do (sound, vibration, alarms, widget, floating window).
- We find the game's parts by class names. A game update can rename them, and nothing warns us today.
- The game has no sound of its own.

**Milky Way Animated**
- The source parts exist only in `Milkymation/handover/workbench.zip` and a temporary folder. There is no git history.
- The app carries an older copy (551 KB) than the newest build (638 KB). `tools/bundle-milky-way-animated.mjs` patches five places in it for phones.
- It takes its art from the game's page at run time and cuts it into limbs there. That is worth keeping: it follows the game's updates, and no copied game art ends up in a public repo. So "proper assets in the app" means sounds and our own effects, not the game's pictures.
- Greasy Fork allows 2 MB and forbids minified code. Size is fine. A few very long lines should be broken up before publishing.

**Landscape** (measured on the Milky Way Animated test page with the game's real style sheet and our page code, not on a phone)

| Screen | Height for the fight | Cards visible | Notes |
|---|---|---|---|
| Phone upright, 393 x 780 | 388 px | 100 % | good |
| Phone landscape, 851 x 360 | 139 px | first row 66 %, second row 0 % | bottom 46 px of the chat are off the screen |
| Foldable open, 840 x 760 | 374 px | 100 % | fine as it is |
| Tablet, 1280 x 752 | 338 px | 100 % | fine as it is |

- Cause: the game's header (91 px), page (at least 210 px) and chat (at least 105 px) need 406 px, and a phone has about 360. Our bottom bar only shows up to 768 px width, so a phone on its side loses it too.
- The newest Milky Way Animated build loses fighters at exactly this size: after a new wave the second row was neither drawn by the script nor shown by the game. The copy in the app did not do this in the same test.
- Trial with header and chat hidden and a 56 px rail: with five heroes against four monsters every card fits, except the fifth hero's at 61 %.

## Milestones

Each one ends with an APK for the user to test, and with commits on the local branch.

### 1. Safe ground
- Put Milky Way Animated into its own local git repo: unpack the workbench, commit the 26 source parts, build scripts, test page and tests.
- Fresh debug APK of today's state. The user plays with it, so that later faults can be told apart from present ones.
- `tools/check-game.mjs`: reads the game's public files and lists every class name we use that no longer exists. Run before every release.
- Self-defence in `core.js`: if a part of the frame cannot find what it needs, it switches itself off and the game's own layout shows.

**Done when** the source has history, the user has tested the APK, and the check passes against the live game.

### 2. Milky Way Animated finished
- The ten repairs in `Milkymation/handover/README.md`, vanishing fighters and tiny damage numbers first.
- Move the five phone patches into the source as build options, then delete the patching from the bundle tool.
- Let the script announce its moments (hit, crit, kill, skill finished, rare find) as page events. Sound, vibration and the floating window all listen to these.
- Test sizes to add: 851 x 360 and a floating window of about 400 x 225.
- One review round, one repair pass. Then measure speed and memory over an hour, and look at it in the live game.

**Done when** both builds come out of one command, and the measurements are written down.

### 3. The new frame
- **Header:** one line with avatar, current action, progress and time left. Tapping it opens the full header. Today it takes 91 px.
- **Chat:** a sheet that slides over the page, with unread marks on the bar, instead of always taking 182 px.
- **Pop-ups:** the game's item menus and dialogs come up from the bottom, within thumb reach.
- **Theatre mode** for phones on their side (landscape and under about 480 px high): icon rail on the left, a thin status line, fight or skill scene over the full height, chat from the right. The fifth hero needs smaller cards or a third column.
- **Themes** also colour the new parts.
- An off switch for the new frame in App settings, as for the bottom bar today.

**Done when** every page works upright and on its side, with the keyboard open, with Toolasha and MWITools on, and Back closes each new layer.

### 4. Feel
- **Motion:** page transitions, sheets that follow the finger, swiping between the pages on the bar, items flying into the bag, numbers counting up. All off with the system's "remove animations".
- **Vibration** on the script's moments: light on hits, stronger on crits and kills. Off by default in fights, because it runs for hours.
- **Sound:** about 25 short sounds from `local-sounds`, played natively. It mixes with the player's music and follows the media volume (until 30 December it followed the ringer, and nobody heard anything). Volume and groups (fight, skills, rewards) in App settings, and the one-time offer.
- Desktop gets sound later, if at all.

**Done when** an hour of fighting stays smooth on the Mi 9T Pro and battery use is compared with effects off.

### 5. Beyond the game's window
- **Alarms:** when the app goes to the background, work out when the queue ends and when the offline limit is reached, and set a local alarm. No open connection needed. The game's page has the limit (`offlineHourCap`), the queue and the action speeds. Actions without a count end at the offline limit. Running out of materials or food is harder; leave it out at first and say "about".
- **Widget:** current action, time left, and "idle" in a warning colour. It shows what was last known and never logs in by itself.
- **Floating window:** theatre mode without rail and chat. First a half-day trial: does Android's page view keep drawing and stay connected there? If not, this one is dropped and the release goes on without it.

**Done when** alarms arrive with the app closed, also after a restart of the phone.

### 6. Beta and release
- README, store text, screenshots and changelog.
- The user's yes, then push, then a GitHub pre-release for about a week.
- Repairs, the check from milestone 1, the release, and Milky Way Animated on Greasy Fork the same day.

## Order

1 comes first. 2 and 3 touch different repos and can run side by side. 4 needs the events from 2 and the frame from 3. 5 needs theatre mode; the alarms do not and can move forward at any time.

If this gets too long, cut in this order: widget, floating window, swiping between pages.

## Risks

| Risk | Answer |
|---|---|
| One big release means nobody outside tests this for a long time | An APK after each milestone, the beta week, and an off switch for every new part |
| A game update breaks the frame in the middle of it | The check and the self-defence from milestone 1 |
| Heat and battery | 30 pictures a second stays the default in the app, and each milestone is measured |
| Other scripts put their own things into the header | Test with Toolasha and MWITools in milestone 3, before anything is polished |
| Licence of the sound model | The user owns the sounds. Commercial use needs a free registration with Stability AI, so decide first whether the app counts as commercial |

## Still open

- Is Milky Way Animated on Greasy Fork already? The site refused the automated check.
- Should its repo be public?
- Nothing in the landscape table has been seen on a real phone yet. The header on the test page is a stand-in with the game's minimum height.
- The app's own screens (scripts, settings) were not checked in landscape.
