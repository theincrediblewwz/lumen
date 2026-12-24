package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject

internal fun newReplica(offer:JSONObject)=JSONObject()
    .put("board",deviceId(offer.uid)).put("grant",deviceId(offer.getString("grant")))
    .put("local",randomId()).put("cursor",0L).put("seq",0L)

internal data class SyncResult(val board:JSONObject,val conflicts:List<String>,val savedDraft:JSONObject?)

/** Runs on a private snapshot. Only checkpoint() and the caller's commit touch
 * disk. The device never acknowledges a cursor from this class until committed. */
internal class DeviceRound(private val link:JSONObject,private val files:DeviceFiles,private val remote:DeviceApi) {
    private val board=link.getString("board")
    private val grant=link.getString("grant")
    private val api=DeviceApi { q->remote.call(q.put("board",board).put("grant",grant)) }
    private val projection=DeviceProjection(link,files,api)

    fun acknowledge() {
        val cursor=link.getLong("cursor")
        require(api.call(deviceRequest("ack").put("cursor",cursor)).getLong("ack")==cursor)
    }
    private fun pull(rows:JSONObject,from:Long):Long {
        var cursor=from
        do {
            val page=api.call(deviceRequest("pull").put("after",cursor))
            val head=page.getLong("head")
            val next=page.getLong("cursor")
            require(next in cursor..head)
            val values=page.getJSONArray("rows")
            require(values.length()<=256)
            for(row in values.rows()) {
                val kind=row.getString("kind")
                require(kind in setOf("board","node","document","edge"))
                val key=kind+":"+deviceId(row.uid)
                if(kind=="board" || kind=="document")require(row.uid==board)
                val rev=row.getLong("rev")
                require(rev>cursor && rev<=next)
                if(!row.getBoolean("deleted"))row.getJSONObject("data")
                rows.put(key,row)
                cursor=rev
            }
            require(cursor==next && (cursor==head || values.length()>0))
        } while(cursor<head)
        return cursor
    }

    private fun freeze(local:JSONObject):JSONObject? {
        val changes=projection.changes(local)
        if(changes.isEmpty())return null
        val batches=JSONArray()
        var batch=JSONArray()
        var size=0
        for(c in changes) {
            val bytes=c.toString().toByteArray().size+1
            require(bytes<8000000)
            if(batch.length()==256 || bytes+size>8000000) {
                batches.put(batch);batch=JSONArray();size=0
            }
            batch.put(c);size+=bytes
        }
        batches.put(batch)
        return JSONObject().put("batches",batches).put("at",0).put("snapshot",local.copyJson())
            .put("conflicts",JSONArray())
    }

    internal fun prepareAdditions(joint:JSONObject) {
        val flight=freeze(joint) ?: return
        val batches=flight.getJSONArray("batches")
        for(i in 0 until batches.length())for(c in batches.getJSONArray(i).rows()) {
            if(c.getString("kind") !in setOf("node","edge") || c.getLong("base")!=0L ||
                c.has("delete") || !c.has("set"))throw DeviceError("首次合并包含非新增操作，已停止，请重新核对")
        }
        link.put("flight",flight)
    }

    /** The user has chosen to read this target. No push, ACK or local commit here.
     * A previously accepted grant may already have nonzero seq and ack. */
    internal fun preview(offer:JSONObject):JSONObject {
        require(offer.uid==board && offer.getString("grant")==grant && offer.getBoolean("available"))
        if(!offer.getBoolean("accepted"))api.call(deviceRequest("accept")).getLong("head")
        val rows=JSONObject()
        val end=pull(rows,0)
        require(end>=offer.getLong("ack"))
        link.put("rows",rows).put("cursor",end).put("seq",offer.getLong("seq"))
        val snapshot=projection.readBoard()
        Backup.checkBoards(JSONArray().put(snapshot))
        link.put("base",snapshot.copyJson())
        return snapshot
    }

