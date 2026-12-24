package ink.pocket.notes

import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

private const val CHUNK=512*1024
private const val LIMIT=16*1024*1024

/** No path is supplied by the peer. Staged downloads survive process death. */
internal class DeviceFiles(private val dir:File,
    private val picture:(File)->String,private val readPhoto:(String)->ByteArray) {
    private fun file(hash:String):File {
        require(PhotoArchive.isKey(hash))
        dir.mkdirs()
        return File(dir,hash)
    }
    private fun good(f:File,hash:String):Boolean {
        if(!f.isFile)return false
        val digest=MessageDigest.getInstance("SHA-256")
        f.inputStream().use { input->
            val buf=ByteArray(65536)
            while(true) {
                val n=input.read(buf)
                if(n<0)break
                digest.update(buf,0,n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) }==hash
    }
    fun keep(bytes:ByteArray):String {
        require(bytes.size<=LIMIT)
        val hash=PhotoArchive.hash(bytes)
        val target=file(hash)
        if(!good(target,hash)) {
            val temp=File(dir,"$hash.new")
            FileOutputStream(temp).use { it.write(bytes);it.fd.sync() }
            check(temp.renameTo(target))
        }
        return hash
    }
    fun keepPhoto(key:String):String=keep(readPhoto(key)).also { require(it==key) }
    fun download(ref:JSONObject,api:DeviceApi):File {
        val hash=ref.getString("sha256")
        val total=ref.getLong("size")
        require(total in 0..(256L*1024*1024))
        val target=file(hash)
        if(target.length()==total && good(target,hash))return target
        val temp=File(dir,"$hash.part")
        if(temp.length()>total)check(temp.delete())
        var offset=temp.length()
        FileOutputStream(temp,true).use { stream->
            while(offset<total) {
                val result=api.call(deviceRequest("get").put("sha256",hash).put("offset",offset))
                require(result.getString("sha256")==hash && result.getLong("size")==total && result.getLong("offset")==offset)
                val bytes=result.getString("bytes").decoded()
                require(bytes.size in 1..CHUNK && offset+bytes.size<=total)
                stream.write(bytes)
                offset+=bytes.size
            }
            stream.fd.sync()
        }
        if(!good(temp,hash)) { temp.delete();throw DeviceError("附件摘要不符") }
        check(temp.renameTo(target))
        return target
    }
    fun image(ref:JSONObject,api:DeviceApi)=picture(download(ref,api))
    fun upload(hash:String,api:DeviceApi) {
        val f=file(hash)
        require(f.length()<=LIMIT && good(f,hash))
        val size=f.length().toInt()
        fun start()=deviceRequest("put").put("sha256",hash).put("size",size)
        var reply=api.call(start())
        var offset=reply.getInt("received")
        require(offset in 0..size)
        if(!reply.getBoolean("complete")) {
            val bytes=f.readBytes()
            while(offset<size) {
                val end=minOf(offset+CHUNK,size)
                reply=api.call(start().put("offset",offset).put("bytes",bytes.copyOfRange(offset,end).b64()))
                require(reply.getInt("received")==end)
                offset=end
            }
        }
        require(reply.getBoolean("complete") && offset==size)
    }
}
