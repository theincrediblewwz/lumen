package ink.pocket.notes

import android.animation.ValueAnimator
import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.*
import android.graphics.drawable.*
import android.os.Build
import android.text.TextUtils
import android.view.*
import android.view.animation.PathInterpolator
import android.widget.*
import androidx.core.graphics.PathParser
import kotlin.math.roundToInt

val ink=0xff1c332f.toInt()
val muted=0xff566b64.toInt()
val green=0xff126959.toInt()
val mint=0xffdcefe6.toInt()
val danger=0xffb33830.toInt()
val amber=0xffb26920.toInt()
val honey=0xffffedd3.toInt()
val paper=0xfff5f7f4.toInt()
val fog=0xffe8ede8.toInt()
val line=0xffe0e7e2.toInt()
const val white=Color.WHITE
val easing=PathInterpolator(.2f,.78f,.22f,1f)
fun motion(ms:Long=230L)=if(Build.VERSION.SDK_INT>=26 && !ValueAnimator.areAnimatorsEnabled()) 0L else ms
fun Context.dp(n:Int)=(resources.displayMetrics.density*n).roundToInt()
fun View.pad(x:Int,y:Int=x) { setPadding(context.dp(x),context.dp(y),context.dp(x),context.dp(y)) }
fun Context.round(c:Int,r:Int=18,stroke:Int?=null) = GradientDrawable().apply {
    setColor(c)
    cornerRadius=dp(r).toFloat()
    if(stroke!=null) setStroke(maxOf(1,(resources.displayMetrics.density*.5f).roundToInt()),stroke)
}
fun View.touch(color:Int=Color.TRANSPARENT,r:Int=18,click:()->Unit) {
    background=RippleDrawable(ColorStateList.valueOf(0x23126855),context.round(color,r),context.round(white,r))
    setOnClickListener { click() }
}
fun View.appear(dy:Int=10) {
    alpha=0f
    translationY=context.dp(dy).toFloat()
    animate().alpha(1f).translationY(0f).setDuration(motion()).setInterpolator(easing).start()
}
fun Context.panel(row:Boolean=false)=LinearLayout(this).apply {
    orientation=if(row) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
    gravity=Gravity.CENTER_VERTICAL
}
fun Context.txt(value:String,size:Int=16,color:Int=ink,bold:Boolean=false)=TextView(this).apply {
    text=value
    textSize=size.toFloat()
    setTextColor(color)
    if(bold) typeface=Typeface.create("sans-serif-medium",Typeface.NORMAL)
    setLineSpacing(dp(2).toFloat(),1f)
    gravity=Gravity.CENTER_VERTICAL
}
fun TextView.short(lines:Int=1)=apply { maxLines=lines; ellipsize=TextUtils.TruncateAt.END }
fun stretch(h:Int=-2)=LinearLayout.LayoutParams(0,h,1f)
fun LinearLayout.gap(n:Int) {
    if(orientation==LinearLayout.HORIZONTAL) addView(Space(context),context.dp(n),1)
    else addView(Space(context),1,context.dp(n))
}
fun LinearLayout.cell(v:View,w:Int=48,h:Int=w) { addView(v,context.dp(w),context.dp(h)) }

