package com.example.quan_ly_ticket.data.model

import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

enum class TicketAvailability(val label: String) {
    VALID("Hợp lệ"),
    USED("Đã dùng"),
    EXPIRED("Hết hạn"),
    REVOKED("Đã thu hồi"),
    UNAVAILABLE("Không khả dụng")
}

fun Ticket.availabilityAt(nowMillis: Long): TicketAvailability = when (status) {
    "USED" -> TicketAvailability.USED
    "REVOKED" -> TicketAvailability.REVOKED
    "EXPIRED" -> TicketAvailability.EXPIRED
    "ACTIVE", null -> {
        val endMillis = eventEndTime?.let(::parseEventEndTime)
        if (endMillis != null && nowMillis >= endMillis) TicketAvailability.EXPIRED
        else TicketAvailability.VALID
    }
    else -> TicketAvailability.UNAVAILABLE
}

private val eventTimeFormat = Regex(
    "(\\d{4}-\\d{2}-\\d{2})[T ](\\d{2}:\\d{2}:\\d{2})(?:\\.(\\d{1,9}))?(Z|[+-]\\d{2}:?\\d{2})?"
)

private fun parseEventEndTime(value: String): Long? {
    val (date, time, fraction, offset) = eventTimeFormat.matchEntire(value.trim())?.destructured ?: return null
    val zone = when (offset) {
        "" -> if ('T' in value) "+0000" else "+0700"
        "Z" -> "+0000"
        else -> offset.replace(":", "")
    }
    val timestamp = "$date $time.${fraction.take(3).padEnd(3, '0')}$zone"
    val formatter = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSSZ", Locale.US).apply {
        isLenient = false
        timeZone = TimeZone.getTimeZone("UTC")
    }
    return formatter.parse(timestamp, ParsePosition(0))?.time
}
