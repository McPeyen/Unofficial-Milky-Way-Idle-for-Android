// The chat as a sheet. The game's own chat panel slides over the page and gives its room back to it. The game draws
// nothing into a folded chat, not even the field that "whisper to" and "link to chat" write into, so it stays unfolded
// while this is on, and what the player had is put back afterwards.

(() => {
    const PANEL = cls('GamePage_chatPanel'), TABS = cls('TabsComponent_tabsContainer'), FOLD = cls('TabsComponent_expandCollapseButton'), INPUT = cls('Chat_chatInput');
    const FOLD_KEY = 'mwi_app_chat_folded', SEEN_KEY = 'mwi_app_chat_seen_';
    const Z = 140; // under the bar, which the sheet comes out of
    const on = 'html.mwa-f-chat #root ';

    addStyle('mwa-chat', `
        html.mwa-f-chat{--mwa-chat-end:var(--mwa-bar,0rem)}
        html.mwa-f-chat.mwa-f-theatre{--mwa-chat-end:0rem}
        ${on}${cls('GamePage_mainPanel')}{height:100%!important}
        ${on}${cls('GamePage_middlePanel')}>.gutter{display:none}
        ${on}${PANEL}{--font-size-base:.8125rem;position:fixed;z-index:${Z};left:0;right:0;bottom:var(--mwa-chat-end);width:auto;height:72%!important;min-height:0;max-height:calc(100% - var(--mwa-chat-end) - 3rem);box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;visibility:hidden;touch-action:none;background:var(--color-midnight-700,#20212f);border-radius:1rem 1rem 0 0;box-shadow:0 0 0 1px var(--color-midnight-400,#323450)}
        ${on}${PANEL}::before{content:"";flex:none;width:2.25rem;height:.25rem;margin:.5rem auto .375rem;border-radius:1rem;background:var(--color-midnight-100,#454771)}
        ${on}${cls('Chat_chat')}{flex:1;height:auto;min-height:0;background:none}
        html.mwa-f-chat.mwa-typing #root ${PANEL}{height:calc(100% - 3rem)!important}
        ${on}${PANEL} ${TABS}{border-bottom:1px solid var(--color-midnight-400,#323450);padding:0 .25rem}
        ${on}${PANEL} ${TABS} .MuiTabs-root{min-height:2.75rem}
        ${on}${PANEL} ${TABS} .MuiTabs-flexContainer{gap:0}
        ${on}${PANEL} ${TABS} .MuiTab-root{min-width:2.75rem;min-height:2.75rem;padding:0 .5rem;border-radius:0;background:none;color:var(--color-neutral-400,#a1a1a1);font-size:.8125rem;letter-spacing:0}
        ${on}${PANEL} ${TABS} .MuiBadge-badge{top:-.125rem;right:-.125rem;margin:0}
        ${on}${PANEL} ${TABS} ${cls('TabsComponent_badgeGroup')}{top:-.125rem;right:-.5rem}
        ${on}${PANEL} ${TABS} .MuiTab-root.Mui-selected{color:#fff;box-shadow:inset 0 -2px var(--color-space-400,#768ae2)}
        ${on}${PANEL} ${FOLD}{box-sizing:border-box;flex:none;display:flex;align-items:center;justify-content:center;width:2.75rem;height:2.75rem;padding:0}
        ${on}${PANEL} ${cls('ChatHistory_chatHistory')}{box-sizing:border-box;padding:0 .5rem .25rem;overscroll-behavior:contain;touch-action:pan-y}
        ${on}${PANEL} ${cls('Chat_chatInputContainer')}{flex-shrink:0;width:auto;height:2.25rem!important;margin:0 .5rem .25rem}
        ${on}${PANEL} ${cls('Chat_chatInputContainer')} :is(form,${INPUT},${cls('Chat_buttonContainer')},button){height:100%!important;box-sizing:border-box}
        ${on}${PANEL} ${cls('Chat_chatInputContainer')} form{gap:.375rem}
        ${on}${PANEL} ${INPUT}{min-width:0;padding:0 .625rem;border-color:var(--color-midnight-300,#393a5b);border-radius:.5rem}
        ${on}${PANEL} ${cls('Chat_chatInputContainer')} button{border-radius:.5rem}
        @media ${SIDEWAYS.media}{
            html.mwa-f-chat #root ${PANEL},html.mwa-f-chat.mwa-typing #root ${PANEL}{left:auto;top:0;width:max(22.5rem,45%);height:auto!important;max-height:none;padding-left:.75rem;border-radius:1rem 0 0 1rem}
            ${on}${PANEL}::before{position:absolute;left:.25rem;top:50%;width:.25rem;height:2.25rem;margin:-1.125rem 0 0}
            ${on}${PANEL} ${FOLD}>*{transform:rotate(-90deg)}
        }
        @media (max-height:16rem){html.mwa-f-chat.mwa-typing #root ${PANEL} ${TABS}{display:none}}
        #mwa-bar .mwa-chat{touch-action:none}
        .mwa-chat .mwa-badge{font-style:normal}
        .mwa-chat .mwa-badge[hidden]{display:none}
        .mwa-chat .mwa-badge.quiet{top:.5rem;min-width:.375rem;height:.375rem;padding:0;background:var(--color-neutral-400,#a1a1a1)}
        #mwa-whisper{all:unset;position:fixed;z-index:${Z - 2};left:.5rem;right:.5rem;bottom:calc(var(--mwa-chat-end,0rem) + .5rem);box-sizing:border-box;height:2.75rem;display:flex;align-items:center;gap:.5rem;padding:0 .75rem;border-radius:.75rem;background:var(--color-midnight-500,#2c2e45);box-shadow:0 .25rem 1rem rgba(0,0,0,.4);color:var(--color-neutral-100,#e7e7e7);font:.8125rem/1.2 Roboto,sans-serif;opacity:0;transform:translateY(.75rem);transition:transform .2s ease-out,opacity .2s ease-out}
        #mwa-whisper.on{opacity:1;transform:none}
        #mwa-whisper b{flex:none;max-width:40%;color:var(--color-orange-550,#ee9a1d);font-weight:500}
        #mwa-whisper b,#mwa-whisper span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        #mwa-whisper .mwa-icon{flex:none;width:1.25rem;height:1.25rem;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round}
        html.mwa-typing #mwa-whisper{display:none}
        @media ${SIDEWAYS.media}{#mwa-whisper{left:auto;width:20rem}}
        @media (prefers-reduced-motion:reduce){#mwa-whisper{transition:none}}
    `);

    let isOn = false, isOurs = false, isUp = false, draft = '', wantsField = false;
    const panel = () => $(PANEL), field = () => $(`${PANEL} ${INPUT}`);

    // ── the game's fold ──
    const isFolded = () => !!$(cls('GamePage_chatCollapsed'));
    const chatTabs = () => $$(`${PANEL} ${TABS} [role="tab"]`), whisperTab = () => chatTabs().slice(isModerator ? -2 : -1)[0];
    /**
     * A click anywhere in the chat, also in a window it has opened, makes the game note the whispers as read while their tab is the open
     * one. A script with tabs of its own may have taken the mark off the game's, so theirs counts as open unless another one says it is.
     */
    const wouldRead = readsWhispers = () => { const tab = whisperTab(); return !!tab && !!$('.MuiBadge-badge:not(.MuiBadge-invisible)', tab) && !chatTabs().some((other) => other !== tab && other.getAttribute('aria-selected') === 'true'); };
    /** event: the player's own tap on the button for the chat */
    function fold(want, event) {
        const button = chatToggle();
        if (!button || isFolded() === want || (!event?.isTrusted && wouldRead())) return;
        isOurs = true;
        try { press(button); } finally { isOurs = false; }
    }
    /** Folded again, if the player had it that way. Before it is drawn the game may or may not have read how, so then it is looked at once more. */
    function foldBack() {
        if (!localStorage.getItem(FOLD_KEY)) return;
        if (!chatToggle()) { localStorage.setItem('isChatCollapsed', 'collapsed'); return; }
        if (wouldRead()) localStorage.setItem('isChatCollapsed', 'collapsed'); else fold(true); // or from the next start, and not in the middle of reading
        localStorage.removeItem(FOLD_KEY);
    }
    watch(() => { if (!isOn && !framed()) foldBack(); });
    // The game starts with the chat as it was left. Unfolding it later takes a press, and in the whisper tab that marks whispers as
    // read. The setting a page starts with can be an old one, so this is looked at again when the app has sent the current one.
    onConfig(() => {
        if (isOn) return;
        if (!framed()) foldBack();
        else if (!chatToggle() && screen.width <= 768 && localStorage.getItem('isChatCollapsed') === 'collapsed') { localStorage.setItem(FOLD_KEY, '1'); localStorage.setItem('isChatCollapsed', 'expanded'); }
    });

    // ── the list: at its end when the sheet opens, and still there when the keyboard makes it shorter ──
    let list = null, atEnd = true, resized = null;
    const noteEnd = () => { atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 25; }; // the game's own margin
    const toEnd = () => { if (list) list.scrollTop = list.scrollHeight; };
    function follow(next) {
        if (next === list) return;
        resized = resized || new ResizeObserver(() => { if (atEnd) toEnd(); });
        if (list) { resized.unobserve(list); list.removeEventListener('scroll', noteEnd); }
        list = next;
        if (list) { noteEnd(); list.addEventListener('scroll', noteEnd, { passive: true }); resized.observe(list); }
    }
    const followList = () => follow($(`${PANEL} ${cls('ChatHistory_chatHistory')}`));

    // ── the sheet ──
    const sheet = slider({
        find: panel, z: Z, opener: '.mwa-chat',
        side: () => (sideways() ? 'right' : 'bottom'),
        onMove(p) {
            if (p > 0 === isUp) return;
            isUp = p > 0;
            if (isUp) { fold(false); followList(); toEnd(); }
        },
        onTurn(isOpen) {
            const input = field();
            draft = input ? input.value : '';
            if (isOpen) hidePeek(); else { wantsField = false; if (input && document.activeElement === input) input.blur(); }
            seen();
        },
        onRest(isOpen) { if (isOpen && wantsField) { const input = field(); if (input) input.focus(); } wantsField = false; },
    });

    // ── what is new ──
    const CHANNEL = '/chat_channel_types/', WHISPER = CHANNEL + 'whisper';
    const SWITCHES = { general: 'showGlobalChat', ironcow: 'showIroncowChat', trade: 'showTradeChat', recruit: 'showRecruitChat', beginner: 'showBeginnerChat', help: 'showHelpChat' };
    let me = {}, setting = {}, blocked = {}, isModerator = false, mention = null, latest = 0, startedAt = 0, told = '';
    const personal = new Map(); // whispers and mentions not seen yet, with who wrote them
    let hasNew = false;

    function isShown(channel) {
        const name = channel.slice(CHANNEL.length);
        if (name in SWITCHES) return setting[SWITCHES[name]] !== false;
        return ['guild', 'party', 'whisper'].includes(name) || (name === 'moderator' ? isModerator : channel === setting.languageChannelHrid || channel === setting.languageChannel2Hrid);
    }
    /** 2 for the player in person, 1 for everyone, 0 for what the chat does not show or the player wrote */
    function weight(m) {
        if (!m || !m.chan || m.isSystemMessage || m.isDeleted || m.cId === me.id || (!m.cannotBlock && m.cId in blocked) || !isShown(m.chan)) return 0;
        if (m.isModMessage && m.rId) return m.rId === me.id ? 2 : 0;
        return m.chan === WHISPER || (!m.isModMessage && mention && mention.test(m.m)) ? 2 : 1;
    }
    /** Everything up to now has been in front of the player */
    function seen() {
        personal.clear(); hasNew = false;
        if (me.id && latest) localStorage.setItem(SEEN_KEY + me.id, latest);
        tell();
    }

    const count = el('i', 'mwa-badge'), button = el('button', 'mwa-chat');
    button.type = 'button';
    button.append(lineIcon(CHAT_ICON), el('span', '', T('Chat', '聊天')), count);
    button.addEventListener('click', guard((event) => { buzz('tap'); chat.toggle(event); }));

    const chat = app.chat = {
        open(event) { fold(false, event); if (isOn) sheet.open(); },
        close(event) { if (isOn) sheet.close(); else fold(true, event); },
        toggle(event) { if (chat.isOpen) chat.close(event); else chat.open(event); },
        get isOpen() { return isOn ? sheet.isOpen : chatOpen(); },
        /** Whispers and mentions */
        get unread() { return isOn ? personal.size : 0; },
        /** Anything else */
        get hasNew() { return isOn && hasNew; },
        /** For the bar. It stays the same element, so that a finger on it survives a new drawing of the bar. */
        get button() { return isOn ? button : null; },
    };
    function tell() {
        const { isOpen, unread, hasNew: isNew } = chat, now = [isOpen, unread, isNew].join();
        if (now === told) return;
        told = now;
        button.classList.toggle('on', isOpen);
        button.setAttribute('aria-expanded', isOpen);
        button.setAttribute('aria-label', T('Chat', '聊天') + (unread ? T(`, ${unread} unread`, `，${unread} 条未读`) : isNew ? T(', new messages', '，有新消息') : ''));
        count.textContent = unread ? (unread > 99 ? '99+' : unread) : '';
        count.className = 'mwa-badge' + (unread ? '' : ' quiet');
        count.hidden = !unread && !isNew;
        dispatchEvent(new CustomEvent('mwa-chat', { detail: { isOpen, unread, hasNew: isNew } }));
    }

    onMessage('init_character_data', (m) => {
        const isOther = m.character.id !== me.id;
        me = m.character; setting = m.characterSetting || {}; blocked = m.blockedCharacterMap || {}; isModerator = !!(m.user && m.user.isModerator);
        mention = new RegExp('@' + me.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
        if (isOther) { personal.clear(); hasNew = false; }
        // What came in while the app was closed or without a connection
        const now = Date.parse(m.currentTimestamp) || Date.now(), last = +localStorage.getItem(SEEN_KEY + me.id), read = Date.parse(setting.whisperReadTime) || 0;
        for (const messages of [...Object.values(m.chatHistoryByChannelMap || {}), m.guildChatHistory, m.partyChatHistory, m.whisperChatHistory]) {
            for (const one of messages || []) if (Date.parse(one.t) > (one.chan === WHISPER ? Math.max(last, read) : last || now) && weight(one) === 2) personal.set(one.id, one.cId);
        }
        latest = Math.max(latest, now); startedAt = performance.now();
        if (!last) localStorage.setItem(SEEN_KEY + me.id, now);
        if (isOn && sheet.isOpen) seen(); else tell();
    });
    onMessage('setting_updated', (m) => { setting = m.characterSetting || setting; });
    onMessage('character_blocks_updated', (m) => { blocked = m.blockedCharacterMap || {}; for (const [id, from] of personal) if (from in blocked) personal.delete(id); tell(); });
    onMessage('chat_message_updated', ({ message: m }) => { if (m && m.isDeleted && personal.delete(m.id)) tell(); });
    onMessage('chat_message_received', ({ message: m }) => {
        const much = weight(m);
        latest = Math.max(latest, Date.parse(m && m.t) || 0);
        if (!much || chat.isOpen) return;
        if (much === 1) hasNew = true; else personal.set(m.id, m.cId);
        if (m.chan === WHISPER) showPeek(m);
        tell();
    });
    document.addEventListener('visibilitychange', guard(() => { if (document.hidden && chat.isOpen) seen(); }));

    // ── the newest whisper, for a few seconds above the bar ──
    const peek = el('button'), who = el('b'), what = el('span');
    let peekTimer = 0;
    peek.id = 'mwa-whisper'; peek.type = 'button';
    peek.append(lineIcon(CHAT_ICON), who, what);
    peek.addEventListener('click', guard((event) => { buzz('tap'); chat.open(event); const tab = whisperTab(); if (tab && event.isTrusted) press(tab); })); // this one is meant to mark them as read
    function showPeek(m) {
        if (!isOn || document.hidden) return;
        const text = String(m.m).replace(/\{\{\w+\}\}/g, '…');
        who.textContent = m.sName || T('Moderator', '管理员'); what.textContent = text;
        peek.setAttribute('aria-label', T(`Whisper from ${who.textContent}: ${text}. Open the chat`, `${who.textContent} 的私聊：${text}。打开聊天`));
        if (!peek.isConnected) { document.body.append(peek); peek.getBoundingClientRect(); } // drawn once where it starts from
        peek.classList.add('on');
        clearTimeout(peekTimer); peekTimer = setTimeout(hidePeek, 5000);
    }
    function hidePeek() {
        clearTimeout(peekTimer);
        if (!peek.isConnected) return;
        peek.classList.remove('on');
        peekTimer = setTimeout(() => peek.remove(), 220);
    }

    addEventListener('click', guard((event) => {
        if (!isOn || isOurs || !event.target.closest) return;
        if (event.target.closest(`${PANEL} ${FOLD}`)) { event.stopPropagation(); event.preventDefault(); chat.toggle(); } // the game's arrow closes the sheet
        else if (sheet.isOpen && event.target.closest('#mwa-bar button:not(.mwa-chat)')) sheet.close();
    }), true);

    let heard = null;
    /** "Whisper to" and "link to chat" end by focusing the field, even when its text stays the same */
    function hear(input) {
        if (input === heard) return;
        if (heard) delete heard.focus;
        heard = input;
        if (input) input.focus = function (...args) { if (isOn && !sheet.isOpen) { wantsField = true; sheet.open(); } HTMLElement.prototype.focus.apply(this, args); };
    }

    const check = feature('chat', {
        // On its side only the theatre has a button for it. Without one the game's own chat stays.
        when: () => framed() && !!$(sideways() ? 'html.mwa-nav,html.mwa-f-theatre' : 'html.mwa-nav'),
        needs: { panel: PANEL, fold: `${PANEL} ${FOLD}` },
        on() {
            isOn = true; draft = field() ? field().value : '';
            if (isFolded()) localStorage.setItem(FOLD_KEY, '1');
            // A foldable phone: until now the game's chat was in view
            if (startedAt && performance.now() - startedAt > 3000 && !isFolded()) seen();
            sheet.keep(); tell(); soon();
        },
        update() {
            if (isFolded()) fold(false);
            sheet.keep(); followList();
            const input = field(), text = input ? input.value : '';
            hear(input);
            if (!sheet.isOpen && text && text !== draft) { wantsField = true; sheet.open(); } // "whisper to" or "link to chat" somewhere else
            draft = text;
        },
        off() {
            isOn = isUp = false;
            sheet.free(); follow(null); hear(null); clearTimeout(peekTimer); peek.remove();
            personal.clear(); hasNew = false; tell(); soon();
            if (chatToggle() || !framed()) foldBack();
        },
    });
    SIDEWAYS.addEventListener('change', () => setTimeout(check)); // after the theatre has made up its mind
})();
