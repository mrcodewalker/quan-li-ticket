package com.example.quan_ly_ticket.ui.screens

import com.example.quan_ly_ticket.security.SecurityDebugLog
import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentPaste
import androidx.compose.material.icons.filled.Nfc
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.example.quan_ly_ticket.data.api.ApiClient
import com.example.quan_ly_ticket.data.model.ApiResponse
import com.example.quan_ly_ticket.data.model.QrValidationChecks
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.data.model.ValidateQrRequest
import com.example.quan_ly_ticket.data.model.ValidationResultData
import com.example.quan_ly_ticket.security.NfcReaderHelper
import com.example.quan_ly_ticket.ui.theme.PrimaryBlue
import com.example.quan_ly_ticket.ui.theme.PrimaryNavy
import com.example.quan_ly_ticket.ui.theme.ScannerSuccess
import com.example.quan_ly_ticket.ui.theme.TerminalTextCyan
import com.example.quan_ly_ticket.ui.theme.TerminalTextEmerald
import com.google.zxing.BarcodeFormat
import com.google.zxing.ResultPoint
import com.google.gson.Gson
import com.google.gson.JsonParseException
import com.journeyapps.barcodescanner.BarcodeCallback
import com.journeyapps.barcodescanner.BarcodeResult
import com.journeyapps.barcodescanner.BarcodeView
import com.journeyapps.barcodescanner.DefaultDecoderFactory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

