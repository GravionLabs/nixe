package dev.nixe.app

import android.os.Bundle
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    keepWebViewClearOfSystemBars()
  }

  // WebView reports neither all system bars nor the keyboard to the page (#1532, docs/android.md):
  // the parent of the WebView gets them as padding, and the page gets no insets on top of that.
  private fun keepWebViewClearOfSystemBars() {
    val parent = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(parent) { view, insets ->
      val covered =
        insets.getInsets(
          WindowInsetsCompat.Type.systemBars() or
            WindowInsetsCompat.Type.displayCutout() or
            WindowInsetsCompat.Type.ime()
        )
      view.setPadding(covered.left, covered.top, covered.right, covered.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
