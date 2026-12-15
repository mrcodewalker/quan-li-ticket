package com.example.quan_ly_ticket.ui.screens

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.EventSeat
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.quan_ly_ticket.data.api.ApiClient
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.data.model.BookingContextData
import com.example.quan_ly_ticket.data.model.CreateOrderData
import com.example.quan_ly_ticket.data.model.CreateOrderRequest
import com.example.quan_ly_ticket.data.model.DEFAULT_ZONE_TIER_SPECS
import com.example.quan_ly_ticket.data.model.Event
import com.example.quan_ly_ticket.data.model.JoinQueueRequest
import com.example.quan_ly_ticket.data.model.LeaveQueueRequest
import com.example.quan_ly_ticket.data.model.QueueData
import com.example.quan_ly_ticket.data.model.ZoneTierInfo
import com.example.quan_ly_ticket.data.model.resolveEventZonePrice
import com.example.quan_ly_ticket.security.KeystoreManager
import com.example.quan_ly_ticket.security.SecurityDebugLog
import com.example.quan_ly_ticket.ui.components.EventCoverImage
import com.example.quan_ly_ticket.ui.components.FrostedIconButton
import com.example.quan_ly_ticket.ui.components.GlassCard
import com.example.quan_ly_ticket.ui.components.StadiumSeat
import com.example.quan_ly_ticket.ui.components.StadiumSeatStatus
import com.example.quan_ly_ticket.ui.components.Stadium3DView
import com.example.quan_ly_ticket.ui.theme.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.UUID
import kotlin.math.roundToInt

private val fallbackSeatCounts = mapOf(
    "STAGE-V" to 40,
    "VIP-A" to 48,
    "VIP-B" to 48,
    "PLATINUM" to 96,
    "FANZONE" to 64,
    "PREM-S" to 120
)

private fun numberedSeats(count: Int): List<String> = List(count) { (it + 10).toString() }

private fun ZoneTierInfo.catalogueSeats(): List<String> {
    val suppliedNumbers = seatNumbers.orEmpty().filterNotNull().filter(String::isNotBlank).distinct()
    return when {
        suppliedNumbers.isNotEmpty() -> suppliedNumbers
        totalSeats != null && totalSeats >= 0 -> numberedSeats(totalSeats)
        seatNumbers?.isEmpty() == true -> emptyList()
        else -> numberedSeats(fallbackSeatCounts[code] ?: 0)
    }
}

private fun buildFallbackZones(basePrice: Double, customZonePrices: Map<String, Double>? = null): List<ZoneTierInfo> {
    return DEFAULT_ZONE_TIER_SPECS.map { spec ->
        val computed = resolveEventZonePrice(basePrice, customZonePrices, spec)
        val seatNums = numberedSeats(spec.seatCount)
        ZoneTierInfo(
            code = spec.code,
            name = spec.name,
            multiplier = spec.multiplier,
            price = computed,
            isCustomPrice = customZonePrices?.get(spec.code)?.let { it > 0.0 } == true,
            perks = "Vé chính chủ · Mã QR tự động làm mới",
            totalSeats = seatNums.size,
            availableSeats = seatNums.size,
            seatNumbers = seatNums
        )
    }
}

private data class QueuedBooking(val queue: QueueData, val zoneCode: String, val seatNumber: String)

