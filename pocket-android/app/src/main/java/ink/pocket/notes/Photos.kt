package ink.pocket.notes

import android.app.Dialog
import android.content.Context
import android.graphics.*
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.util.AtomicFile
import android.util.LruCache
import android.view.*
import android.widget.*
import androidx.exifinterface.media.ExifInterface
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.max

/** A staged file is private scratch space. Only confirmed, referenced images become durable. */
class Photos(context:Context) {
    val dir=File(context.filesDir,"photos")
    private val staging=File(context.cacheDir,"photo-drafts")
    private val resolver=context.contentResolver
    private fun file(base:File,key:String):File {
        require(PhotoArchive.isKey(key))
        return File(base,key)
    }
    private fun persist(path:File,bytes:ByteArray) {
        val file=AtomicFile(path)
        val stream=file.startWrite()
        try { stream.write(bytes); file.finishWrite(stream) }
        catch(e:Exception) { file.failWrite(stream); throw e }
    }
    private fun bounds(path:File)=BitmapFactory.Options().apply {
        inJustDecodeBounds=true
        inSampleSize=1
        BitmapFactory.decodeFile(path.path,this)
        require(outWidth>0 && outHeight>0 && outWidth.toLong()*outHeight<=160_000_000L)
        inJustDecodeBounds=false
    }
    fun pick(uri:Uri):String {
        require(uri.scheme=="content")
        staging.mkdirs()
        val tmp=File.createTempFile("pick-",".tmp",staging)
        try {
            requireNotNull(resolver.openInputStream(uri)).use { input ->
                tmp.outputStream().use { out->
                    val buf=ByteArray(32768)
                    var total=0L
                    while(true) {
                        val n=input.read(buf)
                        if(n<0) break
                        total+=n
                        require(total<=64*1024*1024)
                        out.write(buf,0,n)
                    }
                }
            }
            return normalize(tmp)
        } finally { tmp.delete() }
    }
    // Reuse an already supported image byte for byte. This avoids encoding a
    // phone JPEG again on each round trip and avoids racing promotion of the same key.
    fun syncPhoto(tmp:File):String {
        if(tmp.length() in 1..PhotoArchive.MAX_IMAGE.toLong()) {
            val key=tmp.name
            require(PhotoArchive.isKey(key))
            val stored=file(dir,key)
            if(stored.isFile && PhotoArchive.hash(stored.readBytes())==key)return key
            val opts=bounds(tmp)
            if(opts.outWidth<=2048 && opts.outHeight<=2048 && opts.outMimeType in setOf("image/jpeg","image/png")) {
                stage(key,tmp.readBytes())
                return key
            }
        }
        return normalize(tmp)
    }
    fun normalize(tmp:File):String {
            val options=bounds(tmp)
            while(max(options.outWidth,options.outHeight)/options.inSampleSize>3072) options.inSampleSize*=2
            val photo=requireNotNull(BitmapFactory.decodeFile(tmp.path,options))
            val exif=runCatching { ExifInterface(tmp) }.getOrNull()
            val matrix=Matrix().apply {
                if(exif?.isFlipped==true) postScale(-1f,1f)
                postRotate(exif?.rotationDegrees?.toFloat() ?: 0f)
                val factor=minOf(1f,2048f/max(photo.width,photo.height))
                postScale(factor,factor)
            }
            var bitmap=Bitmap.createBitmap(photo,0,0,photo.width,photo.height,matrix,true)
            if(bitmap!==photo) photo.recycle()
            while(true) {
                val output=ByteArrayOutputStream()
                val type=if(bitmap.hasAlpha()) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG
                check(bitmap.compress(type,88,output))
                if(output.size()<=PhotoArchive.MAX_IMAGE) {
                    bitmap.recycle()
                    val bytes=output.toByteArray()
                    val key=PhotoArchive.hash(bytes)
                    persist(file(staging,key),bytes)
                    return key
                }
                val small=Bitmap.createScaledBitmap(bitmap,max(1,bitmap.width*3/4),max(1,bitmap.height*3/4),true)
                bitmap.recycle()
                bitmap=small
            }
    }
    fun stage(key:String,bytes:ByteArray) {
        val opts=BitmapFactory.Options().apply { inJustDecodeBounds=true }
        BitmapFactory.decodeByteArray(bytes,0,bytes.size,opts)
        require(opts.outWidth in 1..2048 && opts.outHeight in 1..2048)
        require(opts.outMimeType in setOf("image/jpeg","image/png"))
        opts.inJustDecodeBounds=false
        opts.inSampleSize=4
        requireNotNull(BitmapFactory.decodeByteArray(bytes,0,bytes.size,opts)).recycle()
        val dest=file(dir,key)
        if(!dest.exists() || PhotoArchive.hash(dest.readBytes())!=key) persist(file(staging,key),bytes)
    }
    fun discard(keys:Set<String>) {
        for(key in keys) file(staging,key).delete()
    }
    fun expireDrafts() {
        val limit=System.currentTimeMillis()-24L*60*60*1000
        staging.listFiles()?.filter { it.isFile && it.lastModified()<limit }?.forEach { it.delete() }
    }
    fun bytes(key:String):ByteArray {
        val src=file(dir,key)
        return (if(src.isFile) src.readBytes() else runCatching { file(staging,key).readBytes() }.getOrElse { src.readBytes() }).also {
            require(it.size in 1..PhotoArchive.MAX_IMAGE && PhotoArchive.hash(it)==key)
        }
    }
    fun promote(keys:Set<String>) {
        for(key in keys) {
            val dest=file(dir,key)
            val tmp=file(staging,key)
            if(tmp.exists()) {
                val value=tmp.readBytes()
                require(PhotoArchive.hash(value)==key)
                if(!dest.exists() || PhotoArchive.hash(dest.readBytes())!=key) persist(dest,value)
                check(dest.isFile && PhotoArchive.hash(dest.readBytes())==key)
                tmp.delete()
            } else require(dest.isFile)
        }
    }
    fun release(keys:Set<String>) {
        for(key in keys) {
            file(dir,key).delete()
            file(staging,key).delete()
            thumbs.remove(key)
        }
    }
    companion object {
        private val reader=Executors.newFixedThreadPool(2)
        private val thumbs=object:LruCache<String,Bitmap>(12*1024*1024) {
            override fun sizeOf(key:String,value:Bitmap)=value.allocationByteCount
        }
        fun show(target:ImageView,key:String,large:Boolean=false) {
            target.tag=key
            target.contentDescription=if(large) "图片预览" else "查看配图"
            target.setImageDrawable(null)
            if(!large) thumbs.get(key)?.let { target.setImageBitmap(it); return }
            val files=Photos(target.context.applicationContext)
            reader.execute {
                val decoded=runCatching {
                    val bytes=files.bytes(key)
                    val opts=BitmapFactory.Options().apply { inSampleSize=1; inJustDecodeBounds=true }
                    BitmapFactory.decodeByteArray(bytes,0,bytes.size,opts)
                    require(opts.outWidth in 1..2048 && opts.outHeight in 1..2048)
                    opts.inJustDecodeBounds=false
                    if(!large) while(max(opts.outWidth,opts.outHeight)/opts.inSampleSize>960) opts.inSampleSize*=2
                    BitmapFactory.decodeByteArray(bytes,0,bytes.size,opts)
                }.getOrNull()
                if(decoded!=null && !large) thumbs.put(key,decoded)
                target.post {
                    if(target.tag==key) {
                        target.setImageBitmap(decoded)
                        if(decoded==null) {
                            target.contentDescription="图片暂时无法读取"
                            target.setImageResource(android.R.drawable.ic_menu_report_image)
                        }
                    }
                }
            }
        }
    }
}

