# The bench

The game's real web client with our modules on it, on this PC. No account and no phone, and nothing is ever sent to the game: its server is played by `page.js`.

## Pictures

    node tools/bench/shot.mjs --view=phone,land --page=combat,inventory --out=<dir>

- Views: `phone` 393x780, `small` 360x640, `land` 851x360, `landwide` 915x412, `fold` 840x760, `tablet` 1280x752, or `all`
- Pages: `all`, or names from `PAGES` in `bench.mjs`. Besides the game's pages there are layers: `item`, `dictionary`, `action`, `zone`, `room`, `orderbook`, `avatar`, `header` (the full header, opened), `profile`, `queue`, `chatmenu`, `opened`, `offline`, `more` (our sheet). Any icon name of the game's navigation works too, such as `cooking`
- `--set='{"theme":"nebula"}'` app settings, `--bare` the game without our modules, `--lang=zh`, `--action=milking|crafting|enhancing`
- `--script=living-combat,stand-in,<file>` userscripts. `stand-in` places elements like those of Toolasha and MWITools, `tools/bench/header-scripts.user.js` adds what they put into the header
- `--do='<js>'` runs in the page before each picture, `--wait=<ms>` waits before it (Living Combat: 1500)

`report.json` next to the pictures has the boxes of header, content, chat and bar and all console errors. `from: "mods.js"` is ours. The pages of one view share one page load, so a fight started by `combat` goes on behind the pages after it.

## Tests

    import { open, shutdown } from './bench.mjs';
    const g = await open({ view: 'phone', page: 'combat', config: { theme: 'jade' }, scripts: ['living-combat'] });

- `goto(page)`, `tap(sel)`, `hold(sel)`, `swipe(from, to, { ms, stay })`, `lift()`, `keyboard(true)`, `turn('land')`, `back()`, `configure({…})`
- `ev(js)`, `until(js)`, `box(sel)`, `shot(file)`, `settle()`, `say(message)` (from the server)
- `errors`, `ours` (only those of our modules), `native` (messages to the app), `blocked` (requests that were stopped)
- `Header_avatar` in a selector stands for the class of that stem. Points are `[x, y]`
- `close()` every page, `shutdown()` once at the end. More than three pages at a time wait for each other

In the page: `__bench.chat('general', 'hi')`, `fight.start()`, `fight.hit('p0', 'm1', 300, true)`, `fight.stop()`, `finish('holy_milk', 3)`, `setActions([…])`, `opened()`, `welcomeBack()`, and `sent` with what the client wanted to send.

`node --test tools/bench/smoke.test.mjs` opens every page upright and on its side, and proves that nothing gets out. About 25 seconds.

## By hand

`node tools/bench/serve.mjs` and open http://127.0.0.1:4331. Our modules are read again on every reload. Use the browser's device tools for a phone's size.

## What is real

The client, its styles, pictures and texts, downloaded into `.cache/` (git-ignored, asked for anew after 6 hours). Our modules, in the order `PageMods.kt` names them. Roboto, if Android Studio is installed.

## What is made up

- Everything the server says: `world.mjs`. The ids are the game's, all numbers are invented. A new setting of the app belongs into `DEFAULTS` in `files.mjs`; a test says so when it is missing.
- The server answers the queue, chat, market lists, profiles, chests, tasks and settings. It ignores the rest: equipping, buying, enhancing, building, guild.
- Userscripts run without `@match`, `@require` and network, with a few `GM_` functions.

## What does not work

- Empty or nearly so: labyrinth runs, guild trials, buildings and shop, talismans, Find Party, cowbell offers, a dungeon fight.
- It is Edge on a PC, not Android's WebView: no status bar or cut-out, the keyboard only makes the page shorter, and speed says nothing about a phone.
- In a fight nobody uses up mana or food, and buffs and stuns do not happen.

## Why nothing gets out

`bench.mjs` answers every request of a page itself or stops it, and the browser is started with a rule that no host name resolves. That second fence is there for sockets, which the first one does not see. With `serve.mjs` the page's security policy allows only the bench itself.
