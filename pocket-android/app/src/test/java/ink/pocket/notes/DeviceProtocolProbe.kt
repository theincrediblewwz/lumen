import ink.pocket.notes.*
import org.json.JSONObject
import java.net.Socket
import java.nio.file.Files
import java.io.IOException

// Invoked by Mac's jvm_probe_if_configured. No real credentials or device paths.
fun main() {
    val qr=JSONObject(readLine()!!)
    val secret=newSecret()
    val connect={ Socket("127.0.0.1",qr.getInt("port")) }
    DeviceWire(qr.uid,qr.getString("key").decoded(),connect).pair(secret,"Test Android")
    val api=DeviceWire(qr.uid,secret,connect)
    val board=api.hello().single()
    val state=newReplica(board)
    val tmp=Files.createTempDirectory("device-probe").toFile()
    val files=DeviceFiles(tmp,{error("unexpected")},{error("unexpected")})
    val local=DeviceRound(state,files,api).exchange(board,null,{ error("unexpected push") })!!.board
    val n=local.entries.single()
    n.put("text","JVM 修改").put("left",77)
    val interrupted=DeviceApi { q->
        if(q.getString("op")=="pull")
            JSONObject().put("rows",org.json.JSONArray()).put("cursor",state.getLong("cursor")).put("head",state.getLong("cursor"))
        else { api.call(q); throw IOException("lost receipt") }
    }
    var saved=""
    val failure=runCatching { DeviceRound(state,files,interrupted).exchange(board.put("accepted",true),local){ saved=it.toString() } }.exceptionOrNull()
    check(failure is IOException && saved.isNotBlank())
    val recovered=JSONObject(saved)
    val second=DeviceRound(recovered,files,api)
    val next=second.exchange(board.put("seq",1),local){}!!
    check(next.board.entries.single().caption=="JVM 修改" && next.board.entries.single().spot.x==77f)
    second.acknowledge()
    check(tmp.delete())
    println("Android replica and Rust receiver passed including receipt replay")
}
