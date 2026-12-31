package ink.pocket.notes

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import org.json.JSONObject

/** Only the app's private reminders are loaded when the system wakes a receiver. */
class Alarms(context:Context) {
    private val ctx=context.applicationContext
    private val db=ctx.getSharedPreferences("events",Context.MODE_PRIVATE)
    private val manager=ctx.getSystemService(AlarmManager::class.java)
    private val notifications=ctx.getSystemService(NotificationManager::class.java)
    private val channel="events-v1"
    val exact get()=Build.VERSION.SDK_INT<31 || manager.canScheduleExactAlarms()
    val allowed get()=notifications.areNotificationsEnabled() &&
        (Build.VERSION.SDK_INT<33 || ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED) &&
        (Build.VERSION.SDK_INT<26 || notifications.getNotificationChannel(channel)?.importance!=NotificationManager.IMPORTANCE_NONE)
    fun createChannel() {
        if(Build.VERSION.SDK_INT>=26) notifications.createNotificationChannel(
            NotificationChannel(channel,"日程与生日",NotificationManager.IMPORTANCE_HIGH).apply {
                description="随手记的本机事件、待办和清单提醒"
                lockscreenVisibility=Notification.VISIBILITY_PRIVATE
            })
    }
    fun events()=db.all.keys.mapNotNull(::get).sortedWith(compareByDescending<Event>{it.active}.thenBy { it.trigger })
    fun get(id:String):Event?=db.getString(id,null)?.let {
        runCatching { Event.read(JSONObject(it)) }.getOrNull()
    }
    private fun write(e:Event) { db.edit().putString(e.id,e.json().toString()).apply() }
    private fun operation(e:Event):PendingIntent {
        val intent=Intent(ctx,AlarmReceiver::class.java).setAction(ACTION)
            .setData(Uri.parse("pocket://alarm/"+e.id)).putExtra("due",e.trigger)
        return PendingIntent.getBroadcast(ctx,0,intent,PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    private fun cancel(e:Event) {
        manager.cancel(operation(e))
        notifications.cancel(e.id,1)
    }
    fun remove(e:Event) {
        db.edit().remove(e.id).apply()
        cancel(e)
    }
    fun save(e:Event) {
        createChannel()
        if(e.active) {
            // Replacing the same PendingIntent keeps one alarm per event. Do not
            // persist an unscheduled edit if Android rejects a new alarm.
            val previous=get(e.id)
            try { schedule(e) } catch(failure:RuntimeException) {
                if(previous?.active==true) operation(previous)
                throw failure
            }
            notifications.cancel(e.id,1)
        } else cancel(e)
        write(e)
    }
    private fun schedule(e:Event) {
        if(!e.active) return
        val intent=operation(e)
        try {
            if(exact) {
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,e.trigger,intent)
                return
            }
        } catch(_:SecurityException) { /* access revoked during scheduling */ }
        manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,e.trigger,intent)
    }
    fun sync(book:Book) {
        val linked=events().filter { it.record.isNotEmpty() }
        if(linked.isEmpty()) return
        val live=book.boards.rows().flatMap { it.entries }.associateBy { it.uid }
        val removed=book.data.optJSONArray("trash")?.rows().orEmpty()
            .flatMap { it.binRows }.mapTo(hashSetOf()) { it.uid }
        for(e in linked) {
            val copy=e.reconcile(live[e.record],e.record in removed)
            when {
                copy==null -> remove(e)
                copy==e -> Unit
                copy.paused -> save(copy)
                else -> {
                    val next=copy.next(System.currentTimeMillis())
                    if(next==null) save(copy.copy(status="已过期"))
                    else rearm(copy.copy(trigger=next,status=""))
                }
            }
        }
    }
    private fun rearm(e:Event) {
        try { schedule(e);write(e) } catch(_:RuntimeException) {
            write(e.copy(status="排期失败，请重新设置"))
        }
    }
    /** Rebuild individual occurrences instead of using repeating intervals across DST. */
    fun restore(clockChanged:Boolean=false) {
        val now=System.currentTimeMillis()
        for(e in events().filter { it.active }) {
            if(clockChanged) {
                val next=e.next(now-60000)
                if(next==null) { cancel(e);write(e.copy(status="已过期"));continue }
                val moved=e.copy(trigger=next)
                if(next<=now) { write(moved);fire(e.id,next) } else rearm(moved)
            } else if(e.trigger<=now) fire(e.id,e.trigger)
            else try { schedule(e) } catch(_:RuntimeException) {
                write(e.copy(status="排期失败，请重新设置"))
            }
        }
    }
    fun fire(id:String,due:Long) {
        val e=get(id) ?: return
        if(!e.active || e.trigger!=due) return
        val now=System.currentTimeMillis()
        if(now<due) { rearm(e);return }
        val posted=now-due<6*3600000L && allowed && post(e)
        val next=e.next(now)
        if(next==null) write(e.copy(status=if(posted)"已提醒" else "未送达"))
        else {
            rearm(e.copy(trigger=next))
        }
    }
    private fun post(e:Event):Boolean {
        createChannel()
        val open=Intent(ctx,Main::class.java).setAction(OPEN).setData(Uri.parse("pocket://event/"+e.id))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pi=PendingIntent.getActivity(ctx,0,open,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notice=NotificationCompat.Builder(ctx,channel).setSmallIcon(R.drawable.ic_alarm)
            .setContentTitle(e.title).setContentText(e.whenText()+"  ·  "+e.repeat.label)
            .setStyle(NotificationCompat.BigTextStyle().bigText(e.title+"\n"+e.whenText()+"  ·  "+e.repeat.label))
            .setCategory(NotificationCompat.CATEGORY_REMINDER).setColor(green)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(pi).setAutoCancel(true).build()
        return try { notifications.notify(e.id,1,notice);true } catch(_:SecurityException) { false }
    }
    companion object {
        const val ACTION="ink.pocket.notes.DELIVER"
        const val OPEN="ink.pocket.notes.OPEN_EVENT"
    }
}
class AlarmReceiver:BroadcastReceiver() {
    override fun onReceive(context:Context,intent:Intent) {
        val alarms=Alarms(context)
        when(intent.action) {
            Alarms.ACTION -> alarms.fire(intent.data?.lastPathSegment ?: return,intent.getLongExtra("due",-1))
            Intent.ACTION_TIMEZONE_CHANGED,Intent.ACTION_TIME_CHANGED -> alarms.restore(true)
            Intent.ACTION_BOOT_COMPLETED,Intent.ACTION_MY_PACKAGE_REPLACED,
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> alarms.restore()
        }
    }
}
