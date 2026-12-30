package com.mcpeyen.unofficialmilkywayidle

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLConnection
import java.util.Base64

internal object GmScriptInjector {
    fun build(
        source: ScriptSource, bridgeName: String, token: String, version: String, errorToken: String = ""
    ): String {
        val meta = source.metadata
        val name = JSONObject.quote(source.info.name)
        val marker = JSONObject.quote("__mwi_ran_" + source.info.filename)
        val noFrames = meta.noFrames || meta.origins().isEmpty()
        val bridge = JSONObject.quote(bridgeName)
        val reporter = JSONObject.quote(errorToken)
        val positives = JSONArray(meta.positives)
        val negatives = JSONArray(meta.negatives)
        val info = info(source, version)
        val privileged = !meta.raw && "none" !in meta.all("grant")
        val api = if (privileged) {
            val data = JSONObject()
            for ((key, bytes) in source.resources) {
                val url = meta.resources.getValue(key).substringBefore('?').substringBefore('#')
                val mime = URLConnection.guessContentTypeFromName(url) ?: "application/octet-stream"
                data.put(key, "data:$mime;base64," + Base64.getEncoder().encodeToString(bytes))
            }
            "createApi(native, " + JSONObject.quote(token) +
                ", info, JSON.parse(" + JSONObject.quote(data.toString()) + "))"
        } else "{unsafeWindow:window, GM_info:info, GM:{info}}"
        val execute = if (meta.unwrap) global(!meta.raw) else """
            let fn;
            try { fn = make(make0, scope(body)); }
            catch (e) {
                // A script may declare a GM name itself, which only works one function further in
                try { fn = call(make(make0, scope('return function(){' + body + '\n}')), window, given); }
                catch (_) { throw e; }
            }
            call(fn, window, given);
        """
        val timing = when (meta.runAt) {
            // Scripts expect a head to put their styles in, and Android is just too early for that. The observer is
            // told about it before the page runs its first script, so hooks are still in place in time.
            "document-start" -> onceThere("document.head")
            "document-body" -> onceThere("document.body")
            "document-idle", "context-menu" -> """
                if (document.readyState === 'complete') run();
                else {
                    // Usually right after the load event, but one image or advert that hangs must not hold it up
                    let started = false;
                    const start = () => { if (!started) { started = true; run(); } };
                    const wait = () => setTimeout(start, 1500);
                    window.addEventListener('load', () => setTimeout(start, 0), {once:true});
                    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wait, {once:true});
                    else wait();
                }
            """
            else -> """
                if (document.readyState !== 'loading') run();
                else document.addEventListener('DOMContentLoaded', run, {once:true});
            """
        }
        val factory = if (privileged) GmApi.source else ""
        // Some bundles access GM functions through globalThis even inside asynchronous callbacks.
        val globals = if (!meta.unwrap && "globalThis.GM" in source.content) """
            api.globalThis = new Proxy(window, {
                get(target, key) {
                    if (Object.prototype.hasOwnProperty.call(api, key)) return api[key];
                    const value = target[key];
                    return typeof value === 'function' && !value.prototype ? value.bind(target) : value;
                },
                set(target, key, value) { target[key] = value; return true; }
            });
        """ else ""
        val prefix = """
            ;(function() {
                'use strict';
                if (window !== window.top && $noFrames) return;
                if (window !== window.top) {
                    try { if (window.top.location.origin !== location.origin) return; }
                    catch (_) { return; }
                }
                const report = e => console.error('Userscript', $name, e);
                try {
                    const href = location.href, plain = href.split('#')[0];
                    const matches = pattern => {
                        try { return new RegExp(pattern).test(pattern.includes('#') ? href : plain); }
                        catch (e) { report(e); return false; }
                    };
                    const positive = $positives;
                    if ($negatives.some(matches) || (positive.length && !positive.some(matches))) return;
                    if (document[$marker]) return;
                    Object.defineProperty(document, $marker, {value:true});
                    const native = window[$bridge];
                    const runError = native && native.runError && native.runError.bind(native, $reporter);
                    if (runError && window === window.top) runError(null);
                    $factory
                    const info = $info;
                    const api = $api;
                    $globals
                    // The script may run after the page's own code, which must not get to see any of this
                    const {construct:make, apply:call} = Reflect, make0 = Function;
                    const names = Object.keys(api), given = Object.values(api);
                    function scope(code) {
                        const all = [];
                        for (let i = 0; i < names.length; ++i) all[i] = names[i];
                        all[names.length] = code;
                        return all;
                    }
                    function failed(e) {
                        report(e);
                        if (runError) runError(String(e).slice(0, 300));
                    }
                    function run() {
                        const body = """
        val suffix = """;
                        try { $execute }
                        catch (e) { failed(e); }
                    }
                    $timing
                } catch (e) { report(e); }
            })();
        """
        // Bound the temporary strings while keeping libraries and script in the same lexical scope.
        val size = source.content.length + source.libraries.sumOf { it.length }
        return buildString(prefix.length + suffix.length + size + size / 8) {
            append(prefix)
            append('"')
            fun quotePart(text: String) {
                for (start in text.indices step 65536) {
                    val quoted = JSONObject.quote(text.substring(start, minOf(start + 65536, text.length)))
                    append(quoted, 1, quoted.length - 1)
                }
                append("\\n")
            }
            for (library in source.libraries) {
                quotePart(library)
                append(";\\n")
            }
            quotePart(source.content)
            append('"')
            append(suffix)
        }
    }

