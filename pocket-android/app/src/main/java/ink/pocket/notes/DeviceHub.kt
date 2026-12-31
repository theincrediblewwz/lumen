package ink.pocket.notes

import android.app.Activity
import android.text.InputType
import android.view.Gravity
import android.view.WindowManager
import android.widget.EditText
import android.widget.Toast
import org.json.JSONObject

internal class DeviceHub(private val host:Activity,private val store:LocalStore,
    private val relay:()->Unit,private val scan:()->Unit,private val image:(String)->Unit,private val open:(String)->Unit) {
    private val sync=store.sync
    private val book get()=requireNotNull(store.data)
    private var sheet:Sheet?=null
    private var revision=""
    private val boards=BoardHub(host,store,::show,open,{ id->requestFor(id) },::receive)
    private var question:SyncQuestion?=null
    private var prompt:Sheet?=null
    private val seen=mutableSetOf<SyncQuestion>()
    private var pendingOpen=""
    fun home(id:String) {
        if(book.devices.valuesList().none { !it.has("pending") })show()
        else board(id)
    }
    fun offerPrompt(free:Boolean) {
        val current=question
        if(current!=null && !current.current(book))prompt?.dismiss()
        if(prompt?.isShowing==true || !free && !boards.atHome && sheet?.isShowing!=true)return
        val q=book.questions().firstOrNull { it !in seen } ?: return
        if(sheet?.isShowing==true && sync.codes.isNotEmpty())return
        display(q)
    }
    private fun requestFor(id:String) {
        val q=book.questions().firstOrNull { it.local==id }
        if(q!=null)display(q) else board(id)
    }
    private fun display(q:SyncQuestion) {
        if(!q.current(book))return
        val peer=book.devices.getJSONObject(q.target.tag)
        val mac=peer.boardLabel(q.target.offer(peer) ?: return)
        val phone=book.localBoard(q.local) ?: return
        close()
        seen.add(q)
        question=q
        val popup=Sheet(host,if(q.legacy)"Mac 有更新" else "Mac 请求同步")
        prompt=popup
        popup.setOnDismissListener { if(prompt===popup) { prompt=null;question=null } }
        with(popup) {
            body.addView(host.panel().apply {
                background=host.round(mint,20);pad(16,13)
                addView(host.txt("手机  ·  "+phone.title,16,ink,true))
                gap(4)
                addView(host.txt("Mac   ·  "+mac,16,ink,true))
                gap(4)
                addView(host.txt(peer.connectionName(),13,muted))
            })
            explain(if(q.legacy)"直接交换两端改动，包含删除。Mac 不会再弹窗。" else "本次交换两端改动，包含删除。")
            confirm("同步") {
                if(q.current(book)) { sync.answer(q,true);board(q.local) }
                else notice("请求已失效")
            }
            item(Mark.Clock,"稍后") { if(q.legacy)sync.answer(q,false) }
            if(!q.legacy)item(Mark.Close,"拒绝") { sync.answer(q,false) }
        }
        popup.show()
    }
    private fun receive(target:BoardTarget) {
        val peer=book.devices.optJSONObject(target.tag) ?: return
        val o=target.offer(peer) ?: return notice("授权已改变")
        if(peer.optBoolean("paused") || target.link(peer)!=null)return notice("请检查绑定状态")
        Sheet(host,"导入并绑定？").apply {
            explain(peer.boardLabel(o)+" → 手机新空白板")
            confirm("导入并绑定") {
                sync.accept(target.tag,o)
                pendingOpen=target.link(peer)?.optString("local").orEmpty()
                this@DeviceHub.show()
            }
        }.show()
    }
    val shown get()=sheet?.isShowing==true || boards.shown || prompt?.isShowing==true
    fun close() { sheet?.dismiss();sheet=null;boards.close();prompt?.dismiss();prompt=null;question=null }
    fun board(id:String) { close();boards.settings(id) }
    fun show() {
        close()
        val s=Sheet(host,"设备同步")
        sheet=s
        revision=""
        refresh()
        s.show()
    }
    private fun notice(text:String)=Toast.makeText(host,text,Toast.LENGTH_LONG).show()
    fun refresh() {
        if(pendingOpen.isNotEmpty() && book.localBoard(pendingOpen)!=null) {
            val id=pendingOpen;pendingOpen=""
            if(sheet?.isShowing==true) { close();open(id);return }
        }
        boards.refresh()
        if(boards.shown)return
        val view=sheet ?: return
        val peers=book.devices
        val stamp=buildString {
            append(sync.status);append(sync.codes.size);append(sync.notices.values)
            for(p in peers.valuesList()) {
                append(p.uid);append(p.optLong("last")/60000);append(p.optBoolean("paused"));append(p.opt("pending"))
                append(p.opt("offers"));append(p.optJSONArray("retired")?.length())
                for(l in p.obj("links").valuesList()) {
                    append(l.phase);append(l.opt("error"));append(l.optString("local"));append(l.has("base"));append(l.optBoolean("paused"))
                    append(l.optLong("cursor"));append(l.optLong("seq"));append(l.has("conflictIds"));append(l.has("flight"))
                }
            }
        }
        if(stamp==revision)return
        revision=stamp
        with(view) {
            while(body.childCount>2)body.removeViewAt(2)
            item(Mark.Copy,"随手记快传","手机、网页和电脑间传文字"){relay()}
            val pending=sync.codes.entries.firstOrNull { !peers.has(it.key) || peers.optJSONObject(it.key)?.has("pending")==true }
            if(pending!=null) {
                window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                body.addView(host.panel().apply {
                    background=host.round(mint,22)
                    pad(15,16)
                    addView(host.txt("在 Mac 上核对确认码",15,green,true).apply { gravity=Gravity.CENTER })
                    addView(host.txt(pending.value.chunked(3).joinToString("  "),34,ink,true).apply {
                        letterSpacing=.08f;gravity=Gravity.CENTER;pad(0,7)
                    })
                    addView(host.txt("两端数字完全一致后，在电脑上确认。",14,muted).apply { gravity=Gravity.CENTER })
                })
                explain(sync.status)
                if(peers.has(pending.key))item(Mark.Close,"取消配对") { sync.unpair(pending.key);this@DeviceHub.show() }
                return
            }
            window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            if(peers.length()==0) {
                body.addView(host.panel().apply {
                    background=host.round(mint,22);pad(17,16)
                    addView(host.txt("连接 Mac",18,green,true))
                    gap(5)
                    addView(host.txt("扫描 Mac「设备同步」里的配对码。",15,ink))
                    gap(14)
                    addView(host.pill("扫码配对",true) { dismiss();scan() })
                })
                if(sync.lastError.isNotBlank())explain(sync.lastError)

            } else {
                val id=host.getPreferences(0).getString("activeBoard",null) ?: book.boards.rows().first().uid
                val current=book.localBoard(id)
                if(current!=null && peers.valuesList().any { !it.has("pending") }) {
                    val bound=book.activeLink(id)!=null
                    body.addView(host.pill(if(bound)"同步 · "+current.title else "绑定 · "+current.title,true) {
                        board(id)
                    })
                    body.gap(6)
                }
                explain(sync.status)
                for(peer in peers.valuesList()) {
                    val tag=DeviceTicket.read(peer).tag
                    val last="设备管理"
                    item(Mark.Layers,peer.connectionName(),if(peer.optBoolean("paused"))"已暂停 · 点此管理" else last) { settings(tag) }
                    sync.notices[tag]?.let { explain(it) }
                    if((peer.optJSONArray("retired")?.length() ?: 0)>0)explain("有旧授权已撤回，原手机内容已保留。")
                    val offers=peer.optJSONArray("offers")?.rows().orEmpty()
                    if(offers.isEmpty())explain("请在 Mac 上为这台手机选择要同步的白板。")
                    for(o in offers) {
                        val l=peer.obj("links").optJSONObject(o.uid)
                        val available=o.getBoolean("available")
                        val title=if(available)peer.boardLabel(o) else "原白板不可用"
                        val hint=when {
                            !available->"暂时不可用，保留手机内容"
                            l==null->"可绑定"
                            l.optBoolean("paused") || peer.optBoolean("paused")->"暂停中"
                            l.needsAnswer->"待确认"
                            l.has("error")->l.optString("error")
                            !l.has("base")->"等待接收"
                            book.boards.rows().none { it.uid==l.optString("local") }->"本机回收站 · 恢复后继续"
                            l.has("conflictIds")->"请在电脑核对 · 手机稿在回收站"
                            book.drafts(l.getString("local")).any { it.draft.id.isNotEmpty() }->"有编辑草稿，保存或放弃后同步"
                            book.hasLocalEdit(l)->"手机有改动待同步"
                            else->"已绑定"
                        }
                        item(Mark.Board,title,hint) { manageBoard(tag,o) }
                    }
                }
                item(Mark.Scan,"添加设备") { scan() }
            }
            item(Mark.Import,"从图片扫码") {
                Sheet(host,"选择连接方式").apply {
                    item(Mark.Layers,"Tailscale") { image("tailscale") }
                    item(Mark.Board,"局域网") { image("lan") }
                }.show()
            }
            item(Mark.More,"其他方式") {
                Sheet(host,"其他方式").apply {
                    item(Mark.Up,"单次投递","扫描旧版随手记收件箱") { scan() }
                }.show()
            }
        }
    }
    private fun manageBoard(tag:String,o:JSONObject) {
        val peer=book.devices.optJSONObject(tag) ?: return
        val l=peer.obj("links").optJSONObject(o.uid)
        Sheet(host,peer.boardLabel(o)).apply {
            if(l==null) {
                explain(peer.connectionName())
                val target=BoardTarget(tag,o.uid,o.getString("grant"))
                val id=o.optString("localId")
                if(peer.optJSONObject("intents")?.has(id)==true) {
                    explain("请回到手机原板确认绑定。")
                    item(Mark.Board,"继续关联原板") { board(id) }
                    return@apply
                }
                if(o.getBoolean("available")) {
                    item(Mark.Import,"导入到手机","选择空白板或新建") { boards.pickPhone(target) }
                    val idNow=host.getPreferences(0).getString("activeBoard",null)
                    val current=idNow?.let { book.localBoard(it) }
                    if(current!=null && book.activeLink(current.uid)==null && !current.docBoard)
                        item(Mark.Board,"绑定当前白板",current.title) { boards.read(current.uid,target) }
                }
            } else {
                val local=l.getString("local")
                if(book.boards.rows().any { it.uid==local }) {
                    item(Mark.Board,"打开手机白板") { open(local) }
                    item(Mark.Layers,"本板同步设置","查看绑定、单独同步或解除绑定") { board(local) }
                }
                else if(l.has("base"))explain("白板已从手机移除。请先从本机回收站恢复，电脑原件不受影响。")
                else if(l.phase.isEmpty() && !l.optBoolean("paused") && !peer.optBoolean("paused") && o.getBoolean("available")) {
                    item(Mark.Import,"继续接收") {
                        sync.accept(tag,o)
                        this@DeviceHub.show()
                    }
                }
                item(Mark.Clock,if(l.optBoolean("paused"))"恢复此白板同步" else "暂停此白板同步") {
                    sync.setting { peer.obj("links").optJSONObject(o.uid)?.let { it.put("paused",!it.optBoolean("paused")) } }
                    this@DeviceHub.show()
                }
                if(l.has("conflictIds")) {
                    explain("Mac 已保留冲突记录，请在电脑「设备同步」核对。手机端可从回收站恢复独立副本。")
                    item(Mark.Check,"已在电脑核对，隐藏提示") {
                        sync.setting { peer.obj("links").optJSONObject(o.uid)?.remove("conflictIds") };this@DeviceHub.show()
                    }
                }
                item(Mark.Back,"返回设备同步") { this@DeviceHub.show() }
            }
        }.show()
    }
    private fun settings(tag:String) {
        val peer=book.devices.optJSONObject(tag) ?: return
        Sheet(host,peer.connectionName()).apply {
            val paused=peer.optBoolean("paused")
            item(Mark.Clock,if(paused)"恢复设备" else "暂停设备") {
                sync.setting { peer.put("paused",!paused) };this@DeviceHub.show()
            }
            item(Mark.Layers,"更新电脑地址","更换网络后，按 Mac 显示的地址修改") {
                Sheet(host,"更新电脑地址").apply {
                    explain("请先在 Mac 核对连接方式。保留配对身份和白板授权。")
                    val input=EditText(host).apply {
                        setText(peer.getString("host"));inputType=InputType.TYPE_CLASS_PHONE
                        background=host.round(paper,16);pad(12);setTextColor(ink)
                    }
                    body.addView(input)
                    for((key,title) in listOf("tailscale" to "Tailscale","lan" to "局域网"))body.addView(host.pill(title,key==peer.getString("transport")) {
                        val target=runCatching { DeviceTicket(peer.getString("scope"),peer.uid,key,input.text.toString().trim()) }.getOrNull()
                        if(target==null)input.error="请输入对应网络的 IPv4 地址"
                        else { dismiss();sync.setting { peer.put("host",target.host).put("transport",target.transport) };this@DeviceHub.show() }
                    })
                }.show()
            }
            item(Mark.Trash,"解除配对",destructive=true) {
                Sheet(host,"解除配对？").apply {
                    explain("删除手机配对凭据并停止同步。本机白板和未发送的编辑仍会保留。请在 Mac 也移除此设备。")
                    destructive("解除配对") { sync.unpair(tag);this@DeviceHub.show() }
                }.show()
            }
        }.show()
    }
}
