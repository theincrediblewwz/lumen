package ink.pocket.notes

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.view.Gravity
import android.view.WindowManager
import android.widget.*
import java.security.KeyStore
import java.util.Base64
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

// A separate per-install identity. No relay credentials in the board or backup JSON.
private class RelayStore(ctx:Context) {
    val prefs=ctx.getSharedPreferences("relay-v1",Context.MODE_PRIVATE)
    private val alias="ink.pocket.notes.relay.v1"
    private fun key(create:Boolean):SecretKey {
        val store=KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias,null) as? SecretKey)?.let { return it }
        check(create)
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    fun hasSession()=prefs.contains("session")
    private fun protect(s:RelayIdentity):String {
        val data=JSONObject().put("site",s.site).put("seed",s.seed).put("device",s.device)
            .put("createdHere",s.createdHere).put("modern",s.modern)
        val aes=Cipher.getInstance("AES/GCM/NoPadding")
        aes.init(Cipher.ENCRYPT_MODE,key(true))
        val sealed=aes.iv+aes.doFinal(data.toString().toByteArray())
        return Base64.getEncoder().encodeToString(sealed)
    }
    // Save the encrypted identity before registration. A lost receipt or a
    // restart retries with the same authorization rather than a second space.
    fun pendingOrNew(site:String):RelayIdentity = synchronized(lock) {
        check(!hasSession())
        val saved=read("creating")
        if(saved!=null && saved.site==site.trim().removeSuffix("/"))return@synchronized saved
        val fresh=RelayWire.newSpace(site)
        check(prefs.edit().putString("creating",protect(fresh)).commit())
        fresh
    }
    fun save(s:RelayIdentity) = synchronized(lock) {
        check(!hasSession()) { "本机已有快传连接，请重新打开应用" }
        check(prefs.edit().remove("sequence").remove("creating").putString("session",protect(s)).commit())
    }
    private companion object { val lock=Any() }
    fun read(slot:String="session"):RelayIdentity? {
        val bytes=Base64.getDecoder().decode(prefs.getString(slot,null)?:return null)
        val aes=Cipher.getInstance("AES/GCM/NoPadding")
        aes.init(Cipher.DECRYPT_MODE,key(false),GCMParameterSpec(128,bytes.copyOf(12)))
        val data=JSONObject(String(aes.doFinal(bytes,12,bytes.size-12),Charsets.UTF_8))
        return RelayIdentity(data.getString("site"),data.getString("seed"),data.getString("device"),data.optBoolean("createdHere",false),data.optBoolean("modern",false))
    }
}