    private fun global(withApi: Boolean): String {
        val bind = if (withApi) "Object.assign(window, api);" else ""
        return """
            const parent = document.head || document.documentElement;
            const previous = new Map();
            const onError = event => failed(event.error || event.message);
            try {
                if ($withApi) for (const key of Object.keys(api)) {
                    previous.set(key, Object.getOwnPropertyDescriptor(window, key));
                }
                $bind
                if (!parent) { (0, eval)(body); return; }
                const el = document.createElement('script');
                el.textContent = body;
                window.addEventListener('error', onError);
                parent.appendChild(el);
                el.remove();
            } finally {
                window.removeEventListener('error', onError);
                for (const [key, descriptor] of previous) {
                    if (descriptor) Object.defineProperty(window, key, descriptor);
                    else delete window[key];
                }
            }
        """
    }

    private fun info(source: ScriptSource, version: String): JSONObject {
        val meta = source.metadata
        val script = JSONObject().apply {
            put("name", meta.name.ifBlank { source.info.name })
            put("namespace", meta.namespace)
            put("version", meta.version.ifBlank { source.info.version })
            put("description", meta.first("description"))
            put("author", meta.first("author"))
            put("icon", meta.first("icon"))
            put("downloadURL", meta.first("downloadurl").ifBlank { source.info.url })
            put("updateURL", meta.first("updateurl").ifBlank { source.info.url })
            put("matches", JSONArray(meta.all("match")))
            put("includes", JSONArray(meta.all("include")))
            put("excludes", JSONArray(meta.all("exclude")))
            put("grant", JSONArray(meta.all("grant")))
            put("requires", JSONArray(meta.requires))
            put("resources", JSONObject(meta.resources))
            put("run-at", meta.runAt)
            put("noframes", meta.noFrames)
            put("unwrap", meta.unwrap)
        }
        return JSONObject().put("script", script).put("scriptMetaStr", meta.header)
            .put("scriptHandler", "Tampermonkey").put("version", version)
    }

    private fun onceThere(element: String) = """
        if ($element) run();
        else {
            let started = false;
            const start = () => {
                if (!$element || started) return;
                started = true;
                observer.disconnect();
                run();
            };
            const observer = new MutationObserver(start);
            observer.observe(document, {childList:true, subtree:true});
            // A short page can be ready before the observer is told; capturing on window beats document-end scripts
            window.addEventListener('DOMContentLoaded', start, {capture:true, once:true});
        }
    """
}
