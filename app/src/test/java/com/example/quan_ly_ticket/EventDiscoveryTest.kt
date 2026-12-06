package com.example.quan_ly_ticket

import com.example.quan_ly_ticket.data.model.Event
import com.example.quan_ly_ticket.data.model.isDiscoverableAt
import java.time.Instant
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EventDiscoveryTest {
    private val endMillis = Instant.parse("2026-12-06T13:00:00Z").toEpochMilli()
    private val event = Event(
        id = "event",
        title = "Concert",
        description = null,
        location = "Hà Nội",
        startTime = "2026-12-06T11:00:00Z",
        endTime = "2026-12-06T13:00:00.000Z",
        totalTickets = 100,
        availableTickets = 10,
        ticketPrice = 200_000.0,
        status = "UPCOMING"
    )

    @Test
    fun eventDisappearsAtEndEvenWithAnOpenStatus() {
        for (status in listOf("UPCOMING", "ONGOING")) {
            val openEvent = event.copy(status = status)
            assertTrue(openEvent.isDiscoverableAt(endMillis - 1))
            assertFalse(openEvent.isDiscoverableAt(endMillis))
        }
    }

    @Test
    fun completedCancelledAndUndatedEventsAreHidden() {
        assertFalse(event.copy(status = "COMPLETED").isDiscoverableAt(endMillis - 1))
        assertFalse(event.copy(status = "CANCELLED").isDiscoverableAt(endMillis - 1))
        assertFalse(event.copy(endTime = "").isDiscoverableAt(endMillis - 1))
    }
}
