package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.annotation.StringRes
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.util.Date

private const val MAX_FILE_SIZE = 16 * 1024 * 1024

private val GREASYFORK_PAGE = Regex(
    """https://(?:www\.)?greasyfork\.org/(?:[\w-]+/)?scripts/(\d+[^/?#]*)(?:/code)?/?(?:[?#].*)?""",
    RegexOption.IGNORE_CASE
)

/** Bundled scripts are refreshed by app updates, so only linked ones can be updated by hand */
val ScriptInfo.canUpdate: Boolean
    get() = url.isNotEmpty() && !isBundled

/** Turns what the user typed into a download link, or null when it is not a usable link */
fun scriptUrlOf(input: String): String? {
    val link = input.trim().let { if ("://" in it) it else "https://$it" }
    if (link.any { it.isWhitespace() }) return null

    val uri = Uri.parse(link)
    val host = uri.host
    if (!uri.scheme.equals("https", ignoreCase = true) || host == null || '.' !in host) return null

    // People copy the address of the script's page, not of the file behind its install button
    val page = GREASYFORK_PAGE.matchEntire(link) ?: return link
    return "https://greasyfork.org/scripts/${page.groupValues[1]}/code/script.user.js"
}

@StringRes
fun ScriptResult.Failed.explanation(): Int = reason.explanation()

@StringRes
private fun ScriptResult.Reason.explanation(): Int = when (this) {
    ScriptResult.Reason.OFFLINE -> R.string.error_offline
    ScriptResult.Reason.HTTP_ERROR -> R.string.error_server
    ScriptResult.Reason.NOT_A_SCRIPT -> R.string.error_not_a_script
    ScriptResult.Reason.DEPENDENCY -> R.string.error_dependency
    ScriptResult.Reason.STORAGE -> R.string.error_storage
}

/** [runError] is what went wrong when the script last ran in the game, which matters less than not being able to run */
fun ScriptInfo.statusLine(context: Context, runError: String? = null): String = when {
    !lastError.isNullOrBlank() -> ScriptResult.Reason.entries.find { it.name == lastError }
        ?.let { context.getString(it.explanation()) } ?: lastError
    runError != null -> context.getString(R.string.status_run_error, runError)
    isBundled && version.isNotEmpty() -> context.getString(R.string.status_bundled_version, version)
    isBundled -> context.getString(R.string.status_bundled)
    version.isNotEmpty() && lastUpdated > 0 ->
        context.getString(R.string.status_version_updated, version, context.timeSince(lastUpdated))
    version.isNotEmpty() -> context.getString(R.string.status_version, version)
    lastUpdated > 0 -> context.getString(R.string.status_updated, context.timeSince(lastUpdated))
    isCustom -> context.getString(R.string.status_own_script)
    else -> context.getString(R.string.status_not_downloaded)
}

private fun Context.timeSince(time: Long): String {
    val age = System.currentTimeMillis() - time
    fun count(plural: Int, unit: Long): String {
        val amount = (age / unit).toInt()
        return resources.getQuantityString(plural, amount, amount)
    }
    return when {
        age < DateUtils.MINUTE_IN_MILLIS -> getString(R.string.time_just_now)
        age < DateUtils.HOUR_IN_MILLIS -> count(R.plurals.time_minutes, DateUtils.MINUTE_IN_MILLIS)
        age < DateUtils.DAY_IN_MILLIS -> count(R.plurals.time_hours, DateUtils.HOUR_IN_MILLIS)
        age < 30 * DateUtils.DAY_IN_MILLIS -> count(R.plurals.time_days, DateUtils.DAY_IN_MILLIS)
        else -> DateFormat.getMediumDateFormat(this).format(Date(time))
    }
}

/** A script file the user picked. [name] is what to call it when the script does not name itself. */
class ScriptFile(val name: String, val code: String)

/** Null when the file is too big or is not text. Throws an IOException when it cannot be opened. */
fun Context.readScriptFile(uri: Uri): ScriptFile? {
    val bytes = contentResolver.openInputStream(uri)?.use { input ->
        val buffer = ByteArrayOutputStream()
        val chunk = ByteArray(64 * 1024)
        while (true) {
            val count = input.read(chunk)
            if (count < 0) break
            buffer.write(chunk, 0, count)
            if (buffer.size() > MAX_FILE_SIZE) return null
        }
        buffer.toByteArray()
    } ?: throw FileNotFoundException(uri.toString())
    if (bytes.any { it == 0.toByte() }) return null
    return ScriptFile(fileName(uri).removeSuffix(".js").removeSuffix(".user"), bytes.toString(Charsets.UTF_8))
}

fun Context.fileName(uri: Uri): String = displayName(uri) ?: uri.lastPathSegment?.substringAfterLast('/').orEmpty()

/** Null when the app holding the file does not say what it is called */
fun Context.displayName(uri: Uri): String? =
    runCatching {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { row ->
            if (row.moveToFirst()) row.getString(0) else null
        }
    }.getOrNull()
