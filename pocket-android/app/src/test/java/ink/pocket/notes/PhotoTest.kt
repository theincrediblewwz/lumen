package ink.pocket.notes

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class PhotoTest {
    private val book=Book()
    private val board=book.boards.getJSONObject(0)
    private val data=byteArrayOf(1,2,3,4)
    private val key=PhotoArchive.hash(data)

    @Test fun deleteOnePromotesAndRestoreRelinks() {
        val a=board.addEntries("A",false)
        val b=board.addEntries("B",true,a.uid)
        val c=board.addEntries("C",false,b.uid,Spot(120f,240f),key)
        val before=board.entries.map { it.uid }
        val group=book.recycle(board,b,false)
        assertEquals(a.uid,c.parentId)
        assertEquals(listOf(b.uid),group.binRows.map { it.uid })
        book.restoreGroup(group)
        assertEquals(b.uid,c.parentId)
        assertEquals(before,board.entries.map { it.uid })
        assertEquals(Spot(120f,240f),c.spot)
        Backup.checkBoards(book.boards)
    }

    @Test fun trashNeverSyncsOrExportsAndRestoresEvenIfParentGone() {
        val a=board.addEntries("A",false)
        val b=board.addEntries("",true,a.uid,photo=key)
        board.addEntries("C",false,b.uid)
        val group=book.recycle(board,b,true)
        assertEquals(2,group.binRows.size)
        assertEquals(listOf(a.uid),book.pending("m").map { it.uid })
        assertTrue(book.boards.photos().isEmpty())
        assertTrue(key in book.allPhotos())
        assertFalse(String(Backup.encode(book)).contains(key))
        book.recycle(board,a,false)
        book.restoreGroup(group)
        assertEquals("",b.parentId)
        Backup.checkBoards(book.boards)
    }

    @Test fun recycleLastBoardThenRecoverAndPurgeShared() {
        val item=board.addEntries("",false,photo=key)
        board.addEntries("图文",true,photo=key)
        book.accept("m",book.batch("m"){data})
        val record=book.recycle(board,item,false)
        val group=book.recycleBoard(0)
        assertNotEquals(board.uid,book.boards.getJSONObject(0).uid)
        assertEquals(1,book.boards.length())
        assertEquals(0,book.restoreGroup(group))
        assertSame(board,book.boards.getJSONObject(0))
        book.purge(record)
        assertTrue(key in book.allPhotos())
        book.purge(book.recycleBoard(0))
        assertFalse(key in book.allPhotos())
        assertEquals(0,book.data.getJSONObject("ack").getJSONObject("m").length())
        assertEquals(0,book.bin.length())
    }

    @Test fun imageBackupIsCompleteAndDuplicatesAreIndependent() {
        val root=board.addEntries("",false,photo=key)
        board.addEntries("看图\n复习",true,root.uid,photo=key)
        val out=ByteArrayOutputStream()
        PhotoArchive.write(book,out) { data }
        var count=0
        val rows=PhotoArchive.read(out.toByteArray().inputStream()) { id,value ->
            assertEquals(key,id); assertArrayEquals(data,value); count++
        }
        assertEquals(1,count)
        val entries=Backup.copies(rows).getJSONObject(0).entries
        assertEquals(2,entries.size)
        assertNotEquals(root.uid,entries[0].uid)
        assertEquals(entries[0].uid,entries[1].parentId)
        assertEquals(key,entries[1].photo)
        assertEquals("看图\n复习",entries[1].caption)
        assertTrue(entries[1].task)
    }

    @Test fun rejectDamagedOrUnexpectedPhotosAndNakedManifest() {
        board.addEntries("",false,photo=key)
        val manifest=Backup.encode(book,true)
        fun read(name:String?) {
            val out=ByteArrayOutputStream()
            ZipOutputStream(out).use { zip->
                zip.putNextEntry(ZipEntry("notes.json"))
                zip.write(manifest)
                if(name!=null) {
                    zip.putNextEntry(ZipEntry(name))
                    zip.write(byteArrayOf(5,6,7,8))
                }
            }
            PhotoArchive.read(out.toByteArray().inputStream()) { _,_->fail("must reject before staging") }
        }
        for(name in listOf(null,"photos/$key","../x","photos/../$key")) {
            assertThrows(IllegalArgumentException::class.java) { read(name) }
        }
        assertThrows(IllegalArgumentException::class.java) { Backup.read(manifest.inputStream()) }
        assertThrows(IllegalArgumentException::class.java) { Backup.encode(book) }
    }

    @Test fun plainJsonStillWorksAndLegacyQrCannotAckPhotos() {
        val simple=board.addEntries("原记录",false)
        val plain=ByteArrayOutputStream()
        PhotoArchive.write(book,plain) { error("no photo") }
        assertEquals(simple.uid,PhotoArchive.read(plain.toByteArray().inputStream()){ _,_->fail() }.getJSONObject(0).entries.single().uid)
        val pic=board.addEntries("图文",false,photo=key)
        val legacy=book.batch("m")
        assertEquals(simple.uid,legacy.getJSONObject(0).entries.single().uid)
        book.accept("m",legacy)
        assertEquals(pic.uid,book.pending("m").single().uid)
        assertEquals(0,book.batch("m").length())
        val full=book.batch("m"){data}
        assertEquals("AQIDBA",full.getJSONObject(0).entries.single().getString("image"))
        book.accept("m",full)
        pic.remove("photo")
        pic.put("photoRemoved",true)
        pic.bump()
        assertEquals(0,book.batch("m").length())
        val clear=book.batch("m"){error("detached")}
        assertEquals("",clear.getJSONObject(0).entries.single().getString("image"))
        book.accept("m",clear)
        assertTrue(book.pending("m").isEmpty())
    }

    @Test fun splitImagePacketsWithinWireLimit() {
        val bytes=ByteArray(PhotoArchive.MAX_IMAGE) { it.toByte() }
        val id=PhotoArchive.hash(bytes)
        repeat(2) { board.addEntries("照片 $it",false,photo=id) }
        repeat(2) {
            val batch=book.batch("m"){bytes}
            assertEquals(1,batch.getJSONObject(0).entries.size)
            assertTrue(batch.toString().toByteArray().size+64+28<=4194304)
            book.accept("m",batch)
        }
        assertTrue(book.pending("m").isEmpty())
    }
}