internal class Relay(private val host:Activity,private val scan:()->Unit,private val nodes:()->List<JSONObject>) {
    init { RelayPlatform.prepare(host) }
    private val storage=RelayStore(host)
    private var deferredSetup:(()->Unit)?=null
    private val ui=Handler(Looper.getMainLooper())
    private val worker=Executors.newSingleThreadExecutor()
    private var session:RelayIdentity?=null
    private var resumed=false
    private var ready=false
    private var reading=false
    private var linking=false
    private var inviting=false
    private var sending=false
    private var version=-1L
    private var backoff=4000L
    private var notes=listOf<RelayItem>()
    private var pendingSelection:JSONObject?=null
    private var view:Sheet?=null
    private var display:LinearLayout?=null
    private val poll=Runnable { refresh() }
    private val prefs get()=storage.prefs
    private val auto get()=prefs.getBoolean("auto",true)
    private fun toast(value:String)=Toast.makeText(host,value,Toast.LENGTH_SHORT).show()
    private fun explain(t:Throwable)=when(t) {
        is IllegalStateException,is IllegalArgumentException->t.message?.takeIf { it.any { c->c in '一'..'龥' } }
        else ->null
    } ?: "暂时无法连接快传，请检查网络"
    private fun <T> async(work:()->T,done:(Result<T>)->Unit) {
        if(worker.isShutdown)return
        worker.execute {
            val result=runCatching(work)
            ui.post { if(!host.isDestroyed && !host.isFinishing && !worker.isShutdown)done(result) }
        }
    }
    fun resume() {
        resumed=true
        val pending=deferredSetup
        deferredSetup=null
        pending?.invoke()
        if(!ready) {
            async({storage.read()}) {
                ready=true;session=it.getOrNull()
                if(it.isFailure)toast("暂时无法读取快传连接，原连接已保留，请重新打开应用")
                refresh()
            }
        } else refresh()
    }
    fun pause() {resumed=false;ui.removeCallbacks(poll)}
    fun close() {pause();worker.shutdownNow();view?.dismiss();ui.removeCallbacksAndMessages(null)}
    private fun clipboard(text:String):Boolean=runCatching {
        val clip=ClipData.newPlainText("随手记快传",text)
        host.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
    }.isSuccess
    private fun copy(s:RelayIdentity,n:RelayItem)=copySelected(s,listOf(n))
    private fun copySelected(s:RelayIdentity,items:List<RelayItem>) {
        if(s!=session||items.isEmpty())return
        val text=RelayWire.organize(items.map { it.text })
        if(!clipboard(text)){toast("复制受限，请在收件箱重试");return}
        toast(if(items.size==1)"快传已复制到剪贴板" else "已按顺序合并复制 ${items.size} 条")
        async({RelayWire.mark(s,items.map { it.id })}) { if(it.isSuccess)refresh() else toast("已复制，标记稍后再试") }
    }
    private fun refresh() {
        val s=session?:return
        if(!resumed||reading)return
        reading=true;ui.removeCallbacks(poll)
        val cursor=version
        async({RelayWire.read(s,cursor)}) { result->
            reading=false
            if(!resumed || s!=session)return@async
            backoff=if(result.isSuccess)4000L else minOf(backoff*2,60000L)
            result.getOrNull()?.let { page->
                val seq=prefs.getLong("sequence",-1L)
                val incoming=page.notes.filter { it.seq>seq && it.from!=s.device }
                prefs.edit().putLong("sequence",maxOf(seq,page.notes.firstOrNull()?.seq?:0L)).apply()
                notes=page.notes;version=page.version
                if(seq>=0 && incoming.isNotEmpty()){
                    if(auto&&incoming.size==1)copy(s,incoming.first())
                    else toast("收到 ${incoming.size} 条快传")
                }
            }
            if(result.isFailure || result.getOrNull()!=null)drawInbox(s)
            ui.postDelayed(poll,backoff)
        }
    }
    fun scanned(link:String) {
        val ticket=RelayWire.parse(link)?:run {toast("请使用网页或 Mac 生成的快传连接链接");return}
        if(!ready || session!=null || linking || storage.hasSession()){toast("请先检查本机快传连接");return}
        Sheet(host,"连接随手记快传？").apply {
            explain(ticket.site)
            explain("只连接自己的收件箱。收到新快传时会自动复制，可在快传内关闭。白板不会自动上传。")
            confirm("确认连接") {
                if(linking || storage.hasSession())return@confirm
                linking=true
                async({ RelayWire.connect(ticket).also(storage::save) }) { result->
                    linking=false
                    result.onFailure { toast(this@Relay.explain(it)) }.onSuccess {
                        session=it;version=-1;toast("已连接");refresh()
                        pendingSelection?.let { item-> pick(item) }?:home()
                        pendingSelection=null
                    }
                }
            }
        }.show()
    }
    private fun admission() {
        if(!ready || linking) { toast("正在连接，请稍候");return }
        if(storage.hasSession()) {
            toast("本机已有快传连接，请重新打开应用，不会覆盖原连接")
            return
        }
        Sheet(host,"随手记快传").apply {
            explain("首次使用，在手机创建空间，电脑打开网页即可收件。")
            val preset=BuildConfig.RELAY_SITE
            if(preset.isNotBlank()) {
                explain(preset)
                confirm("创建快传空间") { create(preset) }
            } else {
                confirm("创建快传空间") {
                    val input=EditText(host).apply {hint="https://…workers.dev";setSingleLine()}
                    Sheet(host,"快传网址").apply {
                        explain("只使用你信任的快传服务。")
                        body.addView(input)
                        confirm("创建空间") { create(input.text.toString()) }
                    }.show()
                }
            }
            item(Mark.Scan,"加入已有空间","扫描二维码或粘贴连接链接") { joinSpace() }
        }.show()
    }

    private fun joinSpace() {
        Sheet(host,"加入已有空间").apply {
            item(Mark.Scan,"扫描连接码") { scan() }
            item(Mark.Copy,"粘贴连接链接") {
                val input=EditText(host).apply {hint="粘贴一次性链接";setSingleLine();isSaveEnabled=false}
                Sheet(host,"连接设备").apply {
                    window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                    body.addView(input)
                    confirm("下一步"){scanned(input.text.toString())}
                }.show()
            }
        }.show()
    }

