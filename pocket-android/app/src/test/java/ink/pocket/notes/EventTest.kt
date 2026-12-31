package ink.pocket.notes

import org.junit.Assert.*
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class EventTest {
    private val zone=ZoneId.of("Asia/Shanghai")
    private fun time(date:String,h:Int=9,m:Int=0,z:ZoneId=zone)=LocalDate.parse(date).atTime(h,m).atZone(z).toInstant().toEpochMilli()
    private val birthday=Event("生日",LocalDate.parse("2024-02-29"),540,Repeat.YEARLY)
    @Test fun leapDayKeepsCalendarAnchor() {
        assertEquals(time("2025-02-28"),birthday.next(time("2024-02-29"),zone))
        assertEquals(time("2028-02-29"),birthday.next(time("2027-03-01"),zone))
        assertEquals(birthday,Event.read(birthday.json()))
    }
    @Test fun oneShotNeverRepeats() {
        val e=birthday.copy(repeat=Repeat.ONCE)
        val due=time("2024-02-29")
        assertEquals(due,e.next(due-1,zone))
        assertNull(e.next(due,zone))
        assertNull(e.next(due+1,zone))
    }
    @Test fun dailyAndWeeklySkipMissedPeriods() {
        val e=Event("阅读",LocalDate.parse("2020-01-06"),540,Repeat.WEEKLY)
        assertEquals(time("2026-12-28"),e.next(time("2026-12-24"),zone))
        assertEquals(time("2026-12-25"),e.copy(repeat=Repeat.DAILY).next(time("2026-12-24",20),zone))
        assertEquals(time("2020-01-06"),e.next(time("2019-06-01"),zone))
    }
    @Test fun dstAndTimeZoneUseLocalClock() {
        val ny=ZoneId.of("America/New_York")
        val e=birthday.copy(repeat=Repeat.DAILY)
        val from=time("2026-03-07",z=ny)
        val next=e.next(from,ny)!!
        assertEquals(time("2026-03-08",z=ny),next)
        assertEquals(23L*3600000,next-from)
        assertNotEquals(next,e.next(from,zone))
        val gap=e.copy(minute=150)
        assertEquals(time("2026-03-08",3,30,ny),gap.next(from,ny))
    }
    @Test fun taskCompletionAndTrashSuspendAlarm() {
        val n=note("买花",true,0)
        val e=birthday.copy(record=n.uid,trigger=100)
        assertTrue(e.active)
        assertTrue(e.reconcile(null,true)!!.paused)
        assertNull(e.reconcile(null,false))
        n.put("done",true)
        val paused=e.reconcile(n,false)!!
        assertFalse(paused.active)
        n.put("done",false)
        assertTrue(paused.reconcile(n,false)!!.active)
        assertEquals(birthday,birthday.reconcile(null,false))
    }
    @Test fun listItemIsLinkedByIdNotPosition() {
        val row=LineItem(body="相机")
        val spare=LineItem(body="电池",done=true)
        val n=note("行李",false,0).put("checklist",listOf(spare,row).listData())
        val e=birthday.copy(record=n.uid,row=row.id,trigger=100)
        assertTrue(e.reconcile(n,false)!!.active)
        n.toggleLine(row.id)
        assertFalse(e.reconcile(n,false)!!.active)
        n.put("checklist",listOf(spare).listData())
        assertNull(e.reconcile(n,false))
    }
}