@Composable
fun EventBookingScreen(
    event: Event,
    onProceedToPayment: (CreateOrderData) -> Unit,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val securePrefs = remember { SecurePreferences(context) }

    var bookingContext by remember(event.id) { mutableStateOf<BookingContextData?>(null) }
    var isLoadingContext by remember { mutableStateOf(true) }
    var isSubmitting by remember { mutableStateOf(false) }
    var errorBanner by remember { mutableStateOf<String?>(null) }

    val soldSet by remember(event.id) { derivedStateOf { bookingContext?.soldSeats.orEmpty().toSet() } }
    val heldSet by remember(event.id) { derivedStateOf { bookingContext?.heldSeats.orEmpty().toSet() } }

    fun isAvailable(zoneCode: String, seatNumber: String): Boolean {
        val key = "$zoneCode$seatNumber"
        return key !in soldSet && key !in heldSet
    }

    val zones by remember(event.id, event.ticketPrice, event.zonePrices) {
        derivedStateOf {
            bookingContext?.zones.orEmpty().ifEmpty { buildFallbackZones(event.ticketPrice, event.zonePrices) }.map { zone ->
                val seats = zone.catalogueSeats()
                zone.copy(
                    seatNumbers = seats,
                    totalSeats = seats.size,
                    availableSeats = seats.count { isAvailable(zone.code, it) }
                )
            }
        }
    }

    var selectedZoneCode by remember(event.id) { mutableStateOf("VIP-A") }
    var requestedSeat by remember(event.id) { mutableStateOf<String?>(null) }
    var queuedBooking by remember(event.id) { mutableStateOf<QueuedBooking?>(null) }
    var pendingCaptchaRetry by remember { mutableStateOf<Triple<String?, String, String>?>(null) }
    var bookingCaptchaId by remember { mutableStateOf<String?>(null) }
    var bookingCaptchaBmp by remember { mutableStateOf<Bitmap?>(null) }
    var bookingCaptchaAnswer by remember { mutableStateOf("") }

    fun refreshBookingCaptcha() {
        bookingCaptchaAnswer = ""
        scope.launch {
            try {
                val capRes = ApiClient.getService(context).getCaptcha()
                val cap = capRes.body()?.data
                if (capRes.isSuccessful && cap != null) {
                    bookingCaptchaId = cap.captchaId
                    bookingCaptchaBmp = withContext(Dispatchers.Default) {
                        val bytes = Base64.decode(cap.imageBase64, Base64.DEFAULT)
                        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    }
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
            }
        }
    }

    val activeZone = zones.firstOrNull { it.code == selectedZoneCode } ?: zones.first()
    val activeSeats = activeZone.seatNumbers.orEmpty()
    val selectedSeat = requestedSeat?.takeIf { it in activeSeats && isAvailable(activeZone.code, it) }
        ?: activeSeats.firstOrNull { isAvailable(activeZone.code, it) }
    if (requestedSeat != selectedSeat) {
        SideEffect { requestedSeat = selectedSeat }
    }
    val arenaSeats = remember(zones, soldSet, heldSet, activeZone.code, selectedSeat) {
        zones.flatMap { zone ->
            zone.seatNumbers.orEmpty().map { seatNumber ->
                val seatKey = "${zone.code}$seatNumber"
                val status = when {
                    seatKey in soldSet -> StadiumSeatStatus.SOLD
                    seatKey in heldSet -> StadiumSeatStatus.HELD
                    zone.code == activeZone.code && seatNumber == selectedSeat -> StadiumSeatStatus.SELECTED
                    else -> StadiumSeatStatus.AVAILABLE
                }
                StadiumSeat(zone.code, seatNumber, status)
            }
        }
    }

    fun selectSeat(zoneCode: String, seatNumber: String) {
        val zone = zones.firstOrNull { it.code == zoneCode } ?: return
        if (seatNumber !in zone.seatNumbers.orEmpty()) return
        selectedZoneCode = zoneCode
        val key = "$zoneCode$seatNumber"
        when (key) {
            in soldSet -> Toast.makeText(context, "Ghế $zoneCode · $seatNumber đã được đặt.", Toast.LENGTH_SHORT).show()
            in heldSet -> Toast.makeText(context, "Ghế $zoneCode · $seatNumber đang được giữ.", Toast.LENGTH_SHORT).show()
            else -> {
                requestedSeat = seatNumber
                errorBanner = null
            }
        }
    }

    fun loadContext() {
        scope.launch {
            isLoadingContext = true
            try {
                val res = ApiClient.getService(context).getEventBookingContext(event.id)
                if (res.isSuccessful && res.body()?.success == true && res.body()?.data != null) {
                    bookingContext = res.body()!!.data
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
            } finally {
                isLoadingContext = false
            }
        }
    }

    LaunchedEffect(event.id) {
        loadContext()
    }

    fun submitBookingOrder(
        passToken: String?,
        zoneCode: String,
        seatNumber: String,
        capId: String? = null,
        capAns: String? = null
    ) {
        isSubmitting = true
        errorBanner = null
        scope.launch {
            try {
                // Always generate a fresh clientNonce, timestamp (seconds), and TEE signature per attempt
                val clientNonce = UUID.randomUUID().toString().replace("-", "")
                val timestamp = System.currentTimeMillis() / 1000L
                val minuteSlot = timestamp / 60L
                val idempotencyKey = "ORD_${event.id.take(12)}_${zoneCode}_${seatNumber}_$minuteSlot"
                val deviceSig = withContext(Dispatchers.Default) {
                    KeystoreManager.signBuyPayload(event.id, clientNonce, timestamp)
                }
                val zone = zones.firstOrNull { it.code == zoneCode }
                if (seatNumber !in zone?.seatNumbers.orEmpty() || !isAvailable(zoneCode, seatNumber)) {
                    errorBanner = "Ghế $zoneCode · $seatNumber không còn trống. Vui lòng chọn lại."
                    return@launch
                }
                val res = ApiClient.getService(context).createPaymentOrder(
                    CreateOrderRequest(
                        eventId = event.id,
                        passToken = passToken,
                        clientNonce = clientNonce,
                        timestamp = timestamp,
                        deviceSignature = deviceSig,
                        seatZone = zoneCode,
                        seatNumber = seatNumber,
                        idempotencyKey = idempotencyKey,
                        captchaId = capId,
                        captchaAnswer = capAns
                    )
                )
                if (res.isSuccessful && res.body()?.success == true && res.body()?.data != null) {
                    pendingCaptchaRetry = null
                    onProceedToPayment(res.body()!!.data!!)
                } else {
                    val rawErr = res.errorBody()?.string()
                    val bookingError = try {
                        rawErr?.takeIf { it.isNotBlank() }?.let(::JSONObject)
                    } catch (_: Exception) {
                        null
                    }
                    val errorCode = bookingError?.optString("errorCode") ?: res.body()?.errorCode
                    if (errorCode == "CAPTCHA_REQUIRED" || bookingError?.optBoolean("requireCaptcha") == true) {
                        pendingCaptchaRetry = Triple(passToken, zoneCode, seatNumber)
                        refreshBookingCaptcha()
                    }
                    val securityOutcome = when (errorCode) {
                        "BUY_INVALID_DEVICE_SIGNATURE" -> "device_signature_mismatch"
                        "BUY_REPLAY_NONCE_BLOCKED" -> "replay_blocked"
                        "BOT_BUY_ATTEMPT_BLOCKED" -> "device_proof_missing"
                        "ANTI_SCALPING_QUOTA_EXCEEDED" -> "quota_exceeded"
                        "CAPTCHA_REQUIRED" -> "adaptive_captcha_triggered"
                        else -> null
                    }
                    if (securityOutcome != null) {
                        SecurityDebugLog.action(
                            securePrefs.getUserRole(), "booking_security_check", securityOutcome,
                            failed = true, httpCode = res.code()
                        )
                    }
                    errorBanner = if (errorCode == "BUY_INVALID_DEVICE_SIGNATURE") {
                        "Khóa ký trên máy này không khớp với thiết bị đã đăng ký. Hãy đăng xuất, đăng nhập lại trên máy này rồi thử giữ ghế."
                    } else {
                        bookingError?.optString("error")?.ifBlank { null }
                            ?: res.body()?.error
                            ?: "Không thể giữ ghế (${res.code()})"
                    }
                    if (res.code() == 409) {
                        loadContext()
                    }
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                errorBanner = "Lỗi kết nối: ${e.message}"
            } finally {
                isSubmitting = false
            }
        }
    }

    // Poll FIFO queue if user is placed in waiting room
    LaunchedEffect(queuedBooking?.queue?.queueId) {
        val booking = queuedBooking ?: return@LaunchedEffect
        val api = ApiClient.getService(context)
        while (isActive && queuedBooking != null) {
            delay(2500L)
            try {
                val res = api.getQueueStatus(booking.queue.queueId)
                if (res.isSuccessful && res.body()?.success == true && res.body()?.data != null) {
                    val updated = res.body()!!.data!!
                    if (updated.status == "ACTIVE" && !updated.passToken.isNullOrBlank()) {
                        queuedBooking = null
                        submitBookingOrder(updated.passToken, booking.zoneCode, booking.seatNumber)
                        break
                    } else if (updated.status == "WAITING") {
                        queuedBooking = booking.copy(queue = updated)
                    } else {
                        queuedBooking = null
                        break
                    }
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
            }
        }
    }

    val style = remember(event.title, event.description) { posterStyleForEvent(event.title, event.description) }
    val userTotal = bookingContext?.userTotalActive ?: 0
    val maxQuota = bookingContext?.maxTicketsPerEvent ?: 6
    val quotaReached = userTotal >= maxQuota

    AppBackground {
        Box(modifier = Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(bottom = 110.dp)
            ) {
                // 1. Event Cover Hero
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(210.dp)
                ) {
                    EventCoverImage(
                        url = style.imageUrl,
                        fallbackColor = style.bgStart,
                        modifier = Modifier.fillMaxSize()
                    )
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(
                                Brush.verticalGradient(
                                    colors = listOf(Color(0x660F172A), Color(0xCC0F172A))
                                )
                            )
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        FrostedIconButton(
                            onClick = onBack,
                            icon = Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = "Quay lại"
                        )
                        Surface(
                            shape = RoundedCornerShape(20.dp),
                            color = Color(0xCC0F172A),
                            border = BorderStroke(1.dp, Color(0x4DFFFFFF))
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(5.dp)
                            ) {
                                Icon(Icons.Default.VerifiedUser, null, tint = TerminalTextEmerald, modifier = Modifier.size(13.dp))
                                Text("Vé chính chủ · Chống đầu cơ", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = Color.White)
                            }
                        }
                    }

                    Column(
                        modifier = Modifier
                            .align(Alignment.BottomStart)
                            .padding(horizontal = 20.dp, vertical = 14.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Surface(shape = RoundedCornerShape(6.dp), color = style.accent) {
                            Text(
                                text = style.tag,
                                fontSize = 9.sp,
                                fontWeight = FontWeight.ExtraBold,
                                color = Color.White,
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                            )
                        }
                        Text(
                            text = event.title,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = Color.White,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                Icon(Icons.Default.Schedule, null, tint = Color(0xFF93C5FD), modifier = Modifier.size(12.dp))
                                Text(formatEventTime(event.startTime) ?: event.startTime, fontSize = 11.sp, color = Color(0xFFE2E8F0))
                            }
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                Icon(Icons.Default.LocationOn, null, tint = Color(0xFF93C5FD), modifier = Modifier.size(12.dp))
                                Text(event.location, fontSize = 11.sp, color = Color(0xFFE2E8F0), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }

                Column(
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    // 2. Personal Anti-Scalping Quota Bar
                    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp)) {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Icon(Icons.Default.Shield, null, tint = PrimaryBlue, modifier = Modifier.size(16.dp))
                                    Text("Hạn mức chống đầu cơ", fontSize = 12.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)
                                }
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = if (quotaReached) DangerBg else InfoBg
                                ) {
                                    Text(
                                        text = "$userTotal / $maxQuota vé",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.ExtraBold,
                                        color = if (quotaReached) DangerFg else InfoFg,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                    )
                                }
                            }
                            LinearProgressIndicator(
                                progress = { (userTotal.toFloat() / maxQuota.toFloat()).coerceIn(0f, 1f) },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(7.dp)
                                    .clip(RoundedCornerShape(4.dp)),
                                color = if (quotaReached) DangerFg else PrimaryBlue,
                                trackColor = Color(0xFFE2E8F0)
                            )
                            Text(
                                text = "Mỗi tài khoản chỉ giữ/sở hữu tối đa $maxQuota vé cho sự kiện này · Dynamic 30s TOTP.",
                                fontSize = 10.sp,
                                color = TextMuted
                            )
                        }
                    }

                    // 3. Visual Stage & Arena Zone Map
                    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "Sân khấu 360° · 416 ghế",
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = TextDark
                                )
                                Text(
                                    text = event.location,
                                    fontSize = 10.sp,
                                    color = TextMuted,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }

                            Stadium3DView(
                                selectedZoneCode = activeZone.code,
                                seats = arenaSeats,
                                onSeatTap = { zoneCode, seatNumber, _ -> selectSeat(zoneCode, seatNumber) },
                                height = 270.dp
                            )
                            Text(
                                text = "Kéo ngang để xoay · Chụm để thu phóng · Chạm ghế để chọn",
                                fontSize = 10.sp,
                                color = TextMuted,
                                modifier = Modifier.align(Alignment.CenterHorizontally)
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                SeatLegendChip("Trống", Color(0xFF22C55E), Color(0xFF22C55E), Color(0xFF14532D))
                                SeatLegendChip("Đang giữ", Color(0xFFF59E0B), Color(0xFFF59E0B), Color(0xFF78350F))
                                SeatLegendChip("Đã đặt", Color(0xFFEF4444), Color(0xFFEF4444), Color.White)
                                SeatLegendChip("Đang chọn", PrimaryBlue, PrimaryBlue, Color.White)
                            }

                            // Row 1: STAGE-V
                            zones.firstOrNull { it.code == "STAGE-V" }?.let { z ->
                                ArenaZoneBlock(
                                    zone = z,
                                    isSelected = activeZone.code == z.code,
                                    onClick = { selectedZoneCode = z.code },
                                    modifier = Modifier.fillMaxWidth()
                                )
                            }

                            // Row 2: VIP-A & VIP-B
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                zones.firstOrNull { it.code == "VIP-A" }?.let { z ->
                                    ArenaZoneBlock(
                                        zone = z,
                                        isSelected = activeZone.code == z.code,
                                        onClick = { selectedZoneCode = z.code },
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                                zones.firstOrNull { it.code == "VIP-B" }?.let { z ->
                                    ArenaZoneBlock(
                                        zone = z,
                                        isSelected = activeZone.code == z.code,
                                        onClick = { selectedZoneCode = z.code },
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                            }

                            // Row 3: PLATINUM & FANZONE
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                zones.firstOrNull { it.code == "PLATINUM" }?.let { z ->
                                    ArenaZoneBlock(
                                        zone = z,
                                        isSelected = activeZone.code == z.code,
                                        onClick = { selectedZoneCode = z.code },
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                                zones.firstOrNull { it.code == "FANZONE" }?.let { z ->
                                    ArenaZoneBlock(
                                        zone = z,
                                        isSelected = activeZone.code == z.code,
                                        onClick = { selectedZoneCode = z.code },
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                            }

                            // Row 4: PREM-S
                            zones.firstOrNull { it.code == "PREM-S" }?.let { z ->
                                ArenaZoneBlock(
                                    zone = z,
                                    isSelected = activeZone.code == z.code,
                                    onClick = { selectedZoneCode = z.code },
                                    modifier = Modifier.fillMaxWidth()
                                )
                            }
                        }
                    }

                    // 4. Interactive Seat Grid Picker
                    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column {
                                    Text(
                                        text = "Chọn ghế khu ${activeZone.code}",
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.ExtraBold,
                                        color = TextDark
                                    )
                                    Text(
                                        text = "${activeZone.name} · ${String.format("%,.0f", activeZone.price)} ₫",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = PrimaryBlue
                                    )
                                }
                                if (isLoadingContext) {
                                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                                } else {
                                    Text(
                                        text = "Còn ${activeZone.availableSeats}/${activeZone.totalSeats}",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = SuccessFg
                                    )
                                }
                            }

                            // Legend
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                SeatLegendChip("Trống", Color(0xFFDCFCE7), Color(0xFF86EFAC), Color(0xFF166534))
                                SeatLegendChip("Đang chọn", PrimaryBlue, PrimaryBlue, Color.White)
                                SeatLegendChip("Giữ 5p", WarningBg, WarningBorder, WarningFg)
                                SeatLegendChip("Đã bán", Color(0xFFFEE2E2), Color(0xFFFCA5A5), Color(0xFF991B1B))
                            }

                            BookingSeatGrid(
                                seats = arenaSeats.filter { it.zoneCode == activeZone.code },
                                onSeatClick = { seat -> selectSeat(seat.zoneCode, seat.number) }
                            )
                        }
                    }

                    if (errorBanner != null) {
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = DangerBg,
                            border = BorderStroke(1.dp, DangerBorder),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = errorBanner!!,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = DangerFg,
                                modifier = Modifier.padding(12.dp)
                            )
                        }
                    }
                }
            }

            // 5. Sticky Bottom Booking Bar
            Surface(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth(),
                color = Color.White,
                shadowElevation = 14.dp,
                border = BorderStroke(1.dp, BorderLight)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (selectedSeat != null) "${activeZone.code} · Ghế $selectedSeat" else "${activeZone.code} · Hết ghế",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = TextDark
                        )
                        Text(
                            text = "${String.format("%,.0f", activeZone.price)} ₫",
                            fontSize = 16.sp,
                            fontWeight = FontWeight.Black,
                            color = PrimaryBlue
                        )
                    }

                    Button(
                        onClick = {
                            val zoneCode = activeZone.code
                            val seatNumber = selectedSeat ?: return@Button
                            if (quotaReached) {
                                errorBanner = "Bạn đã đạt hạn mức tối đa $maxQuota vé cho sự kiện này."
                                return@Button
                            }
                            isSubmitting = true
                            errorBanner = null
                            scope.launch {
                                try {
                                    val api = ApiClient.getService(context)
                                    val qRes = api.joinQueue(JoinQueueRequest(event.id))
                                    if (qRes.isSuccessful && qRes.body()?.success == true && qRes.body()?.data != null) {
                                        val qData = qRes.body()!!.data!!
                                        if (qData.status == "ACTIVE") {
                                            submitBookingOrder(qData.passToken, zoneCode, seatNumber)
                                        } else {
                                            isSubmitting = false
                                            queuedBooking = QueuedBooking(qData, zoneCode, seatNumber)
                                        }
                                    } else {
                                        submitBookingOrder(null, zoneCode, seatNumber)
                                    }
                                } catch (e: Exception) {
                                    if (e is kotlinx.coroutines.CancellationException) throw e
                                    isSubmitting = false
                                    errorBanner = "Lỗi phòng chờ: ${e.message}"
                                }
                            }
                        },
                        enabled = !isSubmitting && selectedSeat != null && !quotaReached,
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue),
                        modifier = Modifier.height(48.dp)
                    ) {
                        if (isSubmitting) {
                            CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                        } else {
                            Icon(Icons.Default.Lock, null, modifier = Modifier.size(15.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = "Đặt vé & Giữ ghế",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.ExtraBold
                            )
                        }
                    }
                }
            }
        }
    }

    queuedBooking?.let { booking ->
        val q = booking.queue
        AlertDialog(
            onDismissRequest = {},
            containerColor = Color.White,
            shape = RoundedCornerShape(24.dp),
            title = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.5.dp, color = PrimaryBlue)
                    Text("Phòng Chờ Ảo (FIFO)", fontWeight = FontWeight.ExtraBold, fontSize = 17.sp, color = TextDark)
                }
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "Hệ thống đang giữ chỗ công bằng theo thứ tự FIFO và sẽ tự động khóa ghế ${booking.zoneCode} · ${booking.seatNumber} ngay khi đến lượt.",
                        fontSize = 12.sp, color = TextMuted
                    )
                    Surface(shape = RoundedCornerShape(14.dp), color = InfoBg, modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            Text("SỐ THỨ TỰ", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = PrimaryBlue)
                            Text("#${q.queueNumber ?: 1}", fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, color = PrimaryNavy)
                            Text("Còn ${q.usersAhead ?: 0} người phía trước", fontSize = 10.sp, color = TextMuted)
                        }
                    }
                }
            },
            confirmButton = {
                OutlinedButton(
                    onClick = {
                        val idToLeave = q.queueId
                        queuedBooking = null
                        scope.launch {
                            try { ApiClient.getService(context).leaveQueue(LeaveQueueRequest(idToLeave)) } catch (_: Exception) {}
                        }
                    },
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Text("Rời hàng đợi", color = DangerFg, fontWeight = FontWeight.Bold)
                }
            }
        )
    }

    pendingCaptchaRetry?.let { (passTok, zCode, sNum) ->
        AlertDialog(
            onDismissRequest = { pendingCaptchaRetry = null },
            containerColor = Color.White,
            shape = RoundedCornerShape(22.dp),
            title = {
                Text("Xác thực chống Bot (CAPTCHA)", fontWeight = FontWeight.ExtraBold, fontSize = 17.sp, color = TextDark)
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "Hệ thống phát hiện tần suất giữ ghế cao. Vui lòng nhập 5 ký tự trong ảnh để khóa ghế $zCode · $sNum:",
                        fontSize = 12.sp,
                        color = TextMuted
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(54.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(Color(0xFFF1F5F9))
                                .border(1.dp, BorderLight, RoundedCornerShape(12.dp)),
                            contentAlignment = Alignment.Center
                        ) {
                            if (bookingCaptchaBmp != null) {
                                Image(
                                    bitmap = bookingCaptchaBmp!!.asImageBitmap(),
                                    contentDescription = "CAPTCHA",
                                    contentScale = ContentScale.FillBounds,
                                    modifier = Modifier.fillMaxSize()
                                )
                            } else {
                                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                            }
                        }
                        IconButton(onClick = { refreshBookingCaptcha() }) {
                            Icon(Icons.Default.Refresh, contentDescription = "Đổi mã", tint = PrimaryBlue)
                        }
                    }
                    OutlinedTextField(
                        value = bookingCaptchaAnswer,
                        onValueChange = { bookingCaptchaAnswer = it.uppercase().take(6) },
                        label = { Text("Mã CAPTCHA") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp)
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingCaptchaRetry = null }) {
                    Text("Hủy", color = TextMuted)
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (!bookingCaptchaId.isNullOrBlank() && bookingCaptchaAnswer.isNotBlank()) {
                            submitBookingOrder(passTok, zCode, sNum, bookingCaptchaId, bookingCaptchaAnswer.trim())
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text("Xác nhận giữ ghế", fontWeight = FontWeight.Bold)
                }
            }
        )
    }
}

