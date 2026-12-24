package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class BoardBindingTest {
    @get:Rule val temp=TemporaryFolder()
    private val ticket=DeviceTicket("1".repeat(16),"a".repeat(32),"lan","192.168.1.9")
    private val target=BoardTarget(ticket.tag,"mac","permit")
    private val book=Book()
    private val phone=book.boards.getJSONObject(0)
    private val files by lazy { DeviceFiles(temp.newFolder(),{ error("no images") },{ error("no images") }) }
    private val offer=JSONObject("""{"id":"mac","name":"同名","grant":"permit","accepted":false,"available":true,"ack":0,"seq":0}""")
    private val peer=ticket.endpoint().put("links",JSONObject()).put("offers",JSONArray().put(offer))
    private val calls=mutableListOf<String>()
    private var head=2
    private var doc=false
    private var hasMacContent=false
    private val server=DeviceApi { q->
        val op=q.getString("op")
        calls.add(op)
        if(op!="hello") {
            assertEquals("mac",q.getString("board"))
            assertEquals("permit",q.getString("grant"))
        }
        when(op) {
            "hello"->deviceRequest("hello").put("boards",JSONArray().put(offer.copyJson()))
            "accept"->{offer.put("accepted",true); JSONObject().put("head",head)}
            "pull"->{
                val rows=JSONArray()
                if(q.getLong("after")<head) {
                    if(doc)rows.put(row("document","mac",head,JSONObject("""{"name":"正文","text":"# 标题"}""")))
                    else {
                        if(!hasMacContent)rows.put(row("board","mac",head,JSONObject("""{"name":"同名","order":[]}""")))
                        else {
                        if(q.getLong("after")==0L)rows.put(row("board","mac",1,JSONObject("""{"name":"同名","order":["a"]}""")))
                        rows.put(row("node","a",head,JSONObject("""{"title":"同一标题","x":40,"y":80,"w":300,"check":false,"done":false}""")))
                        }
                    }
                }
                JSONObject().put("cursor",head).put("head",head).put("rows",rows)
            }
            else->error("unexpected $op")
        }
    }
    private fun row(kind:String,id:String,rev:Int,d:JSONObject)=JSONObject()
        .put("kind",kind).put("id",id).put("rev",rev).put("deleted",false).put("data",d)
    private fun preview()=target.preview(phone.copyJson(),phone.toString(),target.parked(peer,phone.uid)?.copyJson(),files,server)
    init {
        phone.put("title","手机本子")
        phone.addEntries("同一标题",false,at=Spot(40f,80f))
        book.devices.put(ticket.tag,peer)
    }
    @Test fun previewNeverPublishesOrMutatesThePhone() {
        hasMacContent=true
        val before=phone.toString()
        val plan=preview()
        assertEquals(listOf("hello","accept","pull"),calls)
        assertEquals(before,phone.toString())
        assertEquals(1,book.boards.length())
        assertNull(book.activeLink(phone.uid))
        assertEquals("手机本子",plan.result.title)
        assertEquals("同名",plan.mac.title)
        assertTrue(plan.bothFull)
        assertFalse(plan.snapshot.has("flight"))
        assertThrows(DeviceError::class.java) { plan.verify(server) }
        assertThrows(DeviceError::class.java) { plan.install(book) }
        assertEquals(before,phone.toString())
        assertNull(book.activeLink(phone.uid))
        assertTrue(calls.none { it=="push" || it=="ack" })
    }
    @Test fun emptyPhoneReceivesWithoutSendingItsOwnCopy() {
        phone.put("items",JSONArray())
        hasMacContent=true
        val plan=preview()
        assertFalse(plan.bothFull)
        plan.verify(server)
        plan.install(book)
        assertEquals("同一标题",book.localBoard(phone.uid)!!.entries.single().caption)
        assertFalse(book.activeLink(phone.uid)!!.has("flight"))
        assertEquals(1,book.boards.length())
    }
    @Test fun bindKeepsOriginalLocalIdAndOnlySendsLocalAdditions() {
        val parent=phone.entries.single()
        val child=phone.addEntries("子记录",true,parent.uid,Spot(300f,100f))
        val plan=preview()
        plan.verify(server)
        plan.install(book)
        val link=book.activeLink(phone.uid)!!
        assertEquals(target,book.targetFor(phone.uid))
        assertEquals(1,book.boards.length())
        assertEquals(2,book.localBoard(phone.uid)!!.entries.size)
        val changes=DeviceProjection(link,files,server).changes(plan.result)
        assertEquals(3,changes.size)
        assertTrue(changes.none { it.uid=="a" || it.optBoolean("delete") || it.getLong("base")!=0L })
        val edge=changes.single { it.getString("kind")=="edge" }.getJSONObject("set")
        val mapping=link.getJSONObject("ids")
        assertEquals(parent.uid,mapping.getString(edge.getString("from")))
        assertEquals(child.uid,mapping.getString(edge.getString("to")))
        assertEquals(0,book.batch("legacy").length())
        assertEquals(target,Book(book.data.copyJson()).targetFor(phone.uid))
        assertThrows(DeviceError::class.java) { plan.install(book) }
    }
    @Test fun staleMacOrLocalPreviewCannotCommit() {
        val plan=preview()
        head++
        assertThrows(DeviceError::class.java) { plan.verify(server) }
        head--
        offer.put("grant","replacement")
        assertThrows(DeviceError::class.java) { plan.verify(server) }
        offer.put("grant","permit")
        phone.addEntries("后来修改",false)
        assertThrows(DeviceError::class.java) { plan.install(book) }
        assertNull(book.targetFor(phone.uid))
        assertEquals(2,phone.entries.size)
        assertTrue(calls.none { it=="push" || it=="ack" })
    }
    @Test fun unbindKeepsBothSidesAndRebindResumesWithoutAppendingTwice() {
        val plan=preview()
        plan.install(book)
        val b=book.localBoard(phone.uid)!!
        val before=b.toString()
        val state=book.activeLink(b.uid)!!
        state.put("seq",3).put("cursor",2)
        target.park(peer,phone.uid)
        assertEquals(before,b.toString())
        assertNull(book.targetFor(b.uid))
        assertEquals(0,book.batch("old").length())
        offer.put("seq",3).put("ack",2)
        b.entries.last().put("text","断开后的手机修改").bump()
        val resume=target.preview(b.copyJson(),b.toString(),target.parked(peer,b.uid)?.copyJson(),files,server)
        assertTrue(resume.resume)
        resume.verify(server)
        resume.install(book)
        val live=book.activeLink(b.uid)!!
        assertEquals(3L,live.getLong("seq"))
        assertEquals(1,book.localBoard(b.uid)!!.entries.size)
        assertEquals("断开后的手机修改",book.localBoard(b.uid)!!.entries.last().caption)
        assertEquals(state.getJSONObject("ids").toString(),live.getJSONObject("ids").toString())
        assertNull(target.parked(peer,b.uid))
    }
    @Test fun noRelinkingAnOccupiedTargetOrASourceWithAnEditingDraft() {
        val b=sheet("手机本子")
        book.boards.put(b)
        book.keepDraft(SavedDraft(phone.uid,Draft(id=phone.entries.single().uid),"未保存"))
        assertThrows(DeviceError::class.java) { book.requireFree(phone.uid,target) }
        book.forgetDraft(phone.entries.single().uid)
        preview().install(book)
        assertThrows(DeviceError::class.java) { book.requireFree(b.uid,target) }
        val other=target.copy(remote="mac2")
        peer.array("offers").put(offer.copyJson().put("id","mac2"))
        assertThrows(DeviceError::class.java) { book.requireFree(phone.uid,other) }
        assertEquals(target,book.targetFor(phone.uid))
    }
    @Test fun cannotMergeDocumentOrChangedGrant() {
        doc=true
        assertThrows(DeviceError::class.java) { preview() }
        doc=false
        offer.put("grant","other")
        assertThrows(DeviceError::class.java) { preview() }
        assertNull(book.targetFor(phone.uid))
        assertEquals(1,phone.entries.size)
    }
    @Test fun photosListsAndMarkdownHaveIndependentStablePatches() {
        val payload="image".toByteArray()
        val hash=PhotoArchive.hash(payload)
        val mock=DeviceFiles(temp.newFolder(),{ error("unexpected picture") },{ payload })
        val n=phone.entries.first()
        n.put("photo",hash).put("documents",JSONArray().put(JSONObject().put("title","笔记").put("text","# 原文")))
        val list=phone.addEntries("清单",false)
        list.put("checklist",listOf(LineItem(id="a1",body="买书")).listData())
        val plan=target.preview(phone.copyJson(),phone.toString(),null,mock,server)
        plan.install(book)
        val changed=DeviceProjection(plan.snapshot,mock,server).changes(plan.result).map { it.getJSONObject("set") }
        val docs=changed.single { it.has("docs") }.getJSONArray("docs").rows()
        assertEquals(listOf("image","markdown"),docs.map { it.getString("kind") })
        assertEquals(listOf(hash,PhotoArchive.hash("# 原文".toByteArray())),docs.map { it.getString("sha256") })
        assertEquals("a1",changed.single { it.has("checklist") }.getJSONObject("checklist").getJSONArray("rows").getJSONObject(0).uid)
    }
    @Test fun historyNeedsSavedLedgerAndFreshBindingFreezesOnlyNewObjects() {
        offer.put("seq",1)
        assertThrows(DeviceError::class.java) { preview() }
        offer.put("seq",0).put("ack",1)
        assertThrows(DeviceError::class.java) { preview() }
        offer.put("ack",0)
        val saved=phone.toString()
        val plan=preview()
        plan.install(book)
        val original=book.bin.rows().single().getJSONObject("board")
        assertNotEquals(original.uid,phone.uid)
        assertEquals(JSONObject(saved).entries.single().caption,original.entries.single().caption)
        assertNotEquals(phone.entries.single().uid,original.entries.single().uid)
        val restored=Book(JSONObject(book.data.toString()))
        val change=restored.activeLink(phone.uid)!!.getJSONObject("flight").getJSONArray("batches")
            .getJSONArray(0).rows().single()
        assertEquals("node",change.getString("kind"))
        assertEquals(0L,change.getLong("base"))
        assertFalse(change.has("delete"))
        assertNotEquals("a",change.uid)
    }
    @Test fun keepAutomaticLayoutAfterEchoButRespectManualPositions() {
        val mobile=phone.entries.single()
        val plan=preview()
        val echo=plan.result.copyJson()
        for(n in echo.entries)n.put("pinned",true)
        echo.restoreFlow(plan.result)
        val moved=echo.entries.single { it.uid==mobile.uid }
        assertFalse(moved.optBoolean("pinned"))
        assertTrue(echo.entries.size==1)
        moved.move(Spot(400f,500f))
        moved.put("pinned",true)
        echo.restoreFlow(plan.result)
        assertTrue(moved.optBoolean("pinned"))
    }
}
