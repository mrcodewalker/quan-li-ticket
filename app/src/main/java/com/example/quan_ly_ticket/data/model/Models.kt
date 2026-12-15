package com.example.quan_ly_ticket.data.model

import com.google.gson.annotations.SerializedName

// --- Generic API Wrapper ---
data class ApiResponse<T>(
    @SerializedName("success") val success: Boolean,
    @SerializedName("message") val message: String? = null,
    @SerializedName("error") val error: String? = null,
    @SerializedName("errorCode") val errorCode: String? = null,
    @SerializedName("requireCaptcha") val requireCaptcha: Boolean? = null,
    @SerializedName("result") val result: String? = null,
    @SerializedName("data") val data: T? = null,
    @SerializedName("checks") val checks: QrValidationChecks? = null
)

data class QrValidationChecks(
    @SerializedName("json_structure") val jsonStructure: String? = null,
    @SerializedName("server_signature") val serverSignature: String? = null,
    @SerializedName("totp") val totp: String? = null,
    @SerializedName("anti_replay") val antiReplay: String? = null
)

// --- Auth & Dual-Token Models ---
data class User(
    @SerializedName("id") val id: String,
    @SerializedName("email") val email: String,
    @SerializedName(value = "fullName", alternate = ["full_name"]) val fullName: String,
    @SerializedName("phone") val phone: String? = null,
    @SerializedName("role") val role: String,
    @SerializedName("isDeviceBound") val isDeviceBound: Boolean = false,
    @SerializedName(value = "oauthProvider", alternate = ["oauth_provider"]) val oauthProvider: String? = null
)

data class LoginRequest(
    @SerializedName("email") val email: String,
    @SerializedName("password") val password: String,
    @SerializedName("captchaId") val captchaId: String? = null,
    @SerializedName("captchaAnswer") val captchaAnswer: String? = null
)

data class LoginData(
    @SerializedName("accessToken") val accessToken: String,
    @SerializedName("refreshToken") val refreshToken: String,
    @SerializedName("idToken") val idToken: String? = null,
    @SerializedName("expiresIn") val expiresIn: Int = 900,
    @SerializedName("user") val user: User
)

data class RefreshTokenRequest(
    @SerializedName("refreshToken") val refreshToken: String
)

data class RefreshTokenData(
    @SerializedName("accessToken") val accessToken: String,
    @SerializedName("refreshToken") val refreshToken: String,
    @SerializedName("expiresIn") val expiresIn: Int = 900
)

data class LogoutRequest(
    @SerializedName("refreshToken") val refreshToken: String?
)

data class RegisterRequest(
    @SerializedName("email") val email: String,
    @SerializedName("firebaseIdToken") val firebaseIdToken: String,
    @SerializedName("fullName") val fullName: String,
    @SerializedName("phone") val phone: String? = null,
    @SerializedName("captchaId") val captchaId: String,
    @SerializedName("captchaAnswer") val captchaAnswer: String
)

data class RegisterData(
    @SerializedName("userId") val userId: String,
    @SerializedName("email") val email: String,
    @SerializedName("emailVerified") val emailVerified: Boolean
)

data class CaptchaChallengeData(
    @SerializedName("captchaId") val captchaId: String,
    @SerializedName("imageBase64") val imageBase64: String,
    @SerializedName("mimeType") val mimeType: String = "image/png",
    @SerializedName("expiresInSeconds") val expiresInSeconds: Int = 120
)

data class OAuthTokenRequest(
    @SerializedName("grantType") val grantType: String = "firebase_google",
    @SerializedName("googleIdToken") val googleIdToken: String? = null,
    @SerializedName("firebaseIdToken") val firebaseIdToken: String? = null
)

data class UpdateProfileRequest(
    @SerializedName("fullName") val fullName: String,
    @SerializedName("phone") val phone: String? = null
)

data class ChangePasswordRequest(
    @SerializedName("currentPassword") val currentPassword: String,
    @SerializedName("newPassword") val newPassword: String
)

data class BindDeviceRequest(
    @SerializedName("devicePublicKey") val devicePublicKey: String
)

// --- Event Models ---
data class Event(
    @SerializedName("id") val id: String,
    @SerializedName("title") val title: String,
    @SerializedName("description") val description: String?,
    @SerializedName("location") val location: String,
    @SerializedName("start_time") val startTime: String,
    @SerializedName("end_time") val endTime: String,
    @SerializedName("total_tickets") val totalTickets: Int,
    @SerializedName("available_tickets") val availableTickets: Int,
    @SerializedName("ticket_price") val ticketPrice: Double,
    @SerializedName("zone_prices") val zonePrices: Map<String, Double>? = null,
    @SerializedName("status") val status: String
)

