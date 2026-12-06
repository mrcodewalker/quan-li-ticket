package com.example.quan_ly_ticket.security

import android.util.Log
import com.example.quan_ly_ticket.BuildConfig

/**
 * Centralized debug-only Logcat telemetry for cryptographic, vault, RASP, and auth events.
 * Filter in Android Studio Logcat with tag: SecureTicketSec
 */
object SecurityDebugLog {
    private const val TAG = "SecureTicketSec"

    internal fun action(
        role: String?,
        action: String,
        outcome: String,
        failed: Boolean = false,
        httpCode: Int? = null,
        transport: String? = null
    ) {
        if (!BuildConfig.DEBUG) return
        val roleName = when (val normalized = role?.uppercase()) {
            "CUSTOMER", "STAFF", "ORGANIZER", "ADMIN" -> normalized
            null -> "GUEST"
            else -> "UNKNOWN"
        }
        val status = httpCode?.let { " http=$it" }.orEmpty()
        val connection = transport?.let { " transport=$it" }.orEmpty()
        val message = "role=$roleName action=$action outcome=$outcome$status$connection"
        if (failed) w("Security-Action", message) else d("Security-Action", message)
    }

    internal fun http(role: String?, action: String, code: Int, transport: String) {
        val outcome = when (code) {
            in 200..299 -> "http_success"
            401 -> "unauthenticated"
            403 -> "denied"
            409 -> "conflict"
            423 -> "locked"
            429 -> "rate_limited"
            in 500..599 -> "server_error"
            else -> "http_rejected"
        }
        this.action(role, action, outcome, failed = code !in 200..299, httpCode = code, transport = transport)
    }

    internal fun crypto(
        action: String,
        algorithm: String,
        outcome: String,
        details: String = "",
        failed: Boolean = false
    ) {
        val message = "action=$action algorithm=$algorithm outcome=$outcome"
        val entry = if (details.isBlank()) message else "$message $details"
        if (failed) w("Crypto-Action", entry) else d("Crypto-Action", entry)
    }

    fun d(category: String, message: String) {
        if (BuildConfig.DEBUG) {
            Log.d(TAG, "[$category] $message")
        }
    }

    fun w(category: String, message: String) {
        if (BuildConfig.DEBUG) {
            Log.w(TAG, "[$category] $message")
        }
    }
}
