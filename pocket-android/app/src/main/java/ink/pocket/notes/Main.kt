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
import androidx.core.graphics.drawable.toDrawable
import androidx.core.view.*
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread

class Main:ComponentActivity() {
    private val store by lazy { LocalStore.shared(application) }
    private val prefs by lazy { getPreferences(0) }
    private val book get()=requireNotNull(store.data)
    private var index=0
    private val board get()=book.boards.getJSONObject(index)
    private var canvasMode=false
    private var level=""
    private var busy=false
    private lateinit var root:LinearLayout
    private lateinit var head:LinearLayout
    private lateinit var modeBar:LinearLayout
    private var undoBar:View?=null
    private lateinit var titleView:TextView
    private lateinit var tabs:ModeSwitch
    private lateinit var info:TextView
    val renderer=NodeRenderer(this)
    private var immersive=false
    private var exitButton:View?=null
    private lateinit var failure:TextView
    private lateinit var stage:FrameLayout
    private lateinit var composer:Composer
    private var camera:Camera?=null
    private var outline:Outline?=null
    private var canvas:CanvasBoard?=null
    private var returnLevel=""
    private var moving=false
    private var trail=Trail()
    private var activeId=""
    private lateinit var gestureMode:TextView
    private lateinit var syncIcon:Icon
    private lateinit var pausedChip:TextView
    private lateinit var reminders:ReminderUi
    private var visibleEvents=emptyMap<String,List<Event>>()
    private val refreshAlarm=Runnable {
        if(live && ::composer.isInitialized && visibleEvents.values.flatten().any { it.trigger<=System.currentTimeMillis() })
            refreshReminders()
    }
    private var inactive:View?=null
    private var listEditor:ListEditor?=null
    private val live get()=!isFinishing && !isDestroyed

