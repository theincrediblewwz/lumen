package ink.pocket.notes

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream

class PolishTest {
    private val book=Book()
    private val b=book.boards.getJSONObject(0)
    private val image=PhotoArchive.hash(byteArrayOf(1,2,3))
    @Test fun draftsSurviveReloadWithoutChangingNotesBackupsOrReceipts() {
        val n=b.addEntries("原文",false)
        book.accept("mac",book.batch("mac"))
        val saved=SavedDraft(b.uid,Draft(n.uid,photo=image),"还没写完\n第二行")
        assertTrue(book.keepDraft(saved))
        assertFalse(book.keepDraft(saved))
        val loaded=Book(JSONObject(book.data.toString()))
        assertEquals(saved,loaded.drafts(b.uid).single())
        assertEquals("原文",loaded.boards.rows().first().entries.first().caption)
        assertTrue(image in loaded.allPhotos())
        assertTrue(loaded.boards.photos().isEmpty())
        assertEquals(0,loaded.batch("mac"){error("draft must stay offline")}.length())
        val export=ByteArrayOutputStream()
        PhotoArchive.write(loaded,export){error("draft must stay private")}
        assertFalse(export.toString("UTF-8").contains("第二行"))
        assertEquals(1,Backup.read(export.toByteArray().inputStream()).rows().size)
        assertTrue(loaded.forgetDraft(n.uid))
        assertTrue(loaded.allPhotos().isEmpty())
    }
    @Test fun boardAndPhotoDraftsRemainIndependent() {
        val other=sheet("旅行")
        book.boards.put(other)
        val one=SavedDraft(b.uid,Draft(at=Spot(-24.5f,505f),photo=image),"")
        val two=SavedDraft(other.uid,Draft(task=true),"待办")
        book.keepDraft(one)
        book.keepDraft(two)
        book.keepDraft(two.copy(text="改动"))
        assertEquals(one,book.drafts(b.uid).single())
        assertEquals("改动",book.drafts(other.uid).single().text)
        val id=book.recycleBoard(0)
        assertTrue(image in book.allPhotos())
        book.restoreGroup(id)
        assertEquals(one,book.drafts(b.uid).single())
        book.purge(book.recycleBoard(0))
        assertFalse(image in book.allPhotos())
        assertEquals(1,book.drafts(other.uid).size)
    }
    @Test fun statsAndUndoMatchScope() {
        val parent=b.addEntries("周末",false)
        b.addEntries("出门",true,parent.uid)
        b.addEntries("到达",true,parent.uid).put("done",true)
        b.addEntries("收拾",true)
        assertEquals("本层 2 条 · 1 待办",b.levelStats(parent.uid))
        val saved=SavedDraft(b.uid,Draft(parent.uid),"未提交")
        book.keepDraft(saved)
        val bin=book.recycle(b,parent,false)
        assertEquals("3 条 · 2 待办",b.levelStats(""))
        book.restoreGroup(bin)
        assertEquals(saved,book.drafts(b.uid).single())
        assertEquals(3,b.branch(parent.uid).size)
        book.purge(book.recycle(b,parent,true))
        assertTrue(book.drafts(b.uid).isEmpty())
    }
    @Test fun recentOrderDoesNotReorderDiskOrChangeBoardRevision() {
        book.boards.put(sheet("一")).put(sheet("二"))
        val original=book.boards.toString()
        book.markEdited(book.boards.getJSONObject(2).uid)
        assertEquals(listOf(0,2,1),book.orderedBoards(0))
        assertEquals(original,book.boards.toString())
    }
}
