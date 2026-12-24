package ink.pocket.notes

import org.json.JSONObject

/** The destination is a revocable permission. The project name is display-only. */
internal data class CreationSite(val tag:String,val target:String,val project:String) {
    fun intent(b:JSONObject):JSONObject {
        val name=b.title.trim()
        if(name.codePointCount(0,name.length) !in 1..120 || name.any { it.isISOControl() })
            throw DeviceError("请将白板名称改为 1 到 120 个字符，不含换行或控制字符")
        return JSONObject().put("scope",tag.substringBefore('_')).put("device",tag.substringAfter('_'))
            .put("target",target).put("project",project).put("name",name).put("localId",deviceId(b.uid))
            .put("source",PhotoArchive.hash(b.toString().toByteArray())).put("phase","requested")
    }
}

internal fun JSONObject.authorizedSite():JSONObject? {
    if("create_board" !in getJSONArray("caps").strings())return null
    val site=optJSONObject("creation") ?: return null
    val target=site.optString("target")
    val name=site.optString("name").trim()
    if(site.opt("name") !is String || name.isBlank() || name.any { it.isISOControl() } || !target.matches(Regex("[a-f0-9]{32}")))return null
    return JSONObject().put("target",target).put("name",name)
}
internal fun JSONObject.site():CreationSite? {
    if(has("pending") || optBoolean("paused"))return null
    val site=optJSONObject("creation") ?: return null
    return CreationSite(DeviceTicket.read(this).tag,site.getString("target"),site.getString("name"))
}
internal fun Book.creation(local:String)=devices.valuesList().firstNotNullOfOrNull {
    it.optJSONObject("intents")?.optJSONObject(local)
}
internal fun JSONObject.intentSite()=CreationSite(getString("scope")+"_"+getString("device"),getString("target"),getString("project"))
internal fun JSONObject.mapped(local:String)=optJSONArray("offers")?.rows()?.singleOrNull { it.optString("localId")==local }

internal fun JSONObject.createdTarget(offer:JSONObject):BoardTarget {
    if(!offer.optBoolean("available") || offer.optString("localId")!=getString("localId"))
        throw DeviceError("请在 Mac 检查原白板和授权，手机原稿已保留")
    val target=BoardTarget(intentSite().tag,deviceId(offer.uid),deviceId(offer.getString("grant")))
    if(has("board") && (target.remote!=getString("board") || target.grant!=getString("grant")))
        throw DeviceError("原白板授权已变化，请结束本次关联，再核对 Mac 上的原板")
    return target
}

/** Always look up the original device-local mapping first, even after a changed project.
 * No content, paths, IDs from another device, or grant can enter a create request. */
internal fun DeviceApi.resolveCreation(intent:JSONObject,hello:JSONObject):BoardTarget {
    val id=deviceId(intent.getString("localId"))
    val mapping=hello.getJSONArray("boards").rows().filter { it.optString("localId")==id }
    if(mapping.size>1)throw DeviceError("这块白板有多个对应目标，请在 Mac 核对")
    if(mapping.isNotEmpty())return intent.createdTarget(mapping.single())
    if(intent.has("board"))throw DeviceError("原授权不可用，请在 Mac 检查，不会重复创建")
    val site=hello.authorizedSite()
    if(site==null || site.getString("target")!=intent.getString("target") || site.getString("name")!=intent.getString("project"))
        throw DeviceError("新建位置已变化，请结束本次关联，重新确认 Mac 项目")
    val result=call(deviceRequest("create_board").put("target",site.getString("target"))
        .put("localId",id).put("name",intent.getString("name")))
    return intent.createdTarget(result.getJSONObject("board"))
}

internal fun Book.requireOrdinary(local:String,resuming:BoardTarget?=null):JSONObject {
    if(activeLink(local)!=null)throw DeviceError("本板已经绑定，请先检查同步设置")
    val b=localBoard(local) ?: throw DeviceError("手机白板已移入回收站")
    if(b.docBoard)throw DeviceError("文档白板请通过设备同步单独接收")
    if(drafts(local).isNotEmpty())throw DeviceError("请先保存或放弃本板的草稿")
    if(devices.valuesList().any { peer->
        peer.optJSONObject("parked")?.valuesList()?.any { it.optString("local")==local && it.has("flight") && resuming?.parked(peer,local)!==it }==true
    })throw DeviceError("有未确认的发送，请先恢复原绑定")
    return b
}

internal fun Book.requireCreation(site:CreationSite,local:String):JSONObject {
    val b=requireOrdinary(local)
    val peer=devices.optJSONObject(site.tag) ?: throw DeviceError("请重新配对 Mac")
    val saved=creation(local)
    if(peer.optBoolean("paused"))throw DeviceError("请先恢复设备同步")
    if(saved!=null && saved.intentSite()!=site)throw DeviceError("请先核对上一次新建结果")
    if(saved==null && (site!=peer.site() || peer.mapped(local)!=null))
        throw DeviceError("新建位置或授权已变化，请重新核对目标")
    return saved ?: site.intent(b)
}
