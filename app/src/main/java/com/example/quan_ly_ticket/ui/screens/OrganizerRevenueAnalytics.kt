package com.example.quan_ly_ticket.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.ShowChart
import androidx.compose.material.icons.automirrored.filled.TrendingDown
import androidx.compose.material.icons.automirrored.filled.TrendingUp
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Stadium
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.quan_ly_ticket.data.model.DetailedEventRevenueItem
import com.example.quan_ly_ticket.data.model.FIXED_VENUE_LOCATION
import com.example.quan_ly_ticket.data.model.MAX_STADIUM_SEATS
import com.example.quan_ly_ticket.data.model.MonthlyRevenuePoint
import com.example.quan_ly_ticket.data.model.OrganizerRevenueAnalyticsData
import com.example.quan_ly_ticket.data.model.VenueRevenueItem
import com.example.quan_ly_ticket.data.model.YearlyRevenuePoint
import com.example.quan_ly_ticket.data.model.ZoneRevenueItem
import com.example.quan_ly_ticket.ui.components.GlassCard
import com.example.quan_ly_ticket.ui.theme.BorderLight
import com.example.quan_ly_ticket.ui.theme.DangerBg
import com.example.quan_ly_ticket.ui.theme.DangerFg
import com.example.quan_ly_ticket.ui.theme.InfoBg
import com.example.quan_ly_ticket.ui.theme.PrimaryBlue
import com.example.quan_ly_ticket.ui.theme.PrimaryNavy
import com.example.quan_ly_ticket.ui.theme.PurpleAccent
import com.example.quan_ly_ticket.ui.theme.PurpleDark
import com.example.quan_ly_ticket.ui.theme.SuccessBg
import com.example.quan_ly_ticket.ui.theme.SuccessFg
import com.example.quan_ly_ticket.ui.theme.TextDark
import com.example.quan_ly_ticket.ui.theme.TextMuted
import com.example.quan_ly_ticket.ui.theme.TextSubtle
import com.example.quan_ly_ticket.ui.theme.WarningBg
import com.example.quan_ly_ticket.ui.theme.WarningFg
import java.text.DecimalFormat
import kotlin.math.roundToInt

private val AnalyticsChartPalette = listOf(
    Color(0xFF2563EB),
    Color(0xFF7C3AED),
    Color(0xFF0D9488),
    Color(0xFFD97706),
    Color(0xFFDB2777),
    Color(0xFF059669),
    Color(0xFF4F46E5),
    Color(0xFFDC2626)
)

private enum class TimeSeriesMode {
    MONTHLY, YEARLY, DAILY
}

private enum class ChartVisualType {
    BAR, LINE
}

private enum class BreakdownTab(val label: String) {
    VENUE("Từng sân"),
    EVENT("Sự kiện"),
    ZONE("Hạng vé")
}

