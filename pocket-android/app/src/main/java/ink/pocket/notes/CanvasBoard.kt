package ink.pocket.notes

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.*
import android.view.*
import android.widget.*
import org.json.JSONObject
import kotlin.math.*

data class CardBox(val x:Float,val y:Float,val w:Int,val h:Int)
data class Camera(val cx:Float,val cy:Float,val scale:Float)

/** All positions are stored as world dp. Panning, pinching and fit change only the camera. */
class CanvasBoard(
    c:Context, board:JSONObject, private val initial:Camera?,
    private val edit:(JSONObject)->Unit, private val check:(JSONObject)->Unit,
    private val create:(Spot,JSONObject?,Boolean)->Unit,
    private val addPhoto:(Spot)->Unit, private val remove:(JSONObject)->Unit,
    private val moved:()->Unit, private val tick:(JSONObject,String)->Unit,
    private val newList:(Spot,JSONObject?)->Unit,private val previous:Map<String,CardBox>,
    private val events:Map<String,List<Event>>,private val remind:(JSONObject,Event?)->Unit
):FrameLayout(c) {
    private val density=resources.displayMetrics.density
    private val cells=board.entries.associate { it.uid to Node(it) }
    private val paths=Path()
    private val paint=Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap=Paint.Cap.ROUND }
    private var tx=0f
    private var ty=0f
    private var zoom=1f
    private var tween:ValueAnimator?=null
    private var dragging:Node?=null
    private var down:Node?=null
    private var pinched=false
    private var longPressed=false
    private var initialized=false
    private var highlight:Node?=null
    private var anchor:Spot?=null
    private var halo=0f
    private var effect:ValueAnimator?=null
    private var popup:PopupWindow?=null
    private var dots=FloatArray(0)
    private val backgroundDot=Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeCap=Paint.Cap.ROUND;strokeWidth=density*1.7f;color=0xffc6d8cf.toInt()
    }
    private val emptyHint=c.txt("长按空白处，记一笔、添加待办或贴图",15,muted).apply {
        gravity=Gravity.CENTER; pad(16,10); background=c.round(white,24)
    }
    private val size get()=density*zoom
    private inner class Node(val item:JSONObject) {
        val image=item.photo?.let { context.picture(it,true) }
        val rows=if(item.hasList) context.linesPanel(item.listRows(),events[item.uid], { remind(item,it) }) { tick(item,it) } else null
        val event=events[item.uid]?.firstOrNull { it.row.isEmpty() }?.let { context.eventLabel(it) { remind(item,it) } }
        var position=item.spot
        val card=context.panel(true)
        val mark=context.icon(if(item.done) Mark.Check else Mark.Circle,if(item.done)green else amber,22)
        val widthPx:Int
        val worldWidth get()=widthPx/density
        val worldHeight get()=card.height/density
        var from:CardBox?=null
        init {
            val title=context.txt(item.caption,if(item.hasList)18 else 17,if(item.done)muted else ink,item.hasList)
            title.paint.isStrikeThruText=item.done
            title.setLineSpacing(context.dp(4).toFloat(),1f)
            val natural=item.caption.lineSequence().maxOfOrNull { title.paint.measureText(it) } ?: 0f
            val inset=if(item.task)76 else 42
            val wide=context.resources.configuration.screenWidthDp.coerceIn(284,392)-62
            widthPx=when {
                item.hasList || event!=null || image!=null -> context.dp(wide)
                else -> (natural+context.dp(inset)).roundToInt().coerceIn(context.dp(130),context.dp(wide))
            }
            card.apply {
                gravity=Gravity.CENTER_VERTICAL
                pivotX=0f; pivotY=0f
                elevation=density*1.4f
                minimumHeight=context.dp(64)
                pad(if(item.task)9 else 14,13)
                touch(white,19) { edit(item) }
                if(item.task) {
                    cell(mark,48)
                    mark.contentDescription=if(item.done)"取消完成" else "完成待办"
                    mark.touch { check(item) }
                }
                val contents=context.panel()
                if(image!=null) contents.addView(image,-1,-2)
                if(item.caption.isNotBlank()) {
                    if(image!=null) contents.gap(9)
                    if(item.hasList) {
                        val heading=context.panel(true)
                        heading.cell(context.icon(Mark.Checklist,green,21),25,30)
                        heading.gap(8)
                        heading.addView(title,stretch())
                        contents.addView(heading)
                    } else contents.addView(title)
                }
                if(rows!=null) { contents.gap(6);contents.addView(rows) }
                if(event!=null) { contents.gap(7);contents.addView(event) }
                addView(contents,stretch())
                setOnLongClickListener { choice(x+width*zoom/2,y+height*zoom,this@Node); true }
            }
        }
        fun inside(v:View,x:Float,y:Float):Boolean {
            val bounds=Rect(0,0,v.width,v.height)
            card.offsetDescendantRectToMyCoords(v,bounds)
            return bounds.contains(((x-card.x)/zoom).toInt(),((y-card.y)/zoom).toInt())
        }
        fun place() {
            val start=from
            val f=if(start==null) 0f else 1f-morph
            val x=position.x+((start?.x ?: position.x)-position.x)*f
            val y=position.y+((start?.y ?: position.y)-position.y)*f
            card.translationX=tx+x*size
            card.translationY=ty+y*size
            card.scaleX=zoom
            card.scaleY=zoom
            // Reveal extra lines without stretching the text or the picture.
            if(f>0f && start!=null) {
                val w=(widthPx+(start.w-widthPx)*f).toInt()
                val h=(card.height+(start.h-card.height)*f).toInt()
                card.clipBounds=Rect(0,0,w,h)
            } else if(start!=null) { card.clipBounds=null;from=null }
        }
    }
    private var reflow:ValueAnimator?=null
    private var morph=1f
    var moving=false
    fun geometry()=cells.mapValues { (_,n)->CardBox(n.position.x,n.position.y,n.card.width,n.card.height) }
    init {
        setWillNotDraw(false)
        clipToPadding=false
        background=c.round(0xffeef3ee.toInt(),22)
        clipToOutline=true
        contentDescription="白板画布"
        for(node in cells.values) addView(node.card,LayoutParams(node.widthPx,-2))
        if(cells.isEmpty()) addView(emptyHint,LayoutParams(-2,-2,Gravity.CENTER))
    }
    override fun onMeasure(w:Int,h:Int) {
        if(cells.isEmpty()) { super.onMeasure(w,h);return }
        setMeasuredDimension(MeasureSpec.getSize(w),MeasureSpec.getSize(h))
        // A tall node can extend beyond the viewport. It is read by panning the board.
        for(n in cells.values) n.card.measure(MeasureSpec.makeMeasureSpec(n.widthPx,MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(0,MeasureSpec.UNSPECIFIED))
    }
    override fun onLayout(changed:Boolean,l:Int,t:Int,r:Int,b:Int) {
        val before=if(!initialized)previous else geometry()
        super.onLayout(changed,l,t,r,b)
        if(width<=0 || height<=0) return
        if(initialized && cells.all { (id,n)->before[id]?.h==n.card.height }) return
        val placed=ArrayList<Node>()
        // Respect manual anchors. Only displace automatic cards when their measured
        // rectangles overlap. Never write presentation-only offsets into the book.
        for(n in cells.values.sortedWith(compareBy<Node> { !it.item.optBoolean("pinned") }
                .thenBy { it.item.spot.y }.thenBy { it.item.spot.x })) {
            val p=n.item.spot
            var y=p.y
            if(!n.item.optBoolean("pinned")) {
                val connected=cells[n.item.parentId]
                val x=if(connected!=null && p.x>connected.position.x)
                    max(p.x,connected.position.x+connected.worldWidth+38) else p.x
                val nearby=placed.filter { other ->
                    x<other.position.x+other.worldWidth+14 && x+n.worldWidth+14>other.position.x
                }.sortedBy { it.position.y }
                for(other in nearby) {
                    if(y+n.worldHeight+18<=other.position.y) break
                    y=max(y,other.position.y+other.worldHeight+18)
                }
                n.position=Spot(x,y)
            }
            placed.add(n)
            n.from=before[n.item.uid]?.takeIf { it.w!=n.widthPx || it.h!=n.card.height ||
                it.x!=n.position.x || it.y!=n.position.y }
        }
        reflow?.cancel()
        morph=if(cells.values.any { it.from!=null } && motion()>0)0f else 1f
        if(!initialized) {
            initialized=true
            if(initial!=null) {
                zoom=initial.scale
                tx=-initial.cx*size
                ty=-initial.cy*size
            } else fit(false)
        }
        update()
        if(morph==0f) reflow=ValueAnimator.ofFloat(0f,1f).apply {
            duration=motion(275)
            interpolator=easing
            addUpdateListener { morph=it.animatedValue as Float;update() }
            start()
        }
    }
    // Save the upper-left world point so that IME height changes do not move the cards.
    fun camera()=Camera(-tx/size,-ty/size,zoom)
    private fun setCamera(cam:Camera) {
        zoom=cam.scale
        tx=width/2f-cam.cx*size; ty=height/2f-cam.cy*size
        update()
    }
    private fun update() {
        for(node in cells.values) node.place()
        invalidate()
    }
    private fun fly(dest:Camera,animate:Boolean) {
        tween?.cancel()
        fling.forceFinished(true)
        if(!animate) { setCamera(dest); return }
        val from=Camera((width/2f-tx)/size,(height/2f-ty)/size,zoom)
        tween=ValueAnimator.ofFloat(0f,1f).apply {
            duration=motion(320); interpolator=easing
            addUpdateListener {
                val f=it.animatedFraction
                setCamera(Camera(from.cx+(dest.cx-from.cx)*f,from.cy+(dest.cy-from.cy)*f,from.scale+(dest.scale-from.scale)*f))
            }
            start()
        }
    }
    fun fit(animate:Boolean=true) {
        if(cells.isEmpty()) { fly(Camera(0f,0f,1f),animate); return }
        val left=cells.values.minOf { it.position.x }
        val right=cells.values.maxOf { it.position.x+it.worldWidth }
        val top=cells.values.minOf { it.position.y }
        val bottom=cells.values.maxOf { it.position.y+max(64f,it.worldHeight) }
        val ratio=min((width/density-40)/(right-left),(height/density-60)/(bottom-top))
        val readable=min(1f,(width/density-30)/cells.values.maxOf { it.worldWidth }).coerceAtLeast(.83f)
        val scale=ratio.coerceIn(if(animate).05f else readable,1f)
        val centerY=if(!animate && ratio<readable) top+height/(2*density*scale)-18 else (top+bottom)/2
        val centerX=if(!animate && ratio<readable) left+width/(2*density*scale)-15 else (left+right)/2
        fly(Camera(centerX,centerY,scale),animate)
    }
    fun reveal(id:String,created:Boolean=false) {
        val node=cells[id] ?: return
        if(width==0 || height==0) { post { if(isAttachedToWindow && height>0) reveal(id,created) }; return }
        val p=node.position
        val h=max(64f,node.worldHeight)
        val w=node.worldWidth
        val pad=density*14
        if(zoom<.82f || tx+p.x*size<pad || tx+(p.x+w)*size>width-pad ||
            ty+p.y*size<pad || ty+(p.y+h)*size>height-pad)
        {
            val target=min(zoom.coerceIn(1f,1.15f),(width/density-20)/w).coerceAtLeast(.84f)
            val top=min(h/2,height/(2*density*target)-16f)
            fly(Camera(p.x+w/2,p.y+top,target),true)
        }
        glow(node)
        if(created && motion()>0) {
            node.card.alpha=.1f
            node.card.translationZ=density*6
            node.card.animate().alpha(1f).translationZ(0f).setDuration(motion(255)).setInterpolator(easing).start()
        }
    }
    private fun glow(n:Node?,spot:Spot?=null,hold:Boolean=false) {
        effect?.cancel()
        highlight=n
        anchor=spot
        halo=1f
        invalidate()
        if(!hold) effect=ValueAnimator.ofFloat(1f,0f).apply {
            startDelay=motion(900);duration=motion(420)
            addUpdateListener { halo=it.animatedValue as Float;invalidate() }
            start()
        }
    }
    override fun dispatchDraw(canvas:Canvas) {
        super.dispatchDraw(canvas)
        if(halo<=0f) return
        paint.color=green
        paint.alpha=(230*halo).toInt()
        val v=highlight?.card
        if(v!=null) {
            paint.style=Paint.Style.STROKE
            paint.strokeWidth=2.25f*density
            val r=17*size
            canvas.drawRoundRect(v.x,v.y,v.x+v.width*zoom,v.y+v.height*zoom,r,r,paint)
        } else anchor?.let {
            val x=tx+it.x*size
            val y=ty+it.y*size
            paint.style=Paint.Style.FILL
            canvas.drawCircle(x,y,4*density,paint)
            paint.style=Paint.Style.STROKE
            paint.strokeWidth=density*1.5f
            canvas.drawCircle(x,y,9*density,paint)
        }
    }
    override fun onDraw(canvas:Canvas) {
        super.onDraw(canvas)
        var spacing=26*size
        while(spacing<density*15) spacing*=2
        val needed=((width/spacing).toInt()+3)*((height/spacing).toInt()+3)*2
        if(dots.size<needed) dots=FloatArray(needed)
        var i=0
        var x=tx%spacing
        while(x<width) {
            var y=ty%spacing
            while(y<height) { dots[i++]=x; dots[i++]=y; y+=spacing }
            x+=spacing
        }
        canvas.drawPoints(dots,0,i,backgroundDot)
        paths.rewind()
        for(node in cells.values) {
            val parent=cells[node.item.parentId] ?: continue
            val a=parent.card
            val b=node.card
            val x0=a.x+a.width*zoom
            val y0=a.y+a.height*zoom/2
            val x1=b.x
            val y1=b.y+b.height*zoom/2
            val bend=max(abs(x0-x1)*.48f,24*size)
            paths.moveTo(x0,y0)
            paths.cubicTo(x0+bend,y0,x1-bend,y1,x1,y1)
        }
        paint.style=Paint.Style.STROKE
        paint.color=0xff77a998.toInt()
        paint.strokeWidth=max(density,2*size)
        canvas.drawPath(paths,paint)
    }
    private fun hit(x:Float,y:Float)=cells.values.lastOrNull {
        val v=it.card
        x>=v.x && y>=v.y && x<v.x+v.width*zoom && y<v.y+v.height*zoom
    }
    private fun choice(x:Float,y:Float,n:Node?) {
        performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
        val at=if(n==null) Spot((x-tx)/size-106,(y-ty)/size-37) else Spot(n.position.x+n.worldWidth+38,n.position.y)
        val marker=if(n==null) Spot((x-tx)/size,(y-ty)/size) else null
        popup?.dismiss()
        glow(n,marker,true)
        val row=context.panel(true).apply { pad(6); background=context.round(white,28) }
        val menu=PopupWindow(row,-2,-2,true).apply {
            elevation=context.dp(8).toFloat()
            setBackgroundDrawable(android.graphics.drawable.ColorDrawable(Color.TRANSPARENT))
            isOutsideTouchable=true
        }
        popup=menu
        menu.setOnDismissListener {
            popup=null
            if(isAttachedToWindow) glow(n,marker)
        }
        fun option(text:String,task:Boolean)=context.pill(text,!task) {
            menu.dismiss()
            create(at,n?.item,task)
        }
        row.addView(option(if(n==null)"记一笔" else "子记录",false))
        row.gap(5)
        row.addView(option(if(n==null)"待办" else "子待办",true))
        row.gap(5)
        row.addView(context.pill("清单",false) { menu.dismiss(); newList(at,n?.item) }.apply { pad(10,0) })
        row.gap(4)
        if(n==null) {
            row.cell(context.action(Mark.Photo,"贴图",green,21) { menu.dismiss(); addPhoto(at.copy(y=at.y-22)) })
        } else {
            row.cell(context.action(Mark.More,"卡片操作",green,21) {
                menu.dismiss()
                Sheet(context as android.app.Activity,"卡片操作").apply {
                    item(Mark.Logo,if(n.item.hasList)"编辑清单" else if(n.item.task)"编辑待办" else "编辑记录") { edit(n.item) }
                    item(Mark.Bell,"设置提醒") { remind(n.item,null) }
                    n.item.photo?.let { key-> item(Mark.Photo,"查看配图") { host.previewPhoto(key) } }
                    item(Mark.Trash,"删除记录",destructive=true) { remove(n.item) }
                }.show()
            },48)
        }
        row.measure(MeasureSpec.UNSPECIFIED,MeasureSpec.UNSPECIFIED)
        if(row.measuredWidth>width) {
            for(i in 0 until row.childCount) (row.getChildAt(i) as? TextView)?.apply { pad(6,0);textSize=14f }
            row.measure(MeasureSpec.UNSPECIFIED,MeasureSpec.UNSPECIFIED)
        }
        val pos=IntArray(2)
        getLocationInWindow(pos)
        val left=(x.toInt()-row.measuredWidth/2).coerceIn(0,max(0,width-row.measuredWidth))
        val gap=context.dp(13)
        val above=(n?.card?.y ?: y).toInt()-row.measuredHeight-gap
        val below=if(n==null)y.toInt()+gap else (n.card.y+n.card.height*zoom).toInt()+gap
        val top=(if(above>=0 || below+row.measuredHeight>height) above else below)
            .coerceIn(0,max(0,height-row.measuredHeight))
        menu.showAtLocation(this,Gravity.TOP or Gravity.LEFT,pos[0]+left,pos[1]+top)
        row.appear()
    }
    private val scaleDetector=ScaleGestureDetector(c,object:ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScale(detector:ScaleGestureDetector):Boolean {
            val target=(zoom*detector.scaleFactor).coerceIn(.05f,2.5f)
            tx=detector.focusX+(tx-detector.focusX)*target/zoom
            ty=detector.focusY+(ty-detector.focusY)*target/zoom
            zoom=target
            update()
            return true
        }
    }).apply { isQuickScaleEnabled=false }
    private val fling=OverScroller(c)
    override fun computeScroll() {
        if(fling.computeScrollOffset()) {
            tx=fling.currX.toFloat()
            ty=fling.currY.toFloat()
            update()
            postInvalidateOnAnimation()
        }
    }
    private val gestures=GestureDetector(c,object:GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e:MotionEvent)=true
        override fun onSingleTapUp(e:MotionEvent):Boolean {
            val n=down ?: return true
            if(!pinched) {
                if(zoom<.82f) { reveal(n.item.uid);return true }
                if(n.event!=null && n.inside(n.event,e.x,e.y)) { n.event.performClick();return true }
                n.rows?.let { list->
                    for(i in 1 until list.childCount) {
                        val row=list.getChildAt(i)
                        if(n.inside(row,e.x,e.y)) { row.performClick();return true }
                    }
                }
                if(n.item.task && e.x-n.card.x<=size*58) {
                    if(zoom<.98f) { fly(Camera(n.position.x+n.worldWidth/2,n.position.y+n.card.height/(density*2),1f),true);glow(n) }
                    else n.mark.performClick()
                }
                else if(n.image!=null && n.inside(n.image,e.x,e.y)) n.image.performClick()
                else n.card.performClick()
            }
            return true
        }
        override fun onLongPress(e:MotionEvent) {
            if(!pinched && dragging==null && isAttachedToWindow) {
                longPressed=true
                choice(e.x,e.y,down)
            }
        }
        override fun onFling(e1:MotionEvent?,e2:MotionEvent,velocityX:Float,velocityY:Float):Boolean {
            if(pinched || (moving && down!=null) || longPressed) return false
            fling.fling(tx.roundToInt(),ty.roundToInt(),(velocityX*.55f).toInt(),(velocityY*.55f).toInt(),
                -20000000,20000000,-20000000,20000000)
            postInvalidateOnAnimation()
            return true
        }
        override fun onScroll(e1:MotionEvent?,e2:MotionEvent,distanceX:Float,distanceY:Float):Boolean {
            if(pinched || longPressed) return true
            val n=down
            if(moving && n!=null) {
                if(dragging==null) { dragging=n; n.card.translationZ=density*7 }
                n.position=Spot(n.position.x-distanceX/size,n.position.y-distanceY/size)
                n.place()
                invalidate()
            } else {
                tx-=distanceX
                ty-=distanceY
                update()
            }
            return true
        }
    })
    override fun onInterceptTouchEvent(ev:MotionEvent)=true
    override fun onTouchEvent(event:MotionEvent):Boolean {
        when(event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                tween?.cancel()
                reflow?.end()
                fling.forceFinished(true)
                pinched=false
                longPressed=false
                down=hit(event.x,event.y)
            }
            MotionEvent.ACTION_POINTER_DOWN -> pinched=true
        }
        scaleDetector.onTouchEvent(event)
        gestures.onTouchEvent(event)
        if(event.actionMasked==MotionEvent.ACTION_UP || event.actionMasked==MotionEvent.ACTION_CANCEL) {
            dragging?.let {
                it.card.animate().translationZ(0f).setDuration(motion(150)).start()
                if(event.actionMasked==MotionEvent.ACTION_UP) {
                    it.item.move(it.position)
                    it.item.put("pinned",true)
                    moved()
                } else { it.position=it.item.spot; it.place(); invalidate() }
            }
            dragging=null
        }
        return true
    }
    override fun onDetachedFromWindow() {
        tween?.cancel()
        reflow?.cancel()
        popup?.dismiss()
        effect?.cancel()
        super.onDetachedFromWindow()
    }
}