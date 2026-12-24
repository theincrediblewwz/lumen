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
    private var preparing=false
    private val requests=linkedSetOf<String>()
    fun request(id:String,direct:Boolean) {
        val target=book.targetFor(id) ?: return
        val peer=peers.getJSONObject(target.tag)
        val link=target.link(peer) ?: return
        if(link.phase.isNotEmpty() || book.syncPaused(id) || peer.optBoolean("requests")==direct)return
        setting {
            link.beginTransfer(if(direct)"direct" else "send")
            requests.add(id)
        }
    }
    fun answer(question:SyncQuestion,allow:Boolean) {
        if(!question.current(book))return
        val peer=peers.getJSONObject(question.target.tag)
        val link=question.target.link(peer) ?: return
        setting {
            if(question.legacy) {
                if(allow)link.beginTransfer("direct")
                else {
                    link.put("laterHead",question.id.toLong())
                    link.endTransfer("稍后同步")
                }
            } else link.getJSONObject("transfer").put("phase",if(allow)"yes" else "no")
            requests.add(question.local)
        }
    }
    fun detach(target:BoardTarget,id:String) {
        val peer=peers.optJSONObject(target.tag) ?: return
        if(target.link(peer)?.optString("local")!=id)return
        setting {
            target.link(peer)?.remove("transfer")
            target.park(peer,id)
            book.rememberReplica(id)
            requests.remove(id)
        }
    }
    fun forgetCreation(local:String) {
        val intent=book.creation(local) ?: return
        setting { peers.optJSONObject(intent.intentSite().tag)?.optJSONObject("intents")?.remove(local) }
    }

    /** Persist before the first write to the Mac and again before showing its
     * receipt. A cold start or dropped response resumes with the same local ID. */
    fun create(local:String,site:CreationSite,done:(BoardTarget?,String)->Unit) {
        interactive(site.tag,done) { api,version->
            val hello=api.greeting()
            updateOffers(site.tag,hello,version)
            var intent=JSONObject()
            persist(version) {
                if(blocked?.invoke(local)==true)throw DeviceError("请先完成当前编辑")
                intent=book.requireCreation(site,local).copyJson()
                peers.getJSONObject(site.tag).obj("intents").put(local,intent.copyJson())
            }
            val target=api.resolveCreation(intent,hello)
            persist(version) {
                val saved=requireNotNull(book.creation(local))
                check(saved.intentSite()==site)
                saved.put("board",target.remote).put("grant",target.grant).put("phase","created")
            }
            val refreshed=api.greeting()
            updateOffers(site.tag,refreshed,version)
            val offer=refreshed.getJSONArray("boards").rows().singleOrNull { it.uid==target.remote }
                ?: throw DeviceError("请在 Mac 核对新白板授权，手机原稿已保留")
            if(intent.createdTarget(offer)!=target)throw DeviceError("新白板授权已变更，请刷新")
            target
        }
    }
    fun preview(local:String,target:BoardTarget,done:(BoardPlan?,String)->Unit) {
        val b=book.localBoard(local) ?: return done(null,"本机已移除这块白板")
        val source=b.toString()
        val saved:JSONObject?
        val phone:JSONObject
        try {
            if(blocked?.invoke(local)==true)throw DeviceError("请先完成当前编辑")
            val peer=book.requireFree(local,target)
            saved=target.parked(peer,local)?.copyJson()
            phone=b.withBoardAlarms(Alarms(app))
        } catch(e:Exception) { done(null,problem(e));return }
        interactive(target.tag,done) { api,_ -> target.preview(phone,source,saved,files,api) }
    }
    fun bind(plan:BoardPlan,done:(Boolean,String)->Unit) {
        interactive(plan.target.tag,{ ok:Boolean?,message->done(ok==true,message) }) { api,version->
            plan.verify(api)
            persist(version) {
                if(blocked?.invoke(plan.local)==true)throw DeviceError("请先完成当前编辑")
                plan.install(book)
                runCatching { reconcileDeviceEvents(app,plan.phone,plan.result,book) }
                onBoard?.invoke(plan.local)
            }
            true
        }
    }

    /** Interactive requests and the normal worker cannot consume the same sequence. */
    private fun <T> interactive(tag:String,done:(T?,String)->Unit,action:(DeviceApi,Int)->T) {
        val peer=peers.optJSONObject(tag)
        if(preparing || !foreground || store.failed || peer==null || peer.optBoolean("paused")) {
            done(null,"请检查本地保存状态和设备连接后重试");return
        }
        interrupt()
        preparing=true
        val version=epoch
        val ticket=DeviceTicket.read(peer)
        worker.execute {
            var result:T?=null
            var message=""
            try {
                check(version==epoch)
                val secret=access.read(ticket)
                try { result=action(client(ticket,secret,version),version) } finally { secret.fill(0) }
            } catch(e:Exception) {
                message=problem((e.cause as? DeviceError) ?: e)
            }
            main.post {
                preparing=false
                if(version==epoch || result==true)done(result,message)
                else done(null,"连接已中断，请重新查看本板同步状态")
                wake()
            }
        }
    }

    fun accept(tag:String,offer:JSONObject) {
        val peer=peers.getJSONObject(tag)
        val current=peer.getJSONArray("offers").rows().find { it.uid==offer.uid } ?: return
        if(!current.getBoolean("available") || current.getString("grant")!=offer.getString("grant"))return
        if(peer.optJSONObject("intents")?.has(current.optString("localId"))==true)return
        setting {
            val links=peer.obj("links")
            if(!links.has(offer.uid)) {
                val copy=newReplica(current).put("seq",current.getLong("seq")).put("resumeAck",current.getLong("ack"))
                copy.beginTransfer("bind")
                links.put(offer.uid,copy)
            } else {
                // A 0.9 download may have stopped before its first local save.
                val previous=links.getJSONObject(offer.uid)
                if(!previous.has("base") && previous.phase.isEmpty() &&
                    previous.getString("grant")==current.getString("grant") &&
                    book.localBoard(previous.getString("local"))==null)previous.beginTransfer("bind")
            }
        }
    }
    private fun updateOffers(tag:String,hello:JSONObject,version:Int) {
        val available=hello.getJSONArray("boards")
        val offers=available.rows()
        val site=hello.authorizedSite()
        val supports=hello.supportsRequests()
        val changed=ui {
            val p=peers.getJSONObject(tag)
            p.has("pending") || (supports && !p.optBoolean("requests")) || p.optJSONObject("creation")?.toString()!=site?.toString() || p.optJSONArray("offers")?.toString()!=available.toString()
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
            if(supports)peer.put("requests",true)
            peer.put("offers",available).put("creation",site)
            peer.remove("pending");codes.remove(tag)
            if(paired)scheduleJob()
            onState?.invoke()
        }
    }

    private fun syncBoard(tag:String,offer:JSONObject,client:DeviceApi,version:Int,hello:JSONObject) {
        fun live()=peers.getJSONObject(tag).getJSONObject("links").getJSONObject(offer.uid)
        fun board(id:String)=book.boards.rows().find { it.uid==id }
        fun editing(id:String)=blocked?.invoke(id)==true || book.drafts(id).any { it.draft.id.isNotEmpty() }
        val source=ui {
            val link=peers.getJSONObject(tag).obj("links").optJSONObject(offer.uid) ?: return@ui null
            val id=link.getString("local")
            if(link.optBoolean("paused") || !offer.getBoolean("available") || editing(id))return@ui null
            // Idle request-capable peers need no deep serialization of the board.
            if(link.phase.isEmpty() && hello.supportsRequests() && hello.getJSONArray("syncRequests").rows().none {
                it.optString("board")==offer.uid && it.optString("grant")==link.getString("grant") &&
                    it.optString("from")=="mac" && it.optString("state")=="pending"
            })return@ui null
            val local=board(id)
            if(local==null && link.has("base"))return@ui null
            Triple(link.toString(),local?.toString(),peers.getJSONObject(tag).optBoolean("requests"))
        } ?: return
        val link=JSONObject(source.first)
        val local=source.second?.let { JSONObject(it) }
        val id=link.getString("local")
        val gate=SyncGate(link,client)
        fun checkpoint() {
            val safe=link.copyJson()
            persist(version) {
                check(live().getString("grant")==safe.getString("grant"))
                peers.getJSONObject(tag).obj("links").put(offer.uid,safe)
                onState?.invoke()
            }
        }
        val round=DeviceRound(link,files,client)
        if(link.phase=="finish") {
            if(offer.getLong("ack")<link.getLong("cursor"))round.acknowledge()
            gate.finish()
            checkpoint()
            return
        }
        // Before sending a decision, ensure it survives a process restart.
        if(link.phase in setOf("send","yes","no","direct","bind"))persist(version) { check(live().phase==link.phase) }
        val proceed=gate.ready(hello,source.third,ui { version==epoch && foreground })
        if(link.toString()!=source.first)checkpoint()
        if(!proceed)return
        val result=round.exchange(offer,local) { snapshot->
            val safe=snapshot.copyJson()
            persist(version) {
                check(live().getString("grant")==safe.getString("grant") && board(id)?.toString()==source.second && !editing(id))
                peers.getJSONObject(tag).obj("links").put(offer.uid,safe)
            }
        }
        gate.markCommitted()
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
                peers.getJSONObject(tag).obj("links").put(offer.uid,link.copyJson())
                runCatching { reconcileDeviceEvents(app,local,result.board,book) }
                onBoard?.invoke(id)
                onState?.invoke()
            }
        } else checkpoint()
        // A previous ack might have been lost after committing the local transaction.
        if(result!=null || offer.getLong("ack")<link.getLong("cursor"))round.acknowledge()
        // The in-memory book must not alias the worker's mutable copy.
        gate.finish()
        checkpoint()
    }

    private fun runCycle() {
        if(preparing || busy || !foreground && background==null || store.data==null)return
        val focus=requests.firstOrNull()
        if(focus!=null)requests.remove(focus)
        val active=peers.valuesList().filter { p-> !p.optBoolean("paused") &&
            (focus==null || p.obj("links").valuesList().any { it.optString("local")==focus }) }
        if(active.isEmpty()) { finishJob();if(focus!=null)wake();return }
        if(store.failed) { signal("本机记录尚未保存，请先重试写入");finishJob();return }
        val tickets=active.map { DeviceTicket.read(it) }
        val version=epoch
        busy=true;rerun=false
        if(focus!=null || status!="已连接")signal(if(focus!=null)"正在同步…" else "正在连接…")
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
                        val hello=client.greeting()
                        updateOffers(tag,hello,version)
                        val offers=hello.getJSONArray("boards").rows()
                        var issue=""
                        for(o in offers) {
                            if(focus!=null && !ui {
                                peers.optJSONObject(tag)?.optJSONObject("links")?.optJSONObject(o.uid)?.optString("local")==focus
                            })continue
                            try { syncBoard(tag,o,client,version,hello) }
                            catch(e:Exception) {
                                if(epoch!=version)throw e
                                issue=problem(e)
                                ui { if(epoch==version)peers.optJSONObject(tag)?.obj("links")?.optJSONObject(o.uid)?.put("error",issue) }
                            }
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
                    if(focus==null && foreground && !rerun && !pending && error.isEmpty() && waitFor!=null && epoch==version) {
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
                        rerun || version!=epoch || requests.isNotEmpty()->120L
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
            is DeviceError->when(e.reason.substringBefore(' ')) {
                "TARGET_CHANGED","CREATE_DISABLED"->"新建权限或位置已变化，请回 Mac 确认项目"
                "BOARD_UNAVAILABLE","BOARD_REVOKED"->"原板或授权不可用，请在 Mac 检查"
                "BOARD_LIMIT"->"请先在 Mac 缩小同步范围"
                "INVALID_CREATE"->"请核对白板名称后重试"
                else->e.reason
            }
            is java.io.FileNotFoundException,is java.io.SyncFailedException->"请核对手机存储空间和附件"
            is IOException->"检查电脑地址、网络与授权"
            is java.util.concurrent.ExecutionException->"本机正在编辑，将自动重试"
            is java.security.GeneralSecurityException->"请检查设备配对凭据"
            else->"请核对版本、附件或存储空间"
        }
        return "同步未完成 · $detail"
    }
}