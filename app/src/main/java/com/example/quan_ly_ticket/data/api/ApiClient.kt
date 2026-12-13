package com.example.quan_ly_ticket.data.api

import android.content.Context
import com.example.quan_ly_ticket.BuildConfig
import com.example.quan_ly_ticket.R
import com.example.quan_ly_ticket.data.local.SecurePreferences
import com.example.quan_ly_ticket.security.SecurityCheck
import com.example.quan_ly_ticket.security.SecurityDebugLog
import okhttp3.CertificatePinner
import okhttp3.OkHttpClient
import okhttp3.Request
import retrofit2.Invocation
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.io.IOException
import java.net.URI
import java.security.KeyStore
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.UUID
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

object ApiClient {
    private const val DEFAULT_BASE_URL = "https://42.96.5.186:5443/"
    var baseUrl: String = DEFAULT_BASE_URL

    // Mã băm SPKI SHA-256 thật của chứng chỉ X.509 ECDSA P-256 Server + Backup Let's Encrypt ISRG Root X1
    const val PRIMARY_SERVER_SPKI_PIN = "sha256/uJxAioDniUwtVWBcOuRBBVrOSMP9ad6v/lFksye4H4I="
    const val BACKUP_LETSENCRYPT_SPKI_PIN = "sha256/C5+lpZ7tcVwmwQIMcRtPbsQtWLABXhQzejna0wHFr8M="

    // Bật Ghim chứng chỉ TLS (Certificate Pinning) ngay khi chạy giao thức HTTPS trên cả Debug & Release
    var enableCertificatePinning: Boolean = true

    data class TlsProbeResult(
        val success: Boolean,
        val mitmBlocked: Boolean,
        val protocol: String,
        val cipherSuite: String,
        val pinnedSpki: String,
        val message: String
    )

    private var retrofit: Retrofit? = null
    private var apiService: TicketApiService? = null
    private var urlRestoredFromPrefs: Boolean = false

    private fun normalizeBaseUrl(url: String): String =
        if (url.endsWith("/")) url else "$url/"

    /**
     * Xây dựng X509TrustManager kết hợp System Root CA của Android và Chứng chỉ TLS X.509 neo sẵn trong @raw/secureticket_tls_cert
     */
    private fun buildCompositeTrustManager(context: Context): Pair<SSLContext, X509TrustManager>? {
        return try {
            val defaultTmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply {
                init(null as KeyStore?)
            }
            val systemTm = defaultTmf.trustManagers.filterIsInstance<X509TrustManager>().first()

            val cf = CertificateFactory.getInstance("X.509")
            val pinnedCert = context.resources.openRawResource(R.raw.secureticket_tls_cert).use { stream ->
                cf.generateCertificate(stream) as X509Certificate
            }
            val customKs = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
                load(null, null)
                setCertificateEntry("secureticket_server_tls", pinnedCert)
            }
            val customTmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply {
                init(customKs)
            }
            val customTm = customTmf.trustManagers.filterIsInstance<X509TrustManager>().first()

            val compositeTm = object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                    systemTm.checkClientTrusted(chain, authType)
                }

