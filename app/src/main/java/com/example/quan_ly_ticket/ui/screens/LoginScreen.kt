package com.example.quan_ly_ticket.ui.screens

import android.app.Activity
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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.Fingerprint
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Shield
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
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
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
import com.example.quan_ly_ticket.data.model.OAuthTokenRequest
import com.example.quan_ly_ticket.data.model.RegisterRequest
import com.example.quan_ly_ticket.security.KeystoreManager
import com.example.quan_ly_ticket.security.FirebaseEmailAuth
import com.example.quan_ly_ticket.security.FirebaseGoogleSignIn
import com.example.quan_ly_ticket.security.SecurityDebugLog
import com.example.quan_ly_ticket.ui.components.GlassCard
import com.example.quan_ly_ticket.ui.theme.*
import com.google.gson.Gson
import com.google.firebase.FirebaseNetworkException
import com.google.firebase.auth.FirebaseAuthException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private fun accountActionError(error: Exception): String {
    if (error is FirebaseNetworkException) return "Không thể kết nối. Hãy kiểm tra mạng và thử lại."
    return when ((error as? FirebaseAuthException)?.errorCode) {
        "ERROR_INVALID_EMAIL" -> "Địa chỉ email không hợp lệ."
        "ERROR_EMAIL_ALREADY_IN_USE" -> "Email này đã được sử dụng. Hãy đăng nhập."
        "ERROR_WRONG_PASSWORD", "ERROR_INVALID_CREDENTIAL", "ERROR_USER_NOT_FOUND" ->
            "Email hoặc mật khẩu không đúng."
        "ERROR_WEAK_PASSWORD" -> "Mật khẩu quá yếu. Hãy chọn mật khẩu khác."
        "ERROR_TOO_MANY_REQUESTS" -> "Bạn đã thử quá nhiều lần. Vui lòng đợi rồi thử lại."
        else -> "Không thể hoàn tất thao tác. Vui lòng thử lại."
    }
}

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
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var isLoading by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var showOAuthSheet by remember { mutableStateOf(false) }
    var pendingVerificationEmail by remember { mutableStateOf(FirebaseEmailAuth.pendingEmail()) }
    var verificationError by remember { mutableStateOf<String?>(null) }
    var verificationNotice by remember { mutableStateOf<String?>(null) }
    var verificationRunning by remember { mutableStateOf(false) }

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
                "Đăng nhập thành công, nhưng một số tính năng chưa sẵn sàng.",
                Toast.LENGTH_LONG
            ).show()
        }
        SecurityDebugLog.action(loginData.user.role, "session_start", "authenticated")
        onLoginSuccess(loginData.user.role)
    }

    suspend fun completeEmailLogin(): Boolean {
        val user = FirebaseEmailAuth.currentEmailUser()
            ?: throw IllegalStateException("Hãy đăng nhập lại bằng email và mật khẩu.")
        val idToken = FirebaseEmailAuth.verifiedIdToken(user)
        if (idToken == null) {
            pendingVerificationEmail = user.email
            return false
        }
        val res = ApiClient.getService(context).exchangeOAuthToken(
            OAuthTokenRequest(grantType = "firebase_email", firebaseIdToken = idToken)
        )
        val data = res.body()?.data
        if (!res.isSuccessful || res.body()?.success != true || data == null) {
            val rawError = res.errorBody()?.string()
            val parsed = try { rawError?.let { gson.fromJson(it, ApiResponse::class.java) } } catch (_: Exception) { null }
            throw IllegalStateException(
                when (parsed?.errorCode) {
                    "EMAIL_NOT_VERIFIED" -> "Email chưa được xác minh. Hãy mở liên kết trong email."
                    else -> if (res.code() == 409) "Không tìm thấy tài khoản ứng dụng. Hãy đăng ký lại."
                    else "Không thể hoàn tất đăng nhập. Vui lòng thử lại."
                }
            )
        }
        pendingVerificationEmail = null
        finalizeAuthenticatedSession(data)
        return true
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
            if (parsedErr?.errorCode == "USE_FIREBASE_EMAIL") {
                FirebaseEmailAuth.signIn(loginEmail, loginPassword)
                if (!completeEmailLogin()) {
                    verificationError = null
                    verificationNotice = null
                }
                return
            }
            if (needCap) {
                loginCaptchaRequired = true
                loadCaptchaChallenge()
            } else if (showCaptchaWidget) {
                loadCaptchaChallenge()
            }
            errorMessage = when {
                needCap -> "Vui lòng nhập mã trong ảnh để tiếp tục."
                res.code() == 401 -> "Email hoặc mật khẩu không đúng."
                res.code() == 429 -> "Bạn đã thử quá nhiều lần. Vui lòng đợi rồi thử lại."
                else -> "Không thể đăng nhập. Vui lòng thử lại."
            }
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
                            text = if (isRegisterMode) "Tạo tài khoản" else "Đăng nhập",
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
                                label = { Text("Số điện thoại", fontSize = 12.sp) },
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
                                text = "Nhập mã trong ảnh",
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
                                            contentDescription = "Mã xác nhận trong ảnh",
                                            contentScale = ContentScale.FillBounds,
                                            modifier = Modifier.fillMaxSize()
                                        )
                                    } else {
                                        Text("Nhấn nút bên cạnh để tải ảnh", fontSize = 11.sp, color = TextMuted)
                                    }
                                }
                                IconButton(
                                    onClick = { loadCaptchaChallenge() },
                                    modifier = Modifier
                                        .size(46.dp)
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(InfoBg)
                                ) {
                                    Icon(Icons.Default.Refresh, contentDescription = "Đổi ảnh xác nhận", tint = PrimaryBlue)
                                }
                            }
                            Spacer(modifier = Modifier.height(8.dp))
                            OutlinedTextField(
                                value = captchaAnswer,
                                onValueChange = { captchaAnswer = it.uppercase().take(6) },
                                label = { Text("Nhập 5 ký tự trong ảnh", fontSize = 12.sp) },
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
                                            errorMessage = "Vui lòng nhập mã trong ảnh."
                                            return@launch
                                        }
                                        val api = ApiClient.getService(context)
                                        val firebaseAccount = FirebaseEmailAuth.createOrSignIn(email.trim(), password)
                                        val firebaseIdToken = FirebaseEmailAuth.idToken(firebaseAccount.user)
                                        val regRes = api.register(
                                            RegisterRequest(
                                                email = email.trim(),
                                                firebaseIdToken = firebaseIdToken,
                                                fullName = fullName.trim(),
                                                phone = phone.trim().ifBlank { null },
                                                captchaId = captchaId!!,
                                                captchaAnswer = captchaAnswer.trim()
                                            )
                                        )
                                        if (regRes.isSuccessful && regRes.body()?.success == true) {
                                            if (firebaseAccount.user.isEmailVerified) {
                                                completeEmailLogin()
                                            } else {
                                                pendingVerificationEmail = firebaseAccount.user.email
                                                verificationError = null
                                                try {
                                                    FirebaseEmailAuth.sendVerificationEmail(firebaseAccount.user)
                                                    verificationNotice = "Đã gửi email xác minh. Hãy kiểm tra cả thư rác."
                                                } catch (e: Exception) {
                                                    if (e is kotlinx.coroutines.CancellationException) throw e
                                                    verificationNotice = null
                                                    verificationError = "Chưa gửi được email. Hãy thử Gửi lại."
                                                }
                                            }
                                        } else {
                                            val rawErr = try { regRes.errorBody()?.string() } catch (_: Exception) { null }
                                            val parsed = try { rawErr?.let { gson.fromJson(it, ApiResponse::class.java) } } catch (_: Exception) { null }
                                            if (regRes.code() == 409 && firebaseAccount.createdNew) {
                                                try { FirebaseEmailAuth.deleteNewAccount(firebaseAccount.user) } catch (_: Exception) { }
                                            }
                                            errorMessage = when {
                                                parsed?.errorCode == "CAPTCHA_INVALID" -> "Mã trong ảnh chưa đúng hoặc đã hết hạn. Hãy thử mã mới."
                                                regRes.code() == 409 -> "Email này đã có tài khoản. Hãy đăng nhập."
                                                else -> "Không thể đăng ký. Vui lòng thử lại."
                                            }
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
                                    errorMessage = accountActionError(e)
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
                                text = if (isRegisterMode) "Đăng ký" else "Đăng nhập",
                                fontSize = 13.sp,
                                fontWeight = FontWeight.ExtraBold
                            )
                        }
                    }

                    // Đăng nhập Google qua Firebase Authentication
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
                                text = "Đăng nhập bằng Google",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.ExtraBold,
                                color = PrimaryNavy
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            // Mở khóa nhanh bằng xác thực thiết bị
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
        }
    }

    if (pendingVerificationEmail != null) {
        Dialog(
            onDismissRequest = { if (!verificationRunning) pendingVerificationEmail = null },
            properties = DialogProperties(usePlatformDefaultWidth = false)
        ) {
            Surface(
                modifier = Modifier
                    .padding(horizontal = 20.dp)
                    .fillMaxWidth()
                    .widthIn(max = 420.dp)
                    .heightIn(max = (LocalConfiguration.current.screenHeightDp - 48).dp),
                shape = RoundedCornerShape(28.dp),
                color = Color.White,
                tonalElevation = 8.dp
            ) {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()).padding(24.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(56.dp)
                            .clip(RoundedCornerShape(18.dp))
                            .background(InfoBg),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Default.Email, contentDescription = null, tint = PrimaryBlue)
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            "Kiểm tra hộp thư của bạn",
                            fontSize = 22.sp,
                            fontWeight = FontWeight.Bold,
                            color = TextDark
                        )
                        Text(
                            "Chúng tôi đã gửi liên kết xác minh đến",
                            fontSize = 14.sp,
                            color = TextMuted
                        )
                        Surface(shape = RoundedCornerShape(12.dp), color = AppShellBg) {
                            Text(
                                pendingVerificationEmail.orEmpty(),
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = TextDark
                            )
                        }
                        Text(
                            "Mở liên kết trong email, sau đó quay lại đây để tiếp tục. Hãy kiểm tra thư rác nếu chưa thấy email.",
                            fontSize = 14.sp,
                            color = TextMuted,
                            lineHeight = 21.sp
                        )
                    }

                    verificationNotice?.let { notice ->
                        Surface(shape = RoundedCornerShape(12.dp), color = SuccessBg) {
                            Text(
                                notice,
                                modifier = Modifier.padding(12.dp),
                                color = SuccessFg,
                                fontSize = 13.sp
                            )
                        }
                    }
                    verificationError?.let { error ->
                        Surface(shape = RoundedCornerShape(12.dp), color = DangerBg) {
                            Text(
                                error,
                                modifier = Modifier.padding(12.dp),
                                color = DangerFg,
                                fontSize = 13.sp
                            )
                        }
                    }

                    Button(
                        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
                        enabled = !verificationRunning,
                        shape = RoundedCornerShape(14.dp),
                        onClick = {
                            verificationRunning = true
                            verificationError = null
                            scope.launch {
                                try {
                                    if (!completeEmailLogin()) {
                                        verificationNotice = "Email chưa được xác minh. Hãy mở liên kết trong email rồi thử lại."
                                    }
                                } catch (e: Exception) {
                                    if (e is kotlinx.coroutines.CancellationException) throw e
                                    verificationError = if (e is IllegalStateException) e.message else accountActionError(e)
                                } finally {
                                    verificationRunning = false
                                }
                            }
                        }
                    ) {
                        if (verificationRunning) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(20.dp),
                                color = Color.White,
                                strokeWidth = 2.dp
                            )
                        } else {
                            Text("Tôi đã xác minh")
                        }
                    }
                    OutlinedButton(
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        enabled = !verificationRunning,
                        shape = RoundedCornerShape(14.dp),
                        onClick = {
                            verificationRunning = true
                            verificationError = null
                            verificationNotice = null
                            scope.launch {
                                try {
                                    val user = FirebaseEmailAuth.currentEmailUser()
                                        ?: throw IllegalStateException("Hãy đăng nhập lại bằng email và mật khẩu.")
                                    FirebaseEmailAuth.sendVerificationEmail(user)
                                    verificationNotice = "Đã gửi lại email xác minh. Hãy kiểm tra cả thư rác."
                                } catch (e: Exception) {
                                    if (e is kotlinx.coroutines.CancellationException) throw e
                                    verificationError = if (e is IllegalStateException) e.message else accountActionError(e)
                                } finally {
                                    verificationRunning = false
                                }
                            }
                        }
                    ) {
                        Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Gửi lại email")
                    }
                    TextButton(
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        enabled = !verificationRunning,
                        onClick = { pendingVerificationEmail = null }
                    ) { Text("Đóng", color = TextMuted) }
                }
            }
        }
    }

    if (showOAuthSheet) {
        var isOAuthRunning by remember { mutableStateOf(false) }
        var oauthError by remember { mutableStateOf<String?>(null) }

        ModalBottomSheet(
            onDismissRequest = { if (!isOAuthRunning) showOAuthSheet = false },
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 22.dp).padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text("Đăng nhập bằng Google", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = TextDark)
                Text("Chọn tài khoản Google bạn muốn sử dụng.", fontSize = 12.sp, color = TextMuted)
                oauthError?.let { Text(it, fontSize = 12.sp, color = DangerFg) }
                Button(
                    onClick = {
                        isOAuthRunning = true
                        oauthError = null
                        scope.launch {
                            try {
                                val idToken = FirebaseGoogleSignIn.getFirebaseIdToken(context as Activity)
                                val res = ApiClient.getService(context).exchangeOAuthToken(
                                    OAuthTokenRequest(grantType = "firebase_google", googleIdToken = idToken)
                                )
                                val data = res.body()?.data
                                if (res.isSuccessful && res.body()?.success == true && data != null) {
                                    showOAuthSheet = false
                                    finalizeAuthenticatedSession(data)
                                } else {
                                    oauthError = if (res.code() == 409) "Email này đã có tài khoản. Hãy đăng nhập bằng email và mật khẩu."
                                    else "Không thể đăng nhập bằng Google. Vui lòng thử lại."
                                }
                            } catch (e: Exception) {
                                if (e is kotlinx.coroutines.CancellationException) throw e
                                oauthError = accountActionError(e)
                            } finally {
                                isOAuthRunning = false
                            }
                        }
                    },
                    enabled = !isOAuthRunning,
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    if (isOAuthRunning) CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp))
                    else Text("Chọn tài khoản Google")
                }
            }
        }
    }

}
