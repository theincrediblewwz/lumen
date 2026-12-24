package ink.pocket.notes

import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.*
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

// LearnStuff PocketModule transport without the Expo bridge.
class Ticket(raw:String) {
    private val qr = JSONObject(raw)
    val acceptsImages = qr.optInt("images",0)==1
    val host = qr.getString("host")
    val port = qr.getInt("port")
    val scope = qr.getString("scope")
    private val address:InetAddress
    private val key:SecretKeySpec
    init {
        require(qr.getString("v")=="lumen1" && scope.matches(Regex("[0-9a-f]{16}")))
        val octets = host.split(".")
        require(octets.size==4 && octets.all { it.toIntOrNull() in 0..255 && it.toInt().toString()==it })
        address = InetAddress.getByAddress(octets.map { it.toInt().toByte() }.toByteArray())
        require(address.isSiteLocalAddress && port in 1024..65535)
        key = SecretKeySpec(Base64.getDecoder().decode(qr.getString("key")), "AES")
        require(key.encoded.size==32)
    }
    fun send(body:String):Boolean = Socket().use { socket ->
        socket.connect(InetSocketAddress(address, port), 5000)
        exchange(body,socket)
    }
    internal fun exchange(body:String, socket:Socket):Boolean {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, key)
      val iv = cipher.iv
      cipher.updateAAD("lumen1".toByteArray())
      val data = cipher.doFinal(body.toByteArray())
      require(iv.size == 12 && data.size + 12 <= 4194304)
      return with(socket) {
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
