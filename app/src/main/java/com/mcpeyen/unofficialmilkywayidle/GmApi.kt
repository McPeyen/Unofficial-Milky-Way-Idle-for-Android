package com.mcpeyen.unofficialmilkywayidle

internal object GmApi {
    val source = """
        function createApi(native, token, info, resources) {
            const bridge = Object.create(null);
            for (const name of ['getValue','getValues','changeValues','listValues','begin','watch','take',
                                'request','abort','poll','download','setClipboard','openInTab']) {
                bridge[name] = native[name].bind(native, token);
            }
            const listeners = new Map(), callbacks = new Map();
            const {parse, stringify} = JSON;
            const topFrame = window === window.top;
            if (topFrame) {
                let hook;
                function receive(id) {
                    if (typeof id !== 'string') return;
                    const changes = bridge.take(id);
                    if (changes) notify(changes, true);
                }
                function subscribe() {
                    if (hook) delete window[hook];
                    hook = bridge.begin();
                    Object.defineProperty(window, hook, {value:receive, configurable:true});
                    for (const {key} of listeners.values()) bridge.watch(key, true);
                }
                subscribe();
                window.addEventListener('pageshow', event => {
                    if (event.isTrusted && event.persisted) subscribe();
                });
            }
            let sequence = 0;
            const randomId = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-') + '-' + (++sequence);
            function invoke(fn, ...args) {
                if (typeof fn !== 'function') return;
                try { fn(...args); } catch (e) { report(e); }
            }
            function getValue(key, fallback) {
                const json = bridge.getValue(String(key));
                if (json == null) return fallback;
                try { return parse(json); } catch (_) { return json; }
            }
            function getValues(keys = null) {
                const defaults = keys != null && !Array.isArray(keys);
                const names = keys == null ? null : defaults ? Object.keys(keys) : keys.map(String);
                const stored = parse(bridge.getValues(JSON.stringify(names)));
                const result = defaults ? {...keys} : {};
                for (const [key, json] of Object.entries(stored)) {
                    Object.defineProperty(result, key, {
                        value:parse(json), enumerable:true, configurable:true, writable:true
                    });
                }
                return result;
            }
            function notify(json, remote) {
                if (!listeners.size) return;
                for (const [key, old, value] of parse(json)) {
                    for (const listener of Array.from(listeners.values())) {
                        if (listener.key === key) invoke(listener.fn, key, old == null ? undefined : parse(old),
                            value == null ? undefined : parse(value), remote);
                    }
                }
            }
            function change(batch) {
                const watched = Array.from(listeners.values()).some(item =>
                    Object.prototype.hasOwnProperty.call(batch, item.key));
                const changes = bridge.changeValues(JSON.stringify(batch), watched);
                if (changes == null) throw new Error('Could not save GM values');
                notify(changes, false);
            }
            function setValues(values) {
                const batch = Object.create(null);
                for (const [key, value] of Object.entries(values)) {
                    const json = stringify(value);
                    batch[key] = json === undefined ? null : json;
                }
                change(batch);
            }
            function deleteValues(keys) {
                const batch = Object.create(null);
                for (const key of keys) batch[key] = null;
                change(batch);
            }
            function addElement(...args) {
                const parent = typeof args[0] === 'string' ? null : args.shift();
                const [tag, attrs] = args, el = document.createElement(tag);
                for (const [key, value] of Object.entries(attrs || {})) {
                    if (key === 'textContent') el.textContent = value;
                    else el.setAttribute(key, value);
                }
                const target = parent || document.head || document.documentElement;
                if (target) target.appendChild(el);
                else {
                    const observer = new MutationObserver(() => {
                        if (!document.documentElement) return;
                        observer.disconnect();
                        (document.head || document.documentElement).appendChild(el);
                    });
                    observer.observe(document, {childList:true});
                }
                return el;
            }
            function resource(name) {
                return Object.prototype.hasOwnProperty.call(resources, name) ? resources[name] : '';
            }
            function bytes(data) {
                const raw = atob(data), result = new Uint8Array(raw.length);
                for (let i = 0; i < raw.length; ++i) result[i] = raw.charCodeAt(i);
                return result;
            }
            function notification(text, title, image, onclick) {
                if (typeof window.Notification !== 'function') return;
                const d = typeof text === 'object' ? text : {text, title, image, onclick};
                const n = new window.Notification(d.title || info.script.name, {body:d.text, icon:d.image});
                n.onclick = d.onclick;
                n.onclose = d.ondone;
                return n;
            }
            const commands = new Map();
            const menuChanged = () => window.dispatchEvent(new CustomEvent('mwi-menu-commands'));
            function registerMenuCommand(caption, run, options) {
                const opts = options && typeof options === 'object' ? options : {};
                const id = opts.id == null ? randomId() : opts.id;
                const menu = window.__mwiMenuCommands || (window.__mwiMenuCommands = []);
                const entry = {id, script:info.script.name, caption:String(caption), run,
                    title:opts.title, autoClose:opts.autoClose !== false};
                const index = menu.indexOf(commands.get(id));
                if (index < 0) menu.push(entry);
                else menu[index] = entry;
                commands.set(id, entry);
                menuChanged();
                return id;
            }
            function unregisterMenuCommand(id) {
                const menu = window.__mwiMenuCommands || [];
                const index = menu.indexOf(commands.get(id));
                commands.delete(id);
                if (index !== -1) { menu.splice(index, 1); menuChanged(); }
            }
            function openInTab(url) {
                bridge.openInTab(new URL(url, location.href).href);
                let closed = false;
                return {
                    get closed() { return closed; },
                    onclose:null,
                    close() {
                        if (closed) return;
                        closed = true;
                        invoke(this.onclose);
                    }
                };
            }
            function download(details, name) {
                const d = typeof details === 'string' ? {url:details, name} : details;
                if (!d.url && !d.blob) throw new Error('Missing download URL');
                const blob = d.blob instanceof Blob ? d.blob : d.url instanceof Blob ? d.url : null;
                if (!document.documentElement && (blob || /^(blob|data):/.test(d.url))) {
                    document.addEventListener('DOMContentLoaded', () => download(d), {once:true});
                    return;
                }
                const url = blob ? URL.createObjectURL(blob) : new URL(d.url, location.href).href;
                if (/^(blob|data):/.test(url)) {
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = d.name || 'download';
                    link.hidden = true;
                    link.addEventListener('mwa-saved', event => {
                        if (event.detail) invoke(d.onload, {url});
                        else invoke(d.onerror, {error:'not_saved', details:'The file was not saved'});
                    });
                    (document.body || document.documentElement).appendChild(link);
                    let isTaken = false;
                    try { isTaken = !link.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); } finally {
                        link.remove();
                        if (blob) setTimeout(() => URL.revokeObjectURL(url), 0);
                    }
                    if (isTaken) return {abort() {}};
                } else if (!bridge.download(url, d.name || '')) {
                    const error = new Error('Download rejected');
                    invoke(d.onerror, error);
                    throw error;
                }
                setTimeout(() => invoke(d.onload, {url}), 0);
                return {abort() {}};
            }

            async function requestBody(d, request) {
                const data = d.data;
                if (data == null || /^(GET|HEAD)$/i.test(request.method)) return;
                const binary = d.binary && typeof data === 'string';
                if (typeof data === 'string' && !binary) {
                    request.data = data;
                } else {
                    // Let Chromium serialize FormData, including filenames and the matching boundary.
                    const body = new Response(binary ? Uint8Array.from(data, c => c.charCodeAt(0)) : data);
                    // Blob.type lowercases the case-sensitive multipart boundary.
                    request.mime = body.headers.get('content-type');
                    const blob = await body.blob();
                    request.data = await new Promise((resolve, reject) => {
                        const reader = new FileReader();
                        reader.onload = () => resolve(reader.result.split(',')[1]);
                        reader.onerror = () => reject(reader.error);
                        reader.readAsDataURL(blob);
                    });
                    request.base64 = true;
                }
                if (!Object.keys(request.headers).some(k => k.toLowerCase() === 'content-type')) {
                    request.headers['Content-Type'] = request.mime ||
                        (request.base64 ? 'application/octet-stream' : 'text/plain;charset=UTF-8');
                }
            }
            function responseBody(d, event, chunks) {
                const mime = d.overrideMimeType || event.mime || '';
                const type = String(d.responseType || 'text').toLowerCase();
                let data;
                function buffer() {
                    if (!data) {
                        data = new Uint8Array(event.loaded);
                        let offset = 0;
                        for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
                        chunks.length = 0;
                    }
                    return data;
                }
                function lazy(key, read) {
                    Object.defineProperty(event, key, {enumerable:true, configurable:true, get() {
                        const value = read();
                        Object.defineProperty(event, key, {value, enumerable:true, configurable:true});
                        return value;
                    }});
                }
                lazy('responseText', () => {
                    const charset = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(mime);
                    let decoder;
                    try { decoder = new TextDecoder(charset ? charset[1] : 'utf-8'); }
                    catch (_) { decoder = new TextDecoder(); }
                    return decoder.decode(buffer());
                });
                lazy('responseXML', () => {
                    const html = /^text\/html/i.test(mime);
                    if (type !== 'document' && !/xml/i.test(mime)) return null;
                    const doc = new DOMParser().parseFromString(event.responseText, html ? 'text/html' : 'application/xml');
                    return !html && doc.querySelector('parsererror') ? null : doc;
                });
                lazy('response', () => {
                    switch (type) {
                        case 'json':
                            try { return parse(event.responseText); } catch (_) { return null; }
                        case 'blob': return new Blob([buffer()], {type:mime});
                        case 'arraybuffer': return buffer().buffer;
                        case 'document': return event.responseXML;
                        case 'stream':
                        default: return event.responseText;
                    }
                });
            }
            function startRequest(details, resolve, reject) {
                const d = Object.assign({}, details), id = randomId(), chunks = [];
                let timer;
                function finish(type, event) {
                    if (!callbacks.delete(id)) return;
                    clearTimeout(timer);
                    const response = Object.assign({
                        readyState:4, status:0, statusText:'', responseHeaders:'', finalUrl:d.url,
                        responseText:'', response:null, context:d.context
                    }, event);
                    if (type === 'load') responseBody(d, response, chunks);
                    else chunks.length = 0;
                    response.type = type;
                    if (resolve) (type === 'load' ? resolve : reject)(response);
                    if (type === 'detached') return;
                    invoke(d.onreadystatechange, response);
                    invoke(d['on' + type], response);
                    invoke(d.onloadend, response);
                }
                function abort() {
                    if (!callbacks.has(id)) return;
                    try { bridge.abort(id); } catch (_) {}
                    finish('abort');
                }
                function poll() {
                    if (!callbacks.has(id)) return;
                    try {
                        for (let i = 0; i < 16; ++i) {
                            const message = bridge.poll(id);
                            if (message === 'detached') return finish('detached');
                            if (message == null) return finish('error');
                            if (!message) { timer = setTimeout(poll, 30); return; }
                            const event = JSON.parse(message);
                            if (event.type !== 'progress') return finish(event.type, event);
                            chunks.push(bytes(event.data));
                            delete event.data;
                            event.context = d.context;
                            event.readyState = 3;
                            invoke(d.onprogress, event);
                            if (!callbacks.has(id)) return;
                        }
                        timer = setTimeout(poll, 0);
                    } catch (e) { finish('error', {error:String(e)}); }
                }
                callbacks.set(id, finish);
                async function send() {
                    if (!d.url) throw new Error('Missing URL');
                    d.url = new URL(d.url, location.href).href;
                    const request = {
                        url:d.url, method:d.method || 'GET', headers:{...d.headers},
                        user:d.user, password:d.password, redirect:d.redirect, cookie:d.cookie,
                        nocache:!!d.nocache, timeout:d.timeout || 0, anonymous:!!d.anonymous
                    };
                    await requestBody(d, request);
                    if (!callbacks.has(id)) return;
                    invoke(d.onloadstart, {type:'loadstart', readyState:1, context:d.context, loaded:0, total:0});
                    if (!callbacks.has(id)) return;
                    if (!bridge.request(id, JSON.stringify(request))) throw new Error('Request rejected');
                    timer = setTimeout(poll, 0);
                }
                send().catch(e => finish('error', {error:String(e)}));
                return {abort};
            }
            function promiseRequest(details) {
                let handle;
                const promise = new Promise((resolve, reject) => { handle = startRequest(details, resolve, reject); });
                promise.abort = () => { if (handle) handle.abort(); };
                return promise;
            }
            const methods = {
                getValue, getValues, setValues, deleteValues,
                setValue: (key, value) => setValues({[key]:value}),
                deleteValue: key => deleteValues([key]),
                listValues: () => parse(bridge.listValues()),
                addValueChangeListener(key, fn) {
                    const id = ++sequence;
                    listeners.set(id, {key:String(key), fn});
                    if (topFrame) bridge.watch(String(key), true);
                    return id;
                },
                removeValueChangeListener(id) {
                    const item = listeners.get(id);
                    if (!item) return false;
                    listeners.delete(id);
                    if (topFrame && !Array.from(listeners.values()).some(x => x.key === item.key)) {
                        bridge.watch(item.key, false);
                    }
                    return true;
                },
                addElement, addStyle: textContent => addElement('style', {textContent}),
                log: (...args) => console.log(...args),
                getResourceURL: resource, getResourceUrl: resource,
                getResourceText: name => new TextDecoder().decode(bytes(resource(name).split(',')[1] || '')),
                setClipboard: text => bridge.setClipboard(String(text)),
                openInTab, download,
                registerMenuCommand, unregisterMenuCommand, notification
            };
            const api = {unsafeWindow:window, GM_info:info, GM_xmlhttpRequest:d => startRequest(d)};
            api.GM_xmlHttpRequest = api.GM_xmlhttpRequest;
            const GM = api.GM = {info, xmlHttpRequest:promiseRequest, xmlhttpRequest:promiseRequest};
            for (const [name, fn] of Object.entries(methods)) {
                api['GM_' + name] = fn;
                GM[name] = async (...args) => fn(...args);
            }
            return api;
        }
    """.trimIndent()
}
