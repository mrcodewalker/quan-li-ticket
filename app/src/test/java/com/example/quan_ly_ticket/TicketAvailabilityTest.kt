package com.example.quan_ly_ticket

import com.example.quan_ly_ticket.data.model.Ticket
import com.example.quan_ly_ticket.data.model.TicketAvailability
import com.example.quan_ly_ticket.data.model.availabilityAt
import com.google.gson.Gson
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Test

class TicketAvailabilityTest {
    private val eventEnd = Instant.parse("2026-12-06T13:00:00Z").toEpochMilli()

    @Test
    fun activeTicketExpiresAtTheEventEndFromTheApi() {
        val ticket = Gson().fromJson(
            """{"status":"ACTIVE","event_end_time":"2026-12-06T13:00:00.000Z"}""",
            Ticket::class.java
        )

        assertEquals(TicketAvailability.VALID, ticket.availabilityAt(eventEnd - 1))
        assertEquals(TicketAvailability.EXPIRED, ticket.availabilityAt(eventEnd))
    }

    @Test
    fun eventEndWithAnOffsetOrLocalDatabaseTimeExpiresAtTheSameInstant() {
        listOf("2026-12-06T20:00:00+07:00", "2026-12-06 20:00:00").forEach { endTime ->
            val ticket = Ticket(eventEndTime = endTime)
            assertEquals(TicketAvailability.VALID, ticket.availabilityAt(eventEnd - 1))
            assertEquals(TicketAvailability.EXPIRED, ticket.availabilityAt(eventEnd))
        }
    }

    @Test
    fun recordedStatusTakesPriorityOverTheEventEnd() {
        val ticket = Ticket(eventEndTime = "2026-12-06T13:00:00Z")
        assertEquals(TicketAvailability.USED, ticket.copy(status = "USED").availabilityAt(eventEnd))
        assertEquals(TicketAvailability.REVOKED, ticket.copy(status = "REVOKED").availabilityAt(eventEnd))
        assertEquals(TicketAvailability.EXPIRED, ticket.copy(status = "EXPIRED").availabilityAt(eventEnd - 1))
    }

    @Test
    fun oldCachedTicketsAndUnknownStatusesRemainDistinct() {
        assertEquals(TicketAvailability.VALID, Ticket(status = null).availabilityAt(eventEnd))
        assertEquals(TicketAvailability.UNAVAILABLE, Ticket(status = "UNKNOWN").availabilityAt(eventEnd))
    }
}
