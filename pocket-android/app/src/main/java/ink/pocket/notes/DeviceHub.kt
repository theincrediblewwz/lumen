package ink.pocket.notes

import android.app.Activity
import android.text.InputType
import android.view.Gravity
import android.view.WindowManager
import android.widget.EditText
import android.widget.Toast
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal class DeviceHub(private val host:Activity,private val store:LocalStore,
    private val scan:()->Unit,private val image:(String)->Unit,private val open:(String)->Unit) {
    private val sync=store.sync
    private val book get()=requireNotNull(store.data)
    private var sheet:Sheet?=null
    private var revision=""
    private val boards=BoardHub(host,store,::show,open)
    val shown get()=sheet?.isShowing==true || boards.shown
    fun close() { sheet?.dismiss();sheet=null;boards.close() }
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
                    append(l.optString("local"));append(l.has("base"));append(l.optBoolean("paused"))
                    append(l.optLong("cursor"));append(l.optLong("seq"));append(l.has("conflictIds"));append(l.has("flight"))
                }
            }
        }
        if(stamp==revision)return
        revision=stamp
        with(view) {
            while(body.childCount>2)body.removeViewAt(2)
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
                    addView(host.txt("在手机和 Mac 之间同步",18,green,true))
                    gap(5)
                    addView(host.txt("在 Mac 打开「设备同步」，扫码配对后，选择要在手机上使用的白板。",15,ink))
                    gap(14)
                    addView(host.pill("扫码配对",true) { dismiss();scan() })
                })
                if(sync.lastError.isNotBlank())explain(sync.lastError)
                explain("首次配对后自动同步。Tailscale 和局域网都可用，请在两端选择相同方式。")
            } else {
                val paused=peers.valuesList().all { it.optBoolean("paused") }
                val status=if(paused)"已暂停" else sync.status
                body.addView(host.panel().apply {
                    background=host.round(if(sync.lastError.isNotEmpty())honey else mint,20);pad(14)
                    addView(host.txt(status,17,ink,true))
                    gap(4)
                    addView(host.txt("前台自动同步，后台由系统定期安排。",13,muted))
                    if(!paused) {
                        gap(11)
                        addView(host.pill("立即同步",true) { sync.wake();notice("已请求同步") })
                    }
                })
                for(peer in peers.valuesList()) {
                    val tag=DeviceTicket.read(peer).tag
                    val at=peer.optLong("last")
                    val last=if(at==0L)"等待首次同步" else "上次同步 "+SimpleDateFormat("MM/dd HH:mm",Locale.CHINA).format(Date(at))
                    item(Mark.Layers,peer.connectionName(),if(peer.optBoolean("paused"))"已暂停 · 点此管理" else last+" · 管理") { settings(tag) }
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
                            l==null->"待确认 · 查看接收范围"
                            l.optBoolean("paused") || peer.optBoolean("paused")->"暂停中"
                            !l.has("base")->"等待接收"
                            book.boards.rows().none { it.uid==l.optString("local") }->"本机回收站 · 恢复后继续"
                            l.has("conflictIds")->"请在电脑核对 · 手机稿在回收站"
                            book.drafts(l.getString("local")).any { it.draft.id.isNotEmpty() }->"有编辑草稿，保存或放弃后同步"
                            book.hasLocalEdit(l)->"手机有改动待同步"
                            else->"双向同步"
                        }
                        item(Mark.Board,title,hint) { manageBoard(tag,o) }
                    }
                }
                item(Mark.Scan,"添加设备") { scan() }
            }
            item(Mark.Import,"从图片识别二维码","只在本机读取所选图片") {
                Sheet(host,"选择连接方式").apply {
                    item(Mark.Layers,"Tailscale") { image("tailscale") }
                    item(Mark.Board,"局域网") { image("lan") }
                }.show()
            }
            item(Mark.Up,"单次投递","扫描 Mac 随手记收件箱的旧版二维码") { scan() }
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
                    explain("这是手机刚创建的白板，请回到原板确认合并。")
                    item(Mark.Board,"继续关联原板") { board(id) }
                    return@apply
                }
                explain("可以绑定已有手机白板，也可接收为独立白板。确认后，两端的编辑、附件、关联提醒和节点删除会同步。")
                if(o.getBoolean("available")) {
                    item(Mark.Branch,"绑定手机已有白板","选择本机白板，预览后合并") { boards.pickPhone(target) }
                    body.addView(host.pill("接收为新白板并同步",true) {
                        dismiss();sync.accept(tag,o);this@DeviceHub.show()
                    })
                }
                item(Mark.Close,"暂不接收") { this@DeviceHub.show() }
            } else {
                val local=l.getString("local")
                if(book.boards.rows().any { it.uid==local }) {
                    item(Mark.Board,"打开手机白板") { open(local) }
                    item(Mark.Layers,"本板同步设置","查看绑定、单独同步或解除绑定") { board(local) }
                }
                else if(l.has("base"))explain("白板已从手机移除。请先从本机回收站恢复，电脑原件不受影响。")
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
            item(Mark.Clock,if(paused)"恢复自动同步" else "暂停自动同步") {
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
