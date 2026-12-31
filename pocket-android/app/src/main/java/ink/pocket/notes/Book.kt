package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

fun sheet(title:String) = JSONObject().put("id", UUID.randomUUID().toString())
    .put("title", title).put("rev", 1).put("items", JSONArray())

fun note(text:String, check:Boolean, y:Int) = JSONObject().put("id", UUID.randomUUID().toString())
    .put("text", text).put("rev", 1).put("check", check).put("done", false)
    .put("x", 0.1).put("y", y)

fun JSONArray.rows() = (0 until length()).map { getJSONObject(it) }
fun JSONObject.bump() { put("rev", getLong("rev")+1) }

// Ported from LearnStuff data/pocket.ts. Each receiver acknowledges a snapshot.
class Book(val data:JSONObject = JSONObject().put("boards", JSONArray().put(sheet("随手记"))).put("ack", JSONObject())) {
    val boards get() = data.getJSONArray("boards")
    private val ack get() = data.getJSONObject("ack")
    fun pending(scope:String,appearance:Boolean=false):List<JSONObject> {
        val seen=ack.optJSONObject(scope) ?: JSONObject()
        return boards.rows().filterNot { linked(it.uid) }.flatMap { b->b.entries.filter { it.getLong("rev")>seen.optLong(it.uid,0) ||
            (appearance && it.styled && it.getLong("rev")>seen.optLong("style:"+it.uid,0)) } }
    }
    fun batch(scope:String,load:((String)->ByteArray)?=null)=batch(scope,false,load)
    fun batch(scope:String,lists:Boolean,load:((String)->ByteArray)?=null)=batch(scope,lists,false,load)
    fun batch(scope:String,lists:Boolean,appearance:Boolean,load:((String)->ByteArray)?=null):JSONArray {
        val seen = ack.optJSONObject(scope) ?: JSONObject()
        fun changed(row:JSONObject) = row.getLong("rev") > seen.optLong(row.getString("id"),0)
        val result = JSONArray()
        var left = 4194304-28-64
        for (b in boards.rows()) {
            if(linked(b.uid))continue
            val pending = b.entries.filter { changed(it) || (appearance && it.styled && it.getLong("rev")>seen.optLong("style:"+it.uid,0)) }
            val items = pending.filter { it.supported(load!=null,lists) }
            if(items.isEmpty() && (!changed(b) || pending.isNotEmpty())) continue
            val page = JSONObject().put("id",b.getString("id")).put("title",b.getString("title"))
                .put("rev",b.getLong("rev")).put("items",JSONArray())
            left -= page.toString().toByteArray().size + 1
            if(left < 0 || result.length() >= 256) break
            for(n in items) {
                val snapshot=n.wire()
                if(appearance && n.styled) n.styleInto(snapshot)
                val photo=n.photo
                if(photo!=null) {
                    val bytes=requireNotNull(load)(photo)
                    require(bytes.size<=PhotoArchive.MAX_IMAGE && PhotoArchive.hash(bytes)==photo)
                    snapshot.put("image", java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes))
                } else if(n.optBoolean("photoRemoved")) snapshot.put("image","")
                left -= snapshot.toString().toByteArray().size + 1
                if(left < 0) break
                page.getJSONArray("items").put(snapshot)
            }
            if(items.isEmpty() || page.getJSONArray("items").length()>0) result.put(page)
            if(left < 0) break
        }
        return result
    }
    fun accept(scope:String, sent:JSONArray) {
        val seen = ack.optJSONObject(scope) ?: JSONObject()
        for(b in sent.rows()) for(row in b.getJSONArray("items").rows()+b) {
            seen.put(row.getString("id"), row.getLong("rev"))
            if(row.styled) seen.put("style:"+row.uid,row.getLong("rev"))
        }
        ack.put(scope,seen)
    }
}
