package ink.pocket.notes

import java.io.IOException
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DeviceTest {
    @get:Rule val temp=TemporaryFolder()
    private val files by lazy { DeviceFiles(temp.newFolder(),{ error("picture") },{ error("photo") }) }
    private val quiet=DeviceApi { error("unexpected request") }
    private fun offer()=JSONObject("""{"id":"b","grant":"g","name":"原白板","available":true,"accepted":true,"ack":0,"seq":0}""")
    private fun board()=JSONObject("""{"name":"原白板","order":["a","b2"]}""")
    private fun node(title:String)=JSONObject("""{"x":-127,"y":40,"w":1680,"check":false,"done":false,"color":"#ffeedf","docs":[]}""")
        .put("title",title)
    private fun row(rev:Int,type:String,id:String,d:JSONObject?)=JSONObject()
        .put("rev",rev).put("kind",type).put("id",id).put("deleted",d==null).put("data",d ?: JSONObject.NULL)
    private fun page(head:Int,cursor:Int,vararg rows:JSONObject)=JSONObject()
        .put("head",head).put("cursor",cursor).put("rows",JSONArray(rows.toList()))
    private fun replica():Pair<JSONObject,JSONObject> {
        val link=newReplica(offer())
        val remote=DeviceApi { page(3,3,row(1,"board","b",board()),row(2,"node","a",node("甲")),row(3,"node","b2",node("乙"))) }
        val result=DeviceRound(link,files,remote).exchange(offer(),null) { fail() }!!
        return link to result.board
    }
    @Test fun ticketIsScopedToChannelVersionPortAndCapabilities() {
        val t=DeviceTicket("a".repeat(16),"c".repeat(32),"tailscale","100.82.1.20")
        val q=t.endpoint().put("key",newSecret().b64()).put("v","lumen2").put("caps",JSONArray(capabilities))
        assertFalse(DeviceTicket.scan(q.toString(),"tailscale").first.endpoint().has("key"))
        assertThrows(Exception::class.java) { DeviceTicket.scan(q.toString(),"lan") }
        for((key,value) in listOf("host" to "100.128.0.2","host" to "127.0.0.1","host" to "example.org",
            "host" to "010.0.0.1","host" to "8.8.8.8","port" to 80,"key" to "YWJj","v" to "lumen1",
            "caps" to JSONArray(),"scope" to "bad","id" to "bad"))
            assertThrows(Exception::class.java) { DeviceTicket.scan(q.copyJson().put(key,value).toString()) }
        assertTrue(DeviceTicket.scan(q.put("host","192.168.8.4").put("transport","lan").toString(),"lan").first.address.isSiteLocalAddress)
    }
    @Test fun allPagesBeforeCommitAndAck() {
        val op=mutableListOf<String>()
        val data=offer().put("accepted",false)
        val l=newReplica(data)
        val phone=DeviceRound(l,files,DeviceApi { q->
            assertEquals("b",q.getString("board"))
            assertEquals("g",q.getString("grant"))
            op+=q.getString("op")
            when(op.last()) {
                "accept"->JSONObject().put("head",9)
                "ack"->JSONObject().put("ack",q.getLong("cursor"))
                "pull"->if(q.getInt("after")==0) page(9,5,
                    row(1,"edge","e",JSONObject("""{"from":"a","to":"b2","label":"参考","directed":true}""")),
                    row(5,"board","b",board())) else page(9,9,row(6,"node","a",node("原样\n\n# 题")),
                    row(9,"node","b2",node("末尾")))
                else->error("echo")
            }
        })
        val received=phone.exchange(data,null) { fail() }!!.board
        assertEquals(listOf("accept","pull","pull"),op)
        assertEquals(9,l.getInt("cursor"))
        val first=received.entries.first()
        assertEquals(first.uid,received.entries.last().parentId)
        assertEquals(-127f,first.spot.x)
        assertEquals("#ffeedf",first.look().bg)
        assertEquals("原样\n\n# 题",first.caption)
        assertTrue(DeviceProjection(l,files,quiet).changes(received).isEmpty())
        phone.acknowledge()
        assertEquals("ack",op.last())
    }
    @Test fun sameTitleDoesNotMergeAndOldInboxNeverReceivesReplicas() {
        val (l,a)=replica()
        val (_,b)=replica()
        assertNotEquals(a.uid,b.uid)
        assertNotEquals(a.entries.first().uid,b.entries.first().uid)
        val book=Book()
        book.boards.put(a).put(b)
        book.rememberReplica(a.uid)
        book.devices.put("other",JSONObject().put("links",JSONObject().put("b",l.copyJson().put("local",b.uid))))
        assertEquals(1,book.batch("inbox").length())
        assertTrue(book.pending("inbox").isEmpty())
        assertFalse(Backup.encode(book).decodeToString().contains("deviceLinks"))
        assertThrows(Exception::class.java) { DeviceRound(l,files,quiet).exchange(offer().put("grant","new"),a){} }
        assertThrows(Exception::class.java) { DeviceRound(l,files,quiet).exchange(offer().put("available",false),a){} }
    }
    @Test fun kindEditSendsOnlyTheChangedFlagOnTheBoundNode() {
        val (link,board)=replica()
        val n=board.entries.first()
        val p=DeviceProjection(link,files,quiet)
        n.applyDraft(Draft(n.uid,task=true),n.caption)
        val change=p.changes(board).single()
        assertEquals("a",change.uid)
        assertEquals(2,change.getInt("base"))
        val patch=change.getJSONObject("set")
        assertEquals(setOf("check"),patch.keys().asSequence().toSet())
        assertTrue(patch.getBoolean("check"))
        n.applyDraft(Draft(n.uid,task=false),n.caption)
        assertTrue(p.changes(board).isEmpty())
    }
    @Test fun partialEditsPreserveUnsupportedFieldsAndNullableStyle() {
        val (l,b)=replica()
        val first=b.entries.first()
        first.put("text","新标题")
        val p=DeviceProjection(l,files,quiet)
        val change=p.changes(b).single()
        assertEquals(2,change.getInt("base"))
        assertEquals(setOf("title"),change.getJSONObject("set").keys().asSequence().toSet())
        first.put("text","甲").remove("w")
        assertTrue(p.changes(b).single().getJSONObject("set").isNull("w"))
        first.move(Spot(-722f,1001f))
        assertEquals(-722,p.changes(b).single().getJSONObject("set").getInt("x"))
    }
    @Test fun lostResponseReplaysFrozenBatchAndKeepsNewOfflineEdits() {
        val (l,b)=replica()
        val first=b.entries.first()
        first.put("text","已发送").bump()
        var disk:JSONObject?=null
        var saved=""
        val failure=DeviceApi { q->
            if(q.getString("op")=="pull")page(3,3) else {
                assertTrue(disk!!.has("flight"))
                saved=q.toString()
                throw IOException("lost reply")
            }
        }
        assertThrows(IOException::class.java) { DeviceRound(l,files,failure).exchange(offer(),b) { disk=it.copyJson() } }
        first.put("text","稍后修改").bump()
        b.entries[1].put("text","并改").bump()
        val retry=requireNotNull(disk)
        val ok=DeviceApi { q->
            if(q.getString("op")=="push") {
                assertEquals(JSONObject(saved).toString(),q.toString())
                JSONObject("""{"seq":1,"conflicts":[]}""")
            } else page(6,6,row(4,"node","a",node("已发送")),row(6,"node","b2",node("电脑更新")))
        }
        val a=DeviceRound(retry,files,ok).exchange(offer().put("seq",1),b) {}!!
        assertEquals("稍后修改",a.board.entries.first().caption)
        assertFalse(retry.has("flight"))
        val changes=DeviceProjection(retry,files,quiet).changes(a.board).associateBy { it.uid }
        assertEquals(4,changes.getValue("a").getInt("base"))
        assertEquals(3,changes.getValue("b2").getInt("base"))
    }
    @Test fun tombstonesConflictsAndConcurrentPullDontAdvanceLocalBase() {
        val (l,b)=replica()
        b.entries.first().put("text","手机")
        val remote=DeviceApi { q->
            when(q.getString("op")) {
                "push"->{
                    assertEquals(2,q.getJSONArray("changes").getJSONObject(0).getInt("base"))
                    JSONObject("""{"seq":1,"conflicts":["c"]}""")
                }
                "pull"->if(q.getInt("after")==3)page(6,6,row(4,"node","a",node("电脑")),row(5,"node","b2",null),
                    row(6,"board","b",board().put("order",JSONArray().put("a")))) else page(6,6)
                else->error("unexpected request")
            }
        }
        val result=DeviceRound(l,files,remote).exchange(offer(),b){}!!
        assertEquals("电脑",result.board.entries.single().caption)
        assertEquals("手机",result.savedDraft!!.entries.first().caption)
        assertEquals(listOf("c"),result.conflicts)
        assertTrue(l.obj("rows").obj("node:b2").getBoolean("deleted"))
        assertTrue(DeviceProjection(l,files,quiet).changes(result.board).isEmpty())
    }
    @Test fun graphReorderAndDeleteAreSeparateOperations() {
        val (l,b)=replica()
        val p=DeviceProjection(l,files,quiet)
        val a=b.entries.first()
        b.entries.last().put("parent",a.uid)
        val edge=p.changes(b).single()
        assertEquals("edge",edge.getString("kind"))
        assertEquals("a",edge.getJSONObject("set").getString("from"))
        b.entries.last().remove("parent")
        b.put("items",JSONArray(b.entries.reversed()))
        assertEquals(listOf("b2","a"),p.changes(b).single().getJSONObject("set").getJSONArray("order").strings())
        b.getJSONArray("items").remove(0)
        val deleted=p.changes(b).single()
        assertTrue(deleted.getBoolean("delete"))
        assertEquals("b2",deleted.uid)
    }
    @Test fun largeDocumentUsesHashedBodyNotInlineText() {
        val l=newReplica(offer())
        val data=JSONObject().put("name","文档").put("text","# 标题\n\n段落")
        val api=DeviceApi { page(1,1,row(1,"document","b",data)) }
        val b=DeviceRound(l,files,api).exchange(offer(),null){}!!.board
        assertTrue(b.docBoard)
        val p=DeviceProjection(l,files,api)
        assertTrue(p.changes(b).isEmpty())
        val text="简".repeat(48000)
        b.entries.single().put("text",text)
        val patch=p.changes(b).single().getJSONObject("set")
        assertEquals(setOf("body"),patch.keys().asSequence().toSet())
        assertEquals(PhotoArchive.hash(text.toByteArray()),patch.getJSONObject("body").getString("sha256"))
    }
    @Test fun attachmentResumesAtChunkBoundaryAndIsDeduplicated() {
        val bytes=ByteArray(560000) { it.toByte() }
        val hash=PhotoArchive.hash(bytes)
        val ref=JSONObject().put("sha256",hash).put("size",bytes.size)
        val history=mutableListOf<Int>()
        val io=DeviceApi { q->
            val from=q.getInt("offset")
            history+=from
            if(history.size==2)throw IOException()
            ref.copyJson().put("offset",from).put("bytes",bytes.copyOfRange(from,minOf(bytes.size,from+524288)).b64())
        }
        assertThrows(IOException::class.java) { files.download(ref,io) }
        assertArrayEquals(bytes,files.download(ref,io).readBytes())
        assertEquals(listOf(0,524288,524288),history)
        assertArrayEquals(bytes,files.download(ref,quiet).readBytes())
        files.upload(hash,DeviceApi { q->
            if(!q.has("bytes"))JSONObject("""{"received":524288,"complete":false}""")
            else {
                assertEquals(524288,q.getInt("offset"))
                assertArrayEquals(bytes.copyOfRange(524288,bytes.size),q.getString("bytes").decoded())
                JSONObject("""{"received":560000,"complete":true}""")
            }
        })
    }
    @Test fun corruptDownloadCannotBeCommitted() {
        val ref=JSONObject().put("sha256","0".repeat(64)).put("size",1)
        val bad=DeviceApi { ref.copyJson().put("offset",0).put("bytes","AQ==") }
        assertThrows(DeviceError::class.java) { files.download(ref,bad) }
        assertFalse(temp.root.walk().any { it.isFile })
    }
    @Test fun todoListRetainsRowIdentityWidthsAndReminder() {
        val l=newReplica(offer())
        val list=listOf(LineItem(id="row1",body="带书")).listData().put("widths",JSONArray("[90,190,140]"))
        val alarm=JSONObject().put("at","2026-12-25T09:00:00+08:00").put("repeat","weekly")
        val normal=node("出行").put("checklist",list).put("reminder",alarm)
        val locked=node("桌面清单").put("checklist",list).put("listReadOnly",true)
        val api=DeviceApi { page(3,3,row(1,"board","b",board()),row(2,"node","a",normal),row(3,"node","b2",locked)) }
        val b=DeviceRound(l,files,api).exchange(offer(),null){}!!.board
        val first=b.entries.first()
        assertTrue(b.entries.last().lockedList)
        assertTrue(first.toggleLine("row1"))
        val patch=DeviceProjection(l,files,api).changes(b).single().getJSONObject("set")
        assertFalse(patch.has("reminder"))
        val received=patch.getJSONObject("checklist")
        assertEquals("[90,190,140]",received.getJSONArray("widths").toString())
        assertEquals("row1",received.getJSONArray("rows").getJSONObject(0).uid)
        assertTrue(received.getJSONArray("rows").getJSONObject(0).done)
        first.remove("reminder")
        val clear=DeviceProjection(l,files,api).changes(b).single().getJSONObject("set")
        assertTrue(clear.has("reminder") && clear.isNull("reminder"))
    }
    @Test fun cyclesStayAsEdgesAndNeverBecomeParents() {
        val l=newReplica(offer())
        fun arrow(from:String,to:String)=JSONObject().put("from",from).put("to",to).put("label",JSONObject.NULL).put("directed",true)
        val api=DeviceApi { page(5,5,row(1,"board","b",board()),row(2,"node","a",node("1")),row(3,"node","b2",node("2")),
            row(4,"edge","e",arrow("a","b2")),row(5,"edge","f",arrow("b2","a"))) }
        val b=DeviceRound(l,files,api).exchange(offer(),null){}!!.board
        assertEquals(2,b.connections.size)
        assertTrue(b.entries.all { it.parentId.isEmpty() })
        assertTrue(DeviceProjection(l,files,api).changes(b).isEmpty())
        b.getJSONArray("connections").remove(0)
        val removed=DeviceProjection(l,files,api).changes(b).single()
        assertEquals("edge",removed.getString("kind"))
        assertTrue(removed.getBoolean("delete"))
    }
    @Test fun pagingInterruptionDoesNotAdvanceCursorOrAck() {
        val (l,b)=replica()
        val seen=mutableListOf<String>()
        val api=DeviceApi { q->
            seen+=q.getString("op")
            if(seen.size==1)page(6,4,row(4,"node","a",node("进行中"))) else throw IOException()
        }
        assertThrows(IOException::class.java) { DeviceRound(l,files,api).exchange(offer(),b){} }
        assertEquals(listOf("pull","pull"),seen)
        assertEquals(3,l.getInt("cursor"))
        assertEquals("甲",l.getJSONObject("base").entries.first().caption)
        assertEquals(2,l.getJSONObject("rows").getJSONObject("node:a").getInt("rev"))
    }
    @Test fun batchesAreBoundedAndAdvanceIndependently() {
        val (l,b)=replica()
        repeat(257) { b.getJSONArray("items").put(note("记录 $it",false,20)) }
        val requests=mutableListOf<Int>()
        val saved=mutableListOf<Int>()
        val api=DeviceApi { q->
            if(q.getString("op")=="pull")page(3,3) else {
                requests+=q.getJSONArray("changes").length()
                if(requests.size==2)throw IOException()
                JSONObject().put("seq",q.getLong("seq")).put("conflicts",JSONArray())
            }
        }
        assertThrows(IOException::class.java) { DeviceRound(l,files,api).exchange(offer(),b) { saved+=it.getInt("seq") } }
        assertEquals(listOf(256,1),requests)
        assertEquals(listOf(0,1),saved)
        assertEquals(1,l.getJSONObject("flight").getInt("at"))
    }
}