    private fun createFailed(site:String,t:Throwable) {
        Sheet(host,"未能创建空间").apply {
            body.addView(host.txt(RelayRoute.reason(t),16,danger,true).apply { pad(7,8) })
            explain("重试会沿用本次创建信息。手机里的白板不受影响。")
            confirm("重试创建") { create(site) }
            if(site==BuildConfig.RELAY_SITE && site.isNotEmpty()) {
                item(Mark.Logo,"打开网页检查","只打开网址，不会传出连接码") {
                    runCatching { host.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,android.net.Uri.parse(site))) }
                        .onFailure { toast("无法打开浏览器") }
                }
            }
            item(Mark.Scan,"加入已有空间") { joinSpace() }
        }.show()
    }
    private fun create(site:String) {
        if(!ready || linking || session!=null || storage.hasSession())return
        linking=true
        val progress=Sheet(host,"正在创建空间")
        val step=host.txt("正在检查快传服务…",16,ink,true).apply {pad(7,8)}
        progress.body.addView(step)
        progress.explain("可以先关闭此窗口，稍后在快传中查看结果。")
        progress.show()
        async({
            val saved=storage.pendingOrNew(site)
            val route=RelayRoute.choose(saved.site,BuildConfig.RELAY_SITE,BuildConfig.RELAY_ALTERNATE)
            val identity=saved.copy(site=route.site,modern=route.modern)
            ui.post { if(progress.isShowing)step.text="已连上服务，正在登记空间…" }
            RelayWire.register(identity)
            storage.save(identity)
            identity
        }) { result->
            linking=false
            val visible=progress.isShowing
            progress.dismiss()
            result.onSuccess { session=it;version=-1 }
            val finish:()->Unit={
                result.onFailure { createFailed(site,it) }.onSuccess { inviteDevice(it);refresh() }
            }
            if(visible) {
                if(resumed)finish() else deferredSetup=finish
            } else if(resumed) {
                if(result.isSuccess){toast("空间已创建，在快传中点「连接电脑」");refresh()}
                else toast("未能创建空间，请在快传中重试")
            }
        }
    }

    fun home() {
        pendingSelection=null
        val s=session
        if(s==null) { admission();return }
        view?.dismiss()
        val sheet=Sheet(host,"随手记快传")
        view=sheet
        sheet.item(Mark.Sync,"多选发送","按点选顺序编号，只发送文字") {pick(null)}
        sheet.item(Mark.Scan,"连接电脑","在网页或接收器输入六位码") {inviteDevice(s)}
        sheet.item(Mark.More,"连接与复制",if(auto)"自动复制已开启" else "自动复制已关闭") {options(s)}
        display=host.panel().also {sheet.body.addView(it)}
        sheet.setOnDismissListener {if(view===sheet){view=null;display=null}}
        drawInbox(s);sheet.show();refresh()
    }
    private fun options(s:RelayIdentity) {
        Sheet(host,"连接与复制").apply {
            explain(s.site)
            item(Mark.Copy,"收到新快传时自动复制",active=auto) {
                prefs.edit().putBoolean("auto",!auto).apply(); options(s)
            }
            item(Mark.Scan,"连接另一台设备","生成 6 位连接码") { inviteDevice(s) }
            val used=notes.filter { it.copied }
            if(used.isNotEmpty())item(Mark.Trash,"清理已复制的 ${used.size} 条") {remove(s,used)}
            item(Mark.Close,"断开本机") {
                Sheet(host,"断开快传？").apply {
                    explain("请先确保另一台设备已连接。断开最后一台设备后，可能无法找回本空间。白板仍保留。")
                    destructive("断开"){session=null;notes=emptyList();version=-1;pendingSelection=null;ui.removeCallbacks(poll);prefs.edit().clear().apply()}
                }.show()
            }
        }.show()
    }
    private fun inviteDevice(s:RelayIdentity,renewals:Int=2) {
        if(inviting || session!=s)return
        inviting=true
        async({RelayWire.invite(s)}) { result->
            inviting=false
            result.onFailure {
                if(resumed && session==s) {
                    val message=explain(it)
                    Sheet(host,"连接码暂不可用").apply {
                        explain(message)
                        confirm("重新生成") {inviteDevice(s)}
                        item(Mark.Back,"返回快传") {home()}
                    }.show()
                }
            }.onSuccess { offer->
                if(session!=s||!resumed) {
                    async({RelayWire.cancel(s,offer)}){}
                    return@onSuccess
                }
                val panel=Sheet(host,"连接电脑")
                panel.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                panel.explain("在电脑浏览器打开")
                panel.body.addView(host.txt(s.site,16,ink,true).apply {pad(7,3);setTextIsSelectable(true)})
                val number=host.txt((offer.pin?:offer.link.substringAfter("#pair=")).chunked(if(offer.pin==null)4 else 3).joinToString(" "),if(offer.pin==null)18 else 30,green,true).apply {
                    pad(4,14);gravity=Gravity.CENTER
                }
                panel.body.addView(number)
                val note=host.txt("网页输入六位码，再回手机确认。3 分钟内有效。",14,muted).apply{pad(7,8)}
                panel.body.addView(note)
                val copy=if(offer.approvalOnly)null else host.pill("复制连接链接",false){clipboard(offer.link)}
                if(copy!=null)panel.body.addView(copy)
                val renew=host.pill("换一个码",false){
                    panel.dismiss()
                    inviteDevice(s)
                }
                panel.body.addView(renew)
                var approved=false
                var reviewing=false
                val deadline=android.os.SystemClock.elapsedRealtime()+180000
                val check=object:Runnable {
                    override fun run(){
                        if(!panel.isShowing||session!=s)return
                        if(android.os.SystemClock.elapsedRealtime()>=deadline){
                            panel.dismiss()
                            if(!reviewing&&renewals>0&&resumed)inviteDevice(s,renewals-1)
                            return
                        }
                        if(!resumed||reviewing){ui.postDelayed(this,1500);return}
                        async({RelayWire.review(s,offer)}) reply@{ response->
                            if(!panel.isShowing||session!=s)return@reply
                            if(response.isFailure){
                                panel.dismiss();toast(explain(response.exceptionOrNull()!!));return@reply
                            }
                            val request=response.getOrNull()
                            if(request==null){ui.postDelayed(this,1800);return@reply}
                            reviewing=true
                            number.text=request.check
                            copy?.visibility=android.view.View.GONE
                            renew.visibility=android.view.View.GONE
                            note.text=request.client+" 请求连接。确认两边数字一致后再允许。连接后可读写和清理整个收件箱。"
                            panel.body.addView(host.pill("数字一致，允许连接"){
                                if(!resumed||session!=s||approved)return@pill
                                approved=true
                                panel.dismiss()
                                async({RelayWire.approve(s,offer,request)}) approval@{ outcome->
                                    if(session!=s || !resumed)return@approval
                                    outcome.onSuccess{
                                        toast("已允许连接，等电脑显示收件箱后即可发送")
                                        val first=pendingSelection
                                        pendingSelection=null
                                        if(first!=null)pick(first) else home()
                                    }.onFailure{toast(explain(it))}
                                }
                            })
                            panel.body.addView(host.pill("拒绝",false){panel.dismiss();toast("已拒绝本次连接")})
                            ui.postDelayed(this,1500)
                        }
                    }
                }
                panel.setOnDismissListener {
                    ui.removeCallbacks(check)
                    if(!approved)async({RelayWire.cancel(s,offer)}){}
                }
                if(offer.pin==null)note.text="在电脑上输入上方连接码。3 分钟内有效。"
                panel.show()
                if(offer.pin!=null)ui.postDelayed(check,1600)
            }
        }
    }
    private fun drawInbox(s:RelayIdentity) {
        val box=display?:return
        box.removeAllViews()
        box.addView(host.txt(when{backoff>4000->"连接中断，点此重试";version<0->"正在接收…";notes.isEmpty()->"还没有快传";else->"收件箱 · ${notes.size}"},14,muted).apply {
            pad(9,12);touch {refresh()}
        })
        if(notes.size>1)box.addView(host.pill("多选复制",false){
            val items=notes.associateBy { it.id }
            view?.dismiss()
            selectReceipts(items.mapValues { it.value.text }) { ids->
                if(session==s) {
                    val current=notes.associateBy { it.id }
                    val kept=ids.mapNotNull { current[it] }
                    if(kept.size!=ids.size)toast("有快传已被删除，请重新选择") else copySelected(s,kept)
                    home()
                }
            }
        })
        for(n in notes) {
            val row=host.panel(true)
            val content=host.panel()
            if(n.outlineCount>0)content.addView(host.txt("树形快传 · ${n.outlineCount} 条",13,green,true).apply {pad(10,3)})
            content.addView(host.txt(n.text,16).apply {pad(10,10);maxLines=if(n.outlineCount>0)8 else 4;ellipsize=android.text.TextUtils.TruncateAt.END})
            row.addView(content,stretch())
            row.cell(host.action(Mark.Copy,"复制",green,19){copy(s,n)})
            row.touch {
                view?.dismiss()
                Sheet(host,"快传").apply {
                    relayText(n.text,n.outlineCount)
                    item(Mark.Copy,"复制"){copy(s,n)}
                    item(Mark.Trash,"删除快传",destructive=true){remove(s,listOf(n))}
                }.show()
            }
            box.addView(row)
        }
    }
    private fun remove(s:RelayIdentity,items:List<RelayItem>){
        Sheet(host,"删除 ${items.size} 条快传？").apply {
            explain("所有设备都将移除这些快传，白板原文会保留。")
            destructive("确认删除") {
                async({RelayWire.mark(s,items.map { it.id },true)}) {result->
                    if(result.isFailure)toast("删除失败，请重试")
                    home()
                    refresh()
                }
            }
        }.show()
    }
    fun pick(first:JSONObject?) {
        if(session==null){pendingSelection=first;admission();return}
        val tree=RelayTree(nodes().map { RelayNode(it.uid,it.parentId,it.copyContent()) },first?.uid)
        if(tree.total==0){toast("当前白板没有可以发送的文字");return}
        RelayPicker(host,tree,::preview).show()
    }
    private fun selectReceipts(available:Map<String,String>,accept:(List<String>)->Unit) {
        val chosen=mutableListOf<String>()
        val action="合并复制"
        fun showPicker(){
            val footer=host.panel().apply {pad(14,10)}
            val sheet=Sheet(host,"多选复制",footer)
            sheet.explain("按点选顺序编号，每条之间空一行。单条保留原文。")
            val marks=mutableMapOf<String,TextView>()
            val button=host.pill(action){
                if(chosen.isEmpty())return@pill
                sheet.dismiss()
                accept(chosen.toList())
            }
            footer.addView(button)
            fun update(){
                button.isEnabled=chosen.isNotEmpty();button.alpha=if(button.isEnabled)1f else .45f
                button.text="$action · ${chosen.size}"
                for((id,mark) in marks){
                    val ix=chosen.indexOf(id)
                    mark.text=if(ix<0)"" else (ix+1).toString()
                    mark.background=host.round(if(ix<0)white else green,15,if(ix<0)muted else green)
                }
            }
            available.forEach { (id,text)->
                val row=host.panel(true).apply {pad(7,11)}
                val badge=host.txt("",14,white,true).apply {gravity=Gravity.CENTER}
                marks[id]=badge;row.cell(badge,28);row.gap(12)
                row.addView(host.txt(text,16).apply {maxLines=3;ellipsize=android.text.TextUtils.TruncateAt.END},stretch())
                row.touch {
                    if(!chosen.remove(id)){
                        if(chosen.size>=50){toast("一次最多选择 50 条");return@touch}
                        chosen.add(id)
                    }
                    update()
                }
                sheet.body.addView(row)
            }
            update();sheet.show()
        }
        showPicker()
    }
    private fun preview(batch:RelayBatch,edit:()->Unit) {
        val s=session?:return
        val packet=runCatching {RelayWire.packet(s,batch)}.getOrElse {toast(explain(it));edit();return}
        fun review(){
            val footer=host.panel(true).apply {pad(16,12)}
            val sheet=Sheet(host,"发送到其他设备",footer)
            sheet.relayText(batch.text,batch.outline?.optJSONArray("rows")?.length()?:0)
            var submitted=false
            sheet.setOnDismissListener { if(!submitted && resumed && session==s)edit() }
            footer.addView(host.pill("返回调整",false){sheet.dismiss()})
            footer.gap(12)
            val confirm=host.pill("确认发送"){
                if(sending || session!=s)return@pill
                submitted=true;sheet.dismiss()
                sending=true
                async({RelayWire.deliver(s,packet)}){ result->
                    sending=false
                    if(result.isSuccess){toast("已发送");refresh()}
                    else {toast(explain(result.exceptionOrNull()!!));if(resumed && session==s)review()}
                }
            }
            footer.addView(confirm,stretch())
            sheet.show()
        }
        review()
    }
}
