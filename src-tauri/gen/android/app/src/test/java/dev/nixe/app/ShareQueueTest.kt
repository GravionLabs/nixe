package dev.nixe.app

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.time.OffsetDateTime
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val MB = 1024L * 1024

/** An image of [size] zero bytes that may fail after [failsAt] of them. */
private class Zeros(private val size: Long, private val failsAt: Long = Long.MAX_VALUE) :
  SharedFile {
  var closed = false

  override fun createInputStream(): InputStream =
    object : InputStream() {
      private var done = 0L

      override fun read(): Int = throw UnsupportedOperationException()

      override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (done >= failsAt) throw IOException("the provider broke off")
        if (done >= size) return -1
        val count = minOf(length.toLong(), size - done, failsAt - done).toInt()
        buffer.fill(0, offset, offset + count)
        done += count
        return count
      }
    }

  override fun close() {
    closed = true
  }
}

class ShareQueueTest {
  @get:Rule val temp = TemporaryFolder()

  private val log = mutableListOf<String>()
  private val dir by lazy { File(temp.root, "share-queue") }

  private fun write(share: Share) = ShareQueue(dir) { message, _ -> log += message }.write(share)

  private fun names() = dir.list().orEmpty().sorted()

  /** The entries in the order the core reads them. */
  private fun entries() =
    names().filter { it.endsWith(".json") }.map { JSONObject(File(dir, it).readText()) }

  private fun fields(entry: JSONObject): Map<String, Any> {
    // RFC 3339, which `links::share` reads.
    OffsetDateTime.parse(entry.getString("shared"))
    return entry.keys().asSequence().filter { it != "shared" }.associateWith { entry.get(it) }
  }

  private fun images(vararg files: SharedFile) =
    Images(files.mapIndexed { index, file -> Opened(index, file, "photo $index.jpg") }, 0)

  @Test
  fun aLinkBecomesALinkEntry() {
    write(Text.of(" https://example.org/a?b=1\n", " A title ")!!)

    assertEquals(
      mapOf(
        "version" to 2,
        "kind" to "link",
        "url" to "https://example.org/a?b=1",
        "title" to "A title",
      ),
      fields(entries().single()),
    )
    assertEquals(1, names().size)
    assertTrue(names().single().matches(Regex("""\d{13}-000-[0-9a-f-]{36}\.json""")))
  }

  @Test
  fun otherTextBecomesATextEntry() {
    for (text in listOf("see https://example.org", "https://", "plain\ntext ")) {
      dir.deleteRecursively()
      write(Text.of(text, null)!!)
      assertEquals(
        mapOf("version" to 2, "kind" to "text", "text" to text),
        fields(entries().single()),
      )
    }
  }

  @Test
  fun aTextKeepsItsSubject() {
    write(Text.of("words", "about")!!)
    assertEquals("about", entries().single().getString("subject"))
  }

  @Test
  fun anEmptyTextIsNoShare() {
    assertNull(Text.of(null, "subject"))
    assertNull(Text.of(" \n", "subject"))
  }

  @Test
  fun oneImageBecomesItsFileAndItsEntry() {
    val image = Zeros(3)

    write(images(image))

    val entry = entries().single()
    val file = entry.getString("file")
    assertEquals(
      mapOf("version" to 2, "kind" to "image", "file" to file, "name" to "photo 0.jpg"),
      fields(entry),
    )
    assertArrayEquals(ByteArray(3), File(dir, file).readBytes())
    assertEquals(2, names().size)
    assertTrue(image.closed)
  }

  @Test
  fun severalImagesAreQueuedInTheOrderShared() {
    write(images(Zeros(1), Zeros(2), Zeros(3)))

    val queued = entries()
    assertEquals(
      listOf("photo 0.jpg", "photo 1.jpg", "photo 2.jpg"),
      queued.map { it.getString("name") },
    )
    assertEquals(listOf(1L, 2L, 3L), queued.map { File(dir, it.getString("file")).length() })
  }

  @Test
  fun anImageOverTheLimitOfAnImageIsSkipped() {
    write(images(Zeros(50 * MB + 1), Zeros(50 * MB)))

    assertEquals(listOf("photo 1.jpg"), entries().map { it.getString("name") })
    assertEquals(2, names().size)
  }

  @Test
  fun whatIsOverTheLimitOfTheQueueIsSkipped() {
    dir.mkdirs()
    // A waiting image with its entry, sparse, that leaves 10 bytes.
    RandomAccessFile(File(dir, "a.image"), "rw").use { it.setLength(500 * MB - 12) }
    File(dir, "a.json").writeText("{}")

    write(images(Zeros(11), Zeros(6), Zeros(5), Zeros(4)))

    val queued = names().filter { it.endsWith(".json") && it != "a.json" }
    // 11 is over the 10 bytes; 6 leaves 4, so 5 is over them and 4 fits.
    assertEquals(
      listOf("photo 1.jpg", "photo 3.jpg"),
      queued.map { JSONObject(File(dir, it).readText()).getString("name") },
    )
  }

  @Test
  fun aShareTakesAHundredImages() {
    val shared = (1..102).toList()
    assertEquals((1..100).toList(), ShareQueue.accepted(shared))
    assertEquals(2, ShareQueue.skipped(shared))
    assertEquals(0, ShareQueue.skipped(listOf(1)))
  }

  @Test
  fun anImageThatFailsHalfwayLeavesNothingAndTheOthersAreQueued() {
    val broken = Zeros(100, failsAt = 10)

    write(images(broken, Zeros(2)))

    assertEquals(listOf("photo 1.jpg"), entries().map { it.getString("name") })
    assertEquals(2, names().size)
    assertTrue(broken.closed)
    assertTrue("image 0 skipped" in log)
  }

  @Test
  fun aQueueThatCannotBeMadeClosesTheImages() {
    dir.writeText("a file in the place of the folder")
    val image = Zeros(1)

    write(images(image))

    assertTrue(image.closed)
    assertEquals(listOf("share not queued"), log)
  }

  @Test
  fun whatAKilledShareLeftIsRemoved() {
    dir.mkdirs()
    for (name in listOf("a.image.partial", "b.json.partial", "c.image", "d.image", "d.json")) {
      File(dir, name).writeText("{}")
    }

    write(Text.of("words", null)!!)

    // Beside the new entry, whose name starts with the time.
    assertEquals(listOf("d.image", "d.json"), names().filterNot { it.first().isDigit() })
    assertEquals(3, names().size)
  }
}
