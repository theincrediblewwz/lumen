package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal fun JSONObject.copyJson()=JSONObject(toString())
internal fun JSONObject.obj(key:String)=optJSONObject(key) ?: JSONObject().also { put(key,it) }
internal fun JSONObject.array(key:String)=optJSONArray(key) ?: JSONArray().also { put(key,it) }
internal fun JSONObject.valuesList()=keys().asSequence().map { getJSONObject(it) }.toList()
internal fun JSONArray.strings()=(0 until length()).map { getString(it) }
internal fun randomId()=UUID.randomUUID().toString()
internal fun JSONObject.duplicateValue(key:String,other:JSONObject)=opt(key)?.toString()==other.opt(key)?.toString()
internal fun JSONObject.syncTitle()=optString("title").ifBlank { "未命名" }.take(120)
internal val JSONObject.docBoard get()=optBoolean("documentBoard")
internal val JSONObject.lockedList get()=optBoolean("listReadOnly")
internal val JSONObject.connections get()=optJSONArray("connections")?.rows().orEmpty()
internal fun String.withLimit(bytes:Int):String {
    if(toByteArray().size<=bytes)return this
    var end=bytes.coerceAtMost(length)
    while(substring(0,end).toByteArray().size>bytes) end=(end-(end/10).coerceAtLeast(1)).coerceAtLeast(0)
    return take(end)
}

/** The private ledger contains desktop IDs and complete projected data. Local
 * records get fresh IDs and are never matched by title, content or position. */
internal class DeviceProjection(private val link:JSONObject,private val files:DeviceFiles,private val api:DeviceApi) {
    private val ids=link.obj("ids")
    private val rows get()=link.obj("rows")
    private val boardId=link.getString("board")
    private fun local(remote:String):String {
        if(!ids.has(remote)) ids.put(remote,randomId())
        return ids.getString(remote)
    }
    private fun data(kind:String,id:String)=rows.optJSONObject("$kind:$id")?.optJSONObject("data")
    private fun assets(row:JSONObject,node:JSONObject) {
        val docs=row.optJSONArray("docs")?.rows().orEmpty()
        val photos=linkedSetOf<String>()
        val notes=JSONArray()
        var owned:String?=null
        for(d in docs) {
            val name=d.syncTitle()
            if(d.optBoolean("unavailable")) {
                notes.put(JSONObject().put("title",name).put("text","附件暂不可用，请在 Mac 查看"))
                continue
            }
            val file=files.download(d.getJSONObject("body"),api)
            val images=d.optJSONObject("images")?.valuesList().orEmpty()
            val original=d.optJSONObject("original")
            if(original!=null) files.download(original,api)
            for(img in images) {
                val key=files.image(img,api)
                if(key !in photos && owned==null && d.optBoolean("managed") && images.size==1 && !node.hasList) {
                    owned=key
                    node.put("managedImage",deviceId(d.uid))
                }
                photos.add(key)
            }
            if(file.length()>262144) {
                notes.put(JSONObject().put("title",name).put("text","长附件已下载，完整原文请在 Mac 查看"))
            } else {
                val text=file.readText()
                if(text.isNotBlank() && !(images.isNotEmpty() && text.trim().matches(Regex("""!\[[^]]*]\([^)]+\)"""))))
                    notes.put(JSONObject().put("title",name).put("text",text))
            }
        }
        if(owned!=null) { node.put("photo",owned);photos.remove(owned) }
        if(photos.isNotEmpty()) node.put("morePhotos",JSONArray(photos.toList()))
        if(notes.length()>0) node.put("documents",notes)
    }

    private fun checklist(raw:JSONObject,node:JSONObject) {
        val list=raw.optJSONObject("checklist") ?: return
        val simple=list.copyJson().put("widths",JSONArray("[88,186,122]"))
        node.put("checklist",simple)
        if(!raw.optBoolean("listReadOnly") && runCatching { node.verifyList() }.isSuccess)return
        node.remove("checklist")
        node.put("listReadOnly",true)
        // Never round-trip a lossy representation of a custom table.
        val lines=list.optJSONArray("rows")?.rows().orEmpty().mapIndexed { i,row->
            val text=row.optJSONArray("cells")?.rows().orEmpty().joinToString("  ·  ") { it.optString("text","") }
            LineItem(id="readonly_$i",body=text.ifBlank { "请在 Mac 查看此项" }.withLimit(8000),done=row.optBoolean("done"))
        }
        if(lines.size in 1..256 && lines.listData().toString().toByteArray().size<=260000)node.put("checklist",lines.listData())
        else node.put("text",node.caption+"\n此清单请在 Mac 查看")
    }

