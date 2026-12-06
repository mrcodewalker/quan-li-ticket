package com.example.quan_ly_ticket

import com.example.quan_ly_ticket.ui.components.FLOATS_PER_VERTEX
import com.example.quan_ly_ticket.ui.components.StadiumSeat
import com.example.quan_ly_ticket.ui.components.StadiumSeatStatus
import com.example.quan_ly_ticket.ui.components.buildStadiumChairs
import com.example.quan_ly_ticket.ui.components.layoutStadiumSeats
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StadiumSeatingLayoutTest {
    @Test
    fun expandedCatalogKeepsEverySeatAndLeavesTheFourAislesClear() {
        val capacities = mapOf(
            "STAGE-V" to 40,
            "VIP-A" to 48,
            "VIP-B" to 48,
            "FANZONE" to 64,
            "PLATINUM" to 96,
            "PREM-S" to 120
        )
        val seats = capacities.flatMap { (zone, count) ->
            (10 until 10 + count).map { StadiumSeat(zone, it.toString(), StadiumSeatStatus.AVAILABLE) }
        }
        val poses = layoutStadiumSeats(seats)

        assertEquals(416, poses.size)
        assertEquals(seats.toSet(), poses.map { it.seat }.toSet())
        assertEquals(416, poses.map { Triple(it.x, it.y, it.z) }.toSet().size)

        val chairs = buildStadiumChairs(poses)
        assertEquals(poses.size + 1, chairs.offsets.size)
        assertEquals(chairs.vertices.size, chairs.offsets.last())
        for (index in chairs.vertices.indices step FLOATS_PER_VERTEX) {
            val x = chairs.vertices[index]
            val z = chairs.vertices[index + 2]
            assertTrue("Chair vertex at ($x, $z) crosses an aisle", minOf(abs(x), abs(z)) > 0.27f)
        }
    }

    @Test
    fun chairMeshRendersTheHundredsDigitOfAnOuterSeat() {
        val seat = StadiumSeat("PREM-S", "129", StadiumSeatStatus.AVAILABLE)
        val pose = layoutStadiumSeats(listOf(seat)).single()
        val threeDigits = buildStadiumChairs(listOf(pose))
        val twoDigits = buildStadiumChairs(listOf(pose.copy(seat = seat.copy(number = "29"))))

        assertTrue(threeDigits.vertices.size > twoDigits.vertices.size)
    }
}
