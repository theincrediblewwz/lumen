package ink.pocket.notes

import android.app.Application
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import kotlin.random.Random

internal val Book.devices get()=data.obj("deviceLinks")
// A Mac replica stays outside the legacy "send all" inbox even after revocation.
internal fun Book.linked(id:String)=data.optJSONObject("deviceBoardIds")?.has(id)==true ||
    data.optJSONObject("deviceLinks")?.valuesList()?.any { peer->
        peer.obj("links").valuesList().any { it.optString("local")==id }
    }==true
internal fun Book.rememberReplica(id:String) { data.obj("deviceBoardIds").put(id,true) }
internal fun Book.activeLink(id:String)=devices.valuesList().flatMap { it.obj("links").valuesList() }
    .firstOrNull { it.optString("local")==id && !it.optBoolean("revoked") }
internal fun Book.hasLocalEdit(link:JSONObject):Boolean {
    val b=boards.rows().firstOrNull { it.uid==link.optString("local") } ?: return false
    val base=link.optJSONObject("base") ?: return false
    if(link.has("flight") || !base.duplicateValue("connections",b))return true
    val current=b.entries
    val old=base.entries
    return current.size!=old.size || old.indices.any { pos->
        val a=old[pos];val n=current[pos]
        a.uid!=n.uid || a.getLong("rev")!=n.getLong("rev") || a.parentId!=n.parentId
    }
}
internal fun JSONObject.channelName()=if(optString("transport")=="tailscale")"Tailscale" else "局域网"
internal fun JSONObject.connectionName()=channelName()+" · "+getString("host")

/** Single writer for foreground and JobScheduler. All mutable book access is
 * marshalled to the main thread. The network thread works on private copies. */
internal class DeviceSync(private val app:Application,private val store:LocalStore) {
    private val main=Handler(Looper.getMainLooper())
    private val worker=Executors.newSingleThreadExecutor()
    private val access=DeviceAccess(app)
    private val files by lazy { DeviceFiles(File(app.noBackupFilesDir,"sync-assets"),store.photos::syncPhoto,store.photos::bytes) }
    private val book get()=requireNotNull(store.data)
    private val peers get()=book.devices
    private var foreground=false
    private var background:(()->Unit)?=null
    private var busy=false
    private var rerun=false
    private var delay=1000L
    private var turn=0
    private var scheduled=Runnable { runCycle() }
    @Volatile private var epoch=0
    @Volatile private var waiting=false
    @Volatile private var socket:Socket?=null
    var onState:(()->Unit)?=null
    var onBoard:((String)->Unit)?=null
    var blocked:((String)->Boolean)?=null
    var status="尚未连接"
        private set
    var lastError=""
        private set
    val codes=mutableMapOf<String,String>()
    val notices=mutableMapOf<String,String>()

