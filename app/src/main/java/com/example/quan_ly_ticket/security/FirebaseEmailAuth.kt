package com.example.quan_ly_ticket.security

import com.google.android.gms.tasks.Task
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthUserCollisionException
import com.google.firebase.auth.FirebaseUser
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

object FirebaseEmailAuth {
    data class EmailAccount(val user: FirebaseUser, val createdNew: Boolean)

    private val auth: FirebaseAuth get() = FirebaseAuth.getInstance()

    fun currentEmailUser(): FirebaseUser? = auth.currentUser?.takeIf { user ->
        user.providerData.any { it.providerId == "password" }
    }

    fun pendingEmail(): String? = currentEmailUser()?.takeIf { !it.isEmailVerified }?.email

    suspend fun createOrSignIn(email: String, password: String): EmailAccount {
        return try {
            EmailAccount(auth.createUserWithEmailAndPassword(email, password).awaitResult().user
                ?: error("Firebase không trả về tài khoản."), true)
        } catch (_: FirebaseAuthUserCollisionException) {
            EmailAccount(signIn(email, password), false)
        }
    }

    suspend fun signIn(email: String, password: String): FirebaseUser =
        auth.signInWithEmailAndPassword(email, password).awaitResult().user
            ?: error("Firebase không trả về tài khoản.")

    suspend fun verifiedIdToken(user: FirebaseUser): String? {
        user.reload().awaitResult()
        if (!user.isEmailVerified) return null
        return idToken(user)
    }

    suspend fun sendVerificationEmail(user: FirebaseUser) {
        auth.setLanguageCode("vi")
        user.sendEmailVerification().awaitResult()
    }

    suspend fun idToken(user: FirebaseUser): String =
        user.getIdToken(true).awaitResult().token ?: error("Không lấy được Firebase ID token.")

    suspend fun deleteNewAccount(user: FirebaseUser) {
        user.delete().awaitResult()
    }

    private suspend fun <T> Task<T>.awaitResult(): T = suspendCancellableCoroutine { continuation ->
        addOnCompleteListener { task ->
            if (!continuation.isActive) return@addOnCompleteListener
            if (task.isSuccessful) continuation.resume(task.result)
            else continuation.resumeWithException(task.exception ?: IllegalStateException("Firebase Authentication thất bại."))
        }
    }
}
