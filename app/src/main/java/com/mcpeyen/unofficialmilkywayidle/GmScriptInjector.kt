package com.mcpeyen.unofficialmilkywayidle

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLConnection
import java.util.Base64

internal object GmScriptInjector {
    fun build(source: ScriptSource, bridgeName: String, token: String, version: String): String {
        val meta = source.metadata
        val name = JSONObject.quote(source.info.name)
        val marker = JSONObject.quote("__mwi_ran_" + source.info.filename)
        val noFrames = meta.noFrames
        val positives = JSONArray(meta.positives)
        val negatives = JSONArray(meta.negatives)
        val code = JSONObject.quote((source.libraries + source.content).joinToString("\n;\n", postfix = "\n"))
        val info = info(source, version)
        val privileged = !meta.raw && "none" !in meta.all("grant")
        val api = if (privileged) {
            val data = JSONObject()
            for ((key, bytes) in source.resources) {
                val url = meta.resources.getValue(key).substringBefore('?').substringBefore('#')
                val mime = URLConnection.guessContentTypeFromName(url) ?: "application/octet-stream"
                data.put(key, "data:$mime;base64," + Base64.getEncoder().encodeToString(bytes))
            }
            "createApi(window[" + JSONObject.quote(bridgeName) + "], " + JSONObject.quote(token) +
                ", info, JSON.parse(" + JSONObject.quote(data.toString()) + "))"
        } else "{unsafeWindow:window, GM_info:info, GM:{info}}"
        val execute = if (meta.unwrap) global(code, !meta.raw) else """
            const fn = new Function(...Object.keys(api), $code);
            fn.call(window, ...Object.values(api));
        """
        val timing = when (meta.runAt) {
            "document-start" -> "run();"
            "document-idle" -> """
                if (document.readyState === 'complete') run();
                else window.addEventListener('load', () => setTimeout(run, 0), {once:true});
            """
            else -> """
                if (document.readyState !== 'loading') run();
                else document.addEventListener('DOMContentLoaded', run, {once:true});
            """
        }
        val factory = if (privileged) GmApi.source else ""
        return """
            ;(function() {
                'use strict';
                if (window !== window.top && $noFrames) return;
                const report = e => console.error('Userscript', $name, e);
                try {
                    const matches = pattern => {
                        try { return new RegExp(pattern).test(location.href); }
                        catch (e) { report(e); return false; }
                    };
                    const positive = $positives;
                    if ($negatives.some(matches) || (positive.length && !positive.some(matches))) return;
                    if (document[$marker]) return;
                    Object.defineProperty(document, $marker, {value:true});
                    $factory
                    const info = $info;
                    const api = $api;
                    function run() {
                        try { $execute }
                        catch (e) { report(e); }
                    }
                    $timing
                } catch (e) { report(e); }
            })();
        """
    }

    private fun global(code: String, withApi: Boolean): String {
        val bind = if (withApi) "Object.assign(window, api);" else ""
        return """
            const body = $code;
            const parent = document.head || document.documentElement;
            const previous = new Map();
            const onError = event => report(event.error || event.message);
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
            .put("scriptHandler", "McMilkyWayIdle").put("version", version)
    }
}
