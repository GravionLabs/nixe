package dev.nixe.app

import java.io.IOException
import java.security.UnrecoverableKeyException
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** The keys of the token store, one per service; the app's are in the Android Keystore. */
interface TokenKeys {
  /** The key of [alias], null without one. */
  fun existing(alias: String): SecretKey?

  /** A new key under [alias]. */
  fun create(alias: String): SecretKey

  fun delete(alias: String)

  /** True when [error] says that the key is lost for good: it can never be used again. */
  fun isInvalidated(error: Exception): Boolean
}

/** The files of the token store, one per service and name. */
interface TokenFiles {
  /** The content, null without a file. Throws when the file is there and cannot be read. */
  fun read(service: String, name: String): ByteArray?

  /** Replaces the file atomically: a write that fails leaves the old content. */
  fun write(service: String, name: String, bytes: ByteArray)

  /** Removes the file; throws when it is still there afterwards. */
  fun delete(service: String, name: String)
}

/** What a command of the token store answers. Only [Found] holds a token. */
sealed interface TokenAnswer {
  class Found(val token: String) : TokenAnswer

  object NotFound : TokenAnswer

  object Unreadable : TokenAnswer

  /** The command succeeded and has nothing to tell. */
  object Done : TokenAnswer

  /** The command failed; [message] names the action and nothing of its arguments. */
  class Failed(val message: String) : TokenAnswer
}

/**
 * The Git tokens of Nixe (ADR 0022) without Android, which [TokenStorePlugin] brings: the file
 * format and the commands.
 *
 * A file holds a version byte, the nonce and the AES-GCM ciphertext with its tag; service and host
 * are authenticated with it, so an entry copied to another host does not decrypt.
 *
 * Never log or answer with an exception or its message: it may quote the arguments, which hold
 * the token.
 *
 * Each command reads its arguments by name through `argument`, inside its guard.
 */
class TokenStore(
  private val keys: TokenKeys,
  private val files: TokenFiles,
  private val warn: (String) -> Unit,
) {
  private class Unreadable : Exception()

  fun get(argument: (String) -> String): TokenAnswer =
    guarded("read") {
      val service = argument("service")
      val host = argument("host")
      try {
        read(service, host)?.let { TokenAnswer.Found(it) } ?: TokenAnswer.NotFound
      } catch (e: Unreadable) {
        warn("the token of $host cannot be decrypted, a new one is needed")
        TokenAnswer.Unreadable
      }
    }

  fun set(argument: (String) -> String): TokenAnswer =
    guarded("store") {
      write(argument("service"), argument("host"), argument("token"))
      TokenAnswer.Done
    }

  fun delete(argument: (String) -> String): TokenAnswer =
    guarded("delete") {
      files.delete(argument("service"), nameOf(argument("host")))
      TokenAnswer.Done
    }

  private fun guarded(action: String, block: () -> TokenAnswer): TokenAnswer =
    try {
      block()
    } catch (e: Throwable) {
      // The class name says what failed and holds no argument.
      warn("could not $action a token: ${e.javaClass.simpleName}")
      TokenAnswer.Failed("could not $action the token")
    }

  /** The name of the file of [host]: URL-safe Base64 without padding. */
  private fun nameOf(host: String): String =
    Base64.getUrlEncoder().withoutPadding().encodeToString(host.toByteArray())

  private fun aad(service: String, host: String) = "$service\u0000$host".toByteArray()

  /** The token, `null` without an entry. Throws [Unreadable] when the entry cannot be decrypted. */
  private fun read(service: String, host: String): String? {
    val bytes = files.read(service, nameOf(host)) ?: return null
    try {
      val key = keys.existing(service) ?: throw Unreadable()
      if (bytes.size <= 1 + NONCE_BYTES || bytes[0] != VERSION) throw Unreadable()
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 1, NONCE_BYTES))
      cipher.updateAAD(aad(service, host))
      val start = 1 + NONCE_BYTES
      return String(cipher.doFinal(bytes, start, bytes.size - start))
    } catch (e: Exception) {
      throw Unreadable()
    }
  }

  private fun encrypt(key: SecretKey, service: String, host: String, token: String): ByteArray {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, key)
    cipher.updateAAD(aad(service, host))
    val ciphertext = cipher.doFinal(token.toByteArray())
    check(cipher.iv.size == NONCE_BYTES)
    return byteArrayOf(VERSION) + cipher.iv + ciphertext
  }

  private fun write(service: String, host: String, token: String) {
    val bytes =
      try {
        encrypt(keys.existing(service) ?: keys.create(service), service, host, token)
      } catch (e: Exception) {
        // Only a key that is lost for good is replaced: the entries under it are lost already.
        if (!keys.isInvalidated(e) && e !is UnrecoverableKeyException) throw e
        keys.delete(service)
        encrypt(keys.create(service), service, host, token)
      }
    val name = nameOf(host)
    files.write(service, name, bytes)
    // A write that was lost without an exception (`AtomicFile` only logs a failed sync or rename).
    if (!files.read(service, name).contentEquals(bytes)) throw IOException()
  }

  private companion object {
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val NONCE_BYTES = 12
    const val VERSION: Byte = 1
  }
}
