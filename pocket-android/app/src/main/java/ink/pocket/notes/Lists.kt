package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Mac ListData columns. A task remains its own check/done node. */
data class LineItem(val id:String=UUID.randomUUID().toString(),val time:String="",val body:String="",
    val note:String="",val done:Boolean=false) {
    fun json()=JSONObject().put("id",id).put("done",done).put("cells",JSONArray().apply {
        for(text in listOf(time,body,note)) put(JSONObject().put("text",text))
    })
    val empty get()=body.isBlank() && time.isBlank() && note.isBlank()
}
val JSONObject.hasList get()=has("checklist")
fun JSONObject.listRows():List<LineItem> {
    val data=optJSONObject("checklist") ?: return emptyList()
    return data.getJSONArray("rows").rows().map { r->
        val values=r.getJSONArray("cells")
        LineItem(r.uid,values.getJSONObject(0).caption,values.getJSONObject(1).caption,
            values.getJSONObject(2).caption,r.done)
    }
}
fun List<LineItem>.listData()=JSONObject().put("headers",JSONArray().put("时间").put("事项").put("备注"))
    .put("widths",JSONArray().put(88).put(186).put(122))
    .put("rows",JSONArray().apply { for(line in this@listData) put(line.json()) })
fun JSONObject.verifyList() {
    require(!task && !done && photo==null && !optBoolean("photoRemoved"))
    val data=getJSONObject("checklist")
    require(data.length()==3 && data.toString().toByteArray().size<=262144)
    require(data.getJSONArray("headers").toString()=="[\"时间\",\"事项\",\"备注\"]")
    require(data.getJSONArray("widths").toString()=="[88,186,122]")
    val rows=data.getJSONArray("rows")
    require(rows.length() in 1..256)
    val seen=hashSetOf<String>()
    for(row in rows.rows()) {
        require(row.length()==3 && row.get("id") is String && row.uid.matches(Regex("[a-zA-Z0-9_-]{1,128}")) && seen.add(row.uid))
        require(row.get("done") is Boolean)
        val cells=row.getJSONArray("cells")
        require(cells.length()==3 && cells.getJSONObject(1).caption.isNotBlank())
        for(cell in cells.rows()) require(cell.length()==1 && cell.get("text") is String && cell.caption.toByteArray().size<=8192)
    }
}
fun JSONObject.toggleLine(id:String):Boolean {
    val rows=optJSONObject("checklist")?.getJSONArray("rows") ?: return false
    val row=rows.rows().find { it.uid==id } ?: return false
    row.put("done",!row.done)
    bump()
    return true
}
fun JSONObject.supported(images:Boolean,lists:Boolean)=
    (!hasList || lists) && (images || photo==null && !optBoolean("photoRemoved"))
