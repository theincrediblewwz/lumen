package ink.pocket.notes

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DraftKindTest {
    @Test fun kindOnlyDraftSurvivesReopenAndKeepsOneNode() {
        val book=Book()
        val b=book.boards.getJSONObject(0)
        val root=b.addEntries("父项",false)
        val n=b.addEntries("第一行\n第二行",false,root.uid,photo="local.jpg")
        val child=b.addEntries("子项",false,n.uid)
        val old=n.copyJson()
        val draft=Draft(n.uid,root.uid,task=true,photo=n.photo)
        book.keepDraft(SavedDraft(b.uid,draft,n.caption))
        val saved=Book(JSONObject(book.data.toString())).drafts(b.uid).single()
        assertEquals(draft,saved.draft)
        n.applyDraft(saved.draft,saved.text)
        assertTrue(n.task)
        assertFalse(n.done)
        assertEquals(2L,n.getLong("rev"))
        for(k in listOf("id","parent","text","photo"))assertEquals(old.get(k),n.get(k))
        assertEquals(old.spot,n.spot)
        assertEquals(n.uid,child.parentId)
        assertEquals(3,b.entries.size)
        assertEquals("本层 1 条 · 1 待办",b.levelStats(root.uid))
    }
    @Test fun completionSurvivesOrdinarySavesButNotRoundTrip() {
        val n=note("周末",true,0).put("done",true)
        val task=Draft(n.uid,task=true)
        n.applyDraft(task,n.caption)
        assertEquals(1L,n.getLong("rev"))
        n.applyDraft(task,"周六")
        assertTrue(n.done)
        n.applyDraft(task.copy(task=false),"周六\n上午")
        assertFalse(n.task)
        assertFalse(n.done)
        assertEquals(3L,n.getLong("rev"))
        n.applyDraft(task,n.caption)
        assertTrue(n.task)
        assertFalse(n.done)
        assertEquals("周六\n上午",n.caption)
    }
    @Test fun listIsNeverReinterpretedAsATask() {
        val n=note("清单",false,0).put("checklist",listOf(LineItem(body="一")).listData())
        n.applyDraft(Draft(n.uid,task=true),n.caption)
        assertFalse(n.task)
        assertTrue(n.hasList)
        assertEquals("一",n.listRows().single().body)
        assertEquals(1L,n.getLong("rev"))
    }
    @Test fun allBoardsRemainSelectableIncludingDuplicatesAndNeverOpenedBoards() {
        val book=Book()
        repeat(80) { book.boards.put(sheet("同名")) }
        book.markUsed(book.boards.getJSONObject(2).uid)
        val order=book.orderedBoards(39)
        assertEquals(listOf(39,2),order.take(2))
        assertEquals((0..80).toList(),order.sorted())
    }
}
