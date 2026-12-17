package dev.nixe.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.core.content.IntentCompat
import java.io.File
import java.io.IOException
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.UUID
import org.json.JSONObject

/**
 * "Share → Nixe" (#1536, docs/android.md): writes what another app shares into the share queue,
 * which the core saves into the vault (src-tauri/src/links/share.rs). Everything in the intent
 * comes from another app and is not trusted.
 *
 * It runs on the main thread before the app resumes, so the entry is there when the core reads the
 * queue on resume.
 */
object ShareTarget {
  /** The folder of the queue in the private storage of the app (`links::share::DIR`). */
  const val QUEUE_DIR = "share-queue"

  /** The version of an entry that names its `kind`. */
  private const val VERSION = 2

  private const val MAX_IMAGE_BYTES = 50L * 1024 * 1024
  private const val MAX_QUEUE_BYTES = 500L * 1024 * 1024
  private const val MAX_IMAGES = 100
  private const val MAX_NAME_CHARS = 80
  private const val PAYLOAD_SUFFIX = ".image"
  private const val PARTIAL_SUFFIX = ".partial"
  private const val TAG = "ShareTarget"

  /** Queues what [intent] shares; true when it was a share of text or images. */
  fun handle(context: Context, intent: Intent): Boolean {
    return try {
      queue(context, intent)
    } catch (e: Exception) {
      // Also an intent whose extras cannot be read.
      Log.w(TAG, "share not queued", e)
      true
    }
  }

  private fun queue(context: Context, intent: Intent): Boolean {
    val multiple = intent.action == Intent.ACTION_SEND_MULTIPLE
    if (!multiple && intent.action != Intent.ACTION_SEND) return false
    // Opened again from the recent apps: the share was queued the first time.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return true
    val type = intent.type ?: return false
    // Markdown files are opened through the file association, not queued.
    if (type.startsWith("text/") && type != "text/plain") return false
    val dir = File(context.dataDir, QUEUE_DIR)
    if (!dir.isDirectory && !dir.mkdirs()) throw IOException("$dir: not created")
    removeLeftovers(dir)
    if (type == "text/plain") {
      queueText(dir, intent)
    } else {
      queueImages(context, dir, streams(intent, multiple))
    }
    return true
  }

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

  /** One `http(s)` URL becomes a `link` entry, any other text a `text` entry. */
  private fun queueText(dir: File, intent: Intent) {
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() ?: return
    if (text.isBlank()) return
    val subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString()?.trim().orEmpty()
    val url = text.trim()
    // As `links::url::is_url`.
    val isUrl =
      (url.startsWith("http://") || url.startsWith("https://")) &&
        url.none { it.isWhitespace() } &&
        url.length > "https://".length
    val entry = JSONObject()
    if (isUrl) {
      entry.put("kind", "link").put("url", url)
      if (subject.isNotEmpty()) entry.put("title", subject)
    } else {
      entry.put("kind", "text").put("text", text)
      if (subject.isNotEmpty()) entry.put("subject", subject)
    }
    writeEntry(dir, entryId(0), entry)
  }

  private fun queueImages(context: Context, dir: File, uris: List<Uri>) {
    if (uris.size > MAX_IMAGES) Log.w(TAG, "${uris.size - MAX_IMAGES} images skipped: too many")
    var free = MAX_QUEUE_BYTES - dir.listFiles().orEmpty().sumOf { it.length() }
    uris.take(MAX_IMAGES).forEachIndexed { index, uri ->
      val id = entryId(index)
      val payload = File(dir, id + PAYLOAD_SUFFIX)
      val partial = File(dir, id + PAYLOAD_SUFFIX + PARTIAL_SUFFIX)
      try {
        val mime = imageType(context, uri)
        if (mime == null) {
          Log.w(TAG, "image $index skipped: not a content:// image of another app")
          return@forEachIndexed
        }
        if (!copy(context, uri, partial, minOf(MAX_IMAGE_BYTES, free))) {
          Log.w(TAG, "image $index skipped: larger than the limit of an image or of the queue")
          return@forEachIndexed
        }
        if (!partial.renameTo(payload)) throw IOException("$payload: not renamed")
        val entry =
          JSONObject()
            .put("kind", "image")
            .put("file", payload.name)
            .put("name", imageName(context, uri, mime))
        writeEntry(dir, id, entry)
        free -= payload.length()
      } catch (e: Exception) {
        Log.w(TAG, "image $index skipped", e)
        payload.delete()
      } finally {
        partial.delete()
      }
    }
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

  /** Copies [uri] into [target]; false when it has more than [limit] bytes. */
  private fun copy(context: Context, uri: Uri, target: File, limit: Long): Boolean {
    val input = context.contentResolver.openInputStream(uri) ?: throw IOException("no stream")
    input.use { source ->
      target.outputStream().use { out ->
        val buffer = ByteArray(64 * 1024)
        var copied = 0L
        while (true) {
          val read = source.read(buffer)
          if (read < 0) return true
          copied += read
          if (copied > limit) return false
          out.write(buffer, 0, read)
        }
      }
    }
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

  /** `<milliseconds>-<index>-<uuid>`: the core reads the entries in name order. */
  private fun entryId(index: Int): String =
    "%013d-%03d-%s".format(java.util.Locale.ROOT, System.currentTimeMillis(), index, UUID.randomUUID())

  /** Writes [entry] under another name and renames it: the core reads only complete `*.json`. */
  private fun writeEntry(dir: File, id: String, entry: JSONObject) {
    entry
      .put("version", VERSION)
      .put(
        "shared",
        OffsetDateTime.now()
          .truncatedTo(ChronoUnit.SECONDS)
          .format(DateTimeFormatter.ISO_OFFSET_DATE_TIME),
      )
    val partial = File(dir, "$id.json$PARTIAL_SUFFIX")
    try {
      partial.writeText(entry.toString())
      if (!partial.renameTo(File(dir, "$id.json"))) throw IOException("$id.json: not renamed")
    } finally {
      partial.delete()
    }
  }

  /** What a killed process left behind: half written files and images without their entry. */
  private fun removeLeftovers(dir: File) {
    dir.listFiles().orEmpty().forEach { file ->
      val orphan =
        file.name.endsWith(PAYLOAD_SUFFIX) &&
          !File(dir, file.name.removeSuffix(PAYLOAD_SUFFIX) + ".json").exists()
      if (orphan || file.name.endsWith(PARTIAL_SUFFIX)) file.delete()
    }
  }
}