@Composable
fun ScannerScreen(initialMode: String = "qr", onBack: () -> Unit) {
    val context = LocalContext.current
    val activity = context as? Activity
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val gson = remember { Gson() }

    val operatorRole = remember(context) { SecurePreferences(context).getUserRole()?.uppercase() }
    val nfcAllowedForRole = operatorRole == "STAFF" || operatorRole == "ADMIN"
    val roleLabel = when (operatorRole) {
        "ADMIN" -> "Quản trị viên"
        "ORGANIZER" -> "Ban tổ chức"
        else -> "Nhân viên soát vé"
    }
    var currentMode by remember(initialMode, nfcAllowedForRole) {
        mutableStateOf(if (initialMode == "nfc" && nfcAllowedForRole) ScannerMode.NFC else ScannerMode.QR)
    }
    var isFlashOn by remember { mutableStateOf(false) }
    var showManualInput by remember { mutableStateOf(false) }
    var manualQrInput by remember { mutableStateOf("") }
    var cameraPermissionGranted by remember {
        mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
    }
    var cameraPermissionDenied by remember { mutableStateOf(false) }
    var hasRequestedCameraPermission by remember { mutableStateOf(false) }
    var barcodeView by remember { mutableStateOf<BarcodeView?>(null) }
    var barcodeCallback by remember { mutableStateOf<BarcodeCallback?>(null) }
    val scanLocked = remember { AtomicBoolean(false) }

    var isValidating by remember { mutableStateOf(false) }
    var validationResult by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    var verifiedData by remember { mutableStateOf<ValidationResultData?>(null) }
    var validationMethod by remember { mutableStateOf("QR") }
    var check1Json by remember { mutableStateOf<Boolean?>(null) }
    var check2Ecdsa by remember { mutableStateOf<Boolean?>(null) }
    var check3Totp by remember { mutableStateOf<Boolean?>(null) }
    var check4Replay by remember { mutableStateOf<Boolean?>(null) }
    var gateLatencyMs by remember { mutableLongStateOf(0L) }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        hasRequestedCameraPermission = true
        cameraPermissionGranted = granted
        SecurityDebugLog.action(
            operatorRole, "gate_camera_permission", if (granted) "granted" else "denied", failed = !granted
        )
        cameraPermissionDenied = !granted
    }

    LaunchedEffect(currentMode, cameraPermissionGranted) {
        if (currentMode == ScannerMode.QR && !cameraPermissionGranted && !hasRequestedCameraPermission) {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                cameraPermissionGranted = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    fun reportQrChecks(checks: QrValidationChecks) {
        fun report(name: String, value: String?): Boolean? {
            val outcome = when (value) {
                "pass", "fail", "not_run" -> value
                else -> "unknown"
            }
            SecurityDebugLog.action(operatorRole, name, outcome, failed = outcome == "fail")
            return when (outcome) {
                "pass" -> true
                "fail" -> false
                else -> null
            }
        }

        check1Json = report("gate_qr_check_json_structure", checks.jsonStructure)
        check2Ecdsa = report("gate_qr_check_server_signature", checks.serverSignature)
        check3Totp = report("gate_qr_check_totp", checks.totp)
        check4Replay = report("gate_qr_check_anti_replay", checks.antiReplay)
    }

    fun processValidation(qrString: String, fromCamera: Boolean) {
        if (qrString.isBlank() || isValidating) return
        SecurityDebugLog.action(
            operatorRole, "gate_qr_capture", if (fromCamera) "camera_decoded" else "manual_submitted"
        )
        isValidating = true
        validationMethod = "QR"
        validationResult = null
        verifiedData = null
        check1Json = null
        check2Ecdsa = null
        check3Totp = null
        check4Replay = null

        scope.launch {
            val startNs = System.nanoTime()
            try {
                val parsed = try { JSONObject(qrString.trim()) } catch (_: Exception) { null }
                check1Json = parsed != null &&
                    parsed.optString("tId").isNotBlank() &&
                    parsed.has("ts") &&
                    parsed.optString("totp").isNotBlank()
                if (check1Json == false) {
                    SecurityDebugLog.action(operatorRole, "gate_qr_format", "invalid", failed = true)
                }

                val response = ApiClient.getService(context).validateQr(ValidateQrRequest(qrString.trim()))
                gateLatencyMs = ((System.nanoTime() - startNs) / 1_000_000L).coerceAtLeast(1L)

                val errorResponse = if (!response.isSuccessful) {
                    val rawError = response.errorBody()?.string()
                    try {
                        gson.fromJson(rawError, ApiResponse::class.java)
                    } catch (_: JsonParseException) {
                        null
                    }
                } else {
                    null
                }
                val checks = response.body()?.checks ?: errorResponse?.checks
                val accepted = response.isSuccessful && response.body()?.success == true
                SecurityDebugLog.action(
                    operatorRole, "gate_qr_result", if (accepted) "accepted" else "rejected",
                    failed = !accepted, httpCode = response.code()
                )
                if (accepted) {
                    validationResult = true to (response.body()?.message ?: "Vé hợp lệ!")
                    verifiedData = response.body()?.data
                } else {
                    val errorMessage = errorResponse?.error ?: response.body()?.error
                        ?: "Xác thực thất bại (${response.code()})"
                    validationResult = false to errorMessage
                }

                val reportedChecks = when {
                    checks != null -> checks
                    accepted -> {
                        // The QR endpoint accepts a check-in only after all four checks pass.
                        SecurityDebugLog.action(
                            operatorRole, "gate_qr_checks", "derived_from_acceptance", httpCode = response.code()
                        )
                        QrValidationChecks(
                            jsonStructure = "pass",
                            serverSignature = "pass",
                            totp = "pass",
                            antiReplay = "pass"
                        )
                    }
                    else -> {
                        SecurityDebugLog.action(
                            operatorRole, "gate_qr_checks", "unavailable", httpCode = response.code()
                        )
                        QrValidationChecks()
                    }
                }
                reportQrChecks(reportedChecks)
            } catch (exception: Exception) {
                if (exception is CancellationException) {
                    SecurityDebugLog.action(operatorRole, "gate_qr_result", "cancelled")
                    reportQrChecks(QrValidationChecks())
                    throw exception
                }
                SecurityDebugLog.action(operatorRole, "gate_qr_result", "request_failed", failed = true)
                reportQrChecks(QrValidationChecks())
                gateLatencyMs = ((System.nanoTime() - startNs) / 1_000_000L).coerceAtLeast(1L)
                validationResult = false to "Lỗi kết nối: ${exception.message ?: "Không thể kết nối máy chủ"}"
            } finally {
                isValidating = false
            }
        }
    }

    val latestProcessValidation by rememberUpdatedState<(String) -> Unit>({ qr ->
        processValidation(qr, fromCamera = true)
    })

    DisposableEffect(lifecycleOwner, currentMode, cameraPermissionGranted, barcodeView) {
        val view = barcodeView
        if (currentMode == ScannerMode.QR && cameraPermissionGranted && view != null) {
            val callback = object : BarcodeCallback {
                override fun barcodeResult(result: BarcodeResult) {
                    val text = result.text ?: return
                    if (scanLocked.compareAndSet(false, true)) latestProcessValidation(text)
                }

                override fun possibleResultPoints(resultPoints: MutableList<ResultPoint>?) = Unit
            }
            barcodeCallback = callback
            view.setUseTextureView(true)
            view.setDecoderFactory(DefaultDecoderFactory(listOf(BarcodeFormat.QR_CODE)))
            view.decodeSingle(callback)
            SecurityDebugLog.action(operatorRole, "gate_qr_scanner", "decoder_armed")

            val observer = LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_RESUME -> view.resume()
                    Lifecycle.Event.ON_PAUSE -> view.pause()
                    else -> Unit
                }
            }
            lifecycleOwner.lifecycle.addObserver(observer)
            if (lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) view.resume()

            onDispose {
                lifecycleOwner.lifecycle.removeObserver(observer)
                view.stopDecoding()
                view.pause()
                barcodeCallback = null
                scanLocked.set(false)
            }
        } else {
            onDispose { }
        }
    }

    DisposableEffect(activity, currentMode, nfcAllowedForRole) {
        if (activity != null && currentMode == ScannerMode.NFC && nfcAllowedForRole) {
            NfcReaderHelper.enableNfcReader(activity, scope) { success, message, data ->
                SecurityDebugLog.action(
                    operatorRole, "gate_nfc_result", if (success) "accepted" else "rejected", failed = !success
                )
                isValidating = false
                validationMethod = "NFC HCE"
                validationResult = success to message
                verifiedData = data
            }
        }
        onDispose {
            if (activity != null && currentMode == ScannerMode.NFC && nfcAllowedForRole) NfcReaderHelper.disableNfcReader(activity)
        }
    }

    fun clearValidation() {
        validationResult = null
        verifiedData = null
        isValidating = false
        validationMethod = "QR"
        check1Json = null
        check2Ecdsa = null
        check3Totp = null
        check4Replay = null
        gateLatencyMs = 0L
        scanLocked.set(false)
        barcodeCallback?.let { barcodeView?.decodeSingle(it) }
    }

    fun selectMode(mode: ScannerMode) {
        if (isValidating || mode == currentMode || (mode == ScannerMode.NFC && !nfcAllowedForRole)) return
        clearValidation()
        currentMode = mode
    }

    val result = validationResult
    val isSuccess = result?.first == true
    val isError = result?.first == false

    Box(modifier = Modifier.fillMaxSize().background(Color(0xFF060A12))) {
        if (currentMode == ScannerMode.QR && cameraPermissionGranted) {
            AndroidView(
                factory = { viewContext ->
                    BarcodeView(viewContext).also { view ->
                        view.setUseTextureView(true)
                        barcodeView = view
                    }
                },
                modifier = Modifier.fillMaxSize(),
                update = { view -> view.setTorch(isFlashOn) },
                onRelease = { view ->
                    if (barcodeView === view) barcodeView = null
                }
            )
            Box(
                modifier = Modifier.fillMaxSize().background(
                    Brush.verticalGradient(
                        colorStops = arrayOf(
                            0f to Color(0xC9000000),
                            0.24f to Color.Transparent,
                            0.58f to Color.Transparent,
                            1f to Color(0xEA050913)
                        )
                    )
                )
            )
        } else if (currentMode == ScannerMode.QR) {
            CameraPermissionState(
                denied = cameraPermissionDenied,
                isPermanentlyDenied = hasRequestedCameraPermission && activity?.shouldShowRequestPermissionRationale(Manifest.permission.CAMERA) == false,
                onBack = onBack,
                onUseNfc = if (nfcAllowedForRole) ({ selectMode(ScannerMode.NFC) }) else null,
                onRequestPermission = {
                    if (hasRequestedCameraPermission && activity?.shouldShowRequestPermissionRationale(Manifest.permission.CAMERA) == false) {
                        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
                    } else {
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    }
                }
            )
        } else {
            Box(modifier = Modifier.fillMaxSize().background(Color(0xFF080F1B)))
        }

        if (currentMode == ScannerMode.QR && cameraPermissionGranted) {
            Column(
                modifier = Modifier.align(Alignment.TopCenter).fillMaxWidth()
                    .windowInsetsPadding(WindowInsets.statusBars)
                    .padding(horizontal = 18.dp, vertical = 12.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircleIconButton(
                        icon = Icons.AutoMirrored.Filled.ArrowBack,
                        description = "Quay lại",
                        onClick = onBack
                    )
                    Column(modifier = Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("SOÁT VÉ", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.2.sp)
                        Text(roleLabel, color = Color(0xFFC4CBD6), fontSize = 11.sp, modifier = Modifier.padding(top = 2.dp))
                    }
                    CircleIconButton(
                        icon = Icons.Default.Bolt,
                        description = if (isFlashOn) "Tắt đèn flash" else "Bật đèn flash",
                        onClick = { isFlashOn = !isFlashOn },
                        highlighted = isFlashOn
                    )
                }
            }

            Column(
                modifier = Modifier.align(Alignment.Center).offset(y = (-25).dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(
                    text = when {
                        isValidating -> "ĐANG XÁC THỰC VÉ"
                        isSuccess -> "VÉ ĐÃ ĐƯỢC XÁC THỰC"
                        isError -> "KHÔNG THỂ XÁC THỰC VÉ"
                        else -> "ĐƯA MÃ QR VÀO KHUNG"
                    },
                    color = Color.White,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.4.sp
                )
                Spacer(Modifier.height(20.dp))
                Box(contentAlignment = Alignment.Center, modifier = Modifier.size(278.dp)) {
                    Canvas(Modifier.fillMaxSize()) {
                        val corner = 48.dp.toPx()
                        val inset = 3.dp.toPx()
                        val stroke = Stroke(width = 4.dp.toPx(), cap = StrokeCap.Round)
                        val color = when {
                            isSuccess -> ScannerSuccess
                            isError -> Color(0xFFFF7185)
                            else -> Color.White
                        }
                        val left = inset
                        val top = inset
                        val right = size.width - inset
                        val bottom = size.height - inset
                        drawLine(color, androidx.compose.ui.geometry.Offset(left, top), androidx.compose.ui.geometry.Offset(left + corner, top), strokeWidth = stroke.width, cap = StrokeCap.Round)
                        drawLine(color, androidx.compose.ui.geometry.Offset(left, top), androidx.compose.ui.geometry.Offset(left, top + corner), strokeWidth = stroke.width, cap = StrokeCap.Round)
                        drawLine(color, androidx.compose.ui.geometry.Offset(right, top), androidx.compose.ui.geometry.Offset(right - corner, top), strokeWidth = stroke.width, cap = StrokeCap.Round)
                        drawLine(color, androidx.compose.ui.geometry.Offset(right, top), androidx.compose.ui.geometry.Offset(right, top + corner), strokeWidth = stroke.width, cap = StrokeCap.Round)
                        drawLine(color, androidx.compose.ui.geometry.Offset(left, bottom), androidx.compose.ui.geometry.Offset(left + corner, bottom), strokeWidth = stroke.width, cap = StrokeCap.Round)
                        drawLine(color, androidx.compose.ui.geometry.Offset(left, bottom), androidx.compose.ui.geometry.Offset(left, bottom - corner), strokeWidth = stroke.width, cap = StrokeCap.Round)
                        drawLine(color, androidx.compose.ui.geometry.Offset(right, bottom), androidx.compose.ui.geometry.Offset(right - corner, bottom), strokeWidth = stroke.width, cap = StrokeCap.Round)
                        drawLine(color, androidx.compose.ui.geometry.Offset(right, bottom), androidx.compose.ui.geometry.Offset(right, bottom - corner), strokeWidth = stroke.width, cap = StrokeCap.Round)
                    }
                    if (isValidating) {
                        Surface(shape = CircleShape, color = Color(0xD90B1220)) {
                            Text("Đang kiểm tra…", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp))
                        }
                    }
                }
                Spacer(Modifier.height(14.dp))
                Text(
                    text = if (isValidating) "Đang kiểm tra chữ ký và mã TOTP" else "Giữ mã QR của khách trong khung hình",
                    color = Color(0xFFD4DBE6), fontSize = 12.sp, textAlign = TextAlign.Center
                )
            }

            ScannerBottomPanel(
                modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                    .windowInsetsPadding(WindowInsets.navigationBars)
                    .padding(horizontal = 18.dp, vertical = 10.dp),
                currentMode = currentMode,
                nfcAllowedForRole = nfcAllowedForRole,
                isFlashOn = isFlashOn,
                isValidating = isValidating,
                validationResult = result,
                verifiedData = verifiedData,
                validationMethod = validationMethod,
                showManualInput = showManualInput,
                manualQrInput = manualQrInput,
                checkStates = listOf(check1Json, check2Ecdsa, check3Totp, check4Replay),
                gateLatencyMs = gateLatencyMs,
                onSelectMode = ::selectMode,
                onToggleManual = { showManualInput = !showManualInput },
                onManualInputChange = { manualQrInput = it },
                onSubmitManual = {
                    scanLocked.set(true)
                    barcodeView?.stopDecoding()
                    processValidation(manualQrInput, fromCamera = false)
                },
                onScanAgain = ::clearValidation
            )
        } else if (currentMode == ScannerMode.NFC && nfcAllowedForRole) {
            NfcScannerView(
                modifier = Modifier.fillMaxSize(),
                currentMode = currentMode,
                onSelectMode = ::selectMode,
                onBack = onBack,
                validationResult = result,
                verifiedData = verifiedData,
                validationMethod = validationMethod,
                isValidating = isValidating
            )
        }
    }
}

