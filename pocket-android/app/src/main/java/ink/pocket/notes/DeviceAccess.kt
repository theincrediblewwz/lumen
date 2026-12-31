package ink.pocket.notes

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.net.InetSocketAddress
import java.net.Socket
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Only a wrapped random device secret is retained. The one-time QR key never goes to disk. */
internal class DeviceAccess(private val app:Context) {
    private val vault=app.getSharedPreferences("devices-v2",Context.MODE_PRIVATE)
    private fun keys()=KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun alias(t:DeviceTicket)="lumen2."+t.tag
    fun save(t:DeviceTicket,bytes:ByteArray) {
        val key=KeyGenerator.getInstance("AES","AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias(t),KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build())
        }.generateKey()
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,key)
        cipher.updateAAD(t.tag.toByteArray())
        require(cipher.iv.size==12)
        check(vault.edit().putString(t.tag,(cipher.iv+cipher.doFinal(bytes)).b64()).commit())
    }
    fun read(t:DeviceTicket):ByteArray {
        val data=requireNotNull(vault.getString(t.tag,null)).decoded()
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,keys().getKey(alias(t),null) as SecretKey,GCMParameterSpec(128,data,0,12))
        cipher.updateAAD(t.tag.toByteArray())
        return cipher.doFinal(data,12,data.size-12).also { require(it.size==32) }
    }
    fun remove(t:DeviceTicket) {
        check(vault.edit().remove(t.tag).commit())
        keys().deleteEntry(alias(t))
    }
    fun connect(t:DeviceTicket,opened:(Socket)->Unit):Socket {
        val socket=if(t.transport=="tailscale") {
            val cm=app.getSystemService(ConnectivityManager::class.java)
            val network=cm.activeNetwork ?: throw DeviceError("请连接 Tailscale")
            val props=cm.getLinkProperties(network)
            if(cm.getNetworkCapabilities(network)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN)!=true ||
                props==null || props.linkAddresses.none { tailAddress(it.address) } ||
                props.routes.none { it.matches(t.address) }) throw DeviceError("请检查 Tailscale 连接")
            network.socketFactory.createSocket()
        } else Socket()
        try {
            opened(socket)
            socket.connect(InetSocketAddress(t.address,t.port),5000)
            return socket
        } catch(e:Exception) { socket.close();throw e }
    }
}

class DeviceJob:JobService() {
    override fun onStartJob(params:JobParameters):Boolean {
        LocalStore.shared(application).sync.runJob { jobFinished(params,false) }
        return true
    }
    override fun onStopJob(params:JobParameters):Boolean {
        LocalStore.shared(application).sync.stopJob()
        return false
    }
    companion object {
        private const val ID=8071
        fun schedule(ctx:Context,on:Boolean) {
            val jobs=ctx.getSystemService(JobScheduler::class.java)
            if(!on)jobs.cancel(ID)
            else if(jobs.getPendingJob(ID)==null)jobs.schedule(JobInfo.Builder(ID,ComponentName(ctx,DeviceJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true)
                .setPeriodic(15*60*1000L).build())
        }
    }
}
