package ink.pocket.notes

import android.Manifest.permission.CAMERA
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.net.Uri
import android.os.Bundle
import android.view.*
import android.view.inputmethod.InputMethodManager
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.core.view.*
import androidx.lifecycle.ViewModelProvider
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread

class Main:ComponentActivity() {
    private val store by lazy { ViewModelProvider(this)[LocalStore::class.java] }
    private val prefs by lazy { getPreferences(0) }
    private val book get()=requireNotNull(store.data)
    private var index=0
    private val board get()=book.boards.getJSONObject(index)
    private var canvasMode=false
    private var level=""
    private var busy=false
    private lateinit var root:LinearLayout
    private lateinit var titleView:TextView
    private lateinit var tabs:ModeSwitch
    private lateinit var info:TextView
    private lateinit var fit:View
    private lateinit var failure:TextView
    private lateinit var stage:FrameLayout
    private lateinit var composer:Composer
    private var camera:Camera?=null
    private var outline:Outline?=null
    private var canvas:CanvasBoard?=null
    private var returnLevel=""
    private val live get()=!isFinishing && !isDestroyed

    private val scanner=registerForActivityResult(StartActivityForResult()) { result ->
        if(result.resultCode==RESULT_OK) result.data?.getStringExtra("qr")?.let(::sync)
    }
    private val cameraPermission=registerForActivityResult(RequestPermission()) {
        if(it) scan() else message("扫码需要相机权限")
    }
    private val picker=registerForActivityResult(PickVisualMedia()) { uri ->
        if(uri!=null) acceptPicture(uri)
    }
    private val imageFile=registerForActivityResult(OpenDocument()) { uri ->
        if(uri!=null) acceptPicture(uri)
    }
    private fun chooseImage() {
        if(store.loadingImage) { message("正在处理图片"); return }
        val request=PickVisualMediaRequest(PickVisualMedia.ImageOnly)
        runCatching { picker.launch(request) }.onFailure {
            runCatching { imageFile.launch(arrayOf("image/*")) }.onFailure { message("无法打开图片选择器") }
        }
    }
    private fun acceptPicture(uri:Uri) {
        if(::composer.isInitialized) composer.loading()
        store.select(uri)
    }
    private val zipExporter=registerForActivityResult(CreateDocument("application/zip")) { uri ->
        if(uri!=null) export(uri)
    }
    private val exporter=registerForActivityResult(CreateDocument("application/json")) { uri ->
        if(uri!=null) export(uri)
    }
    private val importer=registerForActivityResult(OpenDocument()) { uri ->
        if(uri!=null) store.preview(uri) { copies->
            if(live) {
                if(copies==null) message("无法读取有效的随手记备份，请检查文件和格式。原记录未改动")
                else offerImport(copies)
            }
        }
    }
    override fun onCreate(savedInstanceState:Bundle?) {
        super.onCreate(savedInstanceState)
        val state=savedInstanceState
        WindowCompat.setDecorFitsSystemWindows(window,false)
        WindowCompat.getInsetsController(window,window.decorView).apply {
            isAppearanceLightStatusBars=true
            isAppearanceLightNavigationBars=true
        }
        window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(paper))
        store.onLoad={ open(state) }
        if(store.ready) open(state)
    }
    private fun open(state:Bundle?) {
        if(store.data==null) {
            setContentView(txt("无法读取本地记录，已停止写入。\n请保留应用数据。\n\n"+store.path,16)
                .apply { pad(32); setTextIsSelectable(true) })
            return
        }
        index=prefs.getInt("index",0).coerceIn(0,book.boards.length()-1)
        canvasMode=prefs.getBoolean("canvas",false)
        level=state?.getString("level") ?: ""
        returnLevel=level
        if(state?.containsKey("cx")==true) camera=Camera(state.getFloat("cx"),state.getFloat("cy"),state.getFloat("scale"))
        root=panel().apply { setBackgroundColor(paper); isFocusableInTouchMode=true }
        header()
        failure=txt("尚未写入本机，点此重试",14,amber,true).apply {
            pad(20,10)
            visibility=if(store.failed) View.VISIBLE else View.GONE
            setOnClickListener { store.save() }
        }
        root.addView(failure)
        store.onWrite={ ok->failure.visibility=if(ok) View.GONE else View.VISIBLE }
        stage=FrameLayout(this)
        root.addView(stage,LinearLayout.LayoutParams(-1,0,1f))
        composer=Composer(this,::submit,::chooseImage) { id ->
            board.entries.find { it.uid==id }?.let { confirmRemove(it,true) }
        }
        root.addView(composer,LinearLayout.LayoutParams(-1,-2).apply { setMargins(dp(14),dp(9),dp(14),dp(10)) })
        insets()
        setContentView(root)
        render(false)
        if(state!=null) composer.restore(state)
        if(store.loadingImage) composer.loading()
        store.onPicked={ key->
            composer.loaded(key)
            if(key==null) message("图片无法读取，请选择有效图片，原记录未改动")
        }
        store.deliver()
        onBackPressedDispatcher.addCallback(this,object:OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    composer.hasDraft -> composer.allow {}
                    outline?.back()==true -> Unit
                    else -> moveTaskToBack(true)
                }
            }
        })
    }
    private fun insets() {
        ViewCompat.setOnApplyWindowInsetsListener(root) { v,i ->
            val bars=i.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime=i.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left,bars.top,bars.right,maxOf(bars.bottom,ime.bottom))
            i
        }
        ViewCompat.setWindowInsetsAnimationCallback(root,object:
            WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
            var before=0
            var delta=0
            override fun onPrepare(animation:WindowInsetsAnimationCompat) { before=composer.bottom }
            override fun onStart(animation:WindowInsetsAnimationCompat,bounds:WindowInsetsAnimationCompat.BoundsCompat):WindowInsetsAnimationCompat.BoundsCompat {
                delta=before-composer.bottom
                return bounds
            }
            override fun onProgress(i:WindowInsetsCompat,animations:MutableList<WindowInsetsAnimationCompat>):WindowInsetsCompat {
                val a=animations.firstOrNull { it.typeMask and WindowInsetsCompat.Type.ime()!=0 }
                if(a!=null) composer.translationY=delta*(1-a.interpolatedFraction)
                return i
            }
            override fun onEnd(animation:WindowInsetsAnimationCompat) { composer.translationY=0f }
        })
    }
    private fun header() {
        val head=panel(true)
        head.setPadding(dp(17),dp(8),dp(10),0)
        val name=panel(true)
        name.cell(icon(Mark.Logo,white,21).apply { background=round(green,12) },34)
        name.gap(10)
        titleView=txt("",24,ink,true).short()
        name.addView(titleView,LinearLayout.LayoutParams(-2,-2).apply { weight=0f })
        name.cell(icon(Mark.Down,muted,17),25,48)
        name.touch { composer.allow { boards() } }
        name.addOnLayoutChangeListener { _,l,_,r,_,_,_,_,_ ->
            val max=(r-l-dp(70)).coerceAtLeast(dp(20))
            if(titleView.maxWidth!=max) titleView.maxWidth=max
        }
        head.addView(name,stretch(dp(56)))
        head.cell(action(Mark.Scan,"扫码同步",ink,23) { composer.allow { scan() } },46)
        head.cell(action(Mark.More,"更多",ink,23) { composer.allow { more() } },46)
        root.addView(head)
        val modeBar=panel(true)
        modeBar.pad(18,9)
        tabs=ModeSwitch(this) { next ->
            if(next!=canvasMode) {
                if(canvasMode) { camera=canvas?.camera(); level=returnLevel }
                else returnLevel=level
                canvasMode=next
                prefs.edit().putBoolean("canvas",next).apply()
                render(true)
                if(next && level.isNotEmpty()) canvas?.post { canvas?.reveal(level) }
            }
        }
        modeBar.addView(tabs,dp(182),dp(42))
        info=txt("",13,muted).short().apply { gravity=Gravity.END or Gravity.CENTER_VERTICAL }
        modeBar.gap(6)
        modeBar.addView(info,stretch())
        fit=action(Mark.Fit,"查看全部",green,21) { canvas?.fit() }
        modeBar.cell(fit,42)
        root.addView(modeBar)
    }

    private fun render(animate:Boolean=true,focusId:String="",keepScroll:Boolean=false) {
        titleView.text=board.title
        val scroll=if(keepScroll) outline?.remember() else null
        val old=stage.getChildAt(stage.childCount-1)
        tabs.setMode(canvasMode,animate)
        outline=null
        canvas=null
        val entries=board.entries
        val pending=entries.count { it.task && !it.done }
        info.text=if(canvasMode) "长按新建" else if(entries.isEmpty()) "" else
            if(level.isEmpty() && !prefs.getBoolean("explored",false)) "左滑进入子层" else
            if(pending>0) "${entries.size} 条 · $pending 待办" else "${entries.size} 条记录"
        fit.visibility=if(canvasMode) View.VISIBLE else View.GONE
        val v=if(canvasMode) {
            CanvasBoard(this,board,camera,::edit,::toggle,{ spot,owner,task ->
                composer.allow { composer.start(Draft(parentId=owner?.uid ?: "",at=if(owner==null) spot else null,task=task)) }
            }, { point ->
                composer.allow { composer.start(Draft(at=point),requestFocus=false); composer.pick() }
            },::removeFromRow, { store.save() }).also { canvas=it }
        } else {
            Outline(this,board,level,::edit,::toggle,::removeFromRow) { parent ->
                level=parent
                if(!prefs.getBoolean("explored",false)) {
                    prefs.edit().putBoolean("explored",true).apply()
                    info.text=if(pending==0) "${entries.size} 条记录" else "${entries.size} 条 · $pending 待办"
                }
                composer.target(level)
            }.also { outline=it; it.restore(scroll); level=it.parentKey }
        }
        composer.target(if(canvasMode) "" else level)
        val lp=FrameLayout.LayoutParams(-1,-1)
        if(canvasMode) lp.setMargins(dp(12),dp(4),dp(12),dp(2))
        stage.addView(v,lp)
        if(old!=null) {
            old.animate().cancel()
            stage.removeView(old)
            if(animate) {
                stage.overlay.add(old)
                old.animate().alpha(0f).translationY(-dp(7).toFloat()).setDuration(motion(155))
                    .withEndAction { stage.overlay.remove(old) }.start()
            }
        }
        if(animate) v.appear(10)
        if(focusId.isNotEmpty()) {
            outline?.let { it.post { it.accent(focusId) } }
            val target=canvas
            target?.postDelayed({ if(target===canvas) target.reveal(focusId) },motion(280))
        }
    }
    private fun edit(n:JSONObject) {
        composer.allow { composer.start(Draft(n.uid,n.parentId,task=n.task,photo=n.photo),n.caption) }
    }
    private fun toggle(n:JSONObject) {
        camera=canvas?.camera() ?: camera
        n.put("done",!n.done)
        n.bump()
        store.save()
        render(false,n.uid,keepScroll=true)
    }
    private fun submit(d:Draft,text:String):Boolean {
        if(text.toByteArray().size>65536) { message("单条内容最多 64 KiB，请分开记录"); return false }
        val edited=board.entries.find { it.uid==d.id }
        if(d.id.isNotEmpty() && edited==null || d.parentId.isNotEmpty() && board.entries.none { it.uid==d.parentId }) {
            message("找不到对应记录，内容仍保留在输入栏"); return false
        }
        camera=canvas?.camera() ?: camera
        val item=if(edited==null) board.addEntries(text,d.task,d.parentId,d.at,d.photo)
        else edited.apply {
            if(caption!=text || photo!=d.photo) {
                put("text",text)
                if(photo!=null && d.photo==null) put("photoRemoved",true)
                if(d.photo!=null) { put("photo",d.photo); remove("photoRemoved") } else remove("photo")
                bump()
            }
        }
        if(!canvasMode) level=item.parentId else returnLevel=item.parentId
        store.save()
        render(false,item.uid,edited!=null)
        return true
    }
    private fun removeFromRow(n:JSONObject) {
        composer.allow { confirmRemove(n,false) }
    }
    private fun confirmRemove(n:JSONObject,editing:Boolean) {
        val target=board
        val children=target.branch(n.uid).size-1
        fun move(whole:Boolean) {
            if(editing) composer.clear()
            camera=canvas?.camera() ?: camera
            book.recycle(target,n,whole)
            val remaining=target.entries.map { it.uid }.toSet()
            if(level !in remaining) level=""
            if(returnLevel !in remaining) returnLevel=""
            render(keepScroll=true)
            store.save { if(it && live) message("已移入回收站，可在「更多」中恢复") }
        }
        Sheet(this,if(n.task)"删除待办？" else "删除记录？").apply {
            explain(n.display.take(80))
            explain("可从本机回收站恢复。电脑上已接收的内容和相册原图不受影响。")
            if(children>0) {
                item(Mark.Trash,"仅删除本条","保留子项，向上移一级",destructive=true) { move(false) }
                destructive("删除本条和 $children 条子项") { move(true) }
            } else destructive("移入回收站") { move(false) }
        }.show()
    }
    private fun removeBoard() {
        Sheet(this,"删除白板？").apply {
            explain("「${board.title}」和其中的 ${board.entries.size} 条记录将移入本机回收站。电脑上的内容不受影响。")
            if(book.boards.length()==1) explain("这是最后一块白板，删除后会自动新建空白板。")
            destructive("移入回收站") {
                book.recycleBoard(index)
                choose(index.coerceAtMost(book.boards.length()-1))
                store.save { if(it && live) message("白板已移入回收站") }
            }
        }.show()
    }
    private fun recycleBin() {
        val host=this
        Sheet(host,"回收站").apply {
            if(book.bin.length()==0) explain("这里还没有删除的内容。")
            for(group in book.bin.rows().asReversed()) {
                val type=if(group.trashedBoard) "白板" else group.getString("sourceTitle")
                val label="$type · ${group.binRows.size} 条 · "+SimpleDateFormat("MM/dd HH:mm",Locale.US).format(Date(group.getLong("time")))
                item(if(group.trashedBoard) Mark.Board else Mark.Restore,group.title,label) {
                    Sheet(host,"恢复或删除").apply {
                        explain(group.title+"\n"+label)
                        item(Mark.Restore,"恢复","原白板不存在时会新建一块") {
                            choose(book.restoreGroup(group))
                            store.save { if(it && live) message("已恢复") }
                        }
                        item(Mark.Trash,"永久删除",destructive=true) {
                            Sheet(host,"永久删除？").apply {
                                explain("「${group.title}」将从本机永久删除，此操作无法撤销。")
                                destructive("确认永久删除") {
                                    book.purge(group)
                                    store.save { if(it && live) message("已永久删除") }
                                }
                            }.show()
                        }
                    }.show()
                }
            }
        }.show()
    }
    private fun choose(index:Int) {
        this.index=index
        prefs.edit().putInt("index",index).apply()
        camera=null
        returnLevel=""
        level=""
        render()
    }
    private fun boards() {
        Sheet(this,"我的白板").apply {
            item(Mark.Plus,"新建白板") { nameBoard(false) }
            item(Mark.Logo,"重命名当前白板") { nameBoard(true) }
            item(Mark.Trash,"删除当前白板",destructive=true) { removeBoard() }
            body.gap(8)
            for((i,b) in book.boards.rows().withIndex()) item(Mark.Board,b.title,
                "${b.getJSONArray("items").length()} 条记录",i==index) { if(i!=index) choose(i) }
        }.show()
    }
    private fun nameBoard(rename:Boolean) {
        val host=this
        val field=EditText(this).apply {
            setSingleLine()
            setTextColor(ink)
            setHintTextColor(muted)
            hint="白板名称"
            if(rename) { setText(board.title); selectAll() }
            pad(14,12)
            background=round(paper,16)
        }
        Sheet(this,if(rename)"重命名白板" else "新建白板").apply {
            body.addView(field)
            body.gap(12)
            body.addView(host.pill("保存") {
                val label=field.text.toString().trim()
                if(label.isBlank() || label.toByteArray().size>512) field.error="请输入名称，最多 512 字节"
                else {
                    if(rename) { board.put("title",label); board.bump(); titleView.text=label }
                    else { book.boards.put(sheet(label)); choose(book.boards.length()-1) }
                    store.save()
                    dismiss()
                }
            })
            show()
            field.requestFocus()
            field.postDelayed({ getSystemService(InputMethodManager::class.java).showSoftInput(field,0) },120)
        }
    }
    private fun more() {
        Sheet(this,"更多").apply {
            item(Mark.Restore,"回收站",if(book.bin.length()>0)"${book.bin.length()} 项可恢复" else "暂时为空") { recycleBin() }
            item(Mark.Folder,"本地存储与备份","查看位置、导出或导入") { storage() }
            item(Mark.Info,"手势说明") {
                Sheet(this@Main,"使用随手记").apply {
                    explain("列表\n点记录在底部编辑。左滑一条记录或点右箭头进入它的下一层，右滑返回。")
                    explain("白板\n长按空白处新建，长按卡片添加子项。拖动卡片调整位置，拖动空白处平移，双指缩放。")
                    explain("输入\n直接写一笔，或点待办，每行一项。写新记录时点左侧图标切换类型。")
                    explain("图片\n点输入栏图片键，每条可配一张。点缩略图放大，双指缩放。长按白板空白处还可直接贴图。")
                    explain("删除\n长按记录，或点编辑栏的垃圾桶。点白板名称可删除当前白板。回收站中可恢复。")
                    explain("扫码同步\n新版 Mac 收件箱可接收配图。旧收件箱跳过带图记录。层级、布局和删除不传到电脑。")
                }.show()
            }
        }.show()
    }
    private fun storage() {
        val host=this
        Sheet(this,"本地存储与备份").apply {
            val count=book.boards.rows().sumOf { it.getJSONArray("items").length() }
            explain("${book.boards.length()} 块白板 · $count 条记录")
            body.addView(host.txt(store.path,14,green).apply {
                setTextIsSelectable(true); pad(12); background=host.round(paper,13)
            })
            val photos=book.boards.photos().size
            explain("配图单独存放在 "+store.photos.dir.absolutePath+"。卸载会清除本机记录，请将未加密的备份放到可信位置。")
            item(Mark.Save,"导出全部白板",if(photos>0)"ZIP · 含 $photos 张图片，不含回收站" else "JSON · 含层级与位置，不含回收站") {
                val stamp=SimpleDateFormat("yyyyMMdd-HHmmss",Locale.US).format(Date())
                runCatching {
                    if(photos>0) zipExporter.launch("随手记-$stamp.zip") else exporter.launch("随手记-$stamp.json")
                }.onFailure { message("未找到系统文件选择器") }
            }
            item(Mark.Import,"导入备份","先预览，再追加为独立副本") {
                runCatching { importer.launch(arrayOf("*/*")) }.onFailure { message("未找到系统文件选择器") }
            }
            prefs.getString("lastExport",null)?.let {
                explain("最近一次导出")
                body.addView(host.txt(it,13,muted).apply { pad(7,4); setTextIsSelectable(true) })
            }
        }.show()
    }
    private fun export(uri:Uri) {
        if(store.data==null) { message("数据尚未就绪，请重新导出"); return }
        store.export(uri) { path ->
            if(path!=null) {
                prefs.edit().putString("lastExport",path).apply()
                if(live) Sheet(this,"已导出备份").apply {
                    explain("文件位置")
                    body.addView(this@Main.txt(path,14,green).apply { pad(8); setTextIsSelectable(true) })
                    confirm("完成") {}
                }.show()
            } else if(live) message("导出失败，请检查目录权限、空间及备份大小（记录 32 MiB，配图 512 MiB）")
        }
    }
    private fun offerImport(copies:JSONArray) {
        Backup.labelCopies(copies,book.boards.rows().map { it.title }.toSet())
        val boards=copies.rows()
        val names=boards.take(4).joinToString("、") { it.title.take(24) }
        Sheet(this,"导入备份").apply {
            explain("${boards.size} 块白板，共 ${boards.sumOf { it.entries.size }} 条记录")
            if(copies.photos().isNotEmpty()) explain("包含 ${copies.photos().size} 张图片")
            explain(names+if(boards.size>4)" 等" else "")
            explain("将追加独立副本，保留现有白板。副本会在下次扫码时作为新内容发送，重复导入会产生重复记录。")
            confirm("追加为副本") {
                val first=book.boards.length()
                boards.forEach { book.boards.put(it) }
                store.save { ok -> if(live && ok) message("已导入 ${boards.size} 块白板") }
                choose(first)
            }
        }.show()
    }
    private fun scan() {
        if(busy) { message("正在同步"); return }
        if(checkSelfPermission(CAMERA)!=PERMISSION_GRANTED) cameraPermission.launch(CAMERA)
        else scanner.launch(Intent(this,Scan::class.java))
    }
    private fun sync(raw:String) {
        if(store.data==null) { message("请等记录加载后重新扫码"); return }
        val ticket=try { Ticket(raw) } catch(_:Exception) { message("请使用电脑端局域网同步码"); return }
        val original=book.data.toString()
        val skipped=if(ticket.acceptsImages) 0 else book.pending(ticket.scope).count { it.photo!=null || it.optBoolean("photoRemoved") }
        busy=true
        thread {
            val batch=runCatching {
                Book(JSONObject(original)).batch(ticket.scope,if(ticket.acceptsImages) store.photos::bytes else null)
            }.getOrNull()
            runOnUiThread {
                if(!live) return@runOnUiThread
                busy=false
                when {
                    original!=book.data.toString() -> message("记录已变化，请重新扫码")
                    batch==null -> message("无法读取待同步内容，请检查本机图片，记录仍保留")
                    batch.length()==0 -> message(if(skipped>0)"有 $skipped 条图片改动待发送，请更新 Mac 收件箱后重新扫码" else "没有新的改动")
                    else -> confirmSync(ticket,batch,skipped)
                }
            }
        }
    }
    private fun confirmSync(ticket:Ticket,batch:JSONArray,skipped:Int) {
        val rows=batch.rows().flatMap { it.getJSONArray("items").rows() }
        val attached=rows.count { it.optString("image").isNotEmpty() }
        val detached=rows.count { it.has("image") }-attached
        Sheet(this,"同步到这台电脑？").apply {
            explain("请核对电脑端地址 "+ticket.host+":"+ticket.port)
            explain("发送 ${batch.length()} 块白板的改动，共 ${rows.size} 条记录。层级、布局和删除记录仅在本机生效。")
            if(attached>0) explain("本批将发送 $attached 张图片。")
            if(detached>0) explain("本批将移除 $detached 条记录上原先由手机同步的配图。")
            if(skipped>0) explain("此收件箱不支持图片。跳过 $skipped 条图片改动，更新 Mac 收件箱后可再发送。")
            confirm("确认同步") {
                busy=true
                thread {
                    val ok=runCatching { ticket.send(JSONObject().put("boards",batch).toString()) }.getOrDefault(false)
                    runOnUiThread {
                        if(!live) return@runOnUiThread
                        busy=false
                        if(ok) {
                            book.accept(ticket.scope,batch)
                            store.save()
                            val remaining=book.pending(ticket.scope)
                            message(when {
                                book.batch(ticket.scope).length()>0 || ticket.acceptsImages && remaining.isNotEmpty() -> "本批已同步，请刷新二维码继续"
                                remaining.isNotEmpty() -> "本批已同步，图片改动待 Mac 收件箱更新"
                                else -> "已同步到临时白板"
                            })
                        } else message("未收到成功回执，记录已保留。请重新扫码")
                    }
                }
            }
        }.show()
    }
    private fun message(text:String)=Toast.makeText(this,text,Toast.LENGTH_LONG).show()
    override fun onSaveInstanceState(outState:Bundle) {
        super.onSaveInstanceState(outState)
        val out=outState
        if(!::composer.isInitialized) return
        composer.save(out)
        out.putString("level",level)
        (canvas?.camera() ?: camera)?.let {
            out.putFloat("cx",it.cx); out.putFloat("cy",it.cy); out.putFloat("scale",it.scale)
        }
    }
    override fun onDestroy() {
        store.onPicked=null
        store.onLoad=null
        store.onWrite=null
        super.onDestroy()
    }
}

