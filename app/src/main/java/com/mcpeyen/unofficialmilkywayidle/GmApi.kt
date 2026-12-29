package com.mcpeyen.unofficialmilkywayidle

internal object GmApi {
    val source = """
        function createApi(bridge, token, info, resources) {
            const listeners = new Map(), callbacks = new Map();
            let sequence = 0;
            const randomId = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-') + '-' + (++sequence);
            function invoke(fn, ...args) {
                if (typeof fn !== 'function') return;
                try { fn(...args); } catch (e) { report(e); }
            }
            function getValue(key, fallback) {
                const json = bridge.getValue(token, String(key));
                if (json == null) return fallback;
                try { return JSON.parse(json); } catch (_) { return json; }
            }
            function change(key, value, remove) {
                key = String(key);
                const previous = getValue(key);
                const ok = remove ? bridge.deleteValue(token, key) :
                    bridge.setValue(token, key, JSON.stringify(value));
                if (!ok) throw new Error('Could not save GM value');
                for (const listener of Array.from(listeners.values())) {
                    if (listener.key === key) invoke(listener.fn, key, previous, value, false);
                }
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
            function registerMenuCommand(caption, run) {
                const id = randomId();
                const menu = window.__mwiMenuCommands || (window.__mwiMenuCommands = []);
                menu.push({id, script:info.script.name, caption:String(caption), run});
                return id;
            }
            function unregisterMenuCommand(id) {
                const menu = window.__mwiMenuCommands || [];
                const index = menu.findIndex(item => item.id === id);
                if (index !== -1) menu.splice(index, 1);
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
                    if (type === 'load') {
                        try {
                            const data = new Uint8Array(response.loaded);
                            let offset = 0;
                            for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
                            const mime = d.overrideMimeType || response.mime || '';
                            const charset = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(mime);
                            let decoder;
                            try { decoder = new TextDecoder(charset ? charset[1] : 'utf-8'); }
                            catch (_) { decoder = new TextDecoder(); }
                            const text = response.responseText = decoder.decode(data);
                            switch (String(d.responseType || 'text').toLowerCase()) {
                                case 'json':
                                    try { response.response = JSON.parse(text); } catch (_) { response.response = null; }
                                    break;
                                case 'blob': response.response = new Blob([data], {type:mime}); break;
                                case 'arraybuffer': response.response = data.buffer; break;
                                default: response.response = text;
                            }
                        } catch (e) { type = 'error'; response.error = String(e); }
                    }
                    response.type = type;
                    chunks.length = 0;
                    if (resolve) (type === 'load' ? resolve : reject)(response);
                    if (type === 'detached') return;
                    invoke(d.onreadystatechange, response);
                    invoke(d['on' + type], response);
                    invoke(d.onloadend, response);
                }
                function abort() {
                    if (!callbacks.has(id)) return;
                    try { bridge.abort(token, id); } catch (_) {}
                    finish('abort');
                }
                function poll() {
                    if (!callbacks.has(id)) return;
                    try {
                        for (let i = 0; i < 16; ++i) {
                            const message = bridge.poll(token, id);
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
                try {
                    const request = {
                        url:new URL(d.url, location.href).href, method:d.method || 'GET',
                        headers:d.headers, data:d.data, timeout:d.timeout || 30000, anonymous:!!d.anonymous
                    };
                    if (!d.url || !bridge.request(token, id, JSON.stringify(request))) {
                        throw new Error('Request rejected');
                    }
                    timer = setTimeout(poll, 0);
                } catch (e) { timer = setTimeout(() => finish('error', {error:String(e)}), 0); }
                return {abort};
            }
            function promiseRequest(details) {
                let handle;
                const promise = new Promise((resolve, reject) => { handle = startRequest(details, resolve, reject); });
                promise.abort = () => { if (handle) handle.abort(); };
                return promise;
            }
            const methods = {
                getValue,
                setValue: (key, value) => change(key, value, false),
                deleteValue: key => change(key, undefined, true),
                listValues: () => JSON.parse(bridge.listValues(token)),
                addValueChangeListener(key, fn) {
                    const id = ++sequence;
                    listeners.set(id, {key:String(key), fn});
                    return id;
                },
                removeValueChangeListener: id => listeners.delete(id),
                addElement, addStyle: textContent => addElement('style', {textContent}),
                log: (...args) => console.log(...args),
                getResourceURL: resource, getResourceUrl: resource,
                getResourceText: name => new TextDecoder().decode(bytes(resource(name).split(',')[1] || '')),
                setClipboard: text => bridge.setClipboard(token, String(text)),
                openInTab: url => bridge.openInTab(token, String(url)),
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
