package expo.modules.aquasenseadmincrypto

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiNetworkSpecifier
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECFieldFp
import java.security.KeyFactory

class AquasenseAdminCryptoModule : Module() {
  @Volatile private var activeWifiCallback: ConnectivityManager.NetworkCallback? = null
  @Volatile private var activeWifiManager: ConnectivityManager? = null
  @Volatile private var activeWifiConnected = false
  @Volatile private var activeWifiNetwork: Network? = null

  override fun definition() = ModuleDefinition {
    Name("AquasenseAdminCrypto")

    AsyncFunction("getOrCreatePublicKey") { alias: String ->
      publicKeyHex(resolveAlias(alias))
    }

    AsyncFunction("signMessage") { alias: String, message: String ->
      sign(resolveAlias(alias), message)
    }

    AsyncFunction("sha256Hex") { value: String ->
      MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }

    AsyncFunction("deleteKeyPair") { alias: String ->
      val store = keyStore()
      store.deleteEntry(resolveAlias(alias))
    }

    // Android 10+ system-mediated local Wi-Fi connection. Android shows the
    // approval dialog; the app never silently changes the user's network.
    AsyncFunction("connectToWifi") { ssid: String, passphrase: String, promise: Promise ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        promise.reject("AQUASENSE_WIFI_UNSUPPORTED", "Direct AquaSense Wi-Fi requires Android 10 or later.", Exception("Android 10+ required"))
        return@AsyncFunction
      }
      if (ssid.isBlank() || passphrase.length < 8 || passphrase.length > 63) {
        promise.reject("AQUASENSE_WIFI_CONFIG", "The AquaSense Wi-Fi name or password is invalid.", Exception("Invalid Wi-Fi credentials"))
        return@AsyncFunction
      }
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("AQUASENSE_WIFI_CONTEXT", "Android network services are unavailable.", Exception("Missing React context"))
        return@AsyncFunction
      }
      val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
      try {
        activeWifiCallback?.let { old ->
          try { manager.unregisterNetworkCallback(old) } catch (_: Exception) {}
        }
        manager.bindProcessToNetwork(null)
        activeWifiConnected = false
        val specifier = WifiNetworkSpecifier.Builder()
          .setSsid(ssid)
          .setWpa2Passphrase(passphrase)
          .build()
        val request = NetworkRequest.Builder()
          .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
          .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
          .setNetworkSpecifier(specifier)
          .build()
        val settled = java.util.concurrent.atomic.AtomicBoolean(false)
        val callback = object : ConnectivityManager.NetworkCallback() {
          override fun onAvailable(network: Network) {
            if (settled.get()) return
            if (manager.bindProcessToNetwork(network)) {
              settled.set(true)
              activeWifiManager = manager
              activeWifiNetwork = network
              activeWifiConnected = true
              promise.resolve(mapOf("connected" to true, "ssid" to ssid, "localOnly" to true))
            } else if (settled.compareAndSet(false, true)) {
              manager.unregisterNetworkCallback(this)
              promise.reject("AQUASENSE_WIFI_BIND_FAILED", "Android connected to Wi-Fi but could not route AquaSense traffic through it.", Exception("Network bind failed"))
            }
          }

          override fun onUnavailable() {
            if (settled.compareAndSet(false, true)) {
              activeWifiCallback = null
              activeWifiConnected = false
              promise.reject("AQUASENSE_WIFI_UNAVAILABLE", "AquaSense Wi-Fi was not connected. Keep the ESP32 powered on and approve the Android Wi-Fi prompt.", Exception("Wi-Fi unavailable"))
            }
          }

          override fun onLost(network: Network) {
            if (activeWifiManager === manager) {
              manager.bindProcessToNetwork(null)
              activeWifiConnected = false
              activeWifiNetwork = null
              activeWifiCallback = null
              try { manager.unregisterNetworkCallback(this) } catch (_: Exception) {}
            }
          }
        }
        activeWifiCallback = callback
        activeWifiManager = manager
        manager.requestNetwork(request, callback, 30000)
      } catch (error: Exception) {
        activeWifiCallback = null
        activeWifiConnected = false
        promise.reject("AQUASENSE_WIFI_CONNECT_FAILED", error.message ?: "Could not connect to AquaSense Wi-Fi.", error)
      }
    }

    AsyncFunction("disconnectWifi") {
      val manager = activeWifiManager
      val callback = activeWifiCallback
      activeWifiCallback = null
      activeWifiConnected = false
      activeWifiNetwork = null
      if (manager != null) {
        manager.bindProcessToNetwork(null)
        if (callback != null) {
          try { manager.unregisterNetworkCallback(callback) } catch (_: Exception) {}
        }
      }
      true
    }

    AsyncFunction("isWifiConnected") {
      activeWifiConnected
    }

    // Temporarily route cloud sync through Android's default internet network,
    // then restore the direct ESP32 route without asking the user to reconnect.
    AsyncFunction("bindToDefaultNetwork") {
      val manager = activeWifiManager ?: return@AsyncFunction false
      manager.bindProcessToNetwork(null)
    }

    AsyncFunction("bindToAquaSenseNetwork") {
      val manager = activeWifiManager ?: return@AsyncFunction false
      val network = activeWifiNetwork ?: return@AsyncFunction false
      manager.bindProcessToNetwork(network)
    }
  }

  private fun resolveAlias(alias: String): String {
    require(alias.matches(Regex("^[a-zA-Z0-9._-]{1,128}$"))) { "Invalid key alias" }
    return "com.aquasense.admin.$alias"
  }

  private fun keyStore(): KeyStore =
    KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun loadOrCreate(alias: String): java.security.KeyStore.PrivateKeyEntry {
    val store = keyStore()
    val entry = store.getEntry(alias, null) as? java.security.KeyStore.PrivateKeyEntry
    if (entry != null) {
      require(isHardwareBacked(entry.privateKey)) { "Admin key is not hardware-backed" }
      return entry
    }

    val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
    generator.initialize(
      KeyGenParameterSpec.Builder(
        alias,
        KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY,
      )
        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
        .setDigests(KeyProperties.DIGEST_SHA256)
        .setUserAuthenticationRequired(false)
        .build(),
    )
    generator.generateKeyPair()
    val created = keyStore().getEntry(alias, null) as? java.security.KeyStore.PrivateKeyEntry
      ?: error("Android Keystore did not retain the Admin key")
    require(isHardwareBacked(created.privateKey)) {
      keyStore().deleteEntry(alias)
      "This device has no hardware-backed Keystore for Admin authorization"
    }
    return created
  }

  private fun isHardwareBacked(privateKey: java.security.PrivateKey): Boolean {
    val factory = KeyFactory.getInstance(privateKey.algorithm, "AndroidKeyStore")
    val info = factory.getKeySpec(privateKey, KeyInfo::class.java)
    return info.isInsideSecureHardware
  }

  private fun publicKeyHex(alias: String): String {
    val publicKey = loadOrCreate(alias).certificate.publicKey as? ECPublicKey
      ?: error("Admin key is not an EC key")
    val parameters = publicKey.params
    val prime = (parameters.curve.field as? ECFieldFp)?.p ?: error("Unsupported EC field")
    val coordinateSize = (prime.bitLength() + 7) / 8
    return fixedHex(publicKey.w.affineX, coordinateSize) + fixedHex(publicKey.w.affineY, coordinateSize)
  }

  private fun sign(alias: String, message: String): String {
    val entry = loadOrCreate(alias)
    val signer = Signature.getInstance("SHA256withECDSA")
    signer.initSign(entry.privateKey)
    signer.update(message.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(signer.sign(), Base64.NO_WRAP)
  }

  private fun fixedHex(value: java.math.BigInteger, size: Int): String {
    val bytes = value.toByteArray().takeLast(size)
    return bytes.joinToString("") { "%02x".format(it.toInt() and 0xff) }
      .padStart(size * 2, '0')
  }
}
