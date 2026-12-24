package ink.pocket.notes

import android.app.Application
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/** Serialize disk access across activity recreations. Mutable JSON belongs to the main thread. */
class LocalStore private constructor(app:Application) {
    internal val sync=DeviceSync(app,this)
    companion object {
        // Main activity and background jobs must use the same journal and disk queue.
        private var instance:LocalStore?=null
        fun shared(app:Application)=instance ?: LocalStore(app).also { instance=it }
        private val disk=Executors.newSingleThreadExecutor()
    }
    private val main=Handler(Looper.getMainLooper())
    private val resolver=app.contentResolver
    private val file=AtomicFile(File(app.filesDir,"notes.json"))
    val photos=Photos(app)
    private val scratch=app.cacheDir
    private var committed=emptySet<String>()
    var onPicked:((String?)->Unit)?=null
    private var result:String?=null
    var loadingImage=false
        private set
    fun select(uri:Uri) {
        loadingImage=true
        disk.execute {
            val key=runCatching { photos.pick(uri) }.getOrNull()
            main.post {
                loadingImage=false
                result=key ?: ""
                deliver()
            }
        }
    }
    fun deliver() {
        val value=result ?: return
        val callback=onPicked ?: return
        result=null
        callback(value.ifBlank { null })
    }
    val path get() = file.baseFile.absolutePath
    var ready=false
        private set
    var data:Book?=null
        private set
    var onLoad:(()->Unit)?=null
    var onWrite:((Boolean)->Unit)?=null
    var failed=false
        private set
    private var revision=0
    init {
        disk.execute {
            runCatching { photos.expireDrafts() }
            val book=runCatching {
                if(!file.baseFile.exists() && !File("$path.bak").exists()) Book()
                else Book(JSONObject(String(file.readFully(),Charsets.UTF_8))).also {
                    Backup.checkBoards(it.boards)
                    it.data.getJSONObject("ack")
                }
            }.getOrNull()
            committed=book?.allPhotos().orEmpty()
            main.post {
                data=book
                ready=true
                onLoad?.invoke()
                sync.loaded()
            }
        }
    }
    fun save(device:Boolean=false,after:((Boolean)->Unit)?=null) {
        if(!device)sync.changed()
        val snapshot=requireNotNull(data).data.toString()
        val current=requireNotNull(data).allPhotos()
        val token=++revision
        disk.execute {
            val success=runCatching {
                photos.promote(current-committed)
                val stream=file.startWrite()
                try {
                    stream.write(snapshot.toByteArray())
                    file.finishWrite(stream)
                } catch(e:Exception) { file.failWrite(stream); throw e }
                val removed=committed-current
                if(removed.isNotEmpty()) {
                    check(file.readFully().contentEquals(snapshot.toByteArray()))
                    photos.release(removed)
                }
                committed=current
            }.isSuccess
            main.post {
                if(token==revision) {
                    failed=!success
                    onWrite?.invoke(success)
                }
                after?.invoke(success)
            }
        }
    }
    private fun destination(uri:Uri):String {
        val name=runCatching {
            val column=android.provider.OpenableColumns.DISPLAY_NAME
            resolver.query(uri,arrayOf(column),null,null,null)?.use {
                if(it.moveToFirst()) it.getString(0) else null
            }
        }.getOrNull() ?: return uri.toString()
        return when(uri.authority) {
            "com.android.providers.downloads.documents" -> "下载 / $name"
            "com.android.externalstorage.documents" ->
                uri.lastPathSegment?.replaceFirst("primary:","内部存储 / ") ?: name
            else -> name+"\n"+(uri.authority ?: "")
        }
    }
    fun export(uri:Uri, result:(String?)->Unit) {
        val snapshot=requireNotNull(data).data.toString()
        disk.execute {
            val ok=runCatching {
                requireNotNull(resolver.openOutputStream(uri,"wt")).use {
                    PhotoArchive.write(Book(JSONObject(snapshot)),it,photos::bytes)
                }
                destination(uri)
            }.getOrNull()
            main.post { result(ok) }
        }
    }
    fun preview(uri:Uri, result:(JSONArray?)->Unit) {
        disk.execute {
            val staged=mutableSetOf<String>()
            val boards=runCatching {
                requireNotNull(resolver.openInputStream(uri)).use { input ->
                    Backup.copies(PhotoArchive.read(input,{ zip,first->
                        MacPackage.read(zip,first,scratch) { file->photos.normalize(file).also { staged.add(it) } }
                    }) { key,bytes ->
                        photos.stage(key,bytes)
                        staged.add(key)
                    })
                }
            }.onFailure { photos.discard(staged) }.getOrNull()
            main.post { result(boards) }
        }
    }
}
