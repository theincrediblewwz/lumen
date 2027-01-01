package ink.pocket.notes

import android.content.Context
import android.os.Build
import java.net.HttpURLConnection

// Optional system HTTP implementation, only for relay HTTPS requests.
// Leave the app-wide URL handler, network selection and TLS verification alone.
internal object RelayPlatform {
    fun prepare(ctx:Context) {
        if(Build.VERSION.SDK_INT>=34) {
            val app=ctx.applicationContext
            RelayRoute.platform={url->Engine.get(app).openConnection(url) as HttpURLConnection}
        }
    }
    @androidx.annotation.RequiresApi(34)
    private object Engine {
        private var client:android.net.http.HttpEngine?=null
        @Synchronized fun get(context:Context):android.net.http.HttpEngine =
            client?:android.net.http.HttpEngine.Builder(context).build().also {client=it}
    }
}
