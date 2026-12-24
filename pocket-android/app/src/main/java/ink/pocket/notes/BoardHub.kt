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
    private val devices:()->Unit,private val open:(String)->Unit) {
    private val book get()=requireNotNull(store.data)
    private val sync get()=store.sync
    private var dialog:Sheet?=null
    private var choosing=""
    private var watching=""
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
        return listOf(l.opt("seq"),l.opt("cursor"),l.optLong("last")/60000,l.opt("error"),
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
        val view=sheet("同步设置")
        watching=id
        stamp=revision(id)
        populate(view,id)
        view.show()
    }
    private fun populate(view:Sheet,id:String)=with(view) {
        val phone=book.localBoard(id) ?: return@with
        val target=book.targetFor(id)
        if(target==null) {
            card(phone.title,"仅保存在手机  ·  "+phone.entries.size+" 条记录")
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
                    explain(if(created)"Mac 已建板，等待确认合并。手机内容还没有上传。" else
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
                    item(Mark.Board,"绑定已有 Mac 白板","预览后合并，后续只同步变化") { targets(id) }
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
                item(Mark.Scan,"管理设备") { devices() }
            }
        } else {
            val peer=book.devices.getJSONObject(target.tag)
            val l=target.link(peer) ?: return@with
            val offer=target.offer(peer)
            val last=l.optLong("last")
            val paused=peer.optBoolean("paused") || l.optBoolean("paused")
            val problem=l.optString("error").ifEmpty { sync.notices[target.tag].orEmpty() }
            val hint=when {
                paused->if(book.hasLocalEdit(l))"有改动仅存本机，恢复后继续同步" else "新改动会先保存在手机，恢复后继续同步"
                offer?.optBoolean("available")!=true->"目标暂时不可用"
                l.has("conflictIds")->"有冲突 · 请在 Mac 核对"
                book.drafts(id).any { it.draft.id.isNotEmpty() }->"等待保存编辑中的草稿"
                problem.isNotBlank()->problem
                book.hasLocalEdit(l)->"有改动待同步"
                sync.status=="正在同步…"->"正在同步…"
                last>0->"上次同步  "+SimpleDateFormat("MM/dd HH:mm:ss",Locale.CHINA).format(Date(last))
                else->"等待首次同步"
            }
            val destination=offer?.let { peer.boardLabel(it) } ?: "原白板"
            val panel=card(if(paused)"同步已暂停" else "已绑定 Mac 白板",peer.connectionName(),
                paused || problem.isNotBlank() || l.has("conflictIds"))
            with(panel) {
                gap(12)
                addView(host.txt("手机  ·  "+phone.title,15,ink,true))
                gap(5)
                addView(host.txt("Mac   ·  "+destination,15,ink,true))
                gap(10)
                addView(host.txt(hint,14,if(paused)0xff79501b.toInt() else muted).apply {
                    accessibilityLiveRegion=android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE
                })
                if(!paused) {
                    gap(13)
                    addView(host.pill("立即同步本板",true) { sync.syncNow(id);notice("已请求同步本板") })
                }
            }
            if(!peer.optBoolean("paused"))item(Mark.Clock,if(paused)"恢复本板同步" else "暂停本板同步") {
                sync.setting { target.link(peer)?.let { it.put("paused",!it.optBoolean("paused")) } }
                settings(id)
            }
            item(Mark.Layers,if(peer.optBoolean("paused"))"前往设备恢复同步" else "管理设备") { devices() }
            if(l.has("base"))item(Mark.Close,"解除本板绑定","两端都保留白板",destructive=true) {
                sheet("解除本板绑定？").apply {
                    card("手机  ·  "+phone.title,"Mac  ·  "+destination+"\n"+peer.connectionName(),true)
                    explain("两端保留现有内容。后续编辑各自保存，已发出的改动无法撤回。其他白板照常同步。")
                    if(book.hasLocalEdit(l))explain("本板有待确认的改动。重新绑定原目标时可继续同步。")
                    destructive("确认解除绑定") { sync.detach(target,id);settings(id) }
                }.show()
            }
        }
    }

    private fun create(id:String,site:CreationSite,retry:Boolean) {
        val peer=book.devices.optJSONObject(site.tag) ?: return settings(id)
        val phone=book.localBoard(id) ?: return
        val intent=try { book.requireCreation(site,id) } catch(e:DeviceError) { failure(id,e.reason);return }
        sheet(if(retry)"核对创建结果" else "在 Mac 新建白板").apply {
            card(intent.getString("name"),"手机  ·  "+stats(phone))
            explain("Mac  ·  "+peer.connectionName()+"\n目标项目  ·  "+site.project)
            explain(if(retry)"先在这台 Mac 查找原板。未创建时，将按原请求在同一项目下建板。" else
                "将在该项目下创建一块普通白板。下一步预览并确认绑定后，才会上传内容并开启双向同步。")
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
        sheet("选择手机白板").apply {
            card(peer.boardLabel(offer),"Mac  ·  "+peer.connectionName())
            val start=book.boards.rows().indexOfFirst { it.uid==host.getPreferences(0).getString("activeBoard","") }
            val all=book.boards.rows()
            val ids=book.orderedBoards(start).filter { book.activeLink(all[it].uid)==null && !all[it].docBoard }
            for(i in ids) {
                val b=all[i]
                val hint=if(target.parked(peer,b.uid)!=null)"上次绑定" else if(i==start)"当前" else "手机白板"
                item(Mark.Board,b.title,hint+" · "+b.entries.size+" 条记录") { consent(b.uid,target) }
            }
            if(ids.isEmpty())explain("暂无未绑定的普通白板。")
        }.show()
    }

    private fun targetsRevision()=book.devices.valuesList().joinToString { it.optJSONArray("offers")?.toString().orEmpty()+it.opt("creation")+it.optBoolean("paused")+it.obj("links").length() }
    private fun targets(id:String) {
        val view=sheet("选择 Mac 白板")
        choosing=id
        stamp=targetsRevision()
        fillTargets(view,id)
        view.show()
        sync.wake()
    }
    private fun fillTargets(view:Sheet,id:String)=with(view) {
        val phone=book.localBoard(id) ?: return@with
        card(phone.title,"手机  ·  "+phone.entries.size+" 条记录")
        for(peer in book.devices.valuesList()) {
            if(peer.has("pending"))continue
            val tag=DeviceTicket.read(peer).tag
            if(peer.optBoolean("paused")) {
                item(Mark.Clock,peer.connectionName(),"设备已暂停 · 前往管理") { devices() }
                continue
            }
            explain(peer.connectionName())
            val offers=peer.optJSONArray("offers")?.rows().orEmpty().filter { it.optBoolean("available") }
            if(offers.isEmpty())explain("暂时没有可用目标。请先在 Mac「设备同步」为这台手机授权白板。")
            for(o in offers) {
                val target=BoardTarget(tag,o.uid,o.getString("grant"))
                val other=target.link(peer)
                val title=peer.boardLabel(o)
                val hint=when {
                    other!=null->"已绑定 · "+(book.localBoard(other.getString("local"))?.title ?: "查看绑定")
                    target.parked(peer,id)!=null->"上次绑定 · 恢复增量同步"
                    else->"预览并绑定"
                }
                item(if(other==null)Mark.Board else Mark.Check,title,hint) {
                    if(other==null)consent(id,target)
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
        item(Mark.Restore,"刷新授权列表") { sync.wake();targets(id) }
    }
    private fun consent(id:String,target:BoardTarget) {
        val peer=book.devices.optJSONObject(target.tag) ?: return
        val o=target.offer(peer) ?: return notice("授权已变更，请重新选择")
        sheet("预览白板").apply {
            card(peer.boardLabel(o),"Mac  ·  "+peer.connectionName())
            explain("先下载这块白板，与手机上的「"+book.localBoard(id)?.title+"」对照。确认合并前，不上传手机内容。")
            confirm("同意接收并预览") { read(id,target) }
            item(Mark.Back,"重新选择") { targets(id) }
        }.show()
    }
    private fun read(id:String,target:BoardTarget) {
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
        sheet(if(resume)"恢复原绑定" else "合并预览").apply {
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
            if(resume) {
                val previous=requireNotNull(plan.previous)
                val old=previous.getJSONObject("rows")
                val remoteChanged=plan.snapshot.getJSONObject("rows").valuesList().count {
                    val key=it.getString("kind")+":"+it.uid
                    it.getString("kind")!="board" && old.optJSONObject(key)?.optLong("rev")!=it.getLong("rev")
                }
                val pending=if(book.hasLocalEdit(previous))"手机有待发改动" else "手机没有待发改动"
                explain("$pending，Mac 有 $remoteChanged 项变化。恢复后沿用原进度，冲突稿可在 Mac 核对。")
            } else {
                val count=plan.result.entries.size
                body.addView(host.txt("合并后共 $count 条",19,green,true).apply { pad(7,2) })
                explain("同名记录分别保留，两端各自保留板名。"+
                    (if(plan.moved)"手机节点排在右侧。" else "")+
                    (if(plan.phone.entries.isNotEmpty())"手机合并前的副本可在回收站找回。" else ""))
            }
            val warning=when {
                plan.deleted>0->"手机已移除 "+plan.deleted+" 条原记录，恢复后会同步删除。"
                resume->"恢复后，两端的删除也会同步。"
                else->"确认后，记录、附件和关联提醒双向同步，删除也会同步。"
            }
            body.addView(host.txt(warning,14,0xff754713.toInt(),true).apply { background=host.round(honey,15);pad(13,10) })
            confirm(if(resume)"恢复增量同步" else "确认合并并绑定") {
                val progress=sheet("正在确认绑定")
                progress.explain("正在复核两端内容，请稍候…")
                progress.setCancelable(false)
                progress.show()
                sync.bind(plan) { ok,error->
                    if(!host.isDestroyed && progress.isShowing) {
                        if(ok) {
                            settings(id)
                            sync.syncNow(id)
                            notice("已绑定，后续更新会同步到同一块白板")
                        } else failure(id,error,plan.target)
                    }
                }
            }
            item(Mark.Close,if(book.creation(id)!=null)"稍后绑定，保留新板" else "取消，保留原样") {}
        }.show()
    }
}