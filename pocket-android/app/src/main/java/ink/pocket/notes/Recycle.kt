package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

val Book.bin:JSONArray get()=data.optJSONArray("trash") ?: JSONArray().also { data.put("trash",it) }
val JSONObject.trashedBoard get()=has("board")
val JSONObject.binRows get()=if(trashedBoard) getJSONObject("board").entries else entries
val JSONObject.display get()=caption.ifBlank { if(task)"图片待办" else "图片" }

fun JSONObject.branch(root:String):Set<String> {
    val children=entries.groupBy { it.parentId }
    val ids=linkedSetOf(root)
    val work=java.util.ArrayDeque<String>().apply { add(root) }
    while(work.isNotEmpty()) for(child in children[work.removeFirst()].orEmpty())
        if(ids.add(child.uid)) work.add(child.uid)
    return ids
}
private fun entry(title:String)=JSONObject().put("id",UUID.randomUUID().toString())
    .put("title",title).put("time",System.currentTimeMillis())

fun Book.recycleBoard(index:Int):JSONObject {
    val b=boards.getJSONObject(index)
    val group=entry(b.title).put("board",b).put("index",index)
    bin.put(group)
    boards.remove(index)
    if(boards.length()==0) boards.put(sheet("随手记"))
    return group
}

fun Book.recycle(board:JSONObject,n:JSONObject,whole:Boolean):JSONObject {
    val rows=board.entries
    require(rows.any { it.uid==n.uid })
    val ids=if(whole) board.branch(n.uid) else setOf(n.uid)
    val removed=JSONArray()
    val positions=JSONArray()
    val promoted=JSONArray()
    val kept=JSONArray()
    for((i,row) in rows.withIndex()) {
        if(row.uid in ids) {
            removed.put(row)
            positions.put(i)
        } else {
            if(row.parentId==n.uid) {
                promoted.put(row.uid)
                row.put("parent",n.parentId)
            }
            kept.put(row)
        }
    }
    val group=entry(n.display.take(80)).put("source",board.uid).put("sourceTitle",board.title)
        .put("items",removed).put("positions",positions).put("promoted",promoted).put("root",n.uid)
    board.put("items",kept)
    bin.put(group)
    return group
}

private fun Book.take(group:JSONObject) {
    val index=bin.rows().indexOfFirst { it.uid==group.uid }
    require(index>=0)
    bin.remove(index)
}

fun Book.restoreGroup(group:JSONObject):Int {
    if(group.trashedBoard) {
        val restored=group.getJSONObject("board")
        val i=group.getInt("index").coerceIn(0,boards.length())
        val result=boards.rows().toMutableList().apply { add(i,restored) }
        data.put("boards",JSONArray(result))
        take(group)
        return i
    }
    val dest=boards.rows().find { it.uid==group.getString("source") }
        ?: sheet(group.getString("sourceTitle")).also { boards.put(it) }
    val rows=dest.entries.toMutableList()
    val old=group.entries
    val ids=(rows+old).mapTo(hashSetOf()) { it.uid }
    val positions=group.getJSONArray("positions")
    for((i,row) in old.withIndex()) {
        if(row.parentId !in ids) row.remove("parent")
        rows.add(positions.getInt(i).coerceIn(0,rows.size),row)
    }
    val root=old.first { it.uid==group.getString("root") }
    val promoted=group.getJSONArray("promoted")
    val children=(0 until promoted.length()).mapTo(hashSetOf()) { promoted.getString(it) }
    rows.filter { it.uid in children && it.parentId==root.parentId }.forEach { it.put("parent",root.uid) }
    dest.put("items",JSONArray(rows))
    take(group)
    return boards.rows().indexOfFirst { it.uid==dest.uid }
}

fun Book.purge(group:JSONObject) {
    val ids=group.binRows.map { it.uid }.toMutableList()
    if(group.trashedBoard) ids.add(group.getJSONObject("board").uid)
    take(group)
    removePurgedDrafts(group)
    val receipts=data.getJSONObject("ack")
    for(scope in receipts.keys()) ids.forEach { receipts.optJSONObject(scope)?.remove(it) }
}
fun Book.allPhotos():Set<String> = buildSet {
    data.optJSONArray("drafts")?.rows()?.mapNotNullTo(this) { it.photo }
    for(b in boards.rows()) b.entries.flatMapTo(this) { it.photoKeys }
    for(group in data.optJSONArray("trash")?.rows().orEmpty()) group.binRows.flatMapTo(this) { it.photoKeys }
}
