package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Drafts live beside boards, outside both the wire snapshots and the backup manifest. */
data class Draft(val id:String="",val parentId:String="",val at:Spot?=null,
    val task:Boolean=false,val photo:String?=null,val key:String=if(id.isEmpty()) UUID.randomUUID().toString() else id,
    val lines:List<LineItem>?=null)

/** Saving a kind change is one revision of the same node, even with no text edits. */
internal fun JSONObject.applyDraft(d:Draft,text:String) {
    val convert=d.lines==null && !hasList && task!=d.task
    if(!convert && caption==text && photo==d.photo)return
    if(convert) {
        put("check",d.task)
        put("done",false)
    }
    if(caption!=text) put("text",text)
    if(photo!=d.photo) {
        if(d.photo==null) { remove("photo");put("photoRemoved",true) }
        else { put("photo",d.photo); remove("photoRemoved") }
    }
    bump()
}

data class SavedDraft(val boardId:String,val draft:Draft,val text:String) {
    fun json()=JSONObject().apply {
        put("key",draft.key); put("board",boardId); put("edit",draft.id)
        put("parent",draft.parentId); put("task",draft.task); put("text",text)
        draft.at?.let { put("x",it.x.toDouble()); put("y",it.y.toDouble()) }
        draft.lines?.let { put("checklist",it.listData()) }
        draft.photo?.let { put("photo",it) }
    }
    companion object {
        fun read(obj:JSONObject):SavedDraft {
            val at=if(obj.has("x")) Spot(obj.getDouble("x").toFloat(),obj.getDouble("y").toFloat()) else null
            return SavedDraft(obj.getString("board"),Draft(obj.getString("edit"),obj.parentId,at,
                obj.getBoolean("task"),obj.photo,obj.getString("key"),
                if(obj.hasList)obj.listRows() else null),obj.caption)
        }
    }
}
private fun Book.draftRows()=data.optJSONArray("drafts")?.rows().orEmpty()
fun Book.drafts(boardId:String)=draftRows().filter { it.optString("board")==boardId }.map(SavedDraft::read).asReversed()
fun Book.forgetDraft(key:String):Boolean {
    val rows=data.optJSONArray("drafts") ?: return false
    for(i in 0 until rows.length()) if(rows.getJSONObject(i).getString("key")==key) {
        rows.remove(i)
        return true
    }
    return false
}
fun Book.keepDraft(saved:SavedDraft):Boolean {
    val rows=data.optJSONArray("drafts") ?: JSONArray().also { data.put("drafts",it) }
    val existing=draftRows().firstOrNull { it.getString("key")==saved.draft.key }
    if(existing!=null && SavedDraft.read(existing)==saved) return false
    forgetDraft(saved.draft.key)
    rows.put(saved.json())
    return true
}
fun Book.removePurgedDrafts(group:JSONObject) {
    val ids=group.binRows.map { it.uid }.toSet()
    val board=group.optJSONObject("board")?.uid
    for(row in draftRows()) {
        if(row.optString("board")==board || row.optString("edit") in ids) forgetDraft(row.getString("key"))
        else if(row.parentId in ids) row.remove("parent")
    }
}
fun Book.markUsed(id:String) {
    val recent=data.optJSONObject("recent") ?: JSONObject().also { data.put("recent",it) }
    recent.put(id,System.currentTimeMillis())
}
fun Book.edited(id:String)=data.optJSONObject("edited")?.optLong(id,0L) ?: 0L
fun Book.markEdited(id:String) {
    markUsed(id)
    val edited=data.optJSONObject("edited") ?: JSONObject().also { data.put("edited",it) }
    edited.put(id,System.currentTimeMillis())
}
fun Book.orderedBoards(active:Int):List<Int> {
    val recent=data.optJSONObject("recent")
    return boards.rows().indices.sortedWith(compareByDescending<Int> { it==active }
        .thenByDescending { recent?.optLong(boards.getJSONObject(it).uid,0L) ?: 0L })
}
fun JSONObject.levelStats(parent:String):String {
    val rows=if(parent.isEmpty())entries else entries.filter { it.parentId==parent }
    val todos=rows.sumOf { n->if(n.hasList)n.listRows().count { !it.done } else if(n.task && !n.done)1 else 0 }
    return (if(parent.isEmpty()) "" else "本层 ")+when {
        todos>0 -> "${rows.size} 条 · $todos 待办"
        parent.isEmpty() && rows.isEmpty() -> ""
        else -> "${rows.size} 条"
    }
}
