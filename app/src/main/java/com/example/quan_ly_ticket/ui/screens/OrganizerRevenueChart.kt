package com.example.quan_ly_ticket.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.quan_ly_ticket.data.model.DailyRevenueItem
import com.example.quan_ly_ticket.ui.components.GlassCard
import com.example.quan_ly_ticket.ui.theme.BorderLight
import com.example.quan_ly_ticket.ui.theme.TextDark
import com.example.quan_ly_ticket.ui.theme.TextMuted
import java.text.DecimalFormat

@Composable
fun OrganizerRevenueChart(
    days: List<DailyRevenueItem>,
    accent: Color,
    modifier: Modifier = Modifier
) {
    val formatter = remember { DecimalFormat("#,###") }
    var selectedIndex by remember(days) { mutableIntStateOf(days.lastIndex) }
    var showDetails by remember { mutableStateOf(false) }
    val maxRevenue = days.maxOfOrNull { it.revenue } ?: 0.0

    GlassCard(modifier = modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text("Doanh thu 7 ngày gần đây", fontSize = 16.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)
                    Text("Theo ngày thanh toán · đơn đã thanh toán", fontSize = 11.sp, color = TextMuted)
                }
            }

            if (days.isEmpty() || maxRevenue <= 0.0) {
                Text(
                    "Chưa có doanh thu trong 7 ngày gần đây.",
                    fontSize = 12.sp,
                    color = TextMuted,
                    modifier = Modifier.padding(vertical = 30.dp)
                )
            } else {
                val selected = days.getOrNull(selectedIndex) ?: days.last()
                Text(
                    "${selected.day.displayDay()} · ${formatter.format(selected.revenue)} ₫ · ${selected.paidOrders} giao dịch",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    color = TextDark
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    verticalAlignment = Alignment.Bottom
                ) {
                    days.forEachIndexed { index, day ->
                        val barHeight = if (day.revenue > 0) (112.0 * day.revenue / maxRevenue).coerceAtLeast(4.0).dp else 0.dp
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .semantics { contentDescription = "${day.day.displayDay()}: ${formatter.format(day.revenue)} đồng, ${day.paidOrders} giao dịch" }
                                .clickable { selectedIndex = index },
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            Box(
                                modifier = Modifier.fillMaxWidth().height(120.dp),
                                contentAlignment = Alignment.BottomCenter
                            ) {
                                if (day.revenue > 0) {
                                    Box(
                                        modifier = Modifier
                                            .width(22.dp)
                                            .height(barHeight)
                                            .background(
                                                if (index == selectedIndex) accent else accent.copy(alpha = 0.5f),
                                                RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp)
                                            )
                                    )
                                }
                            }
                            Spacer(Modifier.height(5.dp))
                            Text(day.day.displayDay(), fontSize = 10.sp, color = TextMuted, maxLines = 1)
                        }
                    }
                }
                Box(Modifier.fillMaxWidth().height(1.dp).background(BorderLight))
            }

            if (days.isNotEmpty()) {
                TextButton(onClick = { showDetails = !showDetails }) {
                    Text(if (showDetails) "Ẩn chi tiết từng ngày" else "Xem chi tiết từng ngày")
                }
                if (showDetails) {
                    days.forEach { day ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(day.day.displayDay(), fontSize = 12.sp, color = TextMuted)
                            Text(
                                "${formatter.format(day.revenue)} ₫ · ${day.paidOrders} giao dịch",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = TextDark
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun String.displayDay(): String =
    if (length == 10) "${substring(8, 10)}/${substring(5, 7)}" else this