/** Keep the full image visible and reserve its last measured aspect ratio on cold start. */
fun Context.picture(key:String,onBoard:Boolean=false):ImageView {
    val sizes=getSharedPreferences("picture-aspect",Context.MODE_PRIVATE)
    return object:ImageView(this) {
        var ratio=sizes.getFloat(key,1f)
        override fun setImageBitmap(b:Bitmap?) {
            if(b!=null && b.width>0) {
                val next=b.height.toFloat()/b.width
                if(kotlin.math.abs(next-ratio)>.002f) {
                    ratio=next
                    sizes.edit().putFloat(key,next).apply()
                    requestLayout()
                }
            }
            super.setImageBitmap(b)
        }
        override fun onMeasure(w:Int,h:Int) {
            val width=MeasureSpec.getSize(w)
            val height=(width*ratio).toInt().coerceIn(context.dp(60),context.dp(if(onBoard)344 else 228))
            setMeasuredDimension(width,resolveSize(height,h))
        }
    }.apply {
        scaleType=ImageView.ScaleType.FIT_CENTER
        background=round(fog,13)
        clipToOutline=true
        Photos.show(this,key)
        setOnClickListener { previewPhoto(key) }
    }
}
fun Context.thumb(radius:Int=13)=ImageView(this).apply {
    scaleType=ImageView.ScaleType.CENTER_CROP
    background=round(fog,radius)
    clipToOutline=true
}
fun Context.previewPhoto(key:String) {
    val dialog=Dialog(this,android.R.style.Theme_Material_NoActionBar_Fullscreen)
    val screen=FrameLayout(this)
    val image=ImageView(this).apply { scaleType=ImageView.ScaleType.FIT_CENTER }
    val pinch=ScaleGestureDetector(this,object:ScaleGestureDetector.SimpleOnScaleGestureListener(){
        override fun onScale(detector:ScaleGestureDetector):Boolean {
            image.scaleX=(image.scaleX*detector.scaleFactor).coerceIn(1f,5f)
            image.scaleY=image.scaleX
            return true
        }
    })
    val taps=GestureDetector(this,object:GestureDetector.SimpleOnGestureListener(){
        override fun onDown(e:MotionEvent)=true
        override fun onSingleTapConfirmed(e:MotionEvent):Boolean { dialog.dismiss();return true }
        override fun onDoubleTap(e:MotionEvent):Boolean {
            val z=if(image.scaleX>1f) 1f else 2.4f
            image.animate().scaleX(z).scaleY(z).translationX(0f).translationY(0f).setDuration(motion()).start()
            return true
        }
        override fun onScroll(e1:MotionEvent?,e2:MotionEvent,dx:Float,dy:Float):Boolean {
            if(!pinch.isInProgress) {
                val x=image.width*(image.scaleX-1)/2
                val y=image.height*(image.scaleY-1)/2
                image.translationX=(image.translationX-dx).coerceIn(-x,x)
                image.translationY=(image.translationY-dy).coerceIn(-y,y)
            }
            return true
        }
    })
    screen.setOnTouchListener { _,e->
        pinch.onTouchEvent(e)
        taps.onTouchEvent(e)
        if(e.actionMasked==MotionEvent.ACTION_UP && image.scaleX==1f) {
            image.translationX=0f; image.translationY=0f
        }
        true
    }
    screen.addView(image)
    screen.addView(action(Mark.Close,"关闭预览",white,22,0x99000000.toInt()) { dialog.dismiss() },
        FrameLayout.LayoutParams(dp(46),dp(46),Gravity.TOP or Gravity.END).apply { setMargins(0,dp(36),dp(18),0) })
    Photos.show(image,key,true)
    dialog.setContentView(screen)
    dialog.window?.setBackgroundDrawable(ColorDrawable(Color.BLACK))
    dialog.show()
}
