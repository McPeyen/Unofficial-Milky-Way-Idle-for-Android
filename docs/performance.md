# What a fight costs on the phone

Measured on 30 December 2026 on a Mi 9T Pro (Android 10, WebView 123) with `tools/bench/profile.mjs`. Five heroes against four monsters. The unit is ms of processor time per second: 1000 is one core busy all the time.

## Before and after

Page and app together, two rounds of 14 s for each build. "Extra" is what Milky Way Animated adds to the game without it. Before: its state 9ef52d4 and the app before the floating window was made lighter. After: the branch `lane/perf` of Milky Way Animated.

| Scene | Without | Before | After | Extra before | Extra after | |
|---|---|---|---|---|---|---|
| Fight, upright | 814 | 1592 | 1262 | 778 | 448 | 42 % less |
| Fight, on its side | 803 | 1743 | 1359 | 940 | 556 | 41 % less |
| Skill page (milking) | 726 | 1089 | 1089 | 363 | 363 | nothing done here |
| Floating window, fight | 1235 | 1724 | 1471 | 489 | 236 | 52 % less |
| Floating window, plain card | | | 445 | | | |

Upright, skill page and floating window were measured two commits before the end of the branch; the last two change nothing there but a safeguard. "After" on its side was measured in a later session than the other two; the same build measured in both came out 4 % higher in the later one.

Pictures of Milky Way Animated's own per second, and how often one took longer than 100 ms:

| Scene | Before | After |
|---|---|---|
| Fight, upright and on its side | 30, none | 30, none to 2 a minute |
| Floating window | 15, 100 a minute | 25, 38 a minute (24 to 26 and 25 to 51 in single rounds) |

**The floating window** was to reach 25 pictures a second without gaps over 100 ms. It reaches the first, just, but not the second. In the trace the long gaps are mostly the game's own work: each blow takes it about 30 ms on the two slow cores that Android leaves to such a window, and the made-up server sends up to four in one go. Sent one by one, 17 gaps a minute were left (one round). The card needs less than a third of the processor time. `FIGHT` in `float.js` chooses between the two.

## The joined state

The same scenes once more on 30 December 2026, after `lane/perf` had been joined with the repairs of Milky Way Animated (0e9a509 there) and the app with those of its second review. One round of 14 s each, with and without Milky Way Animated in turn.

| Scene | Without | With | Extra | Extra before, from the table above | |
|---|---|---|---|---|---|
| Fight, upright | 820 | 1293 | 473 | 778 | 39 % less |
| Fight, on its side | 822 | 1377 | 555 | 940 | 41 % less |
| Floating window, fight | 1241 | 1413 | 172 | 489 | 65 % less |

"Before" is from an earlier session, and one round can be off by several percent, most of all in the floating window: read its 172 as "not worse than the 236 above", not as a new gain.

Milky Way Animated drew 30 pictures a second upright and on its side, none of them later than 100 ms. In the floating window it drew 26, with 30 gaps over 100 ms a minute. The goal of none is still not reached there. Without Milky Way Animated the page itself had 38 such gaps a minute in the same window.

## What was done after the first measurements

| Step | Page + app, upright | |
|---|---|---|
| Start of this round (the two steps kept below) | 1455 | |
| The bars of the cards are drawn on a canvas as fine as the screen, and only when they change | 1293 | kept |
| The timers under the marks move by whole pixels, all cards in one picture | 1279 | kept, within the noise |
| Places are read once in a picture | 1268 | kept, within the noise |

- On its side the faces of the turn order slid along as parts of the page. On layers of their own: 1510 to 1359.
- In the floating window: what lies beside the fight is no longer rendered and our watchers look once a second (`float.js`), canvases as fine as the window instead of more than twice as fine, places read four times a second, no auras, marks and banners. Of these only the simpler picture made a clear difference: 1740 to 1494.
- Tried and left out: writing the game's real class names into our styles instead of `[class*=...]`. It saves about 12 ms/s upright and about 30 in the floating window, in one round each, and breaks when a class is missing in the game's style sheet.

The tables below are from the first measurements, before all of this.

## Where it goes

`phone.mjs` steps, 20 s each, with the page's frames being counted at the same time, which costs something itself.

| Threads | Upright | Upright, without Milky Way Animated | On its side | Floating | Floating, without |
|---|---|---|---|---|---|
| Page: main | 683 | 332 | 729 | 895 | 598 |
| Page: workers (painting tiles, clearing memory) | 153 | 22 | 157 | 171 | 43 |
| Page: compositor and rest | 142 | 121 | 143 | 136 | 160 |
| App: graphics | 399 | 137 | 533 | 316 | 143 |
| App: RenderThread | 103 | 129 | 101 | 111 | 213 |
| App: rest | 119 | 124 | 116 | 112 | 177 |
| **Page + app** | **978 + 621** | **475 + 390** | **1028 + 750** | **1201 + 539** | **801 + 533** |

On the main thread, upright with Milky Way Animated: scripts 256, styles 124, layout 14. Without it: 71, 128 and 12.

By function, upright (CPU profile, 10 s): Milky Way Animated's `draw` 252 with all it calls, of it the cards (`HUD.frame`) 80, reading positions (`Stage.rect`) 50, damage numbers 42, effects about 40, the bodies (`ink`) 25. The game's own React work 40. Our watchers 18, about 3.6 ms a round.

By trace: 375 tiles a second are painted anew, against 39 without Milky Way Animated. The bars on the cards are the reason.

## What switching a part off saves

Three rounds of 8 s in one session, base 1516. The spread between rounds was up to 10 %, so small differences mean nothing.

| Switched off | Page + app |
|---|---|
| The game's hidden bars | 1396 |
| The row with the next action | 1314 |
| All of the card display | 1258 |
| Card display and hidden bars | 1109 |
| The three canvases (still drawn, not shown) | 1418 |
| All styles of our own modules | 1375 |

## Steps tried in Milky Way Animated

Two rounds of 14 s for each build, upright. Rounds differed by 1 to 2 %. Each build contains the ones above it.

| Build | Page + app | Extra over none | Kept |
|---|---|---|---|
| Without Milky Way Animated | 803 | | |
| Before | 1577 | 774 | |
| The game's bars stand still behind ours | 1445 | 642 | yes |
| The page sleeps between two pictures | 1408 | 605 | yes |
| Positions read only after a change | 1417 | 614 | no gain |
| Parts of a card looked up once | 1424 | 621 | no gain |
| The action bar slides on layers of its own | 1434 | 631 | no gain |

The two that are kept lowered the extra cost by 22 %. The goal was a third, 516 or less.
