package com.mcpeyen.unofficialmilkywayidle

import android.Manifest
import android.app.Dialog
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.ImageView
import android.widget.RadioButton
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.text.buildSpannedString
import androidx.core.text.inSpans
import androidx.core.view.AccessibilityDelegateCompat
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.fragment.app.DialogFragment
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.button.MaterialButton
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.android.material.slider.Slider
import com.google.android.material.snackbar.Snackbar
import com.mcpeyen.unofficialmilkywayidle.AppSettings.Alert
import com.mcpeyen.unofficialmilkywayidle.AppSettings.Theme

class AppSettingsActivity : AppCompatActivity() {
    private lateinit var settings: AppSettings
    private val themeViews = mutableMapOf<Theme, View>()

    private val askForNotifications =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { showAlertsState() }

    // Whoever opened the settings is the one who can reload the game
    private val openScripts =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val data = result.data ?: return@registerForActivityResult
            setResult(RESULT_OK, data)
            if (data.getBooleanExtra(ScriptManagerActivity.EXTRA_RELOAD, false)) finish()
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableDarkEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_app_settings)
        settings = AppSettings(this)

        findViewById<MaterialToolbar>(R.id.toolbar).setNavigationOnClickListener { finish() }

        setUpThemePicker(findViewById(R.id.theme_picker))
        setUpSwitch(R.id.bottom_nav_switch, R.string.bottom_nav, R.string.bottom_nav_summary, settings.bottomNav) {
            settings.bottomNav = it
        }
        setUpSwitch(R.id.frame_switch, R.string.frame, R.string.frame_summary, settings.frame) { settings.frame = it }
        if (settings.supportsFloating) {
            setUpSwitch(R.id.floating_switch, R.string.floating, R.string.floating_summary, settings.floating) { settings.floating = it }
        } else findViewById<View>(R.id.floating_switch).visibility = View.GONE
        setUpSwitch(
            R.id.celebrations_switch, R.string.celebrations, R.string.celebrations_summary, settings.celebrations
        ) { settings.celebrations = it }
        setUpSwitch(R.id.vibration_switch, R.string.vibration, R.string.vibration_summary, settings.haptics) {
            settings.haptics = it
        }
        setUpSwitch(
            R.id.fight_haptics_switch, R.string.fight_haptics, R.string.fight_haptics_summary, settings.fightHaptics
        ) { settings.fightHaptics = it }
        setUpSound()
        setUpSwitch(
            R.id.background_switch, R.string.background_mode, R.string.background_mode_summary, settings.backgroundMode
        ) { settings.backgroundMode = it }
        setUpSwitch(R.id.queue_switch, R.string.queue_finished, R.string.queue_summary, settings.queueAlert) {
            settings.queueAlert = it
        }
        setUpSwitch(R.id.offline_switch, R.string.offline_ends, R.string.offline_summary, settings.offlineAlert) {
            settings.offlineAlert = it
            showOfflineLead()
        }
        findViewById<View>(R.id.offline_lead_picker).opens { OfflineLeadDialog() }
        showOfflineLead()

        findViewById<View>(R.id.alerts_picker).opens { AlertsDialog() }
        showPickedAlerts()
        findViewById<View>(R.id.alerts_button).setOnClickListener {
            if (canAskForNotifications()) requestNotifications() else openNotificationSettings()
        }
        findViewById<View>(R.id.scripts_button).setOnClickListener {
            if (intent.getBooleanExtra(EXTRA_FROM_SCRIPTS, false)) {
                finish()
            } else {
                openScripts.launch(Intent(this, ScriptManagerActivity::class.java))
            }
        }

        findViewById<TextView>(R.id.about_version).text =
            getString(R.string.about_version, BuildConfig.VERSION_NAME)
        findViewById<View>(R.id.about_project).setOnClickListener { view ->
            if (!openLink(Uri.parse(PROJECT_URL))) Snackbar.make(view, R.string.error_no_browser, Snackbar.LENGTH_LONG).show()
        }
    }

    override fun onResume() {
        super.onResume()
        showAlertsState() // The user may be coming back from the system's notification settings
    }

    private fun setUpSwitch(
        id: Int,
        @StringRes title: Int,
        @StringRes summary: Int,
        isOn: Boolean,
        onChange: (Boolean) -> Unit
    ) {
        val switch: MaterialSwitch = findViewById(id)
        switch.text = if (summary == 0) getString(title) else rowText(title, getString(summary))
        switch.isChecked = isOn
        switch.setOnCheckedChangeListener { _, isChecked -> onChange(isChecked) }
    }

    private fun setUpSound() {
        val sounds = GameSounds(this, settings, previewOnly = true)
        val volume = findViewById<Slider>(R.id.sound_volume)
        val controls = listOf(R.id.volume_label, R.id.sound_volume, R.id.fight_switch, R.id.skills_switch, R.id.rewards_switch)
        fun enable(on: Boolean) {
            for (id in controls) findViewById<View>(id).apply {
                isEnabled = on
                alpha = if (on) 1f else 0.45f
            }
        }
        enable(settings.sound)
        setUpSwitch(R.id.sound_switch, R.string.sound_effects, R.string.sound_effects_summary, settings.sound) {
            settings.sound = it
            enable(it)
            sounds.sync()
        }
        setUpSwitch(R.id.fight_switch, R.string.sound_fight, 0, settings.fight) { settings.fight = it }
        setUpSwitch(R.id.skills_switch, R.string.sound_skills, 0, settings.skills) { settings.skills = it }
        setUpSwitch(R.id.rewards_switch, R.string.sound_rewards, R.string.sound_rewards_summary, settings.rewards) {
            settings.rewards = it
        }
        volume.value = settings.soundVolume.toFloat()
        volume.setLabelFormatter { getString(R.string.sound_percent, it.toInt()) }
        var dragging = false
        volume.addOnChangeListener { _, value, fromUser ->
            if (fromUser && !dragging) settings.soundVolume = value.toInt()
        }
        volume.addOnSliderTouchListener(object : Slider.OnSliderTouchListener {
            override fun onStartTrackingTouch(slider: Slider) { dragging = true }
            override fun onStopTrackingTouch(slider: Slider) {
                dragging = false
                settings.soundVolume = slider.value.toInt()
                sounds.preview()
            }
        })
    }

    /** A text row that screen readers announce as a button */
    private fun View.opens(dialog: () -> DialogFragment) {
        setOnClickListener {
            val tag = id.toString()
            if (!supportFragmentManager.isStateSaved && supportFragmentManager.findFragmentByTag(tag) == null) {
                dialog().showNow(supportFragmentManager, tag)
            }
        }
        ViewCompat.setAccessibilityDelegate(this, ButtonDelegate)
    }

    private fun rowText(@StringRes title: Int, summary: String) = buildSpannedString {
        append(getString(title))
        append("\n")
        val color = ContextCompat.getColor(this@AppSettingsActivity, R.color.text_secondary)
        inSpans(RelativeSizeSpan(SUMMARY_SCALE), ForegroundColorSpan(color)) { append(summary) }
    }

    fun showOfflineLead() {
        val choices = resources.getStringArray(R.array.offline_leads)
        findViewById<TextView>(R.id.offline_lead_picker).apply {
            visibility = if (settings.offlineAlert) View.VISIBLE else View.GONE
            text = rowText(R.string.offline_lead, choices[LEADS.indexOf(settings.offlineLead)])
        }
    }

    fun showPickedAlerts() {
        val names = Alert.entries.filter { it in settings.alerts }.map { getString(it.label) }
        findViewById<TextView>(R.id.alerts_picker).text =
            rowText(R.string.alerts, names.joinToString().ifEmpty { getString(R.string.alerts_none) })
    }

    private fun setUpThemePicker(picker: ViewGroup) {
        for (theme in Theme.entries) {
            val view = layoutInflater.inflate(R.layout.item_theme, picker, false)
            view.findViewById<TextView>(R.id.theme_name).setText(theme.label)
            view.setOnClickListener {
                settings.theme = theme
                QueueAlarms(this).refresh()
                showSelectedTheme()
            }
            ViewCompat.setAccessibilityDelegate(view, RadioButtonDelegate)
            picker.addView(view)
            themeViews[theme] = view
        }
        showSelectedTheme()
    }

    private fun showSelectedTheme() {
        val selected = settings.theme
        val density = resources.displayMetrics.density
        for ((theme, view) in themeViews) {
            val isSelected = theme == selected
            val accent = ContextCompat.getColor(this, theme.accent)
            view.isSelected = isSelected
            view.findViewById<ImageView>(R.id.theme_swatch).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(theme.bar)
                    setStroke(
                        ((if (isSelected) 3 else 1) * density).toInt(),
                        if (isSelected) accent else ContextCompat.getColor(context, R.color.control_outline)
                    )
                }
                setImageResource(if (isSelected) R.drawable.ic_check else R.drawable.ic_dot)
                imageTintList = ColorStateList.valueOf(accent)
            }
            view.findViewById<TextView>(R.id.theme_name).setTextColor(
                ContextCompat.getColor(this, if (isSelected) R.color.text_primary else R.color.text_secondary)
            )
        }
    }

    private fun showAlertsState() {
        val isAllowed = NotificationManagerCompat.from(this).areNotificationsEnabled()
        findViewById<TextView>(R.id.alerts_state).apply {
            setText(if (isAllowed) R.string.alerts_allowed else R.string.alerts_not_allowed)
            setTextColor(ContextCompat.getColor(context, if (isAllowed) R.color.jade else R.color.warning))
        }
        findViewById<MaterialButton>(R.id.alerts_button).setText(
            if (canAskForNotifications()) R.string.alerts_allow else R.string.alerts_open_settings
        )
    }

    /** After the user has said no for good, Android ignores the request and only its settings can help */
    private fun canAskForNotifications(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return false
        val permission = Manifest.permission.POST_NOTIFICATIONS
        if (ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED) return false
        return shouldShowRequestPermissionRationale(permission) ||
            !settings.askedForNotifications
    }

    private fun requestNotifications() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        settings.askedForNotifications = true
        askForNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun openNotificationSettings() {
        startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        )
    }

    @get:StringRes
    private val Theme.label: Int
        get() = when (this) {
            Theme.GAME -> R.string.theme_game
            Theme.AMOLED -> R.string.theme_black
            Theme.NEBULA -> R.string.theme_nebula
            Theme.EMBER -> R.string.theme_ember
            Theme.JADE -> R.string.theme_jade
        }

    /** Makes screen readers announce a swatch as one choice out of several */
    private object RadioButtonDelegate : AccessibilityDelegateCompat() {
        override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfoCompat) {
            super.onInitializeAccessibilityNodeInfo(host, info)
            info.className = RadioButton::class.java.name
            info.isCheckable = true
            info.isChecked = host.isSelected
            info.isSelected = false
        }
    }

    private object ButtonDelegate : AccessibilityDelegateCompat() {
        override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfoCompat) {
            super.onInitializeAccessibilityNodeInfo(host, info)
            info.className = Button::class.java.name
        }
    }

    companion object {
        /** Set when the script list opened this screen, so that its Scripts row goes back instead of stacking */
        const val EXTRA_FROM_SCRIPTS = "from_scripts"

        private const val PROJECT_URL = "https://github.com/McPeyen/Unofficial-Milky-Way-Idle-for-Android"
        private const val SUMMARY_SCALE = 0.875f
        val LEADS = listOf(0, 15, 60)
    }
}

