package ink.pocket.notes

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.*
import android.view.*
import android.widget.*
import org.json.JSONObject
import kotlin.math.*

data class Camera(val cx:Float,val cy:Float,val scale:Float)

/** All positions are stored as world dp. Panning, pinching and fit change only the camera. */
class CanvasBoard(
    c:Context, board:JSONObject, private val initial:Camera?,
    private val edit:(JSONObject)->Unit, private val check:(JSONObject)->Unit,
    private val create:(Spot,JSONObject?,Boolean)->Unit,
    private val addPhoto:(Spot)->Unit, private val remove:(JSONObject)->Unit,
    private val moved:()->Unit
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
    private val emptyHint=c.txt("长按空白处，记一笔、添加待办或贴图",15,muted).apply {
        gravity=Gravity.CENTER; pad(16,10); background=c.round(white,24)
    }
    private val size get()=density*zoom
    private inner class Node(val item:JSONObject) {
        val image=item.photo?.let { key ->
            context.thumb(10).apply {
                scaleType=android.widget.ImageView.ScaleType.FIT_CENTER
                Photos.show(this,key)
                setOnClickListener { context.previewPhoto(key) }
            }
        }
        var position=item.spot
        val card=context.panel(true)
        val mark=context.icon(if(item.done) Mark.Check else Mark.Circle,if(item.done)green else amber,20)
        init {
            card.apply {
                gravity=Gravity.CENTER_VERTICAL
                pivotX=0f; pivotY=0f
                elevation=density*2
                minimumHeight=context.dp(74)
                pad(10,10)
                touch(white,17) { edit(item) }
                addView(View(context).apply {
                    background=context.round(if(item.task) 0xffe3a354.toInt() else 0xff65af95.toInt(),3)
                },context.dp(4),context.dp(37))
                if(item.task) {
                    cell(mark,36,44)
                    mark.contentDescription=if(item.done)"取消完成" else "完成待办"
                    mark.touch { check(item) }
                } else gap(12)
                val contents=context.panel()
                if(image!=null) contents.addView(image,-1,context.dp(98))
                if(item.caption.isNotBlank()) {
                    if(image!=null) contents.gap(6)
                    contents.addView(context.txt(item.caption,16,if(item.done)muted else ink).apply {
                        short(if(image==null)3 else 2); paint.isStrikeThruText=item.done
                    })
                }
                addView(contents,stretch())
                setOnLongClickListener { choice(x+width*zoom/2,y+height*zoom,this@Node); true }
            }
        }
        fun place() {
            card.scaleX=zoom; card.scaleY=zoom
            card.translationX=tx+position.x*size
            card.translationY=ty+position.y*size
        }
    }
    init {
        setWillNotDraw(false)
        clipToPadding=false
        background=c.round(0xffeef3ee.toInt(),22)
        clipToOutline=true
        contentDescription="白板画布"
        for(node in cells.values) addView(node.card,LayoutParams(c.dp(212),-2))
        if(cells.isEmpty()) addView(emptyHint,LayoutParams(-2,-2,Gravity.CENTER))
    }
    override fun onLayout(changed:Boolean,l:Int,t:Int,r:Int,b:Int) {
        super.onLayout(changed,l,t,r,b)
        if(!initialized && width>0 && height>0) {
            initialized=true
            if(initial!=null) {
                zoom=initial.scale
                tx=-initial.cx*size
                ty=-initial.cy*size
                update()
            } else fit(false)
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
        val right=cells.values.maxOf { it.position.x }+212
        val top=cells.values.minOf { it.position.y }
        val bottom=cells.values.maxOf { it.position.y+max(74f,it.card.height/density) }
        val ratio=min((width/density-40)/(right-left),(height/density-60)/(bottom-top))
        val scale=ratio.coerceIn(if(animate) .05f else .61f,1f)
        val centerY=if(!animate && ratio<.61f) top+height/(2*density*scale)-20 else (top+bottom)/2
        fly(Camera((left+right)/2,centerY,scale),animate)
    }
    fun reveal(id:String) {
        val node=cells[id] ?: return
        val p=node.position
        val h=max(76f,node.card.height/density)
        if(zoom<.6f || tx+p.x*size<0 || tx+(p.x+212)*size>width || ty+p.y*size<0 || ty+(p.y+h)*size>height)
            fly(Camera(p.x+106,p.y+h/2,zoom.coerceIn(.8f,1f)),true)
    }
    override fun onDraw(canvas:Canvas) {
        super.onDraw(canvas)
        var spacing=26*size
        while(spacing<density*15) spacing*=2
        paint.style=Paint.Style.FILL
        paint.color=0xffc8d9cf.toInt()
        var x=tx%spacing
        while(x<width) {
            var y=ty%spacing
            while(y<height) { canvas.drawCircle(x,y,density*.92f,paint); y+=spacing }
            x+=spacing
        }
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
        val at=if(n==null) Spot((x-tx)/size-106,(y-ty)/size-37) else Spot(n.position.x+258,n.position.y)
        val row=context.panel(true).apply { pad(6); background=context.round(white,24) }
        val menu=PopupWindow(row,-2,-2,true).apply {
            elevation=context.dp(8).toFloat()
            setBackgroundDrawable(android.graphics.drawable.ColorDrawable(Color.TRANSPARENT))
            isOutsideTouchable=true
        }
        fun option(text:String,task:Boolean)=context.pill(text,!task) {
            menu.dismiss()
            create(at,n?.item,task)
        }
        row.addView(option(if(n==null)"记一笔" else "子记录",false))
        row.gap(5)
        row.addView(option(if(n==null)"待办" else "子待办",true))
        row.gap(5)
        if(n==null) {
            row.addView(context.pill("贴图",false) { menu.dismiss(); addPhoto(at.copy(y=at.y-22)) })
        } else {
            if(n.image!=null) row.cell(context.action(Mark.Logo,"编辑图文",green,21) { menu.dismiss(); edit(n.item) },42)
            row.cell(context.action(Mark.Trash,"删除记录",danger,21) { menu.dismiss(); remove(n.item) },46)
        }
        row.measure(MeasureSpec.UNSPECIFIED,MeasureSpec.UNSPECIFIED)
        val pos=IntArray(2)
        getLocationInWindow(pos)
        val left=(x.toInt()-row.measuredWidth/2).coerceIn(0,max(0,width-row.measuredWidth))
        val top=(y.toInt()-row.measuredHeight-context.dp(9)).coerceIn(0,max(0,height-row.measuredHeight))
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
                if(n.item.task && e.x-n.card.x<=size*53) n.mark.performClick()
                else if(n.image!=null && e.y-n.card.y<=size*110 && e.x-n.card.x>=size*18) n.image.performClick()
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
            if(pinched || down!=null || longPressed) return false
            fling.fling(tx.roundToInt(),ty.roundToInt(),(velocityX*.55f).toInt(),(velocityY*.55f).toInt(),
                -20000000,20000000,-20000000,20000000)
            postInvalidateOnAnimation()
            return true
        }
        override fun onScroll(e1:MotionEvent?,e2:MotionEvent,distanceX:Float,distanceY:Float):Boolean {
            if(pinched || longPressed) return true
            val n=down
            if(n!=null) {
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
                    moved()
                } else { it.position=it.item.spot; it.place(); invalidate() }
            }
            dragging=null
        }
        return true
    }
    override fun onDetachedFromWindow() {
        tween?.cancel()
        super.onDetachedFromWindow()
    }
}
