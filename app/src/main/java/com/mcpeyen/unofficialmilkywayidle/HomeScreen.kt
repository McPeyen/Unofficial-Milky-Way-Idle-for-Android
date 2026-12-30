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
    private val changes = Waiting<(CharacterStore) -> Boolean>(20)
    private var job: Job? = null

    /** On the main thread. [what] tells whether there is something new to show, [isAll] that it says who there is. */
    fun change(isAll: Boolean = false, what: (CharacterStore) -> Boolean) {
        changes.add(what, isAll)
        if (job?.isActive == true) return
        job = scope.launch {
            while (!changes.isEmpty) {
                delay(WAIT)
                val all = changes.take()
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
    }
}

/** In the order they came. Of too many the oldest goes, but never the last complete list: the others only add to it. */
internal class Waiting<T>(private val most: Int) {
    private class Change<T>(val what: T, val isAll: Boolean)
    private val all = mutableListOf<Change<T>>()
    val isEmpty get() = all.isEmpty()

    fun add(what: T, isAll: Boolean) {
        if (isAll) all.removeAll { it.isAll }
        if (all.size == most) all.remove(all.first { !it.isAll })
        all += Change(what, isAll)
    }

    fun take(): List<T> = all.map { it.what }.also { all.clear() }
}
