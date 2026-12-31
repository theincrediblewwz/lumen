package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject

/** Both names are display-only. The device tag includes the paired library scope. */
internal data class BoardTarget(val tag:String,val remote:String,val grant:String) {
    fun offer(peer:JSONObject)=peer.optJSONArray("offers")?.rows()?.find { it.uid==remote && it.optString("grant")==grant }
    fun link(peer:JSONObject)=peer.optJSONObject("links")?.optJSONObject(remote)?.takeIf { it.optString("grant")==grant }
    private fun key(local:String)="$remote:$local"
    fun parked(peer:JSONObject,local:String)=peer.optJSONObject("parked")?.optJSONObject(key(local))
        ?.takeIf { it.getString("grant")==grant }
    fun park(peer:JSONObject,local:String) {
        val old=link(peer) ?: throw DeviceError("绑定已变化，请重新打开")
        require(old.getString("local")==local && old.has("base"))
        peer.obj("parked").put(key(local),old)
        peer.obj("links").remove(remote)
    }
    fun attach(peer:JSONObject,link:JSONObject) {
        require(!peer.obj("links").has(remote) && link.getString("board")==remote && link.getString("grant")==grant)
        peer.obj("links").put(remote,link)
        peer.optJSONObject("parked")?.remove(key(link.getString("local")))
    }
}

internal fun Book.targetFor(local:String):BoardTarget? {
    for(peer in devices.valuesList()) {
        val link=peer.obj("links").valuesList().find { it.optString("local")==local && !it.optBoolean("revoked") } ?: continue
        return BoardTarget(DeviceTicket.read(peer).tag,link.getString("board"),link.getString("grant"))
    }
    return null
}

internal fun Book.localBoard(id:String)=boards.rows().find { it.uid==id }
internal fun Book.requireFree(local:String,target:BoardTarget):JSONObject {
    val peer=devices.optJSONObject(target.tag) ?: throw DeviceError("请重新配对 Mac")
    if(peer.optBoolean("paused"))throw DeviceError("请先恢复这台 Mac 的同步")
    if(target.offer(peer)?.optBoolean("available")!=true)throw DeviceError("请在电脑重新核对白板授权")
    requireOrdinary(local,target)
    if(peer.obj("links").has(target.remote))throw DeviceError("目标已绑定另一块手机白板，请先查看原绑定")
    creation(local)?.let {
        if(it.intentSite().tag!=target.tag || it.optString("board")!=target.remote || it.optString("grant")!=target.grant)
            throw DeviceError("请先在本板同步设置核对上一次创建结果")
    }
    if(peer.optJSONObject("intents")?.valuesList()?.any {
        it.optString("board")==target.remote && it.optString("localId")!=local
    }==true)throw DeviceError("这块板刚从另一块手机白板创建，请先核对原绑定")
    if(peer.optJSONObject("parked")?.valuesList()?.any {
        it.optString("board")==target.remote && it.optString("grant")==target.grant &&
            it.optString("local")!=local && it.has("flight")
    }==true)throw DeviceError("原绑定有待确认的批次，请先恢复原绑定完成同步")
    return peer
}

internal class BoardPlan(
    val target:BoardTarget,val original:String,val phone:JSONObject,val mac:JSONObject,
    val snapshot:JSONObject,val previous:JSONObject?,val result:JSONObject
) {
    val local get()=phone.uid
    val resume get()=previous!=null
    val bothFull get()=!resume && phone.entries.isNotEmpty() && mac.entries.isNotEmpty()
    private fun checkDirection() {
        if(bothFull)throw DeviceError("两边都有内容。请选择一块空白板，避免重复导入")
    }
    val deleted get()=previous?.optJSONObject("base")?.entries.orEmpty().map { it.uid }.toSet()
        .minus(phone.entries.map { it.uid }.toSet()).size
    fun verify(api:DeviceApi) {
        checkDirection()
        val o=target.liveOffer(api)
        if(!o.getBoolean("accepted") || o.getLong("seq")!=snapshot.getLong("seq"))
            throw DeviceError("绑定状态已变化，请重新预览")
        val cursor=snapshot.getLong("cursor")
        val page=api.call(deviceRequest("pull").put("board",target.remote).put("grant",target.grant).put("after",cursor))
        if(page.getLong("head")!=cursor || page.getLong("cursor")!=cursor || page.getJSONArray("rows").length()!=0)
            throw DeviceError("Mac 内容已变化，请重新预览")
    }
    fun install(book:Book) {
        checkDirection()
        val peer=book.requireFree(local,target)
        val pos=book.boards.rows().indexOfFirst { it.uid==local }
        if(pos<0 || book.boards.getJSONObject(pos).toString()!=original ||
            target.parked(peer,local)?.toString()!=previous?.toString())
            throw DeviceError("手机内容已变化，请重新预览")
        val link=previous?.copyJson() ?: snapshot
        if(previous!=null && !previous.has("flight")) {
            // Resume our own baseline even if this grant has since advanced.
            // Never replace an outstanding batch or bump a local node's base.
            link.put("seq",snapshot.getLong("seq")).put("resumeAck",snapshot.getLong("cursor"))
        }
        link.put("localTitle",phone.title).put("paused",false)
        link.remove("last")
        link.beginTransfer("bind")
        if(previous==null && phone.entries.isNotEmpty())book.keepOriginal(phone)
        target.attach(peer,link)
        peer.optJSONObject("intents")?.remove(local)
        book.boards.put(pos,result)
        book.rememberReplica(local)
        book.markEdited(local)
    }
}

