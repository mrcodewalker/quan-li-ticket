package com.example.quan_ly_ticket.ui.screens

import android.widget.Toast
import androidx.compose.animation.core.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.quan_ly_ticket.data.api.ApiClient
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.data.model.LogoutRequest
import com.example.quan_ly_ticket.data.model.ValidationLogItem
import com.example.quan_ly_ticket.data.model.ValidationStats
import com.example.quan_ly_ticket.ui.components.AlertType
import com.example.quan_ly_ticket.ui.components.EventCardSkeleton
import com.example.quan_ly_ticket.ui.components.GlassCard
import com.example.quan_ly_ticket.ui.components.LogoutConfirmationDialog
import com.example.quan_ly_ticket.ui.components.SemanticAlertBanner
import com.example.quan_ly_ticket.ui.theme.*
import kotlinx.coroutines.launch

/**
 * Cổng Soát Vé Chuyên Biệt cho Nhân Viên (RBAC: STAFF)
 * Tuân thủ nguyên tắc Đặc quyền tối thiểu (Least Privilege):
 * - Chỉ được quyền quét xác thực QR TOTP 30s / NFC HCE Challenge-Response và theo dõi nhật ký check-in.
 * - Không truy cập doanh thu, không chỉnh sửa sự kiện, không thu hồi vé, không mua vé hộ.
 */
