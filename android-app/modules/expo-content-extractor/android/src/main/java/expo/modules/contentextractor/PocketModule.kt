package expo.modules.contentextractor

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.io.DataInputStream
import java.io.DataOutputStream
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import android.util.Base64

class PocketModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LumenPocket")
    AsyncFunction("send") { host: String, port: Int, secret: String, body: String ->
      require(host.matches(Regex("""([0-9]{1,3}\.){3}[0-9]{1,3}""")) && port in 1024..65535)
      val address = InetAddress.getByName(host)
      require(address.isSiteLocalAddress && address.address.size == 4)
      val key = SecretKeySpec(Base64.decode(secret, Base64.NO_WRAP), "AES")
      require(key.encoded.size == 32)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, key)
      val iv = cipher.iv
      cipher.updateAAD("lumen1".toByteArray())
      val data = cipher.doFinal(body.toByteArray())
      require(iv.size == 12 && data.size + 12 <= 4194304)
      Socket().use { socket ->
        socket.connect(InetSocketAddress(address, port), 5000)
        socket.soTimeout = 20000
        DataOutputStream(socket.getOutputStream()).apply {
          writeInt(data.size + iv.size)
          write(iv)
          write(data)
          flush()
        }
        val input = DataInputStream(socket.getInputStream())
        val nonce = ByteArray(12)
        val reply = ByteArray(17)
        input.readFully(nonce)
        input.readFully(reply)
        val verifier = Cipher.getInstance("AES/GCM/NoPadding")
        verifier.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, nonce))
        verifier.updateAAD(iv)
        verifier.doFinal(reply).contentEquals(byteArrayOf(1))
      }
    }
  }
}
