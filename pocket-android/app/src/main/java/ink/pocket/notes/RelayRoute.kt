package ink.pocket.notes

import java.io.IOException
import java.net.ConnectException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.URL
import java.net.HttpURLConnection
import java.net.UnknownHostException
import java.security.GeneralSecurityException
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLException

// The two configured Workers share a database. Probe anonymously, then register
// exactly once. Do not hand a credential to a discovered host or follow redirects.
internal object RelayRoute {
    private val worker=Regex("https://[a-z0-9-]{1,63}\\.([a-z0-9-]{1,63})\\.workers\\.dev")
    @Volatile var platform:((URL)->HttpURLConnection)?=null
    data class Target(val site:String,val modern:Boolean=false)
    fun open(url:URL,modern:Boolean):HttpURLConnection {
        require(url.protocol=="https")
        if(modern)platform?.let { return it(url) }
        return url.openConnection() as HttpsURLConnection
    }
    private fun probe(target:Target) {
        val connection=open(URL(target.site+"/api/notes"),target.modern)
        try {
            connection.instanceFollowRedirects=false
            connection.useCaches=false
            connection.connectTimeout=3200
            connection.readTimeout=3500
            // A missing credential is rejected before accessing the inbox.
            if(connection.responseCode!=401 || connection.contentType?.substringBefore(';')!="application/json")
                error("该网址没有正常响应快传请求。请先在浏览器检查网址。")
        } finally { connection.disconnect() }
    }
    fun choose(site:String,primary:String,alternate:String,check:(Target)->Unit=::probe):Target {
        val account=worker.matchEntire(site)?.groupValues?.get(1)?:error("快传网址格式不正确")
        val backup=alternate.takeIf { site==primary && it!=site && worker.matchEntire(it)?.groupValues?.get(1)==account }
        val sites=mutableListOf(Target(site))
        if(platform!=null)sites.add(Target(site,true))
        backup?.let { sites.add(Target(it)) }
        val pool=Executors.newFixedThreadPool(sites.size)
        try {
            val results=ExecutorCompletionService<Pair<Target,Throwable?>>(pool)
            val start=System.nanoTime()
            sites.forEachIndexed { i,url->
                results.submit(java.util.concurrent.Callable {
                    if(i!=0)Thread.sleep(450)
                    url to runCatching { check(url) }.exceptionOrNull()
                })
            }
            var first:Throwable?=null
            repeat(sites.size) {
                val remaining=TimeUnit.MILLISECONDS.toNanos(6200)-(System.nanoTime()-start)
                val result=results.poll(remaining.coerceAtLeast(0L),TimeUnit.NANOSECONDS)
                    ?:throw (first?:SocketTimeoutException())
                val (url,cause)=result.get()
                if(cause==null)return url
                if(url==sites.first())first=cause
            }
            throw first?:SocketTimeoutException()
        } finally { pool.shutdownNow() }
    }

    fun reason(t:Throwable):String=when(t) {
        is SSLException->"安全连接失败。请检查手机日期和时间，或稍后重试。"
        is UnknownHostException->"找不到快传网址。请检查网络后重试。"
        is SocketTimeoutException->"连接超时。若浏览器能打开，请检查「随手记」的联网权限，以及分应用网络设置。"
        is SecurityException->"系统不允许随手记联网。请检查应用的联网权限。"
        is ConnectException,is SocketException->"无法连接快传服务。请检查「随手记」能否使用当前网络。"
        is GeneralSecurityException->"无法使用手机安全存储。请解锁手机再试，原连接已保留。"
        is IOException->"连接中断。请检查手机网络后重试。"
        is IllegalArgumentException,is IllegalStateException->t.message?.takeIf { it.any { c->c in '一'..'龥' } }?:"本机未能保存连接。请解锁手机，检查剩余空间后重试。"
        else->"未能完成连接。请稍后重试，原有数据已保留。"
    }
}