// --- Ticket Models ---
data class Ticket(
    @SerializedName(value = "id", alternate = ["ticketId", "ticket_id"]) val id: String = "",
    @SerializedName(value = "ticket_code", alternate = ["ticketCode"]) val ticketCode: String = "",
    @SerializedName(value = "event_id", alternate = ["eventId"]) val eventId: String? = null,
    @SerializedName(value = "event_title", alternate = ["eventTitle"]) val eventTitle: String? = null,
    @SerializedName(value = "event_location", alternate = ["eventLocation", "location"]) val eventLocation: String? = null,
    @SerializedName(value = "event_start_time", alternate = ["eventStartTime", "startTime"]) val eventStartTime: String? = null,
    @SerializedName(value = "current_owner_id", alternate = ["currentOwnerId", "ownerId"]) val currentOwnerId: String? = null,
    @SerializedName(value = "status", alternate = ["ticketStatus"]) val status: String? = "ACTIVE",
    @SerializedName(value = "issued_at", alternate = ["issuedAt"]) val issuedAt: String? = null,
    @SerializedName(value = "issued_timestamp", alternate = ["issuedTimestamp"]) val issuedTimestamp: Long? = null,
    @SerializedName(value = "server_signature", alternate = ["serverSignature"]) val serverSignature: String = "",
    @SerializedName(value = "nonce") val nonce: String = "",
    @SerializedName(value = "qr_secret_seed", alternate = ["qrSecretSeed"]) val qrSecretSeed: String? = null,
    @SerializedName(value = "device_bound_public_key", alternate = ["deviceBoundPublicKey"]) val deviceBoundPublicKey: String? = null,
    @SerializedName(value = "ticket_price", alternate = ["ticketPrice"]) val ticketPrice: Double? = null,
    @SerializedName(value = "transfer_count", alternate = ["transferCount"]) val transferCount: Int? = 0,
    @SerializedName(value = "seat_zone", alternate = ["seatZone"]) val seatZone: String? = null,
    @SerializedName(value = "seat_number", alternate = ["seatNumber"]) val seatNumber: String? = null,
    @SerializedName(value = "event_end_time", alternate = ["eventEndTime", "endTime"]) val eventEndTime: String? = null
)

// --- Anti-scam: xác minh người nhận trước khi chuyển nhượng ---
data class VerifyRecipientRequest(
    @SerializedName("recipientEmail") val recipientEmail: String,
    @SerializedName("ticketId") val ticketId: String? = null
)

data class RecipientVerifyData(
    @SerializedName("recipientId") val recipientId: String,
    @SerializedName("email") val email: String,
    @SerializedName("fullName") val fullName: String,
    @SerializedName("phoneMasked") val phoneMasked: String?,
    @SerializedName("isDeviceBound") val isDeviceBound: Boolean = false,
    @SerializedName("kycVerified") val kycVerified: Boolean = false,
    @SerializedName("transferCount") val transferCount: Int = 0,
    @SerializedName("maxTransfers") val maxTransfers: Int = 2,
    @SerializedName("canTransfer") val canTransfer: Boolean = true
)

data class BuyTicketRequest(
    @SerializedName("eventId") val eventId: String,
    @SerializedName("passToken") val passToken: String? = null,
    @SerializedName("clientNonce") val clientNonce: String? = null,
    @SerializedName("timestamp") val timestamp: Long? = null,
    @SerializedName("deviceSignature") val deviceSignature: String? = null
)

// --- Queue / Virtual Waiting Room Models ---
data class JoinQueueRequest(
    @SerializedName("eventId") val eventId: String
)

data class LeaveQueueRequest(
    @SerializedName("queueId") val queueId: String
)

data class QueueData(
    @SerializedName("queueId") val queueId: String,
    @SerializedName("status") val status: String,
    @SerializedName("passToken") val passToken: String? = null,
    @SerializedName("queueNumber") val queueNumber: Int? = null,
    @SerializedName("usersAhead") val usersAhead: Int? = null,
    @SerializedName("estimatedWaitSeconds") val estimatedWaitSeconds: Int? = null,
    @SerializedName("expiresInSeconds") val expiresInSeconds: Int? = null
)

