package ink.pocket.notes

import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.BarcodeFormat
import org.junit.Test
import org.junit.Assert.*
import org.json.JSONObject
import java.net.Socket
import java.util.concurrent.TimeUnit

class PocketTest {
    @Test fun receipts() {
        val book=Book()
        val b=book.boards.getJSONObject(0)
        val item=note("一",true,24)
        b.getJSONArray("items").put(item)
        val sent=book.batch("a")
        item.bump()
        book.accept("a",sent)
        assertEquals(1,book.batch("a").length())
        book.accept("a",book.batch("a"))
        assertEquals(0,book.batch("a").length())
        assertEquals(1,book.batch("b").length())
        b.bump()
        assertEquals(0,book.batch("a").getJSONObject(0).getJSONArray("items").length())
    }
    @Test fun splits() {
        val book=Book()
        repeat(260){book.boards.put(sheet("空"))}
        val first=book.batch("a")
        assertEquals(256,first.length())
        book.accept("a",first)
        assertEquals(5,book.batch("a").length())
    }
    @Test(timeout=20000) fun rustExchange() {
        val native=System.getenv("POCKET_DESKTOP_TEST_BIN")
        val suffix=if(System.getProperty("os.name","").orEmpty().startsWith("Windows")) ".exe" else ""
        val cmd:List<String> = if(native==null) listOf(java.io.File("../interop/target/debug/exchange-test$suffix").absolutePath)
            else listOf(native,"--exact","pocket::phone_roundtrip","--nocapture")
        val process=ProcessBuilder(cmd).redirectError(ProcessBuilder.Redirect.INHERIT).start()
        try {
            val reader=process.inputStream.bufferedReader()
            for(done in listOf(false,true)) {
                val raw=generateSequence { reader.readLine() }.first { it.contains("QR:") }.substringAfter("QR:")
                val qr=QRCodeWriter().encode(raw,BarcodeFormat.QR_CODE,512,512)
                val frame=ByteArray(528*512){ i->if(i%528<512 && qr[i%528,i/528]) 0 else -1 }
                val ticket=Ticket(decode(frame,512,512,528))
                val host=if(ticket.transport=="tailscale")"100.91.2.3" else "10.0.2.2"
                assertEquals(host,ticket.host)
                if(native!=null && !System.getenv("POCKET_TEST_TRANSPORT").isNullOrBlank()) {
                    assertEquals(System.getenv("POCKET_TEST_TRANSPORT"),ticket.transport)
                    assertTrue(ticket.acceptsLists)
                }
                assertThrows(IllegalArgumentException::class.java) { Ticket(raw.replace(host,"203.0.113.9")) }
                assertTrue(ticket.acceptsImages)
                assertFalse(Ticket(JSONObject(raw).apply { remove("images") }.toString()).acceptsImages)
                val book=Book()
                val board=book.boards.getJSONObject(0)
                val png=if(done) byteArrayOf(1,2,3) else System.getenv("POCKET_TEST_PNG")?.let { java.io.File(it).readBytes() }
                    ?: java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
                board.addEntries("联调",true,photo=PhotoArchive.hash(png)).put("done",done)
                board.addEntries("",false,photo=PhotoArchive.hash(png))
                if(ticket.acceptsLists) board.addEntries("采购",false).put("checklist",
                    listOf(LineItem(body="买花",done=true)).listData())
                val batch=book.batch(ticket.scope,ticket.acceptsLists){png}
                val ok=Socket("127.0.0.1",ticket.port).use { ticket.exchange(JSONObject().put("boards",batch).toString(),it) }
                assertEquals(!done,ok)
                if(ok) book.accept(ticket.scope,batch)
                assertEquals(if(!done)0 else if(ticket.acceptsLists)3 else 2,book.pending(ticket.scope).size)
            }
            assertTrue(process.waitFor(5,TimeUnit.SECONDS))
            assertEquals(0,process.exitValue())
        } finally { process.destroy() }
    }
}
