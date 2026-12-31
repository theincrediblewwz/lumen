package ink.pocket.notes

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import java.util.UUID
import org.json.JSONObject

enum class Repeat(val label:String) { ONCE("一次"), DAILY("每天"), WEEKLY("每周"), YEARLY("每年") }

/** A calendar rule in device local time. Keep the origin for leap days and DST. */
data class Event(val title:String,val day:LocalDate,val minute:Int,val repeat:Repeat,
    val record:String="",val row:String="",val id:String=UUID.randomUUID().toString(),
    val trigger:Long=0,val paused:Boolean=false,val status:String="") {
    init { require(minute in 0..1439) }
    fun next(now:Long,zone:ZoneId=ZoneId.systemDefault()):Long? {
        val today=Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        var index=when(repeat) {
            Repeat.ONCE->0L
            Repeat.DAILY->ChronoUnit.DAYS.between(day,today)
            Repeat.WEEKLY->ChronoUnit.WEEKS.between(day,today)
            Repeat.YEARLY->(today.year-day.year).toLong()
        }.coerceAtLeast(0)
        while(true) {
            val d=when(repeat) {
                Repeat.ONCE->day
                Repeat.DAILY->day.plusDays(index)
                Repeat.WEEKLY->day.plusWeeks(index)
                Repeat.YEARLY->day.plusYears(index)
            }
            val time=d.atTime(minute/60,minute%60).atZone(zone).toInstant().toEpochMilli()
            if(time>now) return time
            if(repeat==Repeat.ONCE) return null
            index++
        }
    }
    val active get()=!paused && status.isEmpty() && trigger>0
    fun whenText():String {
        val local=Instant.ofEpochMilli(trigger).atZone(ZoneId.systemDefault())
        val label=when(local.toLocalDate()) {
            LocalDate.now()->"今天"
            LocalDate.now().plusDays(1)->"明天"
            else->local.format(DateTimeFormatter.ofPattern("yyyy年M月d日",Locale.CHINA))
        }
        return "$label "+local.format(DateTimeFormatter.ofPattern("HH:mm",Locale.CHINA))
    }
    fun json()=JSONObject().put("id",id).put("title",title).put("day",day.toString())
        .put("minute",minute).put("repeat",repeat.name).put("record",record).put("row",row)
        .put("trigger",trigger).put("paused",paused).put("status",status)
    fun reconcile(n:JSONObject?,deleted:Boolean):Event? {
        if(record.isEmpty()) return this
        if(n==null) return if(deleted) copy(paused=true) else null
        if(row.isEmpty()) return copy(paused=n.task && n.done)
        val item=n.listRows().firstOrNull { it.id==row } ?: return null
        return copy(paused=item.done)
    }
    companion object {
        fun read(o:JSONObject)=Event(o.getString("title"),LocalDate.parse(o.getString("day")),
            o.getInt("minute"),Repeat.valueOf(o.getString("repeat")),o.getString("record"),
            o.getString("row"),o.getString("id"),o.getLong("trigger"),o.getBoolean("paused"),o.getString("status"))
    }
}
