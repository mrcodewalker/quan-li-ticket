package com.example.quan_ly_ticket.ui.screens

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.widget.Toast
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.Fingerprint
import androidx.compose.material.icons.filled.Https
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.quan_ly_ticket.data.api.ApiClient
import com.example.quan_ly_ticket.data.local.EncryptedTicketVault
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.data.model.ApiResponse
import com.example.quan_ly_ticket.data.model.BindDeviceRequest
import com.example.quan_ly_ticket.data.model.LoginData
import com.example.quan_ly_ticket.data.model.LoginRequest
import com.example.quan_ly_ticket.data.model.OAuthAuthorizeRequest
import com.example.quan_ly_ticket.data.model.OAuthTokenRequest
import com.example.quan_ly_ticket.data.model.RegisterRequest
import com.example.quan_ly_ticket.security.KeystoreManager
import com.example.quan_ly_ticket.security.OAuthPkceHelper
import com.example.quan_ly_ticket.security.SecurityDebugLog
import com.example.quan_ly_ticket.ui.components.GlassCard
import com.example.quan_ly_ticket.ui.theme.*
import com.google.gson.Gson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LoginScreen(
    onLoginSuccess: (role: String) -> Unit,
    onTriggerBiometric: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val securePrefs = remember { SecurePreferences(context) }
    val ticketVault = remember { EncryptedTicketVault(context) }
    val gson = remember { Gson() }

    var isRegisterMode by remember { mutableStateOf(false) }
    var fullName by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("customer@secureticket.com") }
    var password by remember { mutableStateOf("SecureTicket@2026") }
    var isLoading by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var showServerDialog by remember { mutableStateOf(false) }
    var showEvaluatorSheet by remember { mutableStateOf(false) }
    var showOAuthSheet by remember { mutableStateOf(false) }
    var serverHostInput by remember { mutableStateOf(ApiClient.baseUrl) }

    // CAPTCHA state (bắt buộc khi đăng ký mới, và kích hoạt thích ứng khi đăng nhập sai >= 2 lần)
    var loginCaptchaRequired by remember { mutableStateOf(false) }
    var captchaId by remember { mutableStateOf<String?>(null) }
    var captchaBitmap by remember { mutableStateOf<Bitmap?>(null) }
    var captchaAnswer by remember { mutableStateOf("") }
    var isLoadingCaptcha by remember { mutableStateOf(false) }

    val showCaptchaWidget = isRegisterMode || loginCaptchaRequired

    fun loadCaptchaChallenge() {
        isLoadingCaptcha = true
        captchaAnswer = ""
        scope.launch {
            try {
                val res = ApiClient.getService(context).getCaptcha()
                val capData = res.body()?.data
                if (res.isSuccessful && capData != null) {
                    captchaId = capData.captchaId
                    val decodedBmp = withContext(Dispatchers.Default) {
                        val bytes = Base64.decode(capData.imageBase64, Base64.DEFAULT)
                        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    }
                    captchaBitmap = decodedBmp
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
            } finally {
                isLoadingCaptcha = false
            }
        }
    }

    LaunchedEffect(showCaptchaWidget) {
        if (showCaptchaWidget && captchaBitmap == null) {
            loadCaptchaChallenge()
        }
    }

    suspend fun finalizeAuthenticatedSession(loginData: LoginData) {
        val api = ApiClient.getService(context)
        val deviceBound = withContext(Dispatchers.IO) {
            securePrefs.saveAuthTokens(
                accessToken = loginData.accessToken,
                refreshToken = loginData.refreshToken,
                expiresInSeconds = loginData.expiresIn
            )
            securePrefs.saveUser(
                id = loginData.user.id,
                email = loginData.user.email,
                fullName = loginData.user.fullName,
                role = loginData.user.role,
                phone = loginData.user.phone ?: "0988.765.432"
            )
            ticketVault.saveCustomerPiiEncrypted(
                EncryptedTicketVault.CustomerPiiRecord(
                    userId = loginData.user.id,
                    fullName = loginData.user.fullName,
                    email = loginData.user.email,
                    phone = loginData.user.phone ?: "0988.765.432",
                    identityNumberMasked = "079204***889"
                )
            )
            val bound = try {
                val pubKeyBase64 = KeystoreManager.getDevicePublicKeyBase64()
                val bindResponse = api.bindDevice(BindDeviceRequest(pubKeyBase64))
                bindResponse.isSuccessful && bindResponse.body()?.success == true
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                false
            }
            try {
                val pubRes = api.getServerPublicKey()
                if (pubRes.isSuccessful && pubRes.body()?.data?.publicKeyBase64 != null) {
                    securePrefs.saveServerPublicKey(pubRes.body()!!.data!!.publicKeyBase64)
                }
            } catch (_: Exception) {
            }
            try {
                val tlsInfo = api.getTlsPinInfo()
                tlsInfo.body()?.data?.spkiPinSha256?.takeIf { it.startsWith("sha256/") }?.let {
                    securePrefs.saveDynamicTlsSpkiPin(it)
                }
            } catch (_: Exception) {
            }
            bound
        }

        if (deviceBound) {
            Toast.makeText(context, "Đăng nhập thành công!", Toast.LENGTH_SHORT).show()
        } else {
            Toast.makeText(
                context,
                "Đăng nhập thành công nhưng chưa đăng ký được khóa thiết bị.",
                Toast.LENGTH_LONG
            ).show()
        }
        SecurityDebugLog.action(loginData.user.role, "session_start", "authenticated")
        onLoginSuccess(loginData.user.role)
    }

    suspend fun performLoginAndBind(
        loginEmail: String,
        loginPassword: String,
        capId: String? = null,
        capAns: String? = null
    ) {
        val api = ApiClient.getService(context)
        val res = api.login(
            LoginRequest(
                email = loginEmail,
                password = loginPassword,
                captchaId = capId,
                captchaAnswer = capAns
            )
        )
        if (res.isSuccessful && res.body()?.success == true && res.body()?.data != null) {
            loginCaptchaRequired = false
            finalizeAuthenticatedSession(res.body()!!.data!!)
        } else {
            val errBodyStr = try { res.errorBody()?.string() } catch (_: Exception) { null }
            val parsedErr = try {
                errBodyStr?.let { gson.fromJson(it, ApiResponse::class.java) }
            } catch (_: Exception) {
                null
            }
            val needCap = res.body()?.requireCaptcha == true || parsedErr?.requireCaptcha == true
            if (needCap) {
                loginCaptchaRequired = true
                loadCaptchaChallenge()
            } else if (showCaptchaWidget) {
                loadCaptchaChallenge()
            }
            errorMessage = parsedErr?.error ?: res.body()?.error ?: "Đăng nhập thất bại (${res.code()})"
        }
    }

    AppBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 24.dp, vertical = 18.dp)
                .verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Spacer(modifier = Modifier.height(10.dp))

            // App Shield Badge with Gradient
            Box(
                modifier = Modifier
                    .size(72.dp)
                    .clip(RoundedCornerShape(22.dp))
                    .background(
                        Brush.linearGradient(
                            colors = listOf(PrimaryNavy, PrimaryBlue)
                        )
                    )
                    .shadow(
                        elevation = 14.dp,
                        shape = RoundedCornerShape(22.dp),
                        ambientColor = Color(0x33203E9A),
                        spotColor = Color(0x33203E9A)
                    ),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Default.Shield,
                    contentDescription = "SecureTicket",
                    tint = Color.White,
                    modifier = Modifier.size(36.dp)
                )
            }

            Spacer(modifier = Modifier.height(12.dp))

            Text(
                text = "SecureTicket",
                fontSize = 27.sp,
                fontWeight = FontWeight.ExtraBold,
                letterSpacing = (-0.5).sp,
                color = TextDark
            )
            Text(
                text = "Ví Vé Sự Kiện & Check-in Thông Minh",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = TextMuted,
                modifier = Modifier.padding(top = 3.dp)
            )

            Spacer(modifier = Modifier.height(10.dp))

            // Security Architecture Pill
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = Color(0xFFEAF4FF),
                modifier = Modifier.border(1.dp, Color(0xFFD0E4FF), RoundedCornerShape(20.dp))
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.VerifiedUser,
                        contentDescription = null,
                        tint = PrimaryBlue,
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        text = "OAuth 2.0 PKCE · Dual-JWT · ECDSA P-256 · TLS Pinning",
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        color = PrimaryNavy
                    )
                }
            }

            Spacer(modifier = Modifier.height(18.dp))

            // Login Glass Form Card
            GlassCard(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(24.dp),
                elevation = 12.dp
            ) {
                Column(
                    modifier = Modifier
                        .padding(20.dp)
                        .animateContentSize(
                            animationSpec = spring(
                                dampingRatio = 0.85f,
                                stiffness = Spring.StiffnessMediumLow
                            )
                        )
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = if (isRegisterMode) "Đăng ký tài khoản khán giả" else "Đăng nhập an toàn",
                            fontSize = 17.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = TextDark
                        )
                        Icon(
                            imageVector = Icons.Default.Lock,
                            contentDescription = null,
                            tint = PrimaryBlue,
                            modifier = Modifier.size(18.dp)
                        )
                    }

                    Spacer(modifier = Modifier.height(12.dp))

                    // Smooth Sliding Segmented Toggle: Đăng nhập | Đăng ký mới
                    BoxWithConstraints(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(Color(0xFFF1F5F9))
                            .padding(4.dp)
                    ) {
                        val tabWidth = maxWidth / 2
                        val indicatorOffset by animateDpAsState(
                            targetValue = if (!isRegisterMode) 0.dp else tabWidth,
                            animationSpec = spring(
                                dampingRatio = 0.82f,
                                stiffness = Spring.StiffnessMediumLow
                            ),
                            label = "login_tab_slide"
                        )

                        Box(
                            modifier = Modifier
                                .offset(x = indicatorOffset)
                                .width(tabWidth)
                                .height(36.dp)
                                .shadow(1.dp, RoundedCornerShape(9.dp), ambientColor = Color(0x140F172A), spotColor = Color(0x140F172A))
                                .clip(RoundedCornerShape(9.dp))
                                .background(Color.White)
                        )

                        Row(modifier = Modifier.fillMaxWidth()) {
                            listOf(false to "Đăng nhập", true to "Đăng ký mới").forEach { (reg, label) ->
                                val active = isRegisterMode == reg
                                val textColor by animateColorAsState(
                                    targetValue = if (active) PrimaryBlue else TextMuted,
                                    animationSpec = tween(180),
                                    label = "login_tab_tint"
                                )
                                Box(
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(36.dp)
                                        .clip(RoundedCornerShape(9.dp))
                                        .clickable(
                                            interactionSource = remember { MutableInteractionSource() },
                                            indication = null
                                        ) {
                                            isRegisterMode = reg
                                            errorMessage = null
                                            if (reg) {
                                                if (email == "customer@secureticket.com") {
                                                    email = ""
                                                    password = ""
                                                }
                                                loadCaptchaChallenge()
                                            }
                                        },
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(
                                        text = label,
                                        fontSize = 12.sp,
                                        fontWeight = if (active) FontWeight.ExtraBold else FontWeight.SemiBold,
                                        color = textColor
                                    )
                                }
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(14.dp))

                    AnimatedVisibility(
                        visible = isRegisterMode,
                        enter = expandVertically(animationSpec = tween(220)) + fadeIn(animationSpec = tween(200)),
                        exit = shrinkVertically(animationSpec = tween(180)) + fadeOut(animationSpec = tween(140))
                    ) {
                        Column {
                            OutlinedTextField(
                                value = fullName,
                                onValueChange = { fullName = it },
                                label = { Text("Họ và tên", fontSize = 12.sp) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(14.dp)
                            )
                            Spacer(modifier = Modifier.height(10.dp))
                            OutlinedTextField(
                                value = phone,
                                onValueChange = { phone = it },
                                label = { Text("Số điện thoại (Mã hóa AES-256-GCM)", fontSize = 12.sp) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(14.dp)
                            )
                            Spacer(modifier = Modifier.height(10.dp))
                        }
                    }

                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it },
                        label = { Text("Email khán giả / nhân viên", fontSize = 12.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp)
                    )

                    Spacer(modifier = Modifier.height(10.dp))

                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = { Text("Mật khẩu (>= 8 ký tự)", fontSize = 12.sp) },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp)
                    )

                    // Hình ảnh CAPTCHA chống Bot tự động (bắt buộc khi đăng ký hoặc khi đăng nhập sai >= 2 lần)
                    AnimatedVisibility(
                        visible = showCaptchaWidget,
                        enter = expandVertically() + fadeIn(),
                        exit = shrinkVertically() + fadeOut()
                    ) {
                        Column(modifier = Modifier.padding(top = 12.dp)) {
                            Text(
                                text = "XÁC THỰC CHỐNG BOT (CAPTCHA PNG DÙNG 1 LẦN)",
                                fontSize = 10.sp,
                                fontWeight = FontWeight.ExtraBold,
                                color = PrimaryNavy
                            )
                            Spacer(modifier = Modifier.height(6.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(54.dp)
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(Color(0xFFF1F5F9))
                                        .border(1.dp, BorderLight, RoundedCornerShape(12.dp)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    if (isLoadingCaptcha) {
                                        CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                                    } else if (captchaBitmap != null) {
                                        Image(
                                            bitmap = captchaBitmap!!.asImageBitmap(),
                                            contentDescription = "CAPTCHA",
                                            contentScale = ContentScale.FillBounds,
                                            modifier = Modifier.fillMaxSize()
                                        )
                                    } else {
                                        Text("Chạm tải mã CAPTCHA", fontSize = 11.sp, color = TextMuted)
                                    }
                                }
                                IconButton(
                                    onClick = { loadCaptchaChallenge() },
                                    modifier = Modifier
                                        .size(46.dp)
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(InfoBg)
                                ) {
                                    Icon(Icons.Default.Refresh, contentDescription = "Đổi mã CAPTCHA", tint = PrimaryBlue)
                                }
                            }
                            Spacer(modifier = Modifier.height(8.dp))
                            OutlinedTextField(
                                value = captchaAnswer,
                                onValueChange = { captchaAnswer = it.uppercase().take(6) },
                                label = { Text("Nhập 5 ký tự trong ảnh CAPTCHA", fontSize = 12.sp) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(14.dp)
                            )
                        }
                    }

                    if (errorMessage != null) {
                        Spacer(modifier = Modifier.height(8.dp))
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = Color(0xFFFEE2E2),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = errorMessage!!,
                                color = Color(0xFFB91C1C),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.padding(10.dp)
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(16.dp))

                    Button(
                        onClick = {
                            isLoading = true
                            errorMessage = null
                            scope.launch {
                                try {
                                    if (isRegisterMode) {
                                        if (fullName.isBlank() || email.isBlank() || password.length < 8) {
                                            errorMessage = "Vui lòng nhập đầy đủ Họ tên, Email và Mật khẩu (>= 8 ký tự)."
                                            return@launch
                                        }
                                        if (captchaId.isNullOrBlank() || captchaAnswer.isBlank()) {
                                            errorMessage = "Vui lòng nhập mã xác thực CAPTCHA trong hình."
                                            return@launch
                                        }
                                        val api = ApiClient.getService(context)
                                        val regRes = api.register(
                                            RegisterRequest(
                                                email = email.trim(),
                                                password = password,
                                                fullName = fullName.trim(),
                                                phone = phone.trim().ifBlank { null },
                                                captchaId = captchaId!!,
                                                captchaAnswer = captchaAnswer.trim()
                                            )
                                        )
                                        if (regRes.isSuccessful && regRes.body()?.success == true) {
                                            performLoginAndBind(email.trim(), password)
                                        } else {
                                            val rawErr = try { regRes.errorBody()?.string() } catch (_: Exception) { null }
                                            val parsed = try { rawErr?.let { gson.fromJson(it, ApiResponse::class.java) } } catch (_: Exception) { null }
                                            errorMessage = parsed?.error ?: regRes.body()?.error ?: "Đăng ký thất bại (${regRes.code()})"
                                            loadCaptchaChallenge()
                                        }
                                    } else {
                                        performLoginAndBind(
                                            loginEmail = email.trim(),
                                            loginPassword = password,
                                            capId = if (loginCaptchaRequired) captchaId else null,
                                            capAns = if (loginCaptchaRequired) captchaAnswer.trim() else null
                                        )
                                    }
                                } catch (e: Exception) {
                                    if (e is kotlinx.coroutines.CancellationException) throw e
                                    errorMessage = "Lỗi kết nối máy chủ: ${e.message}"
                                } finally {
                                    isLoading = false
                                }
                            }
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue),
                        enabled = !isLoading
                    ) {
                        if (isLoading) {
                            CircularProgressIndicator(color = Color.White, modifier = Modifier.size(20.dp))
                        } else {
                            Text(
                                text = if (isRegisterMode) "Xác thực CAPTCHA & Đăng ký" else "Đăng nhập",
                                fontSize = 13.sp,
                                fontWeight = FontWeight.ExtraBold
                            )
                        }
                    }

                    // Nút Đăng nhập bằng OAuth 2.0 + PKCE (S256)
                    if (!isRegisterMode) {
                        Spacer(modifier = Modifier.height(10.dp))
                        OutlinedButton(
                            onClick = { showOAuthSheet = true },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(46.dp),
                            shape = RoundedCornerShape(14.dp),
                            border = BorderStroke(1.dp, InfoBorder),
                            colors = ButtonDefaults.outlinedButtonColors(containerColor = Color(0xFFF8FAFC))
                        ) {
                            Icon(
                                imageVector = Icons.Default.AccountCircle,
                                contentDescription = null,
                                tint = PrimaryNavy,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = "Đăng nhập bằng OAuth 2.0 (Google / PKCE)",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.ExtraBold,
                                color = PrimaryNavy
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            // Discreet Evaluator Role Switcher Chip
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = Color(0xFFF1F5F9),
                border = BorderStroke(1.dp, BorderLight),
                onClick = { showEvaluatorSheet = true }
            ) {
                Text(
                    text = "Chuyển nhanh tài khoản kiểm thử (Evaluator)",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = TextMuted,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                )
            }

            Spacer(modifier = Modifier.height(10.dp))

            // Biometric quick auth & Server / TLS Pinning config button
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                TextButton(
                    onClick = onTriggerBiometric,
                    contentPadding = PaddingValues(horizontal = 8.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Fingerprint,
                        contentDescription = "Sinh trắc học",
                        tint = PrimaryBlue,
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = "Mở khóa Vân tay / PIN",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = PrimaryBlue
                    )
                }

                TextButton(onClick = {
                    serverHostInput = ApiClient.baseUrl
                    showServerDialog = true
                }) {
                    Icon(
                        imageVector = if (ApiClient.baseUrl.startsWith("https://")) Icons.Default.Https else Icons.Default.Settings,
                        contentDescription = "Cấu hình Server & TLS Pinning",
                        tint = if (ApiClient.baseUrl.startsWith("https://")) SuccessFg else TextMuted,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = if (ApiClient.baseUrl.startsWith("https://")) "TLS Pinned" else "Server / TLS",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (ApiClient.baseUrl.startsWith("https://")) SuccessFg else TextMuted
                    )
                }
            }
        }
    }

    // Hộp thoại Cấu hình Máy chủ & Kiểm chứng Ghim chứng chỉ TLS (SPKI SHA-256)
    if (showServerDialog) {
        var tlsProbeStatus by remember { mutableStateOf<ApiClient.TlsProbeResult?>(null) }
        var isProbingTls by remember { mutableStateOf(false) }

        AlertDialog(
            onDismissRequest = { showServerDialog = false },
            containerColor = Color.White,
            shape = RoundedCornerShape(22.dp),
            title = {
                Text("Máy chủ & Ghim chứng chỉ TLS", fontWeight = FontWeight.ExtraBold, fontSize = 17.sp)
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "Chọn nhanh chế độ HTTP (port 5000) hoặc HTTPS có Ghim chứng chỉ SPKI SHA-256 (port 5443):",
                        fontSize = 11.5.sp,
                        color = TextMuted
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        OutlinedButton(
                            onClick = { serverHostInput = "https://42.96.5.186:5443/" },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("HTTPS VPS", fontSize = 10.sp, fontWeight = FontWeight.Bold)
                        }
                        OutlinedButton(
                            onClick = { serverHostInput = "https://10.0.2.2:5443/" },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("HTTPS Máy ảo", fontSize = 10.sp, fontWeight = FontWeight.Bold)
                        }
                        OutlinedButton(
                            onClick = { serverHostInput = "http://42.96.5.186:5000/" },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("HTTP 5000", fontSize = 10.sp, fontWeight = FontWeight.Bold)
                        }
                    }

                    OutlinedTextField(
                        value = serverHostInput,
                        onValueChange = { serverHostInput = it },
                        label = { Text("Base URL", fontSize = 11.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp)
                    )

                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = Color(0xFFF8FAFC),
                        border = BorderStroke(1.dp, BorderLight),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(9.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text("SPKI SHA-256 Pin đang ghim:", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = PrimaryNavy)
                            Text(
                                text = ApiClient.PRIMARY_SERVER_SPKI_PIN,
                                fontSize = 9.5.sp,
                                fontFamily = FontFamily.Monospace,
                                color = TextMuted
                            )
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Button(
                            onClick = {
                                isProbingTls = true
                                scope.launch {
                                    tlsProbeStatus = withContext(Dispatchers.IO) {
                                        ApiClient.verifyTlsPinningProbe(context, serverHostInput.trim(), simulateMitmWrongPin = false)
                                    }
                                    isProbingTls = false
                                }
                            },
                            enabled = !isProbingTls,
                            colors = ButtonDefaults.buttonColors(containerColor = SuccessFg),
                            shape = RoundedCornerShape(10.dp),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Test TLS Pin", fontSize = 10.5.sp, fontWeight = FontWeight.Bold)
                        }
                        OutlinedButton(
                            onClick = {
                                isProbingTls = true
                                scope.launch {
                                    tlsProbeStatus = withContext(Dispatchers.IO) {
                                        ApiClient.verifyTlsPinningProbe(context, serverHostInput.trim(), simulateMitmWrongPin = true)
                                    }
                                    isProbingTls = false
                                }
                            },
                            enabled = !isProbingTls,
                            border = BorderStroke(1.dp, DangerBorder),
                            shape = RoundedCornerShape(10.dp),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Giả lập MITM", fontSize = 10.5.sp, fontWeight = FontWeight.Bold, color = DangerFg)
                        }
                    }

                    tlsProbeStatus?.let { probe ->
                        val okOrBlocked = probe.success || probe.mitmBlocked
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = if (okOrBlocked) SuccessBg else DangerBg,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = probe.message,
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = if (okOrBlocked) SuccessFg else DangerFg,
                                modifier = Modifier.padding(9.dp)
                            )
                        }
                    }
                }
            },
            confirmButton = {
                Button(onClick = {
                    ApiClient.updateBaseUrl(serverHostInput.trim(), context)
                    showServerDialog = false
                    Toast.makeText(context, "Đã lưu cấu hình máy chủ!", Toast.LENGTH_SHORT).show()
                }) {
                    Text("Lưu URL")
                }
            },
            dismissButton = {
                TextButton(onClick = { showServerDialog = false }) {
                    Text("Đóng")
                }
            }
        )
    }

    // Bottom Sheet Ủy quyền OAuth 2.0 + PKCE (RFC 6749 & RFC 7636 S256)
    if (showOAuthSheet) {
        val pkceSession = remember { OAuthPkceHelper.startNewPkceSession() }
        var oauthEmail by remember { mutableStateOf("customer@secureticket.com") }
        var oauthName by remember { mutableStateOf("Nguyễn Minh Anh (Google SSO)") }
        var isOAuthRunning by remember { mutableStateOf(false) }
        var oauthError by remember { mutableStateOf<String?>(null) }

        ModalBottomSheet(
            onDismissRequest = { if (!isOAuthRunning) showOAuthSheet = false },
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 22.dp)
                    .padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(11.dp)
            ) {
                Surface(shape = RoundedCornerShape(8.dp), color = InfoBg) {
                    Text(
                        text = "OAuth 2.0 Authorization Code + PKCE (S256)",
                        fontSize = 10.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = PrimaryBlue,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                    )
                }
                Text(
                    text = "Đăng nhập Google / SSO Ủy quyền",
                    fontSize = 18.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = TextDark
                )
                Text(
                    text = "Ứng dụng sinh ngẫu nhiên code_verifier (32 bytes), gửi băm SHA-256 code_challenge để nhận Authorization Code dùng 1 lần, sau đó đổi sang cặp JWT.",
                    fontSize = 11.sp,
                    color = TextMuted
                )

                OutlinedTextField(
                    value = oauthEmail,
                    onValueChange = { oauthEmail = it },
                    label = { Text("Tài khoản Google / SSO Email") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                )
                OutlinedTextField(
                    value = oauthName,
                    onValueChange = { oauthName = it },
                    label = { Text("Tên hiển thị OpenID Profile") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                )

                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = Color(0xFFF8FAFC),
                    border = BorderStroke(1.dp, BorderLight),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(
                            text = "PKCE S256 Challenge: ${pkceSession.codeChallenge.take(28)}...",
                            fontSize = 10.sp,
                            fontFamily = FontFamily.Monospace,
                            color = PrimaryNavy
                        )
                        Text(
                            text = "CSRF State: ${pkceSession.state} · Redirect: ${OAuthPkceHelper.REDIRECT_URI}",
                            fontSize = 9.5.sp,
                            fontFamily = FontFamily.Monospace,
                            color = TextMuted
                        )
                    }
                }

                if (oauthError != null) {
                    Text(oauthError!!, fontSize = 11.sp, color = DangerFg, fontWeight = FontWeight.SemiBold)
                }

                Button(
                    onClick = {
                        if (oauthEmail.isBlank()) {
                            oauthError = "Vui lòng nhập email tài khoản Google / SSO."
                            return@Button
                        }
                        isOAuthRunning = true
                        oauthError = null
                        scope.launch {
                            try {
                                val api = ApiClient.getService(context)
                                // Bước 1: Xin cấp Authorization Code gắn với PKCE code_challenge (S256)
                                val authRes = api.authorizeOAuthPkce(
                                    OAuthAuthorizeRequest(
                                        email = oauthEmail.trim(),
                                        fullName = oauthName.trim().ifBlank { null },
                                        clientId = OAuthPkceHelper.CLIENT_ID,
                                        redirectUri = OAuthPkceHelper.REDIRECT_URI,
                                        codeChallenge = pkceSession.codeChallenge,
                                        codeChallengeMethod = pkceSession.codeChallengeMethod,
                                        state = pkceSession.state
                                    )
                                )
                                val authData = authRes.body()?.data
                                if (!authRes.isSuccessful || authData == null) {
                                    oauthError = authRes.body()?.error ?: "Ủy quyền OAuth 2.0 thất bại (${authRes.code()})"
                                    return@launch
                                }
                                if (authData.state != pkceSession.state) {
                                    oauthError = "Cảnh báo CSRF: Tham số state trả về không khớp!"
                                    return@launch
                                }

                                // Bước 2: Đổi Authorization Code + code_verifier lấy cặp Dual-Token JWT & OIDC idToken
                                val tokenRes = api.exchangeOAuthToken(
                                    OAuthTokenRequest(
                                        grantType = "authorization_code",
                                        code = authData.authorizationCode,
                                        codeVerifier = pkceSession.codeVerifier,
                                        clientId = OAuthPkceHelper.CLIENT_ID,
                                        redirectUri = OAuthPkceHelper.REDIRECT_URI
                                    )
                                )
                                val loginData = tokenRes.body()?.data
                                if (tokenRes.isSuccessful && tokenRes.body()?.success == true && loginData != null) {
                                    showOAuthSheet = false
                                    finalizeAuthenticatedSession(loginData)
                                } else {
                                    oauthError = tokenRes.body()?.error ?: "Đổi OAuth 2.0 Token thất bại"
                                }
                            } catch (e: Exception) {
                                if (e is kotlinx.coroutines.CancellationException) throw e
                                oauthError = "Lỗi kết nối: ${e.message}"
                            } finally {
                                isOAuthRunning = false
                            }
                        }
                    },
                    enabled = !isOAuthRunning,
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = PrimaryBlue)
                ) {
                    if (isOAuthRunning) {
                        CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp))
                    } else {
                        Text("Ủy quyền OAuth 2.0 + PKCE & Đăng nhập", fontWeight = FontWeight.ExtraBold)
                    }
                }

                OutlinedButton(
                    onClick = {
                        val uri = OAuthPkceHelper.buildBrowserAuthorizeUri(ApiClient.baseUrl, oauthEmail.trim())
                        showOAuthSheet = false
                        context.startActivity(Intent(Intent.ACTION_VIEW, uri))
                    },
                    enabled = !isOAuthRunning,
                    modifier = Modifier.fillMaxWidth().height(44.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.Default.OpenInBrowser, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Mở trang Consent trên Trình duyệt (Deep Link)", fontSize = 11.5.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }

    if (showEvaluatorSheet) {
        val personas = listOf(
            Triple("KH A · Minh Anh (Ví vé mẫu)", "customer@secureticket.com", "CUSTOMER"),
            Triple("KH B · Hoàng Nam (Nhận vé)", "friend@example.com", "CUSTOMER"),
            Triple("Trần Quốc Bảo (Cổng Soát Vé)", "staff@secureticket.com", "STAFF"),
            Triple("TicketShield VN (Ban Tổ Chức)", "organizer@secureticket.com", "ORGANIZER"),
            Triple("Quản Trị Hệ Thống (Root RBAC)", "admin@secureticket.com", "ADMIN")
        )
        ModalBottomSheet(
            onDismissRequest = { showEvaluatorSheet = false },
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Chuyển nhanh Role (RBAC Demo)",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = TextDark
                    )
                    Surface(shape = RoundedCornerShape(8.dp), color = InfoBg) {
                        Text(
                            text = "Pass: SecureTicket@2026",
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                            color = InfoFg,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                        )
                    }
                }
                personas.forEach { (label, personaEmail, role) ->
                    val (badgeBg, badgeFg) = when (role) {
                        "ADMIN" -> PurpleBg to PurpleText
                        "ORGANIZER" -> InfoBg to PrimaryBlue
                        "STAFF" -> SuccessBg to SuccessFg
                        else -> Color(0xFFF1F5F9) to TextDark
                    }
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = Color(0xFFF8FAFC),
                        border = BorderStroke(1.dp, BorderLight),
                        onClick = {
                            isRegisterMode = false
                            email = personaEmail
                            password = "SecureTicket@2026"
                            errorMessage = null
                            showEvaluatorSheet = false
                            isLoading = true
                            scope.launch {
                                try {
                                    performLoginAndBind(personaEmail, "SecureTicket@2026")
                                } catch (e: Exception) {
                                    if (e is kotlinx.coroutines.CancellationException) throw e
                                    errorMessage = "Lỗi kết nối máy chủ: ${e.message}"
                                } finally {
                                    isLoading = false
                                }
                            }
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(label, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextDark)
                                Text(personaEmail, fontSize = 11.sp, color = TextMuted)
                            }
                            Surface(shape = RoundedCornerShape(8.dp), color = badgeBg) {
                                Text(
                                    text = role,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = badgeFg,
                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp)
                                )
                            }
                        }
                    }
                }
                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }
}