    private var qrRoute="tailscale"
    private val qrImage=registerForActivityResult(OpenDocument()) { uri ->
        if(uri!=null)thread {
            val result=runCatching { readDeviceQr(this,uri) }.getOrNull()
            runOnUiThread {
                if(live) {
                    if(result==null)message("没有识别到完整的二维码") else sync(result,qrRoute)
                }
            }
        }
    }
    private var relayScan=false
    private val relay by lazy { Relay(this,{relayScan=true;scan()}){board.entries.let { if(board.has("connections")) it else it.asReversed() }} }
    private val hub by lazy {
        DeviceHub(this,store,{relay.home()},{relayScan=false;scan()},{ route->qrRoute=route;qrImage.launch(arrayOf("image/*")) }) { id->
            val pos=book.boards.rows().indexOfFirst { it.uid==id }
            if(pos>=0)choose(pos) else message("白板已移入回收站")
        }
    }
    private val scanner=registerForActivityResult(StartActivityForResult()) { result ->
        if(result.resultCode==RESULT_OK) result.data?.let { data ->
            data.getStringExtra("qr")?.let { sync(it,data.getStringExtra("transport") ?: "lan") }
        }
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
                if(copies==null) message("无法读取备份或 Mac 资料包，请检查格式、大小和附件。原记录未改动")
                else offerImport(copies)
            }
        }
    }
    override fun onCreate(savedInstanceState:Bundle?) {
        super.onCreate(savedInstanceState)
        reminders=ReminderUi(this,::locateEvent,::refreshReminders) { record->
            if(book.recordRules(record,reminders.alarms)) store.save()
        }
        qrRoute=savedInstanceState?.getString("qrRoute") ?: "tailscale"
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
        val restored=book.boards.rows().indexOfFirst { it.uid==prefs.getString("activeBoard",null) }
        if(restored>=0) index=restored
        canvasMode=prefs.getBoolean("canvas",false)
        loadTrail()
        level=state?.getString("level") ?: level
        returnLevel=level
        if(state?.containsKey("cx")==true) camera=Camera(state.getFloat("cx"),state.getFloat("cy"),state.getFloat("scale"))
        root=object:LinearLayout(this) {
            override fun onMeasure(w:Int,h:Int) {
                if(::composer.isInitialized) {
                    val space=MeasureSpec.getSize(h)-paddingTop-paddingBottom
                    val typing=composer.hasDraft
                    val top= !immersive && !composer.expanded && (!typing || space>=dp(318))
                    val modes= !immersive && !composer.expanded && (!typing || space>=dp(400))
                    stage.visibility=if(composer.expanded) GONE else VISIBLE
                    head.visibility=if(top) VISIBLE else GONE
                    modeBar.visibility=if(modes) VISIBLE else GONE
                    val free=space-dp((if(top)64 else 0)+(if(modes)66 else 0))-
                        (if(failure.isShown) failure.measuredHeight else 0)
                    // On a landscape keyboard only one row can fit. Spend the margins first.
                    val tight=typing && free<dp(82)
                    val edges=composer.layoutParams as LinearLayout.LayoutParams
                    edges.topMargin=if(tight) 0 else dp(9)
                    edges.bottomMargin=if(tight) minOf(dp(2),(free-dp(60)).coerceAtLeast(0)) else dp(10)
                    composer.limit(free-edges.topMargin-edges.bottomMargin)
                }
                super.onMeasure(w,h)
            }
        }.apply { orientation=LinearLayout.VERTICAL; setBackgroundColor(paper); isFocusableInTouchMode=true }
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
        composer=Composer(this,::submit,::chooseImage,::draftActions,::persistDraft,::draftList,::defaultTask,{ !board.docBoard }) { parent -> openList(Draft(parentId=parent,lines=emptyList())) }
        root.addView(composer,LinearLayout.LayoutParams(-1,-2).apply { setMargins(dp(14),dp(9),dp(14),dp(10)) })
        insets()
        setContentView(root)
        render(false)
        if(state!=null) {
            if(state.getBoolean("typing").not()) window.setSoftInputMode(
                WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN or WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
            composer.restore(state)
        }
        if(state?.getBoolean("immersive")==true && canvasMode && intent.action!=Alarms.OPEN) fullscreen(true)
        if(store.loadingImage) composer.loading()
        store.onPicked={ key->
            composer.loaded(key)
            if(key==null) message("图片无法读取，请选择有效图片，原记录未改动")
        }
        store.deliver()
        store.sync.onState={ if(live) {
            showSyncState();hub.refresh()
            if(lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED) &&
                !composer.hasDraft && listEditor==null && !immersive)hub.offerPrompt(hasWindowFocus())
        } }
        store.sync.blocked={ id->id==board.uid && (composer.hasDraft || listEditor!=null || immersive ||
            (lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED) && !hasWindowFocus() && !hub.shown)) }
        store.sync.onBoard={ id->
            if(live && board.uid==id) {
                camera=canvas?.camera() ?: camera
                if(board.entries.none { it.uid==level })level=""
                if(board.entries.none { it.uid==returnLevel })returnLevel=""
                render(false,keepScroll=true)
            }
        }
        if(state?.getBoolean("showSync")==true)hub.show()
        if(intent.action!=Alarms.OPEN && state!=null) reminders.restoreUi(state)
        openNotification()
        onBackPressedDispatcher.addCallback(this,object:OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    immersive -> fullscreen(false)
                    canvas?.endSelection()==true -> Unit
                    composer.expanded -> composer.toggleExpanded()
                    composer.hasDraft -> composer.allow {}
                    outline?.back()==true -> Unit
                    else -> moveTaskToBack(true)
                }
            }
        })
    }
    private fun insets() {
        ViewCompat.setOnApplyWindowInsetsListener(root) { v,i ->
            val bars=i.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime=i.getInsets(WindowInsetsCompat.Type.ime())
            if(immersive) {
                v.setPadding(0,0,0,0)
                // Draw the canvas edge to edge, while the sole control avoids any camera cutout.
                exitButton?.let { exit->
                    val safe=i.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.displayCutout())
                    val p=exit.layoutParams as FrameLayout.LayoutParams
                    if(p.topMargin!=dp(12)+safe.top || p.marginEnd!=dp(14)+safe.right) {
                        p.topMargin=dp(12)+safe.top
                        p.marginEnd=dp(14)+safe.right
                        exit.layoutParams=p
                    }
                }
            } else v.setPadding(maxOf(bars.left,ime.left),bars.top,maxOf(bars.right,ime.right),maxOf(bars.bottom,ime.bottom))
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
                if(a!=null && !immersive) {
                    if(composer.expanded) {
                        // Keep the header below the cutout throughout IME motion.
                        // Only the editor's bottom edge follows the keyboard.
                        composer.translationY=0f
                        val bars=i.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                        val bottom=maxOf(bars.bottom,i.getInsets(WindowInsetsCompat.Type.ime()).bottom)
                        root.setPadding(root.paddingLeft,root.paddingTop,root.paddingRight,bottom)
                    } else {
                        composer.translationY=maxOf((root.paddingTop-composer.top).toFloat(),delta*(1-a.interpolatedFraction))
                    }
                }
                return i
            }
            override fun onEnd(animation:WindowInsetsAnimationCompat) {
                composer.translationY=0f
                if(animation.typeMask and WindowInsetsCompat.Type.ime()!=0) ViewCompat.requestApplyInsets(root)
            }
        })
    }
    private fun header() {
        head=panel(true)
        head.setPadding(dp(17),dp(8),dp(10),0)
        val name=panel(true)
        name.cell(ImageView(this).apply {
            background=round(0xff07c160.toInt(),11)
            setImageResource(R.drawable.pen)
            scaleType=ImageView.ScaleType.CENTER_CROP
        },34)
        name.gap(10)
        titleView=txt("",24,ink,true).short()
        name.addView(titleView,LinearLayout.LayoutParams(-2,-2).apply { weight=0f })
        name.cell(icon(Mark.Down,green,19).apply { background=round(fog,13) },25,25)
        name.touch { composer.allow { boards() } }
        name.addOnLayoutChangeListener { _,l,_,r,_,_,_,_,_ ->
            val max=(r-l-dp(70)).coerceAtLeast(dp(20))
            if(titleView.maxWidth!=max) titleView.maxWidth=max
        }
        head.addView(name,stretch(dp(56)))
        syncIcon=action(Mark.Sync,"同步与绑定",green,23) { composer.allow { hub.home(board.uid) } }
        head.cell(syncIcon,48)
        pausedChip=txt("已暂停",13,0xff754713.toInt(),true).apply {
            gravity=Gravity.CENTER
            contentDescription="查看本板同步设置"
            touch(honey,22) { composer.allow { hub.board(board.uid) } }
        }
        head.cell(pausedChip,66,48)
        head.cell(action(Mark.More,"更多",ink,23) { composer.allow { more() } },48)
        root.addView(head)
        modeBar=panel(true)
        modeBar.pad(if(resources.configuration.screenWidthDp<360)10 else 16,9)
        tabs=ModeSwitch(this) { next ->
            if(next!=canvasMode) {
                saveTrail()
                if(canvasMode) { canvas?.endSelection();camera=canvas?.camera(); level=returnLevel }
                else returnLevel=level
                canvasMode=next
                prefs.edit().putBoolean("canvas",next).apply()
                render(switching=true)
                if(next && level.isNotEmpty()) canvas?.let { target ->
                    target.doOnPreDraw { if(canvas===target) target.reveal(level) }
                }
            }
        }
        modeBar.addView(tabs,dp(if(resources.configuration.screenWidthDp<360)150 else 182),dp(48))
        info=txt("",13,muted).short().apply { gravity=Gravity.END or Gravity.CENTER_VERTICAL }
        modeBar.gap(6)
        modeBar.addView(info,stretch())
        modeBar.cell(action(Mark.Locate,"定位节点",green,21) { composer.allow { findNode() } },48)
        gestureMode=txt("",14,green,true).apply {
            gravity=Gravity.CENTER
            minimumHeight=dp(48)
            minimumWidth=dp(84)
            setOnClickListener {
                canvas?.endSelection()
                moving=!moving
                canvas?.moving=moving
                saveTrail()
                showGestureMode()
                appear(3)
            }
        }
        modeBar.addView(gestureMode)
        gestureMode.setOnLongClickListener { boardTools();true }
        root.addView(modeBar)
    }

    private fun boardTools() {
        val box=panel().apply { pad(6,5);background=round(white,25) }
        val menu=PopupWindow(box,dp(180),-2,true).apply {
            elevation=dp(8).toFloat()
            setBackgroundDrawable(android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT))
            isOutsideTouchable=true
        }
        fun entry(mark:Mark,title:String,action:()->Unit) {
            val row=panel(true)
            row.cell(icon(mark,green,20),44,48)
            row.addView(txt(title,16,ink,true),stretch())
            row.touch { menu.dismiss();action() }
            box.addView(row)
        }
        entry(Mark.Sync,"随手记快传") { composer.allow { relay.home() } }
        entry(Mark.Fit,"查看全部") { canvas?.fit() }
        entry(Mark.Full,"沉浸阅读") { composer.allow { fullscreen(true) } }
        menu.showAsDropDown(gestureMode,0,dp(4),Gravity.END)
        box.pivotX=dp(144).toFloat();box.pivotY=0f
        box.scaleY=.78f;box.alpha=0f
        box.animate().alpha(1f).scaleY(1f).setInterpolator(easing).setDuration(motion(210)).start()
    }
    private fun fullscreen(active:Boolean) {
        if(immersive==active || active && !canvasMode)return
        immersive=active
        val bars=WindowCompat.getInsetsController(window,root)
        val target=canvas
        if(active) {
            bars.systemBarsBehavior=WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars.hide(WindowInsetsCompat.Type.systemBars())
            val exit=action(Mark.Shrink,"退出沉浸阅读",green,21,white) { fullscreen(false) }
            exit.elevation=dp(3).toFloat()
            stage.addView(exit,FrameLayout.LayoutParams(dp(56),dp(48),Gravity.TOP or Gravity.END).apply {
                val safe=ViewCompat.getRootWindowInsets(root)?.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.displayCutout())
                topMargin=dp(12)+(safe?.top ?: 0)
                marginEnd=dp(14)+(safe?.right ?: 0)
            })
            exit.appear(-6)
            exitButton=exit
        } else {
            bars.show(WindowInsetsCompat.Type.systemBars())
            exitButton?.let { stage.removeView(it) }
            exitButton=null
        }
        target?.readingOnly=active
        target?.layoutParams=(target?.layoutParams as? FrameLayout.LayoutParams)?.apply {
            val side=if(active)0 else dp(12)
            setMargins(side,if(active)0 else dp(4),side,if(active)0 else dp(2))
        }
        composer.visibility=if(active) View.GONE else View.VISIBLE
        if(!active) { head.appear(-6);modeBar.appear(-6);composer.appear(8) }
        root.requestLayout()
        ViewCompat.requestApplyInsets(root)
    }
    private fun changeAppearance(n:JSONObject) {
        editAppearance(n) { style,automatic->
            val old=n.toString()
            if(style==null) {
                n.remove("appearance");n.remove("heatLabel")
                n.put("styleReset",true)
            } else {
                style.applyTo(n)
                n.remove("styleReset")
            }
            if(automatic)n.remove("w")
            if(n.toString()!=old) {
                camera=canvas?.camera() ?: camera
                n.bump()
                book.markEdited(board.uid)
                store.save()
                render(false,keepScroll=true)
            }
        }
    }
    private fun showSyncState() {
        if(!::syncIcon.isInitialized || !::pausedChip.isInitialized || !::composer.isInitialized)return
        val paused=book.syncPaused(board.uid)
        val paired=book.devices.valuesList().any { !it.has("pending") }
        val answer=book.activeLink(board.uid)?.needsAnswer==true
        syncIcon.mark=if(paired)Mark.Sync else Mark.Scan
        syncIcon.tint=if(answer)0xff794511.toInt() else if(paired)green else ink
        syncIcon.contentDescription=when { !paired->"配对 Mac";answer->"待确认的同步请求";else->"同步与绑定" }
        syncIcon.background=round(if(answer)honey else android.graphics.Color.TRANSPARENT,24)
        syncIcon.invalidate()
        syncIcon.visibility=if(paused)View.GONE else View.VISIBLE
        pausedChip.visibility=if(paused)View.VISIBLE else View.GONE
        composer.syncPaused=paused
    }
    private fun showGestureMode() {
        gestureMode.visibility=if(canvasMode)View.VISIBLE else View.GONE
        gestureMode.text=if(moving)"移动" else "阅读"
        gestureMode.contentDescription=if(moving)"点按切换到阅读，长按打开白板工具" else "点按切换到移动，长按打开白板工具"
        gestureMode.background=round(if(moving)honey else mint,24)
        gestureMode.setTextColor(if(moving)0xff875211.toInt() else green)
        gestureMode.setCompoundDrawablesRelativeWithIntrinsicBounds(if(moving)R.drawable.ic_move else R.drawable.ic_read,0,0,0)
        gestureMode.compoundDrawablePadding=dp(4)
        gestureMode.pad(9,0)
    }
    private fun loadTrail() {
        activeId=board.uid
        trail=runCatching { Trail(JSONObject(prefs.getString("trail:$activeId","{}")!!)) }.getOrElse { Trail() }
        level=trail.level.takeIf { key->board.entries.any { it.uid==key } }.orEmpty()
        returnLevel=level
        camera=trail.camera
        moving=prefs.getBoolean("moving:$activeId",false)
    }
    private fun saveTrail() {
        if(activeId.isEmpty()) return
        outline?.remember()
        val view=canvas?.camera() ?: camera
        val parent=if(canvasMode)returnLevel else level
        prefs.edit().putString("activeBoard",activeId).putBoolean("moving:$activeId",moving)
            .putString("trail:$activeId",trail.encode(parent,view)).apply()
    }
    private fun render(animate:Boolean=true,focusId:String="",keepScroll:Boolean=false,created:Boolean=false,switching:Boolean=false) {
        undoBar?.let { it.animate().cancel();stage.removeView(it) };undoBar=null
        titleView.text=board.title
        showSyncState()
        val scroll=if(keepScroll) outline?.remember() else null
        val geometry=if(canvasMode)canvas?.geometry() else null
        reminders.alarms.sync(book)
        visibleEvents=reminders.alarms.events().filter { it.active && it.record.isNotEmpty() }.groupBy { it.record }
        root.removeCallbacks(refreshAlarm)
        visibleEvents.values.flatten().minOfOrNull { it.trigger }?.let { due->
            root.postDelayed(refreshAlarm,maxOf(1500L,due-System.currentTimeMillis()+600))
        }
        val old:View?=canvas ?: outline
        // Reuse the two views only for a pure mode change. A data edit invalidates both.
        val reuse=switching && board.entries.size<=64 && outline?.atRest!=false
        val cached=inactive.takeIf { reuse && (it !is Outline || it.parentKey==level) }
        inactive?.let {
            it.animate().cancel()
            if(it!==cached) stage.removeView(it)
        }
        inactive=if(reuse)old else null
        tabs.setMode(canvasMode,animate)
        outline=null
        canvas=null
        val entries=board.entries
        showGestureMode()
        info.text=if(canvasMode) "" else if(entries.isNotEmpty() && level.isEmpty() &&
            !prefs.getBoolean("explored",false)) "左滑进入子层" else board.levelStats(level)
        updateShelf()
        val v=if(canvasMode) {
            (cached as? CanvasBoard ?: CanvasBoard(this,board,camera,::edit,::toggle,{ spot,owner,task ->
                composer.allow { composer.start(Draft(parentId=owner?.uid ?: "",at=if(owner==null) spot else null,task=task)) }
            }, { point ->
                composer.allow { composer.start(Draft(at=point,task=defaultTask(false)),requestFocus=false); composer.pick() }
            },::removeFromRow, { book.markEdited(board.uid);store.save() },::tickLine,
                { point,owner->composer.allow { openList(Draft(parentId=owner?.uid.orEmpty(),at=if(owner==null)point else null,lines=emptyList())) } },
                geometry.orEmpty(),visibleEvents,::remind,::changeAppearance,{ node->composer.allow { relay.pick(node) } },::defaultTask)).also { canvas=it;it.moving=moving;it.readingOnly=immersive }
        } else {
            (cached as? Outline ?: Outline(this,board,level,::edit,::toggle,::rowActions,trail,::tickLine,visibleEvents,::remind) { parent ->
                level=parent
                if(!prefs.getBoolean("explored",false)) prefs.edit().putBoolean("explored",true).apply()
                info.text=board.levelStats(level)
                composer.target(level)
                saveTrail()
            }).also { outline=it; it.restore(scroll); level=it.parentKey }
        }
        composer.target(if(canvasMode) "" else level)
        val lp=FrameLayout.LayoutParams(-1,-1)
        if(canvasMode) lp.setMargins(dp(12),dp(4),dp(12),dp(2))
        if(v===cached) {
            v.visibility=View.VISIBLE
            v.importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
            v.bringToFront()
        } else {
            if(immersive) lp.setMargins(0,0,0,0)
            stage.addView(v,lp)
        }
        exitButton?.bringToFront()
        if(old!=null) {
            old.animate().cancel()
            if(!reuse) stage.removeView(old)
            if(animate) {
                old.importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                if(!reuse) stage.overlay.add(old)
                old.animate().alpha(0f).translationY(-dp(7).toFloat()).setDuration(motion(155))
                    .setInterpolator(easing).withEndAction {
                        if(!reuse) stage.overlay.remove(old)
                        else if(old===inactive) old.visibility=View.INVISIBLE
                    }.apply { if(switching) withLayer() }.start()
            }
        }
        if(animate && switching) {
            // Composite the two pages for this transition only. Retaining a bitmap
            // for every cached board would waste memory on large screens.
            v.alpha=0f
            v.translationY=dp(10).toFloat()
            v.animate().alpha(1f).translationY(0f).setInterpolator(easing)
                .setDuration(motion()).withLayer().start()
        } else if(animate) v.appear(10)
        if(focusId.isNotEmpty()) {
            outline?.let { it.post { it.accent(focusId) } }
            val target=canvas
            target?.doOnPreDraw { if(target===canvas) target.reveal(focusId,created) }
        }
    }
    private fun edit(n:JSONObject) {
        if(n.lockedList) { message("此清单含复杂格式，请在 Mac 编辑");return }
        composer.allow {
            val saved=book.drafts(board.uid).firstOrNull { it.draft.id==n.uid }
            if(saved!=null) resumeDraft(saved)
            else if(n.hasList) openList(Draft(n.uid,n.parentId,lines=n.listRows()),n.caption)
            else composer.start(Draft(n.uid,n.parentId,task=n.task,photo=n.photo),n.caption)
        }
    }
    private fun openList(d:Draft,title:String="") {
        val n=board.entries.find { it.uid==d.id }
        val remove:(()->Unit)?=if(n==null)null else { { confirmRemove(n,false) } }
        val editor=ListEditor(this,d,title,n,::persistDraft,::submit,remove) { listEditor=null }
        listEditor=editor
        editor.show()
    }
    private fun tickLine(n:JSONObject,id:String) {
        if(n.lockedList) { message("此清单请在 Mac 勾选");return }
        if(!n.toggleLine(id)) return
        val latest=n.listRows().first { it.id==id }
        val pending=book.drafts(board.uid).find { it.draft.id==n.uid }
        pending?.draft?.lines?.let { lines ->
            book.keepDraft(pending.copy(draft=pending.draft.copy(lines=lines.map {
                if(it.id==id) it.copy(done=latest.done) else it
            })))
        }
        camera=canvas?.camera() ?: camera
        book.markEdited(board.uid)
        store.save()
        render(false,keepScroll=true)
    }
    private fun toggle(n:JSONObject) {
        camera=canvas?.camera() ?: camera
        n.put("done",!n.done)
        n.bump()
        book.markEdited(board.uid)
        store.save()
        render(false,n.uid,keepScroll=true)
    }
    private fun submit(d:Draft,text:String):Boolean {
        if(board.docBoard && (d.id.isEmpty() || d.photo!=null || d.lines!=null)) {
            message("这是 Mac 文档白板，请点击正文编辑。新增节点请切换到普通白板");return false
        }
        val limit=if(board.docBoard || board.entries.any { it.uid==d.id && it.caption.toByteArray().size>65536 })1048576 else 65536
        if(text.toByteArray().size>limit) { message("单条内容最多 "+(limit/1024)+" KiB，请分开记录"); return false }
        val edited=board.entries.find { it.uid==d.id }
        if(d.id.isNotEmpty() && edited==null || d.parentId.isNotEmpty() && board.entries.none { it.uid==d.parentId }) {
            message("找不到对应记录，内容仍保留在输入栏"); return false
        }
        camera=canvas?.camera() ?: camera
        val previousRevision=edited?.optLong("rev")
        val item=if(edited==null) board.addEntries(text,d.task,d.parentId,d.at,d.photo)
        else edited.apply { applyDraft(d,text) }
        d.lines?.let { lines->
            if(item.listRows()!=lines) {
                item.put("checklist",lines.listData())
                if(edited!=null && item.optLong("rev")==previousRevision) item.bump()
            }
        }
        book.forgetDraft(d.key)
        book.markEdited(board.uid)
        if(!canvasMode) level=item.parentId else returnLevel=item.parentId
        store.save()
        if(edited==null && !canvasMode) trail.forget(level)
        render(false,item.uid,edited!=null,edited==null)
        return true
    }
    private fun availableDrafts():List<SavedDraft> {
        val drafts=book.drafts(board.uid)
        if(drafts.isEmpty()) return drafts
        val ids=board.entries.mapTo(hashSetOf()) { it.uid }
        return drafts.filter { d->d.draft.id.isEmpty() || d.draft.id in ids }
    }
    private fun updateShelf() {
        val saved=availableDrafts()
        composer.shelf(when(saved.size) {
            0 -> ""
            1 -> "继续草稿 · "+saved[0].text.trim().lineSequence().first().take(32).ifBlank { "未完成的记录" }
            else -> "继续草稿 · ${saved.size} 条"
        })
    }
    private fun persistDraft(d:Draft,text:String,dirty:Boolean) {
        val changed=if(dirty) book.keepDraft(SavedDraft(board.uid,d,text)) else book.forgetDraft(d.key)
        if(changed) { updateShelf(); store.save() }
    }
    private fun draftList() {
        val saved=availableDrafts()
        if(saved.size==1) { resumeDraft(saved.first()); return }
        Sheet(this,"本板草稿").apply {
            for(s in saved) item(if(s.draft.photo!=null)Mark.Photo else Mark.Note,
                s.text.trim().take(66).ifBlank { "未完成的记录" },
                if(s.draft.id.isEmpty())"新建" else "编辑中") { resumeDraft(s) }
        }.show()
    }
    private fun resumeDraft(s:SavedDraft) {
        val old=board.entries.find { it.uid==s.draft.id }
        if(s.draft.id.isNotEmpty() && old==null) return
        val parent=old?.parentId ?: s.draft.parentId.takeIf { id->board.entries.any { it.uid==id } }.orEmpty()
        val d=s.draft.copy(parentId=parent)
        if(!canvasMode && level!=parent) { level=parent; render(focusId=d.id) }
        else if(canvasMode) canvas?.reveal(d.id)
        if(d.lines!=null) { openList(d,s.text);return }
        composer.start(d,s.text,oldText=old?.caption.orEmpty(),oldPhoto=old?.photo,oldTask=old?.task ?: d.task)
    }
    private fun draftActions(d:Draft) {
        val n=board.entries.find { it.uid==d.id }
        val host=this
        Sheet(this,if(n==null)"草稿操作" else "记录操作").apply {
            item(Mark.Down,"收起输入","未完成的修改保留在本机") { composer.allow {} }
            if(n!=null) item(Mark.Bell,"设置提醒") { remind(n) }
            if(!board.docBoard) item(if(d.task) Mark.Note else Mark.Task,if(d.task)"转为记录" else "转为待办") { composer.switchKind() }
            if(composer.dirty) item(Mark.Close,"放弃草稿","不会改动已保存的内容") {
                Sheet(host,"放弃这次修改？").apply {
                    explain("这份草稿将被清除，已保存的内容不变。")
                    destructive("放弃草稿") {
                        book.forgetDraft(d.key)
                        composer.close()
                        updateShelf()
                        store.save()
                    }
                }.show()
            }
            if(n!=null) item(Mark.Trash,if(n.task)"删除待办" else "删除记录",destructive=true) { confirmRemove(n,true) }
        }.show()
    }
    private fun showUndo(group:JSONObject) {
        val host=this
        undoBar?.let { stage.removeView(it) }
        val bar=panel(true).apply {
            pad(14,4)
            background=round(ink,22)
            elevation=dp(5).toFloat()
            addView(txt("已移入回收站",15,white).short(),stretch())
            addView(txt("撤销",15,mint,true).apply {
                pad(14,8); minHeight=dp(48)
                touch {
                    if(book.bin.rows().none { it.uid==group.uid }) return@touch
                    composer.allow {
                        val dest=book.restoreGroup(group)
                        book.markEdited(book.boards.getJSONObject(dest).uid)
                        if(group.trashedBoard || dest!=index) choose(dest)
                        else render(focusId=group.optString("root"),keepScroll=true)
                        store.save()
                        host.undoBar=null
                    }
                }
            })
        }
        undoBar=bar
        stage.addView(bar,FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM).apply { setMargins(dp(18),0,dp(18),dp(8)) })
        bar.appear()
        bar.postDelayed({
            if(undoBar===bar) bar.animate().alpha(0f).setDuration(motion(150)).withEndAction {
                stage.removeView(bar)
                if(undoBar===bar) undoBar=null
            }.start()
        },5500)
    }
    private fun locateNode(id:String) {
        if(board.entries.none { it.uid==id }) { message("这条记录已移动或删除");return }
        if(!canvasMode) {
            saveTrail()
            returnLevel=level
            canvasMode=true
            prefs.edit().putBoolean("canvas",true).apply()
            render(switching=true)
        }
        val target=canvas ?: return
        target.endSelection()
        target.doOnPreDraw { if(canvas===target)target.reveal(id,locate=true) }
        target.invalidate()
    }

    private fun findNode() {
        if(board.entries.isEmpty()) { message("这块白板还没有记录");return }
        val source=board.uid
        NodeFinder(this,board,if(canvasMode)({ canvas?.endSelection();canvas?.fit() }) else null) { id->
            if(board.uid==source)locateNode(id)
        }.show()
    }

    private fun rowActions(n:JSONObject) {
        composer.allow {
            Sheet(this,if(n.hasList)"清单操作" else if(n.task)"待办操作" else "记录操作").apply {
                item(Mark.Copy,"复制") { host.copyNode(n) }
                item(Mark.Sync,"多选快传") { relay.pick(n) }
                if(!canvasMode)item(Mark.Locate,"在白板定位") { locateNode(n.uid) }
                if(!board.docBoard)item(Mark.Style,"节点样式","字体、字号、背景和标签") { changeAppearance(n) }
                if(board.has("connections") && board.entries.size>1)
                    item(Mark.Branch,"排序与连线") { graphActions(n) }
                item(Mark.Logo,if(n.hasList)"编辑清单" else if(n.task)"编辑待办" else "编辑记录") { edit(n) }
                item(Mark.Bell,"设置提醒") { remind(n) }
                item(Mark.Trash,if(n.hasList)"删除清单" else if(n.task)"删除待办" else "删除记录",destructive=true) {
                    confirmRemove(n,false)
                }
            }.show()
        }
    }
    private fun graphActions(n:JSONObject) {
        val target=board
        val rows=target.entries
        val byId=rows.associateBy { it.uid }
        val siblings=rows.filter { it.parentId==n.parentId }
        val pos=siblings.indexOf(n)
        fun save(change:()->Unit) {
            if(target!==board || byId[n.uid]!==n) { message("白板已更新，请重试");return }
            change()
            target.bump()
            book.markEdited(target.uid)
            store.save()
            render(keepScroll=true)
        }
        fun swap(delta:Int)=save {
            val other=siblings[pos+delta]
            val items=target.getJSONArray("items")
            items.put(rows.indexOf(n),other)
            items.put(rows.indexOf(other),n)
        }
        val links=target.connections
        val joined=links.filter { it.getString("from")==n.uid || it.getString("to")==n.uid }
        fun endpoint(e:JSONObject)=if(e.getString("from")==n.uid)e.getString("to") else e.getString("from")
        val neighbours=joined.map(::endpoint).toSet()
        val choices=rows.filter { it.uid!=n.uid && it.uid !in neighbours && it.parentId!=n.uid && n.parentId!=it.uid }
        Sheet(this,"排序与连线").apply {
            if(pos>0)item(Mark.ChevronUp,"向上移动一项") { swap(-1) }
            if(pos>=0 && pos+1<siblings.size)item(Mark.ChevronDown,"向下移动一项") { swap(1) }
            if(choices.isNotEmpty())item(Mark.Plus,"新建连线","连接本板另一条记录，保持当前层级") {
                Sheet(host,"连接到").apply {
                    for(t in choices)item(Mark.Note,t.display.take(68)) {
                        save { target.array("connections").put(JSONObject().put("id",randomId())
                            .put("from",n.uid).put("to",t.uid).put("directed",false).put("label",JSONObject.NULL)) }
                    }
                }.show()
            }
            if(joined.isNotEmpty())explain("当前连线")
            for(e in joined) {
                val other=byId[endpoint(e)] ?: continue
                val from=e.getString("from")
                val to=e.getString("to")
                val hint=if(!e.isNull("label"))e.getString("label") else if(e.optBoolean("directed"))
                    (if(from==n.uid)"指向" else "来自") else "双向连线"
                item(Mark.Branch,other.display.take(48),hint+" · 管理连线") {
                    Sheet(host,"断开此连线？").apply {
                        explain("两条记录都会保留，层级会随连线更新。")
                        destructive("断开连线") {
                            save {
                                target.put("connections",JSONArray(links.filterNot { it.uid==e.uid }))
                                if(e.optBoolean("directed") && byId[to]?.parentId==from)byId[to]?.remove("parent")
                                if(target.entries.none { it.parentId==level })level=""
                            }
                        }
                    }.show()
                }
            }
        }.show()
    }
    private fun remind(n:JSONObject,e:Event?=null) { composer.allow { reminders.forRecord(n,e) } }
    private fun removeFromRow(n:JSONObject) {
        composer.allow { confirmRemove(n,false) }
    }
    private fun confirmRemove(n:JSONObject,editing:Boolean) {
        if(board.docBoard) { message("请在 Mac 管理文档白板");return }
        val target=board
        val children=target.branch(n.uid).size-1
        fun move(whole:Boolean) {
            if(editing) composer.allow {}
            camera=canvas?.camera() ?: camera
            val group=book.recycle(target,n,whole)
            book.markEdited(target.uid)
            val remaining=target.entries.map { it.uid }.toSet()
            if(level !in remaining) level=""
            if(returnLevel !in remaining) returnLevel=""
            render(keepScroll=true)
            store.save()
            showUndo(group)
        }
        Sheet(this,if(n.hasList)"删除清单？" else if(n.task)"删除待办？" else "删除记录？").apply {
            explain(n.display.take(80))
            explain(if(book.activeLink(board.uid)!=null)"此删除会同步到 Mac。手机仍可从回收站找回，恢复同步需在电脑核对。" else "可从本机回收站恢复。电脑上已接收的内容和相册原图不受影响。")
            if(children>0) {
                val confirm=this@Main.pill("移入回收站 · 1 条") {}
                val branch=CheckBox(this@Main).apply {
                    text="同时移入 $children 条子项"
                    textSize=16f; setTextColor(ink); minHeight=dp(48)
                    buttonTintList=android.content.res.ColorStateList.valueOf(green)
                    setOnCheckedChangeListener { _,all ->
                        confirm.text="移入回收站 · ${if(all) children+1 else 1} 条"
                    }
                }
                explain("默认保留子项，向上移一级。")
                body.addView(branch)
                body.gap(8)
                confirm.setOnClickListener { dismiss(); move(branch.isChecked) }
                body.addView(confirm)
                body.gap(6)
                body.addView(this@Main.pill("取消",false) { dismiss() })
            } else destructive("移入回收站") { move(false) }
        }.show()
    }
    private fun removeBoard(which:Int) {
        val target=book.boards.getJSONObject(which)
        Sheet(this,"删除白板？").apply {
            explain("「${target.title}」和其中的 ${target.entries.size} 条记录将移入本机回收站。电脑上的内容不受影响。")
            if(book.boards.length()==1) explain("这是最后一块白板，删除后会自动新建空白板。")
            destructive("移入回收站") {
                val group=book.recycleBoard(which)
                choose((if(which<index) index-1 else index).coerceAtMost(book.boards.length()-1))
                store.save()
                showUndo(group)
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
                                    reminders.alarms.sync(book)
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
        saveTrail()
        this.index=index
        book.markUsed(board.uid)
        prefs.edit().putInt("index",index).putString("activeBoard",board.uid).apply()
        loadTrail()
        render()
    }
    private fun boards() {
        val rows=book.boards.rows()
        val titles=rows.groupingBy { it.title }.eachCount()
        val host=this
        val order=book.orderedBoards(index)
        val footer=panel().apply { pad(18,12) }
        val picker=Sheet(this,"全部白板 · ${rows.size}",footer,scrollBody=false)
        footer.addView(pill("新建白板") { picker.dismiss();nameBoard(false) })
        val date=SimpleDateFormat("MM/dd HH:mm",Locale.US)
        fun manage(i:Int) {
            val b=rows[i]
            picker.dismiss()
            Sheet(host,b.title).apply {
                val paired=book.activeLink(b.uid)!=null
                item(Mark.Sync,if(paired)"同步" else "绑定白板") { hub.board(b.uid) }
                if(!paired)item(Mark.Logo,"重命名白板") { nameBoard(true,i) }
                item(Mark.Trash,"删除白板",destructive=true) { removeBoard(i) }
            }.show()
        }
        class BoardRow(c:android.content.Context):LinearLayout(c) {
            private var position=0
            private val symbol=host.icon(Mark.Board,green,20)
            private val name=host.txt("",16,ink,true)
            private val details=host.txt("",13,muted)
            private val menu=host.action(Mark.More,"管理白板",muted,20) { manage(position) }
            init {
                gravity=Gravity.CENTER_VERTICAL
                pad(8,6)
                cell(symbol,32,48)
                gap(8)
                addView(host.panel().apply { addView(name);addView(details) },stretch())
                cell(menu,48,48)
            }
            fun bind(i:Int) {
                position=i
                val b=rows[i]
                val current=i==index
                val time=book.edited(b.uid)
                name.text=b.title
                name.setTextColor(if(current)green else ink)
                details.text=buildString {
                    if(current)append("当前 · ")
                    if(book.activeLink(b.uid)!=null)append("同步 · ")
                    append("${b.getJSONArray("items").length()} 条记录")
                    if(titles.getValue(b.title)>1)append(" · 编号 ${i+1}")
                    if(time>0)append(" · "+date.format(Date(time)))
                }
                symbol.mark=if(current)Mark.Check else Mark.Board
                symbol.invalidate()
                menu.contentDescription="管理白板 · "+b.title
                touch(if(current)mint else android.graphics.Color.TRANSPARENT,16) {
                    picker.dismiss()
                    if(i!=index) { choose(i);store.save() }
                }
            }
        }
        val list=ListView(this).apply {
            divider=null
            selector=android.graphics.Color.TRANSPARENT.toDrawable()
            isVerticalScrollBarEnabled=true
            isScrollbarFadingEnabled=false
            adapter=object:BaseAdapter() {
                override fun getCount()=order.size
                override fun getItem(i:Int)=order[i]
                override fun getItemId(i:Int)=order[i].toLong()
                override fun getView(i:Int,reuse:View?,group:ViewGroup)=
                    ((reuse as? BoardRow) ?: BoardRow(host)).apply { bind(order[i]) }
            }
        }
        val height=minOf((resources.displayMetrics.heightPixels*.55f).toInt(),dp(66)*order.size)
        picker.body.addView(list,LinearLayout.LayoutParams(-1,height,1f))
        picker.show()
    }
    private fun nameBoard(rename:Boolean,which:Int=index) {
        val target=book.boards.getJSONObject(which)
        val host=this
        val field=EditText(this).apply {
            setSingleLine()
            setTextColor(ink)
            setHintTextColor(muted)
            hint="白板名称"
            if(rename) { setText(target.title); selectAll() }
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
                    if(rename) { target.put("title",label); target.bump(); if(which==index) titleView.text=label }
                    else { book.boards.put(sheet(label)); choose(book.boards.length()-1) }
                    book.markEdited(if(rename)target.uid else board.uid)
                    store.save()
                    dismiss()
                }
            })
            show()
            field.requestFocus()
            field.postDelayed({ getSystemService(InputMethodManager::class.java).showSoftInput(field,0) },120)
        }
    }
    private fun kindKey(child:Boolean)=if(child)"newChildTask" else "newRootTask"
    private fun defaultTask(child:Boolean)=prefs.getBoolean(kindKey(child),true)
    private fun kindLabel(child:Boolean)=if(defaultTask(child))"待办" else "记录"

    private fun newEntrySettings() {
        val host=this
        Sheet(this,"新建设置").apply {
            fun choice(label:String,child:Boolean) {
                val row=host.panel(true).apply { pad(7,6) }
                row.addView(host.txt(label,16,ink,true),stretch())
                val buttons=host.panel(true).apply { pad(3);background=host.round(fog,25) }
                val kinds=listOf(true,false)
                fun refresh() {
                    val selected=defaultTask(child)
                    kinds.forEachIndexed { i,task->
                        val button=buttons.getChildAt(i) as TextView
                        button.isSelected=selected==task
                        button.setTextColor(if(button.isSelected)white else green)
                        button.touch(if(button.isSelected)green else fog,23) {
                            prefs.edit().putBoolean(kindKey(child),task).apply()
                            composer.refreshDefaults()
                            refresh()
                        }
                    }
                }
                for(kind in listOf("待办","记录")) {
                    buttons.addView(host.txt(kind,15,green,true).apply {
                        gravity=Gravity.CENTER
                        minHeight=host.dp(48)
                        pad(16,6)
                        contentDescription="$label · $kind"
                    })
                }
                refresh()
                row.addView(buttons)
                body.addView(row)
            }
            choice("顶层",false)
            choice("子项",true)
            explain("编辑时也可点输入栏左侧图标切换类型。")
        }.show()
    }
    private fun more() {
        Sheet(this,"更多").apply {
            val binding=book.targetFor(board.uid)
            val info=when {
                book.creation(board.uid)!=null->"等待确认 Mac 新板"
                book.syncPaused(board.uid)->"同步已暂停"
                binding==null->"仅存本机"
                else->{
                    val peer=book.devices.getJSONObject(binding.tag)
                    binding.offer(peer)?.let { "Mac · "+peer.boardLabel(it) } ?: "已绑定 Mac"
                }
            }
            item(Mark.Sync,"随手记快传","发送文字到电脑网页") { relay.home() }
            item(Mark.Sync,"同步与绑定",info) { hub.home(board.uid) }
            item(Mark.Bell,"我的提醒",reminders.summary()) { reminders.hub() }
            item(Mark.Restore,"回收站",if(book.bin.length()>0)"${book.bin.length()} 项可恢复" else "暂时为空") { recycleBin() }
            val last=prefs.getLong("exportedAt",0L)
            item(Mark.Folder,"本地存储与备份",if(last==0L) "查看位置、导出或导入" else
                "上次导出 "+SimpleDateFormat("MM/dd HH:mm",Locale.US).format(Date(last))) { storage() }
            item(Mark.Task,"新建设置","顶层 · ${kindLabel(false)}　子项 · ${kindLabel(true)}") { newEntrySettings() }
            item(Mark.Info,"手势说明") {
                Sheet(this@Main,"使用随手记").apply {
                    explain("列表\n点记录在底部编辑。左滑一条记录或点右箭头进入它的下一层，右滑返回。")
                    explain("白板\n长按空白处新建，长按卡片添加子项。阅读模式可从卡片上平移。点右上角「阅读」切到「移动」后，可拖卡片调整位置。双指缩放。")
                    explain("清单\n点输入栏左侧的清单图标，或长按白板空白处新建。点事项勾选，点标题编辑，点每行右侧的更多补充时间和备注。")
                    explain("输入\n在「新建设置」中设置顶层和子项的默认类型。新建纯文字待办时每行一项。新建或编辑时点左侧图标切换记录和待办，保存后生效。收起输入会保留未完成的草稿，点「…」可放弃。")
                    explain("图片\n点输入栏图片键，每条可配一张。点输入栏缩略图可预览、换图或移除。长按白板空白处还可直接贴图。")
                    explain("删除\n长按记录，或打开编辑栏「…」。点左上白板名称，再点各板的「…」可改名或删除。删除后可撤销或从回收站恢复。")
                    explain("设备同步\n配对后，选择一块空白板接收内容。以后点同步交换两端改动，包含删除。长按列表记录可在白板定位。")
                }.show()
            }
        }.show()
    }
    private fun storage() {
        val host=this
        Sheet(this,"本地存储与备份").apply {
            val count=book.boards.rows().sumOf { it.getJSONArray("items").length() }
            explain("${book.boards.length()} 块白板 · $count 条记录")
            val photos=book.boards.photos().size
            prefs.getString("lastExport",null)?.let {
                val last=prefs.getLong("exportedAt",0L)
                val date=if(last>0) SimpleDateFormat("yyyy/MM/dd HH:mm",Locale.US).format(Date(last)) else ""
                body.addView(host.txt("上次导出 $date\n$it",14,green).apply { pad(12); background=host.round(paper,15);setTextIsSelectable(true) })
            }
            item(Mark.Save,"导出全部白板",if(photos>0)"ZIP · 含 $photos 张图片，不含回收站" else "JSON · 含层级与位置，不含回收站") {
                val stamp=SimpleDateFormat("yyyyMMdd-HHmmss",Locale.US).format(Date())
                runCatching {
                    if(photos>0) zipExporter.launch("随手记-$stamp.zip") else exporter.launch("随手记-$stamp.json")
                }.onFailure { message("未找到系统文件选择器") }
            }
            item(Mark.Import,"导入备份","随手记备份或 Mac 完整白板资料包（.lumen.zip）") {
                runCatching { importer.launch(arrayOf("*/*")) }.onFailure { message("未找到系统文件选择器") }
            }
            explain("备份未加密，不含提醒、草稿和回收站。卸载会清除本机数据。")
            item(Mark.Folder,"本机文件位置","查看或复制路径") {
                Sheet(host,"本机文件位置").apply {
                    for((label,path) in listOf("记录与草稿" to store.path,"图片" to store.photos.dir.absolutePath)) {
                        explain(label)
                        body.addView(host.txt(path,14,green).apply { pad(12); background=host.round(paper,14); setTextIsSelectable(true) })
                        body.addView(host.pill("复制路径",false) {
                            getSystemService(android.content.ClipboardManager::class.java)
                                .setPrimaryClip(android.content.ClipData.newPlainText(label,path))
                            if(android.os.Build.VERSION.SDK_INT<33) message("已复制")
                        })
                    }
                }.show()
            }
        }.show()
    }
    private fun export(uri:Uri) {
        if(store.data==null) { message("数据尚未就绪，请重新导出"); return }
        store.export(uri) { path ->
            if(path!=null) {
                prefs.edit().putString("lastExport",path).putLong("exportedAt",System.currentTimeMillis()).apply()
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
            val docs=boards.sumOf { b->b.entries.sumOf { it.documents.size } }
            if(docs>0) explain("包含 $docs 份可阅读的 Markdown 附件。")
            if(boards.any { b->b.entries.any { it.styled } }) explain("保留节点样式与位置。桌面聊天、知识库、自由连线和原件不在手机副本内。")
            if(copies.photos().isNotEmpty()) explain("包含 ${copies.photos().size} 张图片")
            explain(names+if(boards.size>4)" 等" else "")
            explain("将追加独立副本，保留现有白板。副本会在下次扫码时作为新内容发送，重复导入会产生重复记录。")
            confirm("追加为副本") {
                val first=book.boards.length()
                boards.forEach { book.boards.put(it);book.markEdited(it.uid) }
                store.save { ok -> if(live && ok) message("已导入 ${boards.size} 块白板") }
                choose(first)
            }
        }.show()
    }
    private fun scan() {
        if(busy) { message("正在同步"); return }
        if(checkSelfPermission(CAMERA)!=PERMISSION_GRANTED) cameraPermission.launch(CAMERA)
        else scanner.launch(Intent(this,Scan::class.java).putExtra("relay",relayScan))
    }
    private fun sync(raw:String,mode:String) {
        if(RelayWire.parse(raw)!=null) { relay.scanned(raw);return }
        if(store.data==null) { message("请等记录加载后重新扫码"); return }
        if(runCatching { JSONObject(raw).optString("v") }.getOrNull()=="lumen2") {
            val pair=runCatching { DeviceTicket.scan(raw,mode) }.getOrNull()
            if(pair==null) { message("请核对二维码、连接方式和 Mac 版本");return }
            val (target,key)=pair
            Sheet(this,"与 Mac 配对").apply {
                explain(if(mode=="lan")"局域网 · "+target.host else "Tailscale · "+target.host)
                explain("请核对电脑地址。配对后还需在两端选择白板，手机其他内容不会自动发送。")
                val host=this@Main
                body.addView(host.pill("开始配对") { dismiss();store.sync.pair(target,key);hub.show() })
                item(Mark.Close,"取消") { key.fill(0) }
            }.show()
            return
        }
        val ticket=try { Ticket(raw,mode) } catch(_:Exception) { message("请确认同步方式与 Mac 收件箱一致，再扫描有效二维码"); return }
        val original=book.data.toString()
        val skipped=book.pending(ticket.scope,ticket.acceptsAppearance).count { !it.supported(ticket.acceptsImages,ticket.acceptsLists) }
        busy=true
        thread {
            val batch=runCatching {
                Book(JSONObject(original)).batch(ticket.scope,ticket.acceptsLists,ticket.acceptsAppearance,if(ticket.acceptsImages) store.photos::bytes else null)
            }.getOrNull()
            runOnUiThread {
                if(!live) return@runOnUiThread
                busy=false
                when {
                    original!=book.data.toString() -> message("记录已变化，请重新扫码")
                    batch==null -> message("无法读取待同步内容，请检查本机图片，记录仍保留")
                    batch.length()==0 -> message(if(skipped>0)"有 $skipped 条清单或图片待发送，请更新 Mac 收件箱再扫码" else "没有新的改动")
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
            explain((if(ticket.transport=="tailscale")"Tailscale" else "局域网")+" · 请核对 "+ticket.host+":"+ticket.port)
            val ids=rows.mapTo(hashSetOf()) { it.uid }
            val selected=book.boards.rows().flatMap { it.entries }.filter { it.uid in ids }
            if(!ticket.acceptsAppearance && selected.any { it.styled })
                explain("当前收件箱未声明支持样式，宽度、字体、颜色与标签暂留手机。")
            if(selected.any { it.extraPhotos.isNotEmpty() || it.documents.isNotEmpty() })
                explain("从电脑导入的附件仅供本机阅读。本次仅发送标题、支持的清单与首张配图。")
            val lists=rows.count { it.hasList }
            if(lists>0) explain("包含 $lists 份清单，将保留每项的完成状态。")
            explain("发送 ${batch.length()} 块白板的改动，共 ${rows.size} 条记录。层级、布局和删除记录仅在本机生效。")
            if(attached>0) explain("本批将发送 $attached 张图片。")
            if(detached>0) explain("本批将移除 $detached 条记录上原先由手机同步的配图。")
            if(skipped>0) explain("有 $skipped 条清单或图片等待收件箱更新，已保留在手机上。")
            confirm("确认同步") {
                busy=true
                thread {
                    val ok=runCatching { ticket.send(JSONObject().put("boards",batch).toString(),this@Main) }.getOrDefault(false)
                    runOnUiThread {
                        if(!live) return@runOnUiThread
                        busy=false
                        if(ok) {
                            book.accept(ticket.scope,batch)
                            store.save()
                            val remaining=book.pending(ticket.scope,ticket.acceptsAppearance)
                            message(when {
                                remaining.any { it.supported(ticket.acceptsImages,ticket.acceptsLists) } || book.batch(ticket.scope).length()>0 -> "本批已同步，请刷新二维码继续"
                                remaining.isNotEmpty() -> "本批已同步，清单或图片待 Mac 收件箱更新"
                                else -> "已同步到临时白板"
                            })
                        } else message(if(ticket.transport=="tailscale") "同步未确认，记录已保留。请检查两端 Tailscale 连接和访问权限后重扫" else "未收到成功回执，记录已保留。请重新扫码")
                    }
                }
            }
        }.show()
    }
    private fun message(text:String)=Toast.makeText(this,text,Toast.LENGTH_LONG).show()
    private fun refreshReminders() {
        if(!live || !::composer.isInitialized) return
        reminders.alarms.restore()
        camera=canvas?.camera() ?: camera
        render(false,keepScroll=true)
    }
    private fun locateEvent(e:Event) {
        if(!::composer.isInitialized) return
        val i=book.boards.rows().indexOfFirst { b->b.entries.any { it.uid==e.record } }
        if(i<0) { message("记录已移入回收站");return }
        composer.allow {
            if(i!=index) choose(i)
            val n=board.entries.first { it.uid==e.record }
            if(canvasMode) canvas?.reveal(n.uid)
            else {
                outline?.remember()
                level=n.parentId
                trail.put(level,n.uid,dp(8))
                render(false,n.uid)
            }
            edit(n)
        }
    }
    private fun openNotification() {
        if(intent.action!=Alarms.OPEN || !::composer.isInitialized) return
        if(immersive) fullscreen(false)
        val id=intent.data?.lastPathSegment ?: return
        intent.action=null
        root.post { if(live) reminders.fromNotification(id) }
    }
    override fun onNewIntent(intent:Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        openNotification()
    }
    override fun onResume() {
        super.onResume()
        relay.resume()
        store.sync.start()
        if(::composer.isInitialized) reminders.alarms.sync(book)
        reminders.alarms.restore()
        reminders.resumed()
        if(::composer.isInitialized && visibleEvents.values.flatten().any { it.trigger<=System.currentTimeMillis() })
            refreshReminders()
    }
    override fun onPause() {
        relay.pause()
        store.sync.stop()
        saveTrail()
        listEditor?.checkpoint()
        if(::composer.isInitialized) composer.checkpoint()
        super.onPause()
    }
    override fun onSaveInstanceState(outState:Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString("qrRoute",qrRoute)
        outState.putBoolean("showSync",hub.shown)
        val out=outState
        if(!::composer.isInitialized) return
        composer.save(out)
        reminders.saveUi(out)
        out.putBoolean("immersive",immersive)
        out.putString("level",level)
        (canvas?.camera() ?: camera)?.let {
            out.putFloat("cx",it.cx); out.putFloat("cy",it.cy); out.putFloat("scale",it.scale)
        }
    }
    override fun onDestroy() {
        if(::root.isInitialized) root.removeCallbacks(refreshAlarm)
        relay.close()
        hub.close()
        store.sync.onBoard=null
        store.sync.onState=null
        store.sync.blocked=null
        store.onLoad=null
        renderer.close()
        reminders.close()
        store.onPicked=null
        store.onLoad=null
        store.onWrite=null
        super.onDestroy()
    }
}

private class ModeSwitch(c:android.content.Context,choose:(Boolean)->Unit):FrameLayout(c) {
    private val track=if(c.resources.configuration.screenWidthDp<360)72 else 88
    private val slider=View(c).apply { background=c.round(green,24) }
    private val icons=listOf(c.icon(Mark.List,size=17),c.icon(Mark.Board,size=17))
    private val labels=listOf(c.txt("列表",14,bold=true),c.txt("白板",14,bold=true))
    init {
        background=c.round(fog,24)
        pad(3,0)
        addView(slider,LayoutParams(c.dp(track),-1).apply {
            topMargin=c.dp(3);bottomMargin=c.dp(3)
        })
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
        val x=index*context.dp(track).toFloat()
        if(animate) slider.animate().translationX(x).setInterpolator(easing).setDuration(motion()).start()
        else slider.translationX=x
        for(i in 0..1) {
            val tint=if(i==index) white else muted
            icons[i].tint=tint; icons[i].invalidate()
            labels[i].setTextColor(tint)
            labels[i].isSelected=i==index
            (labels[i].parent as View).isSelected=i==index
        }
    }
}
