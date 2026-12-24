package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BackupTest {
    private fun legacy(): Book {
        val old=Book()
        val board=old.boards.getJSONObject(0)
        board.getJSONArray("items").put(note("旧版",false,24))
        old.accept("abcdef0123456789",old.batch("abcdef0123456789"))
        return Book(JSONObject(old.data.toString()))
    }

    @Test fun legacyLayoutIsLocal() {
        val old=legacy()
        val board=old.boards.getJSONObject(0)
        val first=board.entries.first()
        assertEquals("",first.parentId)
        assertEquals(Spot(46f,24f),first.spot)
        first.move(Spot(302f,-120f))
        assertEquals(0,old.batch("abcdef0123456789").length())
        val child=board.addEntries("子一\n子二",true,first.uid)
        val deep=board.addEntries("第三层",false,child.uid)
        assertEquals(4,board.entries.size)
        assertEquals(child.uid,deep.parentId)
        val packet=old.batch("abcdef0123456789")
        assertEquals(3,packet.getJSONObject(0).entries.size)
        for(n in packet.getJSONObject(0).entries) {
            assertEquals(setOf("id","rev","check","done","x","y","text"),n.keys().asSequence().toSet())
        }
    }

    @Test fun roundTripCreatesIndependentBoardsAndRestoresRelations() {
        val old=legacy()
        val board=old.boards.getJSONObject(0)
        val a=board.entries.first()
        val b=board.addEntries("换行\n带引号 \"春\" /#🌱",false,a.uid)
        val c=board.addEntries("待办",true,b.uid,Spot(-60f,310f))
        c.put("done",true)
        old.boards.put(sheet("空板"))
        val before=old.data.toString()
        val bytes=Backup.encode(old)
        assertFalse(String(bytes).contains("abcdef0123456789"))
        val copies=Backup.copies(Backup.read(bytes.inputStream()))
        Backup.labelCopies(copies,setOf(board.title,board.title+"（副本）"))
        val imported=copies.getJSONObject(0)
        assertEquals("随手记（副本 2）",imported.title)
        assertEquals("空板",copies.getJSONObject(1).title)
        assertNotEquals(board.uid,imported.uid)
        val items=imported.entries
        assertEquals(items[0].uid,items[1].parentId)
        assertEquals(items[1].uid,items[2].parentId)
        assertEquals(c.spot,items[2].spot)
        assertEquals(b.caption,items[1].caption)
        assertTrue(items[2].done)
        assertTrue(items.none { n -> board.entries.any { it.uid==n.uid } })
        assertEquals(before,old.data.toString())
        copies.rows().forEach { old.boards.put(it) }
        Backup.checkBoards(old.boards)
    }

    @Test fun explicitPositionWinsOverAutoLayout() {
        val board=legacy().boards.getJSONObject(0)
        val point=Spot(46f,-58f)
        val n=board.addEntries("自选位置",false,at=point)
        assertEquals(point,n.spot)
        val child=board.addEntries("子项",false,n.uid)
        assertEquals(Spot(304f,-58f),child.spot)
        val sibling=board.addEntries("另一条",false,n.uid)
        assertTrue(sibling.spot.y>child.spot.y)
    }

    @Test fun rawLegacySnapshotCanBeRead() {
        val fromPrivate=legacy().data.toString().byteInputStream()
        assertEquals("旧版",Backup.read(fromPrivate).getJSONObject(0).entries.single().caption)
    }
    @Test fun rejectInvalidWithoutMutatingCurrentBook() {
        val old=legacy()
        val before=old.data.toString()
        fun reject(change:(JSONObject)->Unit) {
            val parsed=JSONObject(String(Backup.encode(old)))
            change(parsed.getJSONArray("boards").getJSONObject(0))
            assertThrows(Exception::class.java) { Backup.read(parsed.toString().byteInputStream()) }
        }
        reject { it.entries[0].put("parent","missing") }
        reject { it.entries[0].put("parent",it.entries[0].uid) }
        reject { it.entries[0].put("done",true) }
        reject { it.entries[0].put("text"," ") }
        reject { it.entries[0].put("id",it.uid) }
        reject { it.entries[0].put("top",2) }
        reject { it.put("rev",0) }
        reject { val n=it.addEntries("子",false,it.entries[0].uid); it.entries[0].put("parent",n.uid) }
        for(s in listOf("invalid","[]","{","[".repeat(6000),String(Backup.encode(old))+"{}"))
            assertThrows(Exception::class.java) { Backup.read(s.byteInputStream()) }
        assertEquals(before,old.data.toString())
    }
}
