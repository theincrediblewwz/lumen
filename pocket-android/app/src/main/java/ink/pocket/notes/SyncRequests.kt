package ink.pocket.notes

import org.json.JSONObject

internal const val REQUEST_CAP="sync_request"
internal fun JSONObject.supportsRequests()=REQUEST_CAP in getJSONArray("caps").strings()
internal val JSONObject.phase get()=optJSONObject("transfer")?.optString("phase").orEmpty()
internal val JSONObject.promptKey get()=optJSONObject("transfer")?.optString("id").orEmpty()
internal fun JSONObject.beginTransfer(phase:String,token:String=randomId(),until:Long=System.currentTimeMillis()/1000+300) {
    remove("error")
    remove("outcome")
    put("transfer",JSONObject().put("phase",phase).put("id",deviceId(token)).put("expires",until))
}
internal fun JSONObject.endTransfer(outcome:String) {
    remove("transfer")
    remove("error")
    put("outcome",outcome)
}
internal val JSONObject.needsAnswer get()=phase=="incoming" || phase=="changed"

internal data class SyncQuestion(val target:BoardTarget,val local:String,val id:String,val legacy:Boolean) {
    fun current(book:Book):Boolean {
        val p=book.devices.optJSONObject(target.tag) ?: return false
        val l=target.link(p) ?: return false
        return !p.optBoolean("paused") && !l.optBoolean("paused") && l.getString("local")==local &&
            l.needsAnswer && l.promptKey==id && (l.phase=="changed")==legacy &&
            target.offer(p)?.optBoolean("available")==true && book.localBoard(local)!=null &&
            (legacy || l.getJSONObject("transfer").optLong("expires")>System.currentTimeMillis()/1000)
    }
}
internal fun Book.questions():List<SyncQuestion> = devices.valuesList().flatMap { p->
    p.obj("links").valuesList().filter { it.needsAnswer }.map { l->
        val t=BoardTarget(DeviceTicket.read(p).tag,l.getString("board"),l.getString("grant"))
        SyncQuestion(t,l.getString("local"),l.promptKey,l.phase=="changed")
    }
}.filter { it.current(this) }

/** Only a user-approved, board-scoped round may run exchange. A wait return
 * is a scheduling hint, never consent. All writes here are to a private copy. */
internal class SyncGate(private val link:JSONObject,private val api:DeviceApi,
    private val now:Long=System.currentTimeMillis()/1000) {
    private val board=link.getString("board")
    private val grant=link.getString("grant")
    private val key get()=link.promptKey
    private val expires get()=link.getJSONObject("transfer").getLong("expires")
    private fun request(op:String)=deviceRequest(op).put("board",board).put("grant",grant)
    private fun relevant(r:JSONObject)=r.optString("board")==board && r.optString("grant")==grant
    private fun stopped(text:String):Boolean { link.endTransfer(text);return false }
    private fun validate(r:JSONObject):JSONObject {
        require(relevant(r))
        deviceId(r.getString("id"))
        require(r.getString("from") in setOf("mac","phone"))
        require(r.getString("state") in setOf("pending","approved","declined","expired","done"))
        require(r.getLong("expires")>0)
        return r
    }
    private fun send(op:String,accept:Boolean?=null):JSONObject {
        val q=request(op).put("requestId",key)
        if(accept!=null)q.put("accept",accept)
        return validate(api.call(q).getJSONObject("request")).also { require(it.getString("id")==key) }
    }
    private fun allowed(r:JSONObject,from:String):Boolean {
        require(r.getString("from")==from)
        if(r.getString("state")=="declined")return stopped(if(from=="mac")"已拒绝" else "Mac 已拒绝")
        if(r.getString("state")=="done")return stopped("请求已结束")
        if(r.getLong("expires")<=now || r.getString("state")=="expired")return stopped("请求已过期")
        if(r.getString("state")=="pending") {
            if(from=="phone")link.beginTransfer("waiting",key,r.getLong("expires"))
            return false
        }
        require(r.getString("state")=="approved")
        link.beginTransfer("approved",key,r.getLong("expires"))
        return true
    }

    fun ready(hello:JSONObject,required:Boolean,probe:Boolean):Boolean {
        if(link.phase=="bind")return true
        if(link.phase=="finish")return false
        if(link.phase=="direct") {
            if(required || hello.supportsRequests())return stopped("请重新请求同步")
            return if(expires>now)true else stopped("请重新同步")
        }
        if(!hello.supportsRequests()) {
            if(required)return stopped("请检查 Mac 版本")
            if(link.phase !in setOf("","changed"))return stopped("请检查 Mac 同步功能")
            // 0.4.55 wakes on timeout too. Only announce a real newer revision.
            // No projection, attachment download, push or acknowledgement here.
            if(!probe || link.phase=="changed" || !link.has("base"))return false
            val cursor=link.getLong("cursor")
            val head=api.call(request("pull").put("after",cursor)).getLong("head")
            require(head>=cursor)
            if(head>cursor && head>link.optLong("laterHead")) {
                link.beginTransfer("changed",head.toString())
            }
            return false
        }
        if(link.phase=="changed")link.remove("transfer")
        val rows=hello.getJSONArray("syncRequests").rows().filter(::relevant).map(::validate)
        if(link.phase.isEmpty()) {
            val incoming=rows.firstOrNull { it.getString("from")=="mac" && it.getString("state")=="pending" &&
                it.getLong("expires")>now } ?: return false
            link.beginTransfer("incoming",incoming.getString("id"),incoming.getLong("expires"))
            return false
        }
        if(expires<=now)return stopped("请求已过期")
        val live=rows.singleOrNull { it.getString("id")==key }
        when(link.phase) {
            "send"->return allowed(live ?: send("request_sync"),"phone")
            "waiting"->return if(live==null)stopped("请求已失效") else allowed(live,"phone")
            "incoming","yes","no"->{
                if(live==null || live.getString("from")!="mac" || live.getLong("expires")<=now)
                    return stopped("请求已过期")
                if(link.phase=="incoming")return if(live.getString("state")=="pending")false else stopped("请求已结束")
                val yes=link.phase=="yes"
                val result=if(live.getString("state")=="pending")send("answer_sync",yes) else live
                if(!yes)return stopped("已拒绝")
                return allowed(result,"mac")
            }
            "approved"->return if(live!=null && live.getString("state")=="approved" && live.getLong("expires")>now)true
                else stopped("请求已失效，请重新同步")
            else->return false
        }
    }

    fun markCommitted() {
        val t=link.getJSONObject("transfer")
        t.put("notify",link.phase=="approved").put("phase","finish")
    }
    fun finish() {
        val t=link.getJSONObject("transfer")
        if(t.optBoolean("notify") && expires>now) {
            val answer=send("finish_sync")
            require(answer.getString("state") in setOf("done","expired"))
        }
        link.remove("laterHead")
        link.put("last",System.currentTimeMillis())
        link.endTransfer("已同步")
    }
}
