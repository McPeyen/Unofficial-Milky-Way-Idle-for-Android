package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The characters outside the app: the widget and the launcher icon. Files and pictures are made one after another and off the
 * main thread. Changes that come in a row are drawn as one, because any script in the page can send as many as it likes.
 */
internal class HomeScreen(private val context: Context) {
    private val scope = MainScope()
    @OptIn(ExperimentalCoroutinesApi::class)
    private val inTurn = Dispatchers.IO.limitedParallelism(1)
    private val store = CharacterStore(context)
    private val changes = ArrayDeque<(CharacterStore) -> Boolean>()
    private var job: Job? = null

    /** On the main thread. [what] tells whether there is something new to show. */
    fun change(what: (CharacterStore) -> Boolean) {
        if (changes.size == MOST_WAITING) changes.removeFirst()
        changes += what
        if (job?.isActive == true) return
        job = scope.launch {
            while (changes.isNotEmpty()) {
                delay(WAIT)
                val all = changes.toList()
                changes.clear()
                withContext(inTurn) {
                    if (all.count { it(store) } == 0) return@withContext
                    CharacterWidget.update(context)
                    CharacterShortcuts.publish(context)
                }
            }
        }
    }

    fun refresh() = change { true }

    /** What only has to wait its turn */
    fun queue(what: () -> Unit) { scope.launch(inTurn) { what() } }

    private companion object {
        const val WAIT = 500L
        const val MOST_WAITING = 20
    }
}