data class DynamicQrData(
    @SerializedName("ticketId") val ticketId: String,
    @SerializedName("timeSlice") val timeSlice: Long,
    @SerializedName("totpToken") val totpToken: String,
    @SerializedName("expiresInSeconds") val expiresInSeconds: Int,
    @SerializedName("qrString") val qrString: String
)

data class TransferTicketRequest(
    @SerializedName("ticketId") val ticketId: String,
    @SerializedName("recipientEmail") val recipientEmail: String,
    @SerializedName("clientNonce") val clientNonce: String? = null,
    @SerializedName("timestamp") val timestamp: Long? = null,
    @SerializedName("deviceSignature") val deviceSignature: String? = null
)

// --- Validation Models ---
data class ValidateQrRequest(
    @SerializedName("qrString") val qrString: String
)

// --- Payment & VietQR Models ---
data class CreateOrderRequest(
    @SerializedName("eventId") val eventId: String,
    @SerializedName("passToken") val passToken: String? = null,
    @SerializedName("clientNonce") val clientNonce: String? = null,
    @SerializedName("timestamp") val timestamp: Long? = null,
    @SerializedName("deviceSignature") val deviceSignature: String? = null,
    @SerializedName("seatZone") val seatZone: String? = null,
    @SerializedName("seatNumber") val seatNumber: String? = null,
    @SerializedName("idempotencyKey") val idempotencyKey: String? = null,
    @SerializedName("captchaId") val captchaId: String? = null,
    @SerializedName("captchaAnswer") val captchaAnswer: String? = null
)

data class CreateOrderData(
    @SerializedName("orderId") val orderId: String,
    @SerializedName("orderCode") val orderCode: String,
    @SerializedName("eventId") val eventId: String,
    @SerializedName("eventTitle") val eventTitle: String,
    @SerializedName("amount") val amount: Double,
    @SerializedName("seatZone") val seatZone: String? = null,
    @SerializedName("seatNumber") val seatNumber: String? = null,
    @SerializedName("bankId") val bankId: String,
    @SerializedName("bankAccountNo") val bankAccountNo: String,
    @SerializedName("accountName") val accountName: String,
    @SerializedName("transferContent") val transferContent: String,
    @SerializedName("qrImageUrl") val qrImageUrl: String,
    @SerializedName("qrPayload") val qrPayload: String? = null,
    @SerializedName("expiresAt") val expiresAt: String,
    @SerializedName("ttlSeconds") val ttlSeconds: Int
)

data class OrderStatusData(
    @SerializedName("orderId") val orderId: String,
    @SerializedName("orderCode") val orderCode: String,
    @SerializedName("status") val status: String,
    @SerializedName("amount") val amount: Double,
    @SerializedName("seatZone") val seatZone: String? = null,
    @SerializedName("seatNumber") val seatNumber: String? = null,
    @SerializedName("eventTitle") val eventTitle: String,
    @SerializedName("transferContent") val transferContent: String,
    @SerializedName("qrImageUrl") val qrImageUrl: String,
    @SerializedName("qrPayload") val qrPayload: String? = null,
    @SerializedName("expiresAt") val expiresAt: String,
    @SerializedName("paidAt") val paidAt: String? = null,
    @SerializedName("ticket") val ticket: Ticket? = null
)

// --- Booking Context, Order History, Signed Webhook & Ticket Provenance Models ---
data class ZoneTierInfo(
    @SerializedName("code") val code: String,
    @SerializedName("name") val name: String,
    @SerializedName("multiplier") val multiplier: Double = 1.0,
    @SerializedName("price") val price: Double,
    @SerializedName("isCustomPrice") val isCustomPrice: Boolean = false,
    @SerializedName("perks") val perks: String = "",
    @SerializedName("totalSeats") val totalSeats: Int? = null,
    @SerializedName("availableSeats") val availableSeats: Int = 40,
    @SerializedName("seatNumbers") val seatNumbers: List<String>? = null
)

data class DefaultZoneTierSpec(
    val code: String,
    val name: String,
    val multiplier: Double,
    val seatCount: Int
)

val DEFAULT_ZONE_TIER_SPECS = listOf(
    DefaultZoneTierSpec("STAGE-V", "Stage View 360°", 1.5, 40),
    DefaultZoneTierSpec("VIP-A", "VIP Khu A", 1.4, 48),
    DefaultZoneTierSpec("VIP-B", "VIP Khu B", 1.3, 48),
    DefaultZoneTierSpec("PLATINUM", "Platinum Lounge", 1.2, 96),
    DefaultZoneTierSpec("FANZONE", "Fanzone Sôi động", 1.1, 64),
    DefaultZoneTierSpec("PREM-S", "Standard Tiêu chuẩn", 1.0, 120)
)