    private fun node(remote:String,d:JSONObject):JSONObject {
        val x=d.getDouble("x")
        val y=d.getDouble("y")
        require(x.isFinite() && y.isFinite())
        val n=note(d.getString("title"),d.optBoolean("check"),y.toInt().coerceIn(0,1000000))
            .put("id",local(remote)).put("x",(x/460).coerceIn(0.0,1.0)).put("done",d.optBoolean("done"))
            .put("pinned",true).put("left",x.coerceIn(-2e6,2e6)).put("top",y.coerceIn(-2e6,2e6))
        if(!d.isNull("w")) n.put("w",d.getInt("w").coerceIn(WIDTH_MIN,WIDTH_MAX))
        if(d.optJSONObject("appearance")!=null || d.optJSONObject("heatLabel")!=null)d.look().applyTo(n)
        if(!d.isNull("color") && d.getString("color").matches(Regex("#[a-fA-F0-9]{6}")))n.put("macColor",d.getString("color"))
        d.optJSONObject("reminder")?.let { n.put("reminder",it) }
        checklist(d,n)
        assets(d,n)
        if(n.caption.isBlank() && n.photoKeys.isEmpty() && n.documents.isEmpty())n.put("text",if(n.hasList)"清单" else "未命名")
        return n
    }
    fun readBoard():JSONObject {
        val doc=data("document",boardId)
        val root=doc ?: requireNotNull(data("board",boardId))
        val label=link.optString("localTitle").ifBlank { root.getString("name").ifBlank { "未命名白板" } }
        val board=sheet(label.withLimit(512)).put("id",link.getString("local"))
        val out=board.getJSONArray("items")
        if(doc!=null) {
            val text=if(doc.has("body")) files.download(doc.getJSONObject("body"),api).readText() else doc.getString("text")
            out.put(note(text.ifBlank { "空白文档" },false,24).put("id",local(boardId)).put("document",true).put("w",330))
            return board.put("documentBoard",true)
        }
        val order=root.getJSONArray("order").strings()
        val nodes=order.associateWith { node(it,requireNotNull(data("node",it))) }
        require(nodes.size==order.size)
        nodes.values.forEach { out.put(it) }
        val edges=rows.valuesList().filter { it.getString("kind")=="edge" && !it.getBoolean("deleted") }
            .map { r->
                val d=r.getJSONObject("data")
                val from=nodes.getValue(d.getString("from")).uid
                val to=nodes.getValue(d.getString("to")).uid
                JSONObject().put("id",local("edge:"+r.uid)).put("from",from).put("to",to)
                    .put("directed",d.getBoolean("directed")).put("label",d.get("label"))
            }
        val parents=edges.filter { it.getBoolean("directed") }.groupBy { it.getString("to") }
            .mapValues { it.value.singleOrNull()?.getString("from") }
        for(n in nodes.values) {
            val parent=parents[n.uid] ?: continue
            var p:String?=parent
            val seen=hashSetOf(n.uid)
            while(p!=null && seen.add(p))p=parents[p]
            if(p==null)n.put("parent",parent)
        }
        return board.put("connections",JSONArray(edges))
    }

