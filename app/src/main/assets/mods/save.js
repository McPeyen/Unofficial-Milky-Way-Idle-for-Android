// Files a page offers for download live in its own memory, out of the app's reach: read them here and hand them over.
// Used on its own in the in-app browser, so it needs nothing from the other modules.
const savedLinks = new Map();
let lastSave = 0;

/** Tells whoever made the link how it ended, once the player has picked a place or changed their mind */
function reportSave(link, isSaved) { link.dispatchEvent(new CustomEvent('mwa-saved', { detail: isSaved })); }

function saveLink(event) {
    const link = event.composedPath().find((e) => e instanceof HTMLAnchorElement && e.hasAttribute('download'));
    if (!link || event.defaultPrevented || !window.MwiNative || !/^(blob|data):/.test(link.href)) return;
    event.preventDefault();
    const id = ++lastSave, name = link.download || 'download.txt';
    savedLinks.set(id, link);
    fetch(link.href).then((r) => r.blob()).then((blob) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            window.MwiNative.postMessage(JSON.stringify({
                type: 'save', id, name, mime: blob.type || 'application/octet-stream', data: String(reader.result).split(',')[1] || '',
            }));
            resolve();
        };
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    })).catch((e) => {
        console.error('[MWI app] could not read the file', e);
        savedLinks.delete(id);
        reportSave(link, false);
    });
}
document.addEventListener('click', saveLink, true);

if (window.MwiNative) window.MwiNative.addEventListener('message', (event) => {
    let answer;
    try { answer = JSON.parse(event.data); } catch (e) { return; }
    const link = savedLinks.get(answer.saved);
    if (!link) return;
    savedLinks.delete(answer.saved);
    reportSave(link, answer.ok === true);
});

// Most exports click a link that was never put on the page, and those clicks don't pass the document
for (const name of ['click', 'dispatchEvent']) {
    const original = HTMLAnchorElement.prototype[name];
    HTMLAnchorElement.prototype[name] = function (...args) {
        if (this.isConnected || !this.hasAttribute('download')) return original.apply(this, args);
        this.addEventListener('click', saveLink);
        try { return original.apply(this, args); } finally { this.removeEventListener('click', saveLink); }
    };
}
