package dev.nixe.app

import android.content.Intent
import android.os.Bundle
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Hands the share to the writer of the queue and returns at once (#1629). A recreated activity
    // gets the intent it was started with again, which was queued then (#1536).
    if (savedInstanceState == null) queueShare(intent)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    keepWebViewClearOfSystemBars()
  }

  // The core reads the queue on resume and again when the writer is done.
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    queueShare(intent)
  }

  // A queued share must not stay the intent of the activity, which would queue it again.
  private fun queueShare(shared: Intent) {
    if (ShareTarget.handle(this, shared)) {
      setIntent(Intent(this, javaClass).setAction(Intent.ACTION_MAIN))
    }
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
