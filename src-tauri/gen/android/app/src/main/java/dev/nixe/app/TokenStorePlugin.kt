package dev.nixe.app

import android.app.Activity
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Log
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.security.KeyStore
import java.util.concurrent.Executors
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The Git tokens of Nixe (ADR 0022), called by the Rust core only (`credentials/android.rs`).
 *
 * The file format and the commands are in [TokenStore]; here is what needs Android: the
 * non-exportable keys of the Android Keystore and one file per host in `noBackupFilesDir`, private
 * to the app and left out of backups and device transfers. There is no fallback without a Keystore.
 */
@TauriPlugin
class TokenStorePlugin(private val activity: Activity) : Plugin(activity) {
  // One thread: the calls run in the order they arrive.
  private val executor = Executors.newSingleThreadExecutor()
  private val store = TokenStore(KeystoreKeys(), NoBackupFiles(activity)) { Log.w(TAG, it) }

  @Command fun get(invoke: Invoke) = run(invoke, TokenStore::get)

  @Command fun set(invoke: Invoke) = run(invoke, TokenStore::set)

  @Command fun delete(invoke: Invoke) = run(invoke, TokenStore::delete)

  private fun run(invoke: Invoke, command: TokenStore.((String) -> String) -> TokenAnswer) {
    executor.execute {
      // Read on the first argument, inside the guard of the command.
      val args by lazy { invoke.getArgs() }
      when (val answer = store.command { args.getString(it) }) {
        is TokenAnswer.Found ->
          invoke.resolve(JSObject().apply { put("status", "found").put("token", answer.token) })
        TokenAnswer.NotFound -> invoke.resolve(JSObject().apply { put("status", "notFound") })
        TokenAnswer.Unreadable -> invoke.resolve(JSObject().apply { put("status", "unreadable") })
        TokenAnswer.Done -> invoke.resolve()
        is TokenAnswer.Failed -> invoke.reject(answer.message)
      }
    }
  }

  private class KeystoreKeys : TokenKeys {
    private fun keystore() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    override fun existing(alias: String): SecretKey? = keystore().getKey(alias, null) as SecretKey?

    override fun create(alias: String): SecretKey {
      val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
      generator.init(
        KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
          )
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .setKeySize(256)
          .build()
      )
      return generator.generateKey()
    }

    override fun delete(alias: String) = keystore().deleteEntry(alias)

    override fun isInvalidated(error: Exception) = error is KeyPermanentlyInvalidatedException
  }

  private class NoBackupFiles(private val activity: Activity) : TokenFiles {
    private fun fileOf(service: String, name: String) =
      File(File(activity.noBackupFilesDir, service), name)

    override fun read(service: String, name: String): ByteArray? {
      val file = fileOf(service, name)
      return try {
        AtomicFile(file).readFully()
      } catch (e: FileNotFoundException) {
        // Also thrown for a file that is there and cannot be opened.
        if (file.exists()) throw e
        null
      }
    }

    override fun write(service: String, name: String, bytes: ByteArray) {
      val target = fileOf(service, name)
      target.parentFile?.mkdirs()
      val file = AtomicFile(target)
      val out = file.startWrite()
      try {
        out.write(bytes)
      } catch (e: Throwable) {
        file.failWrite(out)
        throw e
      }
      file.finishWrite(out)
    }

    override fun delete(service: String, name: String) {
      val file = fileOf(service, name)
      AtomicFile(file).delete()
      if (file.exists()) throw IOException()
    }
  }

  private companion object {
    const val TAG = "NixeTokenStore"
    const val KEYSTORE = "AndroidKeyStore"
  }
}
