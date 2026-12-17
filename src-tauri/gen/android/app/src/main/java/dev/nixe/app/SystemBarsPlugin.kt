package dev.nixe.app

import android.app.Activity
import android.graphics.drawable.ColorDrawable
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class SystemBarsStyle {
  var dark: Boolean = false
}

/**
 * Makes the system bars follow the theme of the app (#1533), which may differ from the system's.
 * The strips behind the bars show the window background (`MainActivity`), so it changes with the
 * color of the icons.
 */
@TauriPlugin
class SystemBarsPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun setStyle(invoke: Invoke) {
    val dark = invoke.parseArgs(SystemBarsStyle::class.java).dark
    activity.runOnUiThread {
      val window = activity.window
      val background = if (dark) R.color.app_background_dark else R.color.app_background_light
      window.setBackgroundDrawable(ColorDrawable(ContextCompat.getColor(activity, background)))
      val bars = WindowCompat.getInsetsController(window, window.decorView)
      bars.isAppearanceLightStatusBars = !dark
      bars.isAppearanceLightNavigationBars = !dark
      invoke.resolve()
    }
  }
}
