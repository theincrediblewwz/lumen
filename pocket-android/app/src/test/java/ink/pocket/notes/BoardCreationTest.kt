package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.EOFException

class BoardCreationTest {
    private val ticket=DeviceTicket("0".repeat(16),"b".repeat(32),"lan","10.0.2.2")
    private val site=CreationSite(ticket.tag,"a".repeat(32),"随记")
    private val permission=JSONObject().put("target",site.target).put("name",site.project)
    private val book=Book()
    private val src=book.boards.getJSONObject(0).put("title"," 周末 ")
    private val peer=ticket.endpoint().put("links",JSONObject()).put("creation",permission)
    private val offer=JSONObject("""{"id":"b_1","name":"周末","grant":"p1","available":true,"seq":0,"ack":0,"accepted":false}""")
        .put("localId",src.uid)
    private val target=BoardTarget(ticket.tag,"b_1","p1")
    private fun hello()=deviceRequest("hello").put("caps",JSONArray(capabilities+"create_board"))
        .put("creation",permission).put("boards",JSONArray())
    private val noWrites=DeviceApi { error("unexpected call") }

    init { book.devices.put(ticket.tag,peer);src.addEntries("仅本地",false) }

    @Test fun explicitPermissionRequiredAndOldHelloStillWorks() {
        val old=deviceRequest("hello").put("boards",JSONArray()).put("creation",permission)
        val server=DeviceApi {old}
        assertNull(server.greeting().authorizedSite())
        assertTrue(server.hello().isEmpty())
        assertNull(hello().put("creation",JSONObject.NULL).authorizedSite())
        assertNull(hello().put("creation",JSONObject("""{"target":"path/1","name":"Test"}""")).authorizedSite())
        assertEquals(site.target,hello().authorizedSite()!!.getString("target"))
        assertEquals(6,deviceRequest("create_board").getJSONArray("caps").length())
    }
    @Test fun lostReplyColdStartRecoversByOriginalIdEvenAfterRenameAndTargetChange() {
        val intent=book.requireCreation(site,src.uid)
        peer.obj("intents").put(src.uid,intent)
        val api=DeviceApi { req->
            assertEquals(setOf("v","op","caps","localId","name","target"),req.keys().asSequence().toSet())
            assertEquals("周末",req.getString("name"))
            assertEquals(src.uid,req.getString("localId"))
            assertEquals("create_board",req.getString("op"))
            throw EOFException()
        }
        assertThrows(EOFException::class.java) { api.resolveCreation(intent,hello()) }
        src.put("title","已改名")
        peer.remove("creation")
        val other=Book(JSONObject(book.data.toString()))
        val pending=other.requireCreation(site,src.uid)
        assertEquals("周末",pending.getString("name"))
        assertEquals(64,pending.getString("source").length)
        val changed=hello().put("boards",JSONArray().put(offer)).put("creation",JSONObject.NULL)
        assertEquals(target,noWrites.resolveCreation(pending,changed))
        assertEquals("已改名",other.localBoard(src.uid)!!.title)
        assertNull(other.targetFor(src.uid))
    }
    @Test fun sameIdRetryAndCreatedFalseAreSuccessful() {
        val intent=site.intent(src)
        val api=DeviceApi { request->
            assertEquals(ticket.id,intent.getString("device"))
            assertEquals(ticket.scope,intent.getString("scope"))
            assertEquals(intent.getString("localId"),request.getString("localId"))
            JSONObject().put("created",false).put("head",432).put("board",offer)
        }
        assertEquals(target,api.resolveCreation(intent,hello()))
        assertFalse(intent.has("cursor"))
        assertFalse(intent.has("grant"))
    }
    @Test fun lostPermissionOrMismatchedReceiptNeverSelectAnotherBoard() {
        val intent=site.intent(src)
        assertThrows(DeviceError::class.java) { noWrites.resolveCreation(intent,hello().put("creation",JSONObject.NULL)) }
        assertThrows(DeviceError::class.java) { intent.createdTarget(offer.copyJson().put("localId","other")) }
        assertThrows(DeviceError::class.java) { intent.createdTarget(offer.copyJson().put("available",false)) }
        intent.put("board","b_1").put("grant","p1")
        assertThrows(DeviceError::class.java) { noWrites.resolveCreation(intent,hello()) }
        assertThrows(DeviceError::class.java) { intent.createdTarget(offer.copyJson().put("grant","new")) }
    }
    @Test fun invalidNamePausedDraftOrBoundCannotCreate() {
        src.put("title","👑".repeat(120))
        assertEquals(src.title,site.intent(src).getString("name"))
        src.put("title","x".repeat(121))
        assertThrows(DeviceError::class.java) { book.requireCreation(site,src.uid) }
        src.put("title","a\nb")
        assertThrows(DeviceError::class.java) { book.requireCreation(site,src.uid) }
        src.put("title","ok")
        peer.put("paused",true)
        assertThrows(DeviceError::class.java) { book.requireCreation(site,src.uid) }
        peer.remove("paused")
        book.keepDraft(SavedDraft(src.uid,Draft(),"未提交"))
        assertThrows(DeviceError::class.java) { book.requireCreation(site,src.uid) }
        book.data.remove("drafts")
        peer.obj("links").put(offer.uid,newReplica(offer).put("local",src.uid))
        assertThrows(DeviceError::class.java) { book.requireCreation(site,src.uid) }
    }
    @Test fun distinctSameNameBoardsKeepTheirLabelWhenReordered() {
        val a=offer.copyJson().put("id","first00000")
        val b=offer.copyJson().put("id","other00000")
        peer.put("offers",JSONArray().put(a).put(b))
        val label=peer.boardLabel(a)
        assertNotEquals(label,peer.boardLabel(b))
        peer.put("offers",JSONArray().put(b).put(a))
        assertEquals(label,peer.boardLabel(a))
    }
}
