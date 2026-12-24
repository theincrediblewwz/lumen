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
    private val persist:(Draft,String,Boolean)->Unit, private val recover:()->Unit,private val newList:(String)->Unit
):LinearLayout(host) {
    private val c=host
    private var draft=Draft()
    private var baseParent=""
    private var original=""
    private var initialImage:String?=null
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
    private val send=c.icon(Mark.Up,white,22)
    private val menu=c.action(Mark.More,"记录操作",muted,21) { if(!pending) options(draft) }
    private var compact=false
    private val autosave=Runnable { checkpoint() }
    private var opening:android.animation.ValueAnimator?=null
    private var insetTop=0
    val hasDraft get()=active
    val dirty get()=active && (field.text.toString()!=original || draft.photo!=initialImage)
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
        status.gap(12)
        status.addView(caption,stretch())
        status.cell(menu,48)
        status.cell(c.action(Mark.Close,"收起输入并保留草稿",muted,19) { allow {} },48)
        addView(status)
        val row=c.panel(true)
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
            minLines=1
            maxLines=5
            filters=arrayOf(InputFilter.LengthFilter(65536))
            isVerticalScrollBarEnabled=true
            gravity=Gravity.CENTER_VERTICAL
            setOnFocusChangeListener { _,focus ->
                if(focus && !active && !binding) start(Draft(parentId=baseParent),requestFocus=false)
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
        quick.cell(c.icon(Mark.Task,green,18),21,48)
        quick.gap(2)
        quick.addView(c.txt("待办",15,green,true))
        quick.touch(mint,24) { start(Draft(parentId=baseParent,task=true)) }
        row.addView(quick)
        row.cell(send,48)
        addView(row)
        send.touch(green,24) {
            val value=field.text.toString().trim()
            if(!pending && (value.isNotEmpty() || draft.photo!=null) && submit(draft,value)) close()
        }
        type.setOnClickListener {
            if(compact && active) options(draft)
            else if(!active) newList(baseParent)
            else if(draft.id.isEmpty()) switchKind()
        }
        update()
    }
    // Unfold the rounded surface above the baseline without scaling the text or the caret.
    override fun onSizeChanged(w:Int,h:Int,oldw:Int,oldh:Int) {
        super.onSizeChanged(w,h,oldw,oldh)
        opening?.cancel()
        val rise=if(oldw==w && oldh>0 && motion()>0) (h-oldh).coerceIn(0,c.dp(54)) else 0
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
        shelf.visibility=if(!active && resumeLabel.isNotEmpty()) VISIBLE else GONE
        quick.visibility=if(active) GONE else VISIBLE
        send.visibility=if(active) VISIBLE else GONE
        caption.text=when {
            pending -> "正在处理图片…"
            editing -> if(draft.task)"编辑待办" else "编辑记录"
            draft.parentId.isNotEmpty() -> if(draft.task)"添加子待办" else "添加子记录"
            draft.at!=null -> if(draft.task)"在此添加待办" else "在此记一笔"
            draft.task -> if(key!=null)"图片待办" else "新待办 · 每行一项"
            else -> "新记录"
        }
        type.mark=if(!active) Mark.Checklist else if(compact) Mark.More else if(draft.task)Mark.Task else Mark.Logo
        type.tint=if(draft.task)amber else green
        type.background=context.round(if(!active)paper else if(draft.task)honey else mint,24)
        type.contentDescription=when {
            !active -> "新建清单"
            compact -> "记录操作"
            editing -> caption.text
            draft.task -> "切换为记录"
            else -> "切换为待办"
        }
        type.isEnabled=!editing || compact
        type.invalidate()
        field.hint=when {
            key!=null -> "添加说明…"
            draft.task -> "待办事项"
            (if(active)draft.parentId else baseParent).isNotEmpty() -> "添加子记录…"
            else -> "记一笔…"
        }
        send.mark=if(editing)Mark.Check else Mark.Up
        send.contentDescription=if(editing)"保存修改" else "保存"
        send.invalidate()
        reflectSend()
    }
    // The IME can leave less than 140 dp in landscape. Give the caret priority.
    fun limit(space:Int) {
        val tiny=space<c.dp(132)
        if(tiny!=compact) { compact=tiny; update() }
        val inset=((space-c.dp(48))/2).coerceIn(0,c.dp(6))
        if(inset!=paddingTop) setPadding(paddingLeft,inset,paddingRight,inset)
        val chrome=c.dp(if(tiny) 28 else 76)
        val lines=((space-chrome)/field.lineHeight.coerceAtLeast(1)).coerceIn(1,5)
        if(field.maxLines!=lines) field.maxLines=lines
    }
    fun pick() {
        if(pending) return
        if(!active) start(Draft(parentId=baseParent),requestFocus=false)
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
    fun target(parent:String) { baseParent=parent; if(!active) update() }
    fun start(value:Draft,text:String="",requestFocus:Boolean=true,
              oldText:String=text,oldPhoto:String?=value.photo) {
        binding=true
        draft=value
        initialImage=oldPhoto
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
        out.putString("original",original)
        out.putBoolean("typing",field.hasFocus())
    }
    fun restore(state:Bundle) {
        val saved=state.getString("draft")?.let {
            runCatching { SavedDraft.read(org.json.JSONObject(it)) }.getOrNull()
        } ?: return
        start(saved.draft,saved.text,state.getBoolean("typing"),state.getString("original",""),state.getString("initialImage"))
    }
}