private enum class ScannerMode { QR, NFC }

@Composable
private fun CircleIconButton(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    description: String,
    onClick: () -> Unit,
    highlighted: Boolean = false
) {
    Box(
        modifier = Modifier.size(48.dp).clip(CircleShape)
            .background(if (highlighted) Color(0xFFFFE9A8) else Color(0x7508111F))
            .border(1.dp, Color(0x70FFFFFF), CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(icon, contentDescription = description, tint = if (highlighted) Color(0xFF765400) else Color.White, modifier = Modifier.size(21.dp))
    }
}

@Composable
private fun CameraPermissionState(
    denied: Boolean,
    isPermanentlyDenied: Boolean,
    onBack: () -> Unit,
    onUseNfc: (() -> Unit)?,
    onRequestPermission: () -> Unit
) {
    Column(
        modifier = Modifier.fillMaxSize().background(Color(0xFF080F1B)).windowInsetsPadding(WindowInsets.safeDrawing).padding(horizontal = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            CircleIconButton(icon = Icons.AutoMirrored.Filled.ArrowBack, description = "Quay lại", onClick = onBack)
            Text("SOÁT VÉ", color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 14.sp, letterSpacing = 1.2.sp, modifier = Modifier.weight(1f), textAlign = TextAlign.Center)
            Spacer(Modifier.size(48.dp))
        }
        Column(Modifier.weight(1f).padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Icon(Icons.Default.CameraAlt, contentDescription = null, tint = Color(0xFF8FB4FF), modifier = Modifier.size(50.dp))
        Spacer(Modifier.height(20.dp))
        Text("Cần quyền truy cập camera", color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(
            if (denied) "Cho phép camera để mở máy quét QR trực tiếp trên màn hình này."
            else "Camera sẽ dùng để nhận diện và xác thực mã QR của vé.",
            color = Color(0xFFB6C2D2), fontSize = 13.sp, lineHeight = 20.sp, textAlign = TextAlign.Center
        )
        Spacer(Modifier.height(22.dp))
        Button(onClick = onRequestPermission, shape = RoundedCornerShape(14.dp), colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue)) {
            Icon(if (isPermanentlyDenied) Icons.Default.Settings else Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text(if (isPermanentlyDenied) "Mở cài đặt" else "Cho phép camera", fontWeight = FontWeight.Bold)
        }
        if (onUseNfc != null) {
            Spacer(Modifier.height(8.dp))
            Button(onClick = onUseNfc, shape = RoundedCornerShape(14.dp), colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF17233A))) {
                Icon(Icons.Default.Nfc, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text("Dùng chế độ NFC", fontWeight = FontWeight.Bold)
            }
        }
        }
    }
}

@Composable
private fun ScannerBottomPanel(
    modifier: Modifier,
    currentMode: ScannerMode,
    nfcAllowedForRole: Boolean,
    isFlashOn: Boolean,
    isValidating: Boolean,
    validationResult: Pair<Boolean, String>?,
    verifiedData: ValidationResultData?,
    validationMethod: String,
    showManualInput: Boolean,
    manualQrInput: String,
    checkStates: List<Boolean?>,
    gateLatencyMs: Long,
    onSelectMode: (ScannerMode) -> Unit,
    onToggleManual: () -> Unit,
    onManualInputChange: (String) -> Unit,
    onSubmitManual: () -> Unit,
    onScanAgain: () -> Unit
) {
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (validationResult != null) {
            ValidationResultCard(validationResult, verifiedData, validationMethod)
            if (checkStates.any { it != null }) GateChecks(checkStates, gateLatencyMs)
            if (validationMethod == "QR") {
                Button(
                    onClick = onScanAgain,
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = PrimaryNavy)
                ) {
                    Icon(Icons.Default.QrCodeScanner, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Quét vé tiếp theo", fontWeight = FontWeight.Bold)
                }
            }
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center, modifier = Modifier.fillMaxWidth()) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(if (isValidating) Color(0xFFFFD166) else Color(0xFF56E1A4)))
                Spacer(Modifier.width(8.dp))
                Text(if (isValidating) "Đang xác thực vé…" else "Camera đang quét QR", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                if (isFlashOn) {
                    Spacer(Modifier.width(10.dp))
                    Icon(Icons.Default.Bolt, contentDescription = "Đèn flash đang bật", tint = Color(0xFFFFE9A8), modifier = Modifier.size(15.dp))
                }
            }
            Row(horizontalArrangement = Arrangement.Center, modifier = Modifier.fillMaxWidth()) {
                Text(
                    "Không quét được?",
                    color = Color(0xFFCBD5E1),
                    fontSize = 12.sp,
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onToggleManual).padding(horizontal = 12.dp, vertical = 8.dp)
                )
                Text("Dán mã QR", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold,
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onToggleManual).padding(horizontal = 8.dp, vertical = 8.dp))
            }
            AnimatedVisibility(showManualInput) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = manualQrInput,
                        onValueChange = onManualInputChange,
                        placeholder = { Text("Dán nội dung mã QR", color = Color(0xFF9AA8BB), fontSize = 12.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedContainerColor = Color(0xE6101826),
                            unfocusedContainerColor = Color(0xE6101826),
                            focusedTextColor = Color.White,
                            unfocusedTextColor = Color.White,
                            focusedBorderColor = Color(0xFF9BBEFF),
                            unfocusedBorderColor = Color(0x668EA0B8),
                            cursorColor = Color.White
                        )
                    )
                    Button(
                        onClick = onSubmitManual,
                        enabled = manualQrInput.isNotBlank() && !isValidating,
                        modifier = Modifier.fillMaxWidth().height(44.dp),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue)
                    ) {
                        Icon(Icons.Default.ContentPaste, contentDescription = null, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Xác thực mã đã dán", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
        if (nfcAllowedForRole) ModeSelector(currentMode, onSelectMode)
    }
}