enum class Mark(val d:String) {
    Locate("M12 2V6 M12 18V22 M2 12H6 M18 12H22 M12 4A8 8 0 1 1 11.99 4 M12 10A2 2 0 1 1 11.99 10Z"),
    Sync("M3 10A9 9 0 0 1 18 6L21 9 M21 4V9H16 M21 14A9 9 0 0 1 6 18L3 15 M3 20V15H8"),
    Bell("M5 10C5 1 19 1 19 10V13L21 17H3L5 13Z M9 20Q12 23 15 20 M12 2V3"),
    Clock("M12 2A10 10 0 1 1 11.99 2 M12 6V12L16 14"),
    Calendar("M5 5H19Q21 5 21 7V19Q21 21 19 21H5Q3 21 3 19V7Q3 5 5 5Z M7 3V7 M17 3V7 M3 10H21 M8 15H12"),
    Photo("M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3Z M3 17L9 11L14 16L17 13L21 17 M16 7A1.5 1.5 0 1 1 15.99 7"),
    Trash("M3 6H21 M9 6V3H15V6 M6 6L7 21H17L18 6 M10 10V17 M14 10V17"),
    Restore("M4 4V10H10 M4 10A8.5 8.5 0 1 1 5 17 M12 8V13L15 15"),
    Logo("M5 16L15 6L18 9L8 19L4 20Z M17 4L18.5 2.5L21.5 5.5L20 7 M13 19H21"),
    ChevronUp("M5 15L12 8L19 15"),
    ChevronDown("M5 9L12 16L19 9"),
    Down("M7 10L12 15L17 10"),
    Next("M9 6L15 12L9 18"),
    Back("M15 6L9 12L15 18"),
    More("M5 12h.3 M12 12h.3 M19 12h.3"),
    Scan("M3 9V5Q3 3 5 3H9 M15 3H19Q21 3 21 5V9 M21 15V19Q21 21 19 21H15 M9 21H5Q3 21 3 19V15 M5 12H19"),
    List("M4 6H5 M4 12H5 M4 18H5 M9 6H20 M9 12H20 M9 18H20"),
    Board("M3 4H11V13H3Z M15 4H21V9H15Z M3 17H11V20H3Z M15 13H21V20H15Z"),
    Note("M5 5Q5 3 7 3H17Q19 3 19 5V15L13 21H7Q5 21 5 19Z M13 21V15H19 M9 8H15 M9 11.5H13"),
    Checklist("M3 6L5 8L9 3 M12 6H21 M3 13L5 15L9 10 M12 13H21 M4 20H7 M12 20H21"),
    Task("M20 12V18Q20 21 17 21H6Q3 21 3 18V7Q3 4 6 4H15 M8 11L12 15L21 5"),
    Circle("M12 3A9 9 0 1 1 11.99 3"),
    Check("M5 12L10 17L19 7"),
    Up("M12 20V4M5 11L12 4L19 11"),
    Plus("M12 4V20 M4 12H20"),
    Close("M6 6L18 18 M6 18L18 6"),
    Copy("M9 9H20V21H9ZM5 15H3V3H14V5"),
    Style("M4 18L10 5L16 18 M6 14H14 M17 6H21 M19 4V8 M3 21H21"),
    Full("M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15"),
    Shrink("M9 3V9H3 M15 3V9H21 M21 15H15V21 M3 15H9V21"),
    Resize("M4 10V4H10 M14 4H20V10 M20 14V20H14 M10 20H4V14 M8 16L16 8"),
    Fit("M9 4H4V9 M15 4H20V9 M4 15V20H9 M15 20H20V15 M9 9H15V15H9Z"),
    Branch("M5 4V14Q5 18 9 18H19 M5 8H19 M16 5L19 8L16 11 M16 15L19 18L16 21"),
    Save("M4 14V19Q4 21 6 21H18Q20 21 20 19V14 M12 3V15 M7 10L12 15L17 10"),
    Import("M4 14V19Q4 21 6 21H18Q20 21 20 19V14 M12 15V3 M7 8L12 3L17 8"),
    Folder("M3 7Q3 5 5 5H10L13 8H19Q21 8 21 10V18Q21 20 19 20H5Q3 20 3 18Z M3 10H21"),
    Layers("M12 3L2 8L12 13L22 8Z M2 12L12 17L22 12 M2 16L12 21L22 16"),
    Info("M12 3A9 9 0 1 1 11.99 3 M12 11V16 M12 7.5V7.8");
    val path:Path by lazy { requireNotNull(PathParser.createPathFromPathData(d)) }
}
class Icon(c:Context,var mark:Mark,var tint:Int,val side:Int):View(c) {
    private val paint=Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style=Paint.Style.STROKE
        strokeCap=Paint.Cap.ROUND
        strokeJoin=Paint.Join.ROUND
    }
    override fun onDraw(canvas:Canvas) {
        val s=context.dp(side).toFloat()
        canvas.translate((width-s)/2f,(height-s)/2f)
        canvas.scale(s/24f,s/24f)
        paint.color=tint
        paint.strokeWidth=if(mark==Mark.More) 3.5f else 1.85f
        canvas.drawPath(mark.path,paint)
    }
}
fun Context.icon(mark:Mark,tint:Int=ink,size:Int=22)=Icon(this,mark,tint,size)
fun Context.action(mark:Mark,desc:String,tint:Int=ink,size:Int=22,color:Int=Color.TRANSPARENT,click:()->Unit) =
    icon(mark,tint,size).apply { contentDescription=desc; touch(color,32,click) }

