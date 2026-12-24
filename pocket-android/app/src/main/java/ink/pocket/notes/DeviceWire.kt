package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.net.InetAddress
import java.net.Socket
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

internal val capabilities=listOf("delta","tombstone","sha256","graph","markdown","appearance")
internal fun checkCaps(q:JSONObject) {
    val a=q.getJSONArray("caps")
    require((0 until a.length()).map { a.getString(it) }.containsAll(capabilities))
}
internal fun deviceRequest(op:String)=JSONObject().put("op",op).put("v",2).put("caps",JSONArray(capabilities))
internal fun deviceId(id:String)=id.also { require(it.matches(Regex("[A-Za-z0-9_-]{1,128}"))) }
internal fun ByteArray.b64():String=Base64.getEncoder().encodeToString(this)
internal fun String.decoded():ByteArray=Base64.getDecoder().decode(this)
internal fun newSecret()=ByteArray(32).also { SecureRandom().nextBytes(it) }
internal fun confirmationCode(secret:ByteArray):String {
    val n=ByteBuffer.wrap(MessageDigest.getInstance("SHA-256").digest(secret)).int.toLong() and 0xffffffffL
    return String.format(Locale.US,"%06d",n%1000000)
}
internal class DeviceTicket(val scope:String,val id:String,val transport:String,val host:String,val port:Int=46572) {
    val address:InetAddress
    val tag get()=scope+"_"+id
    init {
        require(scope.matches(Regex("[0-9a-f]{16}")) && id.matches(Regex("[0-9a-f]{32}")))
        require(port==46572 && transport in setOf("lan","tailscale"))
        val parts=host.split(".")
        require(parts.size==4 && parts.all { it.toIntOrNull() in 0..255 && it.toInt().toString()==it })
        address=InetAddress.getByAddress(parts.map { it.toInt().toByte() }.toByteArray())
        require(if(transport=="lan") address.isSiteLocalAddress else tailAddress(address))
    }
    fun endpoint()=JSONObject().put("scope",scope).put("id",id).put("transport",transport)
        .put("host",host).put("port",port)
    companion object {
        fun read(o:JSONObject)=DeviceTicket(o.getString("scope"),o.getString("id"),o.getString("transport"),
            o.getString("host"),o.getInt("port"))
        fun scan(raw:String,expected:String?=null):Pair<DeviceTicket,ByteArray> {
            require(raw.length<=4096)
            val q=JSONObject(raw)
            require(q.getString("v")=="lumen2")
            checkCaps(q)
            val ticket=read(q)
            require(expected==null || expected==ticket.transport)
            val key=q.getString("key").decoded()
            require(key.size==32)
            return ticket to key
        }
    }
}
internal class DeviceError(val reason:String):IOException()
internal fun interface DeviceApi {
    fun call(request:JSONObject):JSONObject
}

/** One challenge and one authenticated exchange per connection. See DeviceProtocolProbe.kt. */
internal class DeviceWire(private val id:String,private val secret:ByteArray,
    private val connect:()->Socket):DeviceApi {
    private fun hmac(key:ByteArray,data:ByteArray)=Mac.getInstance("HmacSHA256").run {
        init(SecretKeySpec(key,"HmacSHA256"))
        doFinal(data)
    }
    override fun call(request:JSONObject):JSONObject=connect().use { socket->
        require(secret.size==32 && id.matches(Regex("[0-9a-f]{32}")))
        socket.soTimeout=if(request.getString("op")=="wait") 16000 else 30000
        val input=DataInputStream(socket.getInputStream())
        val out=DataOutputStream(socket.getOutputStream())
        out.write(id.toByteArray())
        val challenge=ByteArray(32).also { input.readFully(it) }
        val prk=hmac(challenge,secret)
        fun cipher(direction:String,mode:Int,nonce:ByteArray)=Cipher.getInstance("AES/GCM/NoPadding").apply {
            val bytes=hmac(prk,"lumen2/$direction/$id".toByteArray()+byteArrayOf(1))
            init(mode,SecretKeySpec(bytes,"AES"),GCMParameterSpec(128,nonce))
            updateAAD("lumen2".toByteArray())
        }
        val iv=ByteArray(12).also { SecureRandom().nextBytes(it) }
        val body=request.put("v",2).put("caps",JSONArray(capabilities)).toString().toByteArray()
        require(body.size<=8388608-28)
        val payload=cipher("request",Cipher.ENCRYPT_MODE,iv).doFinal(body)
        out.writeInt(12+payload.size)
        out.write(iv)
        out.write(payload)
        out.flush()
        val n=input.readInt()
        require(n in 28..8388608)
        input.readFully(iv)
        val frame=ByteArray(n-12).also { input.readFully(it) }
        val result=JSONObject(String(cipher("response",Cipher.DECRYPT_MODE,iv).doFinal(frame),Charsets.UTF_8))
        if(!result.getBoolean("ok"))throw DeviceError(result.optString("error").take(100))
        result.getJSONObject("result")
    }
}
internal fun DeviceApi.hello()=greeting().getJSONArray("boards").rows()
internal fun DeviceApi.greeting():JSONObject {
    val result=call(deviceRequest("hello").put("features",JSONArray().put(REQUEST_CAP)))
    require(result.getInt("v")==2)
    checkCaps(result)
    result.getJSONArray("boards").rows().also { list->
        val ids=hashSetOf<String>()
        for(b in list) {
            require(ids.add(deviceId(b.uid)))
            deviceId(b.getString("grant"))
            require(b.getLong("seq")>=0 && b.getLong("ack")>=0)
            if(b.getBoolean("available")) b.getString("name")
        }
    }
    return result
}
internal fun DeviceApi.pair(secret:ByteArray,name:String):Long {
    val r=call(deviceRequest("pair").put("name",name).put("secret",secret.b64()))
    require(r.getBoolean("pending"))
    return r.getLong("expires")
}
