// Files a page offers for download live in its own memory, out of the app's reach: read them here and hand them over.
// Used on its own in the in-app browser, so it needs nothing from the other modules.
document.addEventListener('click', (event) => {
    const link = event.target.closest && event.target.closest('a[download]');
    if (!link || !window.MwiNative || !/^(blob|data):/.test(link.href)) return;
    event.preventDefault();
    fetch(link.href).then((r) => r.blob()).then((blob) => {
        const reader = new FileReader();
        reader.onload = () => window.MwiNative.postMessage(JSON.stringify({
            type: 'save', name: link.download || 'download.txt', mime: blob.type || 'application/octet-stream',
            data: String(reader.result).split(',')[1] || '',
        }));
        reader.readAsDataURL(blob);
    }).catch((e) => console.error('[MWI app] could not read the file', e));
}, true);
