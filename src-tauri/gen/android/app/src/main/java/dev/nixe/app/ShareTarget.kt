package dev.nixe.app

import android.content.Context
import android.content.Intent
import android.content.res.AssetFileDescriptor
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.core.content.IntentCompat
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * "Share → Nixe" (#1536, docs/android.md): writes what another app shares into the share queue
 * ([ShareQueue]), which the core saves into the vault (src-tauri/src/links/share.rs). Everything in
 * the intent comes from another app and is not trusted.
 *
 * On the main thread the intent is read and its images are opened, while the read grant of the
 * activity holds. The queue is written on [writer], one share after the other, so the app starts at
 * once however many images arrive (#1629); when a share is written, [shareQueued] makes the core
 * read the queue again.
 */
object ShareTarget {
  /** The folder of the queue in the private storage of the app (`links::share::DIR`). */
  const val QUEUE_DIR = "share-queue"

  private const val MAX_NAME_CHARS = 80
  private const val TAG = "ShareTarget"

  /**
   * Writes the queue off the main thread, one share at a time and in the order they came: a share
   * never removes the half written files of another as leftovers.
   */
  private val writer: ExecutorService =
    Executors.newSingleThreadExecutor { Thread(it, "ShareTarget") }

  /**
   * Queues what [intent] shares; true when it was a share of text or images. On the caller's thread
   * it only reads the intent and opens the images; [writer] copies them into the queue.
   */
  fun handle(context: Context, intent: Intent): Boolean {
    val multiple = intent.action == Intent.ACTION_SEND_MULTIPLE
    if (!multiple && intent.action != Intent.ACTION_SEND) return false
    // Opened again from the recent apps: the share was queued the first time.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return true
    val type = intent.type ?: return false
    // Markdown files are opened through the file association, not queued.
    if (type.startsWith("text/") && type != "text/plain") return false
    val share: Share? =
      try {
        if (type == "text/plain") text(intent) else open(context, streams(intent, multiple))
      } catch (e: Exception) {
        // An intent whose extras cannot be read.
        Log.w(TAG, "share not queued", e)
        return true
      }
    val app = context.applicationContext
    if (share != null) writer.execute { write(app, share) }
    return true
  }

  /**
   * Opens each image for reading, on the main thread: only here does the read grant of the activity
   * hold for sure. What is not a `content://` image of another app or cannot be opened is skipped.
   */
  private fun open(context: Context, uris: List<Uri>): Images {
    val opened = mutableListOf<Opened>()
    try {
      ShareQueue.accepted(uris).forEachIndexed { index, uri ->
        val mime = imageType(context, uri)
        if (mime == null) {
          Log.w(TAG, "image $index skipped: not a content:// image of another app")
          return@forEachIndexed
        }
        try {
          val file =
            context.contentResolver.openAssetFileDescriptor(uri, "r")
              ?: throw IOException("no stream")
          opened += Opened(index, OpenedFile(file), imageName(context, uri, mime))
        } catch (e: Exception) {
          Log.w(TAG, "image $index skipped", e)
        }
      }
    } catch (e: Exception) {
      opened.forEach { closeQuietly(it.file) }
      throw e
    }
    return Images(opened, ShareQueue.skipped(uris))
  }

  private fun closeQuietly(file: SharedFile) {
    try {
      file.close()
    } catch (e: IOException) {
      Log.w(TAG, "image not closed", e)
    }
  }

  /** The [SharedFile] of an image the content resolver opened. */
  private class OpenedFile(private val file: AssetFileDescriptor) : SharedFile {
    override fun createInputStream(): InputStream = file.createInputStream()

    override fun close() = file.close()
  }

  /** On [writer]: writes [share] into the queue and tells the core, also when it failed. */
  private fun write(context: Context, share: Share) {
    ShareQueue(File(context.dataDir, QUEUE_DIR)) { message, cause -> Log.w(TAG, message, cause) }
      .write(share)
    try {
      shareQueued()
    } catch (e: UnsatisfiedLinkError) {
      // The core is not loaded: it reads the queue when it starts.
      Log.w(TAG, "core not told of the share", e)
    }
  }

  /**
   * Makes the core read the queue again (`links::share::clip`, `Java_dev_nixe_app_ShareTarget_…`):
   * it may have read it on resume, before this share was written.
   */
  @JvmStatic private external fun shareQueued()

  /** The text of a `text/plain` share; null when it is empty. */
  private fun text(intent: Intent): Text? =
    Text.of(
      intent.getCharSequenceExtra(Intent.EXTRA_TEXT),
      intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT),
    )

  private fun streams(intent: Intent, multiple: Boolean): List<Uri> {
    val extra: List<Any?> =
      if (multiple) {
        IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
          .orEmpty()
      } else {
        listOf(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
      }
    return extra.filterIsInstance<Uri>()
  }

  /**
   * The image type of a `content://` stream; null for anything else. A provider of this app is
   * refused: another app must not make it read its own private files.
   */
  private fun imageType(context: Context, uri: Uri): String? {
    if (uri.scheme != "content") return null
    val authority = uri.authority?.substringAfterLast('@') ?: return null
    if (authority.startsWith(context.packageName)) return null
    return context.contentResolver.getType(uri)?.takeIf { it.startsWith("image/") }
  }

  /** The name the sharing app gives the image, made safe as a file name, with an extension. */
  private fun imageName(context: Context, uri: Uri, mime: String): String {
    val given =
      try {
        context.contentResolver
          .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
          ?.use { if (it.moveToFirst()) it.getString(0) else null }
      } catch (e: Exception) {
        Log.w(TAG, "no name of the image", e)
        null
      }
    val name =
      given
        .orEmpty()
        .substringAfterLast('/')
        .filterNot { it.isISOControl() || it in "\\:*?\"<>|" }
        .trim()
        .trimStart('.')
    val extension =
      name.substringAfterLast('.', "").takeIf { it.length in 1..5 }
        ?: MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
        ?: "img"
    val stem = name.removeSuffix(".$extension").take(MAX_NAME_CHARS).ifEmpty { "image" }
    return "$stem.$extension"
  }
}
