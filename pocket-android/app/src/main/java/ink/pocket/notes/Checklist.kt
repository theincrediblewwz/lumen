package ink.pocket.notes

import android.app.Activity
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.text.InputType
import android.view.*
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.*
import androidx.core.widget.doAfterTextChanged
import org.json.JSONObject

fun android.content.Context.linesPanel(rows:List<LineItem>,events:List<Event>?,
    edit:(Event)->Unit,toggle:(String)->Unit)=panel().apply {
    val alarms=events?.associateBy { it.row }
    val done=rows.count { it.done }
    val track=panel(true)
    track.addView(ProgressBar(context,null,android.R.attr.progressBarStyleHorizontal).apply {
        progressTintList=ColorStateList.valueOf(green)
        progressBackgroundTintList=ColorStateList.valueOf(line)
        max=rows.size
        progress=done
        importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO
    },stretch(dp(5)))
    track.gap(12)
    track.addView(txt("$done / ${rows.size}",13,green,true))
    addView(track)
    for(item in rows) {
        val row=panel(true)
        row.tag=item.id
        row.minimumHeight=dp(50)
        row.pad(0,5)
        val tick=icon(if(item.done)Mark.Check else Mark.Circle,if(item.done)white else green,if(item.done)16 else 23)
        if(item.done) tick.background=round(green,13)
        row.cell(tick,24)
        row.gap(11)
        val label=panel()
        label.addView(txt(item.body,17,if(item.done)muted else ink).apply {
            if(android.os.Build.VERSION.SDK_INT>=29) breakStrategy=android.graphics.text.LineBreaker.BREAK_STRATEGY_BALANCED
            paint.isStrikeThruText=item.done
            setLineSpacing(dp(3).toFloat(),1f)
        })
        val detail=listOf(item.time,item.note).filter { it.isNotBlank() }.joinToString("  ·  ")
        if(detail.isNotEmpty()) label.addView(txt(detail,14,muted))
        row.addView(label,stretch())
        row.contentDescription=(if(item.done)"取消完成" else "完成")+" · "+item.body+
            (if(detail.isEmpty())"" else "，$detail")
        row.touch { toggle(item.id) }
        addView(row)
        alarms?.get(item.id)?.let { e->
            addView(eventLabel(e) { edit(e) },LinearLayout.LayoutParams(-1,-2).apply {
                marginStart=dp(33)
                bottomMargin=dp(4)
            })
        }
    }
}

