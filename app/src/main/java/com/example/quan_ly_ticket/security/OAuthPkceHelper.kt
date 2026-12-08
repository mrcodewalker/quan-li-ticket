package com.example.quan_ly_ticket.security

import android.net.Uri
import android.util.Base64
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Triển khai chuẩn OAuth 2.0 Authorization Code Flow với PKCE S256 cho Native App (RFC 6749, RFC 7636 & RFC 8252):
 * 1. Sinh `code_verifier` ngẫu nhiên mật mã 32 bytes (Base64URL không padding).
 * 2. Tính `code_challenge = BASE64URL(SHA-256(code_verifier))` (`code_challenge_method = S256`).
 * 3. Sinh tham số `state` ngẫu nhiên 16 bytes chống tấn công CSRF trên Redirect URI `secureticket://oauth2redirect`.
 */
object OAuthPkceHelper {
    const val CLIENT_ID = "secureticket-android"
    const val REDIRECT_URI = "secureticket://oauth2redirect"
    const val SCOPE = "openid profile email"

    data class PkceSession(
        val codeVerifier: String,
        val codeChallenge: String,
        val codeChallengeMethod: String = "S256",
        val state: String,
        val createdAtMillis: Long = System.currentTimeMillis()
    )

    @Volatile
    private var activeSession: PkceSession? = null

    private val secureRandom = SecureRandom()

    fun startNewPkceSession(): PkceSession {
        val verifierBytes = ByteArray(32)
        secureRandom.nextBytes(verifierBytes)
        val codeVerifier = Base64.encodeToString(
            verifierBytes,
            Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        )

        val digest = MessageDigest.getInstance("SHA-256")
            .digest(codeVerifier.toByteArray(Charsets.US_ASCII))
        val codeChallenge = Base64.encodeToString(
            digest,
            Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        )

        val stateBytes = ByteArray(16)
        secureRandom.nextBytes(stateBytes)
        val state = stateBytes.joinToString("") { "%02x".format(it) }

        return PkceSession(
            codeVerifier = codeVerifier,
            codeChallenge = codeChallenge,
            state = state
        ).also { activeSession = it }
    }

    fun buildBrowserAuthorizeUri(baseUrl: String, loginHint: String = "customer@secureticket.com"): Uri {
        val session = startNewPkceSession()
        val normalizedBase = if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/"
        return Uri.parse("${normalizedBase}api/auth/oauth/authorize").buildUpon()
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("client_id", CLIENT_ID)
            .appendQueryParameter("redirect_uri", REDIRECT_URI)
            .appendQueryParameter("scope", SCOPE)
            .appendQueryParameter("state", session.state)
            .appendQueryParameter("code_challenge", session.codeChallenge)
            .appendQueryParameter("code_challenge_method", session.codeChallengeMethod)
            .appendQueryParameter("login_hint", loginHint)
            .build()
    }

    /**
     * Xác thực tham số `state` khi nhận callback từ `secureticket://oauth2redirect?code=...&state=...`
     * và trả về cặp `(authorizationCode, codeVerifier)` để đổi lấy JWT Token.
     */
    fun consumeCallback(code: String?, returnedState: String?): Pair<String, String>? {
        val session = activeSession ?: return null
        activeSession = null
        if (code.isNullOrBlank() || returnedState.isNullOrBlank()) return null
        if (System.currentTimeMillis() - session.createdAtMillis > 5 * 60 * 1000L) return null
        if (session.state != returnedState) return null
        return code to session.codeVerifier
    }
}