    /** Compare the UI projection with the last merged snapshot, not with newly
     * pulled revisions. A concurrent desktop edit must reach Mac's conflict UI. */
    fun changes(current:JSONObject):List<JSONObject> {
        val before=link.optJSONObject("base") ?: return emptyList()
        val reverse=ids.keys().asSequence().associateBy { ids.getString(it) }.toMutableMap()
        fun remote(key:String,edge:Boolean=false):String {
            val old=reverse[key]
            if(old!=null)return old.removePrefix("edge:")
            val r=if(edge)"edge:$key" else key
            require(!ids.has(r))
            ids.put(r,key);reverse[key]=r
            return key
        }
        fun change(kind:String,id:String,patch:JSONObject?=null):JSONObject {
            val k="$kind:$id"
            val rev=link.optJSONObject("carry")?.optLong(k,-1)?.takeIf { it>=0 } ?: rows.optJSONObject(k)?.optLong("rev") ?: 0L
            val c=JSONObject().put("kind",kind).put("id",id).put("base",rev)
            return if(patch==null)c.put("delete",true) else c.put("set",patch)
        }
        val result=mutableListOf<JSONObject>()
        if(before.docBoard) {
            val text=current.entries.single().caption
            if(text!=before.entries.single().caption) {
                val bytes=text.toByteArray()
                val patch=if(bytes.size<=131072) JSONObject().put("text",text)
                    else JSONObject().put("body",JSONObject().put("sha256",files.keep(bytes)).put("size",bytes.size))
                result.add(change("document",boardId,patch))
            }
            return result
        }
        val old=before.entries.associateBy { it.uid }
        val live=current.entries.associateBy { it.uid }
        for(n in live.values) {
            val id=remote(n.uid)
            val prev=old[n.uid]
            val set=JSONObject()
            fun changed(key:String)=if(prev==null)n.has(key) else !prev.duplicateValue(key,n)
            if(prev==null || n.caption!=prev.caption)set.put("title",n.caption)
            if(prev==null || n.spot.x!=prev.spot.x)set.put("x",n.spot.x.toDouble())
            if(prev==null || n.spot.y!=prev.spot.y)set.put("y",n.spot.y.toDouble())
            for(k in listOf("check","done","w","appearance","heatLabel","reminder"))
                if(changed(k))set.put(k,n.opt(k) ?: JSONObject.NULL)
            if(changed("checklist") && !n.lockedList) {
                val list=n.optJSONObject("checklist")?.copyJson()
                data("node",id)?.optJSONObject("checklist")?.optJSONArray("widths")?.let { list?.put("widths",it) }
                set.put("checklist",list ?: JSONObject.NULL)
            }
            if(changed("photo") || prev==null && (n.extraPhotos.isNotEmpty() || n.documents.isNotEmpty())) {
                val refs=JSONArray()
                val managed=prev?.optString("managedImage","").orEmpty()
                val photo=n.photo
                for(d in data("node",id)?.optJSONArray("docs")?.rows().orEmpty())
                    if(d.uid!=managed)refs.put(JSONObject().put("id",d.uid))
                if(photo!=null)refs.put(JSONObject().put("id",managed.ifBlank { randomId() }).put("title","配图")
                    .put("kind","image").put("sha256",files.keepPhoto(photo)))
                if(prev==null) {
                    for(key in n.extraPhotos.distinct())if(key!=photo)refs.put(JSONObject()
                        .put("id",randomId()).put("title","配图").put("kind","image").put("sha256",files.keepPhoto(key)))
                    for(doc in n.documents.distinctBy { it.caption })if(doc.caption.isNotEmpty())refs.put(JSONObject()
                        .put("id",randomId()).put("title",doc.title.withLimit(1024)).put("kind","markdown")
                        .put("sha256",files.keep(doc.caption.toByteArray())))
                }
                require(refs.length()<=64)
                set.put("docs",refs)
            }
            if(set.length()>0)result.add(change("node",id,set))
        }
        val edges=current.connections.associateBy { it.uid }.toMutableMap()
        for(n in live.values) {
            val prior=old[n.uid]?.parentId.orEmpty()
            if(n.parentId==prior)continue
            val original=edges.values.firstOrNull { it.getString("from")==prior && it.getString("to")==n.uid && it.optBoolean("directed") }
            if(original!=null)edges.remove(original.uid)
            if(n.parentId.isNotEmpty() && edges.values.none { it.getString("from")==n.parentId && it.getString("to")==n.uid }) {
                val e=JSONObject().put("id",randomId()).put("from",n.parentId).put("to",n.uid).put("directed",true)
                edges[e.uid]=e
            }
        }
        val priorEdges=before.connections.associateBy { it.uid }
        for(e in edges.values) {
            if(e.getString("from") !in live || e.getString("to") !in live)continue
            val prior=priorEdges[e.uid]
            val patch=JSONObject()
            for(k in listOf("from","to","label","directed"))if(prior==null || !e.duplicateValue(k,prior))
                patch.put(k,if(k=="from" || k=="to")remote(e.getString(k)) else e.opt(k) ?: JSONObject.NULL)
            if(patch.length()>0)result.add(change("edge",remote(e.uid,true),patch))
        }
        for(e in priorEdges.values) if(e.uid !in edges && e.getString("from") in live && e.getString("to") in live)
            result.add(change("edge",remote(e.uid,true)))
        for(key in old.keys-live.keys)result.add(change("node",remote(key)))
        if(old.keys.filter { it in live }!=live.keys.filter { it in old })
            result.add(change("board",boardId,JSONObject().put("order",JSONArray(live.keys.map { remote(it) }))))
        return result
    }
}