@Composable
fun StaffDashboardScreen(
    onOpenScanner: (initialMode: String) -> Unit,
    onLogout: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val securePrefs = remember { SecurePreferences(context) }
    val staffName = remember { securePrefs.getUserFullName() ?: "Nhân viên Soát vé" }
    val staffEmail = remember { securePrefs.getUserEmail() ?: "staff@secureticket.com" }

    var isLoading by remember { mutableStateOf(true) }
    var stats by remember { mutableStateOf(ValidationStats()) }
    var logs by remember { mutableStateOf<List<ValidationLogItem>>(emptyList()) }
    var filterMode by remember { mutableStateOf("ALL") } // ALL, SUCCESS, BLOCKED, NFC
    var searchQuery by remember { mutableStateOf("") }
    var showLogoutConfirmation by remember { mutableStateOf(false) }

    fun loadLogs() {
        isLoading = true
        scope.launch {
            try {
                val res = ApiClient.getService(context).getValidationLogs()
                if (res.isSuccessful && res.body()?.success == true && res.body()?.data != null) {
                    stats = res.body()!!.data!!.stats
                    logs = res.body()!!.data!!.logs
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Toast.makeText(context, "Không thể tải lịch sử soát vé: ${e.message}", Toast.LENGTH_SHORT).show()
            } finally {
                isLoading = false
            }
        }
    }

    LaunchedEffect(Unit) { loadLogs() }

    val filteredLogs = remember(logs, filterMode, searchQuery) {
        val q = searchQuery.trim().lowercase()
        logs.filter { item ->
            val matchFilter = when (filterMode) {
                "SUCCESS" -> item.result == "SUCCESS"
                "BLOCKED" -> item.result != "SUCCESS"
                "NFC" -> item.method?.contains("NFC", ignoreCase = true) == true
                else -> true
            }
            val matchSearch = q.isEmpty() ||
                (item.ticketCode?.lowercase()?.contains(q) == true) ||
                (item.ownerName?.lowercase()?.contains(q) == true) ||
                (item.eventTitle?.lowercase()?.contains(q) == true)
            matchFilter && matchSearch
        }
    }

    val pulseTransition = rememberInfiniteTransition(label = "staff_live_pulse")
    val pulseScale by pulseTransition.animateFloat(
        initialValue = 0.85f,
        targetValue = 1.2f,
        animationSpec = infiniteRepeatable(
            animation = tween(900, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulse_dot"
    )

    val otherRejectedCount = (stats.rejectedCount - stats.replayBlockedCount).coerceAtLeast(0)
    val approvalRate = if (stats.totalScans > 0) {
        ((stats.successCount.toFloat() / stats.totalScans.toFloat()) * 100f).toInt().coerceIn(0, 100)
    } else 100

    AppBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            // Top Identity & Shift Header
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
                                    colors = listOf(Color(0xFF047857), AccentTeal)
                                )
                            ),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Default.VerifiedUser,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(23.dp)
                        )
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Surface(
                                shape = RoundedCornerShape(6.dp),
                                color = SuccessBg,
                                border = BorderStroke(1.dp, SuccessBorder)
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(6.dp)
                                            .scale(pulseScale)
                                            .clip(CircleShape)
                                            .background(AccentMint)
                                    )
                                    Text(
                                        text = "STAFF · CỔNG SOÁT VÉ",
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.ExtraBold,
                                        color = SuccessFg
                                    )
                                }
                            }
                        }
                        Text(
                            text = staffName,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Black,
                            color = TextDark,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(top = 3.dp)
                        )
                        Text(
                            text = staffEmail,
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
                            .clickable { loadLogs() },
                        contentAlignment = Alignment.Center
                    ) {
                        if (isLoading) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = PrimaryBlue)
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

            // Hero Gate Terminal Card (Dark Navy Gradient + Dual QR / NFC Launchers)
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(22.dp),
                shadowElevation = 8.dp,
                color = Color.Transparent
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(
                            Brush.linearGradient(
                                colors = listOf(Color(0xFF0F172A), PrimaryNavy, Color(0xFF1D4ED8))
                            )
                        )
                        .padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(44.dp)
                                    .clip(RoundedCornerShape(13.dp))
                                    .background(Color.White.copy(alpha = 0.14f))
                                    .border(1.dp, Color.White.copy(alpha = 0.22f), RoundedCornerShape(13.dp)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(Icons.Default.QrCodeScanner, null, tint = Color.White, modifier = Modifier.size(24.dp))
                            }
                            Column {
                                Text(
                                    text = "Trạm Kiểm Soát Cổng Vào",
                                    fontSize = 16.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = Color.White
                                )
                                Text(
                                    text = "Xác thực chữ ký ECDSA P-256 · TOTP 30s · NFC HCE",
                                    fontSize = 11.sp,
                                    color = Color(0xFFCBD5E1)
                                )
                            }
                        }
                    }

                    // Approval Rate Progress Strip
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(Color.White.copy(alpha = 0.09f))
                            .padding(horizontal = 12.dp, vertical = 9.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Tỷ lệ vé hợp lệ qua cổng ca này",
                                fontSize = 10.sp,
                                color = Color(0xFFCBD5E1),
                                fontWeight = FontWeight.Medium
                            )
                            Text(
                                text = "$approvalRate% (${stats.successCount}/${stats.totalScans})",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.ExtraBold,
                                fontFamily = FontFamily.Monospace,
                                color = TerminalTextEmerald
                            )
                        }
                        LinearProgressIndicator(
                            progress = { approvalRate / 100f },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(6.dp)
                                .clip(RoundedCornerShape(4.dp)),
                            color = TerminalTextEmerald,
                            trackColor = Color.White.copy(alpha = 0.16f)
                        )
                    }

                    // Dual Mode Launchers: QR Camera & NFC HCE
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Button(
                            onClick = { onOpenScanner("qr") },
                            modifier = Modifier.weight(1.25f).height(48.dp),
                            shape = RoundedCornerShape(13.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Color.White,
                                contentColor = PrimaryNavy
                            )
                        ) {
                            Icon(Icons.Default.QrCodeScanner, null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Quét QR Động", fontSize = 12.sp, fontWeight = FontWeight.ExtraBold)
                        }

                        OutlinedButton(
                            onClick = { onOpenScanner("nfc") },
                            modifier = Modifier.weight(1f).height(48.dp),
                            shape = RoundedCornerShape(13.dp),
                            border = BorderStroke(1.dp, Color.White.copy(alpha = 0.38f)),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White)
                        ) {
                            Icon(Icons.Default.Nfc, null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(5.dp))
                            Text("Chạm NFC HCE", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }

            // 2x2 Real-Time Shift Telemetry Grid
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                StaffStatTile(
                    label = "Check-in hợp lệ",
                    value = "${stats.successCount}",
                    sub = "Vé chính chủ",
                    icon = Icons.Default.CheckCircle,
                    accent = SuccessFg,
                    bg = SuccessBg,
                    modifier = Modifier.weight(1f)
                )
                StaffStatTile(
                    label = "Chặn Replay",
                    value = "${stats.replayBlockedCount}",
                    sub = "Vé quét lại lần 2",
                    icon = Icons.Default.GppBad,
                    accent = DangerFg,
                    bg = DangerBg,
                    modifier = Modifier.weight(1f)
                )
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                StaffStatTile(
                    label = "Từ chối khác",
                    value = "$otherRejectedCount",
                    sub = "Sai TOTP / Chữ ký",
                    icon = Icons.Default.Block,
                    accent = WarningFg,
                    bg = WarningBg,
                    modifier = Modifier.weight(1f)
                )
                StaffStatTile(
                    label = "Tổng lượt quét",
                    value = "${stats.totalScans}",
                    sub = "Trong ca trực",
                    icon = Icons.Default.QrCode2,
                    accent = PrimaryBlue,
                    bg = InfoBg,
                    modifier = Modifier.weight(1f)
                )
            }

            // Least-Privilege Security Notice
            SemanticAlertBanner(
                type = AlertType.INFO,
                title = "Phân quyền Tối thiểu (Least Privilege RBAC)",
                message = "Tài khoản STAFF chỉ có quyền xác thực QR/NFC tại cổng. Dữ liệu doanh thu, phát hành sự kiện và quyền thu hồi vé được tách biệt cho ORGANIZER & ADMIN."
            )

            // Live Check-in Audit Feed Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Nhật ký soát vé thời gian thực", fontSize = 16.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)
                Surface(shape = RoundedCornerShape(8.dp), color = InfoBg) {
                    Text(
                        text = "${filteredLogs.size} lượt",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = PrimaryBlue,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                    )
                }
            }

            // Quick Search Input
            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                placeholder = { Text("Tìm theo mã vé, tên khách hoặc sự kiện...", fontSize = 12.sp, color = TextSubtle) },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = TextMuted, modifier = Modifier.size(18.dp)) },
                trailingIcon = {
                    if (searchQuery.isNotEmpty()) {
                        IconButton(onClick = { searchQuery = "" }) {
                            Icon(Icons.Default.Close, contentDescription = "Xóa", tint = TextMuted, modifier = Modifier.size(16.dp))
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = Color.White,
                    unfocusedContainerColor = Color.White,
                    focusedBorderColor = PrimaryBlue,
                    unfocusedBorderColor = BorderLight
                ),
                modifier = Modifier.fillMaxWidth()
            )

            // Filter Pills
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                listOf(
                    "ALL" to "Tất cả (${logs.size})",
                    "SUCCESS" to "Hợp lệ (${logs.count { it.result == "SUCCESS" }})",
                    "BLOCKED" to "Bị chặn (${logs.count { it.result != "SUCCESS" }})",
                    "NFC" to "NFC HCE (${logs.count { it.method?.contains("NFC", true) == true }})"
                ).forEach { (key, label) ->
                    val active = filterMode == key
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (active) PrimaryBlue else Color.White)
                            .border(1.dp, if (active) PrimaryBlue else BorderLight, RoundedCornerShape(10.dp))
                            .clickable { filterMode = key }
                            .padding(horizontal = 12.dp, vertical = 7.dp)
                    ) {
                        Text(label, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = if (active) Color.White else TextMuted)
                    }
                }
            }

            if (isLoading && logs.isEmpty()) {
                repeat(3) { EventCardSkeleton() }
            } else if (filteredLogs.isEmpty()) {
                GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp)) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(26.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(Icons.Default.FactCheck, null, tint = TextSubtle, modifier = Modifier.size(34.dp))
                        Text(
                            text = if (searchQuery.isNotBlank()) "Không tìm thấy kết quả phù hợp" else "Chưa có lượt soát vé nào",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            color = TextDark
                        )
                        Text(
                            text = "Bấm 'Quét QR Động' hoặc 'Chạm NFC HCE' để bắt đầu kiểm tra vé khách tại cổng.",
                            fontSize = 11.sp,
                            color = TextMuted
                        )
                    }
                }
            } else {
                filteredLogs.forEach { item ->
                    val isOk = item.result == "SUCCESS"
                    val isNfc = item.method?.contains("NFC", ignoreCase = true) == true
                    GlassCard(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(16.dp),
                        borderColor = if (isOk) BorderLight else DangerBorder
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(13.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(if (isOk) SuccessBg else DangerBg),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = if (isOk) Icons.Default.CheckCircle else Icons.Default.Block,
                                    contentDescription = null,
                                    tint = if (isOk) SuccessFg else DangerFg,
                                    modifier = Modifier.size(21.dp)
                                )
                            }
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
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
                                        Text(
                                            text = item.ticketCode ?: "QR Không hợp lệ",
                                            fontSize = 13.sp,
                                            fontWeight = FontWeight.ExtraBold,
                                            fontFamily = FontFamily.Monospace,
                                            color = TextDark,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Surface(
                                            shape = RoundedCornerShape(5.dp),
                                            color = if (isNfc) PurpleBg else InfoBg
                                        ) {
                                            Text(
                                                text = if (isNfc) "NFC HCE" else "QR TOTP",
                                                fontSize = 8.sp,
                                                fontWeight = FontWeight.ExtraBold,
                                                color = if (isNfc) PurpleText else InfoFg,
                                                modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp)
                                            )
                                        }
                                    }
                                    Surface(
                                        shape = RoundedCornerShape(6.dp),
                                        color = if (isOk) SuccessBg else DangerBg
                                    ) {
                                        Text(
                                            text = when (item.result) {
                                                "SUCCESS" -> "HỢP LỆ"
                                                "FAILED_ALREADY_USED" -> "CHẶN REPLAY"
                                                "FAILED_REVOKED" -> "ĐÃ THU HỒI"
                                                "FAILED_DEVICE_MISMATCH" -> "SAI THIẾT BỊ"
                                                else -> "TỪ CHỐI"
                                            },
                                            fontSize = 9.sp,
                                            fontWeight = FontWeight.ExtraBold,
                                            color = if (isOk) SuccessFg else DangerFg,
                                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                        )
                                    }
                                }
                                Text(
                                    text = "${item.eventTitle ?: "Sự kiện"} · ${item.ownerName ?: "Khách vãng lai"}",
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = TextDark,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = (formatEventTime(item.scannedAt) ?: "Vừa xong") +
                                        if (!item.notes.isNullOrBlank() && !isOk) " · ${item.notes}" else "",
                                    fontSize = 10.sp,
                                    color = if (isOk) TextSubtle else DangerFg,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(16.dp))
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
}

@Composable
private fun StaffStatTile(
    label: String,
    value: String,
    sub: String,
    icon: ImageVector,
    accent: Color,
    bg: Color,
    modifier: Modifier = Modifier
) {
    GlassCard(
        modifier = modifier,
        shape = RoundedCornerShape(16.dp)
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
                    fontSize = 19.sp,
                    fontWeight = FontWeight.Black,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                    color = accent
                )
                Text(
                    text = label,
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
