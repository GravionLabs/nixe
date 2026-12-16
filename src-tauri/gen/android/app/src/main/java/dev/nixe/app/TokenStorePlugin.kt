package dev.nixe.app

import android.app.Activity
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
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
import java.security.UnrecoverableKeyException
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The Git tokens of Nixe (ADR 0022), called by the Rust core only (`credentials/android.rs`).
 *
 * One file per host in `noBackupFilesDir`: private to the app and left out of backups and device
 * transfers. It holds a version byte, the nonce and the AES-GCM ciphertext with its tag, under a
 * non-exportable key of the Android Keystore; service and host are authenticated with it, so an
 * entry copied to another host does not decrypt.
 *
 * Never log or answer with an exception or its message: it may quote the arguments, which hold
 * the token.
 */
@TauriPlugin
class TokenStorePlugin(private val activity: Activity) : Plugin(activity) {
    // One thread: the calls run in the order they arrive.
    private val executor = Executors.newSingleThreadExecutor()

    private class Unreadable : Exception()

    @Command
    fun get(invoke: Invoke) = run(invoke, "read") { args ->
        val service = args.getString("service")
        val host = args.getString("host")
        val answer = JSObject()
        try {
            val token = read(service, host)
            if (token == null) {
                answer.put("status", "notFound")
            } else {
                answer.put("status", "found")
                answer.put("token", token)
            }
        } catch (e: Unreadable) {
            Log.w(TAG, "the token of $host cannot be decrypted, a new one is needed")
            answer.put("status", "unreadable")
        }
        answer
    }

    @Command
    fun set(invoke: Invoke) = run(invoke, "store") { args ->
        write(args.getString("service"), args.getString("host"), args.getString("token"))
        null
    }

    @Command
    fun delete(invoke: Invoke) = run(invoke, "delete") { args ->
        val file = fileOf(args.getString("service"), args.getString("host"))
        AtomicFile(file).delete()
        if (file.exists()) throw IOException()
        null
    }

    private fun run(invoke: Invoke, action: String, block: (JSObject) -> JSObject?) {
        executor.execute {
            val answer = try {
                block(invoke.getArgs())
            } catch (e: Throwable) {
                // The class name says what failed and holds no argument.
                Log.w(TAG, "could not $action a token: ${e.javaClass.simpleName}")
                invoke.reject("could not $action the token")
                return@execute
            }
            if (answer == null) invoke.resolve() else invoke.resolve(answer)
        }
    }

    private fun fileOf(service: String, host: String): File {
        val flags = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        val dir = File(activity.noBackupFilesDir, service)
        return File(dir, Base64.encodeToString(host.toByteArray(), flags))
    }

    private fun aad(service: String, host: String) = "$service\u0000$host".toByteArray()

    private fun existingKey(alias: String): SecretKey? {
        val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        return store.getKey(alias, null) as SecretKey?
    }

    private fun newKey(alias: String): SecretKey {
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

    /** The token, `null` without an entry. Throws [Unreadable] when the entry cannot be decrypted. */
    private fun read(service: String, host: String): String? {
        val bytes = try {
            AtomicFile(fileOf(service, host)).readFully()
        } catch (e: FileNotFoundException) {
            // Also thrown for a file that is there and cannot be opened.
            if (fileOf(service, host).exists()) throw e
            return null
        }
        try {
            val key = existingKey(service) ?: throw Unreadable()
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
        val bytes = try {
            encrypt(existingKey(service) ?: newKey(service), service, host, token)
        } catch (e: Exception) {
            // Only a key that is lost for good is replaced: the entries under it are lost already.
            if (e !is KeyPermanentlyInvalidatedException && e !is UnrecoverableKeyException) throw e
            KeyStore.getInstance(KEYSTORE).apply { load(null) }.deleteEntry(service)
            encrypt(newKey(service), service, host, token)
        }
        val target = fileOf(service, host)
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
        // `finishWrite` only logs a failed sync or rename.
        if (!file.readFully().contentEquals(bytes)) throw IOException()
    }

    private companion object {
        const val TAG = "NixeTokenStore"
        const val KEYSTORE = "AndroidKeyStore"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val NONCE_BYTES = 12
        const val VERSION: Byte = 1
    }
}
