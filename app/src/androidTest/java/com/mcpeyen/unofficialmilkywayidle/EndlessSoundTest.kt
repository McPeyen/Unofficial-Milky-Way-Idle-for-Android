package com.mcpeyen.unofficialmilkywayidle

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/** The streams of alchemy and enhancing go round without a break only if the phone unpacks them to exactly what went in */
@RunWith(AndroidJUnit4::class)
class EndlessSoundTest {
    @Test
    fun theStreamsHaveNoGapAndNoCrackWhereTheyStartAgain() {
        for (id in listOf(R.raw.sfx_alchemy, R.raw.sfx_enhancing)) {
            val sound = decode(id)
            assertEquals("ten seconds", 441_000, sound.size)
            assertTrue("fits into SoundPool", sound.size * 2 < 1 shl 20)
            val steps = (1 until sound.size).map { abs(sound[it] - sound[it - 1]) }.sorted()
            val seam = abs(sound.first() - sound.last())
            assertTrue("a step of $seam at the seam", seam <= steps[steps.size * 99 / 100])
            val loudest = sound.maxOf { abs(it.toInt()) }
            for (part in listOf(sound.take(441), sound.takeLast(441))) assertTrue("silence at the seam", part.any { abs(it.toInt()) > loudest / 100 })
        }
    }

    private fun decode(id: Int): ShortArray {
        val file = InstrumentationRegistry.getInstrumentation().targetContext.resources.openRawResourceFd(id)
        val extractor = MediaExtractor().apply { setDataSource(file.fileDescriptor, file.startOffset, file.length); selectTrack(0) }
        val format = extractor.getTrackFormat(0)
        val codec = MediaCodec.createDecoderByType(checkNotNull(format.getString(MediaFormat.KEY_MIME)))
        codec.configure(format, null, null, 0)
        codec.start()
        val out = ArrayList<Short>(450_000)
        val info = MediaCodec.BufferInfo()
        var fed = false
        while (true) {
            if (!fed) codec.dequeueInputBuffer(10_000).takeIf { it >= 0 }?.let { n ->
                val size = extractor.readSampleData(checkNotNull(codec.getInputBuffer(n)), 0)
                fed = size < 0
                codec.queueInputBuffer(n, 0, maxOf(size, 0), maxOf(extractor.sampleTime, 0), if (fed) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
                extractor.advance()
            }
            val n = codec.dequeueOutputBuffer(info, 10_000)
            if (n < 0) continue
            val samples = checkNotNull(codec.getOutputBuffer(n)).apply { position(info.offset); limit(info.offset + info.size) }.asShortBuffer()
            while (samples.hasRemaining()) out += samples.get()
            codec.releaseOutputBuffer(n, false)
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
        }
        codec.release()
        extractor.release()
        file.close()
        return out.toShortArray()
    }
}
