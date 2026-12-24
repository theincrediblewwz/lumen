// JVM interop check for the Lumen Mac test listener only. No phone data or disk credentials.
import java.net.Socket
import java.io.DataInputStream
import java.io.DataOutputStream
import java.util.Base64
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.json.JSONArray

private fun hmac(key:ByteArray, bytes:ByteArray):ByteArray = Mac.getInstance("HmacSHA256").run {
    init(SecretKeySpec(key,"HmacSHA256"));doFinal(bytes)
}
fun main(){
    val input=System.`in`.bufferedReader()
    val invite=JSONObject(input.readLine())
    val device=invite.getString("id")
    val key=ByteArray(32).also{SecureRandom().nextBytes(it)}
    fun send(q:JSONObject,secret:ByteArray=key):JSONObject = Socket("127.0.0.1",invite.getInt("port")).use { s ->
        s.soTimeout=6000
        val out=DataOutputStream(s.getOutputStream())
        val stream=DataInputStream(s.getInputStream())
        out.write(device.toByteArray())
        val challenge=ByteArray(32); stream.readFully(challenge)
        val prk=hmac(challenge,secret)
        fun cipher(direction:String, mode:Int,iv:ByteArray)=Cipher.getInstance("AES/GCM/NoPadding").apply {
            val info="lumen2/$direction/$device".toByteArray()
            init(mode,SecretKeySpec(hmac(prk,info+byteArrayOf(1)),"AES"),GCMParameterSpec(128,iv))
            updateAAD("lumen2".toByteArray())
        }
        val iv=ByteArray(12).also{SecureRandom().nextBytes(it)}
        val data=cipher("request",Cipher.ENCRYPT_MODE,iv).doFinal(
            q.put("caps",invite.getJSONArray("caps")).put("v",2).toString().toByteArray())
        out.writeInt(12+data.size);out.write(iv);out.write(data)
        val n=stream.readInt();require(n in 28..8388608)
        stream.readFully(iv)
        val reply=ByteArray(n-12);stream.readFully(reply)
        val record=JSONObject(String(cipher("response",Cipher.DECRYPT_MODE,iv).doFinal(reply)))
        check(record.getBoolean("ok"))
        record.getJSONObject("result")
    }
    check(send(JSONObject().put("op","pair").put("name","Test JVM").put("secret",Base64.getEncoder().encodeToString(key)),
        Base64.getDecoder().decode(invite.getString("key"))).getBoolean("pending"))
    val b=send(JSONObject().put("op","hello")).getJSONArray("boards").getJSONObject(0)
    fun request(op:String)=JSONObject().put("op",op).put("board",b.getString("id")).put("grant",b.getString("grant"))
    send(request("accept"))
    val full=send(request("pull").put("after",0))
    val first=full.getJSONArray("rows").getJSONObject(0)
    val push=request("push").put("seq",1).put("changes",JSONArray().put(JSONObject()
        .put("kind","node").put("id",first.getString("id")).put("base",first.getLong("rev"))
        .put("set",JSONObject().put("title","JVM 修改").put("x",77))))
    val receipt=send(push)
    check(receipt.getLong("head")==send(push).getLong("head"))
    val delta=send(request("pull").put("after",full.getLong("cursor")))
    check(delta.getJSONArray("rows").getJSONObject(0).getJSONObject("data").getString("title")=="JVM 修改")
    check(send(request("ack").put("cursor",delta.getLong("cursor"))).getLong("ack")==delta.getLong("cursor"))
    println("JVM ↔ Rust loopback passed")
}
