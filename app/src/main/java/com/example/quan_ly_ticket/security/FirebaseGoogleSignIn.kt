package com.example.quan_ly_ticket.security

import android.app.Activity
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

object FirebaseGoogleSignIn {
    suspend fun getFirebaseIdToken(activity: Activity): String {
        val resourceId = activity.resources.getIdentifier("default_web_client_id", "string", activity.packageName)
        if (resourceId == 0) {
            throw IllegalStateException("Thiếu OAuth Web client trong google-services.json. Hãy bật Google Sign-In trên Firebase Console và tải lại file cấu hình.")
        }
        val webClientId = activity.getString(resourceId)
        val option = GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(webClientId)
            .build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        val credential = CredentialManager.create(activity).getCredential(activity, request).credential
        if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            throw IllegalStateException("Không nhận được tài khoản Google hợp lệ.")
        }
        val googleIdToken = GoogleIdTokenCredential.createFrom(credential.data).idToken
        val firebaseCredential = GoogleAuthProvider.getCredential(googleIdToken, null)
        val authResult = suspendCancellableCoroutine { continuation ->
            FirebaseAuth.getInstance().signInWithCredential(firebaseCredential).addOnCompleteListener { task ->
                if (!continuation.isActive) return@addOnCompleteListener
                if (task.isSuccessful) continuation.resume(task.result)
                else continuation.resumeWithException(task.exception ?: IllegalStateException("Firebase Authentication thất bại."))
            }
        }
        val user = authResult.user ?: throw IllegalStateException("Firebase không trả về tài khoản người dùng.")
        return suspendCancellableCoroutine { continuation ->
            user.getIdToken(true).addOnCompleteListener { task ->
                if (!continuation.isActive) return@addOnCompleteListener
                val token = task.result?.token
                if (task.isSuccessful && token != null) continuation.resume(token)
                else continuation.resumeWithException(task.exception ?: IllegalStateException("Không lấy được Firebase ID token."))
            }
        }
    }
}