private class ModeSwitch(c:android.content.Context,choose:(Boolean)->Unit):FrameLayout(c) {
    private val slider=View(c).apply { background=c.round(green,24) }
    private val icons=listOf(c.icon(Mark.List,size=17),c.icon(Mark.Board,size=17))
    private val labels=listOf(c.txt("列表",14,bold=true),c.txt("白板",14,bold=true))
    init {
        background=c.round(fog,24)
        pad(3)
        addView(slider,LayoutParams(c.dp(88),-1))
        val row=c.panel(true)
        for(i in 0..1) {
            row.addView(c.panel(true).apply {
                gravity=Gravity.CENTER
                cell(icons[i],20)
                gap(4)
                addView(labels[i])
                touch { choose(i==1) }
            },stretch(-1))
        }
        addView(row)
    }
    fun setMode(canvas:Boolean,animate:Boolean) {
        val index=if(canvas) 1 else 0
        val x=index*context.dp(88).toFloat()
        if(animate) slider.animate().translationX(x).setInterpolator(easing).setDuration(motion()).start()
        else slider.translationX=x
        for(i in 0..1) {
            val tint=if(i==index) white else muted
            icons[i].tint=tint; icons[i].invalidate()
            labels[i].setTextColor(tint)
            labels[i].isSelected=i==index
        }
    }
}
