package ink.pocket.notes

import org.json.JSONObject
import org.json.JSONArray
import java.io.InputStream
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.util.UUID
import kotlin.math.abs

val JSONObject.uid get() = getString("id")
val JSONObject.parentId get() = optString("parent", "")
val JSONObject.photo:String? get()=optString("photo","").takeIf { it.isNotEmpty() }
val JSONObject.caption get() = getString("text")
val JSONObject.task get() = getBoolean("check")
val JSONObject.done get() = getBoolean("done")
val JSONObject.entries get() = getJSONArray("items").rows()
val JSONObject.title get() = getString("title")

// Coordinates in the phone's canvas are independent of the normalized LAN fields.
data class Spot(val x:Float, val y:Float)
val JSONObject.spot get() = Spot(
    optDouble("left", getDouble("x") * 460).toFloat(),
    optDouble("top", getDouble("y")).toFloat()
)
fun JSONObject.move(p:Spot) {
    put("left",p.x.coerceIn(-2000000f,2000000f).toDouble())
    put("top",p.y.coerceIn(-2000000f,2000000f).toDouble())
}
fun JSONObject.wire():JSONObject {
    val wire = JSONObject()
    for (key in listOf("id","text","check","done","x","y","rev")) wire.put(key,get(key))
    if(hasList) wire.put("checklist",JSONObject(getJSONObject("checklist").toString()))
    return wire
}
fun JSONObject.addEntries(text:String, task:Boolean, parent:String="", at:Spot?=null, photo:String?=null):JSONObject {
    val items = getJSONArray("items")
    val old = items.rows()
    val owner = old.find { it.uid == parent }
    require(parent.isEmpty() || owner != null)
    val lines = if (task && photo==null) text.lines().map { it.trim() }.filter { it.isNotEmpty() } else listOf(text.trim())
    require(lines.isNotEmpty() && lines.all { (it.isNotBlank() || photo!=null) && it.toByteArray().size<=65536 })
    val base = at ?: owner?.spot?.let { Spot(it.x+258f,it.y) } ?: Spot(36f,24f)
    // A user-selected spot wins over automatic packing. Align other new siblings in a free slot.
    val column = if(at!=null) emptyList() else
        old.filter { abs(it.spot.x-base.x)<224 }.map {
            val photos=it.photoKeys.size
            // The board caps each photo at 344 dp, with a 9 dp inter-image gap.
            val step=if(photos==0)128f else 353f*photos+if(it.caption.isBlank())36f else 86f
            it.spot.y to step
        }.sortedBy { it.first }
    var y=base.y
    var cursor=0
    if(at==null && owner==null) y=maxOf(y,column.maxOfOrNull { it.first+it.second } ?: y)
    val start = items.length()
    for (line in lines) {
        while(cursor<column.size && column[cursor].first<y+(if(photo!=null)439 else 116)) {
            val (top,step)=column[cursor]
            if(top+step>y) y=top+step
            cursor++
        }
        val row=note(line,task,y.toInt().coerceIn(0,1000000))
        if(photo!=null) row.put("photo",photo)
        row.put("x",(base.x/460).coerceIn(0f,1f).toDouble())
        if(parent.isNotEmpty()) row.put("parent",parent)
        row.move(Spot(base.x,y))
        items.put(row)
        y+=128
    }
    return items.getJSONObject(start)
}

object Backup {
    const val FORMAT="ink.pocket.notes/1"
    private const val LIMIT=32*1024*1024

    fun encode(book:Book,withImages:Boolean=false):ByteArray {
        require(withImages || book.boards.photos().isEmpty())
        val format=if(book.boards.rows().any { b->b.entries.any { it.styled || it.has("documents") || it.has("morePhotos") } }) "ink.pocket.notes/4"
            else if(book.boards.rows().any { b->b.entries.any { it.hasList } }) "ink.pocket.notes/3"
            else if(withImages) "ink.pocket.notes/2" else FORMAT
        val export=if(book.data.has("deviceLinks")) JSONArray(book.boards.toString()).also { boards->
            for(b in boards.rows())for(n in b.entries) {
                n.remove("reminder")
                n.remove("managedImage")
            }
        } else book.boards
        val out=JSONObject().put("format",format).put("boards",export).toString().toByteArray()
        require(out.size<=LIMIT) { "文件超过 32 MiB" }
        return out
    }

