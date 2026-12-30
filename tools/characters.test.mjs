import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../app/src/main/assets/mods/characters.js', import.meta.url), 'utf8');
const origin = 'https://www.milkywayidle.com', cls = (stem) => stem;
const jane = { id: 42, name: 'Jane' }, john = { id: 43, name: 'John' }, pip = { id: 44, name: 'Pip' }, sam = { id: 45, name: 'Sam' }, kim = { id: 46, name: 'Kim' };
const sheet = (id) => `<svg><symbol viewBox="0 0 101 100" id="other"><g id="${id}"/></symbol><symbol fill="none" viewBox="0 0 100 100" id="${id}"><path d="${id}"/></symbol></svg>`;
const avatar = [{ href: '/static/media/avatars_sprite.fdaa24fc.svg#cat_1', small: true }, { href: '/static/media/avatar_outfits_sprite.efecfb21.svg#mage_1', small: true }];
const look = 'avatars_sprite#cat_1~ avatar_outfits_sprite#mage_1~';

function page(characters) {
    const events = {}, posts = [], timers = [], fetched = [], drawn = [], on = (name, fn) => { events[name] = fn; };
    const context = {
        config: { characters }, location: { origin }, slots: [], layers: avatar, broken: false,
        guard: (fn) => fn, cls, onBack() {}, watch: (fn) => on('render', fn), onMessage: on, addEventListener: on,
        $$: () => context.slots, $: (sel, slot) => (sel === 'CharacterName_name' ? slot.label : null),
        avatarLayers: () => context.layers, post: (type, data) => posts.push(structuredClone({ type, ...data })),
        setTimeout: (fn, ms) => timers.push({ fn, ms }), URL: { createObjectURL: (blob) => blob, revokeObjectURL() {} },
        Blob: class { constructor([text]) { this.text = text; } }, Image: class { set src(blob) { this.svg = blob.text; setImmediate(() => this.onload()); } },
        fetch: async (url) => { fetched.push(url); return { ok: !context.broken, status: 404, text: async () => sheet(/outfits/.test(url) ? 'mage_1' : 'cat_1') }; },
        el: () => ({ getContext: () => ({ drawImage: (image, ...at) => drawn.push([/d="(\w+)"/.exec(image.svg)[1], ...at.map(Math.round)]) }), toDataURL: () => 'data:image/png;base64,UE5H' }),
    };
    runInNewContext(source, context);
    return {
        context, posts, timers, fetched, drawn,
        init: (character) => events.init_character_data({ character }),
        updated: (character) => events.character_updated({ character }),
        show(...list) { context.slots = list; events.render(); },
        header: (layers = avatar) => { context.layers = layers; events['mwa-status']({ detail: { avatar: layers } }); },
        /** Until the pictures are there or not */
        async later() { for (const { fn } of timers.splice(0)) fn(); await new Promise((r) => setTimeout(r, 20)); },
    };
}
const slot = ({ id, name }) => ({ getAttribute: () => '/game?characterId=' + id, label: { dataset: { name }, textContent: name } });
const empty = { getAttribute: () => null };

test('the page with all characters is the complete list, and says so once', () => {
    const { posts, show } = page();
    show();
    assert.deepEqual(posts, [], 'nothing while it loads');
    show(slot(jane), slot(john), empty, empty); show(slot(jane), slot(john), empty, empty);
    assert.deepEqual(posts, [{ type: 'characters', list: [jane, john] }]);
    show(slot(john), empty, empty, empty);
    assert.deepEqual(posts.at(-1), { type: 'characters', list: [john] });
    show(); show(empty, empty, empty, empty);
    assert.deepEqual(posts.slice(2), [{ type: 'characters', list: [] }], 'nobody left, which only the empty slots tell');
});

test('a slot that is half drawn is waited for, and only the first four are taken', () => {
    const { posts, show } = page();
    show(slot(jane), { ...slot(john), label: null });
    show(slot(jane), slot({ ...john, name: '' }));
    assert.deepEqual(posts, []);
    show(...[jane, john, pip, sam, kim].map(slot));
    assert.deepEqual(posts, [{ type: 'characters', list: [jane, john, pip, sam] }]);
});

test('the first of each is always told, because what the app knew can be old', () => {
    const { posts, init, show } = page({ origin, list: [{ ...jane, look }] });
    init(jane); init(jane); show(slot(jane), empty); show(slot(jane), empty);
    assert.deepEqual(posts, [{ type: 'character', ...jane }, { type: 'characters', list: [jane] }]);
});

