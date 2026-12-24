package ink.pocket.notes

import android.content.Context
import android.graphics.*
import android.view.*
import android.widget.*
import org.json.JSONObject
import kotlin.math.abs

/** Each level has a real page. Horizontal gestures take over only after directional slop. */
class Outline(
    c:Context, val board:JSONObject, var parentKey:String,
    val edit:(JSONObject)->Unit, val toggle:(JSONObject)->Unit, val remove:(JSONObject)->Unit,
    val changed:(String)->Unit
):FrameLayout(c) {
    private val items=board.entries
    private val byId=items.associateBy { it.uid }
    private val children=items.groupBy { it.parentId }
    private val pages=mutableMapOf<String,Pair<Int,Int>>()
    private var list:ListView?=null
    private var incoming:View?=null
    private var next=""
    private var startX=0f
    private var startY=0f
    private var downId:String?=null
    private var direction=0
    private var vertical=false
    private var settling=false
    private val slop=ViewConfiguration.get(c).scaledTouchSlop
    init {
        if(parentKey !in byId) parentKey=""
        addView(page(parentKey))
        attachList()
    }
    private fun attachList() {
        list=getChildAt(0).findViewWithTag("entries")
    }
    fun remember() = list?.let { it.firstVisiblePosition to (it.getChildAt(0)?.top ?: 0) }
    fun restore(saved:Pair<Int,Int>?) { if(saved!=null) list?.setSelectionFromTop(saved.first,saved.second) }
    fun accent(id:String) {
        val row=list?.findViewWithTag<View>(id) ?: return
        row.scaleX=.97f
        row.scaleY=.97f
        row.alpha=.65f
        row.animate().alpha(1f).scaleX(1f).scaleY(1f).setInterpolator(easing).setDuration(motion(220)).start()
    }
    fun back():Boolean {
        val owner=byId[parentKey] ?: return false
        go(owner.parentId,-1)
        return true
    }
    private fun page(key:String):View {
        val host=context
        val outer=host.panel()
        val owner=byId[key]
        val rows=children[key].orEmpty().asReversed()
        if(owner!=null) {
            val crumb=host.panel(true)
            crumb.cell(host.icon(Mark.Back,green,18),32,44)
            crumb.addView(host.txt(owner.display.lineSequence().first(),16,green,true).short(),stretch())
            crumb.addView(host.txt("${rows.size} 条",13,muted).apply { pad(12,4) })
            crumb.touch(mint,15) { back() }
            crumb.contentDescription="返回上一级，当前为 "+owner.display.take(60)
            outer.addView(crumb,LinearLayout.LayoutParams(-1,-2).apply {
                setMargins(host.dp(17),host.dp(5),host.dp(17),host.dp(6))
            })
        }
        if(rows.isEmpty()) {
            outer.addView(host.empty(owner!=null),LinearLayout.LayoutParams(-1,0,1f))
        } else {
            val feed=ListView(host).apply {
                tag="entries"
                divider=android.graphics.drawable.ColorDrawable(Color.TRANSPARENT)
                dividerHeight=host.dp(10)
                clipToPadding=false
                pad(17,8)
                isVerticalScrollBarEnabled=false
                setSelector(android.graphics.drawable.ColorDrawable(Color.TRANSPARENT))
                adapter=object:BaseAdapter() {
                    override fun getCount()=rows.size
                    override fun getItem(i:Int)=rows[i]
                    override fun getItemId(i:Int)=i.toLong()
                    override fun getView(i:Int,reuse:View?,group:ViewGroup):View {
                        val n=rows[i]
                        val row=(reuse as? EntryRow) ?: EntryRow(host)
                        if(row.tag!=n.uid) {
                            row.animate().cancel()
                            row.scaleX=1f; row.scaleY=1f; row.alpha=1f
                        }
                        row.setOnLongClickListener { remove(n); true }
                        row.bind(n, children[n.uid]?.size ?: 0,edit,toggle) { go(n.uid,1) }
                        row.tag=n.uid
                        return row
                    }
                }
            }
            outer.addView(feed,LinearLayout.LayoutParams(-1,0,1f))
            pages[key]?.let { feed.setSelectionFromTop(it.first,it.second) }
        }
        return outer
    }
    private fun begin(key:String,sign:Int) {
        if(settling || direction!=0) return
        next=key
        direction=sign
        remember()?.let { pages[parentKey]=it }
        incoming=page(next).also { it.translationX=sign*width.toFloat(); addView(it) }
    }
    private fun go(key:String,sign:Int) {
        if(direction!=0 || settling) return
        begin(key,sign)
        settle(true)
    }
    private fun settle(commit:Boolean) {
        val newPage=incoming ?: return
        settling=true
        val old=getChildAt(0)
        val dx=direction*width.toFloat()
        val ms=motion(if(commit) 250 else 170)
        old.animate().translationX(if(commit) -dx else 0f).alpha(if(commit) .5f else 1f)
            .setDuration(ms).setInterpolator(easing).start()
        newPage.animate().translationX(if(commit) 0f else dx).setDuration(ms)
            .setInterpolator(easing).withEndAction {
                if(commit) {
                    removeView(old)
                    parentKey=next
                    attachList()
                    if(isAttachedToWindow) changed(next)
                } else removeView(newPage)
                direction=0
                incoming=null
                settling=false
            }.start()
    }
    override fun onInterceptTouchEvent(e:MotionEvent):Boolean {
        if(settling) return true
        when(e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                startX=e.x; startY=e.y; vertical=false
                downId=list?.let {
                    val pos=it.pointToPosition((e.x-it.x).toInt(),(e.y-it.y).toInt())
                    if(pos<0) null else (it.getItemAtPosition(pos) as? JSONObject)?.uid
                }
            }
            MotionEvent.ACTION_MOVE -> {
                val dx=e.x-startX
                val dy=abs(e.y-startY)
                if(dy>slop && dy>abs(dx)) vertical=true
                if(!vertical && abs(dx)>slop && abs(dx)>dy*1.35f) {
                    if(dx<0) downId?.let { begin(it,1) }
                    else byId[parentKey]?.let { begin(it.parentId,-1) }
                    return direction!=0
                }
            }
        }
        return false
    }
    override fun onTouchEvent(e:MotionEvent):Boolean {
        if(!settling && direction==0 && e.actionMasked==MotionEvent.ACTION_MOVE) onInterceptTouchEvent(e)
        if(direction==0 || settling) return true
        val offset=((startX-e.x)*direction).coerceIn(0f,width.toFloat())
        when(e.actionMasked) {
            MotionEvent.ACTION_MOVE -> {
                getChildAt(0).translationX=-offset*direction
                getChildAt(0).alpha=1-.45f*offset/width
                incoming?.translationX=(width-offset)*direction
            }
            MotionEvent.ACTION_UP -> settle(offset>width*.25f || (offset>context.dp(38) && e.eventTime-e.downTime<270))
            MotionEvent.ACTION_CANCEL -> settle(false)
        }
        return true
    }
}

