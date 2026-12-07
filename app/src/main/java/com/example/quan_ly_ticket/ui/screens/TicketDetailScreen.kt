package com.example.quan_ly_ticket.ui.screens

import com.example.quan_ly_ticket.security.SecurityDebugLog
import android.content.Context
import android.graphics.Bitmap
import android.hardware.display.DisplayManager
import androidx.compose.animation.*
import androidx.compose.animation.core.tween
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.repeatOnLifecycle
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
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.quan_ly_ticket.data.api.ApiClient
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.data.model.Ticket
import com.example.quan_ly_ticket.data.model.TicketAvailability
import com.example.quan_ly_ticket.data.model.availabilityAt
import com.example.quan_ly_ticket.data.model.TicketProvenanceData
import com.example.quan_ly_ticket.data.model.TransferTicketRequest
import com.example.quan_ly_ticket.data.model.RecipientVerifyData
import com.example.quan_ly_ticket.data.model.VerifyRecipientRequest
import com.example.quan_ly_ticket.security.CryptoHelper
import com.example.quan_ly_ticket.security.KeystoreManager
import com.example.quan_ly_ticket.service.SecureTicketHceService
import com.example.quan_ly_ticket.ui.components.AlertType
import com.example.quan_ly_ticket.ui.components.EventCoverImage
import com.example.quan_ly_ticket.ui.components.FrostedIconButton
import com.example.quan_ly_ticket.ui.components.GlassCard
import com.example.quan_ly_ticket.ui.components.SemanticAlertBanner
import com.example.quan_ly_ticket.ui.theme.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TicketDetailScreen(
    ticket: Ticket,
    onRequireBiometric: (title: String, subtitle: String, onVerified: () -> Unit) -> Unit = { _, _, ok -> ok() },
    onCheckInDone: () -> Unit,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val securePrefs = remember { SecurePreferences(context) }

    var currentTicket by remember(ticket) { mutableStateOf<Ticket?>(ticket) }
    var statusConfirmed by remember(ticket.id) { mutableStateOf(false) }
    val canShowCheckInSuccess = ticket.status == "ACTIVE" || ticket.status == null
    val showCheckInSuccess by remember(ticket, canShowCheckInSuccess) {
        derivedStateOf { canShowCheckInSuccess && currentTicket?.status == "USED" }
    }
    val nowMillis by produceState(System.currentTimeMillis()) {
        while (isActive) {
            value = System.currentTimeMillis()
            delay(1000L)
        }
    }
    val availability = remember(currentTicket, nowMillis) {
        currentTicket?.availabilityAt(nowMillis) ?: TicketAvailability.UNAVAILABLE
    }
    val isTicketValid = availability == TicketAvailability.VALID
    val detailTicket = currentTicket ?: ticket
    val qrSeed = currentTicket?.qrSecretSeed?.takeIf { it.isNotBlank() }
    val qrSignature = currentTicket?.serverSignature?.takeIf { it.isNotBlank() }
    val qrCredentials = if (statusConfirmed && isTicketValid && ticket.id.isNotBlank() && qrSeed != null && qrSignature != null) {
        qrSeed to qrSignature
    } else {
        null
    }
    var qrBitmap by remember(ticket.id, qrCredentials) { mutableStateOf<Bitmap?>(null) }
    var currentTotpToken by remember(ticket.id, qrCredentials) { mutableStateOf("") }
    var currentTimeSlice by remember(ticket.id, qrCredentials) { mutableLongStateOf(0L) }
    var remainingSeconds by remember(ticket.id, qrCredentials) { mutableIntStateOf(CryptoHelper.QR_ROTATION_SECONDS) }
    var remainingProgress by remember(ticket.id, qrCredentials) { mutableFloatStateOf(1f) }
    var justRotatedFlash by remember(ticket.id, qrCredentials) { mutableStateOf(false) }
    var isNfcActive by remember { mutableStateOf(true) }
    var showTransferModal by remember(isTicketValid) { mutableStateOf(false) }
    var isQrShielded by remember { mutableStateOf(false) }
    var shieldReason by remember { mutableStateOf("Xác thực để mở lại mã QR.") }
    var provenance by remember { mutableStateOf<TicketProvenanceData?>(null) }
    var showProvenanceDetails by remember { mutableStateOf(false) }
    var offlineVerified by remember { mutableStateOf<Boolean?>(null) }
    val lifecycleOwner = LocalLifecycleOwner.current

    LaunchedEffect(ticket.id, lifecycleOwner) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            val api = ApiClient.getService(context)
            while (isActive && !showCheckInSuccess) {
                try {
                    val response = api.getMyTickets()
                    val tickets = response.body()?.takeIf { response.isSuccessful && it.success }?.data
                    if (tickets != null) {
                        currentTicket = tickets.find { it.id == ticket.id }
                        if (showCheckInSuccess) {
                            SecurityDebugLog.action(securePrefs.getUserRole(), "ticket_check_in", "confirmed")
                        }
                    }
                    statusConfirmed = tickets != null
                } catch (exception: Exception) {
                    if (exception is CancellationException) throw exception
                    statusConfirmed = false
                }
                delay(5000L)
            }
        }
    }

    // Tải chuỗi nguồn gốc (Provenance) & xác minh chữ ký ECDSA P-256 offline ngay trên thiết bị
    LaunchedEffect(ticket.id) {
        val pubKey = securePrefs.getServerPublicKey() ?: CryptoHelper.DEFAULT_SERVER_PUBLIC_KEY_BASE64
        if (ticket.issuedTimestamp != null && !ticket.currentOwnerId.isNullOrBlank() && ticket.serverSignature.isNotBlank()) {
            offlineVerified = withContext(Dispatchers.Default) {
                val canonical = CryptoHelper.buildTicketCanonicalString(ticket, ticket.currentOwnerId)
                CryptoHelper.verifyServerSignature(canonical, ticket.serverSignature, pubKey)
            }
        }
        try {
            val provRes = ApiClient.getService(context).getTicketProvenance(ticket.id)
            if (provRes.isSuccessful && provRes.body()?.success == true && provRes.body()?.data != null) {
                val prov = provRes.body()!!.data!!
                provenance = prov
                offlineVerified = withContext(Dispatchers.Default) {
                    CryptoHelper.verifyServerSignature(prov.canonicalString, prov.serverSignature, pubKey)
                }
            }
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
        }
    }

    // Chống Pass Vé 1: Phát hiện trình chiếu màn hình phụ / quay màn hình (DisplayManager) & Tự khóa QR khi rời ứng dụng (ON_PAUSE)
    DisposableEffect(lifecycleOwner) {
        val displayManager = context.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager
        val hasMirrorDisplay = (displayManager?.displays?.size ?: 1) > 1
        if (hasMirrorDisplay) {
            SecurityDebugLog.action(securePrefs.getUserRole(), "ticket_qr_shield", "external_display")
            isQrShielded = true
            shieldReason = "Mã QR đã khóa khi chia sẻ màn hình."
            SecureTicketHceService.activeTicketId = null
            isNfcActive = false
        }

        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE || event == Lifecycle.Event.ON_STOP) {
                // Khi kéo thanh trạng thái quay màn hình hoặc chuyển tab -> khóa mã QR ngay lập tức
                if (!isQrShielded && isTicketValid) {
                    SecurityDebugLog.action(securePrefs.getUserRole(), "ticket_qr_shield", "app_paused")
                }
                statusConfirmed = false
                isQrShielded = true
                shieldReason = "Xác thực để mở lại mã QR."
                SecureTicketHceService.activeTicketId = null
                isNfcActive = false
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    // Kích hoạt vé cho NFC HCE
    DisposableEffect(ticket.id, isTicketValid, isNfcActive) {
        SecureTicketHceService.activeTicketId = ticket.id.takeIf { isTicketValid && isNfcActive }
        onDispose {
            SecureTicketHceService.activeTicketId = null
        }
    }

    // Hiệu ứng nháy thông báo "Vừa đổi mã QR mới" trong 1.8 giây sau mỗi chu kỳ 30s
    LaunchedEffect(justRotatedFlash) {
        if (justRotatedFlash) {
            delay(1800L)
            justRotatedFlash = false
        }
    }

    // Dynamic QR & TOTP 30s countdown loop (100ms smooth progress bar + regenerate QR bitmap every 30s)
    LaunchedEffect(ticket.id, qrCredentials) {
        val (seed, signature) = qrCredentials ?: return@LaunchedEffect
        val periodMs = CryptoHelper.QR_ROTATION_SECONDS * 1000L
        var lastSlice = -1L

        while (isActive) {
            val now = System.currentTimeMillis()
            val remainMs = periodMs - (now % periodMs)
            remainingSeconds = ((remainMs + 999L) / 1000L).toInt().coerceIn(1, CryptoHelper.QR_ROTATION_SECONDS)
            remainingProgress = (remainMs.toFloat() / periodMs.toFloat()).coerceIn(0f, 1f)

            val timeSlice = now / periodMs
            if (timeSlice != lastSlice) {
                val isRotation = lastSlice != -1L
                lastSlice = timeSlice

                val token = CryptoHelper.generateLocalRotatingCode(ticket.id, seed).first
                currentTotpToken = token
                currentTimeSlice = timeSlice
                if (isRotation) {
                    justRotatedFlash = true
                }

                val qrPayload = """{"tId":"${ticket.id}","ts":$timeSlice,"totp":"$token","sig":"$signature"}"""
                SecurityDebugLog.crypto(
                    "ticket_qr_rotate", CryptoHelper.QR_MAC_ALGORITHM, "generated",
                    "period_seconds=${CryptoHelper.QR_ROTATION_SECONDS}"
                )
                try {
                    qrBitmap = withContext(Dispatchers.Default) {
                        CryptoHelper.generateQrBitmap(qrPayload, size = 512)
                    }
                } catch (e: Exception) {
                    if (e is kotlinx.coroutines.CancellationException) throw e
                    SecurityDebugLog.action(
                        securePrefs.getUserRole(), "ticket_qr_render", "failed", failed = true
                    )
                }
            }

            delay(100L)
        }
    }

    if (showCheckInSuccess) {
        TicketSuccessScreen(
            ticket = detailTicket,
            title = "Quét vé thành công",
            subtitle = "Bạn đã check-in tại cổng.",
            onGoToWallet = onCheckInDone
        )
        return
    }

    AppBackground {
        Scaffold(
            containerColor = Color.Transparent,
            contentWindowInsets = WindowInsets(0, 0, 0, 0),
            topBar = {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 10.dp)
                        .height(64.dp)
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    FrostedIconButton(
                        icon = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Quay lại",
                        onClick = onBack
                    )

                    Text(
                        text = "Chi tiết vé",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = TextDark
                    )

                    if (isTicketValid) {
                        FrostedIconButton(
                            icon = Icons.AutoMirrored.Filled.Send,
                            contentDescription = "Chuyển nhượng vé",
                            onClick = { showTransferModal = true },
                            tint = PrimaryBlue
                        )
                    } else {
                        Spacer(Modifier.size(44.dp))
                    }
                }
            }
        ) { padding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .padding(horizontal = 20.dp, vertical = 10.dp)
                    .verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                // ================= TICKET PASS (Top Navy Header + Bottom Perforated QR Section) =================
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .shadow(
                            elevation = 16.dp,
                            shape = RoundedCornerShape(25.dp),
                            ambientColor = Color(0x24243154),
                            spotColor = Color(0x24243154)
                        )
                ) {
                    // Top Card Section (Real event cover photo + subtle readability scrim)
                    val ticketStyle = remember(detailTicket.eventTitle) { posterStyleForEvent(detailTicket.eventTitle) }
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomStart = 8.dp, bottomEnd = 8.dp))
                    ) {
                        EventCoverImage(
                            url = ticketStyle.imageUrl,
                            fallbackColor = PrimaryNavy,
                            modifier = Modifier.matchParentSize()
                        )
                        Box(
                            modifier = Modifier
                                .matchParentSize()
                                .background(
                                    androidx.compose.ui.graphics.Brush.verticalGradient(
                                        listOf(Color(0x660F172A), Color(0xCC0F172A))
                                    )
                                )
                        )
                        Column(modifier = Modifier.fillMaxWidth().padding(18.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = (detailTicket.eventTitle ?: "Sự kiện").uppercase(),
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = Color(0xFFD7E0FF),
                                    letterSpacing = 1.sp,
                                    modifier = Modifier.weight(1f)
                                )
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = (if (isTicketValid) Color(0xFF10B981) else Color.White).copy(alpha = 0.25f)
                                ) {
                                    Text(
                                        text = availability.label,
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.ExtraBold,
                                        color = if (isTicketValid) Color(0xFF6EE7B7) else Color.White,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                    )
                                }
                            }
                            Spacer(modifier = Modifier.height(8.dp))
                            Text(
                                text = if (detailTicket.ticketCode.isNotBlank()) "Vé ${detailTicket.ticketCode}" else "Vé sự kiện",
                                fontSize = 19.sp,
                                fontWeight = FontWeight.ExtraBold,
                                color = Color.White
                            )
                            val formattedTime = remember(detailTicket.eventStartTime) {
                                formatEventTime(detailTicket.eventStartTime)
                            }
                            val ticketInfo = listOfNotNull(
                                formattedTime,
                                detailTicket.eventLocation?.takeIf { it.isNotBlank() }
                            )
                            if (ticketInfo.isNotEmpty()) {
                                Spacer(modifier = Modifier.height(17.dp))
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    ticketInfo.forEach { info ->
                                        Text(
                                            text = info,
                                            fontSize = 11.sp,
                                            color = Color(0xFFD7E0FF),
                                            fontWeight = FontWeight.Medium
                                        )
                                    }
                                }
                            }
                            val zone = provenance?.seatZone ?: detailTicket.seatZone
                            val seat = provenance?.seatNumber ?: detailTicket.seatNumber
                            val seatInfo = listOfNotNull(
                                zone?.takeIf { it.isNotBlank() }?.let { "Khu $it" },
                                seat?.takeIf { it.isNotBlank() }?.let { "Ghế $it" }
                            ).joinToString(" · ")
                            if (seatInfo.isNotEmpty()) {
                                Text(
                                    text = seatInfo,
                                    modifier = Modifier.padding(top = 6.dp),
                                    fontSize = 11.sp,
                                    color = Color(0xFFD7E0FF),
                                    fontWeight = FontWeight.Medium
                                )
                            }
                        }
                    }

                    if (qrCredentials != null) {
                        // Bottom Perforated QR Section with Cutout Semicircles
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(topStart = 10.dp, topEnd = 10.dp, bottomStart = 25.dp, bottomEnd = 25.dp))
                                .background(Color.White)
                                .padding(vertical = 16.dp, horizontal = 18.dp)
                        ) {
                            // Left & Right Semicircular notches
                            Box(
                                modifier = Modifier
                                    .size(18.dp)
                                    .align(Alignment.TopStart)
                                    .offset(x = (-27).dp, y = (-25).dp)
                                    .clip(CircleShape)
                                    .background(AppShellBg)
                            )
                            Box(
                                modifier = Modifier
                                    .size(18.dp)
                                    .align(Alignment.TopEnd)
                                    .offset(x = 27.dp, y = (-25).dp)
                                    .clip(CircleShape)
                                    .background(AppShellBg)
                            )

                            Column(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                val isUrgent = remainingSeconds <= 5
                                val isWarning = remainingSeconds in 6..10
                                val countdownAccent by animateColorAsState(
                                    targetValue = when {
                                        justRotatedFlash -> AccentMint
                                        isUrgent -> DangerFg
                                        isWarning -> Color(0xFFD97706)
                                        else -> PrimaryBlue
                                    },
                                    animationSpec = tween(250),
                                    label = "qr_countdown_accent"
                                )

                                if (!isQrShielded) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .size(8.dp)
                                                    .clip(CircleShape)
                                                    .background(countdownAccent)
                                            )
                                            Text(
                                                text = "Mã QR Động (Xoay vòng 30s)",
                                                fontSize = 11.5.sp,
                                                fontWeight = FontWeight.ExtraBold,
                                                color = TextDark
                                            )
                                        }

                                        Surface(
                                            shape = RoundedCornerShape(99.dp),
                                            color = countdownAccent.copy(alpha = 0.12f)
                                        ) {
                                            Text(
                                                text = if (justRotatedFlash) "✓ Vừa đổi mã mới" else "Đổi sau ${remainingSeconds}s",
                                                fontSize = 10.5.sp,
                                                fontWeight = FontWeight.ExtraBold,
                                                fontFamily = FontFamily.Monospace,
                                                color = countdownAccent,
                                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
                                            )
                                        }
                                    }
                                    Spacer(modifier = Modifier.height(12.dp))
                                }

                                // Interactive QR Code Box with Anti-Pass Privacy Shield & Live Rotation Highlight
                                val qrBorderColor by animateColorAsState(
                                    targetValue = when {
                                        isQrShielded -> Color(0xFFEF4444)
                                        justRotatedFlash -> AccentMint
                                        isUrgent -> Color(0xFFFCA5A5)
                                        else -> Color(0xFFE5E8EF)
                                    },
                                    animationSpec = tween(250),
                                    label = "qr_border_tint"
                                )
                                Box(
                                    modifier = Modifier
                                        .size(216.dp)
                                        .clip(RoundedCornerShape(18.dp))
                                        .background(if (isQrShielded) Color(0xFF0F172A) else Color.White)
                                        .border(
                                            width = if (justRotatedFlash) 2.2.dp else 1.5.dp,
                                            color = qrBorderColor,
                                            shape = RoundedCornerShape(18.dp)
                                        )
                                        .padding(14.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    if (isQrShielded) {
                                        Column(
                                            horizontalAlignment = Alignment.CenterHorizontally,
                                            verticalArrangement = Arrangement.Center,
                                            modifier = Modifier.fillMaxSize()
                                        ) {
                                            Icon(
                                                imageVector = Icons.Default.VisibilityOff,
                                                contentDescription = null,
                                                tint = Color(0xFFF87171),
                                                modifier = Modifier.size(34.dp)
                                            )
                                            Spacer(modifier = Modifier.height(6.dp))
                                            Text(
                                                text = "Mã QR đã khóa",
                                                fontSize = 11.sp,
                                                fontWeight = FontWeight.ExtraBold,
                                                color = Color.White
                                            )
                                            Text(
                                                text = shieldReason,
                                                fontSize = 9.sp,
                                                color = Color(0xFFCBD5E1),
                                                lineHeight = 12.sp,
                                                modifier = Modifier.padding(top = 4.dp, bottom = 8.dp)
                                            )
                                            Button(
                                                onClick = {
                                                    onRequireBiometric(
                                                        "Mở khóa Mã QR Vé",
                                                        "Xác thực để hiển thị lại mã QR"
                                                    ) {
                                                        SecurityDebugLog.action(
                                                            securePrefs.getUserRole(), "ticket_qr_shield", "unlocked"
                                                        )
                                                        isQrShielded = false
                                                        isNfcActive = true
                                                    }
                                                },
                                                shape = RoundedCornerShape(10.dp),
                                                colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue),
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                                modifier = Modifier.height(30.dp)
                                            ) {
                                                Text("Mở lại mã QR", fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                            }
                                        }
                                    } else if (qrBitmap != null) {
                                        Image(
                                            bitmap = qrBitmap!!.asImageBitmap(),
                                            contentDescription = "Mã QR soát vé",
                                            modifier = Modifier.fillMaxSize()
                                        )
                                    } else {
                                        CircularProgressIndicator(
                                            color = PrimaryBlue,
                                            modifier = Modifier.size(36.dp)
                                        )
                                    }
                                }

                                // Thanh đếm ngược 30s Reset + Mã định danh động HMAC-TOTP trực quan
                                if (!isQrShielded && currentTotpToken.isNotBlank()) {
                                    Spacer(modifier = Modifier.height(13.dp))

                                    // 1. Thanh tiến trình 30 giây rút dần mượt mà & tự nạp đầy khi đổi QR
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(7.dp)
                                            .clip(RoundedCornerShape(99.dp))
                                            .background(Color(0xFFE2E8F0))
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .fillMaxHeight()
                                                .fillMaxWidth(remainingProgress)
                                                .clip(RoundedCornerShape(99.dp))
                                                .background(
                                                    Brush.horizontalGradient(
                                                        colors = when {
                                                            isUrgent -> listOf(Color(0xFFEF4444), Color(0xFFF97316))
                                                            isWarning -> listOf(Color(0xFFF59E0B), Color(0xFFEAB308))
                                                            else -> listOf(PrimaryBlue, AccentMint)
                                                        }
                                                    )
                                                )
                                        )
                                    }

                                    Spacer(modifier = Modifier.height(10.dp))

                                    // 2. Hộp hiển thị Mã Động HMAC-SHA256 TOTP nền trắng tinh tế (4 cụm OTP tự nhảy mỗi 30 giây)
                                    val totpChunks = remember(currentTotpToken) {
                                        currentTotpToken.uppercase().chunked(4)
                                    }
                                    val cardBorderColor by animateColorAsState(
                                        targetValue = if (justRotatedFlash) AccentMint else Color(0xFFE2E8F0),
                                        animationSpec = tween(250),
                                        label = "totp_card_border"
                                    )
                                    Column(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .shadow(
                                                elevation = 4.dp,
                                                shape = RoundedCornerShape(16.dp),
                                                ambientColor = Color(0x140F172A),
                                                spotColor = Color(0x140F172A)
                                            )
                                            .clip(RoundedCornerShape(16.dp))
                                            .background(Color.White)
                                            .border(
                                                width = if (justRotatedFlash) 1.5.dp else 1.dp,
                                                color = cardBorderColor,
                                                shape = RoundedCornerShape(16.dp)
                                            )
                                            .padding(horizontal = 12.dp, vertical = 10.dp),
                                        verticalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                                            ) {
                                                Box(
                                                    modifier = Modifier
                                                        .size(22.dp)
                                                        .clip(RoundedCornerShape(7.dp))
                                                        .background(if (justRotatedFlash) MintBg else InfoBg),
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    Icon(
                                                        imageVector = Icons.Default.Autorenew,
                                                        contentDescription = null,
                                                        tint = if (justRotatedFlash) AccentMint else PrimaryBlue,
                                                        modifier = Modifier.size(13.dp)
                                                    )
                                                }
                                                Text(
                                                    text = "MÃ ĐỘNG HMAC-TOTP",
                                                    fontSize = 9.5.sp,
                                                    fontWeight = FontWeight.ExtraBold,
                                                    color = TextDark,
                                                    letterSpacing = 0.5.sp
                                                )
                                            }
                                            Surface(
                                                shape = RoundedCornerShape(99.dp),
                                                color = if (justRotatedFlash) MintBg else Color(0xFFF1F5F9)
                                            ) {
                                                Text(
                                                    text = if (justRotatedFlash) "✓ MÃ MỚI" else "CHU KỲ #${currentTimeSlice % 100000}",
                                                    fontSize = 8.5.sp,
                                                    fontFamily = FontFamily.Monospace,
                                                    fontWeight = FontWeight.ExtraBold,
                                                    color = if (justRotatedFlash) MintText else TextMuted,
                                                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.5.dp)
                                                )
                                            }
                                        }

                                        AnimatedContent(
                                            targetState = totpChunks,
                                            transitionSpec = {
                                                (fadeIn(tween(220)) + slideInVertically(tween(220)) { it / 2 }) togetherWith
                                                    (fadeOut(tween(150)) + slideOutVertically(tween(150)) { -it / 2 })
                                            },
                                            label = "totp_code_flip"
                                        ) { chunks ->
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                                            ) {
                                                chunks.forEach { block ->
                                                    Box(
                                                        modifier = Modifier
                                                            .weight(1f)
                                                            .clip(RoundedCornerShape(10.dp))
                                                            .background(if (justRotatedFlash) MintBg else Color(0xFFF8FAFC))
                                                            .border(
                                                                width = 1.dp,
                                                                color = if (justRotatedFlash) SuccessBorder else Color(0xFFE2E8F0),
                                                                shape = RoundedCornerShape(10.dp)
                                                            )
                                                            .padding(vertical = 7.dp),
                                                        contentAlignment = Alignment.Center
                                                    ) {
                                                        Text(
                                                            text = block,
                                                            fontSize = 13.sp,
                                                            fontFamily = FontFamily.Monospace,
                                                            fontWeight = FontWeight.ExtraBold,
                                                            color = if (justRotatedFlash) MintText else PrimaryNavy,
                                                            letterSpacing = 0.6.sp
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    } else if (isTicketValid) {
                        Text(
                            text = if (statusConfirmed) "Dữ liệu vé chưa đủ để hiển thị mã QR."
                            else "Cần kết nối máy chủ để xác nhận vé trước khi hiển thị mã QR.",
                            modifier = Modifier.fillMaxWidth().background(Color.White).padding(16.dp),
                            fontSize = 12.sp,
                            color = TextMuted
                        )
                    }
                }

                if (isTicketValid) {
                    // ================= NFC STATUS CARD =================
                    GlassCard(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { isNfcActive = !isNfcActive },
                        shape = RoundedCornerShape(18.dp),
                        backgroundColor = if (isNfcActive) Color(0xFFEAF4FF) else Color(0xFFF0F2F6)
                    ) {
                        Row(
                            modifier = Modifier.padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(42.dp)
                                    .clip(RoundedCornerShape(14.dp))
                                    .background(Color.White),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Nfc,
                                    contentDescription = null,
                                    tint = PrimaryBlue,
                                    modifier = Modifier.size(24.dp)
                                )
                            }

                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = if (isNfcActive) "Soát vé bằng cách chạm" else "Soát vé bằng cách chạm đã tắt",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = Color(0xFF234C85)
                                )
                                Text(
                                    text = "Đưa điện thoại sát máy soát vé",
                                    fontSize = 10.sp,
                                    color = Color(0xFF234C85).copy(alpha = 0.8f),
                                    modifier = Modifier.padding(top = 2.dp)
                                )
                            }

                            Surface(
                                shape = RoundedCornerShape(6.dp),
                                color = Color.White.copy(alpha = 0.9f)
                            ) {
                                Text(
                                    text = if (isNfcActive) "SẴN SÀNG" else "BẬT",
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = PrimaryBlue,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                )
                            }
                        }
                    }
                }

                if (isTicketValid && offlineVerified == false) {
                    SemanticAlertBanner(
                        type = AlertType.WARNING,
                        message = "Không thể xác minh vé trên thiết bị này."
                    )
                }

                if (provenance?.transfers?.isNotEmpty() == true) {
                    // ================= OWNERSHIP PROVENANCE CHAIN =================
                    GlassCard(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(18.dp),
                        onClick = { showProvenanceDetails = !showProvenanceDetails }
                    ) {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "Lịch sử chuyển nhượng",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = TextDark
                                )
                                Icon(
                                    imageVector = if (showProvenanceDetails) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                                    contentDescription = null,
                                    tint = TextMuted
                                )
                            }
                            val prov = provenance
                            Text(
                                text = if (prov != null) {
                                    "Chủ gốc: ${prov.originalOwnerName} (${prov.originalOwnerEmailMasked}) · ${prov.transfers.size} lần chuyển"
                                } else {
                                    "Đang tải chuỗi nguồn gốc vé từ máy chủ..."
                                },
                                fontSize = 10.sp,
                                color = TextMuted
                            )
                            AnimatedVisibility(visible = showProvenanceDetails && prov != null) {
                                prov?.let { p ->
                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        HorizontalDivider(color = BorderLight)
                                        Text(
                                            text = "• Khởi tạo gốc: ${p.originalOwnerName} (${p.originalOwnerEmailMasked})",
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            color = TextDark
                                        )
                                        p.transfers.forEachIndexed { idx, hop ->
                                            Text(
                                                text = "• Chuyển #${idx + 1}: ${hop.fromName} → ${hop.toName} (${hop.toEmailMasked})",
                                                fontSize = 11.sp,
                                                color = PrimaryBlue,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }

    // ================= TRANSFER MODAL: 3 BƯỚC XÁC THỰC (Verify recipient -> Confirm -> Biometric + TEE signature) =================
    if (isTicketValid && showTransferModal) {
        SecureTransferSheet(
            ticket = ticket,
            onDismiss = { showTransferModal = false },
            onRequireBiometric = onRequireBiometric,
            onTransferred = {
                showTransferModal = false
                onBack()
            }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SecureTransferSheet(
    ticket: Ticket,
    onDismiss: () -> Unit,
    onRequireBiometric: (title: String, subtitle: String, onVerified: () -> Unit) -> Unit,
    onTransferred: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var step by remember { mutableIntStateOf(1) }
    var recipientEmail by remember { mutableStateOf("") }
    var recipient by remember { mutableStateOf<RecipientVerifyData?>(null) }
    var errorText by remember { mutableStateOf<String?>(null) }
    var isBusy by remember { mutableStateOf(false) }
    var confirmNoPayment by remember { mutableStateOf(false) }
    var confirmIdentity by remember { mutableStateOf(false) }
    var typedCode by remember { mutableStateOf("") }
    var resultMessage by remember { mutableStateOf<String?>(null) }

    val expectedCode = ticket.ticketCode.takeLast(4).uppercase()
    val transferCount = ticket.transferCount ?: 0

    ModalBottomSheet(
        onDismissRequest = { if (!isBusy) onDismiss() },
        containerColor = Color.White,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 24.dp)
                .padding(bottom = 32.dp)
                .verticalScroll(rememberScrollState())
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Default.Fingerprint, contentDescription = null, tint = PrimaryBlue)
                Text("Chuyển nhượng vé an toàn", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)
            }

            // Step indicator
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                listOf("Xác minh", "Xác nhận", "Ký số").forEachIndexed { idx, label ->
                    val active = step >= idx + 1
                    Column(modifier = Modifier.weight(1f)) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(4.dp)
                                .clip(RoundedCornerShape(2.dp))
                                .background(if (active) PrimaryBlue else Color(0xFFE2E8F0))
                        )
                        Text(
                            "${idx + 1}. $label", fontSize = 10.sp,
                            fontWeight = if (active) FontWeight.ExtraBold else FontWeight.Medium,
                            color = if (active) PrimaryBlue else TextMuted,
                            modifier = Modifier.padding(top = 4.dp)
                        )
                    }
                }
            }

            // Anti-scalping info
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = Color(0xFFFFF7ED),
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp)
            ) {
                Text(
                    "Vé ${ticket.ticketCode} đã chuyển $transferCount/2 lần. Mỗi vé chỉ được chuyển tối đa 2 lần để chống phe vé. " +
                        "Sau khi chuyển, mã QR & NFC trên máy bạn sẽ hết hiệu lực ngay lập tức.",
                    fontSize = 10.sp, color = Color(0xFF9A3412), lineHeight = 14.sp,
                    modifier = Modifier.padding(10.dp)
                )
            }

            if (errorText != null) {
                Surface(
                    shape = RoundedCornerShape(10.dp), color = Color(0xFFFEE2E2),
                    modifier = Modifier.fillMaxWidth().padding(top = 10.dp)
                ) {
                    Text(errorText!!, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                        color = Color(0xFFB91C1C), modifier = Modifier.padding(10.dp))
                }
            }

            when (step) {
                // ---------- BƯỚC 1: Tra cứu người nhận ----------
                1 -> {
                    Text("Email tài khoản người nhận", fontSize = 11.sp, fontWeight = FontWeight.Bold,
                        color = Color(0xFF6F7788), modifier = Modifier.padding(top = 16.dp, bottom = 6.dp))
                    OutlinedTextField(
                        value = recipientEmail,
                        onValueChange = { recipientEmail = it; errorText = null },
                        placeholder = { Text("vd: friend@example.com") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp)
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        listOf(
                            "Hoàng Nam" to "friend@example.com",
                            "Khánh Linh" to "linh.pham@secureticket.com",
                            "Minh Khoa" to "minhkhoa.le@gmail.com"
                        ).forEach { (label, mail) ->
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = if (recipientEmail.equals(mail, true)) Color(0xFFDBEAFE) else Color(0xFFF1F5F9),
                                modifier = Modifier.clickable { recipientEmail = mail; errorText = null }
                            ) {
                                Text(
                                    label, fontSize = 10.sp, fontWeight = FontWeight.Bold,
                                    color = if (recipientEmail.equals(mail, true)) PrimaryBlue else TextDark,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp)
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    Button(
                        onClick = {
                            val email = recipientEmail.trim().lowercase()
                            if (!android.util.Patterns.EMAIL_ADDRESS.matcher(email).matches()) {
                                errorText = "Email không hợp lệ."
                                return@Button
                            }
                            isBusy = true
                            scope.launch {
                                try {
                                    val res = ApiClient.getService(context)
                                        .verifyRecipient(VerifyRecipientRequest(email, ticket.id))
                                    val body = res.body()
                                    if (res.isSuccessful && body?.success == true && body.data != null) {
                                        if (!body.data.canTransfer) {
                                            errorText = "Vé đã đạt giới hạn chuyển nhượng (${body.data.maxTransfers} lần)."
                                        } else {
                                            recipient = body.data
                                            step = 2
                                        }
                                    } else {
                                        errorText = parseError(res.errorBody()?.string()) ?: body?.error
                                            ?: "Không tìm thấy người nhận (${res.code()})"
                                    }
                                } catch (e: Exception) {
                                    if (e is kotlinx.coroutines.CancellationException) throw e
                                    errorText = "Lỗi kết nối: ${e.message}"
                                } finally {
                                    isBusy = false
                                }
                            }
                        },
                        enabled = !isBusy && recipientEmail.isNotBlank(),
                        modifier = Modifier.fillMaxWidth().height(48.dp),
                        shape = RoundedCornerShape(15.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue)
                    ) {
                        if (isBusy) CircularProgressIndicator(color = Color.White, modifier = Modifier.size(20.dp))
                        else Text("Tra cứu & xác minh người nhận", fontWeight = FontWeight.ExtraBold)
                    }
                }

                // ---------- BƯỚC 2: Xác nhận danh tính + cảnh báo lừa đảo ----------
                2 -> {
                    val r = recipient!!
                    GlassCard(
                        modifier = Modifier.fillMaxWidth().padding(top = 14.dp),
                        shape = RoundedCornerShape(16.dp),
                        backgroundColor = Color(0xFFF0F7FF)
                    ) {
                        Row(modifier = Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier.size(44.dp).clip(CircleShape).background(PrimaryBlue),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    r.fullName.split(" ").filter { it.isNotBlank() }.takeLast(2)
                                        .joinToString("") { it.first().uppercase() },
                                    color = Color.White, fontWeight = FontWeight.ExtraBold
                                )
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(r.fullName, fontSize = 14.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)
                                Text(r.email, fontSize = 11.sp, color = TextMuted)
                                Text("SĐT: ${r.phoneMasked ?: "Ẩn"}", fontSize = 11.sp, color = TextMuted)
                            }
                        }
                        Row(
                            modifier = Modifier.padding(start = 14.dp, end = 14.dp, bottom = 12.dp),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            StatusChip(if (r.kycVerified) "Tài khoản đã xác minh" else "Chưa xác minh", r.kycVerified)
                            StatusChip(if (r.isDeviceBound) "Thiết bị đã xác minh" else "Chưa xác minh thiết bị", r.isDeviceBound)
                        }
                    }

                    SemanticAlertBanner(
                        type = AlertType.ERROR,
                        title = "Cảnh báo lừa đảo",
                        message = "SecureTicket KHÔNG BAO GIỜ yêu cầu bạn chuyển vé để \"xác minh\", " +
                            "\"nhận thưởng\" hay \"hoàn tiền\". Chỉ chuyển vé cho người bạn quen biết. Giao dịch không thể hoàn tác.",
                        modifier = Modifier.padding(top = 12.dp)
                    )

                    CheckRow(confirmIdentity, { confirmIdentity = it },
                        "Tôi xác nhận đúng người nhận là ${r.fullName}")
                    CheckRow(confirmNoPayment, { confirmNoPayment = it },
                        "Tôi không bị ai yêu cầu chuyển vé để nhận tiền/thưởng")

                    Text("Nhập 4 ký tự cuối mã vé ($expectedCode) để xác nhận", fontSize = 11.sp,
                        fontWeight = FontWeight.Bold, color = Color(0xFF6F7788),
                        modifier = Modifier.padding(top = 10.dp, bottom = 6.dp))
                    OutlinedTextField(
                        value = typedCode,
                        onValueChange = { typedCode = it.uppercase().take(4) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp),
                        textStyle = LocalTextStyle.current.copy(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
                    )

                    Spacer(Modifier.height(14.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        OutlinedButton(
                            onClick = { step = 1; recipient = null; typedCode = ""; confirmIdentity = false; confirmNoPayment = false },
                            modifier = Modifier.weight(1f).height(48.dp),
                            shape = RoundedCornerShape(15.dp)
                        ) { Text("Quay lại") }
                        Button(
                            onClick = { errorText = null; step = 3 },
                            enabled = confirmIdentity && confirmNoPayment && typedCode == expectedCode,
                            modifier = Modifier.weight(1.6f).height(48.dp),
                            shape = RoundedCornerShape(15.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue)
                        ) { Text("Tiếp tục", fontWeight = FontWeight.ExtraBold) }
                    }
                }

                // ---------- BƯỚC 3: Sinh trắc học + ký ECDSA trong TEE ----------
                3 -> {
                    val r = recipient!!
                    if (resultMessage != null) {
                        Column(
                            modifier = Modifier.fillMaxWidth().padding(top = 20.dp),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            Box(
                                modifier = Modifier.size(72.dp).clip(CircleShape).background(Color(0xFFDCFCE7)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(Icons.Default.Check, null, tint = Color(0xFF15803D), modifier = Modifier.size(40.dp))
                            }
                            Text("Đã chuyển vé cho ${r.fullName}", fontSize = 16.sp, fontWeight = FontWeight.ExtraBold,
                                color = TextDark, modifier = Modifier.padding(top = 12.dp))
                            Text(resultMessage!!, fontSize = 11.sp, color = TextMuted,
                                modifier = Modifier.padding(top = 6.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                            Spacer(Modifier.height(18.dp))
                            Button(
                                onClick = onTransferred,
                                modifier = Modifier.fillMaxWidth().height(48.dp),
                                shape = RoundedCornerShape(15.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue)
                            ) { Text("Xong", fontWeight = FontWeight.ExtraBold) }
                        }
                    } else {
                        Text(
                            "Xác thực để xác nhận chuyển vé cho ${r.fullName}.",
                            fontSize = 11.sp, color = TextMuted, lineHeight = 16.sp,
                            modifier = Modifier.padding(top = 14.dp)
                        )
                        Spacer(Modifier.height(16.dp))
                        Button(
                            onClick = {
                                onRequireBiometric(
                                    "Xác nhận chuyển nhượng vé",
                                    "Chuyển vé ${ticket.ticketCode} cho ${r.fullName}"
                                ) {
                                    isBusy = true
                                    errorText = null
                                    scope.launch {
                                        try {
                                            val clientNonce = UUID.randomUUID().toString().replace("-", "")
                                            val timestamp = System.currentTimeMillis() / 1000L
                                            val sig = withContext(Dispatchers.Default) {
                                                KeystoreManager.signTransferPayload(ticket.id, r.email, clientNonce, timestamp)
                                            }
                                            val res = ApiClient.getService(context).transferTicket(
                                                TransferTicketRequest(
                                                    ticketId = ticket.id,
                                                    recipientEmail = r.email.lowercase(),
                                                    clientNonce = clientNonce,
                                                    timestamp = timestamp,
                                                    deviceSignature = sig
                                                )
                                            )
                                            if (res.isSuccessful && res.body()?.success == true) {
                                                SecureTicketHceService.activeTicketId = null
                                                // Xóa vé khỏi kho mã hóa cục bộ
                                                try {
                                                    val vault = com.example.quan_ly_ticket.data.local.EncryptedTicketVault(context)
                                                    vault.saveTicketsEncrypted(vault.loadTicketsDecrypted().filter { it.id != ticket.id })
                                                } catch (_: Exception) { }
                                                resultMessage = "Chuyển nhượng vé thành công! Mã QR cũ trên máy bạn đã hết hiệu lực."
                                            } else {
                                                errorText = parseError(res.errorBody()?.string()) ?: res.body()?.error
                                                    ?: "Lỗi chuyển nhượng (${res.code()})"
                                            }
                                        } catch (e: Exception) {
                                            if (e is kotlinx.coroutines.CancellationException) throw e
                                            errorText = "Lỗi: ${e.message}"
                                        } finally {
                                            isBusy = false
                                        }
                                    }
                                }
                            },
                            enabled = !isBusy,
                            modifier = Modifier.fillMaxWidth().height(50.dp),
                            shape = RoundedCornerShape(15.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue)
                        ) {
                            if (isBusy) CircularProgressIndicator(color = Color.White, modifier = Modifier.size(20.dp))
                            else {
                                Icon(Icons.Default.Fingerprint, null, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(8.dp))
                                Text("Xác thực và chuyển vé", fontWeight = FontWeight.ExtraBold)
                            }
                        }
                        TextButton(onClick = { step = 2 }, enabled = !isBusy, modifier = Modifier.fillMaxWidth()) {
                            Text("Quay lại")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StatusChip(label: String, ok: Boolean) {
    Surface(shape = RoundedCornerShape(8.dp), color = if (ok) Color(0xFFDCFCE7) else Color(0xFFFEF3C7)) {
        Text(label, fontSize = 9.sp, fontWeight = FontWeight.ExtraBold,
            color = if (ok) Color(0xFF15803D) else Color(0xFF92400E),
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
    }
}

@Composable
private fun CheckRow(checked: Boolean, onChange: (Boolean) -> Unit, label: String) {
    Row(
        modifier = Modifier.fillMaxWidth().clickable { onChange(!checked) }.padding(top = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Checkbox(checked = checked, onCheckedChange = onChange)
        Text(label, fontSize = 11.sp, color = TextDark)
    }
}

private fun parseError(raw: String?): String? = try {
    if (raw.isNullOrBlank()) null
    else com.google.gson.JsonParser.parseString(raw).asJsonObject.get("error")?.asString
} catch (_: Exception) { null }
