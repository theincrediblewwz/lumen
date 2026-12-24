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

fun decode(bytes:ByteArray, width:Int, height:Int, stride:Int):String {
    val frame = PlanarYUVLuminanceSource(bytes,stride,height,0,0,width,height,false)
    return QRCodeReader().decode(BinaryBitmap(HybridBinarizer(frame))).text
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
        val hint=txt("对准 Mac 的同步二维码",17,white,true).apply {
            gravity=Gravity.CENTER
        }
        val help=panel().apply {
            gravity=Gravity.CENTER
            background=round(0xe01a302d.toInt(),22)
            pad(15,15)
            addView(hint)
            addView(txt("Mac 菜单 → 随手记收件箱",14,0xffd3ede2.toInt()).apply {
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
                                setResult(RESULT_OK,Intent().putExtra("qr", raw))
                                finish()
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
    override fun onDestroy() { super.onDestroy(); worker.shutdown() }
}
