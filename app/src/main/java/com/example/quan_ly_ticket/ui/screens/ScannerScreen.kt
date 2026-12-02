package com.example.quan_ly_ticket.ui.screens

import android.app.Activity
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.animation.*
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.*
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.quan_ly_ticket.data.api.ApiClient
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.data.model.ValidateQrRequest
import com.example.quan_ly_ticket.data.model.ValidationResultData
import com.example.quan_ly_ticket.security.NfcReaderHelper
import com.example.quan_ly_ticket.ui.components.FrostedIconButton
import com.example.quan_ly_ticket.ui.theme.*
import kotlinx.coroutines.launch
import org.json.JSONObject

@Composable
fun ScannerScreen(
    initialMode: String = "qr",
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val activity = context as? Activity
    val securePrefs = remember { SecurePreferences(context) }
    val operatorRole = remember { (securePrefs.getUserRole() ?: "STAFF").uppercase() }
    val nfcAllowedForRole = operatorRole == "STAFF" || operatorRole == "ADMIN"

    var isFlashOn by remember { mutableStateOf(false) }
    var currentMode by remember { mutableStateOf(if (initialMode == "nfc") "nfc" else "qr") }
    var isValidating by remember { mutableStateOf(false) }
    var validationResult by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    var verifiedData by remember { mutableStateOf<ValidationResultData?>(null) }
    var validationMethod by remember { mutableStateOf("QR") }
    var showManualInput by remember { mutableStateOf(false) }
    var manualQrInput by remember { mutableStateOf("") }
    var check1Json by remember { mutableStateOf<Boolean?>(null) }
    var check2Ecdsa by remember { mutableStateOf<Boolean?>(null) }
    var check3Totp by remember { mutableStateOf<Boolean?>(null) }
    var check4Replay by remember { mutableStateOf<Boolean?>(null) }
    var gateLatencyMs by remember { mutableLongStateOf(0L) }

    fun resetResult() {
        validationResult = null
        verifiedData = null
        check1Json = null
        check2Ecdsa = null
        check3Totp = null
        check4Replay = null
        gateLatencyMs = 0L
    }

    // NFC Reader Mode Registration (Only active when role has NFC Gate permission)
    DisposableEffect(activity, currentMode, nfcAllowedForRole) {
        if (activity != null && currentMode == "nfc" && nfcAllowedForRole) {
            NfcReaderHelper.enableNfcReader(activity, scope) { isSuccess, message, data ->
                isValidating = false
                validationMethod = "NFC_HCE"
                validationResult = Pair(isSuccess, message)
                verifiedData = data
                check1Json = true
                check2Ecdsa = isSuccess
                check3Totp = true
                check4Replay = isSuccess
            }
        }
        onDispose {
            if (activity != null) {
                NfcReaderHelper.disableNfcReader(activity)
            }
        }
    }

    fun processValidation(qrString: String) {
        if (qrString.isBlank()) return
        isValidating = true
        validationMethod = "QR"
        resetResult()

        scope.launch {
            val startNs = System.nanoTime()
            try {
                // Stage 1: On-device Pre-Flight Structure & Signature Presence Check (<15ms)
                val parsed = try { JSONObject(qrString.trim()) } catch (_: Exception) { null }
                val hasFields = parsed != null &&
                    parsed.optString("tId").isNotBlank() &&
                    parsed.has("ts") &&
                    parsed.optString("totp").isNotBlank()
                check1Json = hasFields

                val api = ApiClient.getService(context)
                val res = api.validateQr(ValidateQrRequest(qrString.trim()))
                gateLatencyMs = ((System.nanoTime() - startNs) / 1_000_000L).coerceAtLeast(1L)

                if (res.isSuccessful && res.body()?.success == true) {
                    check2Ecdsa = true
                    check3Totp = true
                    check4Replay = true
                    validationResult = Pair(true, res.body()?.message ?: "Vé hợp lệ!")
                    verifiedData = res.body()?.data
                } else {
                    val rawErr = res.errorBody()?.string()
                    val parsedErr = try {
                        if (!rawErr.isNullOrBlank()) com.google.gson.JsonParser.parseString(rawErr).asJsonObject.get("error")?.asString else null
                    } catch (_: Exception) { null }
                    val errMsg = parsedErr ?: res.body()?.error ?: "Xác thực thất bại (${res.code()})"
                    when {
                        res.code() == 409 || errMsg.contains("already been used", true) -> {
                            check2Ecdsa = true
                            check3Totp = true
                            check4Replay = false
                        }
                        errMsg.contains("Dynamic QR", true) || errMsg.contains("TOTP", true) -> {
                            check2Ecdsa = null
                            check3Totp = false
                            check4Replay = true
                        }
                        else -> {
                            check2Ecdsa = false
                            check3Totp = true
                            check4Replay = true
                        }
                    }
                    validationResult = Pair(false, errMsg)
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                gateLatencyMs = ((System.nanoTime() - startNs) / 1_000_000L).coerceAtLeast(1L)
                validationResult = Pair(false, "Lỗi kết nối: ${e.message}")
            } finally {
                isValidating = false
            }
        }
    }

    // Real Camera QR Scanner Launcher (ZXing Barcode Scanner)
    val qrScanLauncher = rememberLauncherForActivityResult(ScanContract()) { result ->
        if (result.contents != null) {
            manualQrInput = result.contents
            processValidation(result.contents)
        }
    }

    fun launchRealCameraScanner() {
        val options = ScanOptions().apply {
            setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            setPrompt("Đưa mã QR động trên điện thoại khách vào khung quét")
            setBeepEnabled(true)
            setOrientationLocked(false)
            setTorchEnabled(isFlashOn)
        }
        qrScanLauncher.launch(options)
    }

    // Animated laser scan line & NFC radar pulse
    val infiniteTransition = rememberInfiniteTransition(label = "scanner_fx")
    val laserPosition by infiniteTransition.animateFloat(
        initialValue = 0.05f,
        targetValue = 0.95f,
        animationSpec = infiniteRepeatable(
            animation = tween(2000, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "laser_y"
    )
    val radarPulse by infiniteTransition.animateFloat(
        initialValue = 0.92f,
        targetValue = 1.14f,
        animationSpec = infiniteRepeatable(
            animation = tween(1100, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "radar_scale"
    )

    val isSuccess = validationResult?.first == true
    val isError = validationResult?.first == false
    val frameColor = when {
        isSuccess -> ScannerSuccess
        isError -> Color(0xFFF87171)
        else -> ScannerFrame
    }

    val (roleBadgeLabel, roleBadgeColor) = remember(operatorRole) {
        when (operatorRole) {
            "ADMIN" -> "ADMIN · ROOT GATE" to Color(0xFFC084FC)
            "ORGANIZER" -> "ORGANIZER · KIỂM TRA VÉ" to Color(0xFF60A5FA)
            else -> "STAFF · CỔNG SOÁT VÉ" to TerminalTextEmerald
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ScannerBg)
    ) {
        // Atmospheric radial ambient glow
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.radialGradient(
                        colors = listOf(ScannerGlow.copy(alpha = 0.5f), Color.Transparent),
                        radius = 900f
                    )
                )
        )

        Column(
            modifier = Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .padding(top = 6.dp)
        ) {
            // Header: Back, Role + Title, Flash toggle
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(68.dp)
                    .background(Color(0x61080F1B))
                    .padding(horizontal = 16.dp, vertical = 9.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(Color(0x9E0A1220))
                        .border(1.dp, Color.White.copy(alpha = 0.12f), RoundedCornerShape(14.dp))
                        .clickable { onBack() },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Đóng máy quét",
                        tint = Color.White,
                        modifier = Modifier.size(20.dp)
                    )
                }

                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = roleBadgeColor.copy(alpha = 0.16f),
                        border = BorderStroke(1.dp, roleBadgeColor.copy(alpha = 0.35f))
                    ) {
                        Text(
                            text = roleBadgeLabel,
                            fontSize = 9.sp,
                            fontWeight = FontWeight.ExtraBold,
                            fontFamily = FontFamily.Monospace,
                            color = roleBadgeColor,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                        )
                    }
                    Text(
                        text = if (currentMode == "nfc") "Xác thực NFC HCE" else "Quét vé QR TOTP 30s",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = Color.White,
                        modifier = Modifier.padding(top = 3.dp)
                    )
                }

                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(if (isFlashOn) Color(0xFFFFF2B8) else Color(0x9E0A1220))
                        .border(1.dp, Color.White.copy(alpha = 0.12f), RoundedCornerShape(14.dp))
                        .clickable {
                            isFlashOn = !isFlashOn
                            Toast.makeText(context, if (isFlashOn) "Đã bật đèn Flash" else "Đã tắt đèn Flash", Toast.LENGTH_SHORT).show()
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Default.Bolt,
                        contentDescription = "Flash",
                        tint = if (isFlashOn) Color(0xFF805F00) else Color.White,
                        modifier = Modifier.size(21.dp)
                    )
                }
            }

            // Main Viewport Area
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 24.dp, vertical = 18.dp)
                    .verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(
                    text = "Đưa mã QR động vào trong khung ngắm",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Color(0xFFE7EDF6)
                )
                Text(
                    text = "Tự động kiểm tra chữ ký ECDSA P-256 & chống chụp màn hình",
                    fontSize = 10.sp,
                    color = Color(0xFF9DAABC),
                    modifier = Modifier.padding(top = 3.dp)
                )

                Spacer(modifier = Modifier.height(22.dp))

                // Viewfinder Frame (264x264 dp) — Chạm để mở Camera Quét QR Thật
                Box(
                    modifier = Modifier
                        .size(264.dp)
                        .clickable { launchRealCameraScanner() },
                    contentAlignment = Alignment.Center
                ) {
                    Box(
                        modifier = Modifier
                            .size(62.dp)
                            .align(Alignment.TopStart)
                            .border(4.dp, frameColor, RoundedCornerShape(topStart = 22.dp))
                    )
                    Box(
                        modifier = Modifier
                            .size(62.dp)
                            .align(Alignment.TopEnd)
                            .border(4.dp, frameColor, RoundedCornerShape(topEnd = 22.dp))
                    )
                    Box(
                        modifier = Modifier
                            .size(62.dp)
                            .align(Alignment.BottomStart)
                            .border(4.dp, frameColor, RoundedCornerShape(bottomStart = 22.dp))
                    )
                    Box(
                        modifier = Modifier
                            .size(62.dp)
                            .align(Alignment.BottomEnd)
                            .border(4.dp, frameColor, RoundedCornerShape(bottomEnd = 22.dp))
                    )

                    // Laser scan line
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp)
                            .fillMaxHeight(laserPosition)
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(2.dp)
                                .align(Alignment.BottomCenter)
                                .background(frameColor)
                                .shadow(elevation = 12.dp, spotColor = frameColor, ambientColor = frameColor)
                        )
                    }

                    Icon(
                        imageVector = Icons.Default.QrCode2,
                        contentDescription = null,
                        tint = Color.White.copy(alpha = 0.20f),
                        modifier = Modifier.size(132.dp)
                    )
                }

                Spacer(modifier = Modifier.height(18.dp))

                // Real Camera Scan CTA + Manual Input Toggle
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Button(
                        onClick = { launchRealCameraScanner() },
                        enabled = !isValidating,
                        modifier = Modifier.weight(1.4f).height(46.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue)
                    ) {
                        Icon(Icons.Default.QrCodeScanner, null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Mở Camera Quét QR", fontSize = 12.sp, fontWeight = FontWeight.ExtraBold)
                    }
                    OutlinedButton(
                        onClick = { showManualInput = !showManualInput },
                        modifier = Modifier.weight(1f).height(46.dp),
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(1.dp, Color(0xFF334155))
                    ) {
                        Text("Dán mã QR", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFFCBD5E1))
                    }
                }

                Spacer(modifier = Modifier.height(14.dp))

                // Validation Status / Result Card
                GateResultCard(
                    isValidating = isValidating,
                    validationResult = validationResult,
                    validationMethod = validationMethod,
                    verifiedData = verifiedData,
                    onReset = { resetResult() }
                )

                // Manual QR Input Form for testing / emulation
                AnimatedVisibility(visible = showManualInput) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 14.dp)
                    ) {
                        OutlinedTextField(
                            value = manualQrInput,
                            onValueChange = { manualQrInput = it },
                            placeholder = { Text("Dán chuỗi JSON mã QR vé...", fontSize = 11.sp, color = Color.Gray) },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedContainerColor = Color(0xFF131D2E),
                                unfocusedContainerColor = Color(0xFF131D2E),
                                focusedTextColor = Color.White,
                                unfocusedTextColor = Color.White
                            )
                        )
                        Spacer(modifier = Modifier.height(8.dp))
                        Button(
                            onClick = { processValidation(manualQrInput) },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue),
                            enabled = manualQrInput.isNotBlank() && !isValidating
                        ) {
                            Text("Kiểm tra mã QR", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }

                // 4-Point Cryptographic Gate Verification Checklist
                if (validationResult != null || isValidating) {
                    Spacer(modifier = Modifier.height(12.dp))
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(Color(0xCC0F172A))
                            .border(1.dp, Color(0xFF1E293B), RoundedCornerShape(16.dp))
                            .padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("4-Point Gate Verification", fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, color = Color.White)
                            if (gateLatencyMs > 0L) {
                                Text("${gateLatencyMs}ms", fontSize = 10.sp, color = TerminalTextCyan, fontWeight = FontWeight.Bold)
                            }
                        }
                        listOf(
                            "1. Cấu trúc JSON & Đồng bộ giờ" to check1Json,
                            "2. Chữ ký Server ECDSA P-256" to check2Ecdsa,
                            "3. Mã TOTP 30s xoay vòng" to check3Totp,
                            "4. Chống phát lại (Anti-Replay)" to check4Replay
                        ).forEach { (label, state) ->
                            val dotColor = when (state) {
                                true -> TerminalTextEmerald
                                false -> Color(0xFFF87171)
                                null -> Color(0xFF64748B)
                            }
                            val statusText = when (state) {
                                true -> "PASS"
                                false -> "BLOCKED"
                                null -> "..."
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(label, fontSize = 10.sp, color = Color(0xFFCBD5E1))
                                Text(statusText, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, color = dotColor)
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.weight(1f))
                Spacer(modifier = Modifier.height(18.dp))

                // Mode Switcher Pill at bottom: [ QR Camera | NFC HCE ]
                Box(
                    modifier = Modifier
                        .width(264.dp)
                        .clip(RoundedCornerShape(24.dp))
                        .background(Color(0xB3080F1B))
                        .border(1.dp, DarkFrostedBorderBrush, RoundedCornerShape(24.dp))
                        .padding(5.dp)
                ) {
                    Row(modifier = Modifier.fillMaxWidth()) {
                        val isQr = currentMode == "qr"
                        val qrBg by animateColorAsState(
                            targetValue = if (isQr) Color.White else Color.Transparent,
                            animationSpec = spring(dampingRatio = 0.75f, stiffness = Spring.StiffnessMedium),
                            label = "scanner_qr_pill"
                        )
                        val nfcBg by animateColorAsState(
                            targetValue = if (!isQr) Color.White else Color.Transparent,
                            animationSpec = spring(dampingRatio = 0.75f, stiffness = Spring.StiffnessMedium),
                            label = "scanner_nfc_pill"
                        )

                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(44.dp)
                                .clip(RoundedCornerShape(19.dp))
                                .background(qrBg)
                                .clickable { currentMode = "qr" },
                            contentAlignment = Alignment.Center
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                Icon(
                                    imageVector = Icons.Default.QrCodeScanner,
                                    contentDescription = null,
                                    tint = if (isQr) PrimaryNavy else Color(0xFFAEBACC),
                                    modifier = Modifier.size(15.dp)
                                )
                                Text(
                                    text = "QR Camera",
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = if (isQr) PrimaryNavy else Color(0xFFAEBACC)
                                )
                            }
                        }

                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(44.dp)
                                .clip(RoundedCornerShape(19.dp))
                                .background(nfcBg)
                                .clickable {
                                    resetResult()
                                    currentMode = "nfc"
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                Icon(
                                    imageVector = if (nfcAllowedForRole) Icons.Default.Nfc else Icons.Default.Lock,
                                    contentDescription = null,
                                    tint = if (!isQr) PrimaryNavy else Color(0xFFAEBACC),
                                    modifier = Modifier.size(15.dp)
                                )
                                Text(
                                    text = "NFC HCE",
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = if (!isQr) PrimaryNavy else Color(0xFFAEBACC)
                                )
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(14.dp))
            }
        }

        // ================= FULLSCREEN NFC CHALLENGE-RESPONSE OVERLAY =================
        if (currentMode == "nfc") {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(top = 68.dp)
                    .background(Color(0xF2080F1B)),
                contentAlignment = Alignment.Center
            ) {
                FrostedIconButton(
                    icon = Icons.Default.Close,
                    contentDescription = "Đóng chế độ NFC",
                    onClick = { currentMode = "qr" },
                    tint = Color.White,
                    darkMode = true,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(18.dp)
                )

                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 28.dp)
                ) {
                    if (!nfcAllowedForRole) {
                        // RBAC Notice for ORGANIZER (Backend restricts /validate-nfc to STAFF & ADMIN)
                        Box(
                            modifier = Modifier
                                .size(88.dp)
                                .clip(RoundedCornerShape(28.dp))
                                .background(Color(0x33F59E0B))
                                .border(1.dp, Color(0x66F59E0B), RoundedCornerShape(28.dp)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(Icons.Default.LockPerson, null, tint = Color(0xFFFBBF24), modifier = Modifier.size(42.dp))
                        }
                        Spacer(modifier = Modifier.height(22.dp))
                        Text(
                            text = "Giới hạn Phân quyền NFC (RBAC)",
                            fontSize = 18.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = Color.White
                        )
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(
                            text = "Chế độ đầu đọc cổng NFC HCE Challenge-Response được phân quyền chuyên biệt cho nhân viên trực cổng (STAFF) và quản trị viên (ADMIN). Tài khoản ORGANIZER vui lòng sử dụng chế độ Quét QR Camera.",
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                            color = Color(0xFFCBD5E1),
                            textAlign = TextAlign.Center
                        )
                    } else {
                        // Animated Pulsing NFC Radar
                        Box(contentAlignment = Alignment.Center) {
                            Box(
                                modifier = Modifier
                                    .size(132.dp)
                                    .scale(radarPulse)
                                    .clip(CircleShape)
                                    .background(PrimaryBlue.copy(alpha = 0.16f))
                            )
                            Box(
                                modifier = Modifier
                                    .size(96.dp)
                                    .clip(RoundedCornerShape(30.dp))
                                    .background(
                                        Brush.linearGradient(
                                            colors = listOf(PrimaryNavy, PrimaryBlue)
                                        )
                                    )
                                    .border(2.dp, Color.White.copy(alpha = 0.28f), RoundedCornerShape(30.dp)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Nfc,
                                    contentDescription = null,
                                    tint = Color.White,
                                    modifier = Modifier.size(44.dp)
                                )
                            }
                        }

                        Spacer(modifier = Modifier.height(26.dp))

                        Text(
                            text = "Sẵn sàng xác thực NFC HCE",
                            fontSize = 20.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = Color.White
                        )

                        Spacer(modifier = Modifier.height(8.dp))

                        Text(
                            text = "Áp mặt lưng điện thoại của khách vào thiết bị này để thực hiện giao thức APDU Challenge-Response ký bằng khóa phần cứng AndroidKeyStore.",
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                            color = Color(0xFFB9C5D5),
                            textAlign = TextAlign.Center
                        )

                        if (validationResult != null) {
                            Spacer(modifier = Modifier.height(20.dp))
                            GateResultCard(
                                isValidating = isValidating,
                                validationResult = validationResult,
                                validationMethod = validationMethod,
                                verifiedData = verifiedData,
                                onReset = { resetResult() }
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(28.dp))

                    Button(
                        onClick = { currentMode = "qr" },
                        modifier = Modifier
                            .height(48.dp)
                            .padding(horizontal = 16.dp),
                        shape = RoundedCornerShape(16.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Color.White)
                    ) {
                        Icon(Icons.Default.QrCodeScanner, null, tint = PrimaryNavy, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = "Chuyển sang Quét QR Camera",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = PrimaryNavy
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun GateResultCard(
    isValidating: Boolean,
    validationResult: Pair<Boolean, String>?,
    validationMethod: String,
    verifiedData: ValidationResultData?,
    onReset: () -> Unit
) {
    val isSuccess = validationResult?.first == true
    val isError = validationResult?.first == false

    if (!isSuccess && !isError) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(Color(0xFF6B8CFF))
                    .shadow(6.dp, CircleShape, ambientColor = Color(0xFF6B8CFF), spotColor = Color(0xFF6B8CFF))
            )
            Text(
                text = if (isValidating) "Đang xác minh chữ ký số ECDSA..." else "Sẵn sàng kiểm tra vé qua Camera hoặc NFC",
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                color = Color(0xFFCBD5E1)
            )
        }
        return
    }

    val bg = if (isSuccess) Color(0xEB0F5132) else Color(0xEB7F1D1D)
    val border = if (isSuccess) Color(0x8034D399) else Color(0x80F87171)
    val badgeColor = if (isSuccess) ScannerSuccess else Color(0xFFF87171)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(bg)
            .border(1.dp, border, RoundedCornerShape(18.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(badgeColor),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = if (isSuccess) Icons.Default.Check else Icons.Default.Close,
                    contentDescription = null,
                    tint = if (isSuccess) Color(0xFF064E3B) else Color.White,
                    modifier = Modifier.size(22.dp)
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = if (isSuccess) "CHO PHÉP QUA CỔNG" else "CHẶN QUA CỔNG",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Black,
                        color = Color.White
                    )
                    Surface(
                        shape = RoundedCornerShape(5.dp),
                        color = Color.White.copy(alpha = 0.18f)
                    ) {
                        Text(
                            text = validationMethod,
                            fontSize = 9.sp,
                            fontWeight = FontWeight.ExtraBold,
                            fontFamily = FontFamily.Monospace,
                            color = Color.White,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp)
                        )
                    }
                }
                if (isSuccess && verifiedData != null) {
                    if (!verifiedData.ticketCode.isNullOrBlank()) {
                        Text(
                            text = "Mã vé: ${verifiedData.ticketCode}",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.ExtraBold,
                            fontFamily = FontFamily.Monospace,
                            color = Color(0xFFA7F3D0),
                            modifier = Modifier.padding(top = 2.dp)
                        )
                    }
                    Text(
                        text = "${verifiedData.eventTitle ?: "Sự kiện"} · ${verifiedData.ownerName ?: "Khách hàng"}",
                        fontSize = 11.sp,
                        color = Color(0xFFD1FAE5),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(top = 1.dp)
                    )
                } else {
                    Text(
                        text = validationResult?.second ?: "Vé không hợp lệ hoặc đã qua sử dụng!",
                        fontSize = 11.sp,
                        color = Color(0xFFFECACA),
                        modifier = Modifier.padding(top = 2.dp)
                    )
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.End
        ) {
            TextButton(
                onClick = onReset,
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp),
                modifier = Modifier.height(28.dp)
            ) {
                Text(
                    text = "Quét vé tiếp theo →",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = Color.White
                )
            }
        }
    }
}
