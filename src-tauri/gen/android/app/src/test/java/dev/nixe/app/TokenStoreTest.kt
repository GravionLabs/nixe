package dev.nixe.app

import java.io.IOException
import java.security.UnrecoverableKeyException
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val SERVICE = "dev.nixe.app.git"
private const val HOST = "git.example.org:8443"
/** The URL-safe Base64 of [HOST], without padding. */
private const val NAME = "Z2l0LmV4YW1wbGUub3JnOjg0NDM"
private const val TOKEN = "ghp_Tök3n"

/** Keys in memory in the place of the Android Keystore. */
private class FakeKeys : TokenKeys {
  val keys = mutableMapOf<String, SecretKey>()
  var failure: Exception? = null
  var invalidated: Exception? = null
  private var created = 0

  override fun existing(alias: String): SecretKey? {
    failure?.let { throw it }
    return keys[alias]
  }

  override fun create(alias: String): SecretKey {
    created += 1
    return SecretKeySpec(ByteArray(32) { created.toByte() }, "AES").also { keys[alias] = it }
  }

  override fun delete(alias: String) {
    keys.remove(alias)
  }

  override fun isInvalidated(error: Exception) = error === invalidated
}

/** Files in memory; a failure is thrown before anything changes, as an atomic replacement does. */
private class FakeFiles : TokenFiles {
  val files = mutableMapOf<Pair<String, String>, ByteArray>()
  var failure: Throwable? = null
  var loseWrites = false

  override fun read(service: String, name: String): ByteArray? {
    failure?.let { throw it }
    return files[service to name]
  }

  override fun write(service: String, name: String, bytes: ByteArray) {
    failure?.let { throw it }
    if (!loseWrites) files[service to name] = bytes
  }

  override fun delete(service: String, name: String) {
    failure?.let { throw it }
    files.remove(service to name)
  }
}

class TokenStoreTest {
  private val keys = FakeKeys()
  private val files = FakeFiles()
  private val log = mutableListOf<String>()
  private val store = TokenStore(keys, files) { log += it }

  private fun arguments(host: String = HOST, token: String = TOKEN): (String) -> String =
    mapOf("service" to SERVICE, "host" to host, "token" to token)::getValue

  private fun set(token: String = TOKEN, host: String = HOST) =
    store.set(arguments(host, token))

  private fun get(host: String = HOST) = store.get(arguments(host))

  private fun entry() = files.files.getValue(SERVICE to NAME)

  private fun found(answer: TokenAnswer) = (answer as TokenAnswer.Found).token

