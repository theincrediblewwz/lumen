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
    private val trail:Trail,private val tick:(JSONObject,String)->Unit,
    private val events:Map<String,List<Event>>,private val remind:(JSONObject,Event?)->Unit,
    val changed:(String)->Unit
):FrameLayout(c) {
    private val keepOrder=board.has("connections")
    private val items=board.entries
    private val byId=items.associateBy { it.uid }
    private val children=items.groupBy { it.parentId }
    private var list:ListView?=null
    // One immutable render owns at most the current page and two neighbours.
    private val cache=linkedMapOf<String,View>()
    private lateinit var current:View
    private var incoming:View?=null
    private var tracker:VelocityTracker?=null
    private val config=ViewConfiguration.get(c)
    private val warm=Runnable {
        if(isAttachedToWindow && !settling && direction==0 && width>0) {
            val neighbour=byId[parentKey]?.parentId ?: children[parentKey].orEmpty()
                .asReversed().firstOrNull { !children[it.uid].isNullOrEmpty() }?.uid
            if(neighbour!=null && !cache.containsKey(neighbour)) obtain(neighbour)
        }
    }
    private var next=""
    private var startX=0f
    private var startY=0f
    private var downId:String?=null
    private var direction=0
    private var dragOffset=0f
    private var dragPosted=false
    private val drawDrag=Runnable {
        dragPosted=false
        if(direction!=0 && !settling) positionPages(dragOffset)
    }
    private fun positionPages(offset:Float) {
        current.translationX=-offset*direction
        incoming?.translationX=(width-offset)*direction
    }
    private fun stopTracking() {
        if(dragPosted) removeCallbacks(drawDrag)
        dragPosted=false
    }
    private var vertical=false
    private var settling=false
    private val slop=ViewConfiguration.get(c).scaledTouchSlop
    init {
        if(parentKey !in byId) parentKey=""
        current=obtain(parentKey)
        attachList()
    }
    private fun attachList() {
        current.visibility=VISIBLE
        current.importantForAccessibility=IMPORTANT_FOR_ACCESSIBILITY_AUTO
        list=current.findViewWithTag("entries")
        removeCallbacks(warm)
        postDelayed(warm,320)
    }
    private fun obtain(key:String):View {
        val view=cache.remove(key) ?: page(key).also {
            it.visibility=INVISIBLE
            it.importantForAccessibility=IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            addView(it,LayoutParams(-1,-1))
        }
        cache[key]=view
        if(cache.size>3) {
            val stale=cache.keys.first { it!=key && it!=parentKey }
            removeView(cache.remove(stale))
        }
        return view
    }
    fun remember():Pair<Int,Int>? {
        val feed=list ?: return null
        val top=feed.getChildAt(0) ?: return null
        val index=feed.firstVisiblePosition
        val id=(feed.getItemAtPosition(index) as? JSONObject)?.uid ?: return null
        // With clipToPadding=false, setSelectionFromTop uses the view edge.
        val offset=top.top
        trail.put(parentKey,id,offset)
        return index to offset
    }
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
        val rows=children[key].orEmpty().let { if(keepOrder)it else it.asReversed() }
        if(owner!=null) {
            val crumb=host.panel(true)
            var depth=1
            var ancestor=owner.parentId
            while(ancestor.isNotEmpty() && depth<items.size) {
                ancestor=byId[ancestor]?.parentId ?: break
                depth++
            }
            crumb.cell(host.icon(Mark.Back,green,18),36,48)
            crumb.addView(host.txt(owner.display.lineSequence().first(),16,green,true).short(),stretch())
            crumb.addView(host.txt("第 $depth 层",13,green).apply { pad(12,4) })
            crumb.touch(mint,15) { back() }
            crumb.contentDescription="返回上一级，第 $depth 层，当前为 "+owner.display.take(60)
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
                        if(row.tag==n.uid) return row
                        row.animate().cancel()
                        row.scaleX=1f; row.scaleY=1f; row.alpha=1f
                        row.setOnLongClickListener { remove(n); true }
                        row.bind(n, children[n.uid]?.size ?: 0,edit,toggle,tick,events[n.uid],remind) { go(n.uid,1) }
                        row.tag=n.uid
                        return row
                    }
                }
            }
            outer.addView(feed,LinearLayout.LayoutParams(-1,0,1f))
            trail.anchor(key,rows)?.let { feed.setSelectionFromTop(it.first,it.second) }
        }
        return outer
    }
    private fun begin(key:String,sign:Int) {
        if(settling || direction!=0) return
        next=key
        direction=sign
        remember()
        removeCallbacks(warm)
        incoming=obtain(next).apply {
            translationX=sign*this@Outline.width.toFloat()
            visibility=VISIBLE
        }
    }
    val atRest get()=direction==0 && !settling
    private fun go(key:String,sign:Int) {
        if(direction!=0 || settling) return
        begin(key,sign)
        settle(true)
    }
    private fun settle(commit:Boolean,speed:Float=0f) {
        stopTracking()
        val target=incoming ?: return
        val old=current
        settling=true
        val dx=direction*width.toFloat()
        val remain=if(commit)abs(target.translationX) else abs(old.translationX)
        // Carry the release velocity into the curve, then ease to a stop at the page edge.
        val toward=(if(commit)speed else -speed).coerceAtLeast(0f)
        val travel=remain/width.coerceAtLeast(1)
        val duration=minOf(308f*kotlin.math.sqrt(travel),2100f*remain/toward.coerceAtLeast(1f))
        val ms=motion(duration.toLong().coerceIn(105L,308L))
        val slope=(toward*ms/1000f/remain.coerceAtLeast(1f)).coerceIn(.1f,2.9f)
        val curve=android.view.animation.PathInterpolator(.25f,.25f*slope,.32f,1f)
        old.animate().translationX(if(commit)-dx else 0f).setDuration(ms).setInterpolator(curve).start()
        target.animate().translationX(if(commit)0f else dx).setDuration(ms)
            .setInterpolator(curve).withEndAction {
                val hidden=if(commit)old else target
                hidden.visibility=INVISIBLE
                hidden.importantForAccessibility=IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                if(commit) {
                    current=target
                    parentKey=next
                    attachList()
                    if(isAttachedToWindow) changed(next)
                }
                direction=0
                incoming=null
                settling=false
            }.start()
    }
    override fun dispatchTouchEvent(event:MotionEvent):Boolean {
        val action=event.actionMasked
        if(action==MotionEvent.ACTION_DOWN) {
            tracker?.recycle()
            tracker=VelocityTracker.obtain()
        }
        tracker?.addMovement(event)
        val handled=super.dispatchTouchEvent(event)
        if(action==MotionEvent.ACTION_UP || action==MotionEvent.ACTION_CANCEL) {
            tracker?.recycle()
            tracker=null
        }
        return handled
    }
    override fun onDetachedFromWindow() {
        stopTracking()
        removeCallbacks(warm)
        tracker?.recycle()
        tracker=null
        super.onDetachedFromWindow()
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
                    if(direction!=0) {
                        positionPages(abs(dx).coerceAtMost(width.toFloat()))
                        requestUnbufferedDispatch(e)
                        return true
                    }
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
                // Fold high-frequency input into one pair of translations per display frame.
                dragOffset=offset
                if(!dragPosted) {
                    dragPosted=true
                    postOnAnimation(drawDrag)
                }
            }
            MotionEvent.ACTION_UP -> {
                positionPages(offset)
                tracker?.computeCurrentVelocity(1000,config.scaledMaximumFlingVelocity.toFloat())
                val speed=(tracker?.xVelocity ?: 0f)*-direction
                val flick=context.dp(640)
                settle(speed > -flick && (offset>width*.26f || (offset>context.dp(30) && speed>flick)),speed)
            }
            MotionEvent.ACTION_CANCEL -> settle(false)
        }
        return true
    }
}