val MAX_STADIUM_SEATS = DEFAULT_ZONE_TIER_SPECS.sumOf { it.seatCount }

const val FIXED_VENUE_LOCATION = "SVĐ SecureTicket Arena 360°, Hà Nội"

fun computeDefaultTierPrice(basePrice: Double, multiplier: Double): Double =
    kotlin.math.round((basePrice * multiplier) / 100.0) * 100.0

fun resolveEventZonePrice(basePrice: Double, zonePrices: Map<String, Double>?, spec: DefaultZoneTierSpec): Double {
    val custom = zonePrices?.get(spec.code)
    return if (custom != null && custom > 0.0) custom else computeDefaultTierPrice(basePrice, spec.multiplier)
}

data class BookingContextData(
    @SerializedName("event") val event: Event,
    @SerializedName("maxTicketsPerEvent") val maxTicketsPerEvent: Int = 6,
    @SerializedName("userActiveTickets") val userActiveTickets: Int = 0,
    @SerializedName("userPendingOrders") val userPendingOrders: Int = 0,
    @SerializedName("userTotalActive") val userTotalActive: Int = 0,
    @SerializedName("zones") val zones: List<ZoneTierInfo> = emptyList(),
    @SerializedName("soldSeats") val soldSeats: List<String> = emptyList(),
    @SerializedName("heldSeats") val heldSeats: List<String> = emptyList()
)

data class OrderHistoryItem(
    @SerializedName("orderId") val orderId: String,
    @SerializedName("orderCode") val orderCode: String,
    @SerializedName("eventId") val eventId: String,
    @SerializedName("eventTitle") val eventTitle: String,
    @SerializedName("eventLocation") val eventLocation: String? = null,
    @SerializedName("eventStartTime") val eventStartTime: String? = null,
    @SerializedName("amount") val amount: Double,
    @SerializedName("status") val status: String,
    @SerializedName("seatZone") val seatZone: String? = null,
    @SerializedName("seatNumber") val seatNumber: String? = null,
    @SerializedName("transferContent") val transferContent: String,
    @SerializedName("qrImageUrl") val qrImageUrl: String? = null,
    @SerializedName("qrPayload") val qrPayload: String? = null,
    @SerializedName("expiresAt") val expiresAt: String,
    @SerializedName("paidAt") val paidAt: String? = null,
    @SerializedName("createdAt") val createdAt: String? = null,
    @SerializedName("ttlSeconds") val ttlSeconds: Int = 0,
    @SerializedName("ticketId") val ticketId: String? = null,
    @SerializedName("ticketCode") val ticketCode: String? = null,
    @SerializedName("serverSignatureSnippet") val serverSignatureSnippet: String? = null
)

data class SignedWebhookSimRequest(
    @SerializedName("orderId") val orderId: String? = null,
    @SerializedName("orderCode") val orderCode: String? = null,
    @SerializedName("attackMode") val attackMode: String = "VALID"
)

data class SignedWebhookSimData(
    @SerializedName("ticket") val ticket: Ticket? = null,
    @SerializedName("hmacDigestSnippet") val hmacDigestSnippet: String? = null,
    @SerializedName("timestamp") val timestamp: Long? = null,
    @SerializedName("receivedSignature") val receivedSignature: String? = null,
    @SerializedName("expectedSignatureSnippet") val expectedSignatureSnippet: String? = null
)

data class ProvenanceTransferHop(
    @SerializedName("id") val id: String,
    @SerializedName("fromName") val fromName: String,
    @SerializedName("fromEmailMasked") val fromEmailMasked: String,
    @SerializedName("toName") val toName: String,
    @SerializedName("toEmailMasked") val toEmailMasked: String,
    @SerializedName("transferSignatureSnippet") val transferSignatureSnippet: String? = null,
    @SerializedName("transferredAt") val transferredAt: String? = null
)

