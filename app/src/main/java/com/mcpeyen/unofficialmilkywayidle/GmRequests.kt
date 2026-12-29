package com.mcpeyen.unofficialmilkywayidle

import android.webkit.CookieManager
import org.json.JSONObject
import java.io.Closeable
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.util.Base64
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Future
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

// The initiating frame pulls events. evaluateJavascript would always target the top document.
internal class GmRequests : Closeable {
    private val workers = ThreadPoolExecutor(4, 4, 30L, TimeUnit.SECONDS, ArrayBlockingQueue(32))
        .apply { allowCoreThreadTimeOut(true) }
    private val timer = ScheduledThreadPoolExecutor(1).apply { removeOnCancelPolicy = true }
    private val active = ConcurrentHashMap<Pair<String, String>, Request>()

    @Synchronized
    fun start(token: String, id: String, details: JSONObject): Boolean {
        val key = token to id
        val request = Request(key, details)
        if (workers.isShutdown || active.size >= 36 || active.putIfAbsent(key, request) != null) return false
        return try {
            request.start()
            true
        } catch (_: Exception) {
            abort(token, id)
            false
        }
    }

    fun poll(token: String, id: String): String? {
        val request = active[token to id] ?: return null
        return request.poll()
    }

    fun abort(token: String, id: String) {
        active.remove(token to id)?.cancel()
    }

    @Synchronized
    override fun close() {
        active.values.forEach { it.cancel() }
        active.clear()
        workers.shutdownNow()
        timer.shutdownNow()
    }

    private inner class Request(val key: Pair<String, String>, val details: JSONObject) {
        // Apply backpressure if the renderer is paused or cannot keep up.
        private val events = ArrayBlockingQueue<String>(8)
        private var terminal: String? = null
        private val timeout = details.optLong("timeout").takeIf { it > 0 }
            ?.coerceAtMost(Int.MAX_VALUE.toLong())?.toInt() ?: 30000
        @Volatile private var done = false
        @Volatile private var connection: HttpURLConnection? = null
        private var worker: Future<*>? = null
        private var deadline: Future<*>? = null
        private var expiry: Future<*>? = null

        @Synchronized
        fun start() {
            deadline = timer.schedule(Runnable {
                if (finish("timeout")) disconnect()
            }, timeout.toLong(), TimeUnit.MILLISECONDS)
            worker = workers.submit(Runnable {
                try {
                    if (!done) runRequest()
                } catch (_: SocketTimeoutException) {
                    finish("timeout")
                } catch (_: Throwable) {
                    finish("error")
                }
            })
        }

        @Synchronized
        fun poll(): String {
            events.poll()?.let { return it }
            val event = terminal ?: return ""
            active.remove(key, this)
            expiry?.cancel(false)
            return event
        }

        @Synchronized
        fun cancel() {
            done = true
            deadline?.cancel(false)
            expiry?.cancel(false)
            events.clear()
            disconnect()
        }

        private fun disconnect() {
            worker?.cancel(true)
            runCatching { connection?.disconnect() }
        }

        @Synchronized
        private fun finish(type: String, response: JSONObject = JSONObject()): Boolean {
            if (done) return false
            done = true
            deadline?.cancel(false)
            terminal = response.put("type", type).toString()
            // Navigation may have destroyed the requesting document.
            expiry = timer.schedule(Runnable { active.remove(key, this) }, 60, TimeUnit.SECONDS)
            return true
        }

        private fun runRequest() {
            var url = URL(details.getString("url"))
            var method = details.optString("method").ifBlank { "GET" }.uppercase()
            var sendAuth = true
            repeat(11) {
                if (done) return
                // Browsers allow characters such as | and {} that java.net.URI refuses, so check the parts instead.
                require(url.protocol in setOf("http", "https") && url.host.isNotEmpty() && url.userInfo == null)
                val http = url.openConnection() as HttpURLConnection
                connection = http
                try {
                    if (done) return
                    http.instanceFollowRedirects = false
                    http.connectTimeout = timeout
                    http.readTimeout = timeout
                    http.useCaches = false
                    http.requestMethod = method
                    val headers = details.optJSONObject("headers") ?: JSONObject()
                    for (name in headers.keys()) {
                        when (name.trim().lowercase()) {
                            "host", "cookie", "cookie2", "content-length", "transfer-encoding" -> continue
                            "authorization", "proxy-authorization" -> if (!sendAuth) continue
                        }
                        http.setRequestProperty(name, headers.getString(name))
                    }
                    if (!details.optBoolean("anonymous")) {
                        CookieManager.getInstance().getCookie(url.toString())?.let {
                            http.setRequestProperty("Cookie", it)
                        }
                    }
                    if (method != "GET" && method != "HEAD" && !details.isNull("data")) {
                        http.doOutput = true
                        val bytes = details.getString("data").toByteArray()
                        http.setFixedLengthStreamingMode(bytes.size)
                        http.outputStream.use { it.write(bytes) }
                    }
                    val status = http.responseCode
                    if (status < 100) throw IOException("No HTTP response")
                    val location = http.getHeaderField("Location")
                    if (status in listOf(301, 302, 303, 307, 308) && location != null) {
                        val next = URL(url, location)
                        if (url.host != next.host || url.protocol != next.protocol || url.port != next.port) {
                            sendAuth = false
                        }
                        if ((status == 303 && method != "HEAD") || (status in 301..302 && method == "POST")) {
                            method = "GET"
                        }
                        url = next
                        http.inputStream?.close()
                    } else {
                        receive(http, status)
                        return
                    }
                } finally {
                    runCatching { http.disconnect() }
                    connection = null
                }
            }
            throw IOException("Too many redirects")
        }

        private fun receive(http: HttpURLConnection, status: Int) {
            val headers = buildString {
                for ((name, values) in http.headerFields) {
                    if (name != null) for (value in values) append("$name: $value\r\n")
                }
            }
            val total = http.contentLengthLong
            val input = if (status >= 400) http.errorStream else http.inputStream
            var loaded = 0
            input?.use {
                val buffer = ByteArray(64 * 1024)
                while (!done) {
                    var count = 0
                    while (count < buffer.size && !done) {
                        val n = it.read(buffer, count, buffer.size - count)
                        if (n < 0) break
                        count += n
                        loaded += n
                        if (loaded > 32 * 1024 * 1024) throw IOException("Response too large")
                        if (it.available() == 0) break
                    }
                    if (count == 0 || done) break
                    val bytes = if (count == buffer.size) buffer else buffer.copyOf(count)
                    val event = JSONObject().put("type", "progress")
                        .put("data", Base64.getEncoder().encodeToString(bytes))
                        .put("loaded", loaded).put("total", total.coerceAtLeast(0L))
                        .put("lengthComputable", total >= 0).toString()
                    if (!done) events.put(event)
                }
            }
            finish("load", JSONObject()
                .put("status", status)
                .put("statusText", http.responseMessage.orEmpty())
                .put("responseHeaders", headers)
                .put("finalUrl", http.url.toString())
                .put("mime", http.contentType.orEmpty())
                .put("loaded", loaded).put("total", total.coerceAtLeast(0L))
                .put("lengthComputable", total >= 0))
        }
    }
}