    private fun <T> ui(f:()->T):T {
        val work=FutureTask<T> { f() }
        main.post(work)
        return work.get()
    }
    private fun signal(text:String) { status=text;onState?.invoke() }
    private fun persist(version:Int,mutate:()->Unit) {
        val done=CountDownLatch(1)
        var ok=false
        ui {
            check(epoch==version)
            mutate()
            store.save(device=true) { ok=it;done.countDown() }
        }
        done.await()
        if(!ok)throw DeviceError("本机写入失败，未确认同步")
    }
    fun loaded() {
        if(store.data==null) { finishJob();return }
        scheduleJob()
        wake()
    }
    private fun scheduleJob() {
        runCatching { DeviceJob.schedule(app,peers.valuesList().any { !it.has("pending") && !it.optBoolean("paused") }) }
    }
    fun start() { foreground=true;wake() }
    fun stop() { foreground=false;if(background==null)interrupt() }
    fun runJob(done:()->Unit) { background=done;wake() }
    fun stopJob() { background=null;if(!foreground)interrupt() }
    private fun finishJob() { val cb=background;background=null;cb?.invoke() }
    private fun interrupt() {
        epoch++
        main.removeCallbacks(scheduled)
        runCatching { socket?.close() }
    }
    fun changed() {
        if(store.data!=null && peers.length()>0)wake(520)
    }
    fun wake(ms:Long=0) {
        if(store.data==null || !foreground && background==null)return
        main.removeCallbacks(scheduled)
        if(busy) {
            rerun=true
            if(waiting)runCatching { socket?.close() }
        } else main.postDelayed(scheduled,ms)
    }
    fun setting(update:()->Unit) {
        interrupt()
        update()
        store.save(device=true)
        scheduleJob()
        onState?.invoke()
        wake()
    }
    fun unpair(tag:String) {
        val t=DeviceTicket.read(peers.getJSONObject(tag))
        setting {
            val peer=peers.getJSONObject(tag)
            for(l in peer.obj("links").valuesList())book.rememberReplica(l.getString("local"))
            peers.remove(tag);codes.remove(tag);notices.remove(tag)
        }
        worker.execute { runCatching { access.remove(t) } }
    }
    private fun client(t:DeviceTicket,key:ByteArray,version:Int):DeviceApi {
        val wire=DeviceWire(t.id,key) { access.connect(t) { socket=it;check(version==epoch) } }
        return DeviceApi { q->
            check(version==epoch)
            try { wire.call(q) } finally { socket=null }
        }
    }
    fun pair(t:DeviceTicket,oneTime:ByteArray) {
        if(peers.has(t.tag)) { oneTime.fill(0);signal("这台设备已配对");return }
        interrupt()
        val version=epoch
        val secret=newSecret()
        codes[t.tag]=confirmationCode(secret)
        lastError=""
        signal("正在连接 Mac…")
        worker.execute {
            var keep=false
            try {
                check(version==epoch)
                access.save(t,secret)
                val expires=client(t,oneTime,version).pair(secret,"随手记 · Android")
                persist(version) {
                    peers.put(t.tag,t.endpoint().put("pending",minOf(expires,System.currentTimeMillis()/1000+120))
                        .put("links",JSONObject()).put("offers",JSONArray()))
                    signal("请核对两端的六位数")
                }
                keep=true
            } catch(e:Exception) {
                main.post {
                    codes.remove(t.tag)
                    if(version==epoch) {
                        peers.remove(t.tag)
                        lastError="配对未完成，请检查网络并在 Mac 重新生成二维码"
                        signal(lastError)
                    }
                }
            } finally {
                secret.fill(0);oneTime.fill(0)
                if(!keep)runCatching { access.remove(t) }
                main.post { wake() }
            }
        }
    }
    fun accept(tag:String,offer:JSONObject) {
        val peer=peers.getJSONObject(tag)
        val current=peer.getJSONArray("offers").rows().find { it.uid==offer.uid } ?: return
        if(!current.getBoolean("available") || current.getString("grant")!=offer.getString("grant"))return
        setting {
            val links=peer.obj("links")
            if(!links.has(offer.uid))links.put(offer.uid,newReplica(offer))
        }
    }
    private fun updateOffers(tag:String,offers:List<JSONObject>,version:Int) {
        val available=JSONArray(offers)
        val changed=ui {
            val p=peers.getJSONObject(tag)
            p.has("pending") || p.optJSONArray("offers")?.toString()!=available.toString()
        }
        if(!changed)return
        persist(version) {
            val peer=peers.getJSONObject(tag)
            val links=peer.obj("links")
            for(k in links.keys().asSequence().toList()) {
                val l=links.getJSONObject(k)
                val o=offers.find { it.uid==k }
                if(o==null || o.getString("grant")!=l.getString("grant")) {
                    // A regrant always needs fresh consent. Do not relink by name.
                    book.rememberReplica(l.getString("local"))
                    peer.array("retired").put(l.put("revoked",true))
                    links.remove(k)
                    notices[tag]="白板授权已变更，旧稿留在本机"
                }
            }
            val paired=peer.has("pending")
            peer.put("offers",available)
            peer.remove("pending");codes.remove(tag)
            if(paired)scheduleJob()
            onState?.invoke()
        }
    }

    private fun syncBoard(tag:String,offer:JSONObject,client:DeviceApi,version:Int) {
        fun live()=peers.getJSONObject(tag).getJSONObject("links").getJSONObject(offer.uid)
        fun board(id:String)=book.boards.rows().find { it.uid==id }
        fun editing(id:String)=blocked?.invoke(id)==true || book.drafts(id).any { it.draft.id.isNotEmpty() }
        val source=ui {
            val link=peers.getJSONObject(tag).obj("links").optJSONObject(offer.uid) ?: return@ui null
            val id=link.getString("local")
            if(link.optBoolean("paused") || !offer.getBoolean("available") || editing(id))return@ui null
            val local=board(id)
            if(local==null && link.has("base"))return@ui null
            link.toString() to local?.toString()
        } ?: return
        val link=JSONObject(source.first)
        val local=source.second?.let { JSONObject(it) }
        val id=link.getString("local")
        val round=DeviceRound(link,files,client)
        val result=round.exchange(offer,local) { snapshot->
            val safe=snapshot.copyJson()
            persist(version) {
                check(live().getString("grant")==safe.getString("grant") && board(id)?.toString()==source.second && !editing(id))
                peers.getJSONObject(tag).obj("links").put(offer.uid,safe)
            }
        }
        if(result!=null) {
            persist(version) {
                check(live().getString("grant")==link.getString("grant") && board(id)?.toString()==source.second && !editing(id))
                val idx=book.boards.rows().indexOfFirst { it.uid==id }
                if(result.savedDraft!=null) {
                    val copy=Backup.copies(JSONArray().put(result.savedDraft)).getJSONObject(0)
                    copy.put("title",(copy.title+" · 手机冲突稿").withLimit(512))
                    book.rememberReplica(copy.uid)
                    book.bin.put(JSONObject().put("id",randomId()).put("board",copy).put("title",copy.title)
                        .put("index",book.boards.length()).put("time",System.currentTimeMillis()))
                    notices[tag]="有冲突，请在 Mac 核对。手机稿已存入回收站"
                }
                book.rememberReplica(id)
                if(idx<0)book.boards.put(result.board) else book.boards.put(idx,result.board)
                book.markEdited(id)
                peers.getJSONObject(tag).obj("links").put(offer.uid,link)
                runCatching { reconcileDeviceEvents(app,local,result.board,book) }
                onBoard?.invoke(id)
                onState?.invoke()
            }
        }
        // A previous ack might have been lost after committing the local transaction.
        if(result!=null || offer.getLong("ack")<link.getLong("cursor"))round.acknowledge()
    }

