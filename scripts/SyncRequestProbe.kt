// Compile with the Android 0.10 Kotlin sources and org.json. This probe only
// connects to the isolated Rust test listener, using its temporary pairing key.
import ink.pocket.notes.*
import java.io.IOException
import java.net.Socket
import java.nio.file.Files
import org.json.JSONObject

fun main() {
    val invite = JSONObject(readLine()!!)
    val secret = newSecret()
    val connect = { Socket("127.0.0.1", invite.getInt("port")) }
    DeviceWire(invite.uid, invite.getString("key").decoded(), connect).pair(secret, "Android test")
    val api = DeviceWire(invite.uid, secret, connect)
    val tmp = Files.createTempDirectory("sync-request").toFile()
    try {
        val image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=".decoded()
        val files = DeviceFiles(tmp, { PhotoArchive.hash(it.readBytes()) }, { image })
        val hello = api.greeting()
        check(hello.supportsRequests() && hello.getJSONArray("syncRequests").length() == 0)
        fun offer(h: JSONObject) = h.getJSONArray("boards").getJSONObject(0)
        val first = offer(hello)
        fun bind(target: JSONObject, fromPhone: Boolean): Pair<JSONObject,JSONObject> {
            val book = Book()
            val phone = book.boards.getJSONObject(0)
            if (fromPhone) phone.addEntries("手机首发", true)
            val ticket = DeviceTicket("1".repeat(16),invite.uid,"lan","192.168.1.9")
            val peer = ticket.endpoint().put("links",JSONObject()).put("offers",api.greeting().getJSONArray("boards"))
            book.devices.put(ticket.tag,peer)
            val destination = BoardTarget(ticket.tag,target.uid,target.getString("grant"))
            val plan = destination.preview(phone.copyJson(),phone.toString(),null,files,api)
            check(!plan.bothFull && plan.mac.entries.isEmpty() == fromPhone)
            plan.verify(api)
            plan.install(book)
            val binding = book.activeLink(phone.uid)!!
            val installed = book.localBoard(phone.uid)!!
            val round = DeviceRound(binding,files,api)
            val fresh = api.greeting().getJSONArray("boards").rows().single { it.uid == target.uid }
            val merged = round.exchange(fresh,installed) {}?.board ?: installed
            check(merged.uid == phone.uid && merged.entries.size == 1)
            val gate = SyncGate(binding,api)
            gate.markCommitted()
            round.acknowledge()
            gate.finish()
            return binding to merged
        }
        val (binding,local) = bind(first,false)
        var link = binding
        fun ready(h: JSONObject = api.greeting()) = SyncGate(link, api).ready(h, true, true)
        check(!ready())
        link.beginTransfer("send", "phone-decline")
        check(!ready() && link.phase == "waiting")
        check(!ready() && link.phase.isEmpty() && link.getString("outcome") == "Mac 已拒绝")

        local.entries.single().put("text","JVM 修改")
        local.addEntries("手机图片", false, photo = PhotoArchive.hash(image))
        link.beginTransfer("send", "phone-ok")
        check(!ready() && link.phase == "waiting")
        val approved = api.greeting()
        check(ready(approved))
        var saved = ""
        val interrupted = DeviceApi { q ->
            val result = api.call(q)
            if (q.getString("op") == "push") throw IOException("lost receipt")
            result
        }
        val failed = runCatching {
            DeviceRound(link, files, interrupted).exchange(offer(approved), local) { saved = it.toString() }
        }.exceptionOrNull()
        check(failed is IOException && saved.isNotBlank())
        link = JSONObject(saved)
        val restart = api.greeting()
        check(ready(restart))
        val retry = DeviceRound(link, files, api)
        val merged = retry.exchange(offer(restart), local) {}!!.board
        check(merged.entries.map { it.caption }.toSet() == setOf("JVM 修改", "电脑新增", "手机图片"))
        check(merged.entries.single { it.caption == "手机图片" }.photo == PhotoArchive.hash(image))
        val gate = SyncGate(link, api)
        gate.markCommitted()
        retry.acknowledge()
        gate.finish()

        check(!ready() && link.needsAnswer)
        check(!ready() && link.needsAnswer) // later
        link.getJSONObject("transfer").put("phase","no")
        check(!ready() && link.getString("outcome") == "已拒绝")
        check(!ready() && link.needsAnswer)
        link.getJSONObject("transfer").put("phase","yes")
        val incoming = api.greeting()
        check(ready(incoming))
        val round = DeviceRound(link, files, api)
        merged.entries.single { it.caption == "手机图片" }.put("left", 118)
        val result = round.exchange(offer(incoming), merged) {}!!
        check(result.conflicts.isEmpty() && result.board.entries.size == 3)
        check(result.board.entries.any { it.caption == "电脑更新" })
        val end = SyncGate(link, api)
        end.markCommitted()
        round.acknowledge()
        end.finish()
        check(!ready() && link.phase.isEmpty())
        val blank = api.greeting().getJSONArray("boards").rows().single { it.uid != first.uid }
        val (second,sent) = bind(blank,true)
        check(second.getLong("seq")==1L && sent.entries.single().caption == "手机首发")
        check(!SyncGate(second,api).ready(api.greeting(),true,true))
        println("Android BoardBinding + SyncGate + DeviceRound ↔ Rust: both directions, consent, image and lost push receipt passed")
    } finally {
        tmp.deleteRecursively()
    }
}
