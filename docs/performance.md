# What a fight costs on the phone

Measured on 30 December 2026 on a Mi 9T Pro (Android 10, WebView 123) with `tools/bench/profile.mjs`. Five heroes against four monsters. The unit is ms of processor time per second: 1000 is one core busy all the time. The work on this is not finished.

## Where it goes

`phone.mjs` steps, 20 s each, with the page's frames being counted at the same time, which costs something itself.

| Threads | Upright | Upright, without Living Combat | On its side | Floating | Floating, without |
|---|---|---|---|---|---|
| Page: main | 683 | 332 | 729 | 895 | 598 |
| Page: workers (painting tiles, clearing memory) | 153 | 22 | 157 | 171 | 43 |
| Page: compositor and rest | 142 | 121 | 143 | 136 | 160 |
| App: graphics | 399 | 137 | 533 | 316 | 143 |
| App: RenderThread | 103 | 129 | 101 | 111 | 213 |
| App: rest | 119 | 124 | 116 | 112 | 177 |
| **Page + app** | **978 + 621** | **475 + 390** | **1028 + 750** | **1201 + 539** | **801 + 533** |

On the main thread, upright with Living Combat: scripts 256, styles 124, layout 14. Without it: 71, 128 and 12.

By function, upright (CPU profile, 10 s): Living Combat's `draw` 252 with all it calls, of it the cards (`HUD.frame`) 80, reading positions (`Stage.rect`) 50, damage numbers 42, effects about 40, the bodies (`ink`) 25. The game's own React work 40. Our watchers 18, about 3.6 ms a round.

By trace: 375 tiles a second are painted anew, against 39 without Living Combat. The bars on the cards are the reason.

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

## Steps tried in Living Combat

Two rounds of 14 s for each build, upright. Rounds differed by 1 to 2 %. Each build contains the ones above it.

| Build | Page + app | Extra over none | Kept |
|---|---|---|---|
| Without Living Combat | 803 | | |
| Before | 1577 | 774 | |
| The game's bars stand still behind ours | 1445 | 642 | yes |
| The page sleeps between two pictures | 1408 | 605 | yes |
| Positions read only after a change | 1417 | 614 | no gain |
| Parts of a card looked up once | 1424 | 621 | no gain |
| The action bar slides on layers of its own | 1434 | 631 | no gain |

The two that are kept lower the extra cost by 22 %. The goal is a third, 516 or less.
