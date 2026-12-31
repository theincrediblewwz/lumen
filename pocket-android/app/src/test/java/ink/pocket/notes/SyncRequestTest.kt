package ink.pocket.notes

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.EOFException

class SyncRequestTest {
    private val link=JSONObject("""{"board":"b","grant":"g","base":{},"cursor":8}""")
    private val events=JSONArray()
    private val hello=deviceRequest("hello").put("caps",JSONArray(capabilities+REQUEST_CAP)).put("syncRequests",events)
    private val legacy=deviceRequest("hello")
    private val calls=mutableListOf<String>()
    private var head=8L
    private val api=DeviceApi { q->
        val op=q.getString("op")
        calls.add(op)
        assertEquals("b",q.getString("board"))
        assertEquals("g",q.getString("grant"))
        if(op=="pull") {
            assertEquals(8L,q.getLong("after"))
            JSONObject().put("head",head)
        } else {
            val r=when(op) {
                "request_sync"->request("phone").also { events.put(it) }
                "answer_sync"->events.getJSONObject(0).put("state",if(q.getBoolean("accept"))"approved" else "declined")
                "finish_sync"->events.getJSONObject(0).put("state","done")
                else->error(op)
            }
            assertEquals(r.getString("id"),q.getString("requestId"))
            JSONObject().put("request",r)
        }
    }
    private fun request(from:String="mac")=JSONObject().put("board","b").put("grant","g").put("id","req1")
        .put("from",from).put("state","pending").put("expires",300)
    private fun step(t:Long=100)=SyncGate(link,api,t).ready(hello,true,true)

    @Test fun requestsAreOptionalForExistingMacs() {
        val server=DeviceApi { q->
            assertEquals(REQUEST_CAP,q.getJSONArray("features").getString(0))
            assertEquals(6,q.getJSONArray("caps").length())
            deviceRequest("hello").put("boards",JSONArray())
        }
        assertFalse(server.greeting().supportsRequests())
    }
    @Test fun waitTimeoutDoesNotAuthorizeAnything() {
        assertFalse(step())
        assertFalse(SyncGate(link,api,100).ready(legacy,false,false))
        assertTrue(calls.isEmpty())
        assertFalse(SyncGate(link,api,100).ready(legacy,false,true))
        assertEquals(listOf("pull"),calls)
        assertFalse(link.needsAnswer)
    }
    @Test fun legacyNotifiesOnlyForNewChangesAndNeverPushesOrAcknowledges() {
        val gate=SyncGate(link,api,100)
        link.put("laterHead",9)
        head=9
        assertFalse(gate.ready(legacy,false,true))
        assertFalse(link.needsAnswer)
        head=10
        assertFalse(gate.ready(legacy,false,true))
        assertTrue(link.needsAnswer)
        assertFalse(gate.ready(legacy,false,true))
        assertEquals(listOf("pull","pull"),calls)
        link.beginTransfer("direct","direct",150)
        assertTrue(gate.ready(legacy,false,true))
        gate.markCommitted()
        gate.finish()
        assertFalse(link.has("transfer"))
        assertFalse(link.has("laterHead"))
    }
    @Test fun incomingWaitsForHumanAndOnlyRunsOnce() {
        events.put(request())
        repeat(3) { assertFalse(step()) }
        assertTrue(link.needsAnswer)
        assertTrue(calls.isEmpty())
        link.getJSONObject("transfer").put("phase","yes")
        assertTrue(step())
        assertEquals(listOf("answer_sync"),calls)
        val gate=SyncGate(link,api,100)
        gate.markCommitted()
        val reload=link.copyJson()
        assertFalse(SyncGate(reload,api,100).ready(hello,true,true))
        SyncGate(reload,api,100).finish()
        assertFalse(SyncGate(reload,api,100).ready(hello,true,true))
        assertFalse(reload.needsAnswer)
        assertEquals(listOf("answer_sync","finish_sync"),calls)
    }
    @Test fun wrongGrantExpiredAndUnsolicitedApprovalIgnored() {
        events.put(request().put("grant","another"))
        events.put(request().put("board","other"))
        events.put(request().put("expires",100))
        events.put(request().put("state","approved"))
        assertFalse(step())
        assertFalse(link.needsAnswer)
        assertTrue(calls.isEmpty())
    }
    @Test fun declineDoesNotSync() {
        events.put(request())
        assertFalse(step())
        link.getJSONObject("transfer").put("phase","no")
        assertFalse(step())
        assertEquals("已拒绝",link.optString("outcome"))
        assertFalse(step())
        assertEquals(listOf("answer_sync"),calls)
    }
    @Test fun outgoingCannotRunUntilMatchingApproval() {
        link.beginTransfer("send","req1",250)
        repeat(3) { assertFalse(step()) }
        assertEquals("waiting",link.phase)
        assertEquals(listOf("request_sync"),calls)
        events.getJSONObject(0).put("state","approved")
        assertTrue(step())
        assertEquals("approved",link.phase)
        assertFalse(step(301))
        assertTrue(link.phase.isEmpty())
    }
    @Test fun coldStartAfterLostReceiptNeverPostsTwice() {
        link.beginTransfer("send","req1",200)
        val failed=DeviceApi { api.call(it);throw EOFException() }
        assertThrows(EOFException::class.java) { SyncGate(link,failed,100).ready(hello,true,true) }
        val reload=link.copyJson()
        assertFalse(SyncGate(reload,api,101).ready(hello,true,true))
        assertEquals("waiting",reload.phase)
        assertEquals(listOf("request_sync"),calls)
    }
    @Test fun noDowngradeWhenApprovalCapabilityVanishes() {
        link.beginTransfer("send","req1",200)
        assertFalse(SyncGate(link,api,100).ready(legacy,true,true))
        link.beginTransfer("direct","req1",200)
        assertFalse(SyncGate(link,api,100).ready(hello,true,true))
        assertTrue(calls.isEmpty())
    }
}