class ListEditor(private val host:Activity,private val draft:Draft,title:String,private val source:JSONObject?,
    private val keep:(Draft,String,Boolean)->Unit,private val submit:(Draft,String)->Boolean,
    private val remove:(()->Unit)?,private val finish:()->Unit) {
    private val footer=host.panel(true).apply { pad(16,10) }
    private val sheet=Sheet(host,if(source==null)"新建清单" else "编辑清单",footer)
    private val name=field("清单标题",title,20).apply { setTypeface(typeface,Typeface.BOLD) }
    private val stack=host.panel()
    private val inputs=mutableListOf<Line>()
    private var finished=false
    private val saveLater=Runnable { checkpoint() }
    private fun schedule() {
        stack.removeCallbacks(saveLater)
        stack.postDelayed(saveLater,650)
    }
    private fun field(label:String,value:String,sp:Int=17)=EditText(host).apply {
        background=null
        textSize=sp.toFloat()
        setTextColor(ink)
        setHintTextColor(muted)
        hint=label
        minHeight=host.dp(48)
        pad(6,5)
        inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        imeOptions=EditorInfo.IME_FLAG_NO_EXTRACT_UI
        setText(value)
        doAfterTextChanged { schedule() }
    }
    private fun focus(v:EditText) {
        v.requestFocus()
        v.setSelection(v.length())
        v.postDelayed({ if(sheet.isShowing && v.hasFocus())
            host.getSystemService(InputMethodManager::class.java).showSoftInput(v,0) },115)
    }
    private inner class Line(val data:LineItem) {
        val root=host.panel()
        val text=field("事项",data.body)
        val time=field("时间（可选）",data.time,15)
        val note=field("备注（可选）",data.note,15)
        var done=data.done
        val tick=host.icon(Mark.Circle,green,22)
        fun state()=data.copy(body=text.text.toString(),time=time.text.toString(),note=note.text.toString(),done=done)
        fun refresh() {
            tick.mark=if(done)Mark.Check else Mark.Circle
            tick.contentDescription=if(done)"取消完成此项" else "完成此项"
            tick.background=host.round(if(done)mint else android.graphics.Color.TRANSPARENT,24)
            tick.invalidate()
            text.paint.isStrikeThruText=done
            text.setTextColor(if(done)muted else ink)
            text.invalidate()
        }
        init {
            val row=host.panel(true)
            tick.setOnClickListener { done=!done;refresh();schedule() }
            refresh()
            row.cell(tick)
            val fields=host.panel()
            fields.addView(text)
            val detail=host.txt("",14,muted).apply { pad(6,3) }
            fun summarize() {
                detail.text=listOf(time.text.toString(),note.text.toString()).filter { it.isNotBlank() }.joinToString("  ·  ")
                detail.visibility=if(detail.text.isBlank()) View.GONE else View.VISIBLE
            }
            summarize()
            fields.addView(detail)
            row.addView(fields,stretch())
            val extra=host.panel()
            extra.background=host.round(paper,15)
            extra.pad(10,3)
            extra.addView(time)
            extra.addView(note)
            extra.addView(host.txt("移除此项",14,danger,true).apply {
                gravity=Gravity.CENTER;minHeight=host.dp(48)
                touch {
                    stack.removeView(root)
                    inputs.remove(this@Line)
                    if(inputs.isEmpty()) add(LineItem(),true)
                    schedule()
                }
            })
            extra.visibility=View.GONE
            row.cell(host.action(Mark.More,"时间、备注与移除",muted,20) {
                val open=extra.visibility!=View.VISIBLE
                extra.visibility=if(open) View.VISIBLE else View.GONE
                if(open) { detail.visibility=View.GONE;extra.appear(5);focus(time) } else summarize()
            })
            root.addView(row)
            root.addView(extra)
            root.addView(View(host).apply { setBackgroundColor(line) },-1,1)
        }
    }
    private fun add(row:LineItem,focus:Boolean) {
        if(inputs.size>=256) { Toast.makeText(host,"一份清单最多 256 项",Toast.LENGTH_SHORT).show();return }
        val ui=Line(row)
        inputs.add(ui)
        stack.addView(ui.root)
        if(focus) { ui.root.appear(6);focus(ui.text) }
    }
    fun checkpoint() {
        stack.removeCallbacks(saveLater)
        if(finished) return
        val rows=inputs.map { it.state() }
        val text=name.text.toString()
        val dirty=if(source==null) text.isNotBlank() || rows.any { !it.empty }
            else text!=source.caption || rows.filterNot { it.empty }!=source.listRows()
        keep(draft.copy(lines=rows),text,dirty)
    }
    private fun close() {
        finished=true
        stack.removeCallbacks(saveLater)
        sheet.dismiss()
    }
    fun show() {
        val body=sheet.body
        body.addView(name)
        body.addView(stack)
        draft.lines.orEmpty().ifEmpty { listOf(LineItem()) }.forEach { add(it,false) }
        footer.addView(host.txt("＋ 添加事项",16,green,true).apply {
            minHeight=host.dp(48);pad(9,3)
            gravity=Gravity.CENTER
            touch(mint,24) { add(LineItem(),true) }
        },stretch())
        footer.gap(9)
        footer.addView(host.pill("保存清单") {
            val rows=inputs.map { it.state() }.filterNot { it.empty }
            val title=name.text.toString().trim().ifEmpty { "清单" }
            val invalid=inputs.firstOrNull { !it.state().empty && it.text.text.isBlank() }
            when {
                invalid!=null -> { invalid.text.error="请填写事项";focus(invalid.text) }
                rows.isEmpty() -> { inputs.first().text.error="请至少填写一项";focus(inputs.first().text) }
                rows.any { r->listOf(r.body,r.time,r.note).any { it.toByteArray().size>8192 } } ||
                    rows.listData().toString().toByteArray().size>262144 ->
                    Toast.makeText(host,"清单过长，请缩短内容或拆分为多份",Toast.LENGTH_LONG).show()
                submit(draft.copy(lines=rows),title) -> close()
            }
        },stretch())
        val actions=host.panel(true)
        actions.addView(host.txt("放弃修改",14,muted).apply {
            gravity=Gravity.CENTER;minHeight=host.dp(48)
            touch {
                Sheet(host,"放弃这次修改？").apply {
                    explain("已经保存的记录不受影响。")
                    destructive("放弃修改") { keep(draft,"",false);close() }
                }.show()
            }
        },stretch())
        if(remove!=null) actions.addView(host.txt("删除清单",14,danger).apply {
            gravity=Gravity.CENTER;minHeight=host.dp(48)
            touch { checkpoint();close();remove.invoke() }
        },stretch())
        body.addView(actions)
        sheet.setOnDismissListener { checkpoint();finish() }
        sheet.show()
        if(source==null && name.text.isBlank()) focus(name)
    }
}
