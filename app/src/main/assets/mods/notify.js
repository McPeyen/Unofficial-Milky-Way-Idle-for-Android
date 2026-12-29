// The game already knows how to notify (idle, whispers, market, achievements, party, level-ups) and has settings for it,
// but Android's WebView has no Notification API. This supplies one that hands over to real Android notifications.

const notes = new Map();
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
        post('notify', { id: this.id, title: this.title, body: this.body, tag: this.tag });
    }
    /** The game closes its own after 5 seconds, which nobody would see with the phone in a pocket */
    close() { if (!document.hidden) { notes.delete(this.id); post('unnotify', { id: this.id }); } }
    static get permission() { return permission; }
    static requestPermission(callback) {
        const answer = permission === 'granted' ? Promise.resolve(permission) : new Promise((resolve) => { asked.push(resolve); post('askNotify'); });
        if (typeof callback === 'function') answer.then(callback);
        return answer;
    }
}
AppNotification.maxActions = 0;
if (!('Notification' in window)) Object.defineProperty(window, 'Notification', { value: AppNotification, configurable: true, writable: true });

app.notifyPermission = (state) => { permission = state; for (const resolve of asked) resolve(state); asked = []; };
app.notifyClicked = guard((id) => {
    const note = notes.get(id);
    if (!note) return;
    notes.delete(id);
    const event = new Event('click');
    if (typeof note.onclick === 'function') note.onclick(event);
    note.dispatchEvent(event);
});