data class TicketProvenanceData(
    @SerializedName("ticketId") val ticketId: String,
    @SerializedName("ticketCode") val ticketCode: String,
    @SerializedName("status") val status: String,
    @SerializedName("seatZone") val seatZone: String? = null,
    @SerializedName("seatNumber") val seatNumber: String? = null,
    @SerializedName("canonicalString") val canonicalString: String,
    @SerializedName("serverSignature") val serverSignature: String,
    @SerializedName("deviceBoundPublicKey") val deviceBoundPublicKey: String? = null,
    @SerializedName("issuedAt") val issuedAt: String? = null,
    @SerializedName("issuedTimestamp") val issuedTimestamp: Long = 0L,
    @SerializedName("originalOwnerName") val originalOwnerName: String = "",
    @SerializedName("originalOwnerEmailMasked") val originalOwnerEmailMasked: String = "",
    @SerializedName("currentOwnerName") val currentOwnerName: String = "",
    @SerializedName("currentOwnerEmailMasked") val currentOwnerEmailMasked: String = "",
    @SerializedName("transfers") val transfers: List<ProvenanceTransferHop> = emptyList()
)

data class SimulatePaymentRequest(
    @SerializedName("orderId") val orderId: String? = null,
    @SerializedName("orderCode") val orderCode: String? = null
)

data class NfcChallengeData(
    @SerializedName("challengeId") val challengeId: String,
    @SerializedName("challenge") val challenge: String,
    @SerializedName("expiresInSeconds") val expiresInSeconds: Int
)

data class ValidateNfcRequest(
    @SerializedName("ticketId") val ticketId: String,
    @SerializedName("challengeId") val challengeId: String,
    @SerializedName("deviceSignature") val deviceSignature: String
)

data class ValidationResultData(
    @SerializedName("ticketCode") val ticketCode: String?,
    @SerializedName("eventTitle") val eventTitle: String?,
    @SerializedName("ownerName") val ownerName: String?,
    @SerializedName("checkInTime") val checkInTime: String?
)

// --- Server Public Key Response ---
data class ServerCryptoData(
    @SerializedName("algorithm") val algorithm: String,
    @SerializedName("curve") val curve: String,
    @SerializedName("publicKeyPem") val publicKeyPem: String,
    @SerializedName("publicKeyBase64") val publicKeyBase64: String
)

// --- Staff Check-in Logs & Stats ---
data class ValidationStats(
    @SerializedName("totalScans") val totalScans: Int = 0,
    @SerializedName("successCount") val successCount: Int = 0,
    @SerializedName("replayBlockedCount") val replayBlockedCount: Int = 0,
    @SerializedName("rejectedCount") val rejectedCount: Int = 0
)

data class ValidationLogItem(
    @SerializedName("id") val id: String = "",
    @SerializedName("ticket_code") val ticketCode: String? = null,
    @SerializedName("event_title") val eventTitle: String? = null,
    @SerializedName("owner_name") val ownerName: String? = null,
    @SerializedName("method") val method: String? = "QR_ROTATING",
    @SerializedName("result") val result: String? = "SUCCESS",
    @SerializedName("notes") val notes: String? = null,
    @SerializedName("scanned_at") val scannedAt: String? = null
)

data class ValidationLogsResponse(
    @SerializedName("stats") val stats: ValidationStats = ValidationStats(),
    @SerializedName("logs") val logs: List<ValidationLogItem> = emptyList()
)

// --- Organizer Dashboard, Event Management, Ticket Revocation & SIEM Audit Logs ---
data class OrganizerSummary(
    @SerializedName("totalRevenue") val totalRevenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0,
    @SerializedName("totalIssued") val totalIssued: Int = 0,
    @SerializedName("activeTickets") val activeTickets: Int = 0,
    @SerializedName("checkedInTickets") val checkedInTickets: Int = 0,
    @SerializedName("revokedTickets") val revokedTickets: Int = 0,
    @SerializedName("securityAlerts") val securityAlerts: Int = 0
)

data class OrganizerEventItem(
    @SerializedName("id") val id: String = "",
    @SerializedName("title") val title: String = "",
    @SerializedName("location") val location: String = "",
    @SerializedName("start_time") val startTime: String = "",
    @SerializedName("total_tickets") val totalTickets: Int = 0,
    @SerializedName("available_tickets") val availableTickets: Int = 0,
    @SerializedName("ticket_price") val ticketPrice: Double = 0.0,
    @SerializedName("zone_prices") val zonePrices: Map<String, Double>? = null,
    @SerializedName("status") val status: String = "UPCOMING",
    @SerializedName("issued_count") val issuedCount: Int = 0,
    @SerializedName("used_count") val usedCount: Int = 0
)

