package ink.pocket.notes

import android.Manifest
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputFilter
import android.view.Gravity
import android.view.View
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import java.time.*
import java.time.format.DateTimeFormatter
import java.util.Locale
import org.json.JSONObject

/** The editor is deliberately separate from board editing and from sync. */
class ReminderUi(private val host:ComponentActivity,private val locate:(Event)->Unit,
    private val refresh:()->Unit,private val changed:(String)->Unit={}) {
    val alarms=Alarms(host)
    private var sheet:Sheet?=null
    private var settingsOpen=false
    private var pending:String?=null
    private var draft:(()->Event)?=null
    private var showingHub=false
    fun saveUi(out:Bundle) {
        if(sheet?.isShowing!=true) return
        out.putBoolean("eventHub",showingHub)
        draft?.invoke()?.let { out.putString("editingEvent",it.json().toString()) }
    }
    fun restoreUi(state:Bundle) {
        val d=state.getString("editingEvent")?.let { runCatching { Event.read(JSONObject(it)) }.getOrNull() }
        if(d!=null) edit(alarms.get(d.id),draftValue=d)
        else if(state.getBoolean("eventHub")) hub()
    }
    fun close() { sheet?.dismiss();sheet=null;draft=null }
    private val permission=host.registerForActivityResult(RequestPermission()) { granted->
        val id=pending
        pending=null
        if(granted) {
            alarms.restore()
            tell(if(alarms.exact)"已开启通知" else "通知已开启，未授权准点时可能延迟")
        }
        if(id!=null || !granted) hub()
    }
    private fun tell(text:String)=Toast.makeText(host,text,Toast.LENGTH_LONG).show()
    private fun settings(intent:Intent) {
        settingsOpen=true
        runCatching { host.startActivity(intent) }.onFailure {
            settingsOpen=false
            tell("请在系统设置中打开随手记的对应权限")
        }
    }
    private fun notificationAccess() {
        alarms.createChannel()
        if(Build.VERSION.SDK_INT>=33 &&
            host.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED &&
            !host.getPreferences(0).getBoolean("askedForNotifications",false)) {
            host.getPreferences(0).edit().putBoolean("askedForNotifications",true).apply()
            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else if(Build.VERSION.SDK_INT>=26) {
            settings(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,host.packageName))
        } else settings(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+host.packageName)))
    }
    fun resumed() {
        if(settingsOpen) { settingsOpen=false;hub() }
    }
    fun fromNotification(id:String) {
        val e=alarms.get(id) ?: return
        if(e.record.isNotEmpty() && !e.paused) { close();locate(e) } else edit(e)
    }
    private fun present(next:Sheet) {
        sheet?.dismiss()
        showingHub=false
        draft=null
        sheet=next
        next.setOnDismissListener {
            next.body.removeCallbacks(refreshHub)
            if(sheet===next) { sheet=null;draft=null;showingHub=false }
        }
        next.show()
    }
    fun summary():String {
        val events=alarms.events()
        val active=events.firstOrNull { it.active }
        return when {
            active==null -> "生日、日程与待办"
            !alarms.allowed -> "通知未开启 · 点此设置"
            else -> "下次 "+active.whenText()
        }
    }
    private val refreshHub=Runnable {
        if(showingHub && sheet?.isShowing==true && !host.isFinishing && !host.isDestroyed) {
            alarms.restore()
            hub()
        }
    }
    fun hub() {
        val events=alarms.events()
        val footer=host.panel().apply { pad(16,10) }
        val panel=Sheet(host,"我的提醒",footer)
        footer.addView(host.pill("＋  新建提醒") { edit() })
        with(panel) {
            if(events.isEmpty()) {
                explain("单独记下生日和日程，也可以长按记录，为待办或清单中的一项设置提醒。")
            } else {
                val next=events.firstOrNull { it.active }
                val upcoming=events.filter { it.active }
                val history=events.filterNot { it.active }
                if(next!=null) {
                    val card=host.panel().apply {
                        pad(16,14)
                        val top=host.panel(true)
                        top.cell(host.icon(if(next.repeat==Repeat.YEARLY)Mark.Calendar else Mark.Bell,green,18),22)
                        top.gap(6)
                        val label=if(next.repeat==Repeat.ONCE)"即将提醒" else "即将提醒  ·  "+next.repeat.label
                        top.addView(host.txt(label,14,green,true),stretch())
                        top.cell(host.icon(Mark.Next,green,16),22)
                        addView(top)
                        gap(5)
                        addView(host.txt(next.whenText(),21,green,true))
                        addView(host.txt(next.title,17,ink).apply { if(android.os.Build.VERSION.SDK_INT>=29) breakStrategy=android.graphics.text.LineBreaker.BREAK_STRATEGY_BALANCED })
                        touch(mint,20) { edit(next) }
                    }
                    body.addView(card)
                    body.gap(6)
                }
                if(!alarms.allowed) item(Mark.Bell,"开启系统通知","提醒已保存，开启通知后才会显示") { notificationAccess() }
                else if(!alarms.exact && Build.VERSION.SDK_INT>=31) item(Mark.Clock,"允许准点提醒","当前为普通提醒，系统可能延迟") {
                    settings(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,Uri.parse("package:"+host.packageName)))
                }
                for(e in upcoming.drop(1)) item(if(e.repeat==Repeat.YEARLY)Mark.Calendar else Mark.Bell,
                    e.title,e.whenText()+"  ·  "+e.repeat.label) { edit(e) }
                if(history.isNotEmpty()) explain("已结束或暂停")
                for(e in history) item(Mark.Clock,e.title,
                    (if(e.paused)"已暂停" else e.status)+"  ·  "+e.whenText()) { edit(e) }
            }
            explain("提醒仅存于本机，按当地时间触发。")
        }
        present(panel)
        showingHub=true
        events.firstOrNull { it.active }?.let { e->
            panel.body.postDelayed(refreshHub,maxOf(1000L,e.trigger-System.currentTimeMillis()+500))
        }
    }
    fun forRecord(n:JSONObject,selected:Event?=null) {
        if(selected!=null) {
            val latest=alarms.get(selected.id)
            if(latest!=null) { edit(latest);return }
        }
        val events=alarms.events().filter { it.record==n.uid }
        if(!n.hasList) {
            if(n.task && n.done) { tell("此待办已完成，取消完成后可设置提醒");return }
            edit(events.firstOrNull(),n)
            return
        }
        val panel=Sheet(host,"提醒哪一项？")
        panel.item(Mark.Checklist,"整张清单",n.caption) { edit(events.find { it.row.isEmpty() },n) }
        for(line in n.listRows().filterNot { it.done }) {
            val alarm=events.find { it.row==line.id }
            panel.item(Mark.Circle,line.body,alarm?.whenText() ?: line.time) { edit(alarm,n,line) }
        }
        present(panel)
    }
    private fun edit(event:Event?=null,n:JSONObject?=null,row:LineItem?=null,draftValue:Event?=null) {
        val soon=LocalDateTime.now().plusMinutes(10).withSecond(0).withNano(0)
        val parsed=row?.time?.let { runCatching { LocalTime.parse(it) }.getOrNull() }
        val start=if(event!=null) Instant.ofEpochMilli(event.trigger).atZone(ZoneId.systemDefault()).toLocalDate() else soon.toLocalDate()
        var day=draftValue?.day ?: if(event?.repeat==Repeat.YEARLY && event.day.monthValue==2 && event.day.dayOfMonth==29)
            event.day else start
        var minutes=draftValue?.minute ?: event?.minute ?: (parsed ?: soon.toLocalTime()).let { it.hour*60+it.minute }
        var repeat=draftValue?.repeat ?: event?.repeat ?: Repeat.ONCE
        val seed=draftValue ?: event
        val id=seed?.id ?: java.util.UUID.randomUUID().toString()
        val footer=host.panel(true).apply { pad(16,10) }
        val editor=Sheet(host,if(event==null)"新建提醒" else "编辑提醒",footer)
        val title=EditText(host).apply {
            textSize=19f;setTextColor(ink);setHintTextColor(muted)
            setTypeface(typeface,Typeface.BOLD)
            hint="要记得什么？"
            filters=arrayOf(InputFilter.LengthFilter(160))
            background=host.round(paper,16)
            pad(12,9)
            minHeight=host.dp(52)
            maxLines=3
            if(android.os.Build.VERSION.SDK_INT>=29) breakStrategy=android.graphics.text.LineBreaker.BREAK_STRATEGY_BALANCED
            setText(seed?.title ?: row?.body ?: n?.display.orEmpty())
        }
        val date=host.txt("",16,green,true).apply {
            gravity=Gravity.CENTER;minHeight=host.dp(78)
        }
        val time=host.txt("",29,green,true).apply {
            gravity=Gravity.CENTER;minHeight=host.dp(78)
            if(Build.VERSION.SDK_INT>=26) setAutoSizeTextTypeUniformWithConfiguration(16,29,1,android.util.TypedValue.COMPLEX_UNIT_SP)
        }
        val hint=host.txt("",14,muted).apply { pad(9,10) }
        val labels=Repeat.values().map { kind->host.txt(kind.label,15,green,true).apply {
            gravity=Gravity.CENTER;minimumHeight=host.dp(48)
        } }
        fun value()=Event(title.text.toString().trim(),day,minutes,repeat,
            seed?.record ?: n?.uid.orEmpty(),seed?.row ?: row?.id.orEmpty(),
            id,paused=event?.paused==true)
        fun update() {
            date.text=day.format(DateTimeFormatter.ofPattern("M月d日\nyyyy年 EEE",Locale.CHINA))
            date.contentDescription="选择日期，"+date.text
            time.text=String.format(Locale.US,"%02d:%02d",minutes/60,minutes%60)
            time.contentDescription="选择时间，"+time.text
            for((i,label) in labels.withIndex()) {
                val selected=i==repeat.ordinal
                label.isSelected=selected
                label.setTextColor(if(selected)white else green)
                label.touch(if(selected)green else android.graphics.Color.TRANSPARENT,24) {
                    repeat=Repeat.values()[i]
                    update()
                    hint.appear(3)
                }
            }
            val next=value().next(System.currentTimeMillis())
            hint.text=when {
                event?.paused==true -> "关联内容已完成或在回收站中，提醒已暂停。"
                next==null && event!=null && event.status.isNotEmpty() ->
                    event.status+"  ·  "+event.whenText()+"\n选择新时间可再次提醒。"
                next==null -> "请选择未来的日期和时间"
                else -> "下次提醒   "+value().copy(trigger=next).whenText()+
                    when {
                        repeat!=Repeat.YEARLY -> ""
                        day.monthValue==2 && day.dayOfMonth==29 -> "\n非闰年将在 2 月 28 日提醒。"
                        else -> "\n每年同一天，适合生日和纪念日。"
                    }
            }
        }
        date.touch(mint,18) {
            DatePickerDialog(host,{ _,year,month,d->day=LocalDate.of(year,month+1,d);update() },
                day.year,day.monthValue-1,day.dayOfMonth).show()
        }
        time.touch(mint,18) {
            TimePickerDialog(host,{ _,h,m->minutes=h*60+m;update() },minutes/60,minutes%60,true).show()
        }
        val panel=editor.body
        panel.addView(title)
        panel.gap(8)
        panel.addView(host.panel(true).apply {
            isBaselineAligned=false
            addView(date,LinearLayout.LayoutParams(0,-2,1.28f));gap(8);addView(time,stretch(-1))
        })
        panel.gap(15)
        panel.addView(host.panel(true).apply {
            background=host.round(paper,27);pad(3)
            for(label in labels) addView(label,stretch())
        })
        panel.addView(hint)
        if(!alarms.allowed) editor.explain("开启系统通知后，提醒才会显示。")
        else if(!alarms.exact) editor.explain("普通提醒可能延迟，可在「我的提醒」允许准点提醒。")
        if(event!=null) {
            if(event.record.isNotEmpty() && !event.paused) editor.item(Mark.Note,"打开原记录") { locate(event) }
            footer.cell(host.action(Mark.Trash,"删除提醒",danger,20) {
                Sheet(host,"删除这条提醒？").apply {
                    explain("关联的记录和清单会保留。")
                    destructive("删除提醒") { alarms.remove(event);changed(event.record);refresh();hub() }
                }.show()
            })
            footer.gap(8)
        }
        footer.addView(host.pill("保存提醒") {
            val reminder=value()
            val due=reminder.next(System.currentTimeMillis())
            when {
                reminder.title.isBlank() -> { title.error="请填写提醒内容";title.requestFocus() }
                due==null -> { update();tell("请选择未来的时间") }
                else -> {
                    val saved=reminder.copy(trigger=due)
                    runCatching { alarms.save(saved) }.onFailure {
                        tell("系统未能安排提醒，请检查闹钟权限和系统限制")
                        return@pill
                    }
                    editor.dismiss()
                    changed(saved.record)
                    refresh()
                    if(!alarms.allowed) {
                        if(Build.VERSION.SDK_INT>=33 && !host.getPreferences(0).getBoolean("askedForNotifications",false)) {
                            pending=saved.id
                            notificationAccess()
                        } else hub()
                    } else {
                        tell(if(saved.paused)"提醒已暂停" else "已保存 · "+saved.whenText())
                        if(!alarms.exact) hub()
                    }
                }
            }
        },stretch())
        update()
        present(editor)
        draft={ value().copy(title=title.text.toString()) }
    }
}

fun android.content.Context.eventLabel(event:Event,click:()->Unit)=panel(true).apply {
    minimumHeight=dp(48)
    pad(10,4)
    cell(icon(Mark.Bell,green,17),20)
    gap(6)
    val repeat=if(event.repeat==Repeat.ONCE)"" else "  ·  "+event.repeat.label
    addView(txt(event.whenText()+repeat,14,green,true),stretch())
    contentDescription="编辑提醒，"+event.title+"，"+event.whenText()+repeat
    touch(mint,17,click)
}
