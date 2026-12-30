# What we press

Every press, focus change, key and made-up event of our page modules (`app/src/main/assets/mods/`), what can set it off, and what the game's client may send to its server after it. The client's side was read in the public build of 30 December 2026 (`main.b45419e4.chunk.js`).

The rule: what asks the server happens only inside the player's own event for exactly that. That event is passed along and must be real (`isTrusted`). A tap somewhere else at the same moment does not count. Everything else has to be silent. Whatever is added here belongs into this table and, if it can send anything, into `tools/bench/tap.test.mjs`.

"Tested" means that `tap.test.mjs` compares what the client sends. "Read" means that only its code says so.

| Where | What we do | Set off by | What the client may send | Why that is fine |
| --- | --- | --- | --- | --- |
| `layout.js` `go()`: bar, "More" | press an entry of the game's navigation | the player's tap on that button | what that page asks for, such as `get_social_info`, `get_guild_info`, `get_loot_log`, the market or a leaderboard | the player asked for the page. Tested |
| `layout.js` `go()` without that event | the same, only for the pages in `QUIET` | a swipe over the page, a script that clicks our button | nothing | other pages are refused. Tested |
| `settings.js` `openSettings()` | press the game's Settings through `goTo()`, then our own tab there, and give that the focus | a tap on "App settings", also in the list of scripts, where it comes from the app without an event | nothing | the page is in `QUIET`, the game's tabs are not pressed. Tested |
| `settings.js` Back from the App tab | press the page the player came from | Back | nothing | `goTo()` without an event refuses pages that ask the server. Then the game's own tab stays. Tested |
| `settings.js` the App tab | `aria-selected` off the game's tab while ours is chosen, and on again | a tap on a tab, arrow keys | nothing | only a mark for screen readers. The controls send messages to the app, never to the server |
| `header.js` `openLastSkill()` | press the entry of a skill | a tap on the header line while nothing runs | nothing | skill pages are in `QUIET` |
| `layout.js` "More", News, Patch Notes and the like | press the game's small navigation entry | the player's own tap on it | `update_character_setting` with the time the news were read | needs the real event since this review |
| `layout.js` "More", launchers of scripts | `click()` on the script's button | the player's own tap on it | whatever that script does | needs the real event since this review |
| `layout.js`, `menu.js` script commands | call the function a script has registered | a click on the command | whatever that script does | nothing of the game's is pressed |
| `header.js` the picture on the left | press the avatar | a click on it | nothing | opens a menu |
| `chat.js` `fold()` | press the arrow that folds the game's chat | the start, a new drawing, a change between Classic View and Mobile View, a swipe; or the player's tap on Chat | with the whisper tab open and something unread: `update_character_setting` with `whisperReadTime` | in that state only the player's tap on Chat presses it. Tested |
| `chat.js` the line with the newest whisper | press the whisper tab | the player's own tap on the line | the same | this is what the tap is for. Needs the real event since this review |
| `chat.js` the sheet | focus the field, take the focus from it | "whisper to", "link to chat", opening and closing | nothing | the field has no handler for either |
| `core.js` `closeLayer()`: windows of the game | press the cross, or the background | Back, a pull, a tap beside it or on the cross | nothing | all 40 or so close handlers of the client only change what is shown (read). Back is tested on 13 windows |
| the same, a window inside the chat (reporting a message) | press the cross | the same | the chat hears the click too: `whisperReadTime` as above | not pressed while whispers are unread. Back then does nothing, a pull springs back, and the player's tap on the cross goes to the game untouched. Asked again right before the press. Tested |
| `core.js` `closeLayer()`: questions, lists, menus | key Escape on the dialog or the document | Back, a pull, a tap beside it, a slow swipe that brought up a tooltip | nothing | Escape is "no" in a question and "OK" in a mere message. No "no" of the client sends anything (read) |
| `core.js` `closeLayer()`: notes | `mouseout` on what the note explains | Back, the header going up | nothing | only hides the note |
| `core.js` `closeNavigation()` | press the shade beside the game's own side menu | Back | nothing | folds the menu |
| `core.js` `closeScriptPanel()` | press the button of a script's panel that says close or shows a cross | Back | whatever that script does | a guess, see below. Never inside the game's own page |
| `float.js` `showFight()` | press Combat | the floating window opens in a fight | nothing | only from a page in `QUIET`, and not while a dialog is open. Tested |
| `float.js` `showFight()` | press the Battle tab | the floating window opens over the Combat zones | nothing | from no other tab. Tested |
| `float.js` `restore()` | press the page or the zones tab the player had | the floating window closes | nothing | only what `showFight()` has left. Find Party would send `view_party_list`, so it is never left. Tested |
| `frame.js` the tap once more | `touchstart` and `touchend` | the player's quick tap in Mobile View, while a sheet is up, on something that is no control | nothing | only the game's notes listen. Buttons, links, tabs, fields and drag handles are left out |
| `layout.js` "More" | focus into the sheet, and back to its button | the sheet has opened or closed | nothing | fields that lose the focus only tidy up what was typed (read). A field elsewhere keeps it |
| `notify.js` | call the `onclick` of a notification | the player's tap on it in Android | nothing | the client only brings its window to the front |
| `theatre.js`, `dialogs.js` | scroll a field or a list into view | the keyboard, turning the phone | nothing | |
| `save.js` | catch the click on a download link, `mwa-saved` | an export of the game or a script | nothing | the file goes to the app |
| `core.js`, `header.js`, `chat.js` | our own events `mwi-app-back`, `mwa-status`, `mwa-chat` | Back, news in the header or the chat | nothing | the game does not know them |
| `MainActivity.kt` | gives the page the focus | the app comes to the front | nothing | the client listens for the page being visible, not for focus. Coming back it sends its own `ping`, as in any browser |

`celebrate.js`, `feel.js`, `queue.js`, `theme.js`, `view.js` and `motion.js` (apart from the swipe) press nothing. The card with the two views only tells the app what was chosen. Tested.

## Left as it is

- **Panels of scripts.** Back looks for a button that says "close", or a single cross in the panel's upper right corner. Toolasha and MWITools use plain `span` and `div` elements for theirs, so a stricter rule would miss them. A script whose panel shows a single entry with a cross in that corner could lose that entry. A script can prevent this by handling `mwi-app-back`.
- **While a whisper is unread and its tab is open,** Back does not close the window of a report. The player closes it.
