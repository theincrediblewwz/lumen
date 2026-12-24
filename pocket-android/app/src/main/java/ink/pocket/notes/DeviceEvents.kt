package ink.pocket.notes

import android.content.Context
import java.time.OffsetDateTime
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

private fun Event.mobileRule():JSONObject {
    val zone=ZoneId.systemDefault()
    val time=day.atTime(minute/60,minute%60).atZone(zone)
    return JSONObject().put("at",time.toOffsetDateTime().toString()).put("zone",zone.id)
        .put("repeat",repeat.name.lowercase()).put("title",title).put("row",row)
}
private fun List<Event>.metadata():JSONObject? {
    val rules=sortedBy { it.id }.map { it.mobileRule() }
    val value=rules.firstOrNull()?.copyJson()
    if(rules.size>1)value?.put("rules",JSONArray(rules))
    return value
}
internal fun JSONObject.withBoardAlarms(alarms:Alarms):JSONObject {
    val grouped=alarms.events().groupBy { it.record }
    return copyJson().also { board->
        for(n in board.entries) {
            val value=grouped[n.uid]?.metadata()
            if(value!=null && value.toString().toByteArray().size>8192)throw DeviceError("单条记录的提醒过多，请先精简")
            if(value!=null)n.put("reminder",value)
        }
    }
}
internal fun Book.recordRules(record:String,alarms:Alarms):Boolean {
    if(record.isEmpty())return false
    val b=boards.rows().find { board->board.entries.any { it.uid==record } } ?: return false
    if(activeLink(b.uid)==null || b.docBoard)return false
    val n=b.entries.first { it.uid==record }
    val value=alarms.events().filter { it.record==record }.metadata()
    if(value!=null && value.toString().toByteArray().size>8192)return false
    if(value==null)n.remove("reminder") else n.put("reminder",value)
    n.bump()
    return true
}
internal fun reconcileDeviceEvents(ctx:Context,prior:JSONObject?,next:JSONObject,book:Book) {
    val alarms=Alarms(ctx)
    val old=prior?.entries.orEmpty().associateBy { it.uid }
    val existing=alarms.events().groupBy { it.record }
    for(n in next.entries) {
        val previous=old[n.uid]
        if(previous?.duplicateValue("reminder",n)==true)continue
        val meta=n.optJSONObject("reminder")
        val rules=meta?.optJSONArray("rules")?.rows() ?: listOfNotNull(meta)
        val incoming=runCatching {
            rules.map { r->
                val at=OffsetDateTime.parse(r.getString("at")).atZoneSameInstant(ZoneId.systemDefault())
                Event(r.optString("title",n.display).take(120),at.toLocalDate(),at.hour*60+at.minute,
                    Repeat.valueOf(r.optString("repeat","once").uppercase()),n.uid,r.optString("row",""))
            }
        }.getOrNull() ?: continue // Unknown rules stay in the replica, never inferred as a deletion.
        existing[n.uid].orEmpty().forEach(alarms::remove)
        for(e in incoming) {
            val time=e.next(System.currentTimeMillis())
            val copy=e.copy(trigger=time ?: 0,status=if(time==null)"已过期" else "")
            runCatching { alarms.save(copy) }.onFailure { alarms.save(copy.copy(status="排期失败，请重新设置")) }
        }
    }
    alarms.sync(book)
}