@Composable
private fun ValidationResultCard(
    result: Pair<Boolean, String>,
    data: ValidationResultData?,
    method: String
) {
    val success = result.first
    val accent = if (success) Color(0xFF66E3B0) else Color(0xFFFF8798)
    Row(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp))
            .background(if (success) Color(0xE0104A3E) else Color(0xE0571D2A))
            .border(1.dp, accent.copy(alpha = 0.45f), RoundedCornerShape(18.dp)).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(Modifier.size(38.dp).clip(CircleShape).background(accent), contentAlignment = Alignment.Center) {
            Icon(if (success) Icons.Default.Check else Icons.Default.Close, contentDescription = null, tint = Color(0xFF102029), modifier = Modifier.size(22.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(if (success) "Vé hợp lệ · $method" else "Từ chối vé · $method", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold)
            Text(
                if (success) listOfNotNull(data?.ticketCode, data?.eventTitle, data?.ownerName).joinToString(" · ").ifBlank { result.second } else result.second,
                color = Color(0xFFE4EAF2), fontSize = 11.sp, lineHeight = 16.sp, modifier = Modifier.padding(top = 3.dp)
            )
        }
    }
}

@Composable
private fun GateChecks(checkStates: List<Boolean?>, gateLatencyMs: Long) {
    val labels = listOf(
        "Cấu trúc JSON & đồng bộ giờ",
        "Chữ ký Server ECDSA P-256",
        "Mã TOTP xoay vòng",
        "Chống phát lại (Anti-Replay)"
    )
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color(0xD90A111D))
            .border(1.dp, Color(0x553E5068), RoundedCornerShape(14.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("KIỂM TRA BẢO MẬT", color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.8.sp)
            if (gateLatencyMs > 0) Text("${gateLatencyMs} ms", color = TerminalTextCyan, fontSize = 10.sp, fontWeight = FontWeight.Bold)
        }
        labels.forEachIndexed { index, label ->
            val state = checkStates.getOrNull(index)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(label, color = Color(0xFFD3DCE8), fontSize = 10.sp)
                Text(
                    when (state) { true -> "ĐẠT"; false -> "CHẶN"; null -> "—" },
                    color = when (state) { true -> TerminalTextEmerald; false -> Color(0xFFF87171); null -> Color(0xFF9AA8BB) },
                    fontSize = 9.sp, fontWeight = FontWeight.ExtraBold
                )
            }
        }
    }
}