  @Test
  fun aFileHoldsTheVersionTheNonceAndTheCiphertextWithItsTag() {
    assertTrue(set() is TokenAnswer.Done)

    val bytes = entry()
    val plain = TOKEN.toByteArray(Charsets.UTF_8)
    assertEquals(1.toByte(), bytes[0])
    assertEquals(1 + 12 + plain.size + 16, bytes.size)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, keys.keys[SERVICE], GCMParameterSpec(128, bytes, 1, 12))
    cipher.updateAAD("$SERVICE\u0000$HOST".toByteArray())
    assertArrayEquals(plain, cipher.doFinal(bytes, 13, bytes.size - 13))
    assertEquals(TOKEN, found(get()))
  }

  @Test
  fun everyWriteHasANewNonce() {
    set()
    val first = entry()
    set()
    assertFalse(first.copyOfRange(1, 13).contentEquals(entry().copyOfRange(1, 13)))
  }

  /** Written with node's `aes-256-gcm` in the format of the releases, under the key 0, 1, … 31. */
  @Test
  fun anEntryOfTheReleasedFormatIsRead() {
    keys.keys[SERVICE] = SecretKeySpec(ByteArray(32) { it.toByte() }, "AES")
    files.files[SERVICE to NAME] =
      "016465666768696a6b6c6d6e6f2f73ae392d2ae0f50d0cc84fdca2ecbe5e02f532edba0b1567d9"
        .chunked(2)
        .map { it.toInt(16).toByte() }
        .toByteArray()

    assertEquals(TOKEN, found(get()))
  }

  @Test
  fun anEntryOfOneHostDoesNotDecryptForAnother() {
    set()
    set(host = "other.example.org")
    val other = files.files.keys.single { it.second != NAME }
    files.files[other] = entry()

    assertTrue(get("other.example.org") is TokenAnswer.Unreadable)
    assertEquals(TOKEN, found(get()))
  }

  @Test
  fun aChangedFileIsUnreadable() {
    set()
    val written = entry()
    // The version, the nonce, the ciphertext and the tag.
    for (at in listOf(0, 1, 13, written.size - 1)) {
      files.files[SERVICE to NAME] =
        written.clone().also { it[at] = (it[at].toInt() xor 1).toByte() }
      assertTrue("byte $at", get() is TokenAnswer.Unreadable)
    }
  }

  @Test
  fun aCutFileIsUnreadable() {
    set()
    val written = entry()
    for (length in listOf(0, 1, 12, 13, 14, written.size - 1)) {
      files.files[SERVICE to NAME] = written.copyOf(length)
      assertTrue("$length bytes", get() is TokenAnswer.Unreadable)
    }
    assertTrue(log.all { it == "the token of $HOST cannot be decrypted, a new one is needed" })
  }

  @Test
  fun anEntryWithoutItsKeyIsUnreadable() {
    set()
    keys.keys.clear()
    assertTrue(get() is TokenAnswer.Unreadable)
  }

  @Test
  fun aHostWithoutAFileIsNotFound() {
    assertTrue(get() is TokenAnswer.NotFound)
  }

  @Test
  fun deleteRemovesTheFileOfTheHost() {
    set()
    assertTrue(store.delete(arguments()) is TokenAnswer.Done)
    assertTrue(files.files.isEmpty())
    assertTrue(store.delete(arguments()) is TokenAnswer.Done)
  }

  private fun assertFailedWithoutTheToken(answer: TokenAnswer, action: String) {
    val message = (answer as TokenAnswer.Failed).message
    assertEquals("could not $action the token", message)
    assertFalse(message.contains(TOKEN))
    assertTrue(log.isNotEmpty())
    assertTrue(log.toString(), log.none { it.contains(TOKEN) })
  }

  /** An exception may quote the arguments, which hold the token. */
  private fun quoting() = IOException("failed for $TOKEN")

  @Test
  fun aFailingGetTellsNothingOfTheToken() {
    set()
    files.failure = quoting()
    assertFailedWithoutTheToken(get(), "read")
    assertEquals(listOf("could not read a token: IOException"), log)
  }

  @Test
  fun aFailingSetTellsNothingOfTheToken() {
    files.failure = quoting()
    assertFailedWithoutTheToken(set(), "store")
    assertEquals(listOf("could not store a token: IOException"), log)
  }

  @Test
  fun aFailingDeleteTellsNothingOfTheToken() {
    set()
    files.failure = quoting()
    assertFailedWithoutTheToken(store.delete(arguments()), "delete")
    assertEquals(listOf("could not delete a token: IOException"), log)
  }

  @Test
  fun aFailingArgumentTellsNothingOfTheToken() {
    val broken: (String) -> String = { throw quoting() }
    assertFailedWithoutTheToken(store.set(broken), "store")
    assertFailedWithoutTheToken(store.get(broken), "read")
    assertFailedWithoutTheToken(store.delete(broken), "delete")
  }

  @Test
  fun aFailedWriteLeavesTheOldToken() {
    set("old")
    files.failure = quoting()
    assertTrue(set() is TokenAnswer.Failed)
    files.failure = null
    assertEquals("old", found(get()))
  }

  @Test
  fun aWriteThatWasLostWithoutAnErrorFails() {
    set("old")
    files.loseWrites = true
    assertFailedWithoutTheToken(set(), "store")
  }

  @Test
  fun aKeyThatIsLostForGoodIsReplaced() {
    for (lost in listOf(UnrecoverableKeyException(), IllegalStateException("invalidated"))) {
      set("old")
      val before = keys.keys.getValue(SERVICE)
      keys.invalidated = lost as? IllegalStateException
      var failed = false
      val failing =
        object : TokenKeys by keys {
          override fun existing(alias: String): SecretKey? {
            if (failed) return keys.existing(alias)
            failed = true
            throw lost
          }
        }

      assertTrue(TokenStore(failing, files) { log += it }.set(arguments()) is TokenAnswer.Done)

      assertNotEquals(before, keys.keys.getValue(SERVICE))
      assertEquals(TOKEN, found(get()))
    }
  }

  @Test
  fun aKeyThatFailsOtherwiseIsKept() {
    set("old")
    val before = keys.keys.getValue(SERVICE)
    keys.failure = quoting()
    assertFailedWithoutTheToken(set(), "store")
    keys.failure = null
    assertEquals(before, keys.keys.getValue(SERVICE))
    assertEquals("old", found(get()))
  }
}
