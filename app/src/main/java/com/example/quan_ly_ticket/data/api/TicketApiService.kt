package com.example.quan_ly_ticket.data.api

import com.example.quan_ly_ticket.data.model.*
import retrofit2.Call
import retrofit2.Response
import retrofit2.http.*

@Target(AnnotationTarget.FUNCTION)
@Retention(AnnotationRetention.RUNTIME)
internal annotation class SecurityAction(val name: String)

interface TicketApiService {

    // --- Authentication, CAPTCHA, Firebase Google Sign-In & Account Management ---
    @GET("api/auth/captcha")
    suspend fun getCaptcha(): Response<ApiResponse<CaptchaChallengeData>>

    @SecurityAction("account_register")
    @POST("api/auth/register")
    suspend fun register(@Body request: RegisterRequest): Response<ApiResponse<RegisterData>>

    @SecurityAction("login")
    @POST("api/auth/login")
    suspend fun login(@Body request: LoginRequest): Response<ApiResponse<LoginData>>

    @SecurityAction("oauth2_token_exchange")
    @POST("api/auth/oauth/token")
    suspend fun exchangeOAuthToken(@Body request: OAuthTokenRequest): Response<ApiResponse<LoginData>>

    @SecurityAction("token_refresh")
    @POST("api/auth/refresh")
    suspend fun refreshToken(@Body request: RefreshTokenRequest): Response<ApiResponse<RefreshTokenData>>

    @POST("api/auth/refresh")
    fun refreshTokenSync(@Body request: RefreshTokenRequest): Call<ApiResponse<RefreshTokenData>>

    @SecurityAction("logout")
    @POST("api/auth/logout")
    suspend fun logout(@Body request: LogoutRequest): Response<ApiResponse<Any>>

    @SecurityAction("device_bind")
    @POST("api/auth/bind-device")
    suspend fun bindDevice(@Body request: BindDeviceRequest): Response<ApiResponse<Any>>

    @SecurityAction("profile_read")
    @GET("api/auth/profile")
    suspend fun getProfile(): Response<ApiResponse<User>>

    @SecurityAction("profile_update")
    @PUT("api/auth/profile")
    suspend fun updateProfile(@Body request: UpdateProfileRequest): Response<ApiResponse<Any>>

    @SecurityAction("password_change")
    @POST("api/auth/change-password")
    suspend fun changePassword(@Body request: ChangePasswordRequest): Response<ApiResponse<Any>>

    @SecurityAction("accounts_list")
    @GET("api/auth/accounts")
    suspend fun getManagedAccounts(@Query("role") role: String = "ALL"): Response<ApiResponse<AccountsListData>>

    @SecurityAction("staff_create")
    @POST("api/auth/staff")
    suspend fun createStaffAccount(@Body request: CreateStaffRequest): Response<ApiResponse<Any>>

    @SecurityAction("account_status_update")
    @PUT("api/auth/accounts/{id}/status")
    suspend fun updateAccountStatus(
        @Path("id") userId: String,
        @Body request: UpdateAccountStatusRequest
    ): Response<ApiResponse<Any>>

    // --- Events ---
    @GET("api/events")
    suspend fun getEvents(): Response<ApiResponse<List<Event>>>

    @GET("api/events/{id}/booking-context")
    suspend fun getEventBookingContext(@Path("id") eventId: String): Response<ApiResponse<BookingContextData>>

    // --- Virtual Waiting Room / Queue ---
    @SecurityAction("queue_join")
    @POST("api/queue/join")
    suspend fun joinQueue(@Body request: JoinQueueRequest): Response<ApiResponse<QueueData>>

    @GET("api/queue/status/{queueId}")
    suspend fun getQueueStatus(@Path("queueId") queueId: String): Response<ApiResponse<QueueData>>

    @SecurityAction("queue_leave")
    @POST("api/queue/leave")
    suspend fun leaveQueue(@Body request: LeaveQueueRequest): Response<ApiResponse<Any>>

    // --- Tickets ---
    @SecurityAction("ticket_buy")
    @POST("api/tickets/buy")
    suspend fun buyTicket(@Body request: BuyTicketRequest): Response<ApiResponse<Ticket>>

    @GET("api/tickets/my-tickets")
    suspend fun getMyTickets(): Response<ApiResponse<List<Ticket>>>

    @SecurityAction("ticket_qr_read")
    @GET("api/tickets/{id}/dynamic-qr")
    suspend fun getDynamicQr(@Path("id") ticketId: String): Response<ApiResponse<DynamicQrData>>

    @SecurityAction("transfer_recipient_verify")
    @POST("api/tickets/verify-recipient")
    suspend fun verifyRecipient(@Body request: VerifyRecipientRequest): Response<ApiResponse<RecipientVerifyData>>

    @SecurityAction("ticket_transfer")
    @POST("api/tickets/transfer")
    suspend fun transferTicket(@Body request: TransferTicketRequest): Response<ApiResponse<Any>>

    @SecurityAction("ticket_provenance_read")
    @GET("api/tickets/{id}/provenance")
    suspend fun getTicketProvenance(@Path("id") ticketId: String): Response<ApiResponse<TicketProvenanceData>>

    // --- Payment & VietQR ---
    @SecurityAction("booking_create")
    @POST("api/payment/create-vietqr")
    suspend fun createPaymentOrder(@Body request: CreateOrderRequest): Response<ApiResponse<CreateOrderData>>

