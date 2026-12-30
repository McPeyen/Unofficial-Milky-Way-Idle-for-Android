# The bench

The game's real web client, with our modules on it, on this PC. No account, no phone, and nothing is ever sent to the game: the server is made up.

## Pictures

    node tools/bench/shot.mjs --view=phone,land --page=combat,inventory --out=<dir>

- Views: `phone` 393x780, `small` 360x640, `land` 851x360, `landwide` 915x412, `fold` 840x760, `tablet` 1280x752, or `all`
- Pages: the names in `pages` in `bench.mjs`, or `all`
- `--set='{"theme":"nebula"}'` settings of the app, `--bare` the game without our modules
- `--script=living-combat,stand-in,<file>` userscripts (`tools/bench/header-scripts.user.js` puts into the header what Toolasha and MWITools put there), `--lang=zh`, `--action=combat|milking|crafting|enhancing`
- `--do='<js>'` runs in the page before each picture, `--wait=<ms>` waits before it

`report.json` next to the pictures has the boxes of header, content, chat and bar, and all console errors. `from` says whose they are; `mods.js` is ours.
