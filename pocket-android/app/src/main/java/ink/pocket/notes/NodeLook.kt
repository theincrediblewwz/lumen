package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject

val families=linkedMapOf("system" to "系统","sans" to "黑体","serif" to "衬线","mono" to "等宽")
private val hex=Regex("#[a-fA-F0-9]{6}")
data class NodeLook(val family:String="system",val size:Int=17,val bg:String="",
                    val label:String="",val labelColor:String="#00ab70",val labelSize:Int=17) {
    fun applyTo(item:JSONObject) {
        require(family in families && size in 12..48 && (bg.isEmpty() || bg.matches(hex)))
        val a=JSONObject().put("fontFamily",family).put("fontSize",size)
        if(bg.isNotEmpty()) a.put("backgroundColor",bg.lowercase())
        item.put("appearance",a)
        if(label.isBlank()) item.remove("heatLabel")
        else {
            require(labelColor.matches(hex) && labelSize in 12..32)
            val s=label.trim()
            item.put("heatLabel",JSONObject().put("name",s.substring(0,s.offsetByCodePoints(0,minOf(60,s.codePointCount(0,s.length)))))
                .put("color",labelColor.lowercase()).put("fontSize",labelSize))
        }
    }
}
fun JSONObject.look(parent:JSONObject?=null):NodeLook {
    val a=optJSONObject("appearance")
    val l=optJSONObject("heatLabel")
    val family=a?.optString("fontFamily")?.takeIf { it in families }
        ?: parent?.optString("fontFamily")?.takeIf { it in families } ?: "system"
    val base=parent?.optInt("fontSize",15)?.coerceIn(12,32) ?: if(hasList)18 else 17
    return NodeLook(family,(a?.optInt("fontSize",base) ?: base).coerceIn(12,48),
        a?.optString("backgroundColor")?.takeIf { it.matches(hex) }
            ?: optString("macColor").takeIf { it.matches(hex) }.orEmpty(),
        l?.optString("name").orEmpty(),l?.optString("color")?.takeIf { it.matches(hex) } ?: "#00ab70",
        (l?.optInt("fontSize",17) ?: 17).coerceIn(12,32))
}

const val WIDTH_MIN=134
const val WIDTH_MAX=1440
val JSONObject.manualWidth get()=optInt("w").takeIf { it in WIDTH_MIN..WIDTH_MAX }
val JSONObject.extraPhotos get()=optJSONArray("morePhotos")?.let { a-> (0 until a.length()).map { a.getString(it) } }.orEmpty()
val JSONObject.photoKeys get()=listOfNotNull(photo)+extraPhotos
val JSONObject.documents get()=optJSONArray("documents")?.rows().orEmpty()
val JSONObject.styled get()=has("w") || has("appearance") || has("heatLabel") || has("styleReset")
fun JSONObject.styleInto(dest:JSONObject) {
    for(k in listOf("appearance","heatLabel","w","styleReset")) if(has(k)) dest.put(k,get(k))
}
fun JSONObject.verifyExtras() {
    if(has("w")) require(manualWidth!=null)
    if(has("appearance")) {
        val a=getJSONObject("appearance")
        require(a.optString("fontFamily","system") in families && a.optInt("fontSize",17) in 12..48)
        if(a.has("backgroundColor")) require(a.getString("backgroundColor").matches(hex))
    }
    if(has("heatLabel")) {
        val l=getJSONObject("heatLabel")
        val name=l.getString("name")
        require(name.codePointCount(0,name.length) in 1..60 && l.getString("color").matches(hex) && l.getInt("fontSize") in 12..32)
    }
    if(has("morePhotos")) require(getJSONArray("morePhotos").length()<=64 && extraPhotos.all(PhotoArchive::isKey))
    if(has("documents")) {
        require(getJSONArray("documents").length()<=64)
        for(doc in documents) require(doc.caption.toByteArray().size<=262144 && doc.title.length<=512)
    }
}
fun JSONObject.copyContent()=buildList {
    if(caption.isNotBlank()) add(caption)
    for(line in listRows()) add((if(line.done)"- [x] " else "- [ ] ")+
        listOf(line.time,line.body,line.note).filter { it.isNotBlank() }.joinToString("  "))
    for(d in documents) add(d.caption)
}.joinToString("\n")

/** Width is the only stored dimension. East/west adjust it directly, north/south
 * request longer or shorter lines while the text still defines the minimum height. */
fun resizeWidth(old:Int,side:Int,vertical:Int,dx:Float,dy:Float,scale:Float):Int {
    val delta=if(side!=0) side*dx else -vertical*dy
    return (old+delta/scale.coerceAtLeast(.001f)).toInt().coerceIn(WIDTH_MIN,WIDTH_MAX)
}