    @SecurityAction("order_history_read")
    @GET("api/payment/my-orders")
    suspend fun getMyOrders(): Response<ApiResponse<List<OrderHistoryItem>>>

    @GET("api/payment/order/{orderId}")
    suspend fun getOrderStatus(@Path("orderId") orderId: String): Response<ApiResponse<OrderStatusData>>

    @SecurityAction("payment_simulation")
    @POST("api/payment/simulate-transfer")
    suspend fun simulatePayment(@Body request: SimulatePaymentRequest): Response<ApiResponse<Ticket>>

    @SecurityAction("payment_simulation_signed")
    @POST("api/payment/simulate-signed-webhook")
    suspend fun simulateSignedWebhook(@Body request: SignedWebhookSimRequest): Response<ApiResponse<SignedWebhookSimData>>

    @SecurityAction("payment_sepay_verify")
    @POST("api/payment/verify-sepay")
    suspend fun verifySepayTransaction(@Body request: VerifySepayRequest): Response<ApiResponse<VerifySepayData>>

    @SecurityAction("payment_reconciliation_read")
    @GET("api/payment/reconciliation")
    suspend fun getPaymentReconciliation(): Response<ApiResponse<ReconciliationReportData>>

    @SecurityAction("payment_reconciliation_run")
    @POST("api/payment/reconciliation/run")
    suspend fun runPaymentReconciliation(@Body request: RunReconciliationRequest = RunReconciliationRequest()): Response<ApiResponse<ReconciliationReportData>>

    // --- User Notifications ---
    @GET("api/notifications")
    suspend fun getNotifications(): Response<ApiResponse<NotificationsResponseData>>

    @POST("api/notifications/{id}/read")
    suspend fun markNotificationRead(@Path("id") notificationId: String): Response<ApiResponse<Any>>

    @POST("api/notifications/read-all")
    suspend fun markAllNotificationsRead(): Response<ApiResponse<Any>>

    // --- Staff Validation ---
    @SecurityAction("gate_qr_validate")
    @POST("api/validate/validate-qr")
    suspend fun validateQr(@Body request: ValidateQrRequest): Response<ApiResponse<ValidationResultData>>

    @SecurityAction("gate_nfc_challenge")
    @POST("api/validate/nfc-challenge")
    suspend fun getNfcChallenge(): Response<ApiResponse<NfcChallengeData>>

    @SecurityAction("gate_nfc_validate")
    @POST("api/validate/validate-nfc")
    suspend fun validateNfc(@Body request: ValidateNfcRequest): Response<ApiResponse<ValidationResultData>>

    @SecurityAction("gate_logs_read")
    @GET("api/validate/logs")
    suspend fun getValidationLogs(): Response<ApiResponse<ValidationLogsResponse>>

    // --- Organizer Management & SIEM ---
    @SecurityAction("organizer_dashboard_read")
    @GET("api/events/organizer/dashboard")
    suspend fun getOrganizerDashboard(): Response<ApiResponse<OrganizerDashboardData>>

    @SecurityAction("organizer_revenue_analytics_read")
    @GET("api/events/organizer/revenue-analytics")
    suspend fun getOrganizerRevenueAnalytics(
        @Query("year") year: Int? = null,
        @Query("month") month: Int? = null,
        @Query("location") location: String? = null
    ): Response<ApiResponse<OrganizerRevenueAnalyticsData>>

    @SecurityAction("audit_logs_read")
    @GET("api/events/organizer/audit-logs")
    suspend fun getSecurityAuditLogs(): Response<ApiResponse<List<SecurityAuditLogItem>>>

    @SecurityAction("event_create")
    @POST("api/events")
    suspend fun createEvent(@Body request: CreateEventRequest): Response<ApiResponse<Any>>

    @SecurityAction("event_status_update")
    @PUT("api/events/{id}/status")
    suspend fun updateEventStatus(
        @Path("id") eventId: String,
        @Body request: UpdateEventStatusRequest
    ): Response<ApiResponse<Any>>

    @SecurityAction("event_pricing_update")
    @PUT("api/events/{id}/pricing")
    suspend fun updateEventPricing(
        @Path("id") eventId: String,
        @Body request: UpdateEventPricingRequest
    ): Response<ApiResponse<Any>>

    @SecurityAction("ticket_revoke")
    @POST("api/tickets/{id}/revoke")
    suspend fun revokeTicket(
        @Path("id") ticketId: String,
        @Body request: RevokeTicketRequest
    ): Response<ApiResponse<Any>>

    // --- Cryptography Keys & TLS Pinning Info ---
    @SecurityAction("server_key_read")
    @GET("api/crypto/server-public-key")
    suspend fun getServerPublicKey(): Response<ApiResponse<ServerCryptoData>>

    @GET("api/crypto/tls-pin-info")
    suspend fun getTlsPinInfo(): Response<ApiResponse<TlsPinInfoData>>

    // --- Live Security Lab Remote Sync (Web Lab <-> Android App) ---
    @GET("api/lab/sync")
    suspend fun pollLabSync(
        @Query("deviceId") deviceId: String,
        @Query("deviceModel") deviceModel: String,
        @Query("currentEmail") currentEmail: String,
        @Query("currentRole") currentRole: String,
        @Query("currentScreen") currentScreen: String
    ): Response<ApiResponse<LabSyncStateData>>
}
