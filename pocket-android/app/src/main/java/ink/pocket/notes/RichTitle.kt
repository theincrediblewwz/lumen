package ink.pocket.notes

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.*
import android.os.Build
import android.text.SpannableString
import android.text.style.LeadingMarginSpan
import android.util.LruCache
import android.view.*
import android.webkit.*
import android.widget.*
import org.json.JSONObject
import java.util.Locale

val NodeLook.background get()=if(bg.isEmpty())white else Color.parseColor(bg)
val NodeLook.foreground get()=if(bg.isEmpty())ink else if(Color.luminance(background)<.179f)white else Color.BLACK
val NodeLook.accent get()=if(bg.isEmpty())green else foreground
val NodeLook.face get()=when(family) {
    "mono"->Typeface.MONOSPACE
    "serif"->Typeface.SERIF
    "sans"->Typeface.SANS_SERIF
    else->Typeface.DEFAULT
}
fun Context.tagLabel(look:NodeLook)=txt(look.label,look.labelSize,ink,true).apply {
    val fill=Color.parseColor(look.labelColor)
    setTextColor(if(Color.luminance(fill)<.179f)white else Color.BLACK)
    pad(10,3)
    background=round(fill,11)
}
private val syntax=Regex("""[\\$*#~^_\x60<>\[\]|=≤≥≠]|(?m)^\s*(?:\d+[.)]|[-+])\s|[A-Za-z0-9][+/-][A-Za-z0-9]|https?://|&\w+;|[｜∣│❙]""")
internal data class Request(val text:String,val px:Float,val family:String,val color:Int,
                            val task:Boolean,val done:Boolean,val width:Int)

internal data class Raster(val pixels:Bitmap,val height:Int)

/** Plain notes stay native. Rich titles use the desktop parser, one offline compositor per activity. */
@SuppressLint("AppCompatCustomView")
class RichTitle(c:Context,private val raw:String,private val look:NodeLook,private val task:Boolean=false,
    private val done:Boolean=false,bold:Boolean=false):TextView(c) {
    private val rich=syntax.containsMatchIn(raw)
    private var raster:java.lang.ref.WeakReference<Bitmap>?=null
    private var rasterHeight=0
    private var submitted=false
    private val destination=Rect()
    private val imagePaint=Paint(Paint.FILTER_BITMAP_FLAG)
    private var request:Request?=null
    private val renderer get()=(context as? Main)?.renderer
    init {
        textSize=look.size.toFloat()
        setTextColor(if(done && look.bg.isEmpty())muted else look.foreground)
        typeface=Typeface.create(look.face,if(bold)Typeface.BOLD else Typeface.NORMAL)
        paint.isStrikeThruText=done
        setLineSpacing(c.dp(4).toFloat(),1f)
        text=if(task && raw.isNotEmpty())SpannableString(raw).apply {
            setSpan(LeadingMarginSpan.Standard(c.dp(32),0),0,raw.indexOf('\n').takeIf { it>=0 }?.plus(1) ?: raw.length,0)
        } else raw
        if(task) minHeight=c.dp(30)
        if(Build.VERSION.SDK_INT>=29) breakStrategy=android.graphics.text.LineBreaker.BREAK_STRATEGY_BALANCED
    }
    private val submit=Runnable {
        if(isAttachedToWindow && width>0 && rich) {
            val spec=Request(raw,textSize,look.family,currentTextColor,task,done,width)
            request=spec
            submitted=true
            renderer?.enqueue(this,spec)
        }
    }
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if(rich)submitted=false
    }
    override fun onDetachedFromWindow() {
        removeCallbacks(submit)
        if(rich)renderer?.forget(this)
        super.onDetachedFromWindow()
    }
    override fun onSizeChanged(w:Int,h:Int,oldw:Int,oldh:Int) {
        super.onSizeChanged(w,h,oldw,oldh)
        if(rich && w!=oldw) {
            request=null
            raster=null
            rasterHeight=0
            submitted=false
            removeCallbacks(submit)
            if(oldw!=0) { submitted=true;postDelayed(submit,90) }
        }
    }
    override fun onMeasure(w:Int,h:Int) {
        super.onMeasure(w,h)
        if(rasterHeight>0 && request?.width==measuredWidth)
            setMeasuredDimension(measuredWidth,resolveSize(maxOf(minHeight,rasterHeight),h))
    }
    internal fun display(spec:Request,b:Raster) {
        if(request!=spec || width!=spec.width || !isAttachedToWindow)return
        raster=java.lang.ref.WeakReference(b.pixels)
        submitted=false
        if(rasterHeight!=b.height) { rasterHeight=b.height;requestLayout() }
        invalidate()
    }
    override fun onDraw(canvas:Canvas) {
        val bitmap=raster?.get()
        if(bitmap==null || request?.width!=width) {
            super.onDraw(canvas)
            // A board can hold thousands of nodes. Only enqueue visible text.
            if(rich && !submitted && width>0) {
                submitted=true
                post(submit)
            }
        } else {
            destination.set(0,0,width,rasterHeight)
            canvas.drawBitmap(bitmap,null,destination,imagePaint)
        }
    }
}

