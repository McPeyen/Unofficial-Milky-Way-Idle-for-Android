import test from 'node:test';
import assert from 'node:assert/strict';
import { check, collect, readGame } from './check-game.mjs';

test('a new build hash works, a renamed class reports both files and lines', () => {
    const refs = [
        ...collect('mods/core.js', "\ncls('Door_open')\n['_closeButton',\n 'Door_label'].map(cls)"),
        ...collect('bundled/milky-way-animated.user.js', '[class*="Door_"]\n[class*="Door_open__"]'),
    ];
    const game = '.Door_open__new-hash .Page_closeButton__abc .Door_label__xyz{}';
    assert.equal(check(refs, game).checked, 4);
    assert.equal(check(refs, game).failed, 0);
    const { missing, failed } = check(refs, game.replace('Door_open', 'Door_opened'));
    assert.equal(failed, 1);
    assert.deepEqual(missing, [
        { file: 'mods/core.js', line: 2, kind: 'class', name: 'Door_open__' },
        { file: 'bundled/milky-way-animated.user.js', line: 2, kind: 'class', name: 'Door_open__', optional: 'Milky Way Animated' },
    ]);
    assert.equal(check(refs, game.replace('Door_label', 'Door_caption')).missing[0].line, 4);
});

test('literal and generated MUI names are checked, unrelated script classes are skipped', () => {
    const refs = collect('mods/a.js', `
        .MuiModal-root.Mui-selected [class*="MuiTooltip-popper"]
        [class*="mwi-icon"][class*="tm-a"][class*="mwan-x"] cls('mwa-bar')
    `);
    const game = 'slots("MuiModal",["root","backdrop"]); ".Mui-selected"; slots("MuiTooltip",["other"])';
    assert.equal(refs.length, 3);
    assert.deepEqual(check(refs, game).missing.map((r) => r.name), ['MuiTooltip-popper']);
});

test('dispatch methods, callbacks and mapped selectors from the bundle', () => {
    const refs = collect('milky-way-animated.user.js', `
        const HANDLERS = {
            town_joined(m) {},
            town_left: leave,
        };
        ['Home_title', 'Town_title'].map((s) => \`[class*="\${s}"]\`)
    `);
    const game = 'town_joined:join,other_town_left:leave; .Home_titleText__1{}';
    assert.equal(refs.length, 4);
    assert.deepEqual(check(refs, game).missing.map((r) => r.name), ['town_left', 'Town_title']);
});

test('messages, sprites, utility methods and game variables match complete names', () => {
    const refs = collect('mods/foo.js', `
        onMessage("item_received", fn); sprite: 'trees_sprite'; Whole.add('jungle_sprite', {})
        window.localStorageUtil.getInitClientData()
        var(--color-blue-20) var(--mwa-x) --ink:#fff; color:var(--ink)
        style.getPropertyValue('--duration')
    `);
    const game = '"item_received" .x{--color-blue-20:red} /trees_sprite.01.svg localStorageUtil={getInitClientData(){}} {"--duration":1}';
    assert.equal(refs.length, 6);
    assert.equal(check(refs, game).failed, 0);
    assert.equal(check(refs, game.replaceAll(/received|20|sprite|Util|Data|duration/g, '$&0')).failed, 6);
});

test('reads the page, manifest and all distinct chunks with at most six requests in flight', async () => {
    const files = Array.from({ length: 13 }, (_, i) => '/static/' + i + (i % 2 ? '.js' : '.css'));
    let busy = 0, peak = 0;
    const paths = [];
    const { chunks, game } = await readGame(async (url) => {
        const path = new URL(url).pathname;
        paths.push(path);
        peak = Math.max(++busy, peak);
        await new Promise((resolve) => setImmediate(resolve));
        busy--;
        if (path === '/asset-manifest.json') return Response.json({ files: [...files, '/static/x.js.map'], entrypoints: ['static/0.css'] });
        return new Response('content of ' + path);
    });
    assert.equal(chunks, 13);
    assert.equal(peak, 6);
    assert.deepEqual(paths.sort(), ['/', '/asset-manifest.json', ...files].sort());
    for (const path of files) assert.ok(game.includes('content of ' + path));
});

test('a failed chunk, an HTML fallback or a non-static URL fails the read', async () => {
    for (const [path, response, reason] of [
        ['/static/x.js', new Response('', { status: 503 }), /503/],
        ['/static/x.js', new Response('<html>'), /Unexpected content/],
        ['/api/x.js', null, /Unexpected chunk list/],
        ['https://example.org/static/x.js', null, /Unexpected chunk list/],
    ]) {
        await assert.rejects(readGame(async (url) => {
            if (url.endsWith('/')) return new Response('<html>');
            if (url.endsWith('.json')) return Response.json({ files: { x: path } });
            assert.ok(response);
            return response;
        }), reason);
    }
});

test('messages registered in a loop are checked as well', () => {
    const refs = collect('mods/queue.js', "for (const type of ['actions_updated', 'pong']) {\n    onMessage(type, (m) => send(m));\n}");
    assert.deepEqual(refs.map((r) => r.name), ['actions_updated', 'pong']);
});
