package ink.pocket.notes

import android.app.Activity
import android.content.Context
import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
import android.view.*
import android.view.inputmethod.InputMethodManager
import android.widget.*
import androidx.core.widget.doAfterTextChanged
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowCompat

/** The current destination stays pinned while the keyboard or the page moves. */
class Composer(private val host:Activity, private val submit:(Draft,String)->Boolean,
    private val choose:()->Unit, private val options:(Draft)->Unit,
    private val persist:(Draft,String,Boolean)->Unit, private val recover:()->Unit,
    private val defaultTask:(Boolean)->Boolean,private val canConvert:()->Boolean,private val newList:(String)->Unit
):LinearLayout(host) {
    private val c=host
    private var draft=Draft()
    private var baseParent=""
    private var original=""
    private var initialImage:String?=null
    private var initialTask=false
    private val defaultKind get()=defaultTask(baseParent.isNotEmpty())
    private fun newDraft(task:Boolean=defaultKind)=Draft(parentId=baseParent,task=task)
    private var pending=false
    private var active=false
    private var binding=false
    private var pendingKeyboard=false
    private val status=c.panel(true)
    private val caption=c.txt("",14,green,true).short()
    private val shelf=c.panel(true)
    private val resumeText=c.txt("",14,green,true).short()
    private var resumeLabel=""
    private val preview=c.thumb(12)
    private val imageAction=c.action(Mark.Photo,"添加图片",green,22) { pick() }
    private val field=EditText(c)
    private val type=c.icon(Mark.Logo,green,22)
    private val quick=c.panel(true)
    private val quickIcon=c.icon(Mark.Note,green,18)
    private val quickText=c.txt("",15,green,true)
    private val send=c.icon(Mark.Up,white,22)
    private val menu=c.action(Mark.More,"记录操作",muted,21) { if(!pending) options(draft) }
    private var compact=false
    var expanded=false
        private set
    private var available=0
    private var toggling=false
    private val expand=c.action(Mark.ChevronUp,"展开输入框",green,23) { toggleExpanded() }
    private val jumps=c.panel(true).apply {
        fun jump(label:String,atStart:Boolean) {
            val button=c.txt(label,14,green,true).apply {
                gravity=Gravity.CENTER
                contentDescription=if(atStart)"移到开头" else "移到末尾"
                touch {
                    val target=if(atStart)0 else field.length()
                    field.setSelection(target)
                    field.bringPointIntoView(target)
                }
            }
            cell(button,49,48)
        }
        jump("开头",true)
        jump("末尾",false)
        visibility=GONE
    }
    private val row=object:LinearLayout(host) {
        override fun onMeasure(w:Int,h:Int) {
            if(!expanded || compact) { super.onMeasure(w,h);return }
            val width=MeasureSpec.getSize(w)
            val total=available-paddingTop-paddingBottom-this@Composer.paddingTop-this@Composer.paddingBottom-c.dp(48)
            val height=maxOf(c.dp(80),total)
            fun exact(n:Int)=MeasureSpec.makeMeasureSpec(maxOf(1,n),MeasureSpec.EXACTLY)
            field.measure(exact(width-c.dp(26)),exact(height-c.dp(52)))
            for(v in listOf(type,imageAction,preview.parent as View,send))if(v.visibility!=GONE)
                v.measure(exact(c.dp(48)),exact(c.dp(48)))
            jumps.measure(exact(c.dp(98)),exact(c.dp(48)))
            setMeasuredDimension(width,height)
        }
        override fun onLayout(changed:Boolean,l:Int,t:Int,r:Int,b:Int) {
            if(!expanded || compact) { super.onLayout(changed,l,t,r,b);return }
            val top=height-c.dp(48)
            field.layout(c.dp(13),0,width-c.dp(13),top-c.dp(4))
            type.layout(0,top,c.dp(48),height)
            jumps.layout(c.dp(49),top,c.dp(147),height)
            val photo=if(imageAction.visibility==GONE)preview.parent as View else imageAction
            photo.layout(width-c.dp(101),top,width-c.dp(53),height)
            send.layout(width-c.dp(48),top,width,height)
        }
    }.apply { orientation=HORIZONTAL;gravity=Gravity.CENTER_VERTICAL }
    fun toggleExpanded() {
        if(!active)return
        val line=field.layout?.getLineForVertical(field.scrollY.coerceAtLeast(0))
        val first=line?.let { field.layout?.getLineStart(it) }
        val start=field.selectionStart
        val end=field.selectionEnd
        val cursor=field.layout?.getLineForOffset(end.coerceAtLeast(0))
        val visible=cursor!=null && (field.layout?.getLineTop(cursor) ?: 0) in field.scrollY..(field.scrollY+field.height)
        expanded=!expanded
        toggling=true
        update()
        requestLayout()
        field.postOnAnimation {
            field.post {
                if(active && first!=null && start==field.selectionStart && end==field.selectionEnd) {
                    val textLayout=field.layout ?: return@post
                    if(visible)field.bringPointIntoView(end.coerceAtLeast(0))
                    else {
                        val y=textLayout.getLineTop(textLayout.getLineForOffset(first.coerceAtMost(field.length())))
                        field.scrollTo(0,y.coerceAtMost(maxOf(0,textLayout.height-field.height+field.paddingTop+field.paddingBottom)))
                    }
                }
            }
        }
    }

    private val autosave=Runnable { checkpoint() }
    private var opening:android.animation.ValueAnimator?=null
    private var insetTop=0
    val hasDraft get()=active
    val dirty get()=active && (field.text.toString()!=original || draft.photo!=initialImage ||
        (draft.id.isNotEmpty() && draft.task!=initialTask))
    init {
        orientation=VERTICAL
        background=c.round(white,28)
        clipToOutline=true
        outlineProvider=object:ViewOutlineProvider() {
            override fun getOutline(v:View,out:android.graphics.Outline) {
                out.setRoundRect(0,insetTop,v.width,v.height,c.dp(28).toFloat())
            }
        }
        elevation=c.dp(3).toFloat()
        pad(6,6)
        isFocusableInTouchMode=true
        shelf.gap(11)
        shelf.cell(c.icon(Mark.Restore,green,18),26,48)
        shelf.gap(5)
        shelf.addView(resumeText,stretch())
        shelf.cell(c.icon(Mark.Next,green,16),36,48)
        shelf.touch(mint,21) { recover() }
        addView(shelf)
        caption.pad(10,0)
        status.addView(caption,stretch())
        status.cell(expand,48)
        status.addView(c.panel(true).apply {
            gravity=Gravity.END or Gravity.CENTER_VERTICAL
            cell(menu,48)
            cell(c.action(Mark.Close,"收起输入并保留草稿",muted,19) { allow {} },48)
        },stretch())
        addView(status)
        row.cell(type,48)
        row.gap(5)
        field.apply {
            background=null
            textSize=17f
            setTextColor(ink)
            setHintTextColor(muted)
            setPadding(0,c.dp(6),0,c.dp(6))
            inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            imeOptions=imeOptions or android.view.inputmethod.EditorInfo.IME_FLAG_NO_EXTRACT_UI
            minHeight=c.dp(48)
            maxLines=5
            filters=arrayOf(InputFilter.LengthFilter(1024*1024))
            isVerticalScrollBarEnabled=true
            gravity=Gravity.CENTER_VERTICAL
            setOnFocusChangeListener { _,focus ->
                if(focus && !active && !binding) start(newDraft(),requestFocus=false)
            }
            doAfterTextChanged {
                if(!binding && active) {
                    reflectSend()
                    scheduleSave()
                }
            }
        }
        row.addView(field,stretch())
        row.gap(3)
        row.cell(imageAction,48)
        val holder=FrameLayout(c).apply {
            addView(preview,FrameLayout.LayoutParams(c.dp(40),c.dp(40),Gravity.CENTER))
            touch { pictureOptions() }
            contentDescription="查看或更换配图"
        }
        preview.importantForAccessibility=IMPORTANT_FOR_ACCESSIBILITY_NO
        row.cell(holder,48)
        quick.pad(9,0)
        quick.cell(quickIcon,21,48)
        quick.gap(2)
        quick.addView(quickText)
        quick.touch(mint,24) { start(newDraft(!defaultKind)) }
        row.addView(quick)
        row.cell(send,48)
        row.addView(jumps)
        addView(row)
        send.touch(green,24) {
            val value=field.text.toString().let { if(draft.id.isEmpty())it.trim() else it }
            if(!pending && (value.isNotBlank() || draft.photo!=null) && submit(draft,value)) close()
        }
        type.setOnClickListener {
            if(compact && active) toggleExpanded()
            else if(!active) newList(baseParent)
            else switchKind()
        }
        type.setOnLongClickListener { if(active) { options(draft);true } else false }
        update()
    }
    // Unfold the rounded surface above the baseline without scaling the text or the caret.
    override fun onSizeChanged(w:Int,h:Int,oldw:Int,oldh:Int) {
        super.onSizeChanged(w,h,oldw,oldh)
        opening?.cancel()
        val rise=if(oldw==w && oldh>0 && (!expanded || toggling) && motion()>0)
            (h-oldh).coerceIn(0,if(toggling)h else c.dp(54)) else 0
        toggling=false
        insetTop=rise
        invalidateOutline()
        if(rise>0) opening=android.animation.ValueAnimator.ofInt(rise,0).apply {
            duration=motion(185)
            interpolator=easing
            addUpdateListener { insetTop=it.animatedValue as Int; invalidateOutline() }
            start()
        }
    }
    override fun onDetachedFromWindow() {
        opening?.cancel()
        removeCallbacks(autosave)
        super.onDetachedFromWindow()
    }
    fun switchKind() {
        if(!canConvert())return
        draft=draft.copy(task=!draft.task)
        update()
        scheduleSave()
        focus()
    }
    private fun scheduleSave() {
        removeCallbacks(autosave)
        postDelayed(autosave,650)
    }
    fun checkpoint() {
        removeCallbacks(autosave)
        if(active && !binding) persist(draft,field.text.toString(),dirty)
    }
    fun shelf(label:String) {
        resumeLabel=label
        resumeText.text=label
        shelf.visibility=if(!active && label.isNotBlank()) VISIBLE else GONE
    }
    private fun pictureOptions() {
        val key=draft.photo ?: return
        if(pending) return
        Sheet(host,"配图").apply {
            item(Mark.Photo,"查看大图") { host.previewPhoto(key) }
            item(Mark.Import,"更换图片") { pick() }
            item(Mark.Close,"移除配图","相册原图不变",destructive=true) { setPhoto(null) }
        }.show()
    }
    private fun reflectSend() {
        val on=!pending && (field.text.isNotBlank() || draft.photo!=null)
        if(send.isEnabled!=on || !active) {
            send.isEnabled=on
            send.animate().alpha(if(on)1f else .34f).setDuration(motion(145)).start()
        }
    }
    var syncPaused=false
        set(value) { if(field!=value) { field=value;update() } }
    private fun update() {
        val editing=draft.id.isNotEmpty()
        val key=draft.photo
        imageAction.visibility=if(key==null) VISIBLE else GONE
        imageAction.isEnabled=!pending
        (preview.parent as View).visibility=if(key!=null) VISIBLE else GONE
        if(key!=null && preview.tag!=key) {
            Photos.show(preview,key)
            preview.appear(4)
        }
        status.visibility=if(active && !compact) VISIBLE else GONE
        expand.mark=if(expanded) Mark.ChevronDown else Mark.ChevronUp
        expand.contentDescription=if(expanded)"收起展开的输入框" else "展开输入框"
        expand.background=c.round(if(expanded)mint else paper,24)
        expand.invalidate()
        jumps.visibility=if(expanded && !compact)VISIBLE else GONE
        field.gravity=if(expanded && !compact)Gravity.TOP or Gravity.START else Gravity.CENTER_VERTICAL
        shelf.visibility=if(!active && resumeLabel.isNotEmpty()) VISIBLE else GONE
        quick.visibility=if(active) GONE else VISIBLE
        if(!active) {
            quickIcon.mark=if(defaultKind)Mark.Note else Mark.Task
            quickIcon.invalidate()
            quickText.text=if(defaultKind)"记录" else "待办"
        }
        send.visibility=if(active) VISIBLE else GONE
        caption.text=when {
            pending -> "正在处理图片…"
            editing -> if(draft.task)"编辑待办" else "编辑记录"
            draft.parentId.isNotEmpty() -> if(draft.task)"添加子待办" else "添加子记录"
            draft.at!=null -> if(draft.task)"在此添加待办" else "在此记一笔"
            draft.task -> if(key!=null)"图片待办" else "新待办 · 每行一项"
            else -> "新记录"
        }+if(syncPaused)" · 仅存本机" else ""
        type.mark=if(!active) Mark.Checklist else if(compact) expand.mark else if(draft.task)Mark.Task else Mark.Logo
        type.tint=if(draft.task)amber else green
        type.background=context.round(if(!active)paper else if(draft.task)honey else mint,24)
        type.contentDescription=when {
            !active -> "新建清单"
            compact -> expand.contentDescription
            !canConvert() -> caption.text
            draft.task -> "切换为记录"
            else -> "切换为待办"
        }
        type.isEnabled=!active || compact || canConvert()
        type.invalidate()
        val writingTask=if(active)draft.task else defaultKind
        field.hint=when {
            key!=null -> "添加说明…"
            (if(active)draft.parentId else baseParent).isNotEmpty() ->
                if(writingTask)"添加子待办…" else "添加子记录…"
            writingTask -> if(active)"待办事项" else "新建待办…"
            else -> "记一笔…"
        }
        send.mark=if(editing)Mark.Check else Mark.Up
        send.contentDescription=if(editing)"保存修改" else "保存"
        send.invalidate()
        reflectSend()
    }
    // The IME can leave less than 140 dp in landscape. Give the caret priority.
    fun limit(space:Int) {
        available=space
        val tiny=space<c.dp(if(expanded)148 else 132)
        if(tiny!=compact) { compact=tiny; update() }
        val inset=((space-c.dp(48))/2).coerceIn(0,c.dp(6))
        if(inset!=paddingTop) setPadding(paddingLeft,inset,paddingRight,inset)
        val chrome=c.dp(if(tiny) 28 else 76)
        val lines=if(expanded && !compact) Int.MAX_VALUE else
            ((space-chrome)/field.lineHeight.coerceAtLeast(1)).coerceIn(1,if(expanded)20 else 5)
        if(field.maxLines!=lines) field.maxLines=lines
    }
    fun pick() {
        if(pending) return
        if(!active) start(newDraft(),requestFocus=false)
        choose()
    }
    fun loading() { pending=true; update() }
    fun loaded(key:String?) {
        pending=false
        if(!active) { update(); return }
        if(key!=null) setPhoto(key) else update()
    }
    private fun setPhoto(key:String?) {
        draft=draft.copy(photo=key)
        update()
        checkpoint()
    }
    fun refreshDefaults() { if(!active) update() }
    fun target(parent:String) { baseParent=parent; if(!active) update() }
    fun start(value:Draft,text:String="",requestFocus:Boolean=true,
              oldText:String=text,oldPhoto:String?=value.photo,oldTask:Boolean=value.task) {
        binding=true
        draft=value
        initialImage=oldPhoto
        initialTask=oldTask
        original=oldText
        active=true
        field.setText(text)
        field.setSelection(field.length())
        binding=false
        update()
        status.appear(7)
        send.appear(5)
        if(!send.isEnabled) {send.animate().cancel(); send.alpha=.34f;send.translationY=0f}
        if(requestFocus) focus()
    }
    private fun focus() {
        field.requestFocus()
        pendingKeyboard=true
        if(hasWindowFocus()) showKeyboard()
    }
    override fun onWindowFocusChanged(hasWindowFocus:Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        if(hasWindowFocus && pendingKeyboard) showKeyboard()
    }
    private fun showKeyboard() {
        field.postOnAnimation {
            if(!active || !hasWindowFocus() || !pendingKeyboard) return@postOnAnimation
            pendingKeyboard=false
            WindowCompat.getInsetsController(host.window,field).show(WindowInsetsCompat.Type.ime())
            context.getSystemService(InputMethodManager::class.java).showSoftInput(field,0)
        }
    }
    fun close() {
        removeCallbacks(autosave)
        binding=true
        pendingKeyboard=false
        active=false
        expanded=false
        field.clearFocus()
        requestFocus()
        WindowCompat.getInsetsController(host.window,this).hide(WindowInsetsCompat.Type.ime())
        original=""
        initialImage=null
        preview.tag=null
        preview.setImageDrawable(null)
        draft=Draft()
        field.setText("")
        binding=false
        update()
        quick.appear(4)
    }
    fun allow(nav:()->Unit) {
        if(active) {
            if(pending) {Toast.makeText(context,"正在处理图片，请稍候",Toast.LENGTH_SHORT).show();return}
            checkpoint()
            close()
        }
        nav()
    }
    fun save(out:Bundle) {
        if(!active) return
        out.putString("draft",SavedDraft("",draft,field.text.toString()).json().toString())
        out.putString("initialImage",initialImage)
        out.putBoolean("initialTask",initialTask)
        out.putString("original",original)
        out.putBoolean("typing",field.hasFocus() && androidx.core.view.ViewCompat.getRootWindowInsets(this)
            ?.isVisible(WindowInsetsCompat.Type.ime())==true)
        out.putBoolean("expanded",expanded)
        out.putInt("cursorStart",field.selectionStart)
        out.putInt("cursorEnd",field.selectionEnd)
        out.putInt("scrollText",field.scrollY)
    }
    fun restore(state:Bundle) {
        val saved=state.getString("draft")?.let {
            runCatching { SavedDraft.read(org.json.JSONObject(it)) }.getOrNull()
        } ?: return
        start(saved.draft,saved.text,state.getBoolean("typing"),state.getString("original",""),state.getString("initialImage"),
            state.getBoolean("initialTask",saved.draft.task))
        expanded=state.getBoolean("expanded")
        field.setSelection(state.getInt("cursorStart",field.length()).coerceIn(0,field.length()),
            state.getInt("cursorEnd",field.length()).coerceIn(0,field.length()))
        update()
        field.post { if(active) field.scrollTo(0,state.getInt("scrollText").coerceIn(0,
            maxOf(0,(field.layout?.height ?: 0)-field.height+field.paddingTop+field.paddingBottom))) }
    }
}