    fun read(input:InputStream,withImages:Boolean=false):JSONArray {
        val output=ByteArrayOutputStream()
        val buffer=ByteArray(16384)
        while(true) {
            val n=input.read(buffer)
            if(n<0) break
            require(output.size()+n<=LIMIT) { "备份超过 32 MiB" }
            output.write(buffer,0,n)
        }
        val raw=Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(output.toByteArray())).toString()
        val obj=strictJson(raw,12)
        return decoded(obj,withImages)
    }
    fun strictJson(raw:String,maxDepth:Int):JSONObject {
        // Bound nesting before invoking Android's recursive JSON parser.
        var depth=0
        var quoted=false
        var escape=false
        for(c in raw) {
            if(escape) { escape=false; continue }
            if(quoted && c=='\\') { escape=true; continue }
            if(c=='"') { quoted=!quoted; continue }
            if(!quoted) when(c) {
                '{','[' -> require(++depth<=maxDepth)
                '}',']' -> require(--depth>=0)
                '\'','/','#' -> error("不是标准 JSON")
            }
        }
        require(!quoted && depth==0)
        val parser=org.json.JSONTokener(raw)
        val obj=parser.nextValue() as JSONObject
        require(parser.nextClean()=='\u0000')
        return obj
    }
    private fun decoded(obj:JSONObject,withImages:Boolean):JSONArray {
        if(obj.optString("format") !in setOf("ink.pocket.notes/3","ink.pocket.notes/4")) {
            if(withImages) require(obj.optString("format")=="ink.pocket.notes/2")
            else require(obj.optString("format")==FORMAT || (!obj.has("format") && obj.has("ack")))
        }
        val boards=obj.getJSONArray("boards")
        checkBoards(boards)
        if(!withImages) require(boards.photos().isEmpty())
        return boards
    }

    // IDs are unique across boards. Parents must be on the same board and acyclic.
    fun checkBoards(boards:JSONArray) {
        require(boards.length()>0)
        val ids=HashSet<String>()
        fun checkRow(row:JSONObject) {
            require(row.get("id") is String && row.uid.isNotBlank() && row.uid.length<=128 && ids.add(row.uid))
            val rev=row.get("rev")
            require((rev is Int || rev is Long) && row.getLong("rev") in 1 until Long.MAX_VALUE)
        }
        for(b in boards.rows()) {
            checkRow(b)
            require(b.get("title") is String && b.title.isNotBlank() && b.title.toByteArray().size<=512)
            val parents=HashMap<String,String>()
            for(n in b.entries) {
                checkRow(n)
                if(n.hasList) n.verifyList()
                n.verifyExtras()
                if(n.has("photo")) require(n.get("photo") is String && PhotoArchive.isKey(n.getString("photo")))
                require(n.get("text") is String && (n.caption.isNotBlank() || n.photoKeys.isNotEmpty() || n.documents.isNotEmpty()) && n.caption.toByteArray().size<=1024*1024)
                require(n.get("check") is Boolean && n.get("done") is Boolean && (!n.done || n.task))
                require(!n.has("parent") || n.get("parent") is String)
                require(n.has("top")==n.has("left"))
                for(k in listOf("x","y","left","top")) {
                    if(k=="x" || k=="y" || n.has(k))
                        require(n.get(k) is Number && abs(n.getDouble(k))<=2000000.0)
                }
                parents[n.uid]=n.parentId
            }
            val checked=hashSetOf("")
            for(id in parents.keys) {
                if(id in checked) continue
                val path=HashSet<String>()
                var cursor=id
                while(cursor !in checked) {
                    require(path.add(cursor))
                    cursor=requireNotNull(parents[cursor])
                }
                checked.addAll(path)
            }
        }
    }

    fun labelCopies(copies:JSONArray, existing:Set<String>) {
        val used=existing.toMutableSet()
        for(b in copies.rows()) {
            val title=b.title
            var label=title
            var number=1
            while(!used.add(label)) {
                val suffix=if(number==1) "（副本）" else "（副本 $number）"
                var prefix=title
                while((prefix+suffix).toByteArray().size>512)
                    prefix=prefix.dropLast(if(prefix.last().isLowSurrogate())2 else 1)
                label=prefix+suffix
                number++
            }
            b.put("title",label)
        }
    }

    // Never let a file replace an existing record, reuse a peer receipt or inject a desktop ID.
    fun copies(boards:JSONArray):JSONArray {
        checkBoards(boards)
        val result=JSONArray()
        for(src in boards.rows()) {
            val dest=sheet(src.title)
            val rows=src.entries
            val newIds=rows.associate { it.uid to UUID.randomUUID().toString() }
            for(row in rows) {
                val clone=row.wire().put("rev",1).put("id",newIds.getValue(row.uid))
                if(row.hasList) clone.put("checklist",row.listRows().map { it.copy(id=UUID.randomUUID().toString()) }.listData())
                if(row.parentId.isNotEmpty()) clone.put("parent",newIds.getValue(row.parentId))
                if(row.has("left")) clone.move(row.spot)
                if(row.optBoolean("pinned")) clone.put("pinned",true)
                row.photo?.let { clone.put("photo",it) }
                row.styleInto(clone)
                for(k in listOf("morePhotos","documents")) if(row.has(k))clone.put(k,row.get(k))
                dest.getJSONArray("items").put(clone)
            }
            result.put(dest)
        }
        return result
    }
}
