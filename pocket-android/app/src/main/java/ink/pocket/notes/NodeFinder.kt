package ink.pocket.notes

import android.app.Activity
import android.graphics.Color
import android.text.InputType
import android.widget.EditText
import androidx.core.widget.doAfterTextChanged
import org.json.JSONObject

/** Search across the whole board. Results hold IDs, never list offsets. */
internal class NodeFinder(host:Activity,board:JSONObject,fit:(()->Unit)?,locate:(String)->Unit) {
    private val view=Sheet(host,"定位节点")
    init {
        val index=board.entries.associateBy { it.uid }
        val query=EditText(host).apply {
            background=host.round(paper,15);pad(14,9)
            setSingleLine()
            inputType=InputType.TYPE_CLASS_TEXT
            setTextColor(ink);setHintTextColor(muted)
            textSize=16f;minHeight=host.dp(48);hint="搜索记录、待办和清单"
        }
        view.body.addView(query)
        view.body.gap(6)
        val start=view.body.childCount
        val rows=index.values.map { n->
            val list=if(n.hasList)n.listRows().joinToString(" ") { it.body } else ""
            val label=n.caption.ifBlank { list.ifBlank { n.display } }
            Triple(n,label,label+" "+list+" "+n.look().label+" "+n.documents.joinToString(" ") { it.title })
        }
        fun fill(term:String,limit:Int=22) {
            val body=view.body
            while(body.childCount>start)body.removeViewAt(start)
            if(term.isBlank() && fit!=null)view.item(Mark.Fit,"查看全部") { fit() }
            val hits=rows.asSequence().filter { term.isBlank() || it.third.contains(term,true) }.take(limit+1).toList()
            if(hits.isEmpty())view.explain("没有匹配的节点")
            for((n,label,_) in hits.take(limit)) {
                val parent=index[n.parentId]?.display.orEmpty()
                val row=host.panel(true).apply {
                    pad(9,8);minimumHeight=host.dp(56)
                    cell(host.icon(when { n.hasList->Mark.Checklist;n.task->Mark.Task;n.photoKeys.isNotEmpty()->Mark.Photo;else->Mark.Note },green,20),30)
                    gap(10)
                    val text=host.panel()
                    text.addView(host.txt(label,16,ink,true).apply { maxLines=2;ellipsize=android.text.TextUtils.TruncateAt.END })
                    if(parent.isNotEmpty())text.addView(host.txt("位于 "+parent,13,muted).short())
                    addView(text,stretch())
                    cell(host.icon(Mark.Locate,green,18),32,48)
                    touch(Color.TRANSPARENT,16) { view.dismiss();locate(n.uid) }
                }
                body.addView(row)
            }
            if(hits.size>limit)body.addView(host.pill("显示更多",false) { fill(term,limit+22) })
        }
        query.doAfterTextChanged { fill(it.toString().trim()) }
        fill("")
    }
    fun show()=view.show()
}
