package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.SoundPool
import android.os.SystemClock
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.core.content.getSystemService
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Short effects only. Leave audio focus with the player's music. */
class GameSounds(
    private val activity: ComponentActivity,
    private val settings: AppSettings,
) : DefaultLifecycleObserver {
    private val context = activity.applicationContext
    private val scope = activity.lifecycleScope
    private val audio = context.getSystemService<AudioManager>()
    private var foreground = false
    private var loading: Job? = null
    private var pool: SoundPool? = null
    private var queue: SoundQueue? = null
    internal var wanted = "" // the stream the page has asked for
        private set
    private var flowing = "" // the one that is heard, on this voice of the pool and this loud
    private var voice = 0
    private var level = 0f
    private var fading: Job? = null

    val blocked: String
        get() = if (audio?.getStreamVolume(AudioManager.STREAM_MUSIC) == 0) "volume" else ""

    init {
        activity.lifecycle.addObserver(this)
    }

    override fun onResume(owner: LifecycleOwner) {
        foreground = true
        if (settings.sound) prepare()
    }

    override fun onPause(owner: LifecycleOwner) {
        foreground = false
        release()
    }

    override fun onDestroy(owner: LifecycleOwner) = release()

    private fun release() {
        loading?.cancel()
        loading = null
        fading?.cancel()
        voice = 0
        pool?.release()
        pool = null
        queue = null
    }

    /** A change of the sound switch, including the offer card. Returning to the app needs no preview. */
    fun sync() {
        if (!foreground || !settings.sound) { release(); return }
        prepare()
        preview()
    }

    private fun prepare() {
        if (pool != null || loading?.isActive == true) return
        val next = SoundQueue(SystemClock::elapsedRealtime)
        queue = next
        loading = scope.launch {
            var candidate: SoundPool? = null
            try {
                val loaded = withContext(Dispatchers.IO) {
                    val files = resources(context)
                    if (files.isEmpty()) return@withContext emptyMap<String, Int>()
                    val attributes = AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_GAME)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                    val bank = SoundPool.Builder().setAudioAttributes(attributes).setMaxStreams(8).build()
                    candidate = bank
                    // Decoding finishes asynchronously, sometimes before the last file has been queued.
                    bank.setOnLoadCompleteListener { _, sample, status ->
                        if (queue === next) {
                            if (status == 0) { next.ready(sample); refresh() } else Log.w(TAG, "Could not decode sample $sample ($status)")
                        }
                    }
                    files.mapValues { (id, res) ->
                        ensureActive()
                        val sample = bank.load(context, res, 1)
                        if (sample == 0) Log.w(TAG, "Could not load $id")
                        sample
                    }.filterValues { it != 0 }
                }
                pool = candidate
                candidate = null
                next.register(loaded)
                refresh()
            } catch (e: CancellationException) {
                throw e
            } catch (e: RuntimeException) {
                Log.w(TAG, "Could not load game sounds", e)
            } finally {
                candidate?.release() // switched off or left the app while loading
            }
        }
    }

    /** The page that asked is gone. A reward still being decoded must not sound over the next one. */
    fun forget() {
        queue?.forget()
        stream("")
    }

    /** One endless sound, until another one is asked for, or none. It is remembered while the app is away. */
    fun stream(id: String) {
        wanted = id.takeIf { it in STREAMS }.orEmpty()
        refresh()
    }

    /** After a change of the settings, of what is wanted, or of what is ready. A loop that starts or stops at once would crack, so it fades. */
    fun refresh() {
        if (fading?.isActive == true) return // it looks again at every step
        fading = scope.launch {
            while (true) {
                val bank = pool ?: break
                if (voice == 0) {
                    val sample = queue?.decoded(wanted) ?: break // once it is ready this is called again
                    if (streamVolume() == 0f) break
                    voice = bank.play(sample, 0f, 0f, 2, -1, 1f)
                    if (voice == 0) break
                    flowing = wanted
                    level = 0f
                }
                val goal = if (flowing == wanted) streamVolume() else 0f
                level += (goal - level).coerceIn(-FADE_STEP, FADE_STEP)
                bank.setVolume(voice, level, level)
                if (level != goal) { delay(FADE_EVERY); continue }
                if (goal > 0f) break
                bank.stop(voice)
                voice = 0
            }
        }
    }

    private fun streamVolume() =
        if (!foreground || activity.isInPictureInPictureMode || !settings.sound || !settings.skills) 0f else settings.soundVolume / 100f

    fun play(id: String, gain: Double, pan: Double, rate: Double) {
        if (!gain.isFinite() || !pan.isFinite() || !rate.isFinite() || !enabled(id)) return
        queue?.play(id, keep = id in REWARDS) { sample ->
            if (enabled(id)) playSample(sample, gain.coerceIn(0.0, 1.0).toFloat(),
                pan.coerceIn(-1.0, 1.0).toFloat(), rate.coerceIn(0.94, 1.06).toFloat())
        }
    }

    private fun enabled(id: String) = when (id) {
        in REWARDS -> settings.rewards
        in SKILLS -> settings.skills
        in FIGHT -> settings.fight
        else -> false
    }

    fun preview() {
        queue?.play(PREVIEW, keep = true) { playSample(it, 1f, 0f, 1f) }
    }

    private fun playSample(sample: Int, gain: Float, pan: Float, rate: Float) {
        val bank = pool ?: return
        // The volume panel can take window focus. Android applies media volume and Do Not Disturb.
        if (!foreground || activity.isInPictureInPictureMode || !settings.sound || settings.soundVolume == 0) return
        val volume = settings.soundVolume / 100f * gain
        bank.play(sample, volume * (1 - maxOf(0f, pan)), volume * (1 + minOf(0f, pan)), 1, 0, rate)
    }

    private companion object {
        const val TAG = "GameSounds"
        const val PREVIEW = "done"
        val FIGHT = listOf("swing_light", "swing_heavy", "bow", "cast", "hit_slash", "hit_smash", "hit_stab",
            "hit_arrow", "hit_magic", "crit", "heal", "kill", "down", "wave")
        val SKILLS = listOf(PREVIEW, "milking", "foraging", "woodcutting", "cheesesmithing", "crafting", "tailoring",
            "cooking", "brewing")
        val STREAMS = listOf("alchemy", "enhancing")
        val REWARDS = listOf("rare", "level")
        const val FADE_EVERY = 20L
        const val FADE_STEP = 0.03f // two thirds of a second from silence to full
        var files: Map<String, Int>? = null

        @Synchronized
        fun resources(context: Context): Map<String, Int> {
            files?.let { return it }
            val ids = (SKILLS + STREAMS + FIGHT + REWARDS).associateWith {
                context.resources.getIdentifier("sfx_$it", "raw", context.packageName)
            }
            val missing = ids.filterValues { it == 0 }.keys
            if (missing.isNotEmpty()) Log.w(TAG, "Missing sound effects: $missing")
            return ids.filterValues { it != 0 }.also { files = it }
        }
    }
}

