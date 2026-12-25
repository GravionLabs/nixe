package dev.nixe.app

import java.io.Closeable
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.UUID
import org.json.JSONObject

/** The content of one shared image, open for reading; the app's is an `AssetFileDescriptor`. */
interface SharedFile : Closeable {
  fun createInputStream(): InputStream
}

/** What an intent shares, read on the main thread; [ShareQueue] writes it. */
sealed interface Share

class Text(val text: String, val subject: String) : Share {
  companion object {
    /** The share of the extras of a `text/plain` intent; null when the text is empty. */
    fun of(text: CharSequence?, subject: CharSequence?): Text? {
      val given = text?.toString() ?: return null
      if (given.isBlank()) return null
      return Text(given, subject?.toString()?.trim().orEmpty())
    }
  }
}

/** The images of a share, each opened on the main thread; [skipped] is the count over the cap. */
class Images(val images: List<Opened>, val skipped: Int) : Share

/**
 * One shared image at [index], opened while the read grant holds. Android revokes the grant when
 * the activity is finished (Back right after sharing), but a stream opened before stays readable.
 */
class Opened(val index: Int, val file: SharedFile, val name: String)

/**
 * The writer of the share queue in [dir] (`links::share` reads it), without Android, which
 * [ShareTarget] brings.
 */
class ShareQueue(private val dir: File, private val warn: (String, Throwable?) -> Unit) {
  /** Writes [share] into the queue and closes its images; a failure is logged, not thrown. */
  fun write(share: Share) {
    try {
      if (!dir.isDirectory && !dir.mkdirs()) throw IOException("$dir: not created")
      removeLeftovers(dir)
      when (share) {
        is Text -> queueText(dir, share)
        is Images -> queueImages(dir, share)
      }
    } catch (e: Exception) {
      warn("share not queued", e)
    } finally {
      close(share)
    }
  }

  private fun close(share: Share) {
    if (share !is Images) return
    share.images.forEach {
      try {
        it.file.close()
      } catch (e: IOException) {
        warn("image not closed", e)
      }
    }
  }

  /** One `http(s)` URL becomes a `link` entry, any other text a `text` entry. */
  private fun queueText(dir: File, share: Text) {
    val text = share.text
    val subject = share.subject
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

  private fun queueImages(dir: File, share: Images) {
    if (share.skipped > 0) warn("${share.skipped} images skipped: too many", null)
    var free = MAX_QUEUE_BYTES - dir.listFiles().orEmpty().sumOf { it.length() }
    share.images.forEach { image ->
      val index = image.index
      val id = entryId(index)
      val payload = File(dir, id + PAYLOAD_SUFFIX)
      val partial = File(dir, id + PAYLOAD_SUFFIX + PARTIAL_SUFFIX)
      try {
        if (!copy(image.file, partial, minOf(MAX_IMAGE_BYTES, free))) {
          warn("image $index skipped: larger than the limit of an image or of the queue", null)
          return@forEach
        }
        if (!partial.renameTo(payload)) throw IOException("$payload: not renamed")
        val entry =
          JSONObject().put("kind", "image").put("file", payload.name).put("name", image.name)
        writeEntry(dir, id, entry)
        free -= payload.length()
      } catch (e: Exception) {
        warn("image $index skipped", e)
        payload.delete()
      } finally {
        partial.delete()
      }
    }
  }

  /** Copies the opened [file] into [target]; false when it has more than [limit] bytes. */
  private fun copy(file: SharedFile, target: File, limit: Long): Boolean {
    file.createInputStream().use { source ->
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

  companion object {
    /** The version of an entry that names its `kind`. */
    private const val VERSION = 2

    private const val MAX_IMAGE_BYTES = 50L * 1024 * 1024
    private const val MAX_QUEUE_BYTES = 500L * 1024 * 1024
    private const val MAX_IMAGES = 100
    private const val PAYLOAD_SUFFIX = ".image"
    private const val PARTIAL_SUFFIX = ".partial"

    /** The images of a share that are taken: the first ones, up to the cap of one share. */
    fun <T> accepted(images: List<T>): List<T> = images.take(MAX_IMAGES)

    /** How many images of a share are over the cap. */
    fun skipped(images: List<*>): Int = maxOf(0, images.size - MAX_IMAGES)
  }
}