private data class ChartPoint(
    val shortLabel: String,
    val fullLabel: String,
    val revenue: Double,
    val paidOrders: Int,
    val avgOrderValue: Double = 0.0
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrganizerRevenueAnalyticsTab(
    analytics: OrganizerRevenueAnalyticsData,
    isLoading: Boolean,
    selectedYear: Int,
    selectedMonth: Int?,
    selectedLocation: String?,
    isAdmin: Boolean,
    accent: Color,
    onSelectPeriod: (year: Int, month: Int?) -> Unit,
    onSelectLocation: (String?) -> Unit,
    onResetFilters: () -> Unit
) {
    val formatter = remember { DecimalFormat("#,###") }
    var showPeriodPickerSheet by remember { mutableStateOf(false) }
    var showVenuePickerSheet by remember { mutableStateOf(false) }

    var timeMode by remember(selectedMonth) {
        mutableStateOf(if (selectedMonth != null) TimeSeriesMode.DAILY else TimeSeriesMode.MONTHLY)
    }
    var visualType by remember { mutableStateOf(ChartVisualType.BAR) }
    val hasMultipleVenues = analytics.venueRevenue.size > 1
    var breakdownTab by remember(hasMultipleVenues) {
        mutableStateOf(if (hasMultipleVenues) BreakdownTab.VENUE else BreakdownTab.EVENT)
    }
    var onlyWithRevenue by remember { mutableStateOf(false) }
    var expandedVenueKey by remember { mutableStateOf<String?>(null) }
    var expandedEventId by remember { mutableStateOf<String?>(null) }

    val availableYears = remember(analytics.availableYears, selectedYear) {
        (analytics.availableYears + selectedYear).distinct().sortedDescending()
    }

    // 1. Compact Context Bar: Segmented Mode (Theo tháng | Theo năm) + Stepper/Picker + Venue Picker
    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                // Segmented Mode: Theo tháng | Cả năm
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFFF1F5F9))
                        .padding(3.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    val isMonthlyMode = selectedMonth != null
                    listOf(
                        true to "Theo tháng",
                        false to "Theo năm"
                    ).forEach { (monthlyOption, label) ->
                        val active = isMonthlyMode == monthlyOption
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .defaultMinSize(minHeight = 40.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(if (active) Color.White else Color.Transparent)
                                .clickable {
                                    if (monthlyOption) {
                                        val targetMonth = selectedMonth ?: analytics.currentMonth
                                        onSelectPeriod(selectedYear, targetMonth)
                                    } else {
                                        onSelectPeriod(selectedYear, null)
                                    }
                                },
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

                if (isLoading) {
                    Spacer(Modifier.width(10.dp))
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = accent)
                }
            }

            // Period Stepper + Tap to open full Month/Year Grid Picker
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .clickable {
                            if (selectedMonth != null) {
                                val prevM = if (selectedMonth == 1) 12 else selectedMonth - 1
                                val prevY = if (selectedMonth == 1) selectedYear - 1 else selectedYear
                                onSelectPeriod(prevY, prevM)
                            } else {
                                onSelectPeriod(selectedYear - 1, null)
                            }
                        },
                    shape = RoundedCornerShape(12.dp),
                    color = Color(0xFFF8FAFC),
                    border = BorderStroke(1.dp, BorderLight)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.KeyboardArrowLeft,
                            contentDescription = "Kỳ trước",
                            tint = TextDark
                        )
                    }
                }

                Surface(
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = 44.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .clickable { showPeriodPickerSheet = true },
                    shape = RoundedCornerShape(12.dp),
                    color = accent.copy(alpha = 0.08f),
                    border = BorderStroke(1.dp, accent.copy(alpha = 0.25f))
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Default.CalendarMonth, null, tint = accent, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = if (selectedMonth != null) "Tháng $selectedMonth / $selectedYear" else "Cả năm $selectedYear",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = accent
                        )
                        Spacer(Modifier.width(4.dp))
                        Icon(Icons.Default.KeyboardArrowDown, null, tint = accent, modifier = Modifier.size(18.dp))
                    }
                }

                Surface(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .clickable {
                            if (selectedMonth != null) {
                                val nextM = if (selectedMonth == 12) 1 else selectedMonth + 1
                                val nextY = if (selectedMonth == 12) selectedYear + 1 else selectedYear
                                onSelectPeriod(nextY, nextM)
                            } else {
                                onSelectPeriod(selectedYear + 1, null)
                            }
                        },
                    shape = RoundedCornerShape(12.dp),
                    color = Color(0xFFF8FAFC),
                    border = BorderStroke(1.dp, BorderLight)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                            contentDescription = "Kỳ sau",
                            tint = TextDark
                        )
                    }
                }
            }

            // Venue / Sân Selector Bar (locked badge for single fixed stadium, searchable picker when multiple venues)
            if (analytics.venueRevenue.size <= 1) {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = Color(0xFFF8FAFC),
                    border = BorderStroke(1.dp, BorderLight)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(Icons.Default.Stadium, contentDescription = null, tint = accent, modifier = Modifier.size(17.dp))
                        Text(
                            text = "${analytics.venueRevenue.firstOrNull()?.location ?: FIXED_VENUE_LOCATION} · Sức chứa $MAX_STADIUM_SEATS ghế",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = TextDark,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            } else {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Surface(
                        modifier = Modifier
                            .weight(1f)
                            .defaultMinSize(minHeight = 44.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { showVenuePickerSheet = true },
                        shape = RoundedCornerShape(12.dp),
                        color = if (selectedLocation != null) InfoBg else Color(0xFFF8FAFC),
                        border = BorderStroke(1.dp, if (selectedLocation != null) accent.copy(alpha = 0.35f) else BorderLight)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(
                                modifier = Modifier.weight(1f),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(7.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Stadium,
                                    contentDescription = null,
                                    tint = if (selectedLocation != null) accent else TextMuted,
                                    modifier = Modifier.size(17.dp)
                                )
                                Text(
                                    text = selectedLocation ?: "Sân: Tất cả (${analytics.venueRevenue.size} sân)",
                                    fontSize = 12.sp,
                                    fontWeight = if (selectedLocation != null) FontWeight.Bold else FontWeight.SemiBold,
                                    color = if (selectedLocation != null) accent else TextDark,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Icon(
                                imageVector = Icons.Default.KeyboardArrowDown,
                                contentDescription = "Chọn sân",
                                tint = if (selectedLocation != null) accent else TextMuted,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }

                    if (selectedLocation != null) {
                        Surface(
                            modifier = Modifier
                                .size(44.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .clickable { onSelectLocation(null) },
                            shape = RoundedCornerShape(12.dp),
                            color = DangerBg,
                            border = BorderStroke(1.dp, DangerFg.copy(alpha = 0.25f))
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(Icons.Default.Close, contentDescription = "Bỏ lọc sân", tint = DangerFg, modifier = Modifier.size(18.dp))
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Hero Revenue Card (Consolidated KPIs)
    val ov = analytics.overview
    Surface(
        modifier = Modifier.fillMaxWidth(),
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
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = if (selectedMonth != null) "DOANH THU THÁNG $selectedMonth/$selectedYear" else "TỔNG DOANH THU NĂM $selectedYear",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFFCBD5E1)
                    )
                    Text(
                        text = selectedLocation ?: if (isAdmin) "Toàn bộ sân trên hệ thống" else "Tất cả sân của bạn",
                        fontSize = 12.sp,
                        color = Color.White.copy(alpha = 0.85f),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(top = 2.dp)
                    )
                }
                GrowthPill(growthPercent = ov.growthPercent, isMonthly = selectedMonth != null)
            }

            Text(
                text = "${formatter.format(ov.totalRevenue)} ₫",
                fontSize = 30.sp,
                fontWeight = FontWeight.Black,
                style = TextStyle(fontFeatureSettings = "tnum"),
                color = Color.White
            )

            // 3 Inline Metric Columns inside Hero Card
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
                color = Color.White.copy(alpha = 0.12f),
                border = BorderStroke(1.dp, Color.White.copy(alpha = 0.16f))
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp, horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    HeroSubMetric(
                        label = "Đơn đã thu",
                        value = "${ov.paidOrders}",
                        modifier = Modifier.weight(1f)
                    )
                    Box(Modifier.width(1.dp).height(26.dp).background(Color.White.copy(alpha = 0.2f)))
                    HeroSubMetric(
                        label = "TB / đơn",
                        value = if (ov.paidOrders > 0) "${formatter.format(ov.avgOrderValue)} ₫" else "—",
                        modifier = Modifier.weight(1f)
                    )
                    Box(Modifier.width(1.dp).height(26.dp).background(Color.White.copy(alpha = 0.2f)))
                    HeroSubMetric(
                        label = "Lũy kế",
                        value = formatCompactVnd(ov.allTimeRevenue),
                        modifier = Modifier.weight(1f)
                    )
                }
            }

            if (ov.previousPeriodRevenue > 0) {
                val prevLabel = if (selectedMonth != null) {
                    val pm = if (selectedMonth == 1) 12 else selectedMonth - 1
                    val py = if (selectedMonth == 1) selectedYear - 1 else selectedYear
                    "T$pm/$py"
                } else {
                    "Năm ${selectedYear - 1}"
                }
                Text(
                    text = "So với $prevLabel: ${formatter.format(ov.previousPeriodRevenue)} ₫ (${ov.previousPeriodOrders} đơn)",
                    fontSize = 11.sp,
                    color = Color(0xFFBAE6FD)
                )
            }
        }
    }

    // 3. Top Performers Highlight Card (Full-width rows so Vietnamese venue/event names never get cut off)
    if (ov.bestVenue != null || ov.bestEvent != null) {
        GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "Điểm sáng trong kỳ",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = TextDark
                )
                ov.bestVenue?.let { topV ->
                    HighlightRowItem(
                        icon = Icons.Default.Stadium,
                        iconTint = PurpleAccent,
                        iconBg = Color(0xFFF5F3FF),
                        badge = "SÂN DẪN ĐẦU",
                        title = topV.location,
                        sub = "${topV.paidOrders} đơn đã thanh toán",
                        amount = "${formatter.format(topV.revenue)} ₫",
                        amountColor = PurpleAccent,
                        onClick = {
                            onSelectLocation(if (selectedLocation == topV.location) null else topV.location)
                        }
                    )
                }
                if (ov.bestVenue != null && ov.bestEvent != null) {
                    Box(Modifier.fillMaxWidth().height(1.dp).background(BorderLight))
                }
                ov.bestEvent?.let { topE ->
                    HighlightRowItem(
                        icon = Icons.Default.EmojiEvents,
                        iconTint = WarningFg,
                        iconBg = WarningBg,
                        badge = "SỰ KIỆN NỔI BẬT",
                        title = topE.title,
                        sub = "${topE.location.shortVenueName()} · ${topE.paidOrders} đơn",
                        amount = "${formatter.format(topE.revenue)} ₫",
                        amountColor = accent,
                        onClick = {
                            breakdownTab = BreakdownTab.EVENT
                            expandedEventId = topE.eventId
                        }
                    )
                }
            }
        }
    }

    // 4. Time-Series Trend Chart (Monthly / Yearly / Daily)
    TotalRevenueTimeChartCard(
        analytics = analytics,
        selectedYear = selectedYear,
        selectedMonth = selectedMonth,
        selectedLocation = selectedLocation,
        timeMode = timeMode,
        visualType = visualType,
        accent = accent,
        formatter = formatter,
        onChangeTimeMode = { timeMode = it },
        onChangeVisualType = { visualType = it }
    )

    // 5. Unified Breakdown Section: Từng sân | Sự kiện | Hạng vé
    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Phân tích chi tiết",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = TextDark
                    )
                    Text(
                        text = if (selectedMonth != null) "Kỳ tháng $selectedMonth/$selectedYear · chạm mục để xem biểu đồ"
                        else "Kỳ năm $selectedYear · chạm mục để xem theo tháng & năm",
                        fontSize = 11.sp,
                        color = TextMuted
                    )
                }
            }

            // 3-tab selector (44dp min height)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color(0xFFF1F5F9))
                    .padding(4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                BreakdownTab.entries.forEach { tab ->
                    val active = breakdownTab == tab
                    val count = when (tab) {
                        BreakdownTab.VENUE -> analytics.venueRevenue.size
                        BreakdownTab.EVENT -> analytics.eventRevenue.size
                        BreakdownTab.ZONE -> analytics.zoneRevenue.size
                    }
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .defaultMinSize(minHeight = 40.dp)
                            .clip(RoundedCornerShape(9.dp))
                            .background(if (active) Color.White else Color.Transparent)
                            .clickable { breakdownTab = tab },
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "${tab.label} ($count)",
                            fontSize = 11.sp,
                            fontWeight = if (active) FontWeight.ExtraBold else FontWeight.SemiBold,
                            color = if (active) accent else TextMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }

            // Toggle "Chỉ hiện mục có doanh thu" for Venue & Event
            if (breakdownTab != BreakdownTab.ZONE) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = if (onlyWithRevenue) "Đang ẩn các mục 0 ₫" else "Hiển thị tất cả (kể cả 0 ₫)",
                        fontSize = 11.sp,
                        color = TextMuted
                    )
                    Surface(
                        modifier = Modifier
                            .defaultMinSize(minHeight = 36.dp)
                            .clip(RoundedCornerShape(9.dp))
                            .clickable { onlyWithRevenue = !onlyWithRevenue },
                        shape = RoundedCornerShape(9.dp),
                        color = if (onlyWithRevenue) accent.copy(alpha = 0.1f) else Color(0xFFF8FAFC),
                        border = BorderStroke(1.dp, if (onlyWithRevenue) accent.copy(alpha = 0.3f) else BorderLight)
                    ) {
                        Text(
                            text = if (onlyWithRevenue) "Hiện tất cả" else "Chỉ hiện có doanh thu",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            color = if (onlyWithRevenue) accent else TextDark,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp)
                        )
                    }
                }
            }

            when (breakdownTab) {
                BreakdownTab.VENUE -> {
                    val displayedVenues = remember(analytics.venueRevenue, onlyWithRevenue) {
                        if (onlyWithRevenue) analytics.venueRevenue.filter { it.revenue > 0 } else analytics.venueRevenue
                    }
                    VenueBreakdownSection(
                        venues = displayedVenues,
                        allVenuesForDonut = analytics.venueRevenue,
                        selectedLocation = selectedLocation,
                        selectedYear = selectedYear,
                        selectedMonth = selectedMonth,
                        expandedVenueKey = expandedVenueKey,
                        accent = accent,
                        formatter = formatter,
                        onToggleExpand = { loc -> expandedVenueKey = if (expandedVenueKey == loc) null else loc },
                        onFilterByVenue = { loc -> onSelectLocation(if (selectedLocation == loc) null else loc) }
                    )
                }
                BreakdownTab.EVENT -> {
                    val displayedEvents = remember(analytics.eventRevenue, onlyWithRevenue) {
                        if (onlyWithRevenue) analytics.eventRevenue.filter { it.revenue > 0 } else analytics.eventRevenue
                    }
                    EventBreakdownSection(
                        events = displayedEvents,
                        selectedYear = selectedYear,
                        selectedMonth = selectedMonth,
                        expandedEventId = expandedEventId,
                        accent = accent,
                        formatter = formatter,
                        onToggleExpand = { id -> expandedEventId = if (expandedEventId == id) null else id }
                    )
                }
                BreakdownTab.ZONE -> {
                    ZoneRevenueBreakdownContent(
                        zones = analytics.zoneRevenue,
                        totalRevenue = ov.totalRevenue,
                        formatter = formatter
                    )
                }
            }
        }
    }

    // Bottom Sheet 1: Month / Year Grid Picker
    if (showPeriodPickerSheet) {
        var draftYear by remember(selectedYear) { mutableIntStateOf(selectedYear) }
        var draftMonth by remember(selectedMonth) { mutableStateOf(selectedMonth) }

        ModalBottomSheet(
            onDismissRequest = { showPeriodPickerSheet = false },
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Text("Chọn kỳ thống kê", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Chọn năm", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = TextMuted)
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        val pickerYears = (availableYears + listOf(draftYear, analytics.currentYear, analytics.currentYear - 1))
                            .distinct()
                            .sortedDescending()
                        pickerYears.forEach { yr ->
                            val active = yr == draftYear
                            Surface(
                                modifier = Modifier
                                    .defaultMinSize(minHeight = 44.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable { draftYear = yr },
                                shape = RoundedCornerShape(12.dp),
                                color = if (active) accent else Color(0xFFF1F5F9),
                                border = BorderStroke(1.dp, if (active) accent else BorderLight)
                            ) {
                                Box(
                                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(
                                        text = "Năm $yr",
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = if (active) Color.White else TextDark
                                    )
                                }
                            }
                        }
                    }
                }

                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Chọn tháng (hoặc cả năm)", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = TextMuted)

                    val allYearSelected = draftMonth == null
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .defaultMinSize(minHeight = 44.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { draftMonth = null },
                        shape = RoundedCornerShape(12.dp),
                        color = if (allYearSelected) accent else Color(0xFFF8FAFC),
                        border = BorderStroke(1.dp, if (allYearSelected) accent else BorderLight)
                    ) {
                        Box(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 11.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = "Cả năm $draftYear (T1 – T12)",
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (allYearSelected) Color.White else TextDark
                            )
                        }
                    }

                    // 4x3 Month Grid
                    val monthsGrid = (1..12).chunked(4)
                    monthsGrid.forEach { rowMonths ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            rowMonths.forEach { m ->
                                val active = draftMonth == m
                                Surface(
                                    modifier = Modifier
                                        .weight(1f)
                                        .defaultMinSize(minHeight = 44.dp)
                                        .clip(RoundedCornerShape(12.dp))
                                        .clickable { draftMonth = m },
                                    shape = RoundedCornerShape(12.dp),
                                    color = if (active) accent else Color(0xFFF8FAFC),
                                    border = BorderStroke(1.dp, if (active) accent else BorderLight)
                                ) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Text(
                                            text = "Tháng $m",
                                            fontSize = 12.sp,
                                            fontWeight = if (active) FontWeight.ExtraBold else FontWeight.SemiBold,
                                            color = if (active) Color.White else TextDark
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    OutlinedButton(
                        onClick = {
                            showPeriodPickerSheet = false
                            onResetFilters()
                        },
                        modifier = Modifier.weight(1f).height(48.dp),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, BorderLight)
                    ) {
                        Text("Mặc định", fontWeight = FontWeight.Bold, color = TextDark)
                    }
                    Button(
                        onClick = {
                            showPeriodPickerSheet = false
                            onSelectPeriod(draftYear, draftMonth)
                        },
                        modifier = Modifier.weight(1.4f).height(48.dp),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = accent)
                    ) {
                        Text("Áp dụng", fontWeight = FontWeight.ExtraBold)
                    }
                }
            }
        }
    }

    // Bottom Sheet 2: Searchable Venue / Sân Picker
    if (showVenuePickerSheet) {
        var venueQuery by remember { mutableStateOf("") }
        val filteredVenues = remember(analytics.venueRevenue, venueQuery) {
            val q = venueQuery.trim().lowercase()
            if (q.isEmpty()) analytics.venueRevenue
            else analytics.venueRevenue.filter { it.location.lowercase().contains(q) }
        }

        ModalBottomSheet(
            onDismissRequest = { showVenuePickerSheet = false },
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 560.dp)
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 26.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text("Chọn sân / địa điểm", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)

                OutlinedTextField(
                    value = venueQuery,
                    onValueChange = { venueQuery = it },
                    placeholder = { Text("Tìm tên sân vận động, nhà hát...") },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                )

                Column(
                    modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    // Option: Tất cả sân
                    VenuePickerRow(
                        title = "Tất cả sân / địa điểm",
                        sub = "${analytics.venueRevenue.size} sân đang quản lý",
                        amount = null,
                        selected = selectedLocation == null,
                        accent = accent,
                        onClick = {
                            showVenuePickerSheet = false
                            onSelectLocation(null)
                        }
                    )

                    filteredVenues.forEach { venue ->
                        VenuePickerRow(
                            title = venue.location,
                            sub = "${venue.eventCount} sự kiện · ${venue.paidOrders} đơn (${venue.sharePercent}%)",
                            amount = "${formatter.format(venue.revenue)} ₫",
                            selected = selectedLocation == venue.location,
                            accent = accent,
                            onClick = {
                                showVenuePickerSheet = false
                                onSelectLocation(venue.location)
                            }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun HeroSubMetric(label: String, value: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier.padding(horizontal = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(
            text = value,
            fontSize = 13.sp,
            fontWeight = FontWeight.ExtraBold,
            style = TextStyle(fontFeatureSettings = "tnum"),
            color = Color.White,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Text(
            text = label,
            fontSize = 10.sp,
            color = Color.White.copy(alpha = 0.78f),
            maxLines = 1
        )
    }
}

@Composable
private fun HighlightRowItem(
    icon: ImageVector,
    iconTint: Color,
    iconBg: Color,
    badge: String,
    title: String,
    sub: String,
    amount: String,
    amountColor: Color,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 48.dp)
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Box(
            modifier = Modifier.size(38.dp).clip(RoundedCornerShape(11.dp)).background(iconBg),
            contentAlignment = Alignment.Center
        ) {
            Icon(icon, contentDescription = null, tint = iconTint, modifier = Modifier.size(19.dp))
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(badge, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, color = iconTint)
            Text(
                text = title,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = TextDark,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
            Text(sub, fontSize = 11.sp, color = TextMuted)
        }
        Text(
            text = amount,
            fontSize = 13.sp,
            fontWeight = FontWeight.ExtraBold,
            style = TextStyle(fontFeatureSettings = "tnum"),
            color = amountColor
        )
    }
}

@Composable
private fun VenuePickerRow(
    title: String,
    sub: String,
    amount: String?,
    selected: Boolean,
    accent: Color,
    onClick: () -> Unit
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 52.dp)
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(12.dp),
        color = if (selected) accent.copy(alpha = 0.08f) else Color(0xFFF8FAFC),
        border = BorderStroke(1.dp, if (selected) accent else BorderLight)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (selected) accent else TextDark,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Text(sub, fontSize = 11.sp, color = TextMuted)
            }
            if (amount != null) {
                Text(
                    text = amount,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.ExtraBold,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                    color = TextDark
                )
            }
            if (selected) {
                Icon(Icons.Default.Check, contentDescription = null, tint = accent, modifier = Modifier.size(18.dp))
            }
        }
    }
}