    fun exchange(offer:JSONObject,local:JSONObject?,checkpoint:(JSONObject)->Unit):SyncResult? {
        require(offer.uid==board && offer.getString("grant")==grant && offer.getBoolean("available"))
        if(!offer.getBoolean("accepted")) {
            require(local==null && !link.has("base") && link.getLong("seq")==0L)
            api.call(deviceRequest("accept")).getLong("head")
        }
        require((local==null)==!link.has("base"))
        val retry=link.optJSONObject("flight")
        val seq=link.getLong("seq")
        require(offer.getLong("seq")==seq || (retry!=null && offer.getLong("seq")==seq+1))
        val acknowledged=offer.getLong("ack")
        require(acknowledged<=maxOf(link.getLong("cursor"),link.optLong("resumeAck")))
        val flight=retry ?: local?.let { freeze(it) }
        if(flight!=null && retry==null) {
            link.put("flight",flight)
            checkpoint(link)
        }
        // Stage all remote rows without advancing the saved baseline. An interrupted
        // push is replayed before any downloads, with exactly the saved batch.
        val rows=link.obj("rows").copyJson()
        val initial=link.getLong("cursor")
        var cursor=initial
        if(retry==null)cursor=pull(rows,cursor)
        if(flight!=null) {
            val batches=flight.getJSONArray("batches")
            for(i in flight.getInt("at") until batches.length()) {
                val changes=batches.getJSONArray(i)
                val hashes=linkedSetOf<String>()
                for(c in changes.rows()) {
                    val fields=c.optJSONObject("set") ?: continue
                    fields.optJSONObject("body")?.let { hashes.add(it.getString("sha256")) }
                    for(d in fields.optJSONArray("docs")?.rows().orEmpty())if(d.has("sha256"))hashes.add(d.getString("sha256"))
                }
                for(h in hashes)files.upload(h,api)
                val next=link.getLong("seq")+1
                val receipt=api.call(deviceRequest("push").put("seq",next).put("changes",changes))
                require(receipt.getLong("seq")==next)
                for(id in receipt.getJSONArray("conflicts").strings())flight.getJSONArray("conflicts").put(deviceId(id))
                link.put("seq",next)
                flight.put("at",i+1)
                checkpoint(link)
            }
            cursor=pull(rows,cursor)
        }
        if(local!=null && cursor==initial && flight==null)return null
        val oldRows=link.getJSONObject("rows")
        link.put("rows",rows).put("cursor",cursor)
        if(local!=null && link.has("localTitle"))link.put("localTitle",local.title)
        val merged=projection.readBoard()
        // Preserve automatic collision avoidance for unchanged phone positions.
        // A different coordinate from the Mac is a deliberate manual anchor.
        merged.restoreFlow(flight?.optJSONObject("snapshot") ?: link.optJSONObject("base"))
        link.put("base",merged.copyJson())
        val conflicts=flight?.getJSONArray("conflicts")?.strings().orEmpty()
        val sent=flight?.getJSONObject("snapshot")
        if(conflicts.isNotEmpty()) {
            link.put("conflictIds",JSONArray(conflicts))
            link.put("conflictTime",System.currentTimeMillis())
        }
        if(local!=null && sent!=null && local.toString()!=sent.toString())
            overlay(sent,local,merged,flight,oldRows)
        else link.remove("carry")
        if(local!=null) {
            val existing=local.entries.associateBy { it.uid }
            for(n in merged.entries) {
                val p=existing[n.uid] ?: continue
                n.put("rev",p.getLong("rev"))
                if(n.toString()!=p.toString())n.bump()
            }
            merged.put("rev",local.getLong("rev")+1)
        }
        val baseline=link.getJSONObject("base")
        val actual=merged.entries.associateBy { it.uid }
        for(n in baseline.entries) {
            val match=actual[n.uid] ?: continue
            val aligned=n.copyJson().put("rev",match.getLong("rev"))
            if(aligned.toString()==match.toString())n.put("rev",match.getLong("rev"))
        }
        link.remove("flight")
        link.remove("resumeAck")
        Backup.checkBoards(JSONArray().put(merged))
        return SyncResult(merged,conflicts,if(conflicts.isEmpty())null else sent)
    }

    /** Edits made after a lost reply stay local. Keep the previous base for
     * objects outside the acknowledged batch, even if Mac has changed them. */
    private fun overlay(sent:JSONObject,current:JSONObject,next:JSONObject,flight:JSONObject,oldRows:JSONObject) {
        val then=sent.entries.associateBy { it.uid }
        val now=current.entries.associateBy { it.uid }
        val applied=next.entries.associateBy { it.uid }.toMutableMap()
        val keys=link.obj("ids")
        val reverse=keys.keys().asSequence().associateBy { keys.getString(it) }
        val submitted=hashSetOf<String>()
        val batches=flight.getJSONArray("batches")
        for(i in 0 until batches.length())for(c in batches.getJSONArray(i).rows())submitted.add(c.getString("kind")+":"+c.uid)
        val carry=JSONObject()
        for(id in then.keys+now.keys) {
            val before=then[id]
            val after=now[id]
            if(before?.toString()==after?.toString()) continue
            val key=if(next.docBoard)"document:$board" else "node:"+(reverse[id] ?: id)
            if(key !in submitted || flight.getJSONArray("conflicts").length()>0)
                carry.put(key,oldRows.optJSONObject(key)?.getLong("rev") ?: 0)
            if(after==null)applied.remove(id)
            else applied[id]=after.copyJson()
        }
        link.put("carry",carry)
        if(sent.entries.map { it.uid }!=current.entries.map { it.uid })
            next.put("items",JSONArray((now.keys+applied.keys).mapNotNull { applied[it] }))
        else next.put("items",JSONArray(applied.values.toList()))
        for(n in next.entries)if(n.parentId !in applied)n.remove("parent")
        if(!sent.duplicateValue("connections",current))next.put("connections",current.optJSONArray("connections") ?: JSONArray())
    }
}

internal fun JSONObject.restoreFlow(prior:JSONObject?) {
    val before=prior?.entries?.associateBy { it.uid } ?: return
    for(n in entries) {
        val old=before[n.uid] ?: continue
        if(!old.optBoolean("pinned") && old.spot==n.spot)n.remove("pinned")
    }
}
