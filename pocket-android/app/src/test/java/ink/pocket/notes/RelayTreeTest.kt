package ink.pocket.notes

import org.junit.Assert.*
import org.junit.Test

class RelayTreeTest {
    private fun forest(first:String?=null)=RelayTree(listOf(
        RelayNode("r","","项目"),
        RelayNode("other","","另一个主题"),
        RelayNode("a","r","甲"),
        RelayNode("b","r","乙"),
        RelayNode("t","a","待办\n- [x] 完成"),
        RelayNode("image","r",""),
        RelayNode("leaf","image","末项")
    ),first)
    @Test fun branchSelectionUsesTheOutlineAndSkipsPhotoOnlyText(){
        val t=forest("a")
        assertEquals(listOf("r","a","t","b","image","leaf","other"),t.rows.map {it.item.id})
        assertEquals(5,t.size(0))
        assertEquals(1,t.selectedCount(0))
        t.folded.add(1)
        assertEquals(listOf(0,1,3,4,5,6),t.visible())
        t.toggleBranch(0)
        assertEquals(5,t.count)
        assertEquals(listOf(0,1,2,1,1),t.selection().map {it.depth})
        assertEquals("1. 项目\n\n  1.1 甲\n\n    1.1.1 待办\n      - [x] 完成\n\n  1.2 乙\n\n  1.3 末项",
            RelayBatch.from(t.selection()).text)
        t.toggleBranch(1)
        assertEquals(3,t.count)
        t.toggleBranch(0)
        assertEquals(5,t.count)
        t.toggleBranch(0)
        assertTrue(t.selection().isEmpty())
    }
    @Test fun lateParentContainsEarlierDescendantsWithoutRevealingUnselectedText(){
        val t=forest("t")
        assertEquals("待办\n- [x] 完成",RelayBatch.from(t.selection()).text)
        t.toggle(6)
        val unrelated=RelayBatch.from(t.selection())
        assertNull(unrelated.outline)
        assertEquals("第一点：待办\n- [x] 完成\n\n第二点：另一个主题",unrelated.text)
        t.toggle(0)
        assertEquals(listOf(0,1,0),t.selection().map {it.depth})
        assertEquals(1,t.number(0))
        assertEquals(2,t.number(2))
        assertEquals(3,t.number(6))
        val selected=RelayBatch.from(t.selection())
        assertFalse(selected.text.contains("甲"))
        assertFalse(selected.text.contains("乙"))
        assertEquals("[[0,1],[1,2],[0,1]]",selected.outline!!.getJSONArray("rows").toString())
    }
    @Test fun selectionOrderAndBranchReplacement(){
        val t=forest("other")
        t.toggle(3);t.toggle(2)
        t.toggleBranch(0)
        assertEquals(listOf("另一个主题","项目","甲","待办\n- [x] 完成","乙","末项"),t.selection().map {it.text})
        t.clear()
        t.toggle(3);t.toggle(1)
        assertEquals(listOf("乙","甲"),t.selection().map {it.text})
    }
    @Test fun compatiblePacketAndLineBreaks(){
        val items=listOf(RelayLine(0,"A"),RelayLine(1,"  B\n\nC😀\n"),RelayLine(0,"D"))
        val batch=RelayBatch.from(items)
        assertEquals(1,batch.parts.size)
        assertEquals("1. A\n\n  1.1   B\n    \n    C😀\n    \n\n2. D",batch.text)
        val phone=RelayWire.newSpace("https://test.owner.workers.dev")
        val p=RelayWire.packet(phone,batch)
        assertEquals(batch.text,RelayWire.unpack(phone.seed,p.id,p.body).second)
        assertEquals(3,RelayWire.decodeNote(phone.seed,p.id,p.body).third)
        val old=RelayWire.packet(phone,listOf("1. A","B"))
        assertEquals(0,RelayWire.decodeNote(phone.seed,old.id,old.body).third)
    }
    @Test fun largeBranchOnePacketOrExplicitLimitNeverTruncation(){
        val t=RelayTree((0..120).map {RelayNode("$it",if(it==0)"" else "0","row$it")})
        t.toggleBranch(0)
        val b=RelayBatch.from(t.selection())
        assertEquals(121,b.outline!!.getJSONArray("rows").length())
        assertTrue(b.text.endsWith("1.120 row120"))
        val s=RelayWire.newSpace("https://test.owner.workers.dev")
        val p=RelayWire.packet(s,b)
        assertEquals(b.text,RelayWire.unpack(s.seed,p.id,p.body).second)
        val large=RelayBatch.from(listOf(RelayLine(0,"大".repeat(9000)),RelayLine(1,"子")))
        assertTrue(runCatching { RelayWire.packet(s,large) }.exceptionOrNull()?.message?.contains("24 KB")==true)
    }
    @Test fun missingParentsCyclesAndVeryDeepImportsTerminate(){
        val nodes=listOf(RelayNode("x","y","1"),RelayNode("y","x","2"),RelayNode("z","missing","3"))
        val t=RelayTree(nodes)
        assertEquals(3,t.rows.size)
        assertEquals(3,t.rows.map{it.item.id}.distinct().size)
        val deep=RelayTree((0..2000).map{RelayNode("$it","${it-1}","i")})
        deep.toggleBranch(0)
        assertEquals(2001,deep.count)
        assertTrue(runCatching { RelayBatch.from(deep.selection()) }.isFailure)
    }
}
