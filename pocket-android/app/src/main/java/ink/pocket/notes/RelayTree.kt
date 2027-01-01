package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject

/** The board supplies the same sibling order as Outline. Indices never leave the device. */
internal data class RelayNode(val id:String,val parent:String,val text:String)
internal data class RelayLine(val depth:Int,val text:String)

internal class RelayTree(source:List<RelayNode>,first:String?=null) {
    class Row(val item:RelayNode,val parent:Int,val depth:Int,val start:Int) {
        var end=start+1
        val branch get()=end>start+1
        val available get()=item.text.isNotBlank()
    }
    val rows=ArrayList<Row>()
    val folded=mutableSetOf<Int>()
    val focus:Int
    private val chosen=linkedSetOf<Int>()
    private val capacity=IntArray(source.size+1)
    private val selected=IntArray(source.size+1)
    private val rank=IntArray(source.size)
    private var ordered=emptyList<Pair<Int,Int>>()
    val count get()=chosen.size
    val total get()=capacity[rows.size]
    init {
        val ids=source.mapTo(hashSetOf()){it.id}
        val children=source.groupBy { it.parent }
        val seen=hashSetOf<String>()
        // Explicit stack: an imported board can be very deep or have broken edges.
        fun walk(root:RelayNode) {
            if(root.id in seen)return
            val stack=ArrayDeque<Pair<RelayNode,Int>>()
            stack.addLast(root to -1)
            while(stack.isNotEmpty()) {
                val (item,parent)=stack.removeLast()
                if(!seen.add(item.id))continue
                val i=rows.size
                rows.add(Row(item,parent,if(parent<0)0 else rows[parent].depth+1,i))
                children[item.id].orEmpty().asReversed().forEach { stack.addLast(it to i) }
            }
        }
        source.filter { it.parent.isEmpty() || it.parent !in ids }.forEach(::walk)
        source.forEach(::walk)
        for(row in rows.asReversed()) if(row.parent>=0)rows[row.parent].end=maxOf(rows[row.parent].end,row.end)
        focus=rows.indexOfFirst { it.item.id==first }
        for(row in rows) {
            capacity[row.start+1]=capacity[row.start]+if(row.available)1 else 0
            if(rows.size>80 && row.branch && focus !in row.start until row.end && row.parent!=focus)folded.add(row.start)
        }
        if(focus>=0 && rows[focus].available)chosen.add(focus)
        refresh()
    }
    fun size(i:Int)=capacity[rows[i].end]-capacity[i]
    fun selectedCount(i:Int)=selected[rows[i].end]-selected[i]
    fun number(i:Int)=rank[i]
    fun toggle(i:Int) {
        if(!rows[i].available)return
        if(!chosen.remove(i))chosen.add(i)
        refresh()
    }
    fun toggleBranch(i:Int) {
        val range=i until rows[i].end
        val all=selectedCount(i)==size(i)
        // Replace an overlapping selection at its first position. No duplicates,
        // even when a child was long-pressed before selecting its whole branch.
        val old=chosen.toList()
        chosen.clear()
        var added=false
        fun insert() {
            if(!all && !added)range.filterTo(chosen) { rows[it].available }
            added=true
        }
        for(index in old)if(index in range)insert() else chosen.add(index)
        insert()
        refresh()
    }
    fun clear(){chosen.clear();refresh()}
    fun visible():List<Int> {
        val result=ArrayList<Int>()
        var i=0
        while(i<rows.size) {
            result.add(i)
            i=if(i in folded)rows[i].end else i+1
        }
        return result
    }
    private fun refresh() {
        rank.fill(0)
        val owner=IntArray(rows.size){-1}
        for(row in rows) {
            val p=row.parent
            owner[row.start]=if(p<0 || p in chosen)p else owner[p]
            selected[row.start+1]=selected[row.start]+if(row.start in chosen)1 else 0
        }
        val priority=IntArray(rows.size){Int.MAX_VALUE}
        chosen.forEachIndexed { k,i->priority[i]=k }
        for(i in rows.indices.reversed())if(owner[i]>=0)
            priority[owner[i]]=minOf(priority[owner[i]],priority[i])
        val branches=chosen.sortedBy { priority[it] }.groupBy { owner[it] }
        val stack=ArrayDeque<Pair<Int,Int>>()
        fun push(p:Int,depth:Int){branches[p].orEmpty().asReversed().forEach { stack.addLast(it to depth) }}
        push(-1,0)
        ordered=buildList {
            while(stack.isNotEmpty()){
                val (i,d)=stack.removeLast()
                add(i to d)
                rank[i]=size
                push(i,d+1)
            }
        }
    }
    fun selection():List<RelayLine> = ordered.map { (i,d)-> RelayLine(d,rows[i].item.text) }
}

/** A single v1 text block is the canonical clipboard. Only line counts and depths
 * are additional, so legacy clients receive a legible outline without a new app. */
internal data class RelayBatch(val parts:List<String>,val outline:JSONObject?=null) {
    val text get()=RelayWire.organize(parts)
    companion object {
        fun from(lines:List<RelayLine>):RelayBatch {
            require(lines.isNotEmpty())
            if(lines.size<=50 && lines.all {it.depth==0})return RelayBatch(lines.map {it.text})
            val numbers=mutableListOf<Int>()
            val plain=StringBuilder()
            val index=JSONArray()
            val limit="这组文字超过 24 KB，请取消部分节点后重试"
            for((i,line) in lines.withIndex()) {
                val d=line.depth
                require(d in 0..numbers.size && line.text.isNotBlank())
                require(line.text.length<=24576 && plain.length<=24576){limit}
                while(numbers.size>d+1)numbers.removeAt(numbers.lastIndex)
                if(numbers.size==d)numbers.add(1) else numbers[d]++
                if(i>0)plain.append("\n\n")
                val indent="  ".repeat(d)
                plain.append(indent).append(numbers.joinToString("."))
                if(d==0)plain.append('.')
                plain.append(' ')
                var count=1
                for(c in line.text) {
                    plain.append(c)
                    if(c=='\n'){ plain.append(indent).append("  ");count++ }
                    require(plain.length<=24576){limit}
                }
                index.put(JSONArray().put(d).put(count))
            }
            return RelayBatch(listOf(plain.toString()),JSONObject().put("v",1).put("rows",index))
        }
    }
}
