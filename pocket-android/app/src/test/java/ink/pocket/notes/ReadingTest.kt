package ink.pocket.notes

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ReadingTest {
    private val book=Book()
    private val board=book.boards.getJSONObject(0)
    private val list=listOf(LineItem("a","09:00","买花","带上花瓶"),LineItem("b",body="拍照",done=true))
    private fun newList()=board.addEntries("野餐",false).put("checklist",list.listData())
    @Test fun legacyReceiverDoesNotAcknowledgeListOrLoseSingleTask() {
        val node=newList()
        val task=board.addEntries("出发",true)
        val old=book.batch("mac")
        assertEquals(task.uid,old.getJSONObject(0).entries.single().uid)
        assertTrue(old.getJSONObject(0).entries.single().task)
        book.accept("mac",old)
        assertEquals(0,book.batch("mac").length())
        val packet=book.batch("mac",true)
        assertEquals(list,packet.getJSONObject(0).entries.single().listRows())
        assertTrue(node.toggleLine("a"))
        book.accept("mac",packet)
        assertEquals(1,book.pending("mac").size)
        assertFalse(packet.getJSONObject(0).entries.single().listRows()[0].done)
        assertTrue(book.batch("mac",true).getJSONObject(0).entries.single().listRows()[0].done)
    }
    @Test fun listsSurviveBackupCopyRecycleAndDraft() {
        val n=newList()
        val draft=SavedDraft(board.uid,Draft(id=n.uid,lines=list),"修改")
        assertEquals(draft,SavedDraft.read(JSONObject(draft.json().toString())))
        book.restoreGroup(book.recycle(board,n,false))
        val data=Backup.encode(book)
        assertTrue(String(data).contains("notes/3"))
        val copy=Backup.copies(Backup.read(data.inputStream())).getJSONObject(0).entries.single()
        assertNotEquals(n.uid,copy.uid)
        assertNotEquals("a",copy.listRows()[0].id)
        assertEquals(list[0].body,copy.listRows()[0].body)
        assertEquals("带上花瓶",copy.listRows()[0].note)
        assertTrue(copy.listRows()[1].done)
    }
    @Test fun rejectMalformedLists() {
        val n=newList()
        for(rows in listOf(listOf(list.first(),list.first()),listOf(LineItem(body="")),listOf(LineItem(body="a".repeat(8200))))) {
            n.put("checklist",rows.listData())
            assertThrows(IllegalArgumentException::class.java) { Backup.checkBoards(book.boards) }
        }
    }
    @Test fun scopeTracksChecklist() {
        val n=newList()
        assertEquals("1 条 · 1 待办",board.levelStats(""))
        n.toggleLine("a")
        assertEquals("1 条",board.levelStats(""))
        assertFalse(n.toggleLine("missing"))
    }
    @Test fun restoreByAnchorAfterInsert() {
        val root=board.addEntries("主题",false)
        val a=board.addEntries("阅读到这里",false,root.uid)
        val saved=Trail()
        saved.put(root.uid,a.uid,-97)
        val cam=Camera(-88.5f,140f,1.2f)
        val restored=Trail(JSONObject(saved.encode(root.uid,cam)))
        val b=board.addEntries("后来添加",true,root.uid)
        assertEquals(cam,restored.camera)
        assertEquals(1 to -97,restored.anchor(restored.level,listOf(b,a)))
        assertNull(restored.anchor(root.uid,listOf(b)))
    }
    @Test fun selectedTransportAndRangeMustMatch() {
        fun qr(ip:String,mode:String?)=JSONObject().put("host",ip).put("transport",mode)
            .put("port",12345).put("scope","abcdef0123456789").put("v","lumen1")
            .put("key",java.util.Base64.getEncoder().encodeToString(ByteArray(32))).toString()
        val lan=qr("192.168.0.2",null)
        assertEquals("lan",Ticket(lan,"lan").transport)
        assertThrows(IllegalArgumentException::class.java) { Ticket(lan,"tailscale") }
        for(ip in listOf("100.64.0.1","100.127.255.254")) {
            assertEquals("tailscale",Ticket(qr(ip,"tailscale"),"tailscale").transport)
            assertThrows(IllegalArgumentException::class.java) { Ticket(qr(ip,"lan")) }
        }
        for(ip in listOf("100.63.255.255","100.128.0.1","127.0.0.1","192.168.0.1","8.8.8.8"))
            assertThrows(IllegalArgumentException::class.java) { Ticket(qr(ip,"tailscale")) }
    }
}
