package ink.pocket.notes
import org.junit.Test
import org.junit.Assert.*
import java.util.UUID

class RelayTest {
    @Test fun firstAvailableOfficialRouteCanOnlyBeAConfiguredSibling() {
        val a="https://first.owner.workers.dev"
        val b="https://other.owner.workers.dev"
        val target=RelayRoute.choose(a,a,b) {
            if(it.site==a)throw java.net.SocketTimeoutException()
        }
        assertEquals(b,target.site)
        for(untrusted in listOf("https://other.untrusted.workers.dev","http://other.owner.workers.dev",b+"?fake")) {
            val failure=runCatching { RelayRoute.choose(a,a,untrusted) { throw java.net.UnknownHostException() } }.exceptionOrNull()
            assertTrue(failure is java.net.UnknownHostException)
        }
        val own="https://own.private.workers.dev"
        assertEquals(own,RelayRoute.choose(own,a,b) { check(it.site==own) }.site)
    }
    @Test fun transportDiagnosticsAreDistinctAndNeverEchoInternalNetworkMessages() {
        val cases=listOf(java.net.SocketTimeoutException("private"),java.net.UnknownHostException("private"),
            javax.net.ssl.SSLHandshakeException("private"),SecurityException("private"),java.net.ConnectException("private"))
        val messages=cases.map(RelayRoute::reason)
        assertEquals(cases.size,messages.toSet().size)
        assertTrue(messages.none { "private" in it })
        assertTrue(messages.first().contains("超时"))
    }
    @Test fun receiptSelectionKeepsOrderLineBreaksAndOriginalSingleText(){
        val lines=listOf("丙  ","甲\n\n第二行","乙")
        assertEquals("第一点：丙  \n\n第二点：甲\n\n第二行\n\n第三点：乙",RelayWire.organize(lines))
        assertEquals("甲\n\n第二行",RelayWire.organize(lines.subList(1,2)))
    }
    @Test fun firstPhoneCreatesUniqueIndependentLocalCredentials(){
        val site="https://test.owner.workers.dev"
        val a=RelayWire.newSpace(site+"/")
        val b=RelayWire.newSpace(site)
        assertTrue(a.createdHere && b.createdHere && a.site==site)
        assertTrue(a.seed!=b.seed && a.device!=b.device)
        assertEquals(32,java.util.Base64.getUrlDecoder().decode(a.seed).size)
        assertFalse(RelayIdentity(site,"dummy","phone").createdHere)
        val packet=RelayWire.packet(a,listOf("first"))
        assertTrue(runCatching{RelayWire.unpack(b.seed,packet.id,packet.body)}.isFailure)
    }
    @Test fun spaceOriginNeverIncludesCredentialsOrInvitation(){
        val origin="https://test.owner.workers.dev"
        listOf("",origin+"?link",origin+"/#pair=secret",origin+"/api",origin.replace("https","http"),
            origin.replace("test","user@test"),origin+".invalid").forEach { v->
            assertTrue(runCatching{RelayWire.newSpace(v)}.isFailure)
        }
    }
    @Test fun selectionAndWhitespace(){
        assertEquals("第一点：丙\n\n第二点：甲\n\n段落\n\n第三点：乙",RelayWire.organize(listOf("丙","甲\n\n段落","乙")))
        assertEquals(" \n原文 ",RelayWire.organize(listOf(" \n原文 ")))
        assertTrue(RelayWire.organize(List(50){"a"}).endsWith("第五十点：a"))
        assertTrue(runCatching{ RelayWire.organize(List(51){"a"}) }.isFailure)
    }
    @Test fun envelope() {
        val identity=RelayIdentity("","dummy",UUID.randomUUID().toString())
        val packet=RelayWire.packet(identity,listOf("数学 $1$","语言🌊"))
        assertEquals(identity.device to "第一点：数学 $1$\n\n第二点：语言🌊",RelayWire.unpack(identity.seed,packet.id,packet.body))
        assertTrue(runCatching{RelayWire.unpack(identity.seed,"other",packet.body)}.isFailure)
        assertTrue(runCatching{RelayWire.packet(identity,listOf("中".repeat(9000)))}.isFailure)
    }
    @Test fun onlyPrivateConnectionLinks(){
        val link="https://box.owner.workers.dev/#pair="+"A".repeat(20)
        assertNotNull(RelayWire.parse(link))
        assertNull(RelayWire.parse(link.replace("https:","http:")))
        assertNull(RelayWire.parse(link.replace("dev","dev.evil.example")))
        assertNull(RelayWire.parse(link.replace("owner","user@owner")))
        assertNull(RelayWire.parse(link+"A"))
    }
    @Test fun shortPinOnlyApprovesTheMatchingDevice() {
        val pair=java.security.KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        val spki=java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(pair.public.encoded)
        val digits=RelayWire.checkDigits(spki)
        val hash=java.security.MessageDigest.getInstance("SHA-256").digest(("lumen-check-v1:"+spki).toByteArray())
        val expected=(java.nio.ByteBuffer.wrap(hash).int.toLong() and 0xffffffffL)%10000L
        assertEquals(expected.toString().padStart(4,'0'),digits)
        val code="ABCD2345EFGHJKLMNPQR"
        val encrypted=RelayWire.encryptCode(spki,code)
        val cipher=javax.crypto.Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
        val params=javax.crypto.spec.OAEPParameterSpec("SHA-256","MGF1",java.security.spec.MGF1ParameterSpec.SHA256,javax.crypto.spec.PSource.PSpecified.DEFAULT)
        cipher.init(javax.crypto.Cipher.DECRYPT_MODE,pair.private,params)
        assertEquals(code,String(cipher.doFinal(java.util.Base64.getUrlDecoder().decode(encrypted))))
        assertTrue(runCatching{RelayWire.encryptCode(spki,"000123")}.isFailure)
    }
}