@Composable
private fun TotalRevenueTimeChartCard(
    analytics: OrganizerRevenueAnalyticsData,
    selectedYear: Int,
    selectedMonth: Int?,
    selectedLocation: String?,
    timeMode: TimeSeriesMode,
    visualType: ChartVisualType,
    accent: Color,
    formatter: DecimalFormat,
    onChangeTimeMode: (TimeSeriesMode) -> Unit,
    onChangeVisualType: (ChartVisualType) -> Unit
) {
    val points: List<ChartPoint> = remember(analytics, timeMode, selectedYear, selectedMonth) {
        when (timeMode) {
            TimeSeriesMode.MONTHLY -> analytics.monthlyRevenue.map {
                ChartPoint(
                    shortLabel = it.label.ifBlank { "T${it.month}" },
                    fullLabel = "Tháng ${it.month}/$selectedYear",
                    revenue = it.revenue,
                    paidOrders = it.paidOrders,
                    avgOrderValue = it.avgOrderValue
                )
            }
            TimeSeriesMode.YEARLY -> analytics.yearlyRevenue.map {
                ChartPoint(
                    shortLabel = "${it.year}",
                    fullLabel = "Năm ${it.year}",
                    revenue = it.revenue,
                    paidOrders = it.paidOrders,
                    avgOrderValue = it.avgOrderValue
                )
            }
            TimeSeriesMode.DAILY -> analytics.dailyRevenue.map {
                ChartPoint(
                    shortLabel = "${it.dayOfMonth}",
                    fullLabel = "Ngày ${it.day.displayFullDate()}",
                    revenue = it.revenue,
                    paidOrders = it.paidOrders,
                    avgOrderValue = if (it.paidOrders > 0) it.revenue / it.paidOrders else 0.0
                )
            }
        }
    }

    var selectedIdx by remember(points, timeMode) {
        val defaultIdx = when {
            points.isEmpty() -> 0
            timeMode == TimeSeriesMode.MONTHLY && selectedMonth != null ->
                (selectedMonth - 1).coerceIn(0, points.lastIndex)
            else -> points.indexOfLast { it.revenue > 0.0 }.takeIf { it >= 0 } ?: points.lastIndex
        }
        mutableIntStateOf(defaultIdx)
    }
    var showDataTable by remember { mutableStateOf(false) }

    val maxRev = points.maxOfOrNull { it.revenue } ?: 0.0
    val totalInSeries = points.sumOf { it.revenue }

    GlassCard(modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(15.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = when (timeMode) {
                            TimeSeriesMode.MONTHLY -> "Biểu đồ 12 tháng ($selectedYear)"
                            TimeSeriesMode.YEARLY -> "So sánh doanh thu theo năm"
                            TimeSeriesMode.DAILY -> "Doanh thu từng ngày (T${selectedMonth ?: ""}/$selectedYear)"
                        },
                        fontSize = 15.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = TextDark
                    )
                    Text(
                        text = selectedLocation ?: "Tổng hợp tất cả sân & sự kiện",
                        fontSize = 11.sp,
                        color = TextMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                // Bar vs Line toggle (44dp targets)
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFFF1F5F9))
                        .border(1.dp, BorderLight, RoundedCornerShape(12.dp))
                        .padding(3.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    ChartTypeIconToggle(
                        icon = Icons.Default.BarChart,
                        contentDescription = "Biểu đồ cột",
                        selected = visualType == ChartVisualType.BAR,
                        accent = accent,
                        onClick = { onChangeVisualType(ChartVisualType.BAR) }
                    )
                    ChartTypeIconToggle(
                        icon = Icons.AutoMirrored.Filled.ShowChart,
                        contentDescription = "Biểu đồ đường",
                        selected = visualType == ChartVisualType.LINE,
                        accent = accent,
                        onClick = { onChangeVisualType(ChartVisualType.LINE) }
                    )
                }
            }

            // Granularity switcher (40dp-44dp chips with 8dp gap)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (selectedMonth != null && analytics.dailyRevenue.isNotEmpty()) {
                    AnalyticsFilterChip(
                        label = "Từng ngày T$selectedMonth",
                        selected = timeMode == TimeSeriesMode.DAILY,
                        accent = accent,
                        onClick = { onChangeTimeMode(TimeSeriesMode.DAILY) }
                    )
                }
                AnalyticsFilterChip(
                    label = "12 tháng ($selectedYear)",
                    selected = timeMode == TimeSeriesMode.MONTHLY,
                    accent = accent,
                    onClick = { onChangeTimeMode(TimeSeriesMode.MONTHLY) }
                )
                AnalyticsFilterChip(
                    label = "Theo các năm",
                    selected = timeMode == TimeSeriesMode.YEARLY,
                    accent = accent,
                    onClick = { onChangeTimeMode(TimeSeriesMode.YEARLY) }
                )
            }

            if (points.isEmpty() || maxRev <= 0.0) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(140.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFFF8FAFC)),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "Chưa có giao dịch thanh toán trong khoảng thời gian này.",
                        fontSize = 12.sp,
                        color = TextMuted,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(horizontal = 20.dp)
                    )
                }
            } else {
                val activePoint = points.getOrNull(selectedIdx) ?: points.last()
                val pctOfSeries = if (totalInSeries > 0) ((activePoint.revenue / totalInSeries) * 1000).roundToInt() / 10.0 else 0.0

                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = accent.copy(alpha = 0.08f),
                    border = BorderStroke(1.dp, accent.copy(alpha = 0.18f))
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = activePoint.fullLabel,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.ExtraBold,
                                color = accent
                            )
                            Text(
                                text = "${activePoint.paidOrders} đơn · TB ${formatter.format(activePoint.avgOrderValue)} ₫/đơn",
                                fontSize = 11.sp,
                                color = TextMuted
                            )
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(
                                text = "${formatter.format(activePoint.revenue)} ₫",
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Black,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                                color = TextDark
                            )
                            Text(
                                text = "$pctOfSeries% tổng biểu đồ",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = accent
                            )
                        }
                    }
                }

                if (visualType == ChartVisualType.BAR) {
                    InteractiveBarChart(
                        points = points,
                        selectedIndex = selectedIdx,
                        maxRevenue = maxRev,
                        accent = accent,
                        scrollable = points.size > 14,
                        onSelect = { selectedIdx = it }
                    )
                } else {
                    InteractiveLineChart(
                        points = points,
                        selectedIndex = selectedIdx,
                        maxRevenue = maxRev,
                        accent = accent,
                        onSelect = { selectedIdx = it }
                    )
                }
            }

            if (points.isNotEmpty()) {
                Box(Modifier.fillMaxWidth().height(1.dp).background(BorderLight))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    TextButton(
                        onClick = { showDataTable = !showDataTable },
                        modifier = Modifier.defaultMinSize(minHeight = 44.dp),
                        contentPadding = PaddingValues(horizontal = 4.dp)
                    ) {
                        Text(
                            text = if (showDataTable) "Ẩn bảng số liệu" else "Xem bảng số liệu chi tiết",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = accent
                        )
                    }
                    Text(
                        text = "Tổng: ${formatter.format(totalInSeries)} ₫",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                        color = TextDark
                    )
                }

                AnimatedVisibility(visible = showDataTable) {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        points.filter { timeMode != TimeSeriesMode.DAILY || it.revenue > 0 || points.size <= 15 }
                            .forEach { pt ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(Color(0xFFF8FAFC))
                                        .padding(horizontal = 10.dp, vertical = 8.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(pt.fullLabel, fontSize = 12.sp, color = TextDark, fontWeight = FontWeight.SemiBold)
                                    Text(
                                        text = "${formatter.format(pt.revenue)} ₫ · ${pt.paidOrders} đơn",
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Bold,
                                        style = TextStyle(fontFeatureSettings = "tnum"),
                                        color = if (pt.revenue > 0) accent else TextSubtle
                                    )
                                }
                            }
                    }
                }
            }
        }
    }
}

