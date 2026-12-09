package com.example.quan_ly_ticket

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.GppMaybe
import androidx.compose.material.icons.filled.SyncLock
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.example.quan_ly_ticket.data.api.ApiClient
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.data.model.CreateOrderData
import com.example.quan_ly_ticket.data.model.Event
import com.example.quan_ly_ticket.data.model.LogoutRequest
import com.example.quan_ly_ticket.data.model.Ticket
import com.example.quan_ly_ticket.security.NotificationHelper
import com.example.quan_ly_ticket.security.SecurityCheck
import com.example.quan_ly_ticket.security.SecurityDebugLog
import com.example.quan_ly_ticket.service.SecureTicketHceService
import com.example.quan_ly_ticket.ui.components.NavigationTab
import com.example.quan_ly_ticket.ui.screens.*
import com.example.quan_ly_ticket.ui.theme.SecureTicketTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class Screen {
    LOGIN,
    HOME,
    EVENT_BOOKING,
    STAFF_DASHBOARD,
    ORGANIZER_DASHBOARD,
    TICKET_DETAIL,
    SCANNER,
    PAYMENT
}

class MainActivity : FragmentActivity() {

    private lateinit var securePrefs: SecurePreferences

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ -> }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Tính năng bảo mật 4B: Bật FLAG_SECURE ở tầng WindowManager/SurfaceFlinger
        // để ngăn chặn chụp màn hình, quay video màn hình (MediaProjection) và trình chiếu không chuẩn HDCP
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        )
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
            setRecentsScreenshotEnabled(false) // Chặn lưu ảnh thu nhỏ màn hình vé trong Recent Apps (Đa nhiệm)
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        NotificationHelper.ensureChannel(this)
        securePrefs = SecurePreferences(this)
        val securityStatus = SecurityCheck.checkDeviceSecurity(this)

        setContent {
            SecureTicketTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    fun homeScreenForRole(role: String? = securePrefs.getUserRole()): Screen {
                        return when (role?.uppercase()) {
                            "STAFF" -> Screen.STAFF_DASHBOARD
                            "ORGANIZER", "ADMIN" -> Screen.ORGANIZER_DASHBOARD
                            else -> Screen.HOME
                        }
                    }

                    var currentScreen by remember {
                        mutableStateOf(
                            if (securePrefs.getAccessToken().isNullOrEmpty()) Screen.LOGIN else homeScreenForRole()
                        )
                    }
                    var selectedEvent by remember { mutableStateOf<Event?>(null) }
                    var selectedTicket by remember { mutableStateOf<Ticket?>(null) }
                    var activeOrder by remember { mutableStateOf<CreateOrderData?>(null) }
                    var homeTab by remember { mutableStateOf(NavigationTab.HOME) }
                    var scannerInitialMode by remember { mutableStateOf("qr") }
                    var sessionEpoch by remember { mutableIntStateOf(0) }
                    var labSyncBannerText by remember { mutableStateOf<String?>(null) }
                    val coroutineScope = rememberCoroutineScope()

                    val deviceUniqueId = remember {
                        try {
                            Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: "android-sim"
                        } catch (_: Exception) {
                            "android-sim"
                        }
                    }
                    val deviceModelLabel = remember { "${Build.MANUFACTURER} ${Build.MODEL}".trim() }

                    // Cầu nối đồng bộ thời gian thực với Web Security Lab (/lab):
                    // Đồng bộ các lệnh điều hướng và đăng xuất từ Web Lab.
                    LaunchedEffect(Unit) {
                        var lastHandledSeq = -1
                        while (isActive) {
                            try {
                                val api = ApiClient.getService(this@MainActivity)
                                val syncRes = api.pollLabSync(
                                    deviceId = deviceUniqueId,
                                    deviceModel = deviceModelLabel,
                                    currentEmail = securePrefs.getUserEmail() ?: "",
                                    currentRole = securePrefs.getUserRole() ?: "GUEST",
                                    currentScreen = currentScreen.name
                                )
                                val syncData = syncRes.body()?.data
                                if (syncRes.isSuccessful && syncData != null) {
                                    if (lastHandledSeq == -1) {
                                        // Khởi tạo mốc ban đầu; nếu lệnh vừa mới bấm trên Lab trong vòng 4s thì thực thi luôn
                                        val isFreshClick = (syncData.serverNow - syncData.issuedAt) in 0L..4000L && syncData.action != "NONE"
                                        lastHandledSeq = if (isFreshClick) syncData.seq - 1 else syncData.seq
                                    }

                                    if (syncData.seq > lastHandledSeq) {
                                        lastHandledSeq = syncData.seq
                                        when (syncData.action) {
                                            "OPEN_SCANNER_QR" -> {
                                                SecurityDebugLog.action(
                                                    securePrefs.getUserRole(), "lab_open_qr_scanner", "applied"
                                                )
                                                scannerInitialMode = "qr"
                                                currentScreen = Screen.SCANNER
                                                labSyncBannerText = "Điều khiển từ Web Lab: Đã mở Cổng Quét QR Động 30s"
                                                coroutineScope.launch { delay(3200L); labSyncBannerText = null }
                                            }
                                            "OPEN_SCANNER_NFC" -> {
                                                SecurityDebugLog.action(
                                                    securePrefs.getUserRole(), "lab_open_nfc_scanner", "applied"
                                                )
                                                scannerInitialMode = "nfc"
                                                currentScreen = Screen.SCANNER
                                                labSyncBannerText = "Điều khiển từ Web Lab: Đã mở Đầu đọc NFC HCE"
                                                coroutineScope.launch { delay(3200L); labSyncBannerText = null }
                                            }
                                            "FORCE_LOGOUT" -> {
                                                val role = securePrefs.getUserRole()
                                                withContext(Dispatchers.IO) {
                                                    try {
                                                        securePrefs.getRefreshToken()?.let { api.logout(LogoutRequest(it)) }
                                                    } catch (_: Exception) {}
                                                    SecureTicketHceService.activeTicketId = null
                                                    securePrefs.clear()
                                                }
                                                selectedEvent = null
                                                selectedTicket = null
                                                activeOrder = null
                                                sessionEpoch += 1
                                                currentScreen = Screen.LOGIN
                                                SecurityDebugLog.action(role, "lab_force_logout", "applied")
                                                labSyncBannerText = "Web Lab: Đã thu hồi phiên & đăng xuất thiết bị từ xa!"
                                                coroutineScope.launch { delay(3500L); labSyncBannerText = null }
                                            }
                                        }
                                    }
                                }
                            } catch (e: Exception) {
                                if (e is kotlinx.coroutines.CancellationException) throw e
                            }
                            delay(1600L)
                        }
                    }

                    fun requestBiometricAuth(title: String, subtitle: String, onVerified: () -> Unit) {
                        if (!securePrefs.isBiometricEnabled()) {
                            SecurityDebugLog.action(securePrefs.getUserRole(), "biometric", "disabled_by_setting")
                            onVerified()
                            return
                        }
                        showBiometricPrompt(
                            title = title,
                            subtitle = subtitle,
                            allowEmulatorFallback = false,
                            onSuccess = onVerified
                        )
                    }

                    Column(modifier = Modifier.fillMaxSize()) {
                        // Thông báo trực quan khi nhận lệnh đổi Role / điều khiển trực tiếp từ Web Security Lab
                        AnimatedVisibility(
                            visible = labSyncBannerText != null,
                            enter = expandVertically() + fadeIn(),
                            exit = shrinkVertically() + fadeOut()
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(Color(0xFF065F46))
                                    .padding(horizontal = 16.dp, vertical = 9.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.SyncLock,
                                    contentDescription = "Lab Sync",
                                    tint = Color(0xFF6EE7B7),
                                    modifier = Modifier.size(17.dp)
                                )
                                Text(
                                    text = labSyncBannerText ?: "",
                                    color = Color.White,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.ExtraBold
                                )
                            }
                        }

                        // Phase 3 (FR-19): Adaptive RASP Security Banner khi phát hiện môi trường rủi ro trên bản Release
                        if (securityStatus.isRestrictedMode) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(Color(0xFFB91C1C))
                                    .padding(horizontal = 16.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.GppMaybe,
                                    contentDescription = "Cảnh báo bảo mật",
                                    tint = Color.White,
                                    modifier = Modifier.size(18.dp)
                                )
                                Text(
                                    text = "Cảnh báo bảo mật: Thiết bị có dấu hiệu không an toàn. Các giao dịch nhạy cảm đang được giám sát.",
                                    color = Color.White,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }

                        Box(modifier = Modifier.weight(1f)) {
                            key(sessionEpoch) {
                            when (currentScreen) {
                                Screen.LOGIN -> LoginScreen(
                                    onLoginSuccess = { role ->
                                        sessionEpoch += 1
                                        currentScreen = homeScreenForRole(role)
                                    },
                                    onTriggerBiometric = {
                                        showBiometricPrompt(
                                            title = "Xác thực mở Ví vé SecureTicket",
                                            subtitle = "Quét Face ID, Vân tay hoặc dùng cảm biến sinh trắc học thiết bị",
                                            allowEmulatorFallback = false
                                        ) {
                                            if (!securePrefs.getAccessToken().isNullOrEmpty()) {
                                                currentScreen = homeScreenForRole()
                                            } else {
                                                Toast.makeText(
                                                    this@MainActivity,
                                                    "Xác thực sinh trắc học thành công! Hãy đăng nhập mật khẩu lần đầu để tạo phiên.",
                                                    Toast.LENGTH_SHORT
                                                ).show()
                                            }
                                        }
                                    }
                                )

                                Screen.STAFF_DASHBOARD -> StaffDashboardScreen(
                                    onOpenScanner = { mode ->
                                        scannerInitialMode = mode
                                        currentScreen = Screen.SCANNER
                                    },
                                    onLogout = { currentScreen = Screen.LOGIN }
                                )

                                Screen.ORGANIZER_DASHBOARD -> OrganizerDashboardScreen(
                                    onOpenScanner = { mode ->
                                        scannerInitialMode = mode
                                        currentScreen = Screen.SCANNER
                                    },
                                    onRequireBiometric = { title, subtitle, onVerified ->
                                        requestBiometricAuth(title, subtitle, onVerified)
                                    },
                                    onLogout = { currentScreen = Screen.LOGIN }
                                )

                                Screen.HOME -> HomeScreen(
                                    currentTab = homeTab,
                                    onSelectTab = { homeTab = it },
                                    onSelectEvent = { ev ->
                                        selectedEvent = ev
                                        currentScreen = Screen.EVENT_BOOKING
                                    },
                                    onSelectTicket = { ticket ->
                                        selectedTicket = ticket
                                        currentScreen = Screen.TICKET_DETAIL
                                    },
                                    onProceedToPayment = { order ->
                                        activeOrder = order
                                        currentScreen = Screen.PAYMENT
                                    },
                                    onOpenScanner = {
                                        currentScreen = Screen.SCANNER
                                    },
                                    onRequireBiometric = { title, subtitle, onVerified ->
                                        requestBiometricAuth(title, subtitle, onVerified)
                                    },
                                    onLogout = {
                                        homeTab = NavigationTab.HOME
                                        currentScreen = Screen.LOGIN
                                    }
                                )

                                Screen.EVENT_BOOKING -> {
                                    selectedEvent?.let { ev ->
                                        EventBookingScreen(
                                            event = ev,
                                            onProceedToPayment = { order ->
                                                activeOrder = order
                                                currentScreen = Screen.PAYMENT
                                            },
                                            onBack = { currentScreen = Screen.HOME }
                                        )
                                    } ?: run {
                                        currentScreen = Screen.HOME
                                    }
                                }

                                Screen.PAYMENT -> {
                                    activeOrder?.let { order ->
                                        PaymentScreen(
                                            order = order,
                                            onPaymentSuccess = { ticket ->
                                                selectedTicket = ticket
                                                currentScreen = Screen.TICKET_DETAIL
                                            },
                                            onGoToWallet = {
                                                homeTab = NavigationTab.TICKETS
                                                currentScreen = Screen.HOME
                                            },
                                            onCancel = {
                                                currentScreen = Screen.HOME
                                            }
                                        )
                                    } ?: run {
                                        currentScreen = Screen.HOME
                                    }
                                }

                                Screen.TICKET_DETAIL -> {
                                    selectedTicket?.let { ticket ->
                                        TicketDetailScreen(
                                            ticket = ticket,
                                            onRequireBiometric = { title, subtitle, onVerified ->
                                                requestBiometricAuth(title, subtitle, onVerified)
                                            },
                                            onCheckInDone = {
                                                homeTab = NavigationTab.TICKETS
                                                currentScreen = Screen.HOME
                                            },
                                            onBack = { currentScreen = Screen.HOME }
                                        )
                                    } ?: run {
                                        currentScreen = Screen.HOME
                                    }
                                }

                                Screen.SCANNER -> ScannerScreen(
                                    initialMode = scannerInitialMode,
                                    onBack = {
                                        scannerInitialMode = "qr"
                                        currentScreen = homeScreenForRole()
                                    }
                                )
                            }
                            }
                        }
                    }
                }
            }
        }
    }

    /**
     * Xác thực sinh trắc học thật của hệ thống (Face Unlock / Vân tay / Mật khẩu máy)
     */
    private fun showBiometricPrompt(
        title: String,
        subtitle: String,
        allowEmulatorFallback: Boolean = false,
        onSuccess: () -> Unit
    ) {
        val authenticators = BiometricManager.Authenticators.BIOMETRIC_WEAK or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL
        val biometricManager = BiometricManager.from(this)
        val canAuthenticate = biometricManager.canAuthenticate(authenticators)
        val role = securePrefs.getUserRole()

        if (canAuthenticate != BiometricManager.BIOMETRIC_SUCCESS) {
            if (allowEmulatorFallback) {
                SecurityDebugLog.action(role, "biometric", "emulator_fallback")
                onSuccess()
            } else {
                SecurityDebugLog.action(role, "biometric", "unavailable", failed = true)
                Toast.makeText(
                    this,
                    "Thiết bị chưa cài đặt sinh trắc học hoặc mã khóa màn hình.",
                    Toast.LENGTH_SHORT
                ).show()
            }
            return
        }

        val executor = ContextCompat.getMainExecutor(this)
        val prompt = BiometricPrompt(
            this,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    super.onAuthenticationSucceeded(result)
                    SecurityDebugLog.action(role, "biometric", "verified")
                    onSuccess()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    super.onAuthenticationError(errorCode, errString)
                    val cancelled = errorCode == BiometricPrompt.ERROR_USER_CANCELED ||
                        errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON ||
                        errorCode == BiometricPrompt.ERROR_CANCELED
                    SecurityDebugLog.action(
                        role, "biometric", if (cancelled) "cancelled" else "error", failed = !cancelled
                    )
                    if (errorCode != BiometricPrompt.ERROR_USER_CANCELED &&
                        errorCode != BiometricPrompt.ERROR_NEGATIVE_BUTTON
                    ) {
                        Toast.makeText(this@MainActivity, "Xác thực không thành công: $errString", Toast.LENGTH_SHORT).show()
                    }
                }

                override fun onAuthenticationFailed() {
                    super.onAuthenticationFailed()
                    SecurityDebugLog.action(role, "biometric", "denied", failed = true)
                    Toast.makeText(this@MainActivity, "Không nhận diện được sinh trắc học.", Toast.LENGTH_SHORT).show()
                }
            }
        )

        val promptInfo = BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)
            .setAllowedAuthenticators(authenticators)
            .build()

        SecurityDebugLog.action(role, "biometric", "prompted")
        prompt.authenticate(promptInfo)
    }
}