private fun BoardTarget.liveOffer(api:DeviceApi):JSONObject {
    val o=api.hello().find { it.uid==remote }
    if(o==null || !o.getBoolean("available") || o.getString("grant")!=grant)
        throw DeviceError("Mac 白板授权已变更，请刷新后重新选择")
    return o
}

/** Preview accepts permission to READ, but does not upload, ACK, or modify the live book. */
internal fun BoardTarget.preview(phone:JSONObject,original:String,previous:JSONObject?,files:DeviceFiles,api:DeviceApi):BoardPlan {
    val o=liveOffer(api)
    if(previous==null && (o.getLong("seq")!=0L || o.getLong("ack")!=0L))
        throw DeviceError("这块 Mac 白板已有同步历史，请恢复原绑定，或在 Mac 重新授权")
    val link=newReplica(o).put("local",phone.uid)
    val mac=DeviceRound(link,files,api).preview(o)
    if(mac.docBoard)throw DeviceError("所选目标是文档白板，请选择普通白板。文档可单独接收")
    require(!phone.docBoard)
    if(previous!=null) {
        require(previous.getString("board")==remote && previous.getString("grant")==grant &&
            previous.getString("local")==phone.uid)
        val seq=previous.getLong("seq")
        if(link.getLong("seq")<seq || previous.getLong("cursor")>link.getLong("cursor") ||
            previous.has("flight") && link.getLong("seq")>seq+1)
            throw DeviceError("原绑定进度已变化，请在 Mac 核对后重试")
        return BoardPlan(this,original,phone,mac,link,previous,phone)
    }
    // Package imports get independent phone IDs. Even a perfect text match
    // does not prove common lineage. Only a saved ledger may resume in place.
    if(phone.entries.isNotEmpty() && mac.entries.isNotEmpty())
        return BoardPlan(this,original,phone,mac,link,null,phone)
    if(phone.entries.any { it.lockedList || it.photoKeys.size+it.documents.size>64 })
        throw DeviceError("本板有只读清单或单条附件超过 64 份，请先在本地整理")
    val joint=mac.copyJson().put("title",phone.title)
    val mobile=phone.copyJson().entries.let { if(phone.has("connections"))it else it.asReversed() }
    val ids=link.obj("ids")
    val rows=link.obj("rows")
    fun assign(local:String,edge:Boolean) {
        val prefix=if(edge)"edge:" else ""
        var remote=randomId()
        while(ids.has(prefix+remote) || rows.has((if(edge)"edge:" else "node:")+remote))remote=randomId()
        ids.put(prefix+remote,local)
    }
    for(n in mobile) {
        assign(n.uid,false)
        // Device-owned document identities are scoped to the original grant.
        n.remove("managedImage")
        joint.array("items").put(n)
    }
    val localIds=mobile.mapTo(hashSetOf()) { it.uid }
    for(edge in phone.connections) {
        if(edge.getString("from") !in localIds || edge.getString("to") !in localIds)continue
        assign(edge.uid,true)
        joint.array("connections").put(edge.copyJson())
    }
    joint.put("rev",phone.getLong("rev")+1)
    Backup.checkBoards(JSONArray().put(joint))
    // Pin the first, additive-only flight together with the union. Edits made
    // before the first network round are carried into the following delta.
    DeviceRound(link,files,api).prepareAdditions(joint)
    return BoardPlan(this,original,phone,mac,link,null,joint)
}
/** A restorable, independent copy. No transport state or live alarm registration. */
private fun Book.keepOriginal(src:JSONObject) {
    val b=src.copyJson().put("id",randomId()).put("title",(src.title+" · 合并前").withLimit(512))
    val ids=b.entries.associate { it.uid to randomId() }
    for(n in b.entries) {
        n.put("id",ids.getValue(n.uid))
        if(n.parentId.isNotEmpty())n.put("parent",ids.getValue(n.parentId))
        n.remove("managedImage")
    }
    val edges=JSONArray()
    for(e in b.connections) {
        val from=ids[e.getString("from")] ?: continue
        val to=ids[e.getString("to")] ?: continue
        edges.put(e.put("id",randomId()).put("from",from).put("to",to))
    }
    if(src.has("connections"))b.put("connections",edges)
    rememberReplica(b.uid)
    bin.put(JSONObject().put("id",randomId()).put("board",b).put("title",b.title)
        .put("index",boards.length()).put("time",System.currentTimeMillis()))
}

internal fun JSONObject.boardLabel(o:JSONObject):String {
    val name=o.optString("name","原白板不可用")
    val same=optJSONArray("offers")?.rows().orEmpty().filter { it.optString("name")==name && it.uid!=o.uid }
    if(same.isEmpty())return name
    var count=5
    while(count<o.uid.length && same.any { it.uid.takeLast(count)==o.uid.takeLast(count) })count++
    return name+" · "+o.uid.takeLast(count)
}

internal fun Book.syncPaused(id:String):Boolean {
    val target=targetFor(id) ?: return false
    val peer=devices.getJSONObject(target.tag)
    return peer.optBoolean("paused") || target.link(peer)?.optBoolean("paused")==true
}
