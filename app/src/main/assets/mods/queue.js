// Times are game milliseconds. The client's baseTimeCost is in nanoseconds.
function queueRate(action, detail, items, skills, buffs) {
    const sum = (key, field = 'flatBoost') => buffs.reduce((n, b) =>
        b.typeHrid === '/buff_types/' + key ? n + (b[field] || 0) : n, 0);
    const kind = detail.function.split('/').pop();
    let speed = sum('action_speed'), efficiency = sum('efficiency');
    const level = (skill) => {
        const key = skill.split('/').pop() + '_level';
        return (skills.get(skill) || 0) * (1 + sum(key, 'ratioBoost')) + sum(key);
    };
    if (kind === 'gathering' || kind === 'production') {
        const req = detail.levelRequirement;
        if (req) efficiency += Math.max(0, level(req.skillHrid) - req.level - sum('action_level')) / 100;
    } else if (kind === 'alchemy' || kind === 'enhancing') {
        const item = items[(action.primaryItemHash || '').split('::')[2]];
        const extra = item ? Math.max(0, level('/skills/' + kind) - (item.itemLevel || 0)) / 100 : 0;
        if (kind === 'enhancing') speed += extra;
        else efficiency += extra;
    }
    const ms = Math.max(3000, detail.baseTimeCost / 1e6 / (1 + speed) / (1 + sum('task_action_speed')));
    const about = kind !== 'gathering' || efficiency > 0 || !!detail.inputItems?.length || !!action.characterLoadoutID;
    return { ms, efficiency, about };
}

function queueEstimate(now, hours, started, actions, rates) {
    const result = { now, endsAt: null, limitAt: now + Math.round(hours * 3600000), about: false,
        idle: !actions.length, queued: actions.length };
    if (result.idle) return result;
    const allowances = new Map();
    const duration = (n, r) => n > 0 ? Math.max(1, n / (1 + r.efficiency)) * r.ms : 0;
    let end = started;
    for (const [i, action] of actions.entries()) {
        const rate = rates[i];
        if (!rate || rate.about) result.about = true;
        if (!rate || !action.hasMaxCount || !Number.isFinite(rate.ms)) return result;
        // Efficiency is a chance to repeat instantly. Even the last repeat needs one real turn.
        const left = Math.max(0, action.maxCount - (action.currentCount || 0));
        if (!rate.normal) { end += duration(left, rate); continue; }
        const available = allowances.get(action.actionHrid) ?? rate.taskLeft;
        const boosted = Math.min(left, available);
        allowances.set(action.actionHrid, available - boosted);
        end += duration(boosted, rate) + duration(left - boosted, rate.normal);
        if (left > boosted) result.about = true;
    }
    if (end <= now + 30 * 86400000) result.endsAt = Math.round(end);
    return result;
}

/** For the header: the first action, how many wait behind it, its speed, and when its turn began. Null before the game has started. */
let runningNow = () => null;