@get:StringRes
private val Alert.label: Int
    get() = when (this) {
        Alert.IDLE -> R.string.alert_idle
        Alert.WHISPER -> R.string.alert_whisper
        Alert.MARKET -> R.string.alert_market
        Alert.PARTY -> R.string.alert_party
        Alert.LEVEL -> R.string.alert_level
        Alert.ACHIEVEMENT -> R.string.alert_achievement
        Alert.RARE -> R.string.alert_rare
    }

/** Fragments, so that they are still open after the phone is turned */
class OfflineLeadDialog : DialogFragment() {
    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog {
        val settings = AppSettings(requireContext())
        val leads = AppSettingsActivity.LEADS
        return MaterialAlertDialogBuilder(requireContext())
            .setTitle(R.string.offline_lead)
            .setSingleChoiceItems(R.array.offline_leads, leads.indexOf(settings.offlineLead)) { _, index ->
                settings.offlineLead = leads[index]
                (activity as? AppSettingsActivity)?.showOfflineLead()
                dismiss()
            }
            .setNegativeButton(R.string.cancel, null)
            .create()
    }
}

class AlertsDialog : DialogFragment() {
    private val picked = mutableSetOf<Alert>()

    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog {
        val settings = AppSettings(requireContext())
        val all = Alert.entries
        val kept = savedInstanceState?.getStringArrayList(KEY_PICKED)
        picked += if (kept == null) settings.alerts else all.filter { it.name in kept }
        return MaterialAlertDialogBuilder(requireContext())
            .setTitle(R.string.alerts)
            .setMultiChoiceItems(
                all.map { getString(it.label) }.toTypedArray(), BooleanArray(all.size) { all[it] in picked }
            ) { _, index, isChecked -> if (isChecked) picked += all[index] else picked -= all[index] }
            .setPositiveButton(R.string.done) { _, _ ->
                settings.alerts = picked
                (activity as? AppSettingsActivity)?.showPickedAlerts()
            }
            .setNegativeButton(R.string.cancel, null)
            .create()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putStringArrayList(KEY_PICKED, picked.mapTo(arrayListOf()) { it.name })
    }

    private companion object {
        const val KEY_PICKED = "picked"
    }
}