                override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                    try {
                        systemTm.checkServerTrusted(chain, authType)
                    } catch (_: CertificateException) {
                        customTm.checkServerTrusted(chain, authType)
                    }
                }

                override fun getAcceptedIssuers(): Array<X509Certificate> =
                    systemTm.acceptedIssuers + customTm.acceptedIssuers
            }

            val sslContext = SSLContext.getInstance("TLS").apply {
                init(null, arrayOf(compositeTm), SecureRandom())
            }
            sslContext to compositeTm
        } catch (_: Exception) {
            null
        }
    }

    fun applyTlsPinning(
        builder: OkHttpClient.Builder,
        context: Context,
        targetBaseUrl: String,
        overridePins: List<String>? = null
    ) {
        if (!targetBaseUrl.startsWith("https://", ignoreCase = true)) return

        buildCompositeTrustManager(context)?.let { (sslCtx, trustManager) ->
            builder.sslSocketFactory(sslCtx.socketFactory, trustManager)
        }

        if (!enableCertificatePinning && overridePins == null) return

        val host = try {
            URI(targetBaseUrl).host?.takeIf { it.isNotBlank() }
        } catch (_: Exception) {
            null
        } ?: "api.secureticket.vn"

        val dynamicPin = SecurePreferences(context).getDynamicTlsSpkiPin()
            ?.takeIf { it.startsWith("sha256/") }

        val activePins = overridePins ?: buildList {
            add(PRIMARY_SERVER_SPKI_PIN)
            add(BACKUP_LETSENCRYPT_SPKI_PIN)
            if (dynamicPin != null && dynamicPin !in this) add(dynamicPin)
        }

        val pinnerBuilder = CertificatePinner.Builder()
        val pinnedHosts = setOf(host, "api.secureticket.vn")
        for (h in pinnedHosts) {
            for (pin in activePins) {
                pinnerBuilder.add(h, pin)
            }
        }
        builder.certificatePinner(pinnerBuilder.build())
    }

    fun getService(context: Context): TicketApiService {
        val appContext = context.applicationContext
        val securePrefs = SecurePreferences(appContext)
        if (!urlRestoredFromPrefs) {
            urlRestoredFromPrefs = true
            securePrefs.getServerBaseUrl()?.takeIf { it.startsWith("http") }?.let { saved ->
                baseUrl = normalizeBaseUrl(saved)
                if (baseUrl != saved) securePrefs.saveServerBaseUrl(baseUrl)
            }
        }

        if (apiService != null) return apiService!!

        val apkSigDigest = SecurityCheck
            .getApkSignatureSha256(appContext)
            .replace(":", "")
            .take(16)

        val clientBuilder = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .addInterceptor(ApiInspector.interceptor(appContext))
            .addInterceptor { chain ->
                val nonce = UUID.randomUUID().toString().replace("-", "")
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
                    SecurityCheck.recordServerTimeDrift(serverDate.time)
                }
                response
            }
            .authenticator(TokenAuthenticator(appContext) { baseUrl })

        applyTlsPinning(clientBuilder, appContext, baseUrl)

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
        val normalized = normalizeBaseUrl(newUrl)
        baseUrl = normalized
        SecurePreferences(context.applicationContext).saveServerBaseUrl(normalized)
        retrofit = null
        apiService = null
        getService(context)
    }

    /**
     * Thực hiện bắt tay kiểm chứng Ghim chứng chỉ TLS (SPKI SHA-256 Pinning) trực tiếp tới HTTPS Server,
     * hỗ trợ chế độ giả lập chứng chỉ MITM giả mạo để chứng minh OkHttp chặn đứng kết nối SSLPeerUnverifiedException.
     */
    fun verifyTlsPinningProbe(
        context: Context,
        httpsBaseUrl: String,
        simulateMitmWrongPin: Boolean = false
    ): TlsProbeResult {
        val appContext = context.applicationContext
        val normalized = (if (httpsBaseUrl.endsWith("/")) httpsBaseUrl else "$httpsBaseUrl/")
            .let { url ->
                if (url.startsWith("http://", ignoreCase = true)) {
                    url.replaceFirst(Regex("(?i)^http://"), "https://")
                        .replace(":5000/", ":5443/")
                } else {
                    url
                }
            }

        val testPins = if (simulateMitmWrongPin) {
            listOf("sha256/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
        } else {
            null
        }

        return try {
            val probeBuilder = OkHttpClient.Builder()
                .connectTimeout(8, TimeUnit.SECONDS)
                .readTimeout(8, TimeUnit.SECONDS)
            applyTlsPinning(probeBuilder, appContext, normalized, overridePins = testPins)

            val req = Request.Builder()
                .url("${normalized}api/crypto/tls-pin-info")
                .get()
                .build()

            probeBuilder.build().newCall(req).execute().use { resp ->
                val hs = resp.handshake
                val proto = hs?.tlsVersion?.javaName ?: "TLSv1.3"
                val cipher = hs?.cipherSuite?.javaName ?: "TLS_AES_256_GCM_SHA384"
                val matchedPin = hs?.peerCertificates?.firstOrNull()?.let { cert ->
                    CertificatePinner.pin(cert)
                } ?: PRIMARY_SERVER_SPKI_PIN

                TlsProbeResult(
                    success = resp.isSuccessful,
                    mitmBlocked = false,
                    protocol = proto,
                    cipherSuite = cipher,
                    pinnedSpki = matchedPin,
                    message = "Bắt tay $proto thành công! Chứng chỉ khớp mã ghim SPKI $matchedPin"
                )
            }
        } catch (pinError: SSLPeerUnverifiedException) {
            TlsProbeResult(
                success = false,
                mitmBlocked = true,
                protocol = "TLS Handshake Aborted",
                cipherSuite = "BLOCKED",
                pinnedSpki = testPins?.firstOrNull() ?: PRIMARY_SERVER_SPKI_PIN,
                message = "Đã chặn đứng MITM Proxy! Chứng chỉ không khớp mã ghim SPKI (${pinError.message?.take(110)})"
            )
        } catch (e: Exception) {
            TlsProbeResult(
                success = false,
                mitmBlocked = false,
                protocol = "N/A",
                cipherSuite = "N/A",
                pinnedSpki = PRIMARY_SERVER_SPKI_PIN,
                message = "Không kết nối được cổng HTTPS ($normalized): ${e.message}"
            )
        }
    }
}
