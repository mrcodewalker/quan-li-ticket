package com.example.quan_ly_ticket.ui.screens

import android.widget.Toast
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.automirrored.filled.ReceiptLong
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.quan_ly_ticket.data.api.ApiClient
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.data.model.*
import com.example.quan_ly_ticket.ui.components.AlertType
import com.example.quan_ly_ticket.ui.components.EventCardSkeleton
import com.example.quan_ly_ticket.ui.components.EventCoverImage
import com.example.quan_ly_ticket.ui.components.FrostedCapsuleBottomNav
import com.example.quan_ly_ticket.ui.components.GlassCard
import com.example.quan_ly_ticket.ui.components.LogoutConfirmationDialog
import com.example.quan_ly_ticket.ui.components.NavTabItem
import com.example.quan_ly_ticket.ui.components.SemanticAlertBanner
import com.example.quan_ly_ticket.ui.theme.*
import kotlinx.coroutines.launch
import java.text.DecimalFormat

/**
 * Cổng Quản Trị Ban Tổ Chức Sự Kiện (RBAC: ORGANIZER / ADMIN)
 * - Tab 1: Tổng quan Doanh thu, Quản lý & Tạo Sự kiện mới, Đóng/Mở bán vé.
 * - Tab 2: Quản lý Vé phát hành & Thu hồi vé gian lận / phe vé tức thì (Yêu cầu Face ID / Vân tay).
 * - Tab 3: Trung tâm Giám sát An ninh (SIEM Audit Logs) theo dõi tấn công Replay, Webhook, Anti-Scalping.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrganizerDashboardScreen(
    onOpenScanner: () -> Unit,
    onRequireBiometric: (title: String, subtitle: String, onVerified: () -> Unit) -> Unit,
    onLogout: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val securePrefs = remember { SecurePreferences(context) }
    val formatter = remember { DecimalFormat("#,###") }

    var activeTab by remember { mutableIntStateOf(0) } // 0=Events, 1=Tickets/Revoke, 2=SIEM Audit
    var isLoading by remember { mutableStateOf(true) }
    var dashboard by remember { mutableStateOf(OrganizerDashboardData()) }
    var auditLogs by remember { mutableStateOf<List<SecurityAuditLogItem>>(emptyList()) }
    var severityFilter by remember { mutableStateOf("ALL") }
    var showCreateEventSheet by remember { mutableStateOf(false) }
    var showLogoutConfirmation by remember { mutableStateOf(false) }

    fun loadAll() {
        isLoading = true
        scope.launch {
            try {
                val api = ApiClient.getService(context)
                val dashRes = api.getOrganizerDashboard()
                if (dashRes.isSuccessful && dashRes.body()?.success == true && dashRes.body()?.data != null) {
                    dashboard = dashRes.body()!!.data!!
                }
                val auditRes = api.getSecurityAuditLogs()
                if (auditRes.isSuccessful && auditRes.body()?.success == true && auditRes.body()?.data != null) {
                    auditLogs = auditRes.body()!!.data!!
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Toast.makeText(context, "Lỗi tải dữ liệu BTC: ${e.message}", Toast.LENGTH_SHORT).show()
            } finally {
                isLoading = false
            }
        }
    }

    LaunchedEffect(Unit) { loadAll() }

    val orgTabs = remember {
        listOf(
            NavTabItem("Sự kiện", Icons.Default.Event),
            NavTabItem("Thu hồi vé", Icons.Default.GppBad),
            NavTabItem("Nhật ký an ninh", Icons.Default.Shield)
        )
    }

    AppBackground {
        Box(modifier = Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp)
                    .padding(top = 16.dp, bottom = 104.dp),
                verticalArrangement = Arrangement.spacedBy(24.dp)
            ) {
                OrganizerHeader(
                    fullName = securePrefs.getUserFullName() ?: "Ban Tổ Chức",
                    isLoading = isLoading,
                    onRefresh = ::loadAll,
                    onLogout = { showLogoutConfirmation = true }
                )

                AnimatedContent(
                    targetState = activeTab,
                    transitionSpec = {
                        val direction = if (targetState >= initialState) 1 else -1
                        (fadeIn(animationSpec = tween(200, easing = FastOutSlowInEasing)) +
                            slideInHorizontally(animationSpec = tween(220, easing = FastOutSlowInEasing)) {
                                direction * (it / 16)
                            }) togetherWith
                            fadeOut(animationSpec = tween(140, easing = FastOutSlowInEasing))
                    },
                    label = "org_tab_transition"
                ) { tab ->
                    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                        when (tab) {
                            0 -> OrganizerOverview(
                                dashboard = dashboard,
                                formatter = formatter,
                                isLoading = isLoading,
                                onCreateEvent = { showCreateEventSheet = true },
                                onOpenScanner = onOpenScanner,
                                onToggleEvent = { event, isOpen ->
                                    val nextStatus = if (isOpen) "CANCELLED" else "UPCOMING"
                                    scope.launch {
                                        try {
                                            val response = ApiClient.getService(context)
                                                .updateEventStatus(event.id, UpdateEventStatusRequest(nextStatus))
                                            if (response.isSuccessful) {
                                                Toast.makeText(context, if (isOpen) "Đã tạm khóa bán vé" else "Đã mở bán lại", Toast.LENGTH_SHORT).show()
                                                loadAll()
                                            }
                                        } catch (_: Exception) { }
                                    }
                                }
                            )
                            1 -> OrganizerTickets(
                                dashboard = dashboard,
                                isLoading = isLoading,
                                onRevoke = { ticket ->
                                    onRequireBiometric(
                                        "Xác nhận Thu hồi Vé Gian lận",
                                        "Vô hiệu hóa vĩnh viễn vé ${ticket.ticketCode} & hủy mã QR động"
                                    ) {
                                        scope.launch {
                                            try {
                                                val response = ApiClient.getService(context)
                                                    .revokeTicket(ticket.id, RevokeTicketRequest("BTC thu hồi nghi vấn phe vé / gian lận"))
                                                if (response.isSuccessful && response.body()?.success == true) {
                                                    Toast.makeText(context, "Đã thu hồi vé ${ticket.ticketCode}!", Toast.LENGTH_LONG).show()
                                                    loadAll()
                                                } else {
                                                    Toast.makeText(context, response.body()?.error ?: "Lỗi thu hồi", Toast.LENGTH_SHORT).show()
                                                }
                                            } catch (exception: Exception) {
                                                if (exception is kotlinx.coroutines.CancellationException) throw exception
                                                Toast.makeText(context, "Lỗi: ${exception.message}", Toast.LENGTH_SHORT).show()
                                            }
                                        }
                                    }
                                }
                            )
                            else -> OrganizerAuditLogs(
                                logs = auditLogs,
                                selectedSeverity = severityFilter,
                                onSeveritySelected = { severityFilter = it }
                            )
                        }
                    }
                }
            }

            FrostedCapsuleBottomNav(
                items = orgTabs,
                selectedIndex = activeTab,
                onSelect = { activeTab = it },
                modifier = Modifier.align(Alignment.BottomCenter)
            )
        }
    }

    if (showLogoutConfirmation) {
        LogoutConfirmationDialog(
            onDismiss = { showLogoutConfirmation = false },
            onConfirm = {
                showLogoutConfirmation = false
                scope.launch {
                    try {
                        securePrefs.getRefreshToken()?.let {
                            ApiClient.getService(context).logout(LogoutRequest(it))
                        }
                    } catch (_: Exception) { }
                    securePrefs.clear()
                    onLogout()
                }
            }
        )
    }

    // Bottom Sheet Tạo Sự Kiện Mới (POST /api/events)
    if (showCreateEventSheet) {
        var evTitle by remember { mutableStateOf("") }
        var evLocation by remember { mutableStateOf("Trung tâm Hội nghị Quốc gia, Hà Nội") }
        var evPrice by remember { mutableStateOf("2000") }
        var evQty by remember { mutableStateOf("300") }
        var isCreating by remember { mutableStateOf(false) }

        ModalBottomSheet(
            onDismissRequest = { if (!isCreating) showCreateEventSheet = false },
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 22.dp).padding(bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text("Tạo sự kiện mới", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)
                OutlinedTextField(
                    value = evTitle, onValueChange = { evTitle = it },
                    label = { Text("Tên sự kiện / Concert") },
                    placeholder = { Text("VD: Đêm Nhạc Sinh Viên KMA 2026") },
                    singleLine = true, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)
                )
                OutlinedTextField(
                    value = evLocation, onValueChange = { evLocation = it },
                    label = { Text("Địa điểm tổ chức") },
                    singleLine = true, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = evPrice, onValueChange = { evPrice = it.filter { c -> c.isDigit() } },
                        label = { Text("Giá vé (VND)") },
                        singleLine = true, modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp)
                    )
                    OutlinedTextField(
                        value = evQty, onValueChange = { evQty = it.filter { c -> c.isDigit() } },
                        label = { Text("Tổng số vé") },
                        singleLine = true, modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp)
                    )
                }
                Button(
                    onClick = {
                        if (evTitle.isBlank() || evLocation.isBlank()) {
                            Toast.makeText(context, "Vui lòng nhập tên và địa điểm sự kiện", Toast.LENGTH_SHORT).show()
                            return@Button
                        }
                        isCreating = true
                        scope.launch {
                            try {
                                val res = ApiClient.getService(context).createEvent(
                                    CreateEventRequest(
                                        title = evTitle.trim(),
                                        description = "[CONCERT] Sự kiện mới phát hành trực tiếp từ cổng Ban Tổ Chức, bảo vệ chống vé giả.",
                                        location = evLocation.trim(),
                                        startTime = "2026-12-30T19:30:00",
                                        endTime = "2026-12-30T23:00:00",
                                        totalTickets = evQty.toIntOrNull() ?: 200,
                                        ticketPrice = evPrice.toDoubleOrNull() ?: 2000.0
                                    )
                                )
                                if (res.isSuccessful && res.body()?.success == true) {
                                    Toast.makeText(context, "Đã tạo sự kiện mới thành công!", Toast.LENGTH_LONG).show()
                                    showCreateEventSheet = false
                                    loadAll()
                                } else {
                                    Toast.makeText(context, res.body()?.error ?: "Lỗi tạo sự kiện", Toast.LENGTH_SHORT).show()
                                }
                            } catch (e: Exception) {
                                if (e is kotlinx.coroutines.CancellationException) throw e
                                Toast.makeText(context, "Lỗi: ${e.message}", Toast.LENGTH_SHORT).show()
                            } finally {
                                isCreating = false
                            }
                        }
                    },
                    enabled = !isCreating,
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue)
                ) {
                    if (isCreating) CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp))
                    else Text("Phát hành sự kiện ngay", fontWeight = FontWeight.ExtraBold)
                }
            }
        }
    }
}

@Composable
private fun OrganizerHeader(
    fullName: String,
    isLoading: Boolean,
    onRefresh: () -> Unit,
    onLogout: () -> Unit
) {
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Surface(shape = RoundedCornerShape(8.dp), color = InfoBg) {
                Row(
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(Icons.Default.VerifiedUser, contentDescription = null, tint = InfoFg, modifier = Modifier.size(13.dp))
                    Text("BAN TỔ CHỨC", color = InfoFg, fontSize = 9.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.7.sp)
                }
            }
            Text("Xin chào, $fullName", color = TextDark, fontSize = 21.sp, fontWeight = FontWeight.ExtraBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("Quản lý sự kiện và vận hành vé", color = TextMuted, fontSize = 12.sp)
        }
        Spacer(Modifier.width(8.dp))
        Surface(shape = RoundedCornerShape(15.dp), color = Color.White, border = androidx.compose.foundation.BorderStroke(1.dp, BorderLight)) {
            IconButton(onClick = onRefresh, enabled = !isLoading, modifier = Modifier.size(48.dp)) {
                if (isLoading) CircularProgressIndicator(modifier = Modifier.size(19.dp), strokeWidth = 2.dp, color = PrimaryBlue)
                else Icon(Icons.Default.Refresh, contentDescription = "Làm mới dữ liệu", tint = TextDark, modifier = Modifier.size(20.dp))
            }
        }
        Spacer(Modifier.width(8.dp))
        Surface(shape = RoundedCornerShape(15.dp), color = DangerBg, border = androidx.compose.foundation.BorderStroke(1.dp, DangerBorder)) {
            IconButton(onClick = onLogout, modifier = Modifier.size(48.dp)) {
                Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = "Đăng xuất", tint = DangerFg, modifier = Modifier.size(20.dp))
            }
        }
    }
}

@Composable
private fun OrganizerOverview(
    dashboard: OrganizerDashboardData,
    formatter: DecimalFormat,
    isLoading: Boolean,
    onCreateEvent: () -> Unit,
    onOpenScanner: () -> Unit,
    onToggleEvent: (OrganizerEventItem, Boolean) -> Unit
) {
    val summary = dashboard.summary
    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
        OrganizerSectionHeading(
            eyebrow = "BẢNG ĐIỀU KHIỂN",
            title = "Tổng quan vận hành",
            subtitle = "Theo dõi hiệu quả bán vé và tình hình sự kiện."
        )
        RevenueSummaryCard(revenue = formatter.format(summary.totalRevenue), paidOrders = summary.paidOrders)

        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OrgKpiCard("Vé đã phát hành", summary.totalIssued.toString(), PrimaryBlue, Icons.Default.ConfirmationNumber, Modifier.weight(1f))
                OrgKpiCard("Vé còn hiệu lực", summary.activeTickets.toString(), SuccessFg, Icons.Default.ConfirmationNumber, Modifier.weight(1f))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OrgKpiCard("Đã check-in", summary.checkedInTickets.toString(), AccentTeal, Icons.Default.HowToReg, Modifier.weight(1f))
                OrgKpiCard("Cảnh báo an ninh", summary.securityAlerts.toString(), DangerFg, Icons.Default.Shield, Modifier.weight(1f))
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("THAO TÁC NHANH", color = TextMuted, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.sp)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(
                    onClick = onCreateEvent,
                    modifier = Modifier.weight(1f).height(52.dp),
                    shape = RoundedCornerShape(15.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue)
                ) {
                    Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(19.dp))
                    Spacer(Modifier.width(7.dp))
                    Text("Tạo sự kiện", fontWeight = FontWeight.Bold, maxLines = 1)
                }
                OutlinedButton(
                    onClick = onOpenScanner,
                    modifier = Modifier.weight(1f).height(52.dp),
                    shape = RoundedCornerShape(15.dp),
                    border = androidx.compose.foundation.BorderStroke(1.dp, BorderLight)
                ) {
                    Icon(Icons.Default.QrCodeScanner, contentDescription = null, tint = PrimaryNavy, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(7.dp))
                    Text("Soát vé", color = PrimaryNavy, fontWeight = FontWeight.Bold)
                }
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            OrganizerSectionHeading(
                eyebrow = "DANH SÁCH",
                title = "Sự kiện của bạn",
                subtitle = "${dashboard.events.size} sự kiện đang được quản lý."
            )
            when {
                isLoading && dashboard.events.isEmpty() -> repeat(3) { EventCardSkeleton() }
                dashboard.events.isEmpty() -> OrganizerEmptyState(
                    icon = Icons.Default.Event,
                    title = "Chưa có sự kiện",
                    message = "Tạo sự kiện đầu tiên để bắt đầu phát hành vé."
                )
                else -> dashboard.events.forEach { event ->
                    OrganizerEventCard(event, formatter, onToggleEvent)
                }
            }
        }
    }
}

@Composable
private fun OrganizerSectionHeading(eyebrow: String, title: String, subtitle: String) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(eyebrow, color = PrimaryBlue, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.sp)
        Text(title, color = TextDark, fontSize = 21.sp, fontWeight = FontWeight.ExtraBold)
        Text(subtitle, color = TextMuted, fontSize = 12.sp, lineHeight = 17.sp)
    }
}

@Composable
private fun RevenueSummaryCard(revenue: String, paidOrders: Int) {
    Column(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp))
            .background(Brush.linearGradient(listOf(PrimaryNavy, Color(0xFF2563EB))))
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Surface(shape = RoundedCornerShape(10.dp), color = Color.White.copy(alpha = 0.14f)) {
                Icon(Icons.Default.AccountBalanceWallet, contentDescription = null, tint = Color.White, modifier = Modifier.padding(8.dp).size(18.dp))
            }
            Text("DOANH THU THỰC", color = Color(0xFFDCE8FF), fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
        }
        Text("$revenue ₫", color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.ExtraBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(Icons.AutoMirrored.Filled.ReceiptLong, contentDescription = null, tint = Color(0xFFBFD3FF), modifier = Modifier.size(15.dp))
            Text("$paidOrders đơn đã thanh toán", color = Color(0xFFE2EBFF), fontSize = 12.sp, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
private fun OrgKpiCard(
    title: String,
    value: String,
    accent: Color,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    modifier: Modifier = Modifier
) {
    GlassCard(modifier = modifier, shape = RoundedCornerShape(17.dp)) {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Surface(shape = RoundedCornerShape(10.dp), color = accent.copy(alpha = 0.1f)) {
                    Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.padding(7.dp).size(16.dp))
                }
                Text(title, color = TextMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            Text(value, color = TextDark, fontSize = 23.sp, fontWeight = FontWeight.ExtraBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun OrganizerEventCard(
    event: OrganizerEventItem,
    formatter: DecimalFormat,
    onToggleEvent: (OrganizerEventItem, Boolean) -> Unit
) {
    val style = remember(event.title) { posterStyleForEvent(event.title) }
    val isOpen = event.status == "UPCOMING" || event.status == "ONGOING"
    val (statusLabel, statusBg, statusFg) = when (event.status) {
        "UPCOMING" -> Triple("Sắp diễn ra", InfoBg, InfoFg)
        "ONGOING" -> Triple("Đang diễn ra", SuccessBg, SuccessFg)
        "CANCELLED" -> Triple("Đã đóng", DangerBg, DangerFg)
        else -> Triple("Đã kết thúc", Color(0xFFF1F5F9), TextMuted)
    }
    val progress = if (event.totalTickets > 0) (event.issuedCount.toFloat() / event.totalTickets).coerceIn(0f, 1f) else 0f

    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(19.dp)) {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
                EventCoverImage(url = style.imageUrl, modifier = Modifier.size(width = 70.dp, height = 86.dp).clip(RoundedCornerShape(13.dp)))
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                    Surface(shape = RoundedCornerShape(7.dp), color = statusBg) {
                        Text(statusLabel, color = statusFg, fontSize = 9.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp))
                    }
                    Text(event.title, color = TextDark, fontSize = 14.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    EventMetaLine(Icons.Default.LocationOn, event.location.ifBlank { "Đang cập nhật địa điểm" })
                    EventMetaLine(Icons.Default.CalendarMonth, formatEventTime(event.startTime) ?: event.startTime)
                }
            }

            HorizontalDivider(color = BorderLight)

            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Đã phát ${event.issuedCount}/${event.totalTickets} vé", color = TextDark, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                Text("Còn ${event.availableTickets}", color = TextMuted, fontSize = 11.sp)
            }
            Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(10.dp)).background(Color(0xFFE8EEF7))) {
                Box(Modifier.fillMaxWidth(progress).fillMaxHeight().clip(RoundedCornerShape(10.dp)).background(PrimaryBlue))
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("Giá vé", color = TextMuted, fontSize = 10.sp)
                    Text("${formatter.format(event.ticketPrice)} ₫", color = TextDark, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                }
                OutlinedButton(
                    onClick = { onToggleEvent(event, isOpen) },
                    modifier = Modifier.height(48.dp),
                    shape = RoundedCornerShape(13.dp),
                    contentPadding = PaddingValues(horizontal = 14.dp),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = if (isOpen) DangerFg else PrimaryBlue),
                    border = androidx.compose.foundation.BorderStroke(1.dp, if (isOpen) DangerBorder else InfoBorder)
                ) {
                    Text(if (isOpen) "Tạm đóng" else "Mở lại", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun EventMetaLine(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Icon(icon, contentDescription = null, tint = TextMuted, modifier = Modifier.size(14.dp))
        Text(text, color = TextMuted, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun OrganizerTickets(
    dashboard: OrganizerDashboardData,
    isLoading: Boolean,
    onRevoke: (OrganizerTicketItem) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        OrganizerSectionHeading(
            eyebrow = "QUẢN LÝ VÉ",
            title = "Vé đã phát hành",
            subtitle = "Theo dõi trạng thái và xử lý vé có dấu hiệu gian lận."
        )
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OrgKpiCard("Còn hiệu lực", dashboard.summary.activeTickets.toString(), SuccessFg, Icons.Default.VerifiedUser, Modifier.weight(1f))
            OrgKpiCard("Đã thu hồi", dashboard.summary.revokedTickets.toString(), DangerFg, Icons.Default.GppBad, Modifier.weight(1f))
        }
        SemanticAlertBanner(
            type = AlertType.WARNING,
            title = "Thu hồi cần xác thực",
            message = "Thu hồi sẽ vô hiệu hóa vé và mã QR động. Hệ thống yêu cầu xác thực sinh trắc học trước khi thực hiện."
        )
        Text("VÉ GẦN ĐÂY", color = TextMuted, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.sp)
        when {
            isLoading && dashboard.recentTickets.isEmpty() -> repeat(3) { EventCardSkeleton() }
            dashboard.recentTickets.isEmpty() -> OrganizerEmptyState(
                icon = Icons.Default.ConfirmationNumber,
                title = "Chưa có vé gần đây",
                message = "Vé phát hành sẽ xuất hiện tại đây."
            )
            else -> dashboard.recentTickets.forEach { ticket -> TicketManagementCard(ticket, onRevoke) }
        }
    }
}

@Composable
private fun TicketManagementCard(ticket: OrganizerTicketItem, onRevoke: (OrganizerTicketItem) -> Unit) {
    val (statusLabel, statusBg, statusFg) = when (ticket.status) {
        "ACTIVE" -> Triple("Còn hiệu lực", SuccessBg, SuccessFg)
        "USED" -> Triple("Đã sử dụng", Color(0xFFF1F5F9), TextMuted)
        else -> Triple("Đã thu hồi", DangerBg, DangerFg)
    }
    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(17.dp)) {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Default.ConfirmationNumber, contentDescription = null, tint = PrimaryBlue, modifier = Modifier.size(17.dp))
                Text(ticket.ticketCode, color = TextDark, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, fontFamily = FontFamily.Monospace, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Surface(shape = RoundedCornerShape(7.dp), color = statusBg) {
                    Text(statusLabel, color = statusFg, fontSize = 9.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp))
                }
            }
            Text(ticket.eventTitle ?: "Sự kiện", color = TextDark, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(Icons.Default.PersonOutline, contentDescription = null, tint = TextMuted, modifier = Modifier.size(15.dp))
                Text(ticket.ownerName ?: "Chưa có thông tin chủ vé", color = TextMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (ticket.ownerEmail != null) Text(ticket.ownerEmail, color = TextMuted, fontSize = 10.sp, modifier = Modifier.padding(start = 21.dp))
            if (ticket.status == "ACTIVE") {
                Button(
                    onClick = { onRevoke(ticket) },
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    shape = RoundedCornerShape(13.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = DangerFg)
                ) {
                    Icon(Icons.Default.GppBad, contentDescription = null, modifier = Modifier.size(17.dp))
                    Spacer(Modifier.width(7.dp))
                    Text("Thu hồi vé", fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun OrganizerAuditLogs(
    logs: List<SecurityAuditLogItem>,
    selectedSeverity: String,
    onSeveritySelected: (String) -> Unit
) {
    val severities = listOf("ALL", "CRITICAL", "HIGH", "WARNING", "INFO")
    val filteredLogs = remember(logs, selectedSeverity) {
        if (selectedSeverity == "ALL") logs else logs.filter { it.severity == selectedSeverity }
    }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        OrganizerSectionHeading(
            eyebrow = "TRUNG TÂM BẢO MẬT",
            title = "Nhật ký an ninh",
            subtitle = "Theo dõi các sự kiện và cảnh báo trên hệ thống."
        )
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            severities.forEach { severity ->
                FilterChip(
                    selected = selectedSeverity == severity,
                    onClick = { onSeveritySelected(severity) },
                    label = { Text(severityLabel(severity), fontSize = 11.sp, fontWeight = FontWeight.SemiBold) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = PrimaryNavy,
                        selectedLabelColor = Color.White
                    )
                )
            }
        }
        Text("${filteredLogs.size} bản ghi", color = TextMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
        if (filteredLogs.isEmpty()) {
            OrganizerEmptyState(
                icon = Icons.Default.Shield,
                title = if (logs.isEmpty()) "Chưa có nhật ký" else "Không có bản ghi phù hợp",
                message = if (logs.isEmpty()) "Nhật ký an ninh sẽ xuất hiện khi có hoạt động." else "Thử chọn mức độ khác để xem thêm."
            )
        } else {
            filteredLogs.forEach { log -> AuditLogCard(log) }
        }
    }
}

private fun severityLabel(severity: String): String = when (severity) {
    "ALL" -> "Tất cả"
    "CRITICAL" -> "Nghiêm trọng"
    "HIGH" -> "Cao"
    "WARNING" -> "Cảnh báo"
    else -> "Thông tin"
}

@Composable
private fun AuditLogCard(log: SecurityAuditLogItem) {
    val (label, background, foreground) = when (log.severity) {
        "CRITICAL" -> Triple("Nghiêm trọng", DangerBg, DangerFg)
        "HIGH" -> Triple("Cao", WarningBg, WarningFg)
        "WARNING" -> Triple("Cảnh báo", WarningBg, WarningFg)
        else -> Triple("Thông tin", InfoBg, InfoFg)
    }
    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp)) {
        Row(modifier = Modifier.fillMaxWidth().padding(14.dp), horizontalArrangement = Arrangement.spacedBy(11.dp), verticalAlignment = Alignment.Top) {
            Surface(shape = RoundedCornerShape(11.dp), color = background) {
                Icon(Icons.Default.Shield, contentDescription = null, tint = foreground, modifier = Modifier.padding(9.dp).size(18.dp))
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(log.action, color = TextDark, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Surface(shape = RoundedCornerShape(7.dp), color = background) {
                        Text(label, color = foreground, fontSize = 9.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 7.dp, vertical = 4.dp))
                    }
                }
                Text(
                    "${log.ipAddress?.let { "IP: $it · " } ?: ""}${formatEventTime(log.createdAt) ?: "Thời gian chưa rõ"}",
                    color = TextMuted, fontSize = 10.sp, lineHeight = 15.sp
                )
            }
        }
    }
}

@Composable
private fun OrganizerEmptyState(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    message: String
) {
    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(9.dp)
        ) {
            Surface(shape = RoundedCornerShape(16.dp), color = InfoBg) {
                Icon(icon, contentDescription = null, tint = InfoFg, modifier = Modifier.padding(13.dp).size(24.dp))
            }
            Text(title, color = TextDark, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            Text(message, color = TextMuted, fontSize = 12.sp, lineHeight = 18.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        }
    }
}
