package ink.pocket.notes

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.text.InputFilter
import android.view.Gravity
import android.view.View
import android.widget.*
import org.json.JSONObject

fun Context.copyNode(item:JSONObject) {
    val text=item.copyContent()
    if(text.isEmpty()) { Toast.makeText(this,"这张卡片只有图片",Toast.LENGTH_SHORT).show();return }
    getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("随手记",text))
    if(Build.VERSION.SDK_INT<33) Toast.makeText(this,"已复制",Toast.LENGTH_SHORT).show()
}

/** Only the first line is indented. The mark is separate from both the text and the clipboard. */
fun Context.taskHeading(text:RichTitle,mark:View)=FrameLayout(this).apply {
    addView(text,FrameLayout.LayoutParams(-1,-2))
    val h=maxOf(dp(30),text.lineHeight)
    addView(mark,FrameLayout.LayoutParams(dp(28),h,Gravity.TOP or Gravity.START))
    mark.post { touchDelegate=android.view.TouchDelegate(android.graphics.Rect(0,0,dp(41),maxOf(h,dp(44))),mark) }
}
fun LinearLayout.addDocuments(n:JSONObject,look:NodeLook) {
    val host=context
    for(doc in n.documents) {
        gap(9)
        addView(host.txt(doc.title,13,look.accent,true))
        gap(4)
        addView(RichTitle(host,doc.caption,look))
    }
}
fun Activity.editAppearance(n:JSONObject,apply:(NodeLook?,Boolean)->Unit) {
    val host=this
    val footer=panel().apply { pad(16,10) }
    val sheet=Sheet(host,"节点样式",footer)
    val saved=n.look()
    var family=saved.family
    var size=saved.size
    var color=saved.bg
    var labelColor=saved.labelColor
    var labelSize=saved.labelSize
    var resetWidth=false
    val body=sheet.body
    val preview=panel().apply { pad(14,11) }
    val sampleTag=txt("",14)
    val sample=txt(n.copyContent().lineSequence().firstOrNull()?.trimStart('#',' ')?.replace("**","")?.take(64).orEmpty().ifBlank { "随手记" },size)
        .apply { maxLines=2 }
    preview.addView(sampleTag,LinearLayout.LayoutParams(-2,-2))
    preview.addView(sample)
    val name=EditText(this).apply {
        background=round(paper,15)
        hint="标签名称（选填）"
        setTextColor(ink);setHintTextColor(muted);textSize=16f
        setSingleLine();minHeight=dp(48);pad(12,6)
        filters=arrayOf(InputFilter.LengthFilter(120))
        setText(saved.label)
    }
    fun value()=NodeLook(family,size,color,name.text.toString().trim(),labelColor,labelSize)
    fun update() {
        val v=value()
        preview.background=round(v.background,18,line)
        sampleTag.visibility=if(v.label.isNotEmpty()) View.VISIBLE else View.GONE
        sampleTag.text=v.label
        sampleTag.textSize=labelSize.toFloat()
        sampleTag.pad(8,2)
        val fill=Color.parseColor(labelColor)
        sampleTag.background=round(fill,9)
        sampleTag.setTextColor(if(Color.luminance(fill)<.179f)white else Color.BLACK)
        sample.setTextColor(v.foreground)
        sample.typeface=v.face
        sample.textSize=size.toFloat()
    }
    body.addView(preview)
    body.gap(12)
    fun sizeControl(title:String,initial:Int,max:Int,change:(Int)->Unit) {
        val row=panel(true)
        val current=txt(initial.toString(),16,green,true).apply { gravity=Gravity.CENTER }
        row.addView(txt(title,15,ink,true))
        row.gap(9)
        val bar=SeekBar(host).apply {
            this.max=max-12;progress=initial-12
            thumbTintList=android.content.res.ColorStateList.valueOf(green)
            progressTintList=thumbTintList
            contentDescription=title
            setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(b:SeekBar) {}
                override fun onStopTrackingTouch(b:SeekBar) {}
                override fun onProgressChanged(b:SeekBar,p:Int,user:Boolean) {
                    current.text=(p+12).toString();change(p+12);update()
                }
            })
        }
        row.addView(bar,stretch(dp(48)))
        row.cell(current,34,44)
        body.addView(row)
    }
    val fonts=panel(true).apply { background=round(paper,26);pad(3) }
    fun showFonts() {
        fonts.removeAllViews()
        for((id,text) in families) {
            val on=family==id
            fonts.addView(host.txt(text,15,if(on)white else green,true).apply {
                gravity=Gravity.CENTER;minHeight=dp(45)
                typeface=NodeLook(family=id).face
                isSelected=on
                touch(if(on)green else Color.TRANSPARENT,24) { family=id;showFonts();update() }
            },stretch())
        }
    }
    showFonts()
    body.addView(fonts)
    sizeControl("字号",size,48) { size=it }
    fun colors(label:Boolean) {
        val title=if(label)"标签颜色" else "卡片背景"
        val choices=if(label)listOf("#00ab70","#2b7374","#4374c1","#c68031","#c26272","#8654b0")
            else listOf("","#dcefe6","#dfeeff","#fff0c9","#ffe2e3","#ebe2fa")
        val row=panel(true)
        fun swatches() {
            row.removeAllViews()
            val current=if(label)labelColor else color
            fun select(value:String) {
                if(label) labelColor=value else color=value
                swatches();update()
            }
            for(c in choices+listOf("custom")) {
                val custom=c=="custom"
                val selected=if(custom)current !in choices else current==c
                val rgb=when { custom && !selected->paper;custom->Color.parseColor(current);c.isBlank()->white;else->Color.parseColor(c) }
                val holder=FrameLayout(host)
                val item=host.txt(if(selected)"✓" else if(custom)"＋" else "",18,if(Color.luminance(rgb)<.179f)white else ink,true)
                item.gravity=Gravity.CENTER
                item.background=round(rgb,17,if(selected)green else line)
                holder.addView(item,FrameLayout.LayoutParams(dp(32),dp(32),Gravity.CENTER))
                holder.contentDescription=title+if(custom)"自定义" else c.ifEmpty { "默认" }
                holder.isSelected=selected
                holder.setOnClickListener {
                    if(!custom) select(c)
                    else {
                        val dialog=Sheet(host,"自定义"+title)
                        val input=EditText(host).apply {
                            setText(current.ifBlank { "#ffffff" });selectAll()
                            hint="#RRGGBB";setSingleLine();typeface=Typeface.MONOSPACE
                        }
                        dialog.body.addView(input)
                        dialog.body.gap(10)
                        dialog.body.addView(host.pill("应用颜色") {
                            val value=input.text.toString().trim().lowercase()
                            if(!value.matches(Regex("#[0-9a-f]{6}"))) input.error="请输入 # 和六位颜色值"
                            else { select(value);dialog.dismiss() }
                        })
                        dialog.show()
                    }
                }
                row.addView(holder,stretch(dp(48)))
            }
        }
        swatches()
        body.addView(row)
    }
    body.addView(txt("卡片背景",15,ink,true).apply { pad(0,4) })
    colors(false)
    body.gap(8)
    body.addView(name)
    val labelTools=panel()
    val at=body.childCount
    colors(true)
    sizeControl("标签字号",labelSize,32) { labelSize=it }
    while(body.childCount>at) {
        val child=body.getChildAt(at)
        body.removeViewAt(at);labelTools.addView(child)
    }
    body.addView(labelTools)
    fun showLabel() { labelTools.visibility=if(name.text.isNullOrBlank())View.GONE else View.VISIBLE;update() }
    name.addTextChangedListener(object:android.text.TextWatcher {
        override fun afterTextChanged(s:android.text.Editable?) { showLabel() }
        override fun beforeTextChanged(s:CharSequence?,a:Int,b:Int,c:Int) {}
        override fun onTextChanged(s:CharSequence?,a:Int,b:Int,c:Int) {}
    })
    showLabel()
    if(n.manualWidth!=null) {
        body.addView(CheckBox(host).apply {
            text="恢复自动宽度";textSize=15f;setTextColor(ink);minHeight=dp(48)
            buttonTintList=android.content.res.ColorStateList.valueOf(green)
            setOnCheckedChangeListener { _,on->resetWidth=on }
        })
    }
    val tools=panel(true)
    tools.addView(pill("恢复默认",false) { sheet.dismiss(); apply(null,true) }.apply { pad(10,8) })
    tools.gap(9)
    tools.addView(pill("保存样式") {
        val v=value()
        if(v.label.codePointCount(0,v.label.length)>60) { name.error="标签最多 60 字";return@pill }
        sheet.dismiss(); apply(v,resetWidth)
    },stretch())
    footer.addView(tools)
    sheet.show()
}
