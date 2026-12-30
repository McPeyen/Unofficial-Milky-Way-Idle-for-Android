// The bench by hand, in a normal browser: node tools/bench/serve.mjs [--port=4331] [--set='{"theme":"nebula"}'] [--script=milky-way-animated,…] [--action=combat]
// Our modules are read again on every reload. In the console, __bench.say / chat / fight.start() / finish() play the server.
import http from 'node:http';
import { answer, GAME_PATH, startScripts } from './files.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => /^--(\w+)=([\s\S]*)$/.exec(a)?.slice(1) ?? [a, true]));
const PORT = +(args.port || 4331);
const START = '/__bench/start.js';
// The browser itself refuses everything that is not this server
const POLICY = "default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self'; form-action 'self'; frame-src 'none'; worker-src 'self' blob:";

http.createServer(async (request, response) => {
    const send = (status, type, body, more = {}) => { response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': POLICY, ...more }); response.end(body); };
    try {
        const url = new URL(request.url, 'http://localhost');
        if (!/^(localhost|127\.0\.0\.1)(:|$)/.test(request.headers.host || '') || request.method !== 'GET') return send(403, 'text/plain', '');
        if (url.pathname === START) return send(200, 'text/javascript; charset=utf-8', startScripts({ config: JSON.parse(args.set || '{}'), scripts: (args.script || '').split(',').filter(Boolean), action: args.action, lang: args.lang }).join('\n;\n'));
        if (url.pathname === '/' && !url.search) return send(302, 'text/plain', '', { location: GAME_PATH });
        const found = await answer(url);
        if (!found) return send(404, 'text/plain', 'Not one of the game’s public files');
        const body = /html/.test(found.type) ? found.body.toString().replace('<head>', `<head><script src="${START}"></script>`) : found.body;
        return send(found.status, found.type, body, url.pathname.startsWith('/static/') ? { 'cache-control': 'max-age=86400' } : {});
    } catch (e) { return send(502, 'text/plain', String(e)); }
}).listen(PORT, '127.0.0.1', () => console.log(`http://127.0.0.1:${PORT}${GAME_PATH}  (made-up server, nothing reaches the game; Ctrl+C ends it)`));
