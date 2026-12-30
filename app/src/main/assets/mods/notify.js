// The game already knows how to notify (idle, whispers, market, achievements, party, level-ups), but Android's WebView
// has no Notification API, and the game hides its settings for it on phones. This supplies the API with real Android
// notifications behind it, and stores what the player picked in the app where the game looks for it.

const notes = new Map();
const latestWithTag = new Map(); // a newer one takes the place of the older one on the phone
let noteId = 0, permission = config.notifications || 'default', asked = [];

class AppNotification extends EventTarget {
    constructor(title, options = {}) {
        super();
        this.title = String(title);
        this.body = String(options.body || '');
        this.tag = String(options.tag || '');
        this.onclick = this.onclose = this.onerror = this.onshow = null;
        this.id = ++noteId;
        if (permission !== 'granted') return;
        notes.set(this.id, this);
        if (notes.size > 50) notes.delete(notes.keys().next().value);
        if (this.tag) latestWithTag.set(this.tag, this.id);
        post('notify', { id: this.id, title: this.title, body: this.body, tag: this.tag });
    }
    /** The game closes its own after 5 seconds, which nobody would see with the phone in a pocket */
    close() {
        if (document.hidden) return;
        notes.delete(this.id);
        if (!this.tag || latestWithTag.get(this.tag) === this.id) post('unnotify', { id: this.id, tag: this.tag });
    }
    static get permission() { return permission; }
    static requestPermission(callback) {
        const answer = permission === 'granted' ? Promise.resolve(permission) : new Promise((resolve) => { asked.push(resolve); post('askNotify'); });
        if (typeof callback === 'function') answer.then(callback);
        return answer;
    }
}
AppNotification.maxActions = 0;
if (!('Notification' in window)) Object.defineProperty(window, 'Notification', { value: AppNotification, configurable: true, writable: true });

const GAME_ALERTS = ['notifyIdle', 'notifyWhisper', 'notifyMarketFilled', 'notifyAchievement', 'notifyParty', 'notifySkillLevelUp'];
let alertsFor = 0;
const storeAlerts = () => {
    if (!alertsFor) return;
    const picked = Object.fromEntries(GAME_ALERTS.map((key) => [key, config.alerts.includes(key)]));
    if (config.localFinish) picked.notifyIdle = false;
    localStorage.setItem('browserNotificationSettings_' + alertsFor, JSON.stringify({ enabled: true, onlyWhenInactive: true, ...picked }));
};
onMessage('init_character_data', (m) => { alertsFor = m.character && m.character.id; storeAlerts(); });
onConfig(storeAlerts);

/** For what the game itself does not notify about */
const alertAway = (key, title, body) => { if (config.alerts.includes(key) && document.hidden) new AppNotification(title, { body }); };

/** WebView goes on claiming focus after the app has left the screen, and the game stays quiet while it has focus */
const hasFocus = document.hasFocus.bind(document);
document.hasFocus = () => !document.hidden && hasFocus();

/** canAsk: Android would still show its question. After a final no only its settings help. */
app.notifyPermission = (state, canAsk) => { permission = state; app.configure({ notifications: state, canAskNotify: !!canAsk }); for (const resolve of asked) resolve(state); asked = []; };
app.notifyClicked = guard((id) => {
    const note = notes.get(id);
    if (!note) return;
    notes.delete(id);
    const event = new Event('click');
    if (typeof note.onclick === 'function') note.onclick(event);
    note.dispatchEvent(event);
});
