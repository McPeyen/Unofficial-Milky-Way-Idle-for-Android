package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.SoundPool
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.core.content.getSystemService
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Short effects only. Leave audio focus with the player's music. */
class GameSounds(
    private val activity: ComponentActivity,
    private val settings: AppSettings,
    private val previewOnly: Boolean = false,
) : DefaultLifecycleObserver {
    private val context = activity.applicationContext
    private val scope = activity.lifecycleScope
    private val audio = context.getSystemService<AudioManager>()
    private var foreground = false
    private var loading: Job? = null
    private var pool: SoundPool? = null
    private var samples = emptyMap<String, Int>()
    private var previewPending = false

    init {
        activity.lifecycle.addObserver(this)
    }

    override fun onResume(owner: LifecycleOwner) {
        foreground = true
        sync()
    }

    override fun onPause(owner: LifecycleOwner) {
        foreground = false
        release()
    }

    override fun onDestroy(owner: LifecycleOwner) = release()

    private fun release() {
        loading?.cancel()
        loading = null
        pool?.release()
        pool = null
        samples = emptyMap()
        previewPending = false
    }

    fun sync() {
        if (!foreground || !settings.sound) { release(); return }
        if (pool != null || loading?.isActive == true) return
        loading = scope.launch {
            var candidate: SoundPool? = null
            try {
                val loaded = withContext(Dispatchers.IO) {
                    val all = resources(context)
                    val files = if (previewOnly) all.filterKeys { it == PREVIEW } else all
                    if (files.isEmpty()) return@withContext emptyMap<String, Int>()
                    val attributes = AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_GAME)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                    val bank = SoundPool.Builder().setAudioAttributes(attributes).setMaxStreams(8).build()
                    candidate = bank
                    // Decoding finishes asynchronously, sometimes before the last file has been queued.
                    bank.setOnLoadCompleteListener { source, sample, status ->
                        if (status == 0 && source === pool && previewPending && sample == samples[PREVIEW]) preview()
                    }
                    files.mapValues { (_, res) ->
                        ensureActive()
                        bank.load(context, res, 1)
                    }.filterValues { it != 0 }
                }
                samples = loaded
                pool = candidate
                candidate = null
                if (previewPending) preview()
            } catch (e: CancellationException) {
                throw e
            } catch (e: RuntimeException) {
                Log.w(TAG, "Could not load game sounds", e)
            } finally {
                candidate?.release() // switched off or left the app while loading
            }
        }
    }

    fun play(id: String, gain: Double, pan: Double, rate: Double) {
        if (id !in samples || !gain.isFinite() || !pan.isFinite() || !rate.isFinite()) return
        val enabled = when (id) {
            in REWARDS -> settings.rewards
            in SKILLS -> settings.skills
            else -> settings.fight
        }
        if (enabled) playSample(
            id, gain.coerceIn(0.0, 1.0).toFloat(), pan.coerceIn(-1.0, 1.0).toFloat(), rate.coerceIn(0.94, 1.06).toFloat()
        )
    }

    fun preview() {
        previewPending = false
        if (!audible()) return
        previewPending = pool == null || (PREVIEW in samples && !playSample(PREVIEW, 0.9f, 0f, 1f))
    }

    private fun audible() = foreground && activity.hasWindowFocus() && settings.sound &&
        settings.soundVolume > 0 && audio?.ringerMode == AudioManager.RINGER_MODE_NORMAL

    private fun playSample(id: String, gain: Float, pan: Float, rate: Float): Boolean {
        val sample = samples[id] ?: return false
        val bank = pool ?: return false
        if (!audible()) return false
        val volume = settings.soundVolume / 100f * gain
        return bank.play(sample, volume * (1 - maxOf(0f, pan)), volume * (1 + minOf(0f, pan)), 1, 0, rate) != 0
    }

    private companion object {
        const val TAG = "GameSounds"
        const val PREVIEW = "done"
        val FIGHT = listOf("swing_light", "swing_heavy", "bow", "cast", "hit_slash", "hit_smash", "hit_stab",
            "hit_arrow", "hit_magic", "crit", "heal", "kill", "down", "wave")
        val SKILLS = listOf("milking", "foraging", "woodcutting", "cheesesmithing", "crafting", "tailoring",
            "cooking", "brewing", "alchemy", "enhancing", PREVIEW)
        val REWARDS = listOf("rare", "level")
        var files: Map<String, Int>? = null

        @Synchronized
        fun resources(context: Context): Map<String, Int> {
            files?.let { return it }
            val ids = (FIGHT + SKILLS + REWARDS).associateWith { context.resources.getIdentifier("sfx_$it", "raw", context.packageName) }
            val missing = ids.filterValues { it == 0 }.keys
            if (missing.isNotEmpty()) Log.w(TAG, "Missing sound effects: $missing")
            return ids.filterValues { it != 0 }.also { files = it }
        }
    }
}
