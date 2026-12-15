package com.example.quan_ly_ticket.ui.screens

import android.widget.Toast
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.quan_ly_ticket.data.api.ApiClient
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.data.model.*
import com.example.quan_ly_ticket.security.KeystoreManager
import com.example.quan_ly_ticket.ui.components.AlertType
import com.example.quan_ly_ticket.ui.components.CryptoTerminalBox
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

private enum class OrgPortalTab(val label: String, val icon: ImageVector) {
    EVENTS("Sự kiện", Icons.Default.Event),
    ANALYTICS("Thống kê", Icons.Default.BarChart),
    TICKETS("Vé", Icons.Default.ConfirmationNumber),
    RECON("Đối soát", Icons.Default.AccountBalanceWallet),
    STAFF("Nhân sự", Icons.Default.SupervisorAccount),
    SIEM("SIEM", Icons.Default.Shield)
}

/**
 * Cổng Quản Trị Phân Tầng cho Ban Tổ Chức (ORGANIZER) & Quản Trị Hệ Thống (ADMIN):
 * - Tự động nhận diện role hiện tại để hiển thị giao diện phân quyền riêng biệt:
 *   + ORGANIZER (Royal Blue): Quản lý sự kiện, theo dõi doanh thu, kiểm soát và thu hồi vé.
 *   + ADMIN (Royal Purple Root Console): Toàn quyền hệ thống + Bảng Zero-Trust Security Posture,
 *     Ma trận phân quyền RBAC và cổng kiểm tra cả QR lẫn NFC HCE.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrganizerDashboardScreen(
    onOpenScanner: (initialMode: String) -> Unit,
    onRequireBiometric: (title: String, subtitle: String, onVerified: () -> Unit) -> Unit,
    onLogout: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val securePrefs = remember { SecurePreferences(context) }
    val formatter = remember { DecimalFormat("#,###") }

    val userRole = remember { (securePrefs.getUserRole() ?: "ORGANIZER").uppercase() }
    val isAdmin = userRole == "ADMIN"
    val userFullName = remember {
        securePrefs.getUserFullName() ?: if (isAdmin) "Quản Trị Hệ Thống" else "Ban Tổ Chức"
    }
    val userEmail = remember {
        securePrefs.getUserEmail() ?: if (isAdmin) "admin@secureticket.com" else "organizer@secureticket.com"
    }
    val hwSecurityLevel = remember { KeystoreManager.getHardwareSecurityLevel() }

    val roleAccent = if (isAdmin) PurpleAccent else PrimaryBlue
    val roleDark = if (isAdmin) PurpleDark else PrimaryNavy

    var activeTab by remember { mutableIntStateOf(0) } // Chỉ số trong visibleTabs (Events, Analytics, ...)
    var isLoading by remember { mutableStateOf(true) }
    var dashboard by remember { mutableStateOf(OrganizerDashboardData()) }
    var analytics by remember { mutableStateOf(OrganizerRevenueAnalyticsData()) }
    var analyticsLoading by remember { mutableStateOf(false) }
    var selectedAnalyticsYear by remember {
        mutableIntStateOf(java.util.Calendar.getInstance().get(java.util.Calendar.YEAR))
    }
    var selectedAnalyticsMonth by remember { mutableStateOf<Int?>(null) }
    var selectedAnalyticsLocation by remember { mutableStateOf<String?>(null) }
    var analyticsJob by remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }
    var auditLogs by remember { mutableStateOf<List<SecurityAuditLogItem>>(emptyList()) }
    var reconciliation by remember { mutableStateOf(ReconciliationReportData()) }
    var accountsData by remember { mutableStateOf(AccountsListData()) }

    // Filters for Tab 1 (Reconciliation & Tickets), Tab 2 (Accounts) & Tab 3 (SIEM)
    var tab1SubMode by remember { mutableStateOf(if (isAdmin) "RECON" else "TICKETS") } // RECON | TICKETS
    var isRunningRecon by remember { mutableStateOf(false) }
    var ticketSearch by remember { mutableStateOf("") }
    var ticketStatusFilter by remember { mutableStateOf("ALL") }
    var pendingRevokeTicket by remember { mutableStateOf<OrganizerTicketItem?>(null) }

    var accountRoleFilter by remember { mutableStateOf("ALL") } // ALL | STAFF | CUSTOMER
    var showCreateStaffSheet by remember { mutableStateOf(false) }

    var severityFilter by remember { mutableStateOf("ALL") }
    var showCreateEventSheet by remember { mutableStateOf(false) }
    var editingPricingEvent by remember { mutableStateOf<OrganizerEventItem?>(null) }
    var showEventRevenueSheet by remember { mutableStateOf(false) }
    var showLogoutConfirmation by remember { mutableStateOf(false) }

    fun loadAnalytics(
        year: Int = selectedAnalyticsYear,
        month: Int? = selectedAnalyticsMonth,
        location: String? = selectedAnalyticsLocation
    ) {
        analyticsJob?.cancel()
        analyticsLoading = true
        analyticsJob = scope.launch {
            try {
                val res = ApiClient.getService(context).getOrganizerRevenueAnalytics(
                    year = year,
                    month = month,
                    location = location
                )
                if (res.isSuccessful && res.body()?.success == true && res.body()?.data != null) {
                    analytics = res.body()!!.data!!
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Toast.makeText(context, "Lỗi tải thống kê doanh thu: ${e.message}", Toast.LENGTH_SHORT).show()
            } finally {
                analyticsLoading = false
            }
        }
    }

    fun loadAll() {
        isLoading = true
        loadAnalytics()
        scope.launch {
            try {
                val api = ApiClient.getService(context)
                val dashRes = api.getOrganizerDashboard()
                if (dashRes.isSuccessful && dashRes.body()?.success == true && dashRes.body()?.data != null) {
                    dashboard = dashRes.body()!!.data!!
                }
                if (isAdmin) {
                    val reconRes = api.getPaymentReconciliation()
                    if (reconRes.isSuccessful && reconRes.body()?.success == true && reconRes.body()?.data != null) {
                        reconciliation = reconRes.body()!!.data!!
                    }
                }
                val accRes = api.getManagedAccounts("ALL")
                if (accRes.isSuccessful && accRes.body()?.success == true && accRes.body()?.data != null) {
                    accountsData = accRes.body()!!.data!!
                }
                if (isAdmin) {
                    val auditRes = api.getSecurityAuditLogs()
                    if (auditRes.isSuccessful && auditRes.body()?.success == true && auditRes.body()?.data != null) {
                        auditLogs = auditRes.body()!!.data!!
                    }
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Toast.makeText(context, "Lỗi tải dữ liệu quản trị: ${e.message}", Toast.LENGTH_SHORT).show()
            } finally {
                isLoading = false
            }
        }
    }

    LaunchedEffect(Unit) { loadAll() }

    val alertBadgeCount = dashboard.summary.securityAlerts
    val reconDiscrepancyBadge = reconciliation.summary.discrepancyCount
    val visibleTabs = remember(isAdmin) {
        if (isAdmin) {
            listOf(OrgPortalTab.EVENTS, OrgPortalTab.ANALYTICS, OrgPortalTab.RECON, OrgPortalTab.STAFF, OrgPortalTab.SIEM)
        } else {
            listOf(OrgPortalTab.EVENTS, OrgPortalTab.ANALYTICS, OrgPortalTab.TICKETS, OrgPortalTab.STAFF)
        }
    }
    val orgTabs = remember(visibleTabs, alertBadgeCount, reconDiscrepancyBadge) {
        visibleTabs.map { tab ->
            val badge = when (tab) {
                OrgPortalTab.RECON -> reconDiscrepancyBadge
                OrgPortalTab.SIEM -> alertBadgeCount
                else -> 0
            }
            NavTabItem(tab.label, tab.icon, badgeCount = badge)
        }
    }

    AppBackground {
        Box(modifier = Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                // Role-Aware Top Identity Header
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(46.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(
                                    Brush.linearGradient(
                                        colors = if (isAdmin) {
                                            listOf(PurpleDark, PurpleAccent)
                                        } else {
                                            listOf(PrimaryNavy, PrimaryBlue)
                                        }
                                    )
                                ),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = if (isAdmin) Icons.Default.AdminPanelSettings else Icons.Default.WorkspacePremium,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(24.dp)
                            )
                        }

                        Column(modifier = Modifier.weight(1f)) {
                            Surface(
                                shape = RoundedCornerShape(6.dp),
                                color = if (isAdmin) PurpleBg else InfoBg,
                                border = BorderStroke(
                                    1.dp,
                                    if (isAdmin) PurpleAccent.copy(alpha = 0.25f) else InfoBorder
                                )
                            ) {
                                Text(
                                    text = if (isAdmin) "QUẢN TRỊ HỆ THỐNG · ADMIN" else "BAN TỔ CHỨC · ORGANIZER",
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = if (isAdmin) PurpleText else PrimaryBlue,
                                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                                )
                            }
                            Text(
                                text = userFullName,
                                fontSize = 18.sp,
                                fontWeight = FontWeight.Black,
                                color = TextDark,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.padding(top = 3.dp)
                            )
                            Text(
                                text = userEmail,
                                fontSize = 11.sp,
                                color = TextMuted,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(
                            modifier = Modifier
                                .size(42.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(Color.White)
                                .border(1.dp, BorderLight, RoundedCornerShape(12.dp))
                                .clickable(enabled = !isLoading) { loadAll() },
                            contentAlignment = Alignment.Center
                        ) {
                            if (isLoading) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = roleAccent)
                            } else {
                                Icon(Icons.Default.Refresh, contentDescription = "Làm mới", tint = TextDark, modifier = Modifier.size(19.dp))
                            }
                        }
                        Box(
                            modifier = Modifier
                                .size(42.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(DangerBg)
                                .border(1.dp, DangerBorder, RoundedCornerShape(12.dp))
                                .clickable { showLogoutConfirmation = true },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = "Đăng xuất", tint = DangerFg, modifier = Modifier.size(19.dp))
                        }
                    }
                }

                // Animated Tab Content (Wrapped in Column so children never overlap!)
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
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(14.dp)
                    ) {
                        when (visibleTabs.getOrElse(tab) { OrgPortalTab.EVENTS }) {
                            // ================= TAB SỰ KIỆN: TỔNG QUAN & ĐIỀU HÀNH SỰ KIỆN =================
                            OrgPortalTab.EVENTS -> {
                                val s = dashboard.summary
                                val checkInPct = if (s.totalIssued > 0) {
                                    ((s.checkedInTickets.toFloat() / s.totalIssued.toFloat()) * 100f).toInt().coerceIn(0, 100)
                                } else 0

                                // Role-Distinct Hero Summary Banner
                                Surface(
                                    modifier = Modifier.fillMaxWidth().clickable { showEventRevenueSheet = true },
                                    shape = RoundedCornerShape(22.dp),
                                    shadowElevation = 6.dp,
                                    color = Color.Transparent
                                ) {
                                    Column(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .background(
                                                Brush.linearGradient(
                                                    colors = if (isAdmin) {
                                                        listOf(Color(0xFF1E1B4B), PurpleDark, PurpleAccent)
                                                    } else {
                                                        listOf(Color(0xFF0F172A), PrimaryNavy, PrimaryBlue)
                                                    }
                                                )
                                            )
                                            .padding(18.dp),
                                        verticalArrangement = Arrangement.spacedBy(12.dp)
                                    ) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.Top
                                        ) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = if (isAdmin) "Tổng doanh thu toàn hệ thống" else "Doanh thu vé đã thanh toán",
                                                    fontSize = 11.sp,
                                                    color = Color(0xFFCBD5E1),
                                                    fontWeight = FontWeight.Medium
                                                )
                                                Text(
                                                    text = "${formatter.format(s.totalRevenue)} ₫",
                                                    fontSize = 26.sp,
                                                    fontWeight = FontWeight.Black,
                                                    style = TextStyle(fontFeatureSettings = "tnum"),
                                                    color = Color.White,
                                                    modifier = Modifier.padding(top = 2.dp)
                                                )
                                                Text(
                                                    text = "${s.paidOrders} đơn đã thanh toán",
                                                    fontSize = 10.sp,
                                                    color = Color(0xFFBAE6FD),
                                                    modifier = Modifier.padding(top = 2.dp)
                                                )
                                                Text(
                                                    text = "Xem doanh thu từng sự kiện ›",
                                                    fontSize = 11.sp,
                                                    fontWeight = FontWeight.Bold,
                                                    color = Color.White,
                                                    modifier = Modifier.padding(top = 8.dp)
                                                )
                                            }
                                            Surface(
                                                shape = RoundedCornerShape(10.dp),
                                                color = Color.White.copy(alpha = 0.14f),
                                                border = BorderStroke(1.dp, Color.White.copy(alpha = 0.24f))
                                            ) {
                                                Row(
                                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                                                ) {
                                                    Icon(
                                                        imageVector = if (isAdmin) Icons.Default.Memory else Icons.Default.VerifiedUser,
                                                        contentDescription = null,
                                                        tint = TerminalTextEmerald,
                                                        modifier = Modifier.size(13.dp)
                                                    )
                                                    Text(
                                                        text = if (isAdmin) "ROOT · QR + NFC" else "VÉ ĐƯỢC BẢO VỆ",
                                                        fontSize = 9.sp,
                                                        fontWeight = FontWeight.ExtraBold,
                                                        fontFamily = FontFamily.Monospace,
                                                        color = Color.White
                                                    )
                                                }
                                            }
                                        }

                                        // Quick Actions inside Hero Card
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                                        ) {
                                            Button(
                                                onClick = { showCreateEventSheet = true },
                                                modifier = Modifier.weight(1.25f).height(44.dp),
                                                shape = RoundedCornerShape(12.dp),
                                                colors = ButtonDefaults.buttonColors(
                                                    containerColor = Color.White,
                                                    contentColor = roleDark
                                                ),
                                                contentPadding = PaddingValues(horizontal = 12.dp)
                                            ) {
                                                Icon(Icons.Default.AddCircle, null, modifier = Modifier.size(17.dp))
                                                Spacer(Modifier.width(6.dp))
                                                Text("Tạo sự kiện mới", fontSize = 12.sp, fontWeight = FontWeight.ExtraBold)
                                            }
                                            OutlinedButton(
                                                onClick = { onOpenScanner("qr") },
                                                modifier = Modifier.weight(0.9f).height(44.dp),
                                                shape = RoundedCornerShape(12.dp),
                                                border = BorderStroke(1.dp, Color.White.copy(alpha = 0.38f)),
                                                colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                                                contentPadding = PaddingValues(horizontal = 10.dp)
                                            ) {
                                                Icon(Icons.Default.QrCodeScanner, null, modifier = Modifier.size(16.dp))
                                                Spacer(Modifier.width(5.dp))
                                                Text("Quét QR", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                            }
                                            if (isAdmin) {
                                                OutlinedButton(
                                                    onClick = { onOpenScanner("nfc") },
                                                    modifier = Modifier.height(44.dp),
                                                    shape = RoundedCornerShape(12.dp),
                                                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.38f)),
                                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                                                    contentPadding = PaddingValues(horizontal = 12.dp)
                                                ) {
                                                    Icon(Icons.Default.Nfc, contentDescription = "NFC HCE", modifier = Modifier.size(18.dp))
                                                }
                                            }
                                        }
                                    }
                                }

                                // 2x2 KPI Telemetry Cards
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    OrgKpiCard(
                                        title = "Vé đã phát hành",
                                        value = "${s.totalIssued}",
                                        sub = "${s.activeTickets} vé đang hiệu lực",
                                        icon = Icons.Default.ConfirmationNumber,
                                        accent = Color(0xFF0F766E),
                                        bg = MintBg,
                                        modifier = Modifier.weight(1f)
                                    )
                                    OrgKpiCard(
                                        title = "Đã check-in cổng",
                                        value = "${s.checkedInTickets}",
                                        sub = "Tỷ lệ lấp đầy $checkInPct%",
                                        icon = Icons.Default.FactCheck,
                                        accent = SuccessFg,
                                        bg = SuccessBg,
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    OrgKpiCard(
                                        title = "Vé đã thu hồi",
                                        value = "${s.revokedTickets}",
                                        sub = "Khóa mã QR động",
                                        icon = Icons.Default.GppBad,
                                        accent = WarningFg,
                                        bg = WarningBg,
                                        modifier = Modifier.weight(1f)
                                    )
                                    if (isAdmin) {
                                        OrgKpiCard(
                                            title = "Cảnh báo SIEM",
                                            value = "${s.securityAlerts}",
                                            sub = "Chặn Replay / Bot / HMAC",
                                            icon = Icons.Default.Security,
                                            accent = DangerFg,
                                            bg = DangerBg,
                                            onClick = { activeTab = visibleTabs.indexOf(OrgPortalTab.SIEM).coerceAtLeast(0) },
                                            modifier = Modifier.weight(1f)
                                        )
                                    }
                                }

                                OrganizerRevenueChart(
                                    days = dashboard.dailyRevenue,
                                    accent = roleAccent
                                )

                                OutlinedButton(
                                    onClick = { activeTab = visibleTabs.indexOf(OrgPortalTab.ANALYTICS).coerceAtLeast(0) },
                                    modifier = Modifier.fillMaxWidth().height(42.dp),
                                    shape = RoundedCornerShape(12.dp),
                                    border = BorderStroke(1.dp, roleAccent.copy(alpha = 0.35f)),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = roleAccent)
                                ) {
                                    Icon(Icons.Default.BarChart, null, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text(
                                        text = "Mở thống kê doanh thu theo tháng, năm & từng sân",
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                }

                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = "Danh sách sự kiện (${dashboard.events.size})",
                                        fontSize = 16.sp,
                                        fontWeight = FontWeight.ExtraBold,
                                        color = TextDark
                                    )
                                    Text(
                                        text = if (isAdmin) "Quyền đóng/mở toàn cục" else "Quản lý mở bán",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = TextMuted
                                    )
                                }

                                if (isLoading && dashboard.events.isEmpty()) {
                                    repeat(3) { EventCardSkeleton() }
                                } else {
                                    dashboard.events.forEach { ev ->
                                        val style = remember(ev.title) { posterStyleForEvent(ev.title) }
                                        val isOpen = ev.status == "UPCOMING" || ev.status == "ONGOING"
                                        val soldRatio = if (ev.totalTickets > 0) {
                                            ((ev.totalTickets - ev.availableTickets).coerceAtLeast(0).toFloat() / ev.totalTickets.toFloat()).coerceIn(0f, 1f)
                                        } else 0f

                                        GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
                                            Column(
                                                modifier = Modifier.fillMaxWidth().padding(13.dp),
                                                verticalArrangement = Arrangement.spacedBy(10.dp)
                                            ) {
                                                Row(
                                                    modifier = Modifier.fillMaxWidth(),
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                                                ) {
                                                    EventCoverImage(
                                                        url = style.imageUrl,
                                                        modifier = Modifier.size(62.dp).clip(RoundedCornerShape(13.dp))
                                                    )
                                                    Column(
                                                        modifier = Modifier.weight(1f),
                                                        verticalArrangement = Arrangement.spacedBy(4.dp)
                                                    ) {
                                                        Row(
                                                            verticalAlignment = Alignment.CenterVertically,
                                                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                                                        ) {
                                                            Surface(
                                                                shape = RoundedCornerShape(5.dp),
                                                                color = if (isOpen) SuccessBg else DangerBg
                                                            ) {
                                                                Text(
                                                                    text = if (isOpen) "ĐANG MỞ BÁN" else "TẠM ĐÓNG",
                                                                    fontSize = 8.sp,
                                                                    fontWeight = FontWeight.ExtraBold,
                                                                    color = if (isOpen) SuccessFg else DangerFg,
                                                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                                                )
                                                            }
                                                            val customPrices = ev.zonePrices
                                                            val priceSummaryText = if (!customPrices.isNullOrEmpty()) {
                                                                val resolvedAll = DEFAULT_ZONE_TIER_SPECS.map { spec ->
                                                                    resolveEventZonePrice(ev.ticketPrice, customPrices, spec)
                                                                }
                                                                val minP = resolvedAll.minOrNull() ?: ev.ticketPrice
                                                                val maxP = resolvedAll.maxOrNull() ?: ev.ticketPrice
                                                                if (minP == maxP) "${formatter.format(minP)} ₫"
                                                                else "${formatter.format(minP)} – ${formatter.format(maxP)} ₫"
                                                            } else {
                                                                "Từ ${formatter.format(ev.ticketPrice)} ₫"
                                                            }
                                                            Text(
                                                                text = priceSummaryText,
                                                                fontSize = 11.sp,
                                                                fontWeight = FontWeight.ExtraBold,
                                                                color = roleAccent
                                                            )
                                                            if (!customPrices.isNullOrEmpty()) {
                                                                Surface(
                                                                    shape = RoundedCornerShape(5.dp),
                                                                    color = InfoBg
                                                                ) {
                                                                    Text(
                                                                        text = "GIÁ RIÊNG",
                                                                        fontSize = 8.sp,
                                                                        fontWeight = FontWeight.ExtraBold,
                                                                        color = InfoFg,
                                                                        modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp)
                                                                    )
                                                                }
                                                            }
                                                        }
                                                        Text(
                                                            text = ev.title,
                                                            fontSize = 13.sp,
                                                            fontWeight = FontWeight.Bold,
                                                            color = TextDark,
                                                            maxLines = 2,
                                                            overflow = TextOverflow.Ellipsis,
                                                            lineHeight = 18.sp
                                                        )
                                                        Text(
                                                            text = ev.location,
                                                            fontSize = 10.sp,
                                                            color = TextMuted,
                                                            maxLines = 1,
                                                            overflow = TextOverflow.Ellipsis
                                                        )
                                                    }
                                                }

                                                // Progress bar + Action Row
                                                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                                    LinearProgressIndicator(
                                                        progress = { soldRatio },
                                                        modifier = Modifier
                                                            .fillMaxWidth()
                                                            .height(5.dp)
                                                            .clip(RoundedCornerShape(4.dp)),
                                                        color = if (isOpen) roleAccent else TextSubtle,
                                                        trackColor = Color(0xFFE2E8F0)
                                                    )
                                                    Row(
                                                        modifier = Modifier.fillMaxWidth(),
                                                        horizontalArrangement = Arrangement.SpaceBetween,
                                                        verticalAlignment = Alignment.CenterVertically
                                                    ) {
                                                        Text(
                                                            text = "Phát hành ${ev.issuedCount} · Check-in ${ev.usedCount} · Còn ${ev.availableTickets}/${ev.totalTickets}",
                                                            fontSize = 10.sp,
                                                            fontWeight = FontWeight.SemiBold,
                                                            color = TextMuted,
                                                            modifier = Modifier.weight(1f)
                                                        )
                                                        Spacer(Modifier.width(8.dp))
                                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                                            OutlinedButton(
                                                                onClick = { editingPricingEvent = ev },
                                                                contentPadding = PaddingValues(horizontal = 9.dp, vertical = 4.dp),
                                                                shape = RoundedCornerShape(9.dp),
                                                                border = BorderStroke(1.dp, roleAccent.copy(alpha = 0.4f)),
                                                                modifier = Modifier.height(32.dp)
                                                            ) {
                                                                Icon(Icons.Default.Edit, null, tint = roleAccent, modifier = Modifier.size(12.dp))
                                                                Spacer(Modifier.width(4.dp))
                                                                Text(
                                                                    text = "Chỉnh giá",
                                                                    fontSize = 10.sp,
                                                                    fontWeight = FontWeight.ExtraBold,
                                                                    color = roleAccent
                                                                )
                                                            }
                                                            OutlinedButton(
                                                                onClick = {
                                                                    val nextStatus = if (isOpen) "CANCELLED" else "UPCOMING"
                                                                    scope.launch {
                                                                        try {
                                                                            val res = ApiClient.getService(context)
                                                                                .updateEventStatus(ev.id, UpdateEventStatusRequest(nextStatus))
                                                                            if (res.isSuccessful) {
                                                                                Toast.makeText(
                                                                                    context,
                                                                                    if (isOpen) "Đã tạm khóa bán vé sự kiện" else "Đã mở bán lại sự kiện",
                                                                                    Toast.LENGTH_SHORT
                                                                                ).show()
                                                                                loadAll()
                                                                            }
                                                                        } catch (_: Exception) { }
                                                                    }
                                                                },
                                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                                                shape = RoundedCornerShape(9.dp),
                                                                border = BorderStroke(1.dp, if (isOpen) DangerBorder else InfoBorder),
                                                                modifier = Modifier.height(32.dp)
                                                            ) {
                                                                Text(
                                                                    text = if (isOpen) "Tạm đóng" else "Mở bán lại",
                                                                    fontSize = 10.sp,
                                                                    fontWeight = FontWeight.ExtraBold,
                                                                    color = if (isOpen) DangerFg else roleAccent
                                                                )
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            // ================= TAB THỐNG KÊ: DOANH THU THÁNG, NĂM & TỪNG SÂN =================
                            OrgPortalTab.ANALYTICS -> {
                                OrganizerRevenueAnalyticsTab(
                                    analytics = analytics,
                                    isLoading = analyticsLoading,
                                    selectedYear = selectedAnalyticsYear,
                                    selectedMonth = selectedAnalyticsMonth,
                                    selectedLocation = selectedAnalyticsLocation,
                                    isAdmin = isAdmin,
                                    accent = roleAccent,
                                    onSelectPeriod = { yr, m ->
                                        selectedAnalyticsYear = yr
                                        selectedAnalyticsMonth = m
                                        loadAnalytics(year = yr, month = m)
                                    },
                                    onSelectLocation = { loc ->
                                        selectedAnalyticsLocation = loc
                                        loadAnalytics(location = loc)
                                    },
                                    onResetFilters = {
                                        val fallbackYear = analytics.currentYear
                                        selectedAnalyticsYear = fallbackYear
                                        selectedAnalyticsMonth = null
                                        selectedAnalyticsLocation = null
                                        loadAnalytics(year = fallbackYear, month = null, location = null)
                                    }
                                )
                            }

                            // ================= TAB ĐỐI SOÁT 3 BÊN & KIỂM SOÁT THU HỒI VÉ =================
                            OrgPortalTab.RECON, OrgPortalTab.TICKETS -> {
                                // Admin có thể chuyển giữa đối soát và kiểm soát vé.
                                if (isAdmin) Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(Color(0xFFE2E8F0))
                                        .padding(4.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    listOf(
                                        "RECON" to "Đối soát 3 bên (${reconciliation.summary.totalBankTx})",
                                        "TICKETS" to "Kiểm soát & Thu hồi vé"
                                    ).forEach { (modeKey, modeLabel) ->
                                        val selected = tab1SubMode == modeKey
                                        Box(
                                            modifier = Modifier
                                                .weight(1f)
                                                .height(36.dp)
                                                .clip(RoundedCornerShape(9.dp))
                                                .background(if (selected) Color.White else Color.Transparent)
                                                .clickable { tab1SubMode = modeKey },
                                            contentAlignment = Alignment.Center
                                        ) {
                                            Text(
                                                text = modeLabel,
                                                fontSize = 11.5.sp,
                                                fontWeight = if (selected) FontWeight.ExtraBold else FontWeight.SemiBold,
                                                color = if (selected) roleAccent else TextMuted
                                            )
                                        }
                                    }
                                }

                                if (isAdmin && tab1SubMode == "RECON") {
                                    val rs = reconciliation.summary
                                    SemanticAlertBanner(
                                        type = if (rs.ledgerBalanced) AlertType.SUCCESS else AlertType.WARNING,
                                        title = if (rs.ledgerBalanced) {
                                            "Sổ Cái 3 Bên Cân Bằng 100% (Ngân hàng ↔ Đơn PAID ↔ Vé)"
                                        } else {
                                            "Phát hiện ${rs.discrepancyCount} giao dịch lệch tiền / chuyển muộn cần xử lý"
                                        },
                                        message = "Tổng thực nhận khớp: ${formatter.format(rs.matchedBankAmount)} ₫ / Đơn PAID: ${formatter.format(rs.totalOrderPaidAmount)} ₫ · Đã chặn ${rs.duplicateBlockedCount} giao dịch trùng lặp."
                                    )

                                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        OrgKpiCard(
                                            title = "Giao dịch khớp",
                                            value = "${rs.matchedCount}",
                                            sub = "${formatter.format(rs.matchedBankAmount)} ₫",
                                            icon = Icons.Default.CheckCircle,
                                            accent = SuccessFg,
                                            bg = SuccessBg,
                                            modifier = Modifier.weight(1f)
                                        )
                                        OrgKpiCard(
                                            title = "Chặn trùng / Lệch",
                                            value = "${rs.duplicateBlockedCount} / ${rs.discrepancyCount}",
                                            sub = "Idempotency & SePay",
                                            icon = Icons.Default.SyncProblem,
                                            accent = if (rs.discrepancyCount > 0) DangerFg else PrimaryBlue,
                                            bg = if (rs.discrepancyCount > 0) DangerBg else InfoBg,
                                            modifier = Modifier.weight(1f)
                                        )
                                    }

                                    Button(
                                        onClick = {
                                            isRunningRecon = true
                                            scope.launch {
                                                try {
                                                    val res = ApiClient.getService(context).runPaymentReconciliation()
                                                    if (res.isSuccessful && res.body()?.data != null) {
                                                        reconciliation = res.body()!!.data!!
                                                        Toast.makeText(context, res.body()?.message ?: "Đã đối soát xong!", Toast.LENGTH_SHORT).show()
                                                    }
                                                } catch (e: Exception) {
                                                    if (e is kotlinx.coroutines.CancellationException) throw e
                                                } finally {
                                                    isRunningRecon = false
                                                }
                                            }
                                        },
                                        enabled = !isRunningRecon,
                                        modifier = Modifier.fillMaxWidth().height(44.dp),
                                        shape = RoundedCornerShape(12.dp),
                                        colors = ButtonDefaults.buttonColors(containerColor = roleAccent)
                                    ) {
                                        if (isRunningRecon) {
                                            CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp))
                                        } else {
                                            Icon(Icons.Default.FactCheck, null, modifier = Modifier.size(17.dp))
                                            Spacer(Modifier.width(6.dp))
                                            Text("Đồng bộ sao kê SePay & Đối soát 3 bên", fontSize = 12.sp, fontWeight = FontWeight.ExtraBold)
                                        }
                                    }

                                    if (reconciliation.transactions.isEmpty()) {
                                        GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp)) {
                                            Text(
                                                text = "Chưa có bản ghi sổ cái thanh toán nào.",
                                                fontSize = 12.sp,
                                                color = TextMuted,
                                                modifier = Modifier.padding(20.dp)
                                            )
                                        }
                                    } else {
                                        reconciliation.transactions.forEach { tx ->
                                            val (stBg, stFg) = when (tx.reconciliationStatus) {
                                                "MATCHED" -> SuccessBg to SuccessFg
                                                "DUPLICATE_IGNORED" -> InfoBg to PrimaryBlue
                                                else -> if (tx.resolved) Color(0xFFF1F5F9) to TextMuted else DangerBg to DangerFg
                                            }
                                            GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(15.dp)) {
                                                Column(
                                                    modifier = Modifier.padding(12.dp),
                                                    verticalArrangement = Arrangement.spacedBy(5.dp)
                                                ) {
                                                    Row(
                                                        modifier = Modifier.fillMaxWidth(),
                                                        horizontalArrangement = Arrangement.SpaceBetween,
                                                        verticalAlignment = Alignment.CenterVertically
                                                    ) {
                                                        Text(
                                                            text = "Đơn #${tx.orderCode ?: "N/A"} · ${tx.gateway}",
                                                            fontSize = 12.5.sp,
                                                            fontWeight = FontWeight.ExtraBold,
                                                            fontFamily = FontFamily.Monospace,
                                                            color = TextDark
                                                        )
                                                        Surface(shape = RoundedCornerShape(6.dp), color = stBg) {
                                                            Text(
                                                                text = if (tx.resolved && tx.reconciliationStatus != "MATCHED") "ĐÃ XỬ LÝ" else tx.reconciliationStatus,
                                                                fontSize = 9.sp,
                                                                fontWeight = FontWeight.ExtraBold,
                                                                color = stFg,
                                                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                                                            )
                                                        }
                                                    }
                                                    Text(
                                                        text = tx.eventTitle ?: "Giao dịch",
                                                        fontSize = 11.5.sp,
                                                        fontWeight = FontWeight.SemiBold,
                                                        color = TextDark,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                    Row(
                                                        modifier = Modifier.fillMaxWidth(),
                                                        horizontalArrangement = Arrangement.SpaceBetween,
                                                        verticalAlignment = Alignment.CenterVertically
                                                    ) {
                                                        Text(
                                                            text = "Thực nhận: ${formatter.format(tx.receivedAmount)} ₫ (Kỳ vọng: ${formatter.format(tx.expectedAmount)} ₫)" +
                                                                (tx.ticketCode?.let { " · Vé $it" } ?: ""),
                                                            fontSize = 10.5.sp,
                                                            color = TextMuted,
                                                            modifier = Modifier.weight(1f)
                                                        )
                                                        if (tx.reconciliationStatus !in listOf("MATCHED", "DUPLICATE_IGNORED") && !tx.resolved) {
                                                            TextButton(
                                                                onClick = {
                                                                    scope.launch {
                                                                        try {
                                                                            val res = ApiClient.getService(context)
                                                                                .runPaymentReconciliation(RunReconciliationRequest(resolveTxId = tx.id))
                                                                            if (res.isSuccessful && res.body()?.data != null) {
                                                                                reconciliation = res.body()!!.data!!
                                                                                Toast.makeText(context, "Đã xác nhận xử lý lệch đối soát", Toast.LENGTH_SHORT).show()
                                                                            }
                                                                        } catch (_: Exception) {}
                                                                    }
                                                                },
                                                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                                                            ) {
                                                                Text("Xử lý", fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, color = DangerFg)
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                } else {
                                SemanticAlertBanner(
                                    type = AlertType.WARNING,
                                    title = "Kiểm soát và thu hồi vé",
                                    message = "Email khách được che một phần. Chọn lý do trước khi thu hồi; thao tác sẽ được ghi vào nhật ký kiểm toán."
                                )

                                OutlinedTextField(
                                    value = ticketSearch,
                                    onValueChange = { ticketSearch = it },
                                    placeholder = { Text("Tìm theo mã vé, tên sự kiện hoặc chủ vé...", fontSize = 12.sp, color = TextSubtle) },
                                    leadingIcon = { Icon(Icons.Default.Search, null, tint = TextMuted, modifier = Modifier.size(18.dp)) },
                                    trailingIcon = {
                                        if (ticketSearch.isNotEmpty()) {
                                            IconButton(onClick = { ticketSearch = "" }) {
                                                Icon(Icons.Default.Close, null, tint = TextMuted, modifier = Modifier.size(16.dp))
                                            }
                                        }
                                    },
                                    singleLine = true,
                                    shape = RoundedCornerShape(14.dp),
                                    colors = OutlinedTextFieldDefaults.colors(
                                        focusedContainerColor = Color.White,
                                        unfocusedContainerColor = Color.White,
                                        focusedBorderColor = roleAccent,
                                        unfocusedBorderColor = BorderLight
                                    ),
                                    modifier = Modifier.fillMaxWidth()
                                )

                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    val allTickets = dashboard.recentTickets
                                    listOf(
                                        "ALL" to "Tất cả (${allTickets.size})",
                                        "ACTIVE" to "Hiệu lực (${allTickets.count { it.status == "ACTIVE" }})",
                                        "USED" to "Đã check-in (${allTickets.count { it.status == "USED" }})",
                                        "REVOKED" to "Đã thu hồi (${allTickets.count { it.status == "REVOKED" }})"
                                    ).forEach { (key, label) ->
                                        val active = ticketStatusFilter == key
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(10.dp))
                                                .background(if (active) roleAccent else Color.White)
                                                .border(1.dp, if (active) roleAccent else BorderLight, RoundedCornerShape(10.dp))
                                                .clickable { ticketStatusFilter = key }
                                                .padding(horizontal = 12.dp, vertical = 7.dp)
                                        ) {
                                            Text(label, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = if (active) Color.White else TextMuted)
                                        }
                                    }
                                }

                                val filteredTickets = remember(dashboard.recentTickets, ticketSearch, ticketStatusFilter) {
                                    val q = ticketSearch.trim().lowercase()
                                    dashboard.recentTickets.filter { t ->
                                        val matchStatus = ticketStatusFilter == "ALL" || t.status == ticketStatusFilter
                                        val matchQuery = q.isEmpty() ||
                                            t.ticketCode.lowercase().contains(q) ||
                                            (t.eventTitle?.lowercase()?.contains(q) == true) ||
                                            (t.ownerName?.lowercase()?.contains(q) == true)
                                        matchStatus && matchQuery
                                    }
                                }

                                if (filteredTickets.isEmpty()) {
                                    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp)) {
                                        Column(
                                            modifier = Modifier.fillMaxWidth().padding(26.dp),
                                            horizontalAlignment = Alignment.CenterHorizontally,
                                            verticalArrangement = Arrangement.spacedBy(6.dp)
                                        ) {
                                            Icon(Icons.Default.ConfirmationNumber, null, tint = TextSubtle, modifier = Modifier.size(32.dp))
                                            Text("Không có vé nào khớp bộ lọc", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextDark)
                                            Text("Thử đổi từ khóa tìm kiếm hoặc chọn bộ lọc trạng thái khác.", fontSize = 11.sp, color = TextMuted)
                                        }
                                    }
                                } else {
                                    filteredTickets.forEach { t ->
                                        val isActive = t.status == "ACTIVE"
                                        GlassCard(
                                            modifier = Modifier.fillMaxWidth(),
                                            shape = RoundedCornerShape(16.dp),
                                            borderColor = if (t.status == "REVOKED") DangerBorder else BorderLight
                                        ) {
                                            Row(
                                                modifier = Modifier.fillMaxWidth().padding(13.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                                            ) {
                                                Box(
                                                    modifier = Modifier
                                                        .size(40.dp)
                                                        .clip(RoundedCornerShape(12.dp))
                                                        .background(
                                                            when (t.status) {
                                                                "ACTIVE" -> SuccessBg
                                                                "USED" -> Color(0xFFF1F5F9)
                                                                else -> DangerBg
                                                            }
                                                        ),
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    Icon(
                                                        imageVector = when (t.status) {
                                                            "ACTIVE" -> Icons.Default.VerifiedUser
                                                            "USED" -> Icons.Default.DoneAll
                                                            else -> Icons.Default.GppBad
                                                        },
                                                        contentDescription = null,
                                                        tint = when (t.status) {
                                                            "ACTIVE" -> SuccessFg
                                                            "USED" -> TextMuted
                                                            else -> DangerFg
                                                        },
                                                        modifier = Modifier.size(20.dp)
                                                    )
                                                }

                                                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                                    Row(
                                                        verticalAlignment = Alignment.CenterVertically,
                                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                                    ) {
                                                        Text(
                                                            text = t.ticketCode,
                                                            fontSize = 13.sp,
                                                            fontWeight = FontWeight.ExtraBold,
                                                            fontFamily = FontFamily.Monospace,
                                                            color = TextDark
                                                        )
                                                        Surface(
                                                            shape = RoundedCornerShape(6.dp),
                                                            color = when (t.status) {
                                                                "ACTIVE" -> SuccessBg
                                                                "USED" -> Color(0xFFF1F5F9)
                                                                else -> DangerBg
                                                            }
                                                        ) {
                                                            Text(
                                                                text = when (t.status) {
                                                                    "ACTIVE" -> "HIỆU LỰC"
                                                                    "USED" -> "ĐÃ DÙNG"
                                                                    "REVOKED" -> "ĐÃ THU HỒI"
                                                                    else -> t.status
                                                                },
                                                                fontSize = 9.sp,
                                                                fontWeight = FontWeight.ExtraBold,
                                                                color = when (t.status) {
                                                                    "ACTIVE" -> SuccessFg
                                                                    "USED" -> TextMuted
                                                                    else -> DangerFg
                                                                },
                                                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                                            )
                                                        }
                                                    }
                                                    Text(
                                                        text = t.eventTitle ?: "Sự kiện",
                                                        fontSize = 12.sp,
                                                        fontWeight = FontWeight.SemiBold,
                                                        color = TextDark,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                    Text(
                                                        text = "${t.ownerName ?: "—"} (${t.ownerEmail ?: "***"}) · ${formatEventTime(t.issuedAt) ?: ""}",
                                                        fontSize = 10.sp,
                                                        color = TextMuted,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                }

                                                if (isActive) {
                                                    Button(
                                                        onClick = { pendingRevokeTicket = t },
                                                        colors = ButtonDefaults.buttonColors(containerColor = DangerFg),
                                                        shape = RoundedCornerShape(10.dp),
                                                        contentPadding = PaddingValues(horizontal = 11.dp, vertical = 6.dp),
                                                        modifier = Modifier.height(34.dp)
                                                    ) {
                                                        Text("Thu hồi", fontSize = 11.sp, fontWeight = FontWeight.ExtraBold)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                }
                            }

                            // ================= TAB NHÂN SỰ: QUẢN LÝ TÀI KHOẢN KHÁN GIẢ & NHÂN VIÊN SOÁT VÉ =================
                            OrgPortalTab.STAFF -> {
                                SemanticAlertBanner(
                                    type = AlertType.INFO,
                                    title = "Quản lý nhân viên và khán giả",
                                    message = "Thêm nhân viên soát vé, theo dõi tài khoản và quản lý quyền truy cập khi cần. Khán giả tự đăng ký trong ứng dụng."
                                )

                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    OrgKpiCard(
                                        title = "Nhân viên soát vé",
                                        value = "${accountsData.staffCount}",
                                        sub = "Có thể soát vé tại cổng",
                                        icon = Icons.Default.Badge,
                                        accent = SuccessFg,
                                        bg = SuccessBg,
                                        modifier = Modifier.weight(1f)
                                    )
                                    OrgKpiCard(
                                        title = "Tài khoản khán giả",
                                        value = "${accountsData.customerCount}",
                                        sub = "${accountsData.lockedCount} tài khoản đang bị khóa",
                                        icon = Icons.Default.People,
                                        accent = roleAccent,
                                        bg = InfoBg,
                                        modifier = Modifier.weight(1f)
                                    )
                                }

                                Button(
                                    onClick = { showCreateStaffSheet = true },
                                    modifier = Modifier.fillMaxWidth().height(45.dp),
                                    shape = RoundedCornerShape(12.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = roleAccent)
                                ) {
                                    Icon(Icons.Default.PersonAdd, null, modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.width(7.dp))
                                    Text("Thêm nhân viên soát vé", fontSize = 12.sp, fontWeight = FontWeight.ExtraBold)
                                }

                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    listOf(
                                        "ALL" to "Tất cả (${accountsData.accounts.size})",
                                        "STAFF" to "Nhân viên (${accountsData.staffCount})",
                                        "CUSTOMER" to "Khán giả (${accountsData.customerCount})"
                                    ).forEach { (rKey, rLabel) ->
                                        val active = accountRoleFilter == rKey
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(10.dp))
                                                .background(if (active) roleAccent else Color.White)
                                                .border(1.dp, if (active) roleAccent else BorderLight, RoundedCornerShape(10.dp))
                                                .clickable { accountRoleFilter = rKey }
                                                .padding(horizontal = 12.dp, vertical = 7.dp)
                                        ) {
                                            Text(rLabel, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = if (active) Color.White else TextMuted)
                                        }
                                    }
                                }

                                val filteredAccounts = remember(accountsData.accounts, accountRoleFilter) {
                                    if (accountRoleFilter == "ALL") accountsData.accounts
                                    else accountsData.accounts.filter { it.role == accountRoleFilter }
                                }

                                filteredAccounts.forEach { acc ->
                                    val canToggleLock = acc.role == "STAFF" || (isAdmin && acc.role == "CUSTOMER")
                                    val (roleBg, roleFg) = when (acc.role) {
                                        "STAFF" -> SuccessBg to SuccessFg
                                        "ORGANIZER" -> PurpleBg to PurpleText
                                        else -> InfoBg to PrimaryBlue
                                    }
                                    GlassCard(
                                        modifier = Modifier.fillMaxWidth(),
                                        shape = RoundedCornerShape(15.dp),
                                        borderColor = if (!acc.isActive || acc.isLockedOut) DangerBorder else BorderLight
                                    ) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth().padding(13.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                                        ) {
                                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                                Row(
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                                ) {
                                                    Surface(shape = RoundedCornerShape(6.dp), color = roleBg) {
                                                        Text(
                                                            text = when (acc.role) {
                                                                "STAFF" -> "NHÂN VIÊN"
                                                                "ORGANIZER" -> "BAN TỔ CHỨC"
                                                                else -> "KHÁN GIẢ"
                                                            },
                                                            fontSize = 9.sp,
                                                            fontWeight = FontWeight.ExtraBold,
                                                            color = roleFg,
                                                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                                        )
                                                    }
                                                    if (!acc.isActive || acc.isLockedOut) {
                                                        Surface(shape = RoundedCornerShape(6.dp), color = DangerBg) {
                                                            Text(
                                                                text = "ĐÃ KHÓA",
                                                                fontSize = 8.5.sp,
                                                                fontWeight = FontWeight.ExtraBold,
                                                                color = DangerFg,
                                                                modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp)
                                                            )
                                                        }
                                                    }
                                                }
                                                Text(acc.fullName, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextDark)
                                                Text(
                                                    text = "${acc.email} · SĐT: ${acc.phoneMasked}",
                                                    fontSize = 10.5.sp,
                                                    color = TextMuted,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                                Text(
                                                    text = if (acc.role == "STAFF") {
                                                        "Đã soát vé: ${acc.totalScans} lượt · Thiết bị: ${if (acc.isDeviceBound) "Đã liên kết" else "Chưa liên kết"}"
                                                    } else {
                                                        "Vé đang sở hữu: ${acc.activeTickets} vé · Thiết bị: ${if (acc.isDeviceBound) "Đã liên kết" else "Chưa liên kết"}"
                                                    },
                                                    fontSize = 10.sp,
                                                    color = TextSubtle
                                                )
                                            }

                                            if (canToggleLock) {
                                                val willActivate = !acc.isActive || acc.isLockedOut
                                                OutlinedButton(
                                                    onClick = {
                                                        onRequireBiometric(
                                                            if (willActivate) "Mở khóa tài khoản" else "Khóa tài khoản truy cập",
                                                            "${acc.fullName} (${acc.email})"
                                                        ) {
                                                            scope.launch {
                                                                try {
                                                                    val res = ApiClient.getService(context).updateAccountStatus(
                                                                        acc.id,
                                                                        UpdateAccountStatusRequest(
                                                                            isActive = willActivate,
                                                                            reason = if (willActivate) "Mở khóa từ cổng quản trị" else "Đình chỉ quyền truy cập"
                                                                        )
                                                                    )
                                                                    if (res.isSuccessful && res.body()?.success == true) {
                                                                        Toast.makeText(context, res.body()?.message ?: "Đã cập nhật", Toast.LENGTH_SHORT).show()
                                                                        loadAll()
                                                                    } else {
                                                                        Toast.makeText(context, res.body()?.error ?: "Lỗi cập nhật", Toast.LENGTH_SHORT).show()
                                                                    }
                                                                } catch (_: Exception) {}
                                                            }
                                                        }
                                                    },
                                                    shape = RoundedCornerShape(9.dp),
                                                    border = BorderStroke(1.dp, if (willActivate) SuccessBorder else DangerBorder),
                                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                                    modifier = Modifier.height(32.dp)
                                                ) {
                                                    Text(
                                                        text = if (willActivate) "Mở khóa" else "Khóa",
                                                        fontSize = 10.5.sp,
                                                        fontWeight = FontWeight.ExtraBold,
                                                        color = if (willActivate) SuccessFg else DangerFg
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            // ================= TAB SIEM: TRUNG TÂM GIÁM SÁT AN NINH (ADMIN POSTURE) =================
                            OrgPortalTab.SIEM -> {
                                if (isAdmin) {
                                    CryptoTerminalBox(
                                        title = "Admin Root Security Posture · Zero-Trust",
                                        badgeText = "ALL LAYERS ACTIVE",
                                        badgeColor = TerminalTextEmerald,
                                        lines = listOf(
                                            "HARDWARE KEYSTORE" to hwSecurityLevel,
                                            "TICKET SIGNATURE" to "ECDSA P-256 (secp256r1) + Dynamic QR TOTP 30s",
                                            "DATA AT REST" to "AES-256-GCM Vault + EncryptedSharedPreferences (SIV/GCM)",
                                            "PAYMENT GATEWAY" to "VietQR EMVCo + SePay Fail-Closed HMAC-SHA256",
                                            "RBAC PRIVILEGE" to "ADMIN: Full Event Ops + Revocation + SIEM + QR & NFC Gate"
                                        )
                                    )
                                } else {
                                    SemanticAlertBanner(
                                        type = AlertType.INFO,
                                        title = "Trung tâm Giám sát An ninh (SIEM)",
                                        message = "Theo dõi thời gian thực các hành vi bất thường: Replay Attack tại cổng, giả mạo chữ ký Webhook SePay, vượt hạn mức đầu cơ vé và đăng nhập sai nhiều lần."
                                    )
                                }

                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = "Nhật ký kiểm toán bảo mật",
                                        fontSize = 16.sp,
                                        fontWeight = FontWeight.ExtraBold,
                                        color = TextDark
                                    )
                                    Text(
                                        text = "${auditLogs.size} bản ghi gần nhất",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = TextMuted
                                    )
                                }

                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    listOf(
                                        "ALL" to "Tất cả (${auditLogs.size})",
                                        "CRITICAL" to "CRITICAL (${auditLogs.count { it.severity == "CRITICAL" }})",
                                        "HIGH" to "HIGH (${auditLogs.count { it.severity == "HIGH" }})",
                                        "WARNING" to "WARNING (${auditLogs.count { it.severity == "WARNING" }})",
                                        "INFO" to "INFO (${auditLogs.count { it.severity == "INFO" }})"
                                    ).forEach { (sev, label) ->
                                        val active = severityFilter == sev
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(10.dp))
                                                .background(if (active) roleAccent else Color.White)
                                                .border(1.dp, if (active) roleAccent else BorderLight, RoundedCornerShape(10.dp))
                                                .clickable { severityFilter = sev }
                                                .padding(horizontal = 11.dp, vertical = 6.dp)
                                        ) {
                                            Text(label, fontSize = 10.sp, fontWeight = FontWeight.Bold, color = if (active) Color.White else TextMuted)
                                        }
                                    }
                                }

                                val filteredAudit = remember(auditLogs, severityFilter) {
                                    if (severityFilter == "ALL") auditLogs else auditLogs.filter { it.severity == severityFilter }
                                }

                                if (filteredAudit.isEmpty()) {
                                    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp)) {
                                        Column(
                                            modifier = Modifier.fillMaxWidth().padding(26.dp),
                                            horizontalAlignment = Alignment.CenterHorizontally,
                                            verticalArrangement = Arrangement.spacedBy(6.dp)
                                        ) {
                                            Icon(Icons.Default.Shield, null, tint = AccentMint, modifier = Modifier.size(34.dp))
                                            Text("Không có cảnh báo mức $severityFilter", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextDark)
                                            Text("Hệ thống đang vận hành an toàn, chưa ghi nhận sự kiện thuộc nhóm này.", fontSize = 11.sp, color = TextMuted)
                                        }
                                    }
                                } else {
                                    filteredAudit.forEach { log ->
                                        val (sevBg, sevFg, sevBorder) = when (log.severity) {
                                            "CRITICAL" -> Triple(DangerBg, Color(0xFFB91C1C), DangerBorder)
                                            "HIGH" -> Triple(Color(0xFFFFEDD5), Color(0xFFC2410C), Color(0xFFFED7AA))
                                            "WARNING" -> Triple(WarningBg, WarningFg, WarningBorder)
                                            else -> Triple(InfoBg, PrimaryBlue, InfoBorder)
                                        }
                                        val detailText = remember(log.details) {
                                            log.details?.toString()?.takeIf { it.isNotBlank() && it != "null" && it != "{}" }
                                        }

                                        GlassCard(
                                            modifier = Modifier.fillMaxWidth(),
                                            shape = RoundedCornerShape(15.dp),
                                            borderColor = if (log.severity == "CRITICAL" || log.severity == "HIGH") sevBorder else BorderLight
                                        ) {
                                            Column(
                                                modifier = Modifier.padding(13.dp),
                                                verticalArrangement = Arrangement.spacedBy(6.dp)
                                            ) {
                                                Row(
                                                    modifier = Modifier.fillMaxWidth(),
                                                    horizontalArrangement = Arrangement.SpaceBetween,
                                                    verticalAlignment = Alignment.CenterVertically
                                                ) {
                                                    Row(
                                                        verticalAlignment = Alignment.CenterVertically,
                                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                        modifier = Modifier.weight(1f)
                                                    ) {
                                                        Box(
                                                            modifier = Modifier
                                                                .size(8.dp)
                                                                .clip(CircleShape)
                                                                .background(sevFg)
                                                        )
                                                        Text(
                                                            text = log.action,
                                                            fontSize = 12.sp,
                                                            fontWeight = FontWeight.ExtraBold,
                                                            fontFamily = FontFamily.Monospace,
                                                            color = TextDark,
                                                            maxLines = 1,
                                                            overflow = TextOverflow.Ellipsis
                                                        )
                                                    }
                                                    Surface(shape = RoundedCornerShape(6.dp), color = sevBg) {
                                                        Text(
                                                            text = log.severity,
                                                            fontSize = 9.sp,
                                                            fontWeight = FontWeight.ExtraBold,
                                                            color = sevFg,
                                                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                                                        )
                                                    }
                                                }
                                                Text(
                                                    text = "IP nguồn: ${log.ipAddress ?: "N/A"} · ${formatEventTime(log.createdAt) ?: ""}",
                                                    fontSize = 10.sp,
                                                    color = TextMuted
                                                )
                                                if (detailText != null) {
                                                    Box(
                                                        modifier = Modifier
                                                            .fillMaxWidth()
                                                            .clip(RoundedCornerShape(8.dp))
                                                            .background(Color(0xFFF8FAFC))
                                                            .border(1.dp, BorderLight, RoundedCornerShape(8.dp))
                                                            .padding(horizontal = 9.dp, vertical = 6.dp)
                                                    ) {
                                                        Text(
                                                            text = detailText,
                                                            fontSize = 10.sp,
                                                            fontFamily = FontFamily.Monospace,
                                                            color = TextMuted,
                                                            maxLines = 2,
                                                            overflow = TextOverflow.Ellipsis
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                Spacer(Modifier.height(92.dp))
            }

            FrostedCapsuleBottomNav(
                items = orgTabs,
                selectedIndex = activeTab,
                onSelect = { activeTab = it },
                modifier = Modifier.align(Alignment.BottomCenter)
            )
        }
    }

    // Revoke Ticket Reason & Biometric Confirmation Dialog
    pendingRevokeTicket?.let { target ->
        var selectedReason by remember(target.id) { mutableStateOf("Nghi vấn phe vé / đầu cơ chợ đen") }
        val reasons = listOf(
            "Nghi vấn phe vé / đầu cơ chợ đen",
            "Phát hiện hành vi gian lận thanh toán",
            "Yêu cầu khóa khẩn cấp từ chủ sở hữu"
        )
        AlertDialog(
            onDismissRequest = { pendingRevokeTicket = null },
            shape = RoundedCornerShape(22.dp),
            containerColor = Color.White,
            title = {
                Text(
                    text = "Thu hồi vé ${target.ticketCode}?",
                    fontSize = 17.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = TextDark
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Chọn lý do thu hồi để ghi vào nhật ký kiểm toán:",
                        fontSize = 12.sp,
                        color = TextMuted
                    )
                    reasons.forEach { r ->
                        val active = selectedReason == r
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = if (active) DangerBg else Color(0xFFF8FAFC),
                            border = BorderStroke(1.dp, if (active) DangerFg else BorderLight),
                            onClick = { selectedReason = r },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = r,
                                fontSize = 11.sp,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                color = if (active) DangerFg else TextDark,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp)
                            )
                        }
                    }
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingRevokeTicket = null }) {
                    Text("Hủy", color = TextMuted, fontWeight = FontWeight.SemiBold)
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        val ticketToRevoke = target
                        val reasonText = "${if (isAdmin) "[ADMIN]" else "[BTC]"} $selectedReason"
                        pendingRevokeTicket = null
                        onRequireBiometric(
                            "Xác nhận Thu hồi Vé Gian lận",
                            "Vô hiệu hóa vĩnh viễn vé ${ticketToRevoke.ticketCode}"
                        ) {
                            scope.launch {
                                try {
                                    val res = ApiClient.getService(context)
                                        .revokeTicket(ticketToRevoke.id, RevokeTicketRequest(reasonText))
                                    if (res.isSuccessful && res.body()?.success == true) {
                                        Toast.makeText(context, "Đã thu hồi vé ${ticketToRevoke.ticketCode}!", Toast.LENGTH_LONG).show()
                                        loadAll()
                                    } else {
                                        Toast.makeText(context, res.body()?.error ?: "Lỗi thu hồi", Toast.LENGTH_SHORT).show()
                                    }
                                } catch (e: Exception) {
                                    if (e is kotlinx.coroutines.CancellationException) throw e
                                    Toast.makeText(context, "Lỗi: ${e.message}", Toast.LENGTH_SHORT).show()
                                }
                            }
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = DangerFg),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text("Xác thực & Thu hồi", fontWeight = FontWeight.ExtraBold)
                }
            }
        )
    }

    if (showEventRevenueSheet) {
        ModalBottomSheet(
            onDismissRequest = { showEventRevenueSheet = false },
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 560.dp)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 22.dp)
                    .padding(bottom = 30.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "Doanh thu theo sự kiện",
                    fontSize = 18.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = TextDark
                )
                Text(
                    text = "Tổng ${formatter.format(dashboard.summary.totalRevenue)} ₫ từ ${dashboard.summary.paidOrders} đơn đã thanh toán",
                    fontSize = 12.sp,
                    color = TextMuted
                )
                Button(
                    onClick = {
                        showEventRevenueSheet = false
                        activeTab = visibleTabs.indexOf(OrgPortalTab.ANALYTICS).coerceAtLeast(0)
                    },
                    modifier = Modifier.fillMaxWidth().height(42.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = roleAccent)
                ) {
                    Icon(Icons.Default.BarChart, null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Xem biểu đồ theo tháng, năm & từng sân", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
                if (dashboard.eventRevenue.isEmpty()) {
                    Text(
                        text = "Chưa có sự kiện để hiển thị doanh thu.",
                        fontSize = 12.sp,
                        color = TextMuted,
                        modifier = Modifier.padding(vertical = 20.dp)
                    )
                } else {
                    dashboard.eventRevenue.forEach { event ->
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(14.dp),
                            color = Color(0xFFF8FAFC),
                            border = BorderStroke(1.dp, BorderLight)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(14.dp),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = event.title,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = TextDark,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Text(
                                        text = "${event.paidOrders} đơn đã thanh toán",
                                        fontSize = 11.sp,
                                        color = TextMuted
                                    )
                                }
                                Text(
                                    text = "${formatter.format(event.revenue)} ₫",
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = roleAccent
                                )
                            }
                        }
                    }
                }
            }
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
        val fixedLocation = FIXED_VENUE_LOCATION
        var evPrice by remember { mutableStateOf("2000") }
        var evQty by remember { mutableStateOf("300") }
        var useCustomZonePricing by remember { mutableStateOf(true) }
        var zonePriceInputs by remember {
            mutableStateOf(
                DEFAULT_ZONE_TIER_SPECS.associate { spec ->
                    spec.code to computeDefaultTierPrice(2000.0, spec.multiplier).toLong().toString()
                }
            )
        }
        var isCreating by remember { mutableStateOf(false) }

        ModalBottomSheet(
            onDismissRequest = { if (!isCreating) showCreateEventSheet = false },
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 640.dp)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 22.dp)
                    .padding(bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Icon(Icons.Default.EventAvailable, null, tint = roleAccent, modifier = Modifier.size(22.dp))
                    Text("Phát hành sự kiện mới", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)
                }
                Text(
                    text = "Bạn có thể tự đặt giá cho từng khu vực khán đài hoặc dùng giá gốc × hệ số.",
                    fontSize = 11.sp,
                    color = TextMuted
                )
                OutlinedTextField(
                    value = evTitle, onValueChange = { evTitle = it },
                    label = { Text("Tên sự kiện / Concert") },
                    placeholder = { Text("VD: Đêm Nhạc Sinh Viên KMA 2026") },
                    singleLine = true, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)
                )
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = Color(0xFFF8FAFC),
                    border = BorderStroke(1.dp, BorderLight)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Icon(Icons.Default.Stadium, contentDescription = null, tint = roleAccent, modifier = Modifier.size(20.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Địa điểm cố định (Mô hình 3D)",
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                color = TextMuted
                            )
                            Text(
                                text = fixedLocation,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                color = TextDark
                            )
                        }
                    }
                }
                val parsedQty = evQty.toIntOrNull()
                val qtyExceedsCap = parsedQty != null && parsedQty > MAX_STADIUM_SEATS
                OutlinedTextField(
                    value = evQty,
                    onValueChange = { evQty = it.filter { c -> c.isDigit() } },
                    label = { Text("Tổng số vé mở bán (tối đa $MAX_STADIUM_SEATS ghế)") },
                    isError = qtyExceedsCap || (evQty.isNotEmpty() && (parsedQty ?: 0) < 1),
                    supportingText = {
                        Text(
                            text = if (qtyExceedsCap) {
                                "Vượt sức chứa thực tế của sân ($MAX_STADIUM_SEATS ghế)"
                            } else {
                                "Sức chứa sơ đồ 6 khu vực hiện tại: $MAX_STADIUM_SEATS ghế"
                            },
                            fontSize = 11.sp
                        )
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                )

                ZonePricingEditorSection(
                    useCustomPricing = useCustomZonePricing,
                    onToggleCustomPricing = { useCustomZonePricing = it },
                    basePriceText = evPrice,
                    onBasePriceChange = { evPrice = it.filter { c -> c.isDigit() } },
                    zonePriceInputs = zonePriceInputs,
                    onZonePriceChange = { code, value ->
                        zonePriceInputs = zonePriceInputs.toMutableMap().apply {
                            put(code, value.filter { c -> c.isDigit() })
                        }
                    },
                    onFillFromBasePrice = {
                        val base = evPrice.toDoubleOrNull()?.takeIf { it > 0 } ?: 2000.0
                        zonePriceInputs = DEFAULT_ZONE_TIER_SPECS.associate { spec ->
                            spec.code to computeDefaultTierPrice(base, spec.multiplier).toLong().toString()
                        }
                    },
                    accent = roleAccent,
                    formatter = formatter
                )

                Button(
                    onClick = {
                        if (evTitle.isBlank()) {
                            Toast.makeText(context, "Vui lòng nhập tên sự kiện", Toast.LENGTH_SHORT).show()
                            return@Button
                        }
                        val validQty = evQty.toIntOrNull()
                        if (validQty == null || validQty < 1 || validQty > MAX_STADIUM_SEATS) {
                            Toast.makeText(context, "Tổng số vé phải từ 1 đến $MAX_STADIUM_SEATS ghế", Toast.LENGTH_SHORT).show()
                            return@Button
                        }
                        val parsedCustomZones = if (useCustomZonePricing) {
                            val map = mutableMapOf<String, Double>()
                            for (spec in DEFAULT_ZONE_TIER_SPECS) {
                                val raw = zonePriceInputs[spec.code].orEmpty().trim()
                                if (raw.isEmpty()) {
                                    Toast.makeText(context, "Vui lòng nhập giá cho khu vực ${spec.name}", Toast.LENGTH_SHORT).show()
                                    return@Button
                                }
                                val num = raw.toDoubleOrNull()
                                if (num == null || num <= 0.0) {
                                    Toast.makeText(context, "Giá khu vực ${spec.name} phải lớn hơn 0", Toast.LENGTH_SHORT).show()
                                    return@Button
                                }
                                map[spec.code] = num
                            }
                            map
                        } else null

                        val basePrice = if (useCustomZonePricing) {
                            parsedCustomZones?.get("PREM-S")
                                ?: parsedCustomZones?.values?.minOrNull()
                                ?: 2000.0
                        } else {
                            val bp = evPrice.toDoubleOrNull()
                            if (bp == null || bp <= 0.0) {
                                Toast.makeText(context, "Giá vé gốc phải lớn hơn 0", Toast.LENGTH_SHORT).show()
                                return@Button
                            }
                            bp
                        }

                        isCreating = true
                        scope.launch {
                            try {
                                val res = ApiClient.getService(context).createEvent(
                                    CreateEventRequest(
                                        title = evTitle.trim(),
                                        description = "Sự kiện do ban tổ chức tạo trên SecureTicket.",
                                        location = fixedLocation,
                                        startTime = "2026-12-30T19:30:00",
                                        endTime = "2026-12-30T23:00:00",
                                        totalTickets = validQty,
                                        ticketPrice = basePrice,
                                        zonePrices = parsedCustomZones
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
                    colors = ButtonDefaults.buttonColors(containerColor = roleAccent)
                ) {
                    if (isCreating) CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp))
                    else Text("Phát hành sự kiện ngay", fontWeight = FontWeight.ExtraBold)
                }
            }
        }
    }

    // Bottom Sheet Cấu hình / Chỉnh sửa Giá từng Khu vực (PUT /api/events/{id}/pricing)
    editingPricingEvent?.let { targetEvent ->
        var useCustomZonePricing by remember(targetEvent.id) {
            mutableStateOf(true)
        }
        var basePriceText by remember(targetEvent.id) {
            mutableStateOf(targetEvent.ticketPrice.toLong().coerceAtLeast(1000L).toString())
        }
        var zonePriceInputs by remember(targetEvent.id) {
            mutableStateOf(
                DEFAULT_ZONE_TIER_SPECS.associate { spec ->
                    val current = resolveEventZonePrice(targetEvent.ticketPrice, targetEvent.zonePrices, spec)
                    spec.code to current.toLong().toString()
                }
            )
        }
        var isSavingPricing by remember { mutableStateOf(false) }

        ModalBottomSheet(
            onDismissRequest = { if (!isSavingPricing) editingPricingEvent = null },
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 640.dp)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 22.dp)
                    .padding(bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Icon(Icons.Default.Payments, null, tint = roleAccent, modifier = Modifier.size(22.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Cấu hình giá từng khu vực", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)
                        Text(
                            text = targetEvent.title,
                            fontSize = 11.sp,
                            color = TextMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                ZonePricingEditorSection(
                    useCustomPricing = useCustomZonePricing,
                    onToggleCustomPricing = { useCustomZonePricing = it },
                    basePriceText = basePriceText,
                    onBasePriceChange = { basePriceText = it.filter { c -> c.isDigit() } },
                    zonePriceInputs = zonePriceInputs,
                    onZonePriceChange = { code, value ->
                        zonePriceInputs = zonePriceInputs.toMutableMap().apply {
                            put(code, value.filter { c -> c.isDigit() })
                        }
                    },
                    onFillFromBasePrice = {
                        val base = basePriceText.toDoubleOrNull()?.takeIf { it > 0 } ?: targetEvent.ticketPrice
                        zonePriceInputs = DEFAULT_ZONE_TIER_SPECS.associate { spec ->
                            spec.code to computeDefaultTierPrice(base, spec.multiplier).toLong().toString()
                        }
                    },
                    accent = roleAccent,
                    formatter = formatter
                )

                Button(
                    onClick = {
                        val requestBody = if (useCustomZonePricing) {
                            val map = mutableMapOf<String, Double>()
                            for (spec in DEFAULT_ZONE_TIER_SPECS) {
                                val raw = zonePriceInputs[spec.code].orEmpty().trim()
                                if (raw.isEmpty()) {
                                    Toast.makeText(context, "Vui lòng nhập giá cho khu vực ${spec.name}", Toast.LENGTH_SHORT).show()
                                    return@Button
                                }
                                val num = raw.toDoubleOrNull()
                                if (num == null || num <= 0.0) {
                                    Toast.makeText(context, "Giá khu vực ${spec.name} phải lớn hơn 0", Toast.LENGTH_SHORT).show()
                                    return@Button
                                }
                                map[spec.code] = num
                            }
                            UpdateEventPricingRequest(
                                ticketPrice = map["PREM-S"] ?: map.values.minOrNull(),
                                zonePrices = map
                            )
                        } else {
                            val bp = basePriceText.toDoubleOrNull()
                            if (bp == null || bp <= 0.0) {
                                Toast.makeText(context, "Giá vé gốc phải lớn hơn 0", Toast.LENGTH_SHORT).show()
                                return@Button
                            }
                            UpdateEventPricingRequest(
                                ticketPrice = bp,
                                zonePrices = null
                            )
                        }

                        isSavingPricing = true
                        scope.launch {
                            try {
                                val res = ApiClient.getService(context).updateEventPricing(targetEvent.id, requestBody)
                                if (res.isSuccessful && res.body()?.success == true) {
                                    Toast.makeText(context, "Đã cập nhật bảng giá sự kiện!", Toast.LENGTH_LONG).show()
                                    editingPricingEvent = null
                                    loadAll()
                                } else {
                                    Toast.makeText(context, res.body()?.error ?: "Không thể cập nhật bảng giá", Toast.LENGTH_SHORT).show()
                                }
                            } catch (e: Exception) {
                                if (e is kotlinx.coroutines.CancellationException) throw e
                                Toast.makeText(context, "Lỗi: ${e.message}", Toast.LENGTH_SHORT).show()
                            } finally {
                                isSavingPricing = false
                            }
                        }
                    },
                    enabled = !isSavingPricing,
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = roleAccent)
                ) {
                    if (isSavingPricing) CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp))
                    else Text("Lưu bảng giá mới", fontWeight = FontWeight.ExtraBold)
                }
            }
        }
    }

    // Bottom Sheet Cấp tài khoản Nhân viên Soát vé (POST /api/auth/staff)
    if (showCreateStaffSheet) {
        var stName by remember { mutableStateOf("") }
        var stEmail by remember { mutableStateOf("") }
        var stPhone by remember { mutableStateOf("") }
        var stPassword by remember { mutableStateOf("") }
        var isCreatingStaff by remember { mutableStateOf(false) }

        ModalBottomSheet(
            onDismissRequest = { if (!isCreatingStaff) showCreateStaffSheet = false },
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 22.dp)
                    .padding(bottom = 30.dp),
                verticalArrangement = Arrangement.spacedBy(11.dp)
            ) {
                Text("Thêm nhân viên soát vé", fontSize = 17.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)
                Text(
                    "Tài khoản này dùng để kiểm tra vé tại cổng sự kiện.",
                    fontSize = 11.sp,
                    color = TextMuted
                )
                OutlinedTextField(
                    value = stName,
                    onValueChange = { stName = it },
                    label = { Text("Họ và tên nhân viên") },
                    placeholder = { Text("VD: Lê Văn Hùng (Cổng Khán Đài A)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                )
                OutlinedTextField(
                    value = stEmail,
                    onValueChange = { stEmail = it },
                    label = { Text("Email đăng nhập ca trực") },
                    placeholder = { Text("VD: nhanvien@example.com") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                )
                OutlinedTextField(
                    value = stPhone,
                    onValueChange = { stPhone = it },
                    label = { Text("Số điện thoại") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                )
                OutlinedTextField(
                    value = stPassword,
                    onValueChange = { stPassword = it },
                    label = { Text("Mật khẩu (ít nhất 8 ký tự)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                )
                Button(
                    onClick = {
                        if (stName.isBlank() || stEmail.isBlank() || stPassword.length < 8) {
                            Toast.makeText(context, "Vui lòng nhập họ tên, email và mật khẩu ít nhất 8 ký tự", Toast.LENGTH_SHORT).show()
                            return@Button
                        }
                        isCreatingStaff = true
                        scope.launch {
                            try {
                                val res = ApiClient.getService(context).createStaffAccount(
                                    CreateStaffRequest(
                                        email = stEmail.trim(),
                                        password = stPassword,
                                        fullName = stName.trim(),
                                        phone = stPhone.trim().ifBlank { null }
                                    )
                                )
                                if (res.isSuccessful && res.body()?.success == true) {
                                    Toast.makeText(context, "Đã cấp tài khoản Nhân viên soát vé!", Toast.LENGTH_LONG).show()
                                    showCreateStaffSheet = false
                                    loadAll()
                                } else {
                                    Toast.makeText(context, res.body()?.error ?: "Không thể tạo tài khoản", Toast.LENGTH_SHORT).show()
                                }
                            } catch (e: Exception) {
                                if (e is kotlinx.coroutines.CancellationException) throw e
                                Toast.makeText(context, "Lỗi: ${e.message}", Toast.LENGTH_SHORT).show()
                            } finally {
                                isCreatingStaff = false
                            }
                        }
                    },
                    enabled = !isCreatingStaff,
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = roleAccent)
                ) {
                    if (isCreatingStaff) {
                        CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp))
                    } else {
                        Text("Khởi tạo Nhân viên Soát vé", fontWeight = FontWeight.ExtraBold)
                    }
                }
            }
        }
    }
}

@Composable
private fun OrgKpiCard(
    title: String,
    value: String,
    sub: String,
    icon: ImageVector,
    accent: Color,
    bg: Color,
    onClick: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    GlassCard(
        modifier = modifier,
        shape = RoundedCornerShape(16.dp),
        onClick = onClick
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(bg),
                contentAlignment = Alignment.Center
            ) {
                Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.size(19.dp))
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = value,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Black,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                    color = accent,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = title,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = TextDark,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = sub,
                    fontSize = 9.sp,
                    color = TextSubtle,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
private fun ZonePricingEditorSection(
    useCustomPricing: Boolean,
    onToggleCustomPricing: (Boolean) -> Unit,
    basePriceText: String,
    onBasePriceChange: (String) -> Unit,
    zonePriceInputs: Map<String, String>,
    onZonePriceChange: (code: String, value: String) -> Unit,
    onFillFromBasePrice: () -> Unit,
    accent: Color,
    formatter: DecimalFormat
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Hình thức định giá vé", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = TextDark)

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(Color(0xFFF1F5F9))
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            listOf(
                true to "Tự chỉnh từng phần",
                false to "Giá gốc × hệ số"
            ).forEach { (customMode, label) ->
                val active = useCustomPricing == customMode
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = 40.dp)
                        .clip(RoundedCornerShape(9.dp))
                        .background(if (active) Color.White else Color.Transparent)
                        .clickable { onToggleCustomPricing(customMode) },
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = label,
                        fontSize = 12.sp,
                        fontWeight = if (active) FontWeight.ExtraBold else FontWeight.SemiBold,
                        color = if (active) accent else TextMuted
                    )
                }
            }
        }

        if (useCustomPricing) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = basePriceText,
                    onValueChange = onBasePriceChange,
                    label = { Text("Giá gốc tham chiếu (VND)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp)
                )
                OutlinedButton(
                    onClick = onFillFromBasePrice,
                    modifier = Modifier.height(52.dp),
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, accent.copy(alpha = 0.4f)),
                    contentPadding = PaddingValues(horizontal = 10.dp)
                ) {
                    Text(
                        text = "Điền theo\nhệ số",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = accent
                    )
                }
            }

            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
                color = Color(0xFFF8FAFC),
                border = BorderStroke(1.dp, BorderLight)
            ) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = "Giá bán riêng cho 6 khu vực",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = TextDark
                    )
                    DEFAULT_ZONE_TIER_SPECS.forEach { spec ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = spec.name,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = TextDark,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = "${spec.code} · ${spec.seatCount} ghế",
                                    fontSize = 10.sp,
                                    color = TextMuted
                                )
                            }
                            OutlinedTextField(
                                value = zonePriceInputs[spec.code].orEmpty(),
                                onValueChange = { onZonePriceChange(spec.code, it) },
                                suffix = { Text("₫", fontSize = 12.sp, color = TextMuted) },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                singleLine = true,
                                modifier = Modifier.width(138.dp),
                                shape = RoundedCornerShape(10.dp)
                            )
                        }
                    }
                }
            }
        } else {
            OutlinedTextField(
                value = basePriceText,
                onValueChange = onBasePriceChange,
                label = { Text("Giá vé gốc Standard (VND)") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp)
            )
            val baseVal = basePriceText.toDoubleOrNull() ?: 0.0
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
                color = Color(0xFFF8FAFC),
                border = BorderStroke(1.dp, BorderLight)
            ) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = "Bảng giá tự động theo hệ số",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = TextDark
                    )
                    DEFAULT_ZONE_TIER_SPECS.forEach { spec ->
                        val computed = computeDefaultTierPrice(baseVal, spec.multiplier)
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "${spec.name} (${spec.multiplier}x)",
                                fontSize = 11.sp,
                                color = TextMuted
                            )
                            Text(
                                text = "${formatter.format(computed)} ₫",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                                color = TextDark
                            )
                        }
                    }
                }
            }
        }
    }
}