fun Context.pill(text:String,primary:Boolean=true,click:()->Unit)=txt(text,16,if(primary) white else green,true).apply {
    gravity=Gravity.CENTER
    minHeight=dp(48)
    pad(15,9)
    touch(if(primary) green else fog,24,click)
}

/** Shared rounded action sheet. The title and all actions remain reachable with a small keyboard viewport. */
class Sheet(val host:Activity, title:String,footer:View?=null,scrollBody:Boolean=true):Dialog(host) {
    val body=host.panel()
    init {
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        val scroll=ScrollView(host).apply {
            isFillViewport=false
            isVerticalScrollBarEnabled=false
            if(scrollBody)addView(body)
            background=host.round(white,27)
        }
        body.pad(18,15)
        val heading=host.panel(true)
        heading.addView(host.txt(title,20,ink,true).apply { pad(7,4);androidx.core.view.ViewCompat.setAccessibilityHeading(this,true) },stretch())
        heading.cell(host.action(Mark.Close,"关闭",muted,19) { dismiss() })
        body.addView(heading)
        body.gap(8)
        if(footer==null) setContentView(scroll)
        else setContentView(host.panel().apply {
            background=host.round(white,27)
            addView(if(scrollBody)scroll else body,LinearLayout.LayoutParams(-1,-2,1f))
            addView(footer)
        })
        setCanceledOnTouchOutside(true)
        window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setGravity(Gravity.BOTTOM)
            setDimAmount(.25f)
            setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        }
    }
    fun explain(text:String) {
        body.addView(host.txt(text,14,muted).apply { pad(7,6); setLineSpacing(host.dp(4).toFloat(),1f) })
    }
    fun item(mark:Mark,title:String,subtitle:String="",active:Boolean=false,destructive:Boolean=false,click:()->Unit) {
        val row=host.panel(true)
        row.pad(9,8)
        row.minimumHeight=host.dp(56)
        row.cell(host.icon(mark,if(destructive)danger else green,21),30)
        row.gap(10)
        val labels=host.panel()
        labels.addView(host.txt(title,16,if(destructive)danger else if(active)green else ink,true))
        if(subtitle.isNotEmpty()) labels.addView(host.txt(subtitle,13,muted))
        row.addView(labels,stretch())
        row.cell(host.icon(if(active)Mark.Check else Mark.Next,if(active)green else muted,17),26)
        row.touch(if(active) mint else Color.TRANSPARENT,16) { dismiss(); click() }
        body.addView(row)
    }
    fun destructive(text:String,click:()->Unit) {
        body.gap(8)
        body.addView(host.txt(text,16,white,true).apply {
            gravity=Gravity.CENTER; minHeight=host.dp(48); pad(14,8)
            touch(danger,24) { dismiss(); click() }
        })
        body.gap(5)
        body.addView(host.pill("取消",false) { dismiss() })
    }
    fun confirm(text:String,click:()->Unit) {
        body.gap(12)
        body.addView(host.pill(text) { dismiss(); click() })
        body.gap(4)
    }
    override fun show() {
        super.show()
        window?.apply {
            setLayout(minOf(host.resources.displayMetrics.widthPixels-host.dp(20),host.dp(500)),-2)
            attributes=attributes.apply { y=host.dp(12) }
            decorView.appear(34)
        }
    }
}