private class EntryRow(c:Context):LinearLayout(c) {
    val symbol=c.icon(Mark.Note)
    val body=c.txt("",17).short(5)
    private val preview=c.thumb()
    val step=c.panel(true)
    val count=c.txt("",13,green,true)
    init {
        gravity=Gravity.CENTER_VERTICAL
        orientation=HORIZONTAL
        pad(6,8)
        minimumHeight=c.dp(74)
        cell(symbol,44,48)
        body.pad(4,6)
        body.setLineSpacing(c.dp(4).toFloat(),1f)
        addView(body,stretch())
        cell(preview,78,66)
        step.gravity=Gravity.CENTER
        step.minimumWidth=c.dp(46)
        step.minimumHeight=c.dp(48)
        step.addView(count)
        step.cell(c.icon(Mark.Next,muted,16),20)
        addView(step)
        elevation=c.resources.displayMetrics.density*.7f
    }
    fun bind(n:JSONObject,children:Int,edit:(JSONObject)->Unit,toggle:(JSONObject)->Unit,open:()->Unit) {
        touch(white,20) { edit(n) }
        val key=n.photo
        preview.visibility=if(key==null) View.GONE else View.VISIBLE
        if(key!=null) {
            Photos.show(preview,key)
            preview.setOnClickListener { context.previewPhoto(key) }
            preview.setOnLongClickListener { performLongClick() }
        } else {
            preview.tag=null
            preview.setImageDrawable(null)
            preview.setOnClickListener(null)
        }
        body.text=n.display
        body.setTextColor(if(n.done) muted else ink)
        body.paint.isStrikeThruText=n.done
        symbol.mark=when { n.done->Mark.Check; n.task->Mark.Circle; n.photo!=null->Mark.Photo; else->Mark.Note }
        symbol.tint=if(n.task && !n.done) amber else green
        symbol.invalidate()
        symbol.contentDescription=if(n.task) (if(n.done)"取消完成" else "完成待办") else null
        symbol.touch { if(n.task) toggle(n) else edit(n) }
        count.text=if(children>0) children.toString() else ""
        step.contentDescription="进入子层，$children 条"
        step.touch { open() }
    }
}

fun Context.empty(nested:Boolean)=panel().apply {
    gravity=Gravity.CENTER
    setPadding(0,0,0,dp(34))
    cell(object:View(this@empty) {
        private val paint=Paint(Paint.ANTI_ALIAS_FLAG)
        override fun onDraw(c:Canvas) {
            c.scale(width/142f,height/116f)
            fun card(l:Float,t:Float,r:Float,b:Float,rad:Float,color:Int) {
                paint.color=color
                c.drawRoundRect(l,t,r,b,rad,rad,paint)
            }
            c.save()
            c.rotate(-13f,68f,55f)
            card(30f,17f,96f,93f,13f,0xffb8dfcd.toInt())
            c.restore()
            c.save()
            c.rotate(7f,76f,60f)
            card(46f,20f,111f,100f,13f,0xffdee9e0.toInt())
            card(46f,17f,111f,97f,13f,white)
            for(i in 0..2) card(58f,36f+13*i,if(i==2) 78f else 96f,40f+13*i,2f,if(i==0) green else 0xff9fc9b9.toInt())
            c.restore()
            c.save()
            c.rotate(39f,102f,68f)
            card(97f,40f,107f,93f,5f,0xffefa549.toInt())
            card(97f,48f,107f,52f,0f,honey)
            card(99f,90f,105f,98f,3f,green)
            c.restore()
            paint.color=green
            c.drawCircle(17f,65f,3f,paint)
            paint.color=0xffefb261.toInt()
            c.drawCircle(117f,18f,4f,paint)
        }
    },142,116)
    gap(4)
    addView(txt(if(nested)"添加第一条子记录" else "从一笔开始",19,ink,true).apply { gravity=Gravity.CENTER })
    gap(5)
    addView(txt(if(nested)"在下方输入，右滑回到上一层" else "在下方记一笔，或切换到待办",14,muted).apply { gravity=Gravity.CENTER })
    addOnLayoutChangeListener { _,_,t,_,b,_,_,_,_ ->
        val compact=b-t<dp(240)
        getChildAt(0).visibility=if(compact) View.GONE else View.VISIBLE
        getChildAt(4).visibility=if(b-t<dp(90)) View.GONE else View.VISIBLE
        setPadding(0,0,0,if(compact)0 else dp(34))
    }
}