/** One per pool, on the main thread. The sample numbers and the decoder callbacks can arrive in either order. */
internal class SoundQueue(private val now: () -> Long) {
    private class Pending(val until: Long, val play: (Int) -> Unit)
    private val waiting = mutableMapOf<String, Pending>()
    private val decoded = mutableSetOf<Int>()
    private var samples = emptyMap<String, Int>()

    fun register(ids: Map<String, Int>) {
        samples = ids
        for (sample in decoded) flush(sample)
    }

    fun forget() = waiting.clear()

    /** Its sample, once it can be played */
    fun decoded(id: String): Int? = samples[id]?.takeIf { it in decoded }

    fun ready(sample: Int) {
        decoded.add(sample)
        flush(sample)
    }

    private fun flush(sample: Int) {
        val id = samples.entries.firstOrNull { it.value == sample }?.key ?: return
        val pending = waiting.remove(id) ?: return
        if (now() <= pending.until) pending.play(sample)
    }

    fun play(id: String, keep: Boolean = false, play: (Int) -> Unit) {
        val sample = samples[id]
        if (sample != null && sample in decoded) return play(sample)
        // Keep only the latest stroke. A late hit would belong to the wrong picture.
        if (keep || waiting[id]?.until != Long.MAX_VALUE) {
            waiting[id] = Pending(if (keep) Long.MAX_VALUE else now() + 250, play)
        }
    }
}
