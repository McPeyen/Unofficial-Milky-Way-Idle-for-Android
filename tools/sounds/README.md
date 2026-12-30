# The app's sounds

`app/src/main/res/raw/sfx_<id>.ogg`, 27 short effects, made with the `local-sounds` tool (Stable Audio 3 Small, on this
PC) on 30 December 2026. `cues.json` has the prompts. To make them again, or to replace one:

    <local-sounds>/.venv/Scripts/python.exe <local-sounds>/scripts/sfx.py --batch tools/sounds/cues.json --out <folder>
    node tools/sounds/pack.mjs tools/sounds/cues.json <folder> app/src/main/res/raw

`pack.mjs` turns them into mono Ogg files and sets how loud each one is next to the others. For alchemy the first take is
used, the second one was worse.

Licence: the sounds belong to whoever made them (Stability AI Community License). Commercial use needs a free
registration with Stability AI.
