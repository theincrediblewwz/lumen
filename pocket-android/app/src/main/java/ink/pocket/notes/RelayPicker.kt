package ink.pocket.notes

import android.app.Activity
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.*

/** A list with its own scroll position, independent of the board and its viewport. */
internal class RelayPicker(
    private val host:Activity,
    private val tree:RelayTree,
    private val preview:(RelayBatch,()->Unit)->Unit
) {
    private var anchor=-1
    private var offset=0
    private val expanded=mutableSetOf<Int>()

    fun show() {
        val footer=host.panel(true).apply { pad(16,12) }
        val sheet=Sheet(host,"多选快传",footer,scrollBody=false)
        val trail=host.txt("",13,muted).short().apply {pad(5,6)}
        sheet.body.addView(trail)
        sheet.body.gap(6)
        val list=ListView(host).apply {
            divider=ColorDrawable(Color.TRANSPARENT)
            dividerHeight=host.dp(3)
            selector=ColorDrawable(Color.TRANSPARENT)
            isVerticalScrollBarEnabled=true
            itemsCanFocus=true
            isFocusable=true
        }
        sheet.body.addView(list,LinearLayout.LayoutParams(-1,(host.resources.displayMetrics.heightPixels*.53).toInt(),1f))
        var visible=tree.visible()
        lateinit var adapter:BaseAdapter
        lateinit var update:()->Unit
        val clear=host.pill("清空",false) { tree.clear();update() }
        val send=host.pill("预览发送") {
            val batch=runCatching { RelayBatch.from(tree.selection()) }.getOrElse {
                Toast.makeText(host,it.message?:"请选择文字",Toast.LENGTH_LONG).show()
                return@pill
            }
            anchor=visible.getOrElse(list.firstVisiblePosition){-1}
            offset=list.getChildAt(0)?.top?:0
            sheet.dismiss()
            preview(batch,::show)
        }
        footer.addView(clear)
        footer.gap(12)
        footer.addView(send,stretch())
        fun path(position:Int) {
            val i=visible.getOrNull(position)?:return
            var p=tree.rows[i].parent
            val labels=mutableListOf<String>()
            while(p>=0 && labels.size<3) {
                val n=tree.rows[p]
                labels.add(n.item.text.trim().take(16).substringBefore('\n').ifBlank { "图片" })
                p=n.parent
            }
            trail.text=if(labels.isEmpty())"点文字选单条，点「整支」包含子节点" else
                (if(p>=0)"…  ›  " else "")+labels.asReversed().joinToString("   ›   ")
        }
        fun preserveScroll(change:()->Unit) {
            val top=list.firstVisiblePosition
            val key=visible.getOrNull(top)
            val y=list.getChildAt(0)?.top?:0
            change()
            visible=tree.visible()
            update()
            if(key!=null)list.setSelectionFromTop(visible.indexOf(key).coerceAtLeast(0),y)
        }
        adapter=object:BaseAdapter() {
            override fun getCount()=visible.size
            override fun getItem(position:Int)=tree.rows[visible[position]]
            override fun getItemId(position:Int)=visible[position].toLong()
            override fun hasStableIds()=true
            override fun getView(position:Int,convertView:View?,parent:ViewGroup):View {
                val node=getItem(position)
                val i=node.start
                val rank=tree.number(i)
                val total=tree.size(i)
                val picked=tree.selectedCount(i)
                val row=host.panel(true).apply { minimumHeight=host.dp(56) }
                val label=node.item.text.ifBlank { "仅图片 · 不发送" }
                val title=label.take(32).substringBefore('\n')
                if(node.depth>0) {
                    row.gap(minOf(4,node.depth)*17-2)
                    row.addView(View(host).apply {setBackgroundColor(if(picked>0)0xff8abbab.toInt() else line)},host.dp(2),host.dp(30))
                }
                if(node.branch) {
                    val closed=i in tree.folded
                    val arrow=host.action(if(closed)Mark.Next else Mark.Down,(if(closed)"展开 " else "折叠 ")+title,muted,20) {
                        preserveScroll { if(!tree.folded.remove(i))tree.folded.add(i) }
                    }
                    row.cell(arrow,40,48)
                } else row.gap(40)
                val choice=host.panel(true).apply { pad(4,8);minimumHeight=host.dp(52) }
                val rankView=host.txt(if(rank==0)"" else "$rank",if(rank>=100)11 else 14,white,true).apply {
                    gravity=Gravity.CENTER
                    background=host.round(if(rank==0)white else green,14,if(rank>0)green else line)
                }
                if(node.available)choice.cell(rankView,25)
                choice.gap(9)
                val text=host.txt(label,16,if(node.available)ink else muted,node.branch)
                if(i !in expanded)text.short(3)
                if(node.depth>4) {
                    val labels=host.panel()
                    labels.addView(host.txt("第 ${node.depth+1} 层",12,muted))
                    labels.addView(text)
                    choice.addView(labels,stretch())
                } else choice.addView(text,stretch())
                if(node.available) {
                    choice.touch(if(rank>0)mint else Color.TRANSPARENT,14) { tree.toggle(i);update() }
                    choice.isSelected=rank>0
                    choice.setOnLongClickListener {
                        preserveScroll {if(!expanded.remove(i))expanded.add(i)}
                        true
                    }
                }
                row.addView(choice,stretch())
                if(node.branch && total>0) {
                    val all=picked==total
                    val pill=host.txt(when {
                        all->"全选 $total"
                        picked>0->"整支 $picked/$total"
                        else->"整支 $total"
                    },12,if(all)white else green,true).apply {
                        pad(8,4)
                        gravity=Gravity.CENTER
                        contentDescription=(if(all)"取消整支 " else "选择整支 ")+title+"，共 $total 条"
                        touch(if(all)green else mint,13) { tree.toggleBranch(i);update() }
                    }
                    row.gap(4)
                    row.addView(pill,LinearLayout.LayoutParams(-2,host.dp(40)))
                }
                return row
            }
        }
        update={
            val any=tree.count>0
            clear.isEnabled=any;clear.alpha=if(any)1f else .5f
            send.isEnabled=any;send.alpha=if(any)1f else .45f
            send.text="预览发送 · ${tree.count}"
            adapter.notifyDataSetChanged()
            path(list.firstVisiblePosition)
        }
        list.adapter=adapter
        list.setOnScrollListener(object:AbsListView.OnScrollListener {
            override fun onScrollStateChanged(view:AbsListView?,state:Int) {}
            override fun onScroll(view:AbsListView?,first:Int,count:Int,total:Int){path(first)}
        })
        update()
        sheet.show()
        val pos=visible.indexOf(if(anchor<0)tree.focus else anchor)
        if(pos>=0)list.setSelectionFromTop(if(anchor<0)(pos-1).coerceAtLeast(0) else pos,offset)
    }
}

internal fun Sheet.relayText(text:String,outlineCount:Int) {
    if(outlineCount>0)body.addView(host.txt("树形快传 · $outlineCount 条",13,green,true).apply { pad(7,5) })
    val formatted=SpannableString(text)
    if(outlineCount>0) {
        // Style only the prefixes at node boundaries. Keep the raw clipboard text untouched.
        Regex("(?m)^ *(?:[0-9]+\\.|[0-9]+(?:\\.[0-9]+)+) ").findAll(text).forEach {
            formatted.setSpan(ForegroundColorSpan(green),it.range.first,it.range.last+1,Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }
    body.addView(host.txt("",16,ink).apply { this.text=formatted; pad(7,10); setLineSpacing(host.dp(4).toFloat(),1f) })
}