private class EntryRow(c:Context):LinearLayout(c) {
    init {
        orientation=VERTICAL
        pad(6,8)
        minimumHeight=c.dp(72)
        gravity=Gravity.CENTER_VERTICAL
        elevation=c.resources.displayMetrics.density*.7f
    }
    fun bind(n:JSONObject,children:Int,edit:(JSONObject)->Unit,toggle:(JSONObject)->Unit,
             tick:(JSONObject,String)->Unit,events:List<Event>?,remind:(JSONObject,Event?)->Unit,open:()->Unit) {
        removeAllViews()
        val look=n.look()
        touch(look.background,20) { edit(n) }
        val key=n.photo
        if(look.label.isNotEmpty()) addView(context.tagLabel(look),LayoutParams(-2,-2).apply {
            setMargins(context.dp(10),context.dp(4),context.dp(8),context.dp(4))
        })
        val heading=context.panel(true)
        val title=RichTitle(context,n.display,look,n.task,n.done,n.hasList)
        val symbol=context.icon(when { n.hasList->Mark.Checklist; n.done->Mark.Check; n.task->Mark.Circle; key!=null->Mark.Photo; else->Mark.Note },
            if(n.task && !n.done && look.bg.isEmpty()) amber else look.accent)
        symbol.contentDescription=if(n.task)(if(n.done)"取消完成" else "完成待办") else if(n.hasList)"编辑清单" else null
        symbol.touch { if(n.task) toggle(n) else edit(n) }
        symbol.setOnLongClickListener { performLongClick() }
        if(!n.task)heading.cell(symbol)
        val wrapped=if(n.task)context.taskHeading(title,symbol) else title
        heading.addView(wrapped,stretch().apply {
            setMargins(context.dp(if(n.task)9 else 4),context.dp(7),context.dp(4),context.dp(7))
        })
        if(n.caption.length>36 || n.caption.contains('\n')) heading.gravity=Gravity.TOP
        val step=context.panel(true)
        step.minimumWidth=context.dp(48)
        step.gravity=Gravity.CENTER
        if(children>0) step.addView(context.txt(children.toString(),13,look.accent,true))
        step.cell(context.icon(Mark.Next,if(look.bg.isEmpty())muted else look.accent,16),20)
        step.contentDescription="进入子层，$children 条"
        step.touch { open() }
        heading.addView(step,LayoutParams(-2,context.dp(48)))
        addView(heading)
        if(n.hasList) {
            val list=context.linesPanel(n.listRows(),look,events,{ remind(n,it) }) { tick(n,it) }
            list.pad(14,4)
            for(i in 1 until list.childCount) list.getChildAt(i).setOnLongClickListener { performLongClick() }
            addView(list)
        }
        val event=events?.firstOrNull { it.row.isEmpty() }
        if(event!=null) addView(context.eventLabel(event) { remind(n,event) },LayoutParams(-1,-2).apply {
            setMargins(context.dp(11),context.dp(4),context.dp(11),context.dp(4))
        })
        addDocuments(n,look)
        for(photo in n.photoKeys) {
            val preview=context.picture(photo)
            preview.setOnLongClickListener { performLongClick() }
            addView(preview,LayoutParams(-1,-2).apply { setMargins(context.dp(8),0,context.dp(8),context.dp(6)) })
        }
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
    addView(txt(if(nested)"添加第一个子项" else "从一笔开始",19,ink,true).apply { gravity=Gravity.CENTER })
    gap(5)
    addView(txt(if(nested)"在下方输入，右滑回到上一层" else "在下方输入，点左侧图标切换类型",14,muted).apply { gravity=Gravity.CENTER })
    addOnLayoutChangeListener { _,_,t,_,b,_,_,_,_ ->
        val compact=b-t<dp(240)
        getChildAt(0).visibility=if(compact) View.GONE else View.VISIBLE
        getChildAt(4).visibility=if(b-t<dp(90)) View.GONE else View.VISIBLE
        setPadding(0,0,0,if(compact)0 else dp(34))
    }
}
