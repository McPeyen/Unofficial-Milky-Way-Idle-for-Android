# The bench

The bench loads the game's public web client and adds the app's page scripts. `page.js` plays the server. No account or phone is needed. Run the commands from the project root with Node 24. The tests and screenshots look for Edge or Chrome on Windows. Set `BENCH_BROWSER` to the browser executable if it is elsewhere.

## Pictures

    node tools/bench/shot.mjs --view=phone,land --page=combat,inventory

Pictures go into `tools/bench/out/` by default. Git ignores this folder.

- Views: `phone` 393x780, `small` 360x640, `land` 851x360, `landwide` 915x412, `fold` 840x760, `tablet` 1280x752, or `all`
- Pages: `all`, or names from `PAGES` in `bench.mjs`. Besides the game's pages there are layers: `item`, `dictionary`, `action`, `zone`, `room`, `orderbook`, `avatar`, `header` (the full header, opened), `profile`, `queue`, `chatmenu`, `opened`, `offline`, `more` (our sheet). Any icon name of the game's navigation works too, such as `cooking`
- `--set='{"theme":"nebula"}'` app settings (the bench starts in Mobile View, `{"mobileView":false}` is Classic View), `--bare` the game without our modules, `--lang=zh`, `--action=milking|crafting|enhancing`
- `--script=milky-way-animated,stand-in,<file>` userscripts. `stand-in` places elements like those of Toolasha and MWITools, `tools/bench/header-scripts.user.js` adds what they put into the header
- `--do='<js>'` runs in the page before each picture, `--wait=<ms>` waits before it (Milky Way Animated: 1500)

`report.json` next to the pictures has the boxes of header, content, chat and bar and all console errors. `from: "mods.js"` is ours. The pages of one view share one page load, so a fight started by `combat` goes on behind the pages after it.

## Tests

    import { open, shutdown } from './bench.mjs';
    const g = await open({ view: 'phone', page: 'combat', config: { theme: 'jade' }, scripts: ['milky-way-animated'] });

- `goto(page)`, `tap(sel)`, `hold(sel)`, `swipe(from, to, { ms, stay })`, `lift()`, `keyboard(true)`, `turn('land')`, `back()`, `configure({…})`
- `ev(js)`, `until(js)`, `box(sel)`, `shot(file)`, `settle()`, `say(message)` (from the server)
- `errors`, `ours` (only those of our modules), `native` (messages to the app), `blocked` (requests that were stopped)
- `Header_avatar` in a selector stands for the class of that stem. Points are `[x, y]`
- `first: '<js>'` runs before our modules and the game, for example to take away what an old page view does not have (`old.test.mjs`)
- `close()` every page, `shutdown()` once at the end. More than three pages at a time wait for each other

In the page console, use `__bench.chat('general', 'hi')`, `__bench.fight.start()`, `__bench.fight.hit('p0', 'm1', 300, true)`, `__bench.fight.stop()`, `__bench.finish('holy_milk', 3)`, `__bench.setActions([…])`, `__bench.opened()` or `__bench.welcomeBack()`. Inspect `__bench.sent` to see what the client tried to send.

`node --test tools/bench/smoke.test.mjs` tries the exported `pages` list upright and sideways, in both views. It skips `more` when there is no bar. It also tests that requests to the game API and real sockets are blocked.

`view.test.mjs` compares Classic View with the game without our modules, element by element, and changes the view while something is open. It takes about three minutes.

## On a real phone

`phone.mjs` puts the same made-up server behind the real app. The app's own modules and scripts come from the app, not from this folder. The phone needs USB debugging and no network at all: the tool refuses to start while the phone is online.

    ./gradlew :app:assembleDebug -PdevName=trial
    node tools/bench/phone.mjs smoke
    node tools/bench/phone.mjs measure --scene=fight --view=phone --minutes=1
    node tools/bench/phone.mjs uninstall

- It only touches the app with the ending `.trial` and clears its data at every start.
- The app starts in Classic View. `start()` waits for the card with the two views and taps **Mobile View**. With `mobile_view` or `view_offered` in `settings` there is no card.
- `smoke` opens every page upright and on its side, uses the real keyboard, touch, Back and Home. Pictures and `report.json` go into `tools/bench/out/phone/`, several pages per picture in `sheet-*.png`.
- `measure`: `--scene=fight|skill|float`, `--view=phone|land`, `--effects=off` without userscripts, `--motion=on` shows the page's animations although the phone has them switched off. It writes a line per minute and `measure-*.json`. It keeps the screen on.
- "page" counts the gaps between the page's animation frames, "drawn" is what Android drew for the app (`dumpsys gfxinfo`). The processor's share is of one core, so two busy cores are 200 %.
- `start()` gives tests the interface of `open()`. Differences: `swipe` always lifts the finger, `type(text)` instead of `keyboard()`, `home()`, `front()`, `reload()`, and `back()` tells whether the app is still in front. `native` stays empty, because the messages go to the real app.
- Turning goes through `BenchHook` in `app/src/debug`, which release builds do not have.
- `BENCH_PHONE` names a phone if several are connected, `BENCH_PORT` the port (4401).

## By hand

`node tools/bench/serve.mjs` and open http://127.0.0.1:4331. Our modules are read again on every reload. Use the browser's device tools for a phone's size.

## What is real

The bench downloads the client, styles, pictures and texts into `tools/bench/.cache/`, which Git ignores. A new run reuses files under `/static/` by name. Other public files are due for a refresh after six hours. The bench loads our modules in the order in `PageMods.kt` and uses Roboto if it finds the font.

## What is made up

- Everything the server says: `world.mjs`. The ids are the game's, all numbers are invented. A new setting of the app belongs into `DEFAULTS` in `files.mjs`; a test says so when it is missing.
- The server answers the queue, chat, market lists, profiles, chests, tasks and settings. It ignores the rest: equipping, buying, enhancing, building, guild.
- Userscripts run without `@match`, `@require` and network, with a few `GM_` functions.

## What does not work

- Empty or nearly so: labyrinth runs, guild trials, buildings and shop, talismans, Find Party, cowbell offers, a dungeon fight.
- The desktop browser has no Android status bar or camera cutout. The keyboard only makes the page shorter. For these and for performance there is `phone.mjs`.
- In a fight nobody uses up mana or food, and buffs and stuns do not happen.

## Why nothing gets out

`bench.mjs` answers every request of a page itself or stops it, and the browser is started with a rule that no host name resolves. That second fence is there for sockets, which the first one does not see. With `serve.mjs` the page's security policy allows only the bench itself.