@Composable
private fun InteractiveBarChart(
    points: List<ChartPoint>,
    selectedIndex: Int,
    maxRevenue: Double,
    accent: Color,
    scrollable: Boolean,
    onSelect: (Int) -> Unit
) {
    val chartHeight = 148.dp
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = "Đỉnh: ${formatCompactVnd(maxRevenue)} · Giữa: ${formatCompactVnd(maxRevenue / 2.0)}",
                fontSize = 11.sp,
                color = TextMuted,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                text = "Chạm cột",
                fontSize = 11.sp,
                color = TextSubtle
            )
        }

        Box(modifier = Modifier.fillMaxWidth()) {
            Canvas(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(chartHeight)
            ) {
                val dash = PathEffect.dashPathEffect(floatArrayOf(8f, 8f), 0f)
                listOf(0.15f, 0.5f, 0.85f).forEach { fraction ->
                    val y = size.height * fraction
                    drawLine(
                        color = BorderLight,
                        start = Offset(0f, y),
                        end = Offset(size.width, y),
                        strokeWidth = 1.dp.toPx(),
                        pathEffect = dash
                    )
                }
            }

            val rowModifier = if (scrollable) {
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
            } else {
                Modifier.fillMaxWidth()
            }

            Row(
                modifier = rowModifier,
                horizontalArrangement = Arrangement.spacedBy(if (scrollable) 6.dp else 4.dp),
                verticalAlignment = Alignment.Bottom
            ) {
                points.forEachIndexed { idx, pt ->
                    val isSelected = idx == selectedIndex
                    val barHeight = if (pt.revenue > 0 && maxRevenue > 0) {
                        ((128.0 * pt.revenue / maxRevenue).coerceAtLeast(6.0)).dp
                    } else 3.dp

                    Column(
                        modifier = (if (scrollable) Modifier.width(34.dp) else Modifier.weight(1f))
                            .semantics { contentDescription = "${pt.fullLabel}: ${pt.revenue.toLong()} đồng, ${pt.paidOrders} đơn" }
                            .clickable { onSelect(idx) },
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Box(
                            modifier = Modifier.fillMaxWidth().height(chartHeight),
                            contentAlignment = Alignment.BottomCenter
                        ) {
                            Box(
                                modifier = Modifier
                                    .width(if (points.size <= 6) 30.dp else if (scrollable) 18.dp else 15.dp)
                                    .height(barHeight)
                                    .background(
                                        color = when {
                                            pt.revenue <= 0.0 -> BorderLight
                                            isSelected -> accent
                                            else -> accent.copy(alpha = 0.42f)
                                        },
                                        shape = RoundedCornerShape(topStart = 5.dp, topEnd = 5.dp)
                                    )
                            )
                        }
                        Spacer(Modifier.height(5.dp))
                        Text(
                            text = pt.shortLabel,
                            fontSize = if (points.size > 12) 10.sp else 11.sp,
                            fontWeight = if (isSelected) FontWeight.ExtraBold else FontWeight.Medium,
                            color = if (isSelected) accent else TextMuted,
                            maxLines = 1
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun InteractiveLineChart(
    points: List<ChartPoint>,
    selectedIndex: Int,
    maxRevenue: Double,
    accent: Color,
    onSelect: (Int) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = "Đỉnh: ${formatCompactVnd(maxRevenue)} · Giữa: ${formatCompactVnd(maxRevenue / 2.0)}",
                fontSize = 11.sp,
                color = TextMuted,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                text = "Chạm điểm",
                fontSize = 11.sp,
                color = TextSubtle
            )
        }

        Canvas(
            modifier = Modifier
                .fillMaxWidth()
                .height(152.dp)
                .pointerInput(points) {
                    detectTapGestures { offset ->
                        if (points.isEmpty()) return@detectTapGestures
                        if (points.size == 1) {
                            onSelect(0)
                            return@detectTapGestures
                        }
                        val padX = 14.dp.toPx()
                        val usableWidth = (size.width - padX * 2f).coerceAtLeast(1f)
                        val step = usableWidth / (points.size - 1)
                        val idx = ((offset.x - padX) / step).roundToInt().coerceIn(0, points.lastIndex)
                        onSelect(idx)
                    }
                }
        ) {
            if (points.isEmpty() || maxRevenue <= 0.0) return@Canvas
            val padX = 14.dp.toPx()
            val padTop = 14.dp.toPx()
            val padBottom = 12.dp.toPx()
            val usableW = (size.width - padX * 2f).coerceAtLeast(1f)
            val usableH = (size.height - padTop - padBottom).coerceAtLeast(1f)

            val dash = PathEffect.dashPathEffect(floatArrayOf(8f, 8f), 0f)
            listOf(0f, 0.5f, 1f).forEach { frac ->
                val y = padTop + usableH * frac
                drawLine(
                    color = BorderLight,
                    start = Offset(padX, y),
                    end = Offset(size.width - padX, y),
                    strokeWidth = 1.dp.toPx(),
                    pathEffect = dash
                )
            }

            val coords = points.mapIndexed { idx, pt ->
                val x = if (points.size == 1) {
                    size.width / 2f
                } else {
                    padX + usableW * (idx.toFloat() / (points.size - 1).toFloat())
                }
                val ratio = (pt.revenue / maxRevenue).toFloat().coerceIn(0f, 1f)
                val y = padTop + usableH * (1f - ratio)
                Offset(x, y)
            }

            if (coords.size >= 2) {
                val linePath = Path().apply {
                    moveTo(coords.first().x, coords.first().y)
                    for (i in 1 until coords.size) {
                        val prev = coords[i - 1]
                        val cur = coords[i]
                        val midX = (prev.x + cur.x) / 2f
                        cubicTo(midX, prev.y, midX, cur.y, cur.x, cur.y)
                    }
                }

                val fillPath = Path().apply {
                    addPath(linePath)
                    lineTo(coords.last().x, padTop + usableH)
                    lineTo(coords.first().x, padTop + usableH)
                    close()
                }

                drawPath(
                    path = fillPath,
                    brush = Brush.verticalGradient(
                        colors = listOf(accent.copy(alpha = 0.28f), accent.copy(alpha = 0.02f)),
                        startY = padTop,
                        endY = padTop + usableH
                    )
                )

                drawPath(
                    path = linePath,
                    color = accent,
                    style = Stroke(width = 2.6.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
                )
            }

            val sel = coords.getOrNull(selectedIndex)
            if (sel != null) {
                drawLine(
                    color = accent.copy(alpha = 0.35f),
                    start = Offset(sel.x, padTop),
                    end = Offset(sel.x, padTop + usableH),
                    strokeWidth = 1.2.dp.toPx(),
                    pathEffect = dash
                )
            }

            coords.forEachIndexed { idx, c ->
                val isSel = idx == selectedIndex
                if (isSel) {
                    drawCircle(color = Color.White, radius = 6.5.dp.toPx(), center = c)
                    drawCircle(color = accent, radius = 4.5.dp.toPx(), center = c)
                } else if (points.size <= 15 || points[idx].revenue > 0.0) {
                    drawCircle(color = accent, radius = 3.dp.toPx(), center = c)
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            if (points.size <= 12) {
                points.forEachIndexed { idx, pt ->
                    Text(
                        text = pt.shortLabel,
                        fontSize = 10.sp,
                        fontWeight = if (idx == selectedIndex) FontWeight.ExtraBold else FontWeight.Medium,
                        color = if (idx == selectedIndex) accent else TextMuted
                    )
                }
            } else {
                listOf(0, points.size / 4, points.size / 2, (points.size * 3) / 4, points.lastIndex)
                    .distinct()
                    .forEach { idx ->
                        Text(
                            text = points[idx].shortLabel,
                            fontSize = 10.sp,
                            fontWeight = if (idx == selectedIndex) FontWeight.ExtraBold else FontWeight.Medium,
                            color = if (idx == selectedIndex) accent else TextMuted
                        )
                    }
            }
        }
    }
}

@Composable
private fun VenueBreakdownSection(
    venues: List<VenueRevenueItem>,
    allVenuesForDonut: List<VenueRevenueItem>,
    selectedLocation: String?,
    selectedYear: Int,
    selectedMonth: Int?,
    expandedVenueKey: String?,
    accent: Color,
    formatter: DecimalFormat,
    onToggleExpand: (String) -> Unit,
    onFilterByVenue: (String) -> Unit
) {
    val activeVenues = remember(allVenuesForDonut) { allVenuesForDonut.filter { it.revenue > 0.0 } }
    val totalVenueRevenue = remember(activeVenues) { activeVenues.sumOf { it.revenue } }

    if (totalVenueRevenue > 0.0 && activeVenues.isNotEmpty()) {
        VenueShareDonutCard(
            venues = activeVenues,
            totalRevenue = totalVenueRevenue,
            formatter = formatter
        )
    }

    if (venues.isEmpty()) {
        Text(
            text = "Không có sân nào khớp điều kiện hiển thị.",
            fontSize = 12.sp,
            color = TextMuted,
            modifier = Modifier.padding(vertical = 14.dp)
        )
        return
    }

    val maxVenueRev = venues.maxOfOrNull { it.revenue } ?: 0.0
    venues.forEachIndexed { index, venue ->
        val color = AnalyticsChartPalette[index % AnalyticsChartPalette.size]
        val isExpanded = expandedVenueKey == venue.location
        val isFiltered = selectedLocation == venue.location
        val ratio = if (maxVenueRev > 0) (venue.revenue / maxVenueRev).toFloat().coerceIn(0f, 1f) else 0f

        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { onToggleExpand(venue.location) },
            shape = RoundedCornerShape(14.dp),
            color = if (isFiltered) accent.copy(alpha = 0.06f) else Color(0xFFF8FAFC),
            border = BorderStroke(
                width = if (isFiltered) 1.5.dp else 1.dp,
                color = if (isFiltered) accent else BorderLight
            )
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(13.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(10.dp)
                            .clip(CircleShape)
                            .background(if (venue.revenue > 0) color else TextSubtle)
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = venue.location,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            color = TextDark,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${venue.eventCount} sự kiện · ${venue.paidOrders} đơn · ${venue.sharePercent}%",
                            fontSize = 11.sp,
                            color = TextMuted
                        )
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text(
                            text = "${formatter.format(venue.revenue)} ₫",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.ExtraBold,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                            color = if (venue.revenue > 0) accent else TextSubtle
                        )
                        Icon(
                            imageVector = if (isExpanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                            contentDescription = if (isExpanded) "Thu gọn" else "Mở rộng",
                            tint = TextMuted,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(6.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(Color(0xFFE2E8F0))
                ) {
                    if (ratio > 0f) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(ratio.coerceAtLeast(0.03f))
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(4.dp))
                                .background(color)
                        )
                    }
                }

                AnimatedVisibility(visible = isExpanded) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Box(Modifier.fillMaxWidth().height(1.dp).background(BorderLight))

                        MiniMonthlyBreakdownChart(
                            title = "Doanh thu từng tháng của sân ($selectedYear)",
                            monthly = venue.monthlyBreakdown,
                            highlightedMonth = selectedMonth,
                            accent = color,
                            formatter = formatter
                        )

                        MiniYearlyBreakdownList(
                            title = "Doanh thu theo từng năm của sân",
                            yearly = venue.yearlyBreakdown,
                            accent = color,
                            formatter = formatter
                        )

                        OutlinedButton(
                            onClick = { onFilterByVenue(venue.location) },
                            modifier = Modifier.fillMaxWidth().height(44.dp),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, accent.copy(alpha = 0.45f)),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = accent)
                        ) {
                            Icon(Icons.Default.LocationOn, null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text(
                                text = if (isFiltered) "Bỏ lọc theo sân này" else "Xem toàn bộ thống kê riêng sân này",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun VenueShareDonutCard(
    venues: List<VenueRevenueItem>,
    totalRevenue: Double,
    formatter: DecimalFormat
) {
    val topSlices = remember(venues) {
        if (venues.size <= 5) {
            venues.mapIndexed { idx, v ->
                Triple(v.location.shortVenueName(), v.revenue, AnalyticsChartPalette[idx % AnalyticsChartPalette.size])
            }
        } else {
            val top4 = venues.take(4).mapIndexed { idx, v ->
                Triple(v.location.shortVenueName(), v.revenue, AnalyticsChartPalette[idx])
            }
            val otherRev = venues.drop(4).sumOf { it.revenue }
            top4 + Triple("Sân khác (${venues.size - 4})", otherRev, Color(0xFF94A3B8))
        }
    }

    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = Color(0xFFF8FAFC),
        border = BorderStroke(1.dp, BorderLight)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(14.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier.size(106.dp),
                contentAlignment = Alignment.Center
            ) {
                Canvas(modifier = Modifier.fillMaxSize()) {
                    val strokeWidth = 15.dp.toPx()
                    val diameter = size.minDimension - strokeWidth
                    val topLeft = Offset(strokeWidth / 2f, strokeWidth / 2f)
                    var startAngle = -90f
                    topSlices.forEach { (_, rev, color) ->
                        val sweep = if (totalRevenue > 0) ((rev / totalRevenue) * 360.0).toFloat() else 0f
                        if (sweep > 0.5f) {
                            drawArc(
                                color = color,
                                startAngle = startAngle,
                                sweepAngle = (sweep - 1.5f).coerceAtLeast(1f),
                                useCenter = false,
                                topLeft = topLeft,
                                size = Size(diameter, diameter),
                                style = Stroke(width = strokeWidth, cap = StrokeCap.Butt)
                            )
                        }
                        startAngle += sweep
                    }
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = formatCompactVnd(totalRevenue),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Black,
                        color = TextDark
                    )
                    Text(
                        text = "${venues.size} sân",
                        fontSize = 10.sp,
                        color = TextMuted
                    )
                }
            }

            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Text(
                    text = "Cơ cấu doanh thu theo sân",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = TextDark
                )
                topSlices.forEach { (name, rev, color) ->
                    val pct = if (totalRevenue > 0) ((rev / totalRevenue) * 1000).roundToInt() / 10.0 else 0.0
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(
                            modifier = Modifier.weight(1f),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Box(Modifier.size(8.dp).clip(CircleShape).background(color))
                            Text(
                                text = name,
                                fontSize = 11.sp,
                                color = TextDark,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Text(
                            text = "$pct%",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                            color = TextDark,
                            modifier = Modifier.padding(start = 6.dp)
                        )
                    }
                }
                Text(
                    text = "Tổng: ${formatter.format(totalRevenue)} ₫",
                    fontSize = 11.sp,
                    color = TextMuted
                )
            }
        }
    }
}

@Composable
private fun EventBreakdownSection(
    events: List<DetailedEventRevenueItem>,
    selectedYear: Int,
    selectedMonth: Int?,
    expandedEventId: String?,
    accent: Color,
    formatter: DecimalFormat,
    onToggleExpand: (String) -> Unit
) {
    if (events.isEmpty()) {
        Text(
            text = "Không có sự kiện nào khớp điều kiện hiển thị.",
            fontSize = 12.sp,
            color = TextMuted,
            modifier = Modifier.padding(vertical = 14.dp)
        )
        return
    }

    val maxRev = events.maxOfOrNull { it.revenue } ?: 0.0
    events.forEachIndexed { idx, ev ->
        val color = AnalyticsChartPalette[idx % AnalyticsChartPalette.size]
        val isExpanded = expandedEventId == ev.eventId
        val ratio = if (maxRev > 0) (ev.revenue / maxRev).toFloat().coerceIn(0f, 1f) else 0f

        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { onToggleExpand(ev.eventId) },
            shape = RoundedCornerShape(14.dp),
            color = Color(0xFFF8FAFC),
            border = BorderStroke(1.dp, BorderLight)
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(13.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = ev.title,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            color = TextDark,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${ev.location.shortVenueName()} · ${ev.paidOrders} đơn (${ev.sharePercent}%)",
                            fontSize = 11.sp,
                            color = TextMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text(
                            text = "${formatter.format(ev.revenue)} ₫",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.ExtraBold,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                            color = if (ev.revenue > 0) accent else TextSubtle
                        )
                        Icon(
                            imageVector = if (isExpanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                            contentDescription = if (isExpanded) "Thu gọn" else "Mở rộng",
                            tint = TextMuted,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(5.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(Color(0xFFE2E8F0))
                ) {
                    if (ratio > 0f) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(ratio.coerceAtLeast(0.03f))
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(4.dp))
                                .background(color)
                        )
                    }
                }

                AnimatedVisibility(visible = isExpanded) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Box(Modifier.fillMaxWidth().height(1.dp).background(BorderLight))
                        MiniMonthlyBreakdownChart(
                            title = "Theo tháng năm $selectedYear",
                            monthly = ev.monthlyBreakdown,
                            highlightedMonth = selectedMonth,
                            accent = color,
                            formatter = formatter
                        )
                        MiniYearlyBreakdownList(
                            title = "Theo từng năm",
                            yearly = ev.yearlyBreakdown,
                            accent = color,
                            formatter = formatter
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ZoneRevenueBreakdownContent(
    zones: List<ZoneRevenueItem>,
    totalRevenue: Double,
    formatter: DecimalFormat
) {
    if (zones.isEmpty()) {
        Text(
            text = "Chưa có giao dịch theo hạng vé trong kỳ đã chọn.",
            fontSize = 12.sp,
            color = TextMuted,
            modifier = Modifier.padding(vertical = 14.dp)
        )
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        zones.forEachIndexed { idx, z ->
            val color = AnalyticsChartPalette[idx % AnalyticsChartPalette.size]
            val ratio = if (totalRevenue > 0) (z.revenue / totalRevenue).toFloat().coerceIn(0f, 1f) else 0f
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        Box(Modifier.size(9.dp).clip(CircleShape).background(color))
                        Text(z.zone, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextDark)
                        Text("· ${z.paidOrders} vé", fontSize = 11.sp, color = TextMuted)
                    }
                    Text(
                        text = "${formatter.format(z.revenue)} ₫ (${z.sharePercent}%)",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                        color = TextDark
                    )
                }
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(7.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(Color(0xFFE2E8F0))
                ) {
                    if (ratio > 0f) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(ratio.coerceAtLeast(0.03f))
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(4.dp))
                                .background(color)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MiniMonthlyBreakdownChart(
    title: String,
    monthly: List<MonthlyRevenuePoint>,
    highlightedMonth: Int?,
    accent: Color,
    formatter: DecimalFormat
) {
    val maxRev = monthly.maxOfOrNull { it.revenue } ?: 0.0
    var selectedM by remember(monthly, highlightedMonth) {
        val def = highlightedMonth ?: monthly.maxByOrNull { it.revenue }?.month ?: 1
        mutableIntStateOf(def)
    }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(title, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = TextDark)
            val chosen = monthly.find { it.month == selectedM }
            if (chosen != null) {
                Text(
                    text = "T${chosen.month}: ${formatter.format(chosen.revenue)} ₫ (${chosen.paidOrders})",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                    color = accent
                )
            }
        }

        if (maxRev <= 0.0) {
            Text("Chưa có doanh thu trong năm này.", fontSize = 11.sp, color = TextSubtle)
        } else {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(3.dp),
                verticalAlignment = Alignment.Bottom
            ) {
                monthly.forEach { m ->
                    val isSel = m.month == selectedM
                    val h = if (m.revenue > 0) ((58.0 * m.revenue / maxRev).coerceAtLeast(4.0)).dp else 2.dp
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clickable { selectedM = m.month },
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Box(
                            modifier = Modifier.fillMaxWidth().height(62.dp),
                            contentAlignment = Alignment.BottomCenter
                        ) {
                            Box(
                                modifier = Modifier
                                    .width(10.dp)
                                    .height(h)
                                    .background(
                                        when {
                                            m.revenue <= 0.0 -> BorderLight
                                            isSel -> accent
                                            else -> accent.copy(alpha = 0.45f)
                                        },
                                        RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)
                                    )
                            )
                        }
                        Spacer(Modifier.height(3.dp))
                        Text(
                            text = "T${m.month}",
                            fontSize = 9.sp,
                            fontWeight = if (isSel) FontWeight.ExtraBold else FontWeight.Normal,
                            color = if (isSel) accent else TextMuted
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MiniYearlyBreakdownList(
    title: String,
    yearly: List<YearlyRevenuePoint>,
    accent: Color,
    formatter: DecimalFormat
) {
    if (yearly.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(title, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = TextDark)
        val maxY = yearly.maxOfOrNull { it.revenue } ?: 0.0
        yearly.sortedByDescending { it.year }.forEach { yr ->
            val ratio = if (maxY > 0) (yr.revenue / maxY).toFloat().coerceIn(0f, 1f) else 0f
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("${yr.year}", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = TextDark, modifier = Modifier.width(38.dp))
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(8.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(Color(0xFFE2E8F0))
                ) {
                    if (ratio > 0f) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(ratio.coerceAtLeast(0.04f))
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(4.dp))
                                .background(accent)
                        )
                    }
                }
                Text(
                    text = "${formatter.format(yr.revenue)} ₫ (${yr.paidOrders})",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                    color = if (yr.revenue > 0) TextDark else TextSubtle
                )
            }
        }
    }
}

@Composable
private fun AnalyticsFilterChip(
    label: String,
    selected: Boolean,
    accent: Color,
    onClick: () -> Unit
) {
    Surface(
        modifier = Modifier
            .defaultMinSize(minHeight = 40.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(10.dp),
        color = if (selected) accent else Color(0xFFF1F5F9),
        border = BorderStroke(1.dp, if (selected) accent else BorderLight)
    ) {
        Box(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = label,
                fontSize = 12.sp,
                fontWeight = if (selected) FontWeight.ExtraBold else FontWeight.SemiBold,
                color = if (selected) Color.White else TextDark,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun ChartTypeIconToggle(
    icon: ImageVector,
    contentDescription: String,
    selected: Boolean,
    accent: Color,
    onClick: () -> Unit
) {
    Box(
        modifier = Modifier
            .size(38.dp)
            .clip(RoundedCornerShape(9.dp))
            .background(if (selected) Color.White else Color.Transparent)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = if (selected) accent else TextMuted,
            modifier = Modifier.size(18.dp)
        )
    }
}

@Composable
private fun GrowthPill(growthPercent: Double?, isMonthly: Boolean) {
    if (growthPercent == null) {
        Surface(
            shape = RoundedCornerShape(8.dp),
            color = Color.White.copy(alpha = 0.14f)
        ) {
            Text(
                text = if (isMonthly) "Chưa có tháng trước" else "Chưa có năm trước",
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                color = Color.White,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
            )
        }
        return
    }
    val positive = growthPercent >= 0
    Surface(
        shape = RoundedCornerShape(8.dp),
        color = if (positive) SuccessBg else DangerBg
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
            Icon(
                imageVector = if (positive) Icons.AutoMirrored.Filled.TrendingUp else Icons.AutoMirrored.Filled.TrendingDown,
                contentDescription = null,
                tint = if (positive) SuccessFg else DangerFg,
                modifier = Modifier.size(13.dp)
            )
            Text(
                text = "${if (positive) "+" else ""}$growthPercent%",
                fontSize = 11.sp,
                fontWeight = FontWeight.ExtraBold,
                style = TextStyle(fontFeatureSettings = "tnum"),
                color = if (positive) SuccessFg else DangerFg
            )
        }
    }
}

private fun formatCompactVnd(amount: Double): String {
    return when {
        amount >= 1_000_000_000.0 -> {
            val v = (amount / 100_000_000.0).roundToInt() / 10.0
            if (v % 1.0 == 0.0) "${v.toInt()}tỷ" else "${v}tỷ"
        }
        amount >= 1_000_000.0 -> {
            val v = (amount / 100_000.0).roundToInt() / 10.0
            if (v % 1.0 == 0.0) "${v.toInt()}tr" else "${v}tr"
        }
        amount >= 1_000.0 -> "${(amount / 1_000.0).roundToInt()}k"
        else -> "${amount.roundToInt()}đ"
    }
}

private fun String.shortVenueName(): String {
    val firstSegment = split(",").firstOrNull()?.trim().orEmpty()
    return firstSegment.ifBlank { this }
}

private fun String.displayFullDate(): String =
    if (length == 10) "${substring(8, 10)}/${substring(5, 7)}/${substring(0, 4)}" else this