data class OrganizerTicketItem(
    @SerializedName("id") val id: String = "",
    @SerializedName("ticket_code") val ticketCode: String = "",
    @SerializedName("status") val status: String = "ACTIVE",
    @SerializedName("issued_at") val issuedAt: String? = null,
    @SerializedName("event_title") val eventTitle: String? = null,
    @SerializedName("owner_name") val ownerName: String? = null,
    @SerializedName("owner_email") val ownerEmail: String? = null
)

data class DailyRevenueItem(
    @SerializedName("day") val day: String = "",
    @SerializedName("revenue") val revenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0
)

data class EventRevenueItem(
    @SerializedName("eventId") val eventId: String = "",
    @SerializedName("title") val title: String = "",
    @SerializedName("revenue") val revenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0
)

data class OrganizerDashboardData(
    @SerializedName("summary") val summary: OrganizerSummary = OrganizerSummary(),
    @SerializedName("eventRevenue") val eventRevenue: List<EventRevenueItem> = emptyList(),
    @SerializedName("dailyRevenue") val dailyRevenue: List<DailyRevenueItem> = emptyList(),
    @SerializedName("events") val events: List<OrganizerEventItem> = emptyList(),
    @SerializedName("recentTickets") val recentTickets: List<OrganizerTicketItem> = emptyList()
)

data class YearlyRevenuePoint(
    @SerializedName("year") val year: Int = 0,
    @SerializedName("revenue") val revenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0,
    @SerializedName("avgOrderValue") val avgOrderValue: Double = 0.0
)

data class MonthlyRevenuePoint(
    @SerializedName("month") val month: Int = 0,
    @SerializedName("label") val label: String = "",
    @SerializedName("year") val year: Int = 0,
    @SerializedName("revenue") val revenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0,
    @SerializedName("avgOrderValue") val avgOrderValue: Double = 0.0
)

data class DailyRevenuePoint(
    @SerializedName("day") val day: String = "",
    @SerializedName("dayOfMonth") val dayOfMonth: Int = 0,
    @SerializedName("revenue") val revenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0
)

data class BestVenueSummary(
    @SerializedName("location") val location: String = "",
    @SerializedName("revenue") val revenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0
)

data class BestEventSummary(
    @SerializedName("eventId") val eventId: String = "",
    @SerializedName("title") val title: String = "",
    @SerializedName("location") val location: String = "",
    @SerializedName("revenue") val revenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0
)

data class RevenueOverview(
    @SerializedName("totalRevenue") val totalRevenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0,
    @SerializedName("ticketsSold") val ticketsSold: Int = 0,
    @SerializedName("avgOrderValue") val avgOrderValue: Double = 0.0,
    @SerializedName("allTimeRevenue") val allTimeRevenue: Double = 0.0,
    @SerializedName("allTimeOrders") val allTimeOrders: Int = 0,
    @SerializedName("previousPeriodRevenue") val previousPeriodRevenue: Double = 0.0,
    @SerializedName("previousPeriodOrders") val previousPeriodOrders: Int = 0,
    @SerializedName("growthPercent") val growthPercent: Double? = null,
    @SerializedName("bestVenue") val bestVenue: BestVenueSummary? = null,
    @SerializedName("bestEvent") val bestEvent: BestEventSummary? = null
)

data class VenueRevenueItem(
    @SerializedName("location") val location: String = "",
    @SerializedName("revenue") val revenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0,
    @SerializedName("eventCount") val eventCount: Int = 0,
    @SerializedName("sharePercent") val sharePercent: Double = 0.0,
    @SerializedName("avgOrderValue") val avgOrderValue: Double = 0.0,
    @SerializedName("monthlyBreakdown") val monthlyBreakdown: List<MonthlyRevenuePoint> = emptyList(),
    @SerializedName("yearlyBreakdown") val yearlyBreakdown: List<YearlyRevenuePoint> = emptyList()
)

data class DetailedEventRevenueItem(
    @SerializedName("eventId") val eventId: String = "",
    @SerializedName("title") val title: String = "",
    @SerializedName("location") val location: String = "",
    @SerializedName("status") val status: String = "UPCOMING",
    @SerializedName("revenue") val revenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0,
    @SerializedName("sharePercent") val sharePercent: Double = 0.0,
    @SerializedName("avgOrderValue") val avgOrderValue: Double = 0.0,
    @SerializedName("monthlyBreakdown") val monthlyBreakdown: List<MonthlyRevenuePoint> = emptyList(),
    @SerializedName("yearlyBreakdown") val yearlyBreakdown: List<YearlyRevenuePoint> = emptyList()
)

