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
    fun save(s:RelayIdentity) {
        val data=JSONObject().put("site",s.site).put("seed",s.seed).put("device",s.device)
        val aes=Cipher.getInstance("AES/GCM/NoPadding")
        aes.init(Cipher.ENCRYPT_MODE,key(true))
        val sealed=aes.iv+aes.doFinal(data.toString().toByteArray())
        check(prefs.edit().remove("sequence").putString("session",Base64.getEncoder().encodeToString(sealed)).commit())
    }
    fun read():RelayIdentity? {
        val bytes=Base64.getDecoder().decode(prefs.getString("session",null)?:return null)
        val aes=Cipher.getInstance("AES/GCM/NoPadding")
        aes.init(Cipher.DECRYPT_MODE,key(false),GCMParameterSpec(128,bytes.copyOf(12)))
        val data=JSONObject(String(aes.doFinal(bytes,12,bytes.size-12),Charsets.UTF_8))
        return RelayIdentity(data.getString("site"),data.getString("seed"),data.getString("device"))
    }
}

internal class Relay(private val host:Activity,private val scan:()->Unit,private val nodes:()->List<JSONObject>) {
    private val storage=RelayStore(host)
    private val ui=Handler(Looper.getMainLooper())
    private val worker=Executors.newSingleThreadExecutor()
    private var session:RelayIdentity?=null
    private var resumed=false
    private var ready=false
    private var reading=false
    private var linking=false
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
        if(!ready) {
            async({storage.read()}) {
                ready=true;session=it.getOrNull()
                if(it.isFailure)toast("无法读取快传凭据，请重新连接")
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
    private fun copy(s:RelayIdentity,n:RelayItem) {
        if(!clipboard(n.text)){toast("复制受限，请在收件箱重试");return}
        toast("快传已复制到剪贴板")
        async({RelayWire.mark(s,listOf(n.id))}) { if(it.isSuccess)refresh() else toast("已复制，标记稍后再试") }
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
        if(session!=null || linking){toast("请先在快传中断开原连接");return}
        Sheet(host,"连接随手记快传？").apply {
            explain(ticket.site)
            explain("只连接自己的收件箱。收到新快传时会自动复制，可在快传内关闭。白板不会自动上传。")
            confirm("确认连接") {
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
    fun home() {
        val s=session
        if(s==null) {
            val dialog=Sheet(host,"随手记快传")
            dialog.explain("在电脑的随手记中点「连接设备」，生成一次性连接码。")
            dialog.item(Mark.Scan,"扫描连接码") { scan() }
            dialog.item(Mark.Copy,"粘贴连接链接") {
                val input=EditText(host).apply {hint="粘贴一次性链接";setSingleLine()}
                Sheet(host,"连接设备").apply {
                    body.addView(input);confirm("下一步"){scanned(input.text.toString())}
                }.show()
            }
            dialog.show();return
        }
        view?.dismiss()
        val sheet=Sheet(host,"随手记快传")
        view=sheet
        sheet.item(Mark.Sync,"多选发送","按点选顺序编号，只发送文字") {pick(null)}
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
                    explain("保留白板和云端快传。再次连接需要重新扫码。")
                    destructive("断开"){session=null;notes=emptyList();version=-1;pendingSelection=null;ui.removeCallbacks(poll);prefs.edit().clear().apply()}
                }.show()
            }
        }.show()
    }
    private fun inviteDevice(s:RelayIdentity,renewals:Int=2) {
        async({RelayWire.invite(s)}) { result->
            result.onFailure {toast(explain(it))}.onSuccess { offer->
                if(session!=s||!resumed) {
                    async({RelayWire.cancel(s,offer)}){}
                    return@onSuccess
                }
                val panel=Sheet(host,"连接另一台设备")
                panel.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                panel.explain(s.site)
                val number=host.txt((offer.pin?:offer.link.substringAfter("#pair=")).chunked(if(offer.pin==null)4 else 3).joinToString(" "),if(offer.pin==null)18 else 30,green,true).apply {
                    pad(4,14);gravity=Gravity.CENTER
                }
                panel.body.addView(number)
                val note=host.txt("在电脑输入上方数字，回来确认。3 分钟内有效。",14,muted).apply{pad(7,8)}
                panel.body.addView(note)
                val copy=host.pill("复制连接链接",false){clipboard(offer.link)}
                panel.body.addView(copy)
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
                            copy.visibility=android.view.View.GONE
                            note.text=request.client+" 请求连接。确认两边数字一致后再允许。连接后可读写和清理整个收件箱。"
                            panel.body.addView(host.pill("数字一致，允许连接"){
                                if(!resumed||session!=s||approved)return@pill
                                approved=true
                                panel.dismiss()
                                async({RelayWire.approve(s,offer,request)}) { outcome->
                                    outcome.onSuccess{toast("已允许连接")}.onFailure{toast(explain(it))}
                                }
                            })
                            panel.body.addView(host.pill("拒绝",false){panel.dismiss()})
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
        for(n in notes) {
            val row=host.panel(true)
            row.addView(host.txt(n.text,16).apply {pad(10,10);maxLines=4;ellipsize=android.text.TextUtils.TruncateAt.END},stretch())
            row.cell(host.action(Mark.Copy,"复制",green,19){copy(s,n)})
            row.touch {
                view?.dismiss()
                Sheet(host,"快传").apply {
                    explain(n.text)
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
        if(session==null){pendingSelection=first;home();return}
        val available=nodes().mapNotNull { n->n.copyContent().takeIf {it.isNotBlank()}?.let { n.uid to it } }.toMap()
        if(available.isEmpty()){toast("当前白板没有可以发送的文字");return}
        val chosen=mutableListOf<String>()
        if(first!=null&&available.containsKey(first.uid))chosen.add(first.uid)
        fun showPicker(){
            val footer=host.panel().apply {pad(14,10)}
            val sheet=Sheet(host,"多选发送",footer)
            sheet.explain("依次点选文字，按序号发送。再次点选取消。")
            val marks=mutableMapOf<String,TextView>()
            val button=host.pill("预览发送"){
                if(chosen.isEmpty())return@pill
                sheet.dismiss()
                preview(chosen.map {available.getValue(it)}){showPicker()}
            }
            footer.addView(button)
            fun update(){
                button.isEnabled=chosen.isNotEmpty();button.alpha=if(button.isEnabled)1f else .45f
                button.text="预览发送 · ${chosen.size}"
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
                        if(chosen.size>=50){toast("一次最多发送 50 条");return@touch}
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
    private fun preview(parts:List<String>,edit:()->Unit) {
        val s=session?:return
        val packet=runCatching {RelayWire.packet(s,parts)}.getOrElse {toast(explain(it));edit();return}
        fun review(){
            val sheet=Sheet(host,"发送到其他设备")
            sheet.explain(RelayWire.organize(parts))
            sheet.item(Mark.Logo,"返回调整"){edit()}
            sheet.confirm("确认发送"){
                if(sending || session!=s)return@confirm
                sending=true
                async({RelayWire.deliver(s,packet)}){ result->
                    sending=false
                    if(result.isSuccess){toast("已发送");refresh()}
                    else {toast(explain(result.exceptionOrNull()!!));if(resumed && session==s)review()}
                }
            }
            sheet.show()
        }
        review()
    }
}
