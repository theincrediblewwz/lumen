package ink.pocket.notes

import android.animation.LayoutTransition
import android.content.Context
import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
import android.view.*
import android.view.inputmethod.InputMethodManager
import android.widget.*
import androidx.core.widget.doAfterTextChanged

data class Draft(val id:String="", val parentId:String="", val at:Spot?=null, val task:Boolean=false,val photo:String?=null)

/** One composer for both views. Its destination stays pinned while the user is writing. */
class Composer(c:Context, private val submit:(Draft,String)->Boolean,
    private val choose:()->Unit,private val delete:(String)->Unit):LinearLayout(c) {
    private var draft=Draft()
    private var baseParent=""
    private val status=c.panel(true)
    private val caption=c.txt("",14,green,true).short()
    private val trash=c.action(Mark.Trash,"删除这条记录",danger,19) { delete(draft.id) }
    private val attachment=c.panel(true)
    private val preview=c.thumb()
    private val imageAction=c.action(Mark.Photo,"添加图片",green,23) { pick() }
    private var initialImage:String?=null
    private var pending=false
    private var canceled=false
    private val field=EditText(c)
    private val type=c.icon(Mark.Logo,green,23)
    private val quick=c.panel(true)
    private val send=c.icon(Mark.Up,white,22)
    private var active=false
    private var original=""
    private var pendingKeyboard=false
    val hasDraft get()=active || field.text.isNotEmpty()

    init {
        orientation=VERTICAL
        background=c.round(white,28)
        elevation=c.dp(4).toFloat()
        pad(7,7)
        isFocusableInTouchMode=true
        status.gap(13)
        status.addView(caption,stretch())
        status.cell(trash,42,36)
        status.cell(c.action(Mark.Close,"取消输入",muted,18) { clear() },40,36)
        status.visibility=GONE
        addView(status)
        attachment.pad(10,5)
        attachment.cell(preview,76,62)
        attachment.gap(12)
        attachment.addView(c.txt("更换图片",15,green,true).apply { pad(8,10); touch { pick() } },stretch())
        attachment.addView(c.txt("移除",15,danger).apply { pad(11,10); touch { setPhoto(null) } })
        attachment.visibility=GONE
        addView(attachment)
        val row=c.panel(true)
        row.cell(type,46,46)
        row.gap(5)
        field.apply {
            background=null
            textSize=17f
            setTextColor(ink)
            setHintTextColor(muted)
            setPadding(0,c.dp(8),0,c.dp(8))
            inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            minLines=1; maxLines=5
            filters=arrayOf(InputFilter.LengthFilter(65536))
            isVerticalScrollBarEnabled=true
            gravity=Gravity.CENTER_VERTICAL
            setOnFocusChangeListener { _,focus -> if(focus && !active) {
                draft=draft.copy(parentId=baseParent)
                active=true
                update()
            } }
            doAfterTextChanged { reflectSend() }
        }
        row.addView(field,stretch())
        row.gap(6)
        row.cell(imageAction,42,44)
        quick.pad(11,0)
        quick.cell(c.icon(Mark.Task,green,19),23,44)
        quick.gap(3)
        quick.addView(c.txt("待办",15,green,true))
        quick.touch(mint,22) { start(Draft(parentId=baseParent,task=true)) }
        row.addView(quick)
        row.cell(send,44,44)
        row.gap(1)
        addView(row)
        send.touch(green,24) {
            val value=field.text.toString().trim()
            if(!pending && (value.isNotEmpty() || draft.photo!=null) && submit(draft,value)) clear()
        }
        type.setOnClickListener {
            if(!active) { focus() } else if(draft.id.isEmpty()) {
                draft=draft.copy(task=!draft.task)
                update()
                focus()
            }
        }
        update()
        layoutTransition=LayoutTransition().apply {
            setDuration(motion(175))
            enableTransitionType(LayoutTransition.CHANGING)
            setAnimateParentHierarchy(false)
        }
    }
    private fun reflectSend() {
        val on=!pending && (field.text.isNotBlank() || draft.photo!=null)
        if(send.isEnabled!=on || !active) {
            send.isEnabled=on
            send.animate().alpha(if(on)1f else .32f).setDuration(motion(140)).start()
        }
    }
    private fun update() {
        val editing=draft.id.isNotEmpty()
        trash.visibility=if(editing) VISIBLE else GONE
        attachment.visibility=if(draft.photo!=null) VISIBLE else GONE
        imageAction.visibility=if(draft.photo==null) VISIBLE else GONE
        imageAction.isEnabled=!pending
        draft.photo?.let { photo->
            if(preview.tag!=photo) Photos.show(preview,photo)
            preview.setOnClickListener { context.previewPhoto(photo) }
        }
        send.visibility=if(active) VISIBLE else GONE
        quick.visibility=if(active) GONE else VISIBLE
        status.visibility=if(active) VISIBLE else GONE
        caption.text=when {
            pending -> "正在处理图片…"
            editing -> if(draft.task) "编辑待办" else "编辑记录"
            draft.parentId.isNotEmpty() -> if(draft.task)"添加子待办" else "添加子记录"
            draft.at!=null -> if(draft.task)"在此添加待办" else "在此记一笔"
            draft.task && draft.photo!=null -> "图片待办"
            draft.task -> "新待办 · 每行一项"
            else -> "新记录"
        }
        type.mark=if(draft.task)Mark.Task else Mark.Logo
        type.tint=if(draft.task)amber else green
        type.background=context.round(if(!active) paper else if(draft.task)honey else mint,24)
        type.contentDescription=if(!active)"记一笔" else if(editing) caption.text else if(draft.task)"切换为记录" else "切换为待办"
        type.isEnabled=!editing
        type.invalidate()
        field.hint=when {
            draft.photo!=null -> "添加说明…"
            draft.task -> "待办事项，每行一项"
            baseParent.isNotEmpty() || draft.parentId.isNotEmpty() -> "添加子记录…"
            else -> "记一笔…"
        }
        send.mark=if(editing) Mark.Check else Mark.Up
        send.contentDescription=if(editing)"保存修改" else "保存"
        send.invalidate()
        reflectSend()
    }
    fun pick() {
        if(pending) return
        if(!active) {
            active=true
            draft=Draft(parentId=baseParent)
            update()
        }
        choose()
    }
    fun loading() { pending=true; canceled=false; update() }
    fun loaded(key:String?) {
        pending=false
        if(!active || canceled) { update(); return }
        if(key!=null) setPhoto(key) else update()
    }
    private fun setPhoto(key:String?) {
        draft=draft.copy(photo=key)
        update()
    }
    fun target(parent:String) { baseParent=parent; if(!active) update() }
    fun start(value:Draft,text:String="",requestFocus:Boolean=true) {
        draft=value
        initialImage=value.photo
        original=text
        active=true
        field.setText(text)
        field.setSelection(field.length())
        update()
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
            androidx.core.view.ViewCompat.getWindowInsetsController(field)?.show(androidx.core.view.WindowInsetsCompat.Type.ime())
            context.getSystemService(InputMethodManager::class.java).showSoftInput(field,InputMethodManager.SHOW_IMPLICIT)
        }
    }
    fun clear() {
        context.getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(field.windowToken,0)
        field.clearFocus()
        requestFocus()
        if(pending) canceled=true
        active=false
        original=""
        pendingKeyboard=false
        initialImage=null
        preview.tag=null
        preview.setImageDrawable(null)
        draft=Draft()
        field.setText("")
        update()
    }
    fun allow(nav:()->Unit) {
        if(!active) { nav(); return }
        if(!pending && field.text.toString()==original && draft.photo==initialImage) { clear(); nav(); return }
        Toast.makeText(context,"请先保存或取消当前输入",Toast.LENGTH_SHORT).show()
        focus()
    }
    fun save(out:Bundle) {
        if(!active) return
        out.putString("image",draft.photo)
        out.putString("initialImage",initialImage)
        out.putString("draft",field.text.toString())
        out.putString("original",original)
        out.putString("edit",draft.id)
        out.putString("destination",draft.parentId)
        out.putBoolean("task",draft.task)
        draft.at?.let { out.putFloat("x",it.x); out.putFloat("y",it.y) }
    }
    fun restore(state:Bundle) {
        val text=state.getString("draft") ?: return
        val at=if(state.containsKey("x")) Spot(state.getFloat("x"),state.getFloat("y")) else null
        start(Draft(state.getString("edit",""),state.getString("destination",""),at,state.getBoolean("task"),state.getString("image")),text)
        initialImage=state.getString("initialImage")
        original=state.getString("original","")
    }
}