(() => {
    const sources = ['mooPass', 'community', 'house', 'guild', 'achievement', 'consumable', 'equipment', 'personal']
        .map((key) => key + 'ActionTypeBuffsMap');
    const skills = new Map(), tasks = new Map(), maps = {};
    let character, hours, actions = [], details, items, taskBuffs, offset, started, last, waitingForName, postedAt = 0;
    /** The app starts the offline hours when a page is left that has just reported. So one that has lost its connection keeps quiet. */
    const isLive = () => Math.abs(Date.now() - heardAt) < 60000;
    const gameTime = () => Math.round(performance.now() + (offset ?? performance.timeOrigin));
    function sync(time) {
        const ms = typeof time === 'number' ? time : Date.parse(time);
        if (Number.isFinite(ms)) offset = ms - performance.now();
    }
    function client(data) {
        if (typeof data === 'string') data = JSON.parse(data);
        details = data?.actionDetailMap;
        items = data?.itemDetailMap || {};
    }
    function update(m) {
        if (m.characterInfo) hours = m.characterInfo.offlineHourCap;
        for (const key of sources) if (key in m) maps[key] = m[key];
        if ('equipmentTaskActionBuffs' in m) taskBuffs = m.equipmentTaskActionBuffs;
        for (const s of m.endCharacterSkills || m.characterSkills || []) skills.set(s.skillHrid, s.level);
        for (const q of m.endCharacterQuests || m.characterQuests || []) {
            if (q.category === '/quest_category/random_task' && q.type === '/quest_type/action' && q.status === '/quest_status/in_progress')
                tasks.set(q.id, { hrid: q.actionHrid, left: Math.max(0, q.goalCount - (q.currentCount || 0)) });
            else tasks.delete(q.id);
        }
    }
    function rate(action) {
        const hrid = action.actionHrid, detail = details?.[hrid];
        if (!detail || detail.function === '/action_functions/combat' || hrid.startsWith('/actions/combat/')) return null;
        const buffs = sources.flatMap((key) => maps[key]?.[detail.type] || []);
        const taskLeft = Math.max(0, ...[...tasks.values()].filter((q) => q.hrid === hrid).map((q) => q.left));
        const normal = queueRate(action, detail, items, skills, buffs);
        const r = taskBuffs?.length && taskLeft > 0
            ? { ...queueRate(action, detail, items, skills, buffs.concat(taskBuffs)), normal, taskLeft } : normal;
        if (maps.consumableActionTypeBuffsMap?.[detail.type]?.length) r.about = true;
        return r;
    }
    function send(force = false, synced = false) {
        if (!character || !(hours > 0)) return;
        const info = queueEstimate(gameTime(), hours, started, actions, actions.map(rate));
        const actionHrid = actions[0]?.actionHrid || '';
        const label = actionHrid && $(cls('Header_displayName'))?.textContent.trim().replace(/\s*\([\d.,KMGBT]+\)$/, '');
        waitingForName = actionHrid && !label;
        const action = (label || details?.[actionHrid]?.name || titled(actionHrid)).slice(0, 120);
        const next = { ...info, characterId: character.id, name: character.name, action, actionHrid };
        if (!force && last && last.actionHrid === actionHrid && last.action === action && last.queued === info.queued &&
            last.about === info.about && last.limitAt - last.now === info.limitAt - info.now &&
            Math.abs(last.limitAt - info.limitAt) < 60000 && Math.abs(last.endsAt - info.endsAt) < 5000) return;
        post('queue', { ...next, synced });
        last = next; postedAt = Date.now();
    }
    function change(rows, completed) {
        const before = actions[0];
        for (const row of rows) {
            const i = actions.findIndex((a) => a.id === row.id);
            if (row.isDone) {
                if (i >= 0) actions.splice(i, 1);
            } else if (i >= 0) actions[i] = row;
            else if (!completed) actions.push(row);
        }
        actions.sort((a, b) => Number(!!b.partyID) - Number(!!a.partyID) || a.ordinal - b.ordinal);
        if (before?.id !== actions[0]?.id || before?.currentCount !== actions[0]?.currentCount) started = gameTime();
    }
    onMessage('init_client_data', (m) => { client(m); send(); });
    onMessage('init_character_data', (m) => {
        character = m.character;
        hours = last = taskBuffs = null;
        skills.clear(); tasks.clear();
        for (const key of sources) delete maps[key];
        offset = null;
        sync(m.currentTimestamp);
        started = gameTime();
        actions = m.characterActions || [];
        if (!details) guard(() => client(window.localStorageUtil?.getInitClientData?.()))();
        update(m);
        send(true, offset != null);
    });
    onMessage('pong', (m) => {
        const old = offset;
        sync(m.serverTimestamp);
        if (offset == null) return;
        if (old == null && character) started += offset - performance.timeOrigin;
        if (old == null || Math.abs(old - offset) > 1000) send(true, true);
    });
    for (const type of ['actions_updated', 'action_completed', 'character_info_updated', 'skills_updated', 'quests_updated',
        'new_battle', 'house_rooms_updated', 'moo_pass_buffs_updated', 'community_buffs_updated', 'guild_buffs_updated',
        'achievement_buffs_updated', 'consumable_buffs_updated', 'equipment_buffs_updated', 'personal_buffs_updated']) {
        onMessage(type, (m) => {
            update(m);
            if (type === 'actions_updated') change(m.endCharacterActions, false);
            if (type === 'action_completed') change([m.endCharacterAction], true);
            send();
        });
    }
    // `started` on the clock of Date.now(), as the header needs it
    runningNow = () => (character ? { action: actions[0], waiting: Math.max(0, actions.length - 1), rate: actions[0] && rate(actions[0]), started: Date.now() - (gameTime() - started) } : null);
    let previousStage;
    watch(() => {
        if (stage !== previousStage && (stage === 'login' || stage === 'characters')) {
            character = last = waitingForName = null;
            actions = [];
        }
        previousStage = stage;
        if (waitingForName && $(cls('Header_displayName'))) send();
        if (Math.abs(Date.now() - postedAt) > 60000 && isLive()) send(true);
    });
    document.addEventListener('visibilitychange', guard(() => { if (!document.hidden) postedAt = 0; else if (isLive()) send(true); }));
})();
