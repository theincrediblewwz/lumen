package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream

/** Read-only adapter for portable_documents.rs. Files never use archive paths on disk. */
object MacPackage {
    private const val MiB=1024*1024
    private const val HEADER="<!-- lumen-document/v1\n"
    private const val END="\n-->\n\n"
    private val allowed=setOf("lumen.package.json","board.json","knowledge.json","chats.json","chat-captures.json","reading-positions.json")
    fun read(zip:ZipInputStream,first:ZipEntry,scratch:File,stage:(File)->String):JSONArray {
        val files=linkedMapOf<String,File>()
        try {
            val hashes=mutableMapOf<String,String>()
            var left=96*MiB
            var entry=first
            val buf=ByteArray(32768)
            while(true) {
                val name=entry.name
                require(name.length<=512 && !entry.isDirectory && files.size<4096 && name !in files)
                require(name in allowed || name.matches(Regex("docs/[^/\\\\:]+")) && name !in listOf("docs/.","docs/.."))
                val file=File.createTempFile("board-",".tmp",scratch)
                files[name]=file
                file.outputStream().use { out->
                    while(true) {
                        val count=zip.read(buf)
                        if(count<0)break
                        left-=count
                        require(left>=0)
                        out.write(buf,0,count)
                    }
                }
                hashes[name]=file.inputStream().use {
                    val digest=java.security.MessageDigest.getInstance("SHA-256")
                    while(true) {
                        val count=it.read(buf)
                        if(count<0)break
                        digest.update(buf,0,count)
                    }
                    digest.digest().joinToString("") { b->"%02x".format(b.toInt() and 255) }
                }
                entry=zip.nextEntry ?: break
            }
            fun json(name:String,limit:Int):JSONObject {
                val file=files.getValue(name)
                require(file.length()<=limit)
                return Backup.strictJson(file.readText(),32)
            }
            val manifest=json("lumen.package.json",2*MiB)
            require(manifest.getString("schema")=="lumen.board-package/v1")
            val index=manifest.getJSONObject("files")
            hashes.remove("lumen.package.json")
            require(index.length()==hashes.size && "knowledge.json" in files)
            for((name,hash) in hashes) require(index.getString(name)==hash)
            return convert(json("board.json",12*MiB),files,hashes,stage)
        } finally { files.values.forEach { it.delete() } }
    }
    private fun convert(source:JSONObject,files:Map<String,File>,hashes:Map<String,String>,stage:(File)->String):JSONArray {
        val board=sheet(source.getString("name"))
        val src=source.getJSONArray("nodes").rows()
        val byId=linkedMapOf<String,JSONObject>()
        val photos=mutableMapOf<String,String>()
        val docs=mutableMapOf<String,Pair<String,List<String>>>()
        var totalText=0
        fun document(path:String):Pair<String,List<String>> = docs.getOrPut(path) {
            require(path.startsWith("docs/") && path.substringAfterLast('.').lowercase() in setOf("md","markdown"))
            val file=files.getValue(path)
            require(file.length()<=4*MiB)
            val raw=file.readText()
            if(!raw.startsWith(HEADER)) return@getOrPut raw to emptyList()
            require(END in raw)
            val meta=Backup.strictJson(raw.substringBefore(END).removePrefix(HEADER),12)
            require(meta.getString("schema")=="lumen-document/v1")
            val images=meta.optJSONObject("images") ?: JSONObject()
            require(images.length()<=64)
            val keys=images.keys().asSequence().map { alias->
                val asset=images.getJSONObject(alias)
                val ref=asset.getString("path")
                val sha=asset.getString("sha256")
                val f=files.getValue(ref)
                require(PhotoArchive.isKey(sha) && ref.startsWith("docs/asset_"+sha+".") && hashes[ref]==sha &&
                    f.length()==asset.getLong("size") && f.length()<=16*MiB)
                photos.getOrPut(sha) { stage(f) }
            }.toList()
            val body=raw.substringAfter(END)
            (if(keys.isNotEmpty() && body.trim().matches(Regex("""!\[[^]]*]\([^)]+\)""")))"" else body) to keys
        }
        for(node in src) {
            val attachments=JSONArray()
            val keys=linkedSetOf<String>()
            for(doc in node.optJSONArray("docs")?.rows().orEmpty()) {
                val (text,pictures)=document(doc.getString("path"))
                keys.addAll(pictures)
                totalText+=text.toByteArray().size
                require(totalText<=12*MiB)
                if(text.isNotBlank()) attachments.put(JSONObject().put("title",doc.optString("title","附件")).put("text",text))
            }
            val lines=node.optJSONObject("checklist")?.let { list->
                val columns=list.getJSONArray("headers")
                val names=(0 until columns.length()).map { columns.getString(it) }
                val title=names.indexOf("事项").takeIf { it>=0 } ?: 0
                list.getJSONArray("rows").rows().mapNotNull { r->
                    val values=r.getJSONArray("cells").rows().map { it.optString("text") }
                    val contents=values.getOrNull(title).orEmpty()
                    val at=names.indexOf("时间")
                    val details=values.filterIndexed { i,t-> i!=at && i!=title && t.isNotBlank() }.joinToString(" · ")
                    if(values.all(String::isBlank)) null else LineItem(time=values.getOrNull(at).orEmpty(),
                        body=contents.ifBlank { details.ifBlank { "事项" } },note=if(contents.isBlank())"" else details,done=r.optBoolean("done"))
                }
            }.orEmpty()
            var title=node.getString("title")
            val oldTask=node.has("pocketId") && title==node.optString("pocketText") &&
                (title.startsWith("☐ ") || title.startsWith("☑ "))
            val task=lines.isEmpty() && (node.optBoolean("check") || oldTask)
            val done=task && (node.optBoolean("done") || oldTask && title.startsWith("☑ "))
            if(oldTask)title=title.drop(2)
            if(title.isBlank() && (keys.isEmpty() || lines.isNotEmpty()))
                title=if(lines.isNotEmpty())"清单" else attachments.optJSONObject(0)?.title?.ifBlank { "附件" } ?: "未命名"
            val x=node.getDouble("x")
            val y=node.getDouble("y")
            require(x.isFinite() && y.isFinite())
            val n=note(title,task,y.toInt().coerceIn(0,1000000)).put("done",done)
            n.put("x",(x/460).coerceIn(0.0,1.0))
            n.move(Spot(x.toFloat(),y.toFloat()))
            n.put("pinned",true)
            n.put("w",node.optInt("w",300).coerceIn(WIDTH_MIN,WIDTH_MAX))
            node.look(source.optJSONObject("appearance") ?: JSONObject()).applyTo(n)
            if(lines.isNotEmpty()) n.put("checklist",lines.listData())
            else if(keys.isNotEmpty()) { val first=keys.first();n.put("photo",first);keys.remove(first) }
            if(keys.isNotEmpty()) n.put("morePhotos",JSONArray(keys.toList()))
            if(attachments.length()>0) n.put("documents",attachments)
            require(byId.put(node.uid,n)==null)
            board.getJSONArray("items").put(n)
        }
        // Only unambiguous directed hierarchy can become an outline. Never create a cycle.
        val parents=source.optJSONArray("edges")?.rows().orEmpty().filter { it.optBoolean("directed") }
            .groupBy { it.optString("to") }.mapValues { it.value.singleOrNull()?.optString("from") }
        for((id,n) in byId) {
            val parent=parents[id] ?: continue
            if(parent !in byId) continue
            var p:String?=parent
            val seen=hashSetOf(id)
            while(p!=null && seen.add(p)) p=parents[p]
            if(p==null)n.put("parent",byId.getValue(parent).uid)
        }
        val result=JSONArray().put(board)
        Backup.checkBoards(result)
        return result
    }
}
