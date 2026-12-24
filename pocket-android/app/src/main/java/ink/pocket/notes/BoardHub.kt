package ink.pocket.notes

import android.app.Activity
import android.widget.LinearLayout
import android.widget.Toast
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import org.json.JSONObject

/** Per-board settings are separate from device-wide pairing and pause controls. */
internal class BoardHub(private val host:Activity,private val store:LocalStore,
    private val devices:()->Unit,private val open:(String)->Unit,private val prompt:(String)->Unit,
    private val receive:(BoardTarget)->Unit) {
    private val book get()=requireNotNull(store.data)
    private val sync get()=store.sync
    private var dialog:Sheet?=null
    private var choosing=""
    private var watching=""
    private var importing=false
    val atHome get()=shown && watching.isNotBlank()
    private var stamp=""
    val shown get()=dialog?.isShowing==true
    fun close() { dialog?.dismiss();dialog=null;watching="";choosing="" }
    private fun sheet(title:String):Sheet {
        close()
        return Sheet(host,title).also { dialog=it }
    }
    private fun notice(text:String)=Toast.makeText(host,text,Toast.LENGTH_LONG).show()
    private fun Sheet.card(title:String,subtitle:String,warm:Boolean=false):LinearLayout {
        val panel=host.panel().apply {
            background=host.round(if(warm)honey else mint,21)
            pad(16,14)
            addView(host.txt(title,17,if(warm)ink else green,true))
            gap(4)
            addView(host.txt(subtitle,14,muted))
        }
        body.addView(panel)
        body.gap(7)
        return panel
    }

    private fun revision(id:String):String {
        val target=book.targetFor(id) ?: return targetsRevision()+book.creation(id)?.optString("phase")
        val peer=book.devices.getJSONObject(target.tag)
        val l=target.link(peer) ?: return "missing"
        return listOf(l.phase,l.opt("outcome"),peer.opt("requests"),l.opt("seq"),l.opt("cursor"),l.optLong("last")/60000,l.opt("error"),
            l.opt("paused"),l.has("flight"),l.has("conflictIds"),peer.opt("paused"),
            sync.status,sync.notices[target.tag],target.offer(peer)).joinToString()
    }
    fun refresh() {
        if(shown && choosing.isNotEmpty() && stamp!=targetsRevision()) {
            val view=dialog ?: return
            while(view.body.childCount>2)view.body.removeViewAt(2)
            stamp=targetsRevision()
            fillTargets(view,choosing)
        }
        val id=watching
        if(!shown || id.isEmpty() || stamp==revision(id))return
        val current=dialog ?: return
        while(current.body.childCount>2)current.body.removeViewAt(2)
        stamp=revision(id)
        populate(current,id)
    }
    fun settings(id:String) {
        val view=sheet(if(book.activeLink(id)==null)"绑定白板" else "白板同步")
        watching=id
        stamp=revision(id)
        populate(view,id)
        view.show()
    }
    private fun populate(view:Sheet,id:String)=with(view) {
        val phone=book.localBoard(id) ?: return@with
        val target=book.targetFor(id)
        if(target==null) {
            card(phone.title,"手机  ·  "+if(phone.entries.isEmpty())"空白板" else phone.entries.size.toString()+" 条记录")
            if(phone.docBoard) {
                explain("这是文档白板，请从设备同步单独接收。")
                item(Mark.Layers,"设备同步") { devices() }
                return@with
            }
            val paired=book.devices.valuesList().any { !it.has("pending") }
            if(!paired) {
                explain("先配对 Mac 并授权目标白板，再将本板与它绑定。")
                confirm("前往设备同步") { devices() }
            } else {
                val pending=book.creation(id)
                if(pending!=null) {
                    val site=pending.intentSite()
                    val created=pending.has("board")
                    explain(if(created)"Mac 已建板，确认绑定后上传。" else
                        "上次创建还未收到确认。继续会先查找原板，避免重复创建。")
                    confirm(if(created)"继续预览并绑定" else "核对创建结果") {
                        if(created)read(id,BoardTarget(site.tag,pending.getString("board"),pending.getString("grant")))
                        else create(id,site,true)
                    }
                    item(Mark.Close,"结束这次关联","保留两端已有内容") {
                        sheet("结束关联？").apply {
                            explain("手机白板保持原样。如果 Mac 已经创建了白板，也会保留，以后可从已有白板中选择。")
                            confirm("保留白板并结束") { sync.forgetCreation(id);settings(id) }
                        }.show()
                    }
                } else {
                    if(phone.entries.isEmpty()) {
                        confirm("选择 Mac 白板") { targets(id) }
                    } else {
                        confirm("绑定 Mac 空白板") { targets(id) }
                        item(Mark.Import,"从 Mac 导入","另选手机空白板") { targets(id,true) }
                    }
                    for(p in book.devices.valuesList()) {
                        val existing=p.mapped(id)
                        if(existing?.optBoolean("available")==true && !p.optBoolean("paused")) {
                            val target=BoardTarget(DeviceTicket.read(p).tag,existing.uid,existing.getString("grant"))
                            item(Mark.Restore,"找回 Mac 原板",p.boardLabel(existing)+" · "+p.connectionName()) { consent(id,target) }
                        } else if(existing==null)p.site()?.let { site->
                            item(Mark.Plus,"在 Mac 新建白板",site.project+" · "+p.connectionName()) { create(id,site,false) }
                        }
                    }
                }
                item(Mark.Scan,"设备管理") { devices() }
            }
        } else {
            val peer=book.devices.getJSONObject(target.tag)
            val l=target.link(peer) ?: return@with
            val offer=target.offer(peer)
            val paused=book.syncPaused(id)
            val destination=offer?.let { peer.boardLabel(it) } ?: "原白板"
            val error=l.optString("error")
            val hint=when {
                paused->"已暂停 · 仅存本机"
                offer?.optBoolean("available")!=true->"Mac 白板暂不可用"
                l.has("conflictIds")->"有冲突 · 请在 Mac 核对"
                error.isNotBlank()->error
                l.needsAnswer->if(l.phase=="changed")"Mac 有更新" else "Mac 请求同步"
                l.phase=="send"->"正在发送请求…"
                l.phase=="waiting"->"等待 Mac 确认"
                l.phase.isNotEmpty()->"正在同步…"
                l.optString("outcome").isNotBlank() && l.optString("outcome")!="已同步"->l.optString("outcome")
                book.hasLocalEdit(l)->"本机有改动"
                l.optLong("last")>0->"上次同步  "+SimpleDateFormat("MM/dd HH:mm:ss",Locale.CHINA).format(Date(l.optLong("last")))
                else->"已绑定"
            }
            val panel=card(phone.title,"Mac  ·  "+destination,paused || error.isNotBlank() || l.needsAnswer)
            panel.gap(10)
            panel.addView(host.txt(hint,14,ink,true).apply {
                accessibilityLiveRegion=android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE
            })
            when {
                peer.optBoolean("paused")->confirm("管理设备") { devices() }
                paused->confirm("恢复本板") { sync.setting { l.put("paused",false) };settings(id) }
                l.needsAnswer->confirm("查看请求") { prompt(id) }
                l.phase.isEmpty()->confirm("同步") {
                    if(peer.optBoolean("requests")) {
                        sync.request(id,false)
                        settings(id)
                    } else legacy(id,destination)
                }
                error.isNotBlank()->confirm("重试") { sync.wake();settings(id) }
            }
            item(Mark.Layers,"管理绑定",peer.connectionName()) { manage(id) }
        }
    }

    private fun legacy(id:String,destination:String) {
        sheet("直接同步？").apply {
            explain("当前 Mac 不支持弹窗确认。与「"+destination+"」直接同步一次，包含删除。")
            confirm("直接同步") { sync.request(id,true);settings(id) }
            item(Mark.Back,"返回") { settings(id) }
        }.show()
    }

    private fun manage(id:String) {
        val phone=book.localBoard(id) ?: return
        val target=book.targetFor(id) ?: return settings(id)
        val peer=book.devices.getJSONObject(target.tag)
        val l=target.link(peer) ?: return
        val destination=target.offer(peer)?.let { peer.boardLabel(it) } ?: "原白板"
        sheet("管理绑定").apply {
            card(phone.title,"Mac  ·  "+destination)
            if(!peer.optBoolean("paused"))item(Mark.Clock,if(l.optBoolean("paused"))"恢复本板" else "暂停本板") {
                sync.setting { target.link(peer)?.let { it.put("paused",!it.optBoolean("paused")) } }
                settings(id)
            }
            item(Mark.Layers,"设备管理",peer.connectionName()) { devices() }
            if(l.has("base"))item(Mark.Close,"解除绑定",destructive=true) {
                sheet("解除绑定？").apply {
                    card(phone.title,"Mac  ·  "+destination,true)
                    explain("两端白板都保留。重新绑定原板可沿用进度。")
                    destructive("解除绑定") { sync.detach(target,id);settings(id) }
                }.show()
            }
        }.show()
    }

    private fun create(id:String,site:CreationSite,retry:Boolean) {
        val peer=book.devices.optJSONObject(site.tag) ?: return settings(id)
        val phone=book.localBoard(id) ?: return
        val intent=try { book.requireCreation(site,id) } catch(e:DeviceError) { failure(id,e.reason);return }
        sheet(if(retry)"核对创建结果" else "在 Mac 新建白板").apply {
            card(intent.getString("name"),"手机  ·  "+stats(phone))
            explain("Mac  ·  "+peer.connectionName()+"\n目标项目  ·  "+site.project)
            explain(if(retry)"先在这台 Mac 查找原板。未创建时，将按原请求在同一项目下建板。" else
                "先建空白板，确认绑定后再上传。")
            confirm(if(retry)"继续查找或创建" else "确认新建并预览") {
                val progress=sheet("正在核对 Mac 白板")
                progress.explain("正在确认授权与创建结果…")
                progress.show()
                sync.create(id,site) { target,error->
                    if(progress.isShowing && !host.isDestroyed) {
                        if(target==null)failure(id,error)
                        else read(id,target)
                    }
                }
            }
            item(Mark.Back,"返回同步设置") { settings(id) }
        }.show()
    }
    fun pickPhone(target:BoardTarget) {
        val peer=book.devices.optJSONObject(target.tag) ?: return
        val offer=target.offer(peer) ?: return
        sheet("导入到手机").apply {
            card(peer.boardLabel(offer),"Mac  ·  "+peer.connectionName())
            confirm("新建手机空白板") { receive(target) }
            val start=book.boards.rows().indexOfFirst { it.uid==host.getPreferences(0).getString("activeBoard","") }
            val all=book.boards.rows()
            val ids=book.orderedBoards(start).filter { book.activeLink(all[it].uid)==null && !all[it].docBoard && book.drafts(all[it].uid).isEmpty() && book.creation(all[it].uid)==null && (all[it].entries.isEmpty() || target.parked(peer,all[it].uid)!=null) }
            for(i in ids) {
                val b=all[i]
                val hint=if(target.parked(peer,b.uid)!=null)"上次绑定" else if(i==start)"当前" else "手机白板"
                item(Mark.Board,b.title,hint+" · "+b.entries.size+" 条记录") { consent(b.uid,target) }
            }

        }.show()
    }

    private fun targetsRevision()=book.devices.valuesList().joinToString { it.optJSONArray("offers")?.toString().orEmpty()+it.opt("creation")+it.optBoolean("paused")+it.obj("links").length() }
    private fun targets(id:String,inbound:Boolean=false) {
        val view=sheet(if(inbound)"从 Mac 导入" else "选择 Mac 白板")
        importing=inbound
        choosing=id
        stamp=targetsRevision()
        fillTargets(view,id)
        view.show()
        sync.wake()
    }
    private fun fillTargets(view:Sheet,id:String)=with(view) {
        val phone=book.localBoard(id) ?: return@with
        if(!importing)card(phone.title,"手机  ·  "+phone.entries.size+" 条记录")
        for(peer in book.devices.valuesList()) {
            if(peer.has("pending"))continue
            val tag=DeviceTicket.read(peer).tag
            if(peer.optBoolean("paused")) {
                item(Mark.Clock,peer.connectionName(),"设备已暂停 · 前往管理") { devices() }
                continue
            }
            explain(peer.connectionName())
            val offers=peer.optJSONArray("offers")?.rows().orEmpty().filter { it.optBoolean("available") }
            if(offers.isEmpty())explain("请在 Mac「同步范围」勾选白板。")
            for(o in offers) {
                val target=BoardTarget(tag,o.uid,o.getString("grant"))
                val other=target.link(peer)
                val title=peer.boardLabel(o)
                val hint=when {
                    other!=null->"已绑定 · "+(book.localBoard(other.getString("local"))?.title ?: "查看绑定")
                    target.parked(peer,id)!=null->"上次绑定 · 恢复增量同步"
                    importing->"选择导入位置"
                    o.has("nodes")->o.optInt("nodes").let { if(it==0)"空白板" else "$it 条记录" }
                    else->"查看内容"
                }
                item(if(other==null)Mark.Board else Mark.Check,title,hint) {
                    if(other==null) { if(importing)pickPhone(target) else read(id,target) }
                    else {
                        val key=other.getString("local")
                        sheet("目标已绑定").apply {
                            explain("同一目标只绑定一块手机白板。要更换手机白板，请先解除原绑定。")
                            if(book.localBoard(key)!=null) {
                                item(Mark.Board,"打开原白板") { open(key) }
                                item(Mark.Layers,"查看原绑定") { settings(key) }
                            } else explain("请先在回收站恢复原白板，或到设备同步核对接收状态。")
                            item(Mark.Back,"重新选择") { targets(id) }
                        }.show()
                    }
                }
            }
        }
        item(Mark.Restore,"刷新") { targets(id,importing) }
    }
    private fun consent(id:String,target:BoardTarget)=read(id,target)
    fun read(id:String,target:BoardTarget) {
        val progress=sheet("正在读取白板")
        progress.explain("正在核对授权、记录和图片…")
        progress.show()
        sync.preview(id,target) { plan,error->
            if(progress.isShowing && !host.isDestroyed) {
                if(plan==null)failure(id,error,target)
                else preview(plan)
            }
        }
    }
    private fun failure(id:String,error:String,target:BoardTarget?=null) {
        val pending=book.creation(id)
        sheet(if(pending!=null && target==null)"还未确认创建结果" else "暂时无法绑定").apply {
            explain(error)
            if(pending!=null && target==null) {
                explain("手机原稿已保留。重试会先查找这次创建的白板，不会重复新建。")
                confirm("核对创建结果") { create(id,pending.intentSite(),true) }
            }
            if(target!=null)confirm("重新预览") { read(id,target) }
            item(Mark.Board,"查看本板同步设置") { settings(id) }
            item(Mark.Layers,"管理设备") { devices() }
        }.show()
    }
    private fun stats(b:JSONObject):String {
        val photos=b.entries.sumOf { it.photoKeys.size }
        val docs=b.entries.sumOf { it.documents.size }
        val endpoints=b.connections.mapTo(hashSetOf()) { it.optString("from") to it.optString("to") }
        val edges=b.connections.size+b.entries.count { n-> n.parentId.isNotEmpty() && (n.parentId to n.uid) !in endpoints }
        return b.entries.size.toString()+" 条记录 · $edges 条连线 · $photos 张图片"+if(docs>0)" · $docs 份附件" else ""
    }
    private fun preview(plan:BoardPlan) {
        val resume=plan.resume
        val id=plan.local
        sheet(when { resume->"恢复绑定";plan.bothFull->"两边都有内容";else->"确认绑定" }).apply {
            val peer=book.devices.optJSONObject(plan.target.tag) ?: return
            val name=plan.target.offer(peer)?.let { peer.boardLabel(it) } ?: plan.mac.title
            val panel=host.panel().apply { background=host.round(paper,21);pad(16,14) }
            fun side(title:String,b:JSONObject) {
                panel.addView(host.txt(title,16,ink,true))
                panel.gap(3)
                panel.addView(host.txt(stats(b),14,muted))
            }
            side("手机  ·  "+plan.phone.title,plan.phone)
            panel.gap(12)
            side("Mac   ·  "+name,plan.mac)
            val sample=plan.mac.entries.asSequence().map { it.caption.lineSequence().first().trim() }
                .filter { it.isNotBlank() }.take(2).joinToString("、") { it.withLimit(54) }
            if(sample.isNotEmpty()) {
                panel.gap(5)
                panel.addView(host.txt("内容示例  ·  "+sample,14,ink))
            }
            panel.gap(4)
            panel.addView(host.txt(peer.connectionName(),13,muted))
            body.addView(panel)
            body.gap(10)
            if(plan.bothFull) {
                explain("为避免重复，两块原板都不会改动。")
                confirm("换一块 Mac 空白板") { targets(id) }
                item(Mark.Import,"换一块手机空白板") { pickPhone(plan.target) }
                return@apply
            }
            val message=when {
                resume && plan.deleted>0->"恢复后，将同步手机上的 "+plan.deleted+" 条删除。"
                resume->"沿用原进度，包含两端修改和删除。"
                plan.phone.entries.isNotEmpty()->"手机 → Mac　首次传入 "+plan.phone.entries.size+" 条"
                plan.mac.entries.isNotEmpty()->"Mac → 手机　首次导入 "+plan.mac.entries.size+" 条"
                else->"绑定两块空白板"
            }
            body.addView(host.txt(message,15,green,true).apply { pad(8,4) })
            explain("以后点「同步」交换改动，包含删除。")
            confirm(if(resume)"恢复绑定" else "绑定") {
                val progress=sheet("正在确认绑定")
                progress.explain("正在复核两端内容，请稍候…")
                progress.setCancelable(false)
                progress.show()
                sync.bind(plan) { ok,error->
                    if(!host.isDestroyed && progress.isShowing) {
                        if(ok) {
                            open(id)
                            settings(id)
                        } else failure(id,error,plan.target)
                    }
                }
            }
            item(Mark.Close,if(book.creation(id)!=null)"稍后绑定" else "取消") {}
        }.show()
    }
}