data class ZoneRevenueItem(
    @SerializedName("zone") val zone: String = "",
    @SerializedName("revenue") val revenue: Double = 0.0,
    @SerializedName("paidOrders") val paidOrders: Int = 0,
    @SerializedName("sharePercent") val sharePercent: Double = 0.0
)

data class OrganizerRevenueAnalyticsData(
    @SerializedName("selectedYear") val selectedYear: Int = 2026,
    @SerializedName("selectedMonth") val selectedMonth: Int? = null,
    @SerializedName("selectedLocation") val selectedLocation: String? = null,
    @SerializedName("currentYear") val currentYear: Int = 2026,
    @SerializedName("currentMonth") val currentMonth: Int = 12,
    @SerializedName("availableYears") val availableYears: List<Int> = emptyList(),
    @SerializedName("overview") val overview: RevenueOverview = RevenueOverview(),
    @SerializedName("yearlyRevenue") val yearlyRevenue: List<YearlyRevenuePoint> = emptyList(),
    @SerializedName("monthlyRevenue") val monthlyRevenue: List<MonthlyRevenuePoint> = emptyList(),
    @SerializedName("dailyRevenue") val dailyRevenue: List<DailyRevenuePoint> = emptyList(),
    @SerializedName("venueRevenue") val venueRevenue: List<VenueRevenueItem> = emptyList(),
    @SerializedName("eventRevenue") val eventRevenue: List<DetailedEventRevenueItem> = emptyList(),
    @SerializedName("zoneRevenue") val zoneRevenue: List<ZoneRevenueItem> = emptyList()
)

data class SecurityAuditLogItem(
    @SerializedName("id") val id: String = "",
    @SerializedName("action") val action: String = "",
    @SerializedName("severity") val severity: String = "INFO",
    @SerializedName("ip_address") val ipAddress: String? = null,
    @SerializedName("details") val details: Any? = null,
    @SerializedName("created_at") val createdAt: String? = null
)

data class CreateEventRequest(
    @SerializedName("title") val title: String,
    @SerializedName("description") val description: String,
    @SerializedName("location") val location: String,
    @SerializedName("startTime") val startTime: String,
    @SerializedName("endTime") val endTime: String,
    @SerializedName("totalTickets") val totalTickets: Int,
    @SerializedName("ticketPrice") val ticketPrice: Double,
    @SerializedName("zonePrices") val zonePrices: Map<String, Double>? = null
)

data class UpdateEventPricingRequest(
    @SerializedName("ticketPrice") val ticketPrice: Double? = null,
    @SerializedName("zonePrices") val zonePrices: Map<String, Double>? = null
)

data class UpdateEventStatusRequest(
    @SerializedName("status") val status: String
)

data class RevokeTicketRequest(
    @SerializedName("reason") val reason: String
)

// --- Live Security Lab Remote Sync Models ---
data class LabSyncStateData(
    @SerializedName("seq") val seq: Int = 0,
    @SerializedName("action") val action: String = "NONE",
    @SerializedName("targetEmail") val targetEmail: String = "",
    @SerializedName("targetRole") val targetRole: String = "",
    @SerializedName("targetName") val targetName: String = "",
    @SerializedName("issuedAt") val issuedAt: Long = 0L,
    @SerializedName("serverNow") val serverNow: Long = 0L
)

// --- Audience & Gate-Staff Account Management Models ---
data class ManagedAccountItem(
    @SerializedName("id") val id: String,
    @SerializedName("email") val email: String,
    @SerializedName("fullName") val fullName: String,
    @SerializedName("phoneMasked") val phoneMasked: String = "",
    @SerializedName("role") val role: String,
    @SerializedName("isActive") val isActive: Boolean = true,
    @SerializedName("isLockedOut") val isLockedOut: Boolean = false,
    @SerializedName("isDeviceBound") val isDeviceBound: Boolean = false,
    @SerializedName("oauthProvider") val oauthProvider: String? = null,
    @SerializedName("activeTickets") val activeTickets: Int = 0,
    @SerializedName("totalScans") val totalScans: Int = 0,
    @SerializedName("createdAt") val createdAt: String? = null
)

data class AccountsListData(
    @SerializedName("staffCount") val staffCount: Int = 0,
    @SerializedName("customerCount") val customerCount: Int = 0,
    @SerializedName("lockedCount") val lockedCount: Int = 0,
    @SerializedName("accounts") val accounts: List<ManagedAccountItem> = emptyList()
)

