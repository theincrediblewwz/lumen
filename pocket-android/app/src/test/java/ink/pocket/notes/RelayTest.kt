package ink.pocket.notes
import org.junit.Test
import org.junit.Assert.*
import java.util.UUID

class RelayTest {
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
