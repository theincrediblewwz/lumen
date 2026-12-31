package ink.pocket.notes

import org.json.JSONArray
import java.io.*
import java.security.MessageDigest
import java.util.zip.*

fun JSONArray.photos()=rows().flatMap { b->b.entries.flatMap { it.photoKeys } }.toSet()

/** Streams one verified attachment at a time. Never interpret a ZIP entry as a filesystem path. */
object PhotoArchive {
    const val MAX_IMAGE=2*1024*1024
    private const val MAX_TOTAL=512L*1024*1024
    private val keyPattern=Regex("[0-9a-f]{64}")
    fun isKey(key:String)=keyPattern.matches(key)
    fun hash(bytes:ByteArray):String {
        val alphabet="0123456789abcdef"
        return buildString {
            for(b in MessageDigest.getInstance("SHA-256").digest(bytes)) {
                append(alphabet[(b.toInt() ushr 4) and 15])
                append(alphabet[b.toInt() and 15])
            }
        }
    }
    fun write(book:Book,out:OutputStream,bytes:(String)->ByteArray) {
        val keys=book.boards.photos()
        if(keys.isEmpty()) { out.write(Backup.encode(book)); return }
        ZipOutputStream(out.buffered()).use { zip->
            fun put(name:String,content:ByteArray) {
                zip.putNextEntry(ZipEntry(name))
                zip.write(content)
                zip.closeEntry()
            }
            put("notes.json",Backup.encode(book,true))
            var total=0L
            for(key in keys) {
                val data=bytes(key)
                total+=data.size
                require(total<=MAX_TOTAL && data.size in 1..MAX_IMAGE && hash(data)==key)
                put("photos/$key",data)
            }
        }
    }
    fun read(stream:InputStream,mac:((ZipInputStream,ZipEntry)->JSONArray)?=null,
             stage:(String,ByteArray)->Unit):JSONArray {
        val input=stream.buffered()
        input.mark(4)
        val zip=input.read()==80 && input.read()==75
        input.reset()
        if(!zip) return Backup.read(input)
        ZipInputStream(input).use { src->
            val first=requireNotNull(src.nextEntry)
            if(first.name!="notes.json") return requireNotNull(mac)(src,first)
            val boards=Backup.read(src,true)
            val expected=boards.photos().toMutableSet()
            var total=0L
            while(true) {
                val name=src.nextEntry?.name ?: break
                val key=name.removePrefix("photos/")
                require(name=="photos/$key" && isKey(key) && expected.remove(key))
                val data=ByteArrayOutputStream()
                val buf=ByteArray(16384)
                while(true) {
                    val n=src.read(buf)
                    if(n<0) break
                    total+=n
                    require(data.size()+n<=MAX_IMAGE && total<=MAX_TOTAL)
                    data.write(buf,0,n)
                }
                val value=data.toByteArray()
                require(value.isNotEmpty() && hash(value)==key)
                stage(key,value)
            }
            require(expected.isEmpty())
            return boards
        }
    }
}
