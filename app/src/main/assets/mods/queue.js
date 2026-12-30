// What runs and how fast, for the header. The client's baseTimeCost is in nanoseconds.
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
    return { ms: Math.max(3000, detail.baseTimeCost / 1e6 / (1 + speed) / (1 + sum('task_action_speed'))), efficiency };
}

/** The first action, how many wait behind it, its speed, and when its turn began on the clock of Date.now(). Null before the game has started. */
let runningNow = () => null;

(() => {
    const sources = ['mooPass', 'community', 'house', 'guild', 'achievement', 'consumable', 'equipment', 'personal']
        .map((key) => key + 'ActionTypeBuffsMap');
    const skills = new Map(), tasks = new Map(), maps = {};
    let playing = false, actions = [], details, items, taskBuffs, started;
    function client(data) {
        if (typeof data === 'string') data = JSON.parse(data);
        details = data?.actionDetailMap;
        items = data?.itemDetailMap || {};
    }
    function update(m) {
        for (const key of sources) if (key in m) maps[key] = m[key];
        if ('equipmentTaskActionBuffs' in m) taskBuffs = m.equipmentTaskActionBuffs;
        for (const s of m.endCharacterSkills || m.characterSkills || []) skills.set(s.skillHrid, s.level);
        for (const q of m.endCharacterQuests || m.characterQuests || []) {
            if (q.category === '/quest_category/random_task' && q.type === '/quest_type/action' && q.status === '/quest_status/in_progress' &&
                q.goalCount > (q.currentCount || 0)) tasks.set(q.id, q.actionHrid);
            else tasks.delete(q.id);
        }
    }
    function rate(action) {
        const hrid = action.actionHrid, detail = details?.[hrid];
        if (!detail || detail.function === '/action_functions/combat' || hrid.startsWith('/actions/combat/')) return null;
        const buffs = sources.flatMap((key) => maps[key]?.[detail.type] || []);
        return queueRate(action, detail, items, skills, [...tasks.values()].includes(hrid) ? buffs.concat(taskBuffs || []) : buffs);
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
        if (before?.id !== actions[0]?.id || before?.currentCount !== actions[0]?.currentCount) started = Date.now();
    }
    onMessage('init_client_data', client);
    onMessage('init_character_data', (m) => {
        playing = true;
        taskBuffs = null;
        skills.clear(); tasks.clear();
        for (const key of sources) delete maps[key];
        started = Date.now();
        actions = m.characterActions || [];
        if (!details) guard(() => client(window.localStorageUtil?.getInitClientData?.()))();
        update(m);
    });
    for (const type of ['actions_updated', 'action_completed', 'skills_updated', 'quests_updated', 'house_rooms_updated', 'moo_pass_buffs_updated',
        'community_buffs_updated', 'guild_buffs_updated', 'achievement_buffs_updated', 'consumable_buffs_updated', 'equipment_buffs_updated',
        'personal_buffs_updated']) {
        onMessage(type, (m) => {
            update(m);
            if (type === 'actions_updated') change(m.endCharacterActions, false);
            if (type === 'action_completed') change([m.endCharacterAction], true);
        });
    }
    runningNow = () => (playing ? { action: actions[0], waiting: Math.max(0, actions.length - 1), rate: actions[0] && rate(actions[0]), started } : null);
    let lastStage; // the next character's data can come before its page
    watch(() => {
        if (stage !== lastStage && (stage === 'login' || stage === 'characters')) { playing = false; actions = []; }
        lastStage = stage;
    });
})();
