package com.example.quan_ly_ticket.data.api

import android.content.Context
import com.example.quan_ly_ticket.BuildConfig
import com.example.quan_ly_ticket.data.local.SecurePreferences
import okhttp3.CertificatePinner
import okhttp3.OkHttpClient
import com.example.quan_ly_ticket.security.SecurityDebugLog
import retrofit2.Invocation
import java.io.IOException
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

object ApiClient {
    // URL Backend chạy 24/7 trên VPS Ubuntu (chạy được trên cả máy thật 4G/Wifi lẫn giả lập Emulator)
    var baseUrl: String = "http://42.96.5.186:5000/"

    // Phase 3 (FR-18): Certificate Pinning chống nghe lén SSL MITM (Burp Suite / Mitmproxy)
    // Ghim 2 mã băm SPKI SHA-256 (Primary Server Cert + Backup Let's Encrypt ISRG Root X1)
    var enableCertificatePinning: Boolean = !BuildConfig.DEBUG
    private val certificatePinner = CertificatePinner.Builder()
        .add("api.secureticket.vn", "sha256/47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=")
        .add("api.secureticket.vn", "sha256/C5+lpZ7tcVwmwQIMcRtPbsQtWLABXhQzejna0wHFr8M=")
        .build()

    private var retrofit: Retrofit? = null
    private var apiService: TicketApiService? = null

    fun getService(context: Context): TicketApiService {
        if (apiService != null) return apiService!!

        val appContext = context.applicationContext
        val securePrefs = SecurePreferences(appContext)
        val apkSigDigest = com.example.quan_ly_ticket.security.SecurityCheck
            .getApkSignatureSha256(appContext)
            .replace(":", "")
            .take(16)

        val clientBuilder = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .addInterceptor { chain ->
                val nonce = java.util.UUID.randomUUID().toString().replace("-", "")
                val ts = (System.currentTimeMillis() / 1000L).toString()
                val requestBuilder = chain.request().newBuilder()
                    .header("X-Client-Platform", "Android-Native")
                    .header("X-Request-Timestamp", ts)
                    .header("X-Request-Nonce", nonce)
                    .header("X-Device-Integrity", apkSigDigest)
                val token = securePrefs.getAccessToken()
                if (!token.isNullOrEmpty()) {
                    requestBuilder.header("Authorization", "Bearer $token")
                }
                val req = requestBuilder.build()
                val action = if (BuildConfig.DEBUG) {
                    req.tag(Invocation::class.java)?.method()?.getAnnotation(SecurityAction::class.java)?.name
                } else {
                    null
                }
                val role = if (action != null && !token.isNullOrEmpty()) securePrefs.getUserRole() else null
                val response = try {
                    chain.proceed(req)
                } catch (error: IOException) {
                    if (action != null) {
                        val cancelled = chain.call().isCanceled()
                        val outcome = if (cancelled) "cancelled" else "transport_error"
                        SecurityDebugLog.action(role, action, outcome, failed = !cancelled)
                    }
                    throw error
                }
                if (action != null) {
                    val transport = response.handshake?.let {
                        "${it.tlsVersion.javaName} cipher_suite=${it.cipherSuite.javaName}"
                    } ?: "http"
                    SecurityDebugLog.http(role, action, response.code, transport)
                }
                // Anti-Time-Cheat: Đồng bộ kiểm tra độ lệch đồng hồ với Server Date Header
                response.headers.getDate("Date")?.let { serverDate ->
                    com.example.quan_ly_ticket.security.SecurityCheck.recordServerTimeDrift(serverDate.time)
                }
                response
            }
            .authenticator(TokenAuthenticator(appContext) { baseUrl })

        if (enableCertificatePinning && baseUrl.startsWith("https://")) {
            clientBuilder.certificatePinner(certificatePinner)
        }

        val okHttpClient = clientBuilder.build()

        val instance = Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(okHttpClient)
            .addConverterFactory(GsonConverterFactory.create())
            .build()

        retrofit = instance
        apiService = instance.create(TicketApiService::class.java)
        return apiService!!
    }

    fun updateBaseUrl(newUrl: String, context: Context) {
        baseUrl = if (newUrl.endsWith("/")) newUrl else "$newUrl/"
        retrofit = null
        apiService = null
        getService(context)
    }
}