@Composable
private fun BookingSeatGrid(seats: List<StadiumSeat>, onSeatClick: (StadiumSeat) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val gap = 5.dp
        val minSeatWidth = 32.dp * LocalDensity.current.fontScale.coerceAtLeast(1f)
        val columns = ((maxWidth + gap) / (minSeatWidth + gap)).toInt().coerceIn(1, 8)
        val shape = RoundedCornerShape(8.dp)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            seats.chunked(columns).forEach { rowSeats ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                    rowSeats.forEach { seat ->
                        val (bg, border, fg) = when (seat.status) {
                            StadiumSeatStatus.SELECTED -> Triple(PrimaryBlue, PrimaryBlue, Color.White)
                            StadiumSeatStatus.SOLD -> Triple(Color(0xFFFEE2E2), Color(0xFFFCA5A5), Color(0xFF991B1B))
                            StadiumSeatStatus.HELD -> Triple(WarningBg, WarningBorder, WarningFg)
                            StadiumSeatStatus.AVAILABLE -> Triple(Color(0xFFDCFCE7), Color(0xFF86EFAC), Color(0xFF166534))
                        }
                        val enabled = seat.status == StadiumSeatStatus.AVAILABLE || seat.status == StadiumSeatStatus.SELECTED
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .heightIn(min = 34.dp)
                                .clip(shape)
                                .background(bg)
                                .border(1.dp, border, shape)
                                .clickable(enabled = enabled) { onSeatClick(seat) },
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = seat.number,
                                fontSize = 11.sp,
                                fontWeight = if (seat.status == StadiumSeatStatus.SELECTED) FontWeight.ExtraBold else FontWeight.Bold,
                                maxLines = 1,
                                softWrap = false,
                                color = fg
                            )
                        }
                    }
                    repeat(columns - rowSeats.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun ArenaZoneBlock(
    zone: ZoneTierInfo,
    isSelected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(12.dp),
        color = if (isSelected) Color(0xFFEFF6FF) else Color(0xFFF8FAFC),
        border = BorderStroke(if (isSelected) 1.5.dp else 1.dp, if (isSelected) PrimaryBlue else BorderLight),
        onClick = onClick
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = zone.code,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = if (isSelected) PrimaryBlue else TextDark
                )
                Text(
                    text = zone.name,
                    fontSize = 9.sp,
                    color = TextMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(
                    text = "${String.format("%,.0f", zone.price)} ₫",
                    fontSize = 10.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = if (isSelected) PrimaryBlue else TextDark
                )
                Text(
                    text = "${zone.availableSeats} trống",
                    fontSize = 9.sp,
                    color = if (zone.availableSeats > 0) SuccessFg else DangerFg,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
    }
}

@Composable
private fun SeatLegendChip(
    label: String,
    bg: Color,
    border: Color,
    textColor: Color
) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(
            modifier = Modifier
                .size(12.dp)
                .clip(RoundedCornerShape(3.dp))
                .background(bg)
                .border(1.dp, border, RoundedCornerShape(3.dp))
        )
        Text(label, fontSize = 10.sp, color = TextMuted, fontWeight = FontWeight.Medium)
    }
}
