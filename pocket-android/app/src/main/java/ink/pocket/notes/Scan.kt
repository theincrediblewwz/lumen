package ink.pocket.notes

import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import android.widget.*
import androidx.activity.ComponentActivity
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
        val hint = TextView(this).apply {
            text = "对准电脑上的同步二维码  ·  点此取消"
            textSize = 17f
            setTextColor(-1)
            setBackgroundColor(0xbb112822.toInt())
            gravity = Gravity.CENTER
            setPadding(24,60,24,100)
            setOnClickListener { finish() }
        }
        frame.addView(hint, FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM))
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
            } catch (_:Exception) { hint.text = "相机不可用，点此返回" }
        },ContextCompat.getMainExecutor(this))
    }
    override fun onDestroy() { super.onDestroy(); worker.shutdown() }
}
