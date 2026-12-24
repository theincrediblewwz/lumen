package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class NodeTest {
    @Test fun widthMovesInWorldUnitsAndIsBounded() {
        assertEquals(330,resizeWidth(250,1,1,160f,-30f,2f))
        assertEquals(330,resizeWidth(250,-1,-1,-160f,300f,2f))
        assertEquals(330,resizeWidth(250,0,1,0f,-160f,2f))
        assertEquals(170,resizeWidth(250,0,-1,0f,-160f,2f))
        assertEquals(WIDTH_MIN,resizeWidth(250,-1,0,1200f,0f,2f))
        assertEquals(WIDTH_MAX,resizeWidth(250,1,0,900f,0f,.4f))
    }
    @Test fun completeListCopyKeepsOriginalNotation() {
        val n=note("**读书会**",false,0)
        n.put("checklist",listOf(LineItem(time="08:30",body="书店",note="二楼",done=true),
            LineItem(body="带上公式 "+'$'+"x^2"+'$')).listData())
        assertEquals("**读书会**\n- [x] 08:30  书店  二楼\n- [ ] 带上公式 "+'$'+"x^2"+'$',n.copyContent())
        assertEquals("☐ 原样",note("☐ 原样",false,0).copyContent())
    }
    private val style=NodeLook("serif",24,"#fff0c9","回顾","#345aaa",14)
    @Test fun localBackupKeepsGeometryAndLabelAcrossNewIds() {
        val book=Book()
        val record=book.boards.getJSONObject(0).addEntries("**书店**",true)
        style.applyTo(record)
        record.put("w",451).put("pinned",true)
        val bytes=Backup.encode(book)
        assertEquals("ink.pocket.notes/4",JSONObject(String(bytes)).getString("format"))
        val copy=Backup.copies(Backup.read(bytes.inputStream())).getJSONObject(0).entries.first()
        assertNotEquals(record.uid,copy.uid)
        assertEquals(style,copy.look())
        assertEquals(451,copy.manualWidth)
        assertTrue(copy.getBoolean("pinned"))
        assertTrue(copy.task)
        assertEquals(record.caption,copy.caption)
    }
    @Test fun legacyReceiptDoesNotDiscardPendingStyles() {
        val book=Book()
        val entry=book.boards.getJSONObject(0).addEntries("笔记",false)
        style.applyTo(entry)
        entry.put("w",270)
        val first=book.batch("a")
        assertFalse(first.getJSONObject(0).entries.first().styled)
        book.accept("a",first)
        assertTrue(book.pending("a").isEmpty())
        assertEquals(1,book.pending("a",true).size)
        val next=book.batch("a",false,true,null)
        assertEquals(style,next.getJSONObject(0).entries.single().look())
        book.accept("a",next)
        assertTrue(book.pending("a",true).isEmpty())
        assertEquals(0,book.batch("a",true,true,null).length())
        assertEquals(1,book.pending("another",true).size)
    }
    @Test fun inheritsMacFontsAndLimitsUnicodeLabels() {
        val n=note("abc",false,0)
        val base=JSONObject().put("fontFamily","mono").put("fontSize",26)
        assertEquals(NodeLook("mono",26),n.look(base))
        NodeLook(label="🌿".repeat(70)).applyTo(n)
        assertEquals("🌿".repeat(60),n.look().label)
        n.put("w",99999)
        assertThrows(IllegalArgumentException::class.java) { n.verifyExtras() }
    }

    private val png="image content".toByteArray()
    private val hash=PhotoArchive.hash(png)
    private val path="docs/asset_"+hash+".png"
    private fun pack(bad:Boolean=false,extra:String?=null):ByteArray {
        val meta=JSONObject().put("schema","lumen-document/v1").put("images",JSONObject()
            .put("images/image.png",JSONObject().put("path",path).put("sha256",hash).put("size",png.size)))
        val doc="<!-- lumen-document/v1\n"+meta+"\n-->\n\n![贴图](images/image.png)\n"
        val a=JSONObject().put("id","a").put("title","## 定积分").put("x",13).put("y",10).put("w",431)
            .put("docs",JSONArray().put(JSONObject().put("path","docs/ref.md").put("title","附件"))
                .put(JSONObject().put("path","docs/text.md").put("title","原文")))
        style.applyTo(a)
        val b=JSONObject().put("id","b").put("title","☑ 完成").put("pocketId","source").put("pocketText","☑ 完成")
            .put("x",31).put("y",10).put("w",230)
        val board=JSONObject().put("name","测试").put("nodes",JSONArray().put(a).put(b))
            .put("edges",JSONArray().put(JSONObject().put("from","a").put("to","b").put("directed",true)))
        val files=linkedMapOf("board.json" to board.toString().toByteArray(),"docs/ref.md" to doc.toByteArray(),
            "docs/text.md" to "**正文**".toByteArray(),path to png,"knowledge.json" to "[]".toByteArray())
        if(extra!=null) files[extra]=png
        val sums=JSONObject()
        for((key,bytes) in files) sums.put(key,PhotoArchive.hash(bytes))
        if(bad)sums.put(path,"0".repeat(64))
        files["lumen.package.json"]=JSONObject().put("files",sums).put("schema","lumen.board-package/v1").toString().toByteArray()
        val bytes=ByteArrayOutputStream()
        ZipOutputStream(bytes).use { z->
            for((key,data) in files) { z.putNextEntry(ZipEntry(key));z.write(data);z.closeEntry() }
        }
        return bytes.toByteArray()
    }
    private fun unpack(bytes:ByteArray):JSONArray {
        val dir=Files.createTempDirectory("board-import").toFile()
        try {
            return Backup.copies(PhotoArchive.read(bytes.inputStream(),{z,e->
                MacPackage.read(z,e,dir) { f->PhotoArchive.hash(f.readBytes()) }
            }) { _,_-> fail() })
        } finally { assertTrue(dir.list().orEmpty().isEmpty());dir.delete() }
    }
    @Test fun macTitlesAttachmentsTasksAndDirectedEdges() {
        val items=unpack(pack()).getJSONObject(0).entries
        assertEquals("## 定积分",items[0].caption)
        assertEquals("## 定积分\n**正文**",items[0].copyContent())
        assertEquals(431,items[0].manualWidth)
        assertEquals(style,items[0].look())
        assertEquals(hash,items[0].photo)
        assertTrue(items[1].task && items[1].done)
        assertEquals(items[0].uid,items[1].parentId)
    }
    @Test fun badPackageHasNoOutput() {
        for(bytes in listOf(pack(true),pack(extra="../board.json"),pack(extra="docs/../side.md")))
            assertThrows(IllegalArgumentException::class.java) { unpack(bytes) }
    }
    @Test fun allPhotoKeysSurviveBackupAndTrash() {
        val book=Book()
        val b=book.boards.getJSONObject(0)
        val first=book.boards.getJSONObject(0).addEntries("图片",false,photo=hash)
        val other=PhotoArchive.hash("two".toByteArray())
        first.put("morePhotos",JSONArray().put(other))
        assertEquals(setOf(hash,other),book.boards.photos())
        val copied=Backup.copies(Backup.read(Backup.encode(book,true).inputStream(),true))
        assertEquals(book.boards.photos(),copied.photos())
        book.recycle(b,first,false)
        assertEquals(setOf(hash,other),book.allPhotos())
    }
}
