package ink.pocket.notes

import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.core.view.*
import androidx.camera.core.*
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors
import com.google.zxing.*
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader

private fun readQr(bitmap:BinaryBitmap):String {
    val reader=QRCodeReader()
    return try { reader.decode(bitmap).text }
    catch(_:com.google.zxing.ReaderException) {
        // A clean screenshot with no perspective may confuse finder detection.
        reader.decode(bitmap,mapOf(com.google.zxing.DecodeHintType.PURE_BARCODE to true)).text
    }
}

fun decode(bytes:ByteArray, width:Int, height:Int, stride:Int):String {
    val frame = PlanarYUVLuminanceSource(bytes,stride,height,0,0,width,height,false)
    return readQr(BinaryBitmap(HybridBinarizer(frame)))
}

class Scan: ComponentActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var found = false
    override fun onCreate(saved:Bundle?) {
        super.onCreate(saved)
        val preview = PreviewView(this)
        val frame = FrameLayout(this)
        frame.addView(preview)
        WindowCompat.setDecorFitsSystemWindows(window,false)
        val back=action(Mark.Back,"返回",white,24,0xb51b332f.toInt()) { finish() }
        var transport=saved?.getString("transport") ?: "tailscale"
        val hint=txt("",15,white,true).apply { gravity=Gravity.CENTER }
        val modes=panel(true).apply { pad(3); background=round(fog,28) }
        val tail=txt("Tailscale",15,green,true)
        val lan=txt("局域网",15,green,true)
        fun select(route:String) {
            transport=route
            intent.putExtra("transport",route)
            for((v,key) in listOf(tail to "tailscale",lan to "lan")) {
                v.isSelected=key==route
                v.gravity=Gravity.CENTER
                v.setTextColor(if(v.isSelected)white else green)
                v.touch(if(v.isSelected)green else android.graphics.Color.TRANSPARENT,24) { select(key) }
            }
            hint.text=if(route=="tailscale") "两台设备连接同一 Tailscale 网络" else "手机与 Mac 连接同一局域网"
            hint.appear(4)
        }
        modes.addView(tail,stretch(dp(48)))
        modes.addView(lan,stretch(dp(48)))
        val relay=intent.getBooleanExtra("relay",false)
        select(transport)
        if(relay) {modes.visibility=android.view.View.GONE;hint.text="扫描随手记快传连接码"}
        val help=panel().apply {
            gravity=Gravity.CENTER
            background=round(0xe01a302d.toInt(),22)
            pad(15,15)
            addView(modes)
            gap(10)
            addView(hint)
            addView(txt(if(relay)"在电脑上打开随手记，点击连接设备" else "Mac 设备同步或收件箱 · 选择相同方式",14,0xffd3ede2.toInt()).apply {
                pad(2,4);gravity=Gravity.CENTER
            })
        }
        val overlay=FrameLayout(this)
        overlay.addView(back,FrameLayout.LayoutParams(dp(48),dp(48),Gravity.TOP or Gravity.START))
        overlay.addView(help,FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM))
        frame.addView(overlay)
        ViewCompat.setOnApplyWindowInsetsListener(overlay) { v,insets ->
            val bars=insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(bars.left+dp(18),bars.top+dp(12),bars.right+dp(18),bars.bottom+dp(20))
            insets
        }
        setContentView(frame)
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            if(isDestroyed || isFinishing) return@addListener
            try {
                val camera = future.get()
                val view = Preview.Builder().build().also { it.setSurfaceProvider(preview.surfaceProvider) }
                val analysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                analysis.setAnalyzer(worker) { image ->
                    try {
                        if(!found) {
                            val plane = image.planes[0]
                            val bytes = ByteArray(plane.buffer.remaining())
                            plane.buffer.get(bytes)
                            val raw = decode(bytes,image.width,image.height,plane.rowStride)
                            found = true
                            runOnUiThread {
                                if(isFinishing || isDestroyed) return@runOnUiThread
                                if(RelayWire.parse(raw)!=null) {
                                    setResult(RESULT_OK,Intent().putExtra("qr",raw).putExtra("transport","relay"))
                                    finish()
                                    return@runOnUiThread
                                }
                                if(relay){hint.text="请使用快传连接码";hint.postDelayed({found=false},950);return@runOnUiThread}
                                val channel=runCatching {
                                    if(org.json.JSONObject(raw).optString("v")=="lumen2")DeviceTicket.scan(raw).let {
                                        it.second.fill(0);it.first.transport
                                    } else Ticket(raw).transport
                                }.getOrNull()
                                if(channel!=transport) {
                                    hint.text=when(channel) {
                                        "lan" -> "这是局域网码，请切换到局域网"
                                        "tailscale" -> "这是 Tailscale 码，请切换到 Tailscale"
                                        else -> "请扫描 Mac 设备同步或收件箱的二维码"
                                    }
                                    hint.postDelayed({ found=false },950)
                                } else {
                                    setResult(RESULT_OK,Intent().putExtra("qr",raw).putExtra("transport",transport))
                                    finish()
                                }
                            }
                        }
                    } catch (_:ReaderException) {
                        // Keep scanning until a complete QR is visible.
                    } finally { image.close() }
                }
                val lens = if(camera.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA))
                    CameraSelector.DEFAULT_BACK_CAMERA else CameraSelector.DEFAULT_FRONT_CAMERA
                camera.bindToLifecycle(this,lens,view,analysis)
            } catch (_:Exception) { hint.text = "相机不可用，请点左上角返回" }
        },ContextCompat.getMainExecutor(this))
    }
    override fun onSaveInstanceState(out:Bundle) {
        out.putString("transport",intent.getStringExtra("transport"))
        super.onSaveInstanceState(out)
    }
    override fun onDestroy() { super.onDestroy(); worker.shutdown() }
}

/** Decode a user-selected image locally. No raw code, filename or URI is persisted. */
internal fun readDeviceQr(c:android.content.Context,uri:android.net.Uri):String {
    require(uri.scheme=="content")
    val opts=android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds=true }
    fun decodeBitmap()=requireNotNull(c.contentResolver.openInputStream(uri)).use {
        android.graphics.BitmapFactory.decodeStream(it,null,opts)
    }
    decodeBitmap()
    require(opts.outWidth>0 && opts.outHeight>0)
    opts.inJustDecodeBounds=false
    opts.inSampleSize=1
    while(maxOf(opts.outWidth,opts.outHeight)/opts.inSampleSize>2200)opts.inSampleSize*=2
    val b=requireNotNull(decodeBitmap())
    try {
        val pixels=IntArray(b.width*b.height)
        b.getPixels(pixels,0,b.width,0,0,b.width,b.height)
        val source=RGBLuminanceSource(b.width,b.height,pixels)
        return readQr(BinaryBitmap(HybridBinarizer(source)))
    } finally { b.recycle() }
}