data class CreateStaffRequest(
    @SerializedName("email") val email: String,
    @SerializedName("password") val password: String,
    @SerializedName("fullName") val fullName: String,
    @SerializedName("phone") val phone: String? = null
)

data class UpdateAccountStatusRequest(
    @SerializedName("isActive") val isActive: Boolean,
    @SerializedName("reason") val reason: String? = null
)

// --- 3-Way Payment Reconciliation Models ---
data class ReconciliationSummary(
    @SerializedName("totalBankTx") val totalBankTx: Int = 0,
    @SerializedName("matchedCount") val matchedCount: Int = 0,
    @SerializedName("discrepancyCount") val discrepancyCount: Int = 0,
    @SerializedName("duplicateBlockedCount") val duplicateBlockedCount: Int = 0,
    @SerializedName("recoveredOrdersCount") val recoveredOrdersCount: Int = 0,
    @SerializedName("matchedBankAmount") val matchedBankAmount: Double = 0.0,
    @SerializedName("totalOrderPaidAmount") val totalOrderPaidAmount: Double = 0.0,
    @SerializedName("paidOrdersCount") val paidOrdersCount: Int = 0,
    @SerializedName("paidOrdersWithoutTicket") val paidOrdersWithoutTicket: Int = 0,
    @SerializedName("ledgerBalanced") val ledgerBalanced: Boolean = true
)

data class VerifySepayRequest(
    @SerializedName("orderId") val orderId: String? = null,
    @SerializedName("orderCode") val orderCode: String? = null
)

data class VerifySepayData(
    @SerializedName("orderCode") val orderCode: String? = null,
    @SerializedName("status") val status: String? = null,
    @SerializedName("gatewayTxId") val gatewayTxId: String? = null,
    @SerializedName("sepayEndpoint") val sepayEndpoint: String? = null,
    @SerializedName("ticket") val ticket: Ticket? = null
)

data class PaymentTransactionItem(
    @SerializedName("id") val id: String,
    @SerializedName("gateway") val gateway: String,
    @SerializedName("gatewayTxId") val gatewayTxId: String? = null,
    @SerializedName("orderId") val orderId: String? = null,
    @SerializedName("orderCode") val orderCode: String? = null,
    @SerializedName("expectedAmount") val expectedAmount: Double = 0.0,
    @SerializedName("receivedAmount") val receivedAmount: Double = 0.0,
    @SerializedName("reconciliationStatus") val reconciliationStatus: String = "MATCHED",
    @SerializedName("resolved") val resolved: Boolean = false,
    @SerializedName("orderStatus") val orderStatus: String? = null,
    @SerializedName("eventTitle") val eventTitle: String? = null,
    @SerializedName("ticketCode") val ticketCode: String? = null,
    @SerializedName("rawContent") val rawContent: String? = null,
    @SerializedName("createdAt") val createdAt: String? = null
)

data class ReconciliationReportData(
    @SerializedName("summary") val summary: ReconciliationSummary = ReconciliationSummary(),
    @SerializedName("transactions") val transactions: List<PaymentTransactionItem> = emptyList()
)

data class RunReconciliationRequest(
    @SerializedName("resolveTxId") val resolveTxId: String? = null
)

// --- Notifications Models ---
data class UserNotificationItem(
    @SerializedName("id") val id: String,
    @SerializedName("type") val type: String = "SYSTEM",
    @SerializedName("title") val title: String,
    @SerializedName("message") val message: String,
    @SerializedName("isRead") val isRead: Boolean = false,
    @SerializedName("createdAt") val createdAt: String? = null
)

data class NotificationsResponseData(
    @SerializedName("unreadCount") val unreadCount: Int = 0,
    @SerializedName("notifications") val notifications: List<UserNotificationItem> = emptyList()
)

// --- TLS Certificate Pinning Info ---
data class TlsPinInfoData(
    @SerializedName("spkiPinSha256") val spkiPinSha256: String,
    @SerializedName("backupPinSha256") val backupPinSha256: String? = null,
    @SerializedName("fingerprintSha256") val fingerprintSha256: String? = null,
    @SerializedName("httpsPort") val httpsPort: Int = 5443,
    @SerializedName("tlsProtocol") val tlsProtocol: String? = null,
    @SerializedName("isEncryptedTransport") val isEncryptedTransport: Boolean = false
)
