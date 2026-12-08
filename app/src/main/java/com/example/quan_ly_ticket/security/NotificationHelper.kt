package com.example.quan_ly_ticket.security

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.example.quan_ly_ticket.MainActivity
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.data.model.UserNotificationItem

/**
 * Hệ thống Thông báo Hệ thống Android (System Status-Bar Notifications):
 * Đẩy cảnh báo giao dịch thanh toán, nhận vé chuyển nhượng, check-in tại cổng và cảnh báo an ninh
 * trực tiếp lên thanh thông báo thiết bị Android.
 */
object NotificationHelper {
    private const val CHANNEL_ID = "secureticket_security_tx_channel"
    private const val CHANNEL_NAME = "Giao dịch & Bảo mật SecureTicket"

    private val deliveredIds = LinkedHashSet<String>()

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Thông báo biên lai mua vé, nhận chuyển nhượng vé, check-in cổng và cảnh báo bảo mật"
                enableVibration(true)
            }
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            manager?.createNotificationChannel(channel)
        }
    }

    fun hasNotificationPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    /**
     * Đồng bộ các thông báo chưa đọc mới từ Server lên thanh trạng thái Android (chỉ đẩy 1 lần / mỗi ID mới)
     */
    fun dispatchNewSystemNotifications(
        context: Context,
        items: List<UserNotificationItem>,
        isInitialSeed: Boolean = false
    ) {
        val prefs = SecurePreferences(context)
        if (!prefs.isSecurityAlertsEnabled()) return

        ensureChannel(context)

        if (isInitialSeed && deliveredIds.isEmpty()) {
            // Lần mở app đầu tiên: đánh dấu các thông báo cũ đã thấy, chỉ đẩy tối đa 1 thông báo chưa đọc mới nhất
            val unread = items.filter { !it.isRead }
            items.forEach { deliveredIds.add(it.id) }
            unread.firstOrNull()?.let { latest ->
                showSystemNotification(context, latest)
            }
            return
        }

        items.filter { !it.isRead && !deliveredIds.contains(it.id) }
            .take(3)
            .forEach { item ->
                deliveredIds.add(item.id)
                showSystemNotification(context, item)
            }
        items.forEach { deliveredIds.add(it.id) }
    }

    fun showSystemNotification(context: Context, item: UserNotificationItem) {
        if (!hasNotificationPermission(context)) return
        ensureChannel(context)

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            item.id.hashCode(),
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_lock)
            .setContentTitle(item.title)
            .setContentText(item.message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(item.message))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)

        try {
            NotificationManagerCompat.from(context).notify(item.id.hashCode(), builder.build())
        } catch (_: SecurityException) {
        }
    }
}
