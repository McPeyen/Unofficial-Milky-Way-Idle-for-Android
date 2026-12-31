# The trailer

    node tools/trailer/film.mjs

films every shot again and cuts them into `out/app-trailer.mp4` (1920x1080, 60 pictures a second, no sound), with `out/contact-sheet.png` to look it over. Git ignores `out/`. It takes about ten minutes: four and a half for the emulator, three for the bench, less than three for the cut. Needs Node 24, Edge or Chrome, FFmpeg (`FFMPEG`, else `C:/ffmpeg/bin/ffmpeg.exe`), and for three shots Android Studio with the AVD `Pixel_4a` (`TRAILER_AVD` names another one with root, 1080x2340).

- `--only=chat,pages` films only these and cuts again, `--only=cut` only cuts, `--no-emulator` keeps the emulator's shots as they are, `--no-cut` only films.
- `--stills=4.6,12` draws single moments as `out/still-4.6.png`.
- After a new Milky Way Animated, run the whole command: the emulator's app is built again as well.

## How it works

Everything on the phone's screen is footage of the app. Only the phone's body with its status strip, the finger, the sky and the words are drawn.

- `scenes.mjs` says what happens in each shot from the [bench](../bench/README.md), `world.mjs` has the made-up cast, the three zones and lists as long as in the game.
- `camera.mjs` steps the page's own clock (`clock.js`) one sixtieth of a second per picture, so motion is even however long a picture takes. The finger sends real touches.
- `phone.mjs` films the home screen, the floating window and the script manager in an emulator. It starts it without a window, read-only and without network, and only ever talks to `emulator-5554`. Android and the page run ten times slower while the screen is recorded.
- `stage.js` is the cut: the list `SHOTS` has times, words, the light behind the phone and where the camera goes. `compose.mjs` draws it at 3840x2160 and brings it down.

The font is Fredoka, under the licence next to it.