test('an empty list replaces what was known, here and from another site', () => {
    for (const from of [origin, 'https://test.milkywayidle.com']) {
        const { posts, show } = page({ origin: from, list: [jane] });
        show(); show(empty, empty, empty, empty);
        assert.deepEqual(posts, [{ type: 'characters', list: [] }]);
    }
    const { posts, show } = page();
    show(empty, empty, empty, empty); show(empty, empty, empty, empty);
    assert.deepEqual(posts, [{ type: 'characters', list: [] }]);
});

test('playing adds one or changes its name', () => {
    const { posts, init } = page();
    init(jane); init(john); init(john); init({ id: 42, name: 'Janet' });
    init(null); init({ id: 0, name: '' });
    assert.deepEqual(posts, [{ type: 'character', ...jane }, { type: 'character', ...john }, { type: 'character', id: 42, name: 'Janet' }]);
});

test('a new name while playing is told, and nothing else of that message', () => {
    const { posts, init, updated } = page();
    updated(jane); init(jane); updated({ ...jane, inactiveTime: 5 }); updated({ id: 43, name: 'Other' }); updated({ id: 42 }); updated(null);
    assert.deepEqual(posts, [{ type: 'character', ...jane }]);
    updated({ id: 42, name: 'Janet' }); updated({ id: 42, name: 'Janet' });
    assert.deepEqual(posts.slice(1), [{ type: 'character', id: 42, name: 'Janet' }]);
});

test('a portrait that comes late brings nobody back, nor an old name', async () => {
    const gone = page(); gone.init(jane);
    let drawing = gone.later(); gone.show(slot(john), empty); await drawing;
    assert.deepEqual(gone.posts, [{ type: 'character', ...jane }, { type: 'characters', list: [john] }]);
    const renamed = page(); renamed.init(jane);
    drawing = renamed.later(); renamed.updated({ id: 42, name: 'Janet' }); await drawing;
    assert.deepEqual(renamed.posts, [{ type: 'character', ...jane }, { type: 'character', id: 42, name: 'Janet' }]);
    const listed = page(); listed.init(jane);
    drawing = listed.later(); listed.show(slot({ id: 42, name: 'Janet' }), empty); await drawing;
    assert.deepEqual(listed.posts.slice(1), [{ type: 'characters', list: [{ id: 42, name: 'Janet' }] }]);
});

test('what the app knows from another site of the game does not count', () => {
    const { posts, init } = page({ origin: 'https://test.milkywayidle.com', list: [{ ...jane, look }] });
    init(jane);
    assert.deepEqual(posts, [{ type: 'character', ...jane }]);
});

test('the portrait is drawn as in the header, after the start and once', async () => {
    const { posts, init, timers, fetched, drawn, later, header } = page();
    init(jane); header(); header();
    assert.deepEqual(timers.map((t) => t.ms), [4000]);
    assert.deepEqual(fetched, []);
    await later();
    assert.deepEqual(posts.at(-1), { type: 'character', ...jane, look, png: 'UE5H' });
    assert.deepEqual(drawn, [['cat_1', 22, 22, 148, 148], ['mage_1', 22, 22, 148, 148]]);
    init(jane); await later();
    assert.equal(posts.length, 2); assert.equal(fetched.length, 2);
    header([{ ...avatar[0], small: false }]); await later();
    assert.equal(posts.at(-1).look, 'avatars_sprite#cat_1');
    assert.deepEqual(drawn.at(-1), ['cat_1', 0, 0, 192, 192]);
});

test('a new build of the game does not draw a known portrait again', async () => {
    const { posts, init, context, fetched, later } = page({ origin, list: [{ ...jane, look }] });
    context.layers = avatar.map((a) => ({ ...a, href: a.href.replace(/\.\w{8}\./, '.00000000.') }));
    init(jane); await later();
    assert.deepEqual([posts, fetched], [[{ type: 'character', ...jane }], []]);
});

test('without a picture, or once somebody else plays, there is no portrait and the next start tries again', async () => {
    const { posts, init, context, later } = page();
    context.broken = true; init(jane); await later();
    context.broken = false; context.layers = []; init(jane); await later();
    context.layers = [{ href: '/static/media/avatars_sprite.fdaa24fc.svg#gone' }]; init(jane); await later();
    assert.deepEqual(posts, [{ type: 'character', ...jane }]);
    context.layers = avatar; init(jane);
    const drawing = later(); init(john); await drawing;
    assert.ok(posts.every((m) => !m.png));
    await later();
    assert.deepEqual(posts.at(-1), { type: 'character', ...john, look, png: 'UE5H' });
});