class NodeRenderer(private val activity:Main) {
    private val cache=object:LruCache<Request,Raster>(16*1024*1024) {
        override fun sizeOf(key:Request,value:Raster)=value.pixels.allocationByteCount
    }
    private val queue=linkedMapOf<RichTitle,Request>()
    private var view:WebView?=null
    private var loaded=false
    private var stopped=false
    private var working=false
    private var sequence=0L
    fun forget(label:RichTitle) { queue.remove(label) }
    internal fun enqueue(label:RichTitle,spec:Request) {
        cache.get(spec)?.let { label.display(spec,it);return }
        if(stopped || spec.width !in 16..6144)return
        queue[label]=spec
        if(view==null) runCatching { open() }.onFailure { close() }
        dispatch()
    }
    @SuppressLint("SetJavaScriptEnabled")
    private fun open() {
        val w=WebView(activity)
        view=w
        w.settings.apply {
            javaScriptEnabled=true
            blockNetworkLoads=true
            allowFileAccess=false
            allowContentAccess=false
            domStorageEnabled=false
            javaScriptCanOpenWindowsAutomatically=false
            textZoom=100
            cacheMode=WebSettings.LOAD_NO_CACHE
        }
        w.importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        w.isFocusable=false
        w.isFocusableInTouchMode=false
        w.isClickable=false
        w.setBackgroundColor(Color.TRANSPARENT)
        w.webViewClient=object:WebViewClient() {
            override fun shouldOverrideUrlLoading(view:WebView,request:WebResourceRequest)=true
            override fun shouldInterceptRequest(v:WebView,r:WebResourceRequest):WebResourceResponse? {
                if(r.url.scheme=="data")return null
                return WebResourceResponse("text/plain","UTF-8",java.io.ByteArrayInputStream(byteArrayOf()))
            }
            override fun onPageFinished(v:WebView,url:String) { loaded=true;dispatch() }
            override fun onRenderProcessGone(v:WebView,detail:RenderProcessGoneDetail):Boolean { close();return true }
        }
        // Behind the opaque native root. No JavaScript interface and no file or network origin.
        val hidden=object:FrameLayout(activity) {
            override fun dispatchPopulateAccessibilityEvent(event:android.view.accessibility.AccessibilityEvent)=false
        }.apply {
            importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            isFocusable=false
            descendantFocusability=ViewGroup.FOCUS_BLOCK_DESCENDANTS
            addView(w,FrameLayout.LayoutParams(1,1))
        }
        activity.findViewById<ViewGroup>(android.R.id.content).addView(hidden,0,FrameLayout.LayoutParams(-1,-1))
        val html=activity.assets.open("reader.html").use { it.readBytes() }
        w.loadData(android.util.Base64.encodeToString(html,android.util.Base64.NO_WRAP),"text/html","base64")
    }
    private fun dispatch() {
        val w=view ?: return
        if(stopped || working || !loaded)return
        while(queue.isNotEmpty()) {
            val (label,spec)=queue.entries.first()
            queue.remove(label)
            if(!label.isAttachedToWindow)continue
            val cached=cache.get(spec)
            if(cached!=null) { label.display(spec,cached);continue }
            working=true
            val seq=++sequence
            fun finish() {
                if(seq!=sequence)return
                sequence++
                working=false
                w.post { dispatch() }
            }
            val timeout=Runnable { finish() }
            w.postDelayed(timeout,4500)
            fun capture(h:Int) {
                if(h !in 2..48000) { finish();return }
                w.layoutParams=FrameLayout.LayoutParams(spec.width,h)
                w.postOnAnimation {
                    if(seq!=sequence)return@postOnAnimation
                    w.postVisualStateCallback(seq,object:WebView.VisualStateCallback() {
                        override fun onComplete(id:Long) {
                            if(seq!=sequence)return
                            val scale=minOf(1f,8190f/h,kotlin.math.sqrt(2400000f/spec.width/h))
                            val bitmap=Bitmap.createBitmap(maxOf(1,(spec.width*scale).toInt()),
                                maxOf(1,(h*scale).toInt()),Bitmap.Config.ARGB_8888)
                            w.draw(Canvas(bitmap).apply { scale(scale,scale) })
                            val picture=Raster(bitmap,h)
                            cache.put(spec,picture)
                            label.display(spec,picture)
                            w.removeCallbacks(timeout)
                            finish()
                        }
                    })
                }
            }
            fun waitForFonts() {
                if(seq!=sequence)return
                w.evaluateJavascript("window.ready || 0") { answer->
                    if(seq==sequence) {
                        val h=answer.toIntOrNull() ?: -1
                        if(h==0) w.postDelayed({ waitForFonts() },24) else capture(h)
                    }
                }
            }
            w.layoutParams=FrameLayout.LayoutParams(spec.width,activity.dp(96))
            val data=JSONObject().put("text",spec.text).put("family",spec.family)
                .put("size",(spec.px/w.resources.displayMetrics.density).toDouble())
                .put("task",spec.task).put("done",spec.done)
                .put("color",String.format(Locale.US,"#%06x",spec.color and 0xffffff))
            w.postOnAnimation {
                if(seq!=sequence)return@postOnAnimation
                w.postVisualStateCallback(seq,object:WebView.VisualStateCallback() {
                    override fun onComplete(id:Long) {
                        if(seq!=sequence)return
                        w.evaluateJavascript("window.prepare("+seq+","+data+");void 0") { waitForFonts() }
                    }
                })
            }
            return
        }
    }
    fun close() {
        stopped=true;sequence++
        queue.clear();cache.evictAll()
        view?.let {
            val hidden=it.parent as? ViewGroup
            (hidden?.parent as? ViewGroup)?.removeView(hidden)
            hidden?.removeView(it)
            it.destroy()
        }
        view=null
    }
}
