// Who the player's characters are, for the widget and the launcher icon. Read from what the game shows and what its server
// says anyway. The app keeps them (Characters.kt) and gets a message only when something is new. Also the way Back takes there.

(() => {
    const MOST = 4, SIDE = 192, LATER = 4000; // a portrait can wait until the start of the game is over
    const saved = config.characters && config.characters.origin === location.origin ? config.characters.list : [];
    let known = saved.map(({ id, name, look }) => ({ id, name, look })), me = null, timer = 0, worn = '';
    let toldAll = false, toldMe = false; // what the app knew when the page began can be old, so the first of each is always told
    const isKnown = (one) => known.some((k) => k.id === one.id && k.name === one.name);
    const learn = (one) => { const old = known.find((k) => k.id === one.id); if (old) Object.assign(old, one); else known = [...known.slice(0, MOST - 1), one]; };

    /** The page with all characters. The empty slots are there as well, but only once the game knows who there is. */
    watch(() => {
        const slots = $$(cls('CharacterSelectPage_slot'));
        if (!slots.length) return;
        const list = [];
        for (const slot of slots) {
            const link = /^\/game\?characterId=(\d+)$/.exec(slot.getAttribute('href') || '');
            if (!link) continue;
            const name = $(cls('CharacterName_name'), slot), words = name && (name.dataset.name || name.textContent).trim();
            if (!words) return; // not drawn yet
            list.push({ id: +link[1], name: words });
        }
        const all = list.slice(0, MOST);
        if (toldAll && all.length === known.length && all.every((one, i) => one.id === known[i].id && one.name === known[i].name)) return;
        toldAll = true;
        known = all.map((one) => ({ ...known.find((k) => k.id === one.id), ...one }));
        post('characters', { list: all });
    });

    function meet() {
        if (toldMe && isKnown(me)) return;
        toldMe = true;
        learn(me); post('character', me);
    }
    onMessage('init_character_data', (m) => {
        me = m.character && m.character.id && m.character.name ? { id: m.character.id, name: m.character.name } : null;
        if (!me) return;
        meet();
        soonDraw();
    });
    onMessage('character_updated', ({ character }) => { // among much else, a new name
        if (!me || !character || character.id !== me.id || !character.name || character.name === me.name) return;
        me = { id: me.id, name: character.name };
        meet();
    });

    // ── Back, when nothing is open any more ──
    let wentAt = -1e4;
    onBack(() => {
        if (!config.backToCharacters) return false;
        const since = performance.now() - wentAt;
        if (since < 1000) return true; // the same press, or one too many
        if (location.pathname === '/characterSelect') return since < 5000 && !$(cls('CharacterSelectPage_slot')); // still loading
        if (location.pathname !== '/game' || !$(cls('GamePage_gamePanel')) || $(cls('GamePage_connectionMessage'))) return false; // it would connect over there
        wentAt = performance.now();
        // As the game's own router does it, without loading a page. Afterwards, so that the app has its answer right away.
        setTimeout(guard(() => { history.pushState({}, '', '/characterSelect'); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }));
        return true;
    }, -2);

    // ── the portrait ──
    function soonDraw() { if (!timer) timer = setTimeout(() => { timer = 0; portrait().catch(() => { /* the app shows a letter, and the next start tries again */ }); }, LATER); }
    addEventListener('mwa-status', guard(({ detail }) => { const now = JSON.stringify(detail.avatar); if (now !== worn) { worn = now; soonDraw(); } })); // another avatar or costume

    /** One picture out of a sheet of the game's, without having the browser read all of its megabytes as a page */
    async function picture(href, sheets) {
        const [url, id] = href.split('#');
        sheets[url] = sheets[url] || fetch(url, { cache: 'force-cache' }).then((r) => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.text(); });
        const sheet = await sheets[url], symbol = [...sheet.matchAll(/<symbol\b[^>]*>/g)].find((m) => m[0].includes(` id="${id}"`));
        if (!symbol) throw new Error('No picture ' + href);
        const box = /viewBox="([^"]+)"/.exec(symbol[0]), start = symbol.index + symbol[0].length, inside = sheet.slice(start, sheet.indexOf('</symbol>', start));
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" fill="none" width="${SIDE}" height="${SIDE}" viewBox="${box ? box[1] : '0 0 100 100'}">${inside}</svg>`;
        const image = new Image(), blob = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        try {
            await new Promise((done, failed) => { image.onload = done; image.onerror = () => failed(new Error('Not drawn: ' + href)); image.src = blob; });
            return image;
        } finally { URL.revokeObjectURL(blob); }
    }
    async function portrait() {
        const one = me, layers = avatarLayers(), sheets = {};
        if (!one || !isKnown(one) || !layers.length) return;
        // Without the hash of the build, or every update of the game would draw them all again
        const look = layers.map(({ href, small }) => href.split('/').pop().replace(/\.\w+\.svg/, '') + (small ? '~' : '')).join(' ');
        const old = known.find((k) => k.id === one.id);
        if (old && old.look === look) return;
        const images = await Promise.all(layers.map(({ href }) => picture(href, sheets)));
        if (me !== one || !isKnown(one)) return; // somebody else by now, or gone, or renamed
        const canvas = el('canvas'), c = canvas.getContext('2d');
        canvas.width = canvas.height = SIDE;
        layers.forEach(({ small }, i) => { const gap = small ? SIDE * 0.115 : 0; c.drawImage(images[i], gap, gap, SIDE - 2 * gap, SIDE - 2 * gap); }); // as in avatarPicture()
        learn({ ...one, look });
        post('character', { ...one, look, png: canvas.toDataURL('image/png').split(',')[1] });
    }
})();