    private fun runCycle() {
        if(busy || !foreground && background==null || store.data==null)return
        val active=peers.valuesList().filter { !it.optBoolean("paused") }
        if(active.isEmpty()) { finishJob();return }
        if(store.failed) { signal("本机记录尚未保存，请先重试写入");finishJob();return }
        val tickets=active.map { DeviceTicket.read(it) }
        val version=epoch
        busy=true;rerun=false
        if(status!="已连接")signal("正在同步…")
        worker.execute {
            var error=""
            var pending=false
            var waitFor:DeviceTicket?=null
            try {
                for(t in tickets) {
                    if(epoch!=version)break
                    val tag=t.tag
                    val until=ui { peers.optJSONObject(tag)?.optLong("pending") ?: 0 }
                    if(until>0 && System.currentTimeMillis()/1000>=until) {
                        ui { if(version==epoch) { unpair(tag);lastError="配对已过期，请重新扫码";signal(lastError) } }
                        break
                    }
                    try {
                        val secret=access.read(t)
                        if(until>0)ui { codes[tag]=confirmationCode(secret);onState?.invoke() }
                        val client=client(t,secret,version)
                        val offers=client.hello()
                        updateOffers(tag,offers,version)
                        var issue=""
                        for(o in offers)try { syncBoard(tag,o,client,version) }
                        catch(e:Exception) {
                            if(epoch!=version)throw e
                            issue=problem(e)
                        }
                        if(issue.isNotEmpty())error=issue
                        ui {
                            if(version==epoch) {
                                val peer=peers.getJSONObject(tag)
                                if(issue.isEmpty()) {
                                    if(notices[tag]?.startsWith("同步未完成")==true)notices.remove(tag)
                                    val now=System.currentTimeMillis()
                                    val old=peer.optLong("last")
                                    peer.put("last",now)
                                    if(old==0L || now/60000!=old/60000)store.save(device=true)
                                } else notices[tag]=issue
                            }
                        }
                        waitFor=t
                    } catch(e:Exception) {
                        if(until>0)pending=true
                        else {
                            error=problem(e)
                            val text=error
                            ui { if(epoch==version)notices[tag]=text }
                        }
                    }
                }
                val idle=ui {
                    if(epoch==version) {
                        lastError=error
                        signal(when { pending->"请在 Mac 确认配对";error.isNotEmpty()->error;else->"已连接" })
                    }
                    if(foreground && !rerun && !pending && error.isEmpty() && waitFor!=null && epoch==version) {
                        waiting=true;true
                    } else false
                }
                if(idle) {
                    val t=if(tickets.size==1)requireNotNull(waitFor) else tickets[(turn++ and Int.MAX_VALUE)%tickets.size]
                    runCatching { client(t,access.read(t),version).call(deviceRequest("wait")) }
                    waiting=false
                }
            } catch(e:Exception) {
                if(epoch==version) {
                    error=problem(e)
                    main.post { if(epoch==version) { lastError=error;signal(error) } }
                }
            } finally {
                main.post {
                    busy=false;waiting=false
                    finishJob()
                    val next=when {
                        rerun || version!=epoch->120L
                        pending->1200L
                        error.isNotEmpty()->(delay+Random.nextLong(520)).also { delay=minOf(60000,delay*2) }
                        else->{delay=1000;650L}
                    }
                    if(foreground)wake(next)
                }
            }
        }
    }
    private fun problem(e:Exception):String {
        val detail=when(e) {
            is DeviceError->e.reason
            is java.io.FileNotFoundException,is java.io.SyncFailedException->"请核对手机存储空间和附件"
            is IOException->"检查电脑地址、网络与授权"
            is java.util.concurrent.ExecutionException->"本机正在编辑，将自动重试"
            is java.security.GeneralSecurityException->"请检查设备配对凭据"
            else->"请核对版本、附件或存储空间"
        }
        return "同步未完成 · $detail"
    }
}