package ink.pocket.notes

import java.io.ByteArrayOutputStream
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.KeyFactory
import java.security.interfaces.RSAPublicKey
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import java.util.Base64
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray
import org.json.JSONObject

internal data class RelayItem(val id:String,val seq:Long,val from:String,val text:String,val copied:Boolean)
internal data class RelayPage(val version:Long,val notes:List<RelayItem>)
internal data class RelayIdentity(val site:String,val seed:String,val device:String)
internal data class RelayInvite(val site:String,val code:String)
internal data class RelayPacket(val id:String,val body:String)

internal data class RelayOffer(val link:String,val pin:String?,val proof:String)
internal data class RelayRequest(val publicKey:String,val client:String,val check:String)

internal object RelayWire {
    private val origin=Regex("https://[a-z0-9-]{1,63}\\.[a-z0-9-]{1,63}\\.workers\\.dev")
    private val ticket=Regex("[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{20}")
    private val random=SecureRandom()
    private fun hash(s:String)=MessageDigest.getInstance("SHA-256").digest(s.toByteArray())
    private fun hex(s:String)=hash(s).joinToString("") { "%02x".format(it.toInt() and 255) }
    private fun encode(value:ByteArray)=Base64.getUrlEncoder().withoutPadding().encodeToString(value)
    private fun decode(s:String)=Base64.getUrlDecoder().decode(s)
    private fun aes(mode:Int,key:String,iv:ByteArray,ad:String)=Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(mode,SecretKeySpec(hash(key),"AES"),GCMParameterSpec(128,iv))
        updateAAD(ad.toByteArray())
    }
    private fun seal(key:String,ad:String,text:String):String {
        val iv=ByteArray(12).also(random::nextBytes)
        return encode(iv+aes(Cipher.ENCRYPT_MODE,key,iv,ad).doFinal(text.toByteArray()))
    }
    private fun decrypt(key:String,ad:String,box:String):String {
        val raw=decode(box)
        require(raw.size>=28)
        return String(aes(Cipher.DECRYPT_MODE,key,raw.copyOf(12),ad).doFinal(raw,12,raw.size-12),Charsets.UTF_8)
    }
    fun parse(link:String):RelayInvite? {
        val site=link.trim().substringBefore("/#pair=")
        val code=link.trim().substringAfter("/#pair=","")
        return if(origin.matches(site)&&ticket.matches(code))RelayInvite(site,code) else null
    }
    fun organize(parts:List<String>):String {
        require(parts.size in 1..50 && parts.none { it.isBlank() })
        if(parts.size==1)return parts.first()
        val digits="零一二三四五六七八九"
        return parts.mapIndexed { i,s->
            val n=i+1
            val rank=if(n<10) digits[n].toString() else
                (if(n>=20) digits[n/10].toString() else "")+"十"+(if(n%10!=0)digits[n%10].toString() else "")
            "第${rank}点：$s"
        }.joinToString("\n\n")
    }
    fun packet(identity:RelayIdentity,parts:List<String>):RelayPacket {
        organize(parts)
        val text=JSONObject().put("v",1).put("from",identity.device).put("parts",JSONArray(parts)).toString()
        require(text.toByteArray().size<=24576) { "超过 24 KB，请分批发送" }
        val id=UUID.randomUUID().toString()
        return RelayPacket(id,seal("lumen-note-v1:"+identity.seed,"note:$id",text))
    }
    fun unpack(key:String,id:String,body:String):Pair<String,String> {
        val json=JSONObject(decrypt("lumen-note-v1:$key","note:$id",body))
        require(json.getInt("v")==1)
        val parts=json.getJSONArray("parts")
        return json.getString("from") to organize(List(parts.length()){parts.getString(it)})
    }
    private fun call(site:String,seed:String?,path:String,payload:JSONObject?=null):JSONObject? {
        require(origin.matches(site))
        val http=URL("$site/api/$path").openConnection() as HttpsURLConnection
        try {
            http.instanceFollowRedirects=false
            http.connectTimeout=9000
            http.readTimeout=14000
            http.instanceFollowRedirects=false
            http.useCaches=false
            if(seed!=null)http.setRequestProperty("Authorization","Bearer "+hex("lumen-auth-v1:$seed"))
            if(payload!=null) {
                val bytes=payload.toString().toByteArray()
                http.requestMethod="POST"
                http.doOutput=true
                http.setRequestProperty("Content-Type","application/json")
                http.setFixedLengthStreamingMode(bytes.size)
                http.outputStream.use { it.write(bytes) }
            }
            when(http.responseCode) {
                204 ->return null
                200 -> Unit
                401 ->error("设备未获授权，请重新连接")
                404 ->error("连接码无效或过期，请生成新码")
                429 ->error("尝试次数过多，请生成新码")
                410 ->error("这条快传已删除")
                507 ->error("收件箱已满，请先清理")
                else ->error("暂时无法操作，请稍后重试")
            }
            val output=ByteArrayOutputStream()
            http.inputStream.use {
                val buf=ByteArray(8192)
                while(true) {
                    val n=it.read(buf)
                    if(n<0)break
                    require(output.size()+n<=5*1024*1024)
                    output.write(buf,0,n)
                }
            }
            return JSONObject(output.toString("UTF-8"))
        } finally {http.disconnect()}
    }
    fun connect(invite:RelayInvite):RelayIdentity {
        val proof=hex("lumen-claim-v1:"+invite.code)
        val res=call(invite.site,null,"claim",JSONObject().put("proof",proof))!!
        val key=decrypt("lumen-pair-v1:"+invite.code,proof,res.getString("box"))
        require(key.length==43 && decode(key).size==32)
        return RelayIdentity(invite.site,key,UUID.randomUUID().toString())
    }
    fun invite(s:RelayIdentity):RelayOffer {
        val alphabet="23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
        val code=(1..20).map { alphabet[random.nextInt(32)] }.joinToString("")
        val proof=hex("lumen-claim-v1:$code")
        val box=seal("lumen-pair-v1:$code",proof,s.seed)
        val pin=random.nextInt(1000000).toString().padStart(6,'0')
        val res=call(s.site,s.seed,"pair",JSONObject().put("proof",proof).put("box",box)
            .put("pinHash",hex("lumen-pin-v1:$pin")))
        return RelayOffer(s.site+"/#pair="+code,if(res?.optBoolean("short")==true)pin else null,proof)
    }
    fun checkDigits(publicKey:String)=(hex("lumen-check-v1:$publicKey").take(8).toLong(16)%10000).toString().padStart(4,'0')
    fun review(s:RelayIdentity,offer:RelayOffer):RelayRequest? {
        val res=call(s.site,s.seed,"review",JSONObject().put("proof",offer.proof))?:return null
        val key=res.getString("publicKey")
        val client=when(res.getString("client")) {
            "windows"->"Windows 接收器"
            "mac"->"Mac 版 Lumen"
            else->"网页收件箱"
        }
        return RelayRequest(key,client,checkDigits(key))
    }
    fun encryptCode(publicKey:String,code:String):String {
        val key=KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(decode(publicKey))) as RSAPublicKey
        require(key.modulus.bitLength()==2048 && key.publicExponent.toString()=="65537" && ticket.matches(code))
        val cipher=Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
        cipher.init(Cipher.ENCRYPT_MODE,key,OAEPParameterSpec("SHA-256","MGF1",MGF1ParameterSpec.SHA256,PSource.PSpecified.DEFAULT))
        return encode(cipher.doFinal(code.toByteArray()))
    }
    fun approve(s:RelayIdentity,offer:RelayOffer,request:RelayRequest) {
        val box=encryptCode(request.publicKey,offer.link.substringAfter("#pair="))
        call(s.site,s.seed,"approve",JSONObject().put("proof",offer.proof).put("publicKey",request.publicKey).put("sealed",box))
    }
    fun cancel(s:RelayIdentity,offer:RelayOffer) {
        call(s.site,s.seed,"cancel",JSONObject().put("proof",offer.proof))
    }
    fun deliver(s:RelayIdentity,p:RelayPacket):Long =
        call(s.site,s.seed,"notes",JSONObject().put("id",p.id).put("body",p.body))!!.getLong("seq")
    fun mark(s:RelayIdentity,ids:List<String>,delete:Boolean=false) {
        call(s.site,s.seed,if(delete)"delete" else "copied",JSONObject().put("ids",JSONArray(ids)))
    }
    fun read(s:RelayIdentity,version:Long):RelayPage? {
        val page=call(s.site,s.seed,"notes?v=$version")?:return null
        val notes=page.getJSONArray("notes")
        return RelayPage(page.getLong("version"),List(notes.length()) { i->
            val row=notes.getJSONObject(i)
            val id=row.getString("id")
            val (from,text)=unpack(s.seed,id,row.getString("body"))
            RelayItem(id,row.getLong("seq"),from,text,row.getInt("copied")==1)
        })
    }
}