@Composable
private fun ModeSelector(currentMode: ScannerMode, onSelectMode: (ScannerMode) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Color(0xA80A111D))
            .border(1.dp, Color(0x66FFFFFF), RoundedCornerShape(16.dp)).padding(4.dp)
    ) {
        listOf(ScannerMode.QR, ScannerMode.NFC).forEach { mode ->
            val selected = currentMode == mode
            Row(
                modifier = Modifier.weight(1f).height(44.dp).clip(RoundedCornerShape(12.dp))
                    .background(if (selected) Color.White else Color.Transparent)
                    .clickable { onSelectMode(mode) },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center
            ) {
                Icon(
                    if (mode == ScannerMode.QR) Icons.Default.QrCodeScanner else Icons.Default.Nfc,
                    contentDescription = null,
                    tint = if (selected) PrimaryNavy else Color(0xFFD3DCE8),
                    modifier = Modifier.size(17.dp)
                )
                Spacer(Modifier.width(7.dp))
                Text(if (mode == ScannerMode.QR) "Quét QR" else "NFC", color = if (selected) PrimaryNavy else Color(0xFFD3DCE8), fontSize = 12.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun NfcScannerView(
    modifier: Modifier,
    currentMode: ScannerMode,
    onSelectMode: (ScannerMode) -> Unit,
    onBack: () -> Unit,
    validationResult: Pair<Boolean, String>?,
    verifiedData: ValidationResultData?,
    validationMethod: String,
    isValidating: Boolean
) {
    Column(
        modifier = modifier.background(Color(0xFF080F1B)).windowInsetsPadding(WindowInsets.safeDrawing)
            .padding(horizontal = 20.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            CircleIconButton(icon = Icons.AutoMirrored.Filled.ArrowBack, description = "Quay lại", onClick = onBack)
            Text("SOÁT VÉ", color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 14.sp, letterSpacing = 1.2.sp, modifier = Modifier.weight(1f), textAlign = TextAlign.Center)
            Spacer(Modifier.size(48.dp))
        }
        Spacer(Modifier.weight(1f))
        Box(Modifier.size(104.dp).clip(RoundedCornerShape(32.dp)).background(Color(0xFF273F9A)), contentAlignment = Alignment.Center) {
            Icon(Icons.Default.Nfc, contentDescription = null, tint = Color.White, modifier = Modifier.size(48.dp))
        }
        Spacer(Modifier.height(26.dp))
        Text(if (validationResult == null) "Sẵn sàng quét NFC" else if (validationResult.first) "Vé đã được xác thực" else "Không thể xác thực vé", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold)
        Spacer(Modifier.height(9.dp))
        Text(
            validationResult?.second ?: if (isValidating) "Đang trao đổi challenge-response…" else "Đưa điện thoại của khách đến gần thiết bị để xác thực bằng NFC HCE.",
            color = Color(0xFFB9C5D5), fontSize = 13.sp, lineHeight = 20.sp, textAlign = TextAlign.Center
        )
        if (validationResult?.first == true) {
            Text(listOfNotNull(verifiedData?.ticketCode, verifiedData?.eventTitle, verifiedData?.ownerName, validationMethod).joinToString(" · "), color = Color(0xFF9BE8CB), fontSize = 11.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 10.dp))
        }
        Spacer(Modifier.weight(1f))
        ModeSelector(currentMode, onSelectMode)
    }
}
