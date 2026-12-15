import express from 'express';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';
import { authenticateToken, authorizeRoles, getClientInfo } from '../middlewares/authMiddleware.js';
import { createRateLimiter, consumeClientNonce } from '../middlewares/securityMiddleware.js';
import {
  signPayload,
  createTicketCanonicalString,
  generateSecureNonce,
  verifyDeviceSignature
} from '../services/cryptoService.js';
import { verifyCheckoutPass, cleanAndPromoteQueue } from '../services/queueService.js';
import { logSecurityEvent } from '../services/auditService.js';
import { generateVietQrEmvco } from '../services/vietqrService.js';
import { createUserNotification } from '../services/notificationService.js';
import { verifyCaptchaChallenge, recordRiskAttempt, getRiskAttemptCount } from '../services/captchaService.js';
import {
  recordCongestedSepayBankTransfer,
  pullRecentSepayTransactions,
  findSepayTransactionForOrderCode,
  extractOrderCodeFromContent,
  generateUniqueOrderCode,
  buildSepayGatewayTxIds,
  getWebhookFaultState,
  recordDroppedWebhookAttempt
} from '../services/sepayService.js';
import {
  MAX_ACTIVE_TICKETS_PER_EVENT,
  MAX_STADIUM_SEATS,
  getZoneTier,
  resolveZonePrice,
  parseTicketSeat
} from '../config/ticketTiers.js';

const router = express.Router();

const BANK_ID = process.env.BANK_ID || 'MB';
const BANK_BIN = process.env.BANK_BIN || '970422';
const BANK_ACCOUNT_NO = process.env.BANK_ACCOUNT_NO || '0696961698888';
const BANK_ACCOUNT_NAME = process.env.BANK_ACCOUNT_NAME || 'MB BANK';
const VIETQR_TEMPLATE = process.env.VIETQR_TEMPLATE || 'compact2';

/**
 * Idempotent migration: bổ sung cột seat_zone, seat_number, idempotency_key vào bảng orders
 * và tạo bảng sổ cái giao dịch ngân hàng payment_transactions phục vụ chống giao dịch trùng & đối soát 3 bên
 */
export async function ensureOrderColumns() {
  const columns = [
    'ALTER TABLE orders ADD COLUMN seat_zone VARCHAR(32) NULL',
    'ALTER TABLE orders ADD COLUMN seat_number VARCHAR(16) NULL',
    'ALTER TABLE orders ADD COLUMN idempotency_key VARCHAR(64) NULL UNIQUE'
  ];
  for (const ddl of columns) {
    try {
      await pool.execute(ddl);
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME' && err.errno !== 1060) {
        console.warn('[Payment] Order column migration warning:', err.message);
      }
    }
  }

  try {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS payment_transactions (
        id VARCHAR(36) PRIMARY KEY,
        gateway VARCHAR(24) NOT NULL DEFAULT 'SEPAY',
        gateway_tx_id VARCHAR(64) NULL UNIQUE,
        order_id VARCHAR(36) NULL,
        order_code VARCHAR(32) NULL,
        expected_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        received_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        reconciliation_status VARCHAR(32) NOT NULL DEFAULT 'MATCHED',
        ticket_id VARCHAR(36) NULL,
        resolved TINYINT(1) NOT NULL DEFAULT 0,
        raw_content VARCHAR(255) NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_pt_order_code (order_code),
        INDEX idx_pt_status (reconciliation_status),
        INDEX idx_pt_created (created_at)
      )
    `);
  } catch (err) {
    console.warn('[Payment] payment_transactions table migration warning:', err.message);
  }
}

async function hasAnyGatewayTxAlias(executor, aliasIds = []) {
  const validIds = (aliasIds || []).filter(Boolean);
  if (validIds.length === 0) return null;
  const placeholders = validIds.map(() => '?').join(', ');
  const [rows] = await executor.execute(
    `SELECT id, gateway_tx_id, reconciliation_status FROM payment_transactions WHERE gateway_tx_id IN (${placeholders}) LIMIT 1`,
    validIds
  );
  return rows[0] || null;
}

async function recordPaymentLedger(executor, {
  gateway = 'SEPAY',
  gatewayTxId = null,
  orderId = null,
  orderCode = null,
  expectedAmount = 0,
  receivedAmount = 0,
  reconciliationStatus = 'MATCHED',
  ticketId = null,
  rawContent = null
}) {
  const txRowId = uuidv4();
  try {
    await executor.execute(
      `INSERT INTO payment_transactions (
        id, gateway, gateway_tx_id, order_id, order_code,
        expected_amount, received_amount, reconciliation_status, ticket_id, raw_content
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        txRowId,
        gateway,
        gatewayTxId ? String(gatewayTxId) : null,
        orderId,
        orderCode ? String(orderCode) : null,
        Number(expectedAmount || 0),
        Number(receivedAmount || 0),
        reconciliationStatus,
        ticketId,
        rawContent ? String(rawContent).slice(0, 250) : null
      ]
    );
    return { inserted: true, id: txRowId };
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062) {
      return { inserted: false, duplicate: true };
    }
    console.warn('[Payment Ledger] Insert warning:', err.message);
    return { inserted: false, duplicate: false };
  }
}

const createVietQrRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 10,
  keyPrefix: 'payment_create_vietqr'
});

const verifySepayRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 15,
  keyPrefix: 'payment_verify_sepay'
});

/**
 * Hàm hỗ trợ xuất vé an toàn sau khi thanh toán thành công
 */
async function issueTicketOnPayment(conn, order, user) {
  const ticketId = uuidv4();
  const zone = (order.seat_zone || 'PREM-S').toUpperCase();
  const seatNum = order.seat_number || '10';
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  const ticketCode = `${zone}${seatNum}-${suffix}`;
  const nonce = generateSecureNonce(16);
  const qrSecretSeed = generateSecureNonce(32);
  const issuedTimestamp = Math.floor(Date.now() / 1000);
  const issuedAt = new Date(issuedTimestamp * 1000);

  // Chuỗi canonical chuẩn hóa để ký số bằng Server Private Key (ECDSA P-256)
  const canonicalString = createTicketCanonicalString(ticketId, order.event_id, order.user_id, nonce, issuedTimestamp);
  const serverSignature = signPayload(canonicalString);

  await conn.execute(
    `INSERT INTO tickets (
      id, ticket_code, event_id, current_owner_id, original_owner_id, status,
      device_bound_public_key, server_signature, nonce, qr_secret_seed, issued_at, issued_timestamp
    ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)`,
    [
      ticketId,
      ticketCode,
      order.event_id,
      order.user_id,
      order.user_id,
      user.device_public_key || null,
      serverSignature,
      nonce,
      qrSecretSeed,
      issuedAt,
      issuedTimestamp
    ]
  );

  // Cập nhật trạng thái đơn hàng sang PAID và gắn ticket_id
  await conn.execute(
    `UPDATE orders SET status = 'PAID', ticket_id = ?, paid_at = NOW() WHERE id = ?`,
    [ticketId, order.id]
  );

  // Giải phóng lượt trong phòng chờ ảo (Virtual Waiting Room) để đôn người kế tiếp vào ngay
  await conn.execute(
    `UPDATE checkout_queue SET status = 'COMPLETED'
     WHERE event_id = ? AND user_id = ? AND status = 'ACTIVE'`,
    [order.event_id, order.user_id]
  );

  // Lấy toàn bộ thông tin vé đầy đủ (kèm thông tin sự kiện) để trả về cho Android app
  const [fullTicketRows] = await conn.execute(
    `SELECT t.id, t.ticket_code, t.event_id, t.status, t.issued_at, t.issued_timestamp,
            t.server_signature, t.nonce, t.qr_secret_seed, t.device_bound_public_key,
            e.title as event_title, e.location as event_location, e.start_time as event_start_time,
            e.ticket_price as ticket_price, 0 as transfer_count
     FROM tickets t
     JOIN events e ON t.event_id = e.id
     WHERE t.id = ?`,
    [ticketId]
  );

  return fullTicketRows[0];
}

/**
 * 1. Tạo đơn hàng và mã thanh toán VietQR động (Có xác thực chữ ký phần cứng TEE, Idempotency Key, Rate Limit & Adaptive CAPTCHA)
 * POST /api/payment/create-vietqr
 */
router.post('/create-vietqr', authenticateToken, createVietQrRateLimiter, async (req, res) => {
  const {
    eventId,
    passToken,
    clientNonce,
    timestamp,
    deviceSignature,
    seatZone,
    seatNumber,
    idempotencyKey,
    captchaId,
    captchaAnswer
  } = req.body;
  const { ip, userAgent } = getClientInfo(req);

  if (!eventId) {
    return res.status(400).json({ success: false, error: 'eventId is required.' });
  }

  // Adaptive CAPTCHA khi người dùng tạo quá nhiều phiên giữ ghế liên tiếp (> 4 lần / 2 phút)
  const burstCount = getRiskAttemptCount('order_burst', req.user.id);
  if (burstCount >= 4 || captchaId || captchaAnswer) {
    const capCheck = verifyCaptchaChallenge(captchaId, captchaAnswer);
    if (!capCheck.valid) {
      return res.status(429).json({
        success: false,
        requireCaptcha: true,
        errorCode: 'CAPTCHA_REQUIRED',
        error: burstCount >= 4 && !captchaId
          ? 'Phát hiện tần suất giữ ghế cao bất thường. Vui lòng xác thực CAPTCHA để tiếp tục!'
          : capCheck.reason
      });
    }
  }
  recordRiskAttempt('order_burst', req.user.id, 2 * 60 * 1000);

  // Chống tạo đơn hàng trùng lặp bằng Idempotency-Key (nếu client gửi lại cùng 1 lệnh giữ ghế do mạng chập chờn)
  const cleanIdempotencyKey = (idempotencyKey || req.headers['idempotency-key'] || '').toString().trim() || null;
  if (cleanIdempotencyKey) {
    try {
      const [existingOrders] = await pool.execute(
        `SELECT o.*, e.title as event_title
         FROM orders o
         JOIN events e ON o.event_id = e.id
         WHERE o.idempotency_key = ? AND o.user_id = ? LIMIT 1`,
        [cleanIdempotencyKey.slice(0, 64), req.user.id]
      );
      if (existingOrders.length > 0) {
        const eo = existingOrders[0];
        const remainSec = Math.max(0, Math.floor((new Date(eo.expires_at).getTime() - Date.now()) / 1000));
        return res.status(200).json({
          success: true,
          idempotentReplay: true,
          message: 'Đơn hàng đã được khởi tạo trước đó (Idempotent Protection).',
          data: {
            orderId: eo.id,
            orderCode: eo.order_code,
            eventId: eo.event_id,
            eventTitle: eo.event_title,
            amount: Number(eo.amount),
            seatZone: eo.seat_zone,
            seatNumber: eo.seat_number,
            bankId: BANK_ID,
            bankAccountNo: BANK_ACCOUNT_NO,
            accountName: BANK_ACCOUNT_NAME,
            transferContent: eo.transfer_content,
            qrImageUrl: eo.qr_image_url,
            qrPayload: generateVietQrEmvco({
              bankBin: BANK_BIN,
              accountNo: BANK_ACCOUNT_NO,
              amount: eo.amount,
              memo: eo.transfer_content
            }),
            expiresAt: new Date(eo.expires_at).toISOString(),
            ttlSeconds: remainSec
          }
        });
      }
    } catch (_) {}
  }

  // Bắt buộc có chữ ký phần cứng TEE & Nonce/Timestamp chống Bot cURL
  if (!deviceSignature || !clientNonce || !timestamp) {
    await logSecurityEvent({
      userId: req.user.id,
      action: 'BOT_BUY_ATTEMPT_BLOCKED',
      severity: 'HIGH',
      ipAddress: ip,
      userAgent,
      details: { eventId, endpoint: '/api/payment/create-vietqr', reason: 'Missing deviceSignature, clientNonce or timestamp' }
    });
    return res.status(403).json({
      success: false,
      errorCode: 'BOT_BUY_ATTEMPT_BLOCKED',
      error: 'Chặn Bot tự động: Tạo đơn đặt ghế bắt buộc phải có chữ ký số phần cứng AndroidKeyStore (deviceSignature, clientNonce, timestamp).'
    });
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 90) {
    return res.status(403).json({
      success: false,
      error: 'Chữ ký tạo đơn hàng đã quá hạn thời gian (> 90s). Vui lòng kiểm tra đồng hồ thiết bị.'
    });
  }

  if (!consumeClientNonce(`vietqr:${clientNonce}`)) {
    await logSecurityEvent({
      userId: req.user.id,
      action: 'BUY_REPLAY_NONCE_BLOCKED',
      severity: 'CRITICAL',
      ipAddress: ip,
      userAgent,
      details: { eventId, clientNonce }
    });
    return res.status(403).json({
      success: false,
      errorCode: 'BUY_REPLAY_NONCE_BLOCKED',
      error: 'Chặn Replay Attack: Mã clientNonce tạo đơn hàng đã được sử dụng!'
    });
  }

  // Xác thực quyền vào mua từ hàng đợi ảo (nếu có passToken)
  let queueId = null;
  if (passToken) {
    const verifiedPass = verifyCheckoutPass(passToken, eventId, req.user.id);
    if (!verifiedPass) {
      return res.status(403).json({
        success: false,
        error: 'Phiên phòng chờ đã hết hạn hoặc không hợp lệ. Vui lòng xếp hàng lại.'
      });
    }
    queueId = verifiedPass.queueId;
  }

  const tier = getZoneTier(seatZone);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Khóa dòng event để kiểm tra vé và giá tiền
    const [eventRows] = await conn.execute(
      'SELECT id, title, total_tickets, available_tickets, ticket_price, zone_prices, status FROM events WHERE id = ? FOR UPDATE',
      [eventId]
    );

    if (eventRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: 'Event not found.' });
    }

    const event = eventRows[0];
    if (event.status !== 'UPCOMING' && event.status !== 'ONGOING') {
      await conn.rollback();
      return res.status(400).json({ success: false, error: 'Sự kiện không còn mở bán vé.' });
    }

    // Dọn dẹp các đơn PENDING đã quá hạn để hoàn trả available_tickets về kho trước khi kiểm tra
    const [expiredRes] = await conn.execute(
      `UPDATE orders SET status = 'EXPIRED' WHERE event_id = ? AND status = 'PENDING' AND expires_at <= NOW()`,
      [eventId]
    );
    if (expiredRes.affectedRows > 0) {
      await conn.execute(
        'UPDATE events SET available_tickets = available_tickets + ? WHERE id = ?',
        [expiredRes.affectedRows, eventId]
      );
      event.available_tickets = Number(event.available_tickets) + expiredRes.affectedRows;
    }

    if (event.available_tickets <= 0) {
      await conn.rollback();
      return res.status(400).json({ success: false, error: 'Vé đã được bán hết.' });
    }

    const [[occupiedTicketRow]] = await conn.execute(
      `SELECT COUNT(*) AS cnt FROM tickets WHERE event_id = ? AND status IN ('ACTIVE', 'USED')`,
      [eventId]
    );
    const [[occupiedOrderRow]] = await conn.execute(
      `SELECT COUNT(*) AS cnt FROM orders WHERE event_id = ? AND status = 'PENDING' AND expires_at > NOW()`,
      [eventId]
    );
    const occupiedTotal = Number(occupiedTicketRow?.cnt || 0) + Number(occupiedOrderRow?.cnt || 0);
    const eventSeatCap = Math.min(Number(event.total_tickets || MAX_STADIUM_SEATS), MAX_STADIUM_SEATS);
    if (occupiedTotal >= eventSeatCap) {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        errorCode: 'STADIUM_CAPACITY_REACHED',
        error: `Sự kiện đã đạt tối đa ${eventSeatCap} ghế có thể mở bán trên sân.`
      });
    }

    // Xác minh chữ ký phần cứng ECDSA P-256 trên chuỗi BUY:<eventId>:<clientNonce>:<timestamp>
    const [userRows] = await conn.execute(
      'SELECT id, email, device_public_key FROM users WHERE id = ?',
      [req.user.id]
    );
    const user = userRows[0];
    if (user && user.device_public_key) {
      const buyCanonical = `BUY:${String(eventId).trim()}:${clientNonce}:${timestamp}`;
      const isDeviceSigValid = verifyDeviceSignature(buyCanonical, deviceSignature, user.device_public_key);
      if (!isDeviceSigValid) {
        await conn.rollback();
        await logSecurityEvent({
          userId: req.user.id,
          action: 'BUY_INVALID_DEVICE_SIGNATURE',
          severity: 'CRITICAL',
          ipAddress: ip,
          userAgent,
          details: { eventId, endpoint: '/api/payment/create-vietqr' }
        });
        return res.status(403).json({
          success: false,
          errorCode: 'BUY_INVALID_DEVICE_SIGNATURE',
          error: 'Chữ ký số phần cứng (AndroidKeyStore ECDSA) không khớp với thiết bị đã đăng ký!'
        });
      }
    }

    // Chống đầu cơ (Anti-Scalping): Tối đa 6 vé/đơn giữ chỗ cho mỗi user trên 1 sự kiện
    const [activeTicketCnt] = await conn.execute(
      `SELECT COUNT(*) as cnt FROM tickets WHERE current_owner_id = ? AND event_id = ? AND status = 'ACTIVE'`,
      [req.user.id, eventId]
    );
    const [pendingOrderCnt] = await conn.execute(
      `SELECT COUNT(*) as cnt FROM orders WHERE user_id = ? AND event_id = ? AND status = 'PENDING' AND expires_at > NOW()`,
      [req.user.id, eventId]
    );
    const userEventTotal = Number(activeTicketCnt[0]?.cnt || 0) + Number(pendingOrderCnt[0]?.cnt || 0);
    if (userEventTotal >= MAX_ACTIVE_TICKETS_PER_EVENT) {
      await conn.rollback();
      await logSecurityEvent({
        userId: req.user.id,
        action: 'ANTI_SCALPING_QUOTA_BLOCKED',
        severity: 'WARNING',
        ipAddress: ip,
        userAgent,
        details: { eventId, userEventTotal, maxAllowed: MAX_ACTIVE_TICKETS_PER_EVENT }
      });
      return res.status(403).json({
        success: false,
        errorCode: 'ANTI_SCALPING_QUOTA_EXCEEDED',
        error: `Chính sách Chống Đầu Cơ (Anti-Scalping): Mỗi tài khoản chỉ được sở hữu/giữ tối đa ${MAX_ACTIVE_TICKETS_PER_EVENT} vé cho sự kiện này.`
      });
    }

    // Xác định & khóa ghế (seatZone + seatNumber)
    const { seatNumbers } = tier;
    let chosenSeat = seatNumber ? String(seatNumber).trim() : null;
    if (chosenSeat && !seatNumbers.includes(chosenSeat)) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        error: `Số ghế '${chosenSeat}' không hợp lệ (${seatNumbers[0]}–${seatNumbers.at(-1)}).`
      });
    }

    if (chosenSeat) {
      const [soldMatch] = await conn.execute(
        `SELECT id FROM tickets WHERE event_id = ? AND status IN ('ACTIVE', 'USED') AND ticket_code LIKE ? LIMIT 1`,
        [eventId, `${tier.code}${chosenSeat}-%`]
      );
      const [heldMatch] = await conn.execute(
        `SELECT id FROM orders WHERE event_id = ? AND status = 'PENDING' AND expires_at > NOW() AND seat_zone = ? AND seat_number = ? LIMIT 1`,
        [eventId, tier.code, chosenSeat]
      );
      if (soldMatch.length > 0 || heldMatch.length > 0) {
        await conn.rollback();
        return res.status(409).json({
          success: false,
          errorCode: 'SEAT_ALREADY_TAKEN',
          error: `Ghế ${tier.code} · ${chosenSeat} vừa được người khác giữ hoặc đã bán. Vui lòng chọn ghế khác.`
        });
      }
    } else {
      // Tự động tìm ghế trống đầu tiên trong zone nếu client không truyền seatNumber
      const [soldRows] = await conn.execute(
        `SELECT ticket_code FROM tickets WHERE event_id = ? AND status IN ('ACTIVE', 'USED') AND ticket_code LIKE ?`,
        [eventId, `${tier.code}%`]
      );
      const [heldRows] = await conn.execute(
        `SELECT seat_number FROM orders WHERE event_id = ? AND status = 'PENDING' AND expires_at > NOW() AND seat_zone = ?`,
        [eventId, tier.code]
      );
      const takenSet = new Set(heldRows.map(r => String(r.seat_number)));
      for (const row of soldRows) {
        const soldSeat = parseTicketSeat(row.ticket_code);
        if (soldSeat.seatZone === tier.code) {
          takenSet.add(soldSeat.seatNumber);
        }
      }
      chosenSeat = seatNumbers.find(seat => !takenSet.has(seat));
      if (!chosenSeat) {
        await conn.rollback();
        return res.status(409).json({
          success: false,
          errorCode: 'SEAT_ALREADY_TAKEN',
          error: `Hạng vé ${tier.code} đã hết ghế trống.`
        });
      }
    }

    // Tạm giữ 1 vé
    await conn.execute(
      'UPDATE events SET available_tickets = available_tickets - 1 WHERE id = ?',
      [eventId]
    );

    const orderId = uuidv4();
    // Sinh mã đơn CSPRNG 8 ký tự Base32 (> 1.09 nghìn tỷ tổ hợp) + kiểm tra chống trùng DB
    const orderCode = await generateUniqueOrderCode(conn);
    const transferContent = `SECURE ${orderCode}`;
    const amount = resolveZonePrice(event, tier);

    // Thời hạn thanh toán: 5 phút
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    // Sinh mã chuẩn EMVCo Napas 247 để mọi app ngân hàng (MB, VCB, TCB,...) đều quét được
    const qrPayload = generateVietQrEmvco({
      bankBin: BANK_BIN,
      accountNo: BANK_ACCOUNT_NO,
      amount,
      memo: transferContent
    });

    // Sinh link VietQR chuẩn Napas 247
    const qrImageUrl = `https://img.vietqr.io/image/${BANK_ID}-${BANK_ACCOUNT_NO}-${VIETQR_TEMPLATE}.png?amount=${amount}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent(BANK_ACCOUNT_NAME)}`;

    await conn.execute(
      `INSERT INTO orders (
        id, order_code, event_id, user_id, amount, status, payment_method,
        qr_image_url, transfer_content, expires_at, seat_zone, seat_number, idempotency_key
      ) VALUES (?, ?, ?, ?, ?, 'PENDING', 'VIETQR', ?, ?, ?, ?, ?, ?)`,
      [
        orderId,
        orderCode,
        eventId,
        req.user.id,
        amount,
        qrImageUrl,
        transferContent,
        expiresAt,
        tier.code,
        chosenSeat,
        cleanIdempotencyKey ? cleanIdempotencyKey.slice(0, 64) : null
      ]
    );

    await conn.commit();

    await logSecurityEvent({
      userId: req.user.id,
      action: 'PAYMENT_ORDER_CREATED',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: { orderId, orderCode, eventId, amount, seatZone: tier.code, seatNumber: chosenSeat, queueId }
    });

    res.status(201).json({
      success: true,
      message: 'Tạo mã thanh toán VietQR thành công.',
      data: {
        orderId,
        orderCode,
        eventId,
        eventTitle: event.title,
        amount,
        seatZone: tier.code,
        seatNumber: chosenSeat,
        bankId: BANK_ID,
        bankAccountNo: BANK_ACCOUNT_NO,
        accountName: BANK_ACCOUNT_NAME,
        transferContent,
        qrImageUrl,
        qrPayload,
        expiresAt: expiresAt.toISOString(),
        ttlSeconds: 300
      }
    });
  } catch (error) {
    await conn.rollback();
    console.error('[Payment] Create order error:', error);
    res.status(500).json({ success: false, error: 'Internal server error while creating payment order.' });
  } finally {
    conn.release();
  }
});

/**
 * 2. Kiểm tra trạng thái đơn hàng
 * GET /api/payment/order/:orderId
 */
router.get('/order/:orderId', authenticateToken, async (req, res) => {
  const { orderId } = req.params;

  try {
    const [orders] = await pool.execute(
      `SELECT o.*, e.title as event_title, e.location as event_location, e.start_time as event_start_time
       FROM orders o
       JOIN events e ON o.event_id = e.id
       WHERE o.id = ?`,
      [orderId]
    );

    if (orders.length === 0) {
      return res.status(404).json({ success: false, error: 'Order not found.' });
    }

    const order = orders[0];

    // Chặn IDOR: chỉ chủ đơn hàng hoặc staff/admin
    if (order.user_id !== req.user.id && !['STAFF', 'ADMIN'].includes(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    // Kiểm tra nếu đơn hàng đã quá hạn mà chưa thanh toán -> hoàn trả vé
    const now = new Date();
    if (order.status === 'PENDING' && new Date(order.expires_at) < now) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.execute("UPDATE orders SET status = 'EXPIRED' WHERE id = ? AND status = 'PENDING'", [order.id]);
        await conn.execute("UPDATE events SET available_tickets = available_tickets + 1 WHERE id = ?", [order.event_id]);
        await conn.commit();
        order.status = 'EXPIRED';
      } catch (e) {
        await conn.rollback();
      } finally {
        conn.release();
      }
    }

    // Nếu đã PAID, lấy thêm thông tin chi tiết vé đầy đủ
    let ticketData = null;
    if (order.status === 'PAID' && order.ticket_id) {
      const [ticketRows] = await pool.execute(
        `SELECT t.id, t.ticket_code, t.event_id, t.status, t.issued_at,
                t.server_signature, t.nonce, t.qr_secret_seed, t.device_bound_public_key,
                e.title as event_title, e.location as event_location, e.start_time as event_start_time
         FROM tickets t
         JOIN events e ON t.event_id = e.id
         WHERE t.id = ?`,
        [order.ticket_id]
      );
      if (ticketRows.length > 0) {
        ticketData = ticketRows[0];
      }
    }

    res.json({
      success: true,
      data: {
        orderId: order.id,
        orderCode: order.order_code,
        status: order.status,
        amount: order.amount,
        seatZone: order.seat_zone || null,
        seatNumber: order.seat_number || null,
        eventTitle: order.event_title,
        transferContent: order.transfer_content,
        qrImageUrl: order.qr_image_url,
        qrPayload: generateVietQrEmvco({
          bankBin: BANK_BIN,
          accountNo: BANK_ACCOUNT_NO,
          amount: order.amount,
          memo: order.transfer_content
        }),
        expiresAt: order.expires_at,
        paidAt: order.paid_at,
        ticket: ticketData
      }
    });
  } catch (error) {
    console.error('[Payment] Get order status error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * 2b. Lịch sử đơn hàng & biên lai mật mã của người dùng
 * GET /api/payment/my-orders
 */
router.get('/my-orders', authenticateToken, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT o.id, o.order_code, o.event_id, o.ticket_id, o.amount, o.status,
              o.seat_zone, o.seat_number, o.qr_image_url, o.transfer_content,
              o.expires_at, o.paid_at, o.created_at,
              e.title as event_title, e.location as event_location, e.start_time as event_start_time,
              t.ticket_code, t.server_signature
       FROM orders o
       JOIN events e ON o.event_id = e.id
       LEFT JOIN tickets t ON o.ticket_id = t.id
       WHERE o.user_id = ?
       ORDER BY o.created_at DESC
       LIMIT 30`,
      [req.user.id]
    );

    const nowMs = Date.now();
    const orders = rows.map(o => {
      const expiresMs = new Date(o.expires_at).getTime();
      const isExpired = o.status === 'PENDING' && expiresMs <= nowMs;
      const effectiveStatus = isExpired ? 'EXPIRED' : o.status;
      const ttlSeconds = effectiveStatus === 'PENDING'
        ? Math.max(0, Math.floor((expiresMs - nowMs) / 1000))
        : 0;

      return {
        orderId: o.id,
        orderCode: o.order_code,
        eventId: o.event_id,
        eventTitle: o.event_title,
        eventLocation: o.event_location,
        eventStartTime: o.event_start_time,
        amount: Number(o.amount),
        status: effectiveStatus,
        seatZone: o.seat_zone || null,
        seatNumber: o.seat_number || null,
        transferContent: o.transfer_content,
        qrImageUrl: o.qr_image_url,
        qrPayload: effectiveStatus === 'PENDING' ? generateVietQrEmvco({
          bankBin: BANK_BIN,
          accountNo: BANK_ACCOUNT_NO,
          amount: o.amount,
          memo: o.transfer_content
        }) : null,
        expiresAt: o.expires_at,
        paidAt: o.paid_at,
        createdAt: o.created_at,
        ttlSeconds,
        ticketId: o.ticket_id || null,
        ticketCode: o.ticket_code || null,
        serverSignatureSnippet: o.server_signature ? `${String(o.server_signature).slice(0, 28)}...` : null
      };
    });

    res.json({ success: true, data: orders });
  } catch (error) {
    console.error('[Payment] My orders error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * 2c. Sandbox Inspector: Giả lập SePay Webhook có ký số HMAC-SHA256 thật (hoặc giả mạo HMAC để Red-Team)
 * POST /api/payment/simulate-signed-webhook
 */
router.post('/simulate-signed-webhook', authenticateToken, async (req, res) => {
  const { orderId, orderCode, attackMode } = req.body || {};
  const { ip, userAgent } = getClientInfo(req);
  const webhookSecret = process.env.SEPAY_WEBHOOK_SECRET || process.env.PAYMENT_WEBHOOK_SECRET || 'SecureTicket_Payment_Webhook_HMAC_Secret_2026';

  if (!orderId && !orderCode) {
    return res.status(400).json({ success: false, error: 'orderId or orderCode is required.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const query = orderId
      ? 'SELECT * FROM orders WHERE id = ? FOR UPDATE'
      : 'SELECT * FROM orders WHERE order_code = ? FOR UPDATE';
    const [orderRows] = await conn.execute(query, [orderId || orderCode]);

    if (orderRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: 'Order not found.' });
    }

    const order = orderRows[0];
    if (order.user_id !== req.user.id && !['STAFF', 'ADMIN', 'ORGANIZER'].includes(req.user.role)) {
      await conn.rollback();
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const sepayPayload = {
      id: Date.now(),
      gateway: 'MBBank',
      transactionDate: new Date().toISOString(),
      accountNumber: BANK_ACCOUNT_NO,
      content: `SECURE ${order.order_code}`,
      transferType: 'in',
      transferAmount: Number(order.amount)
    };
    const rawBody = JSON.stringify(sepayPayload);
    const computedHash = crypto.createHmac('sha256', webhookSecret).update(`${timestamp}.${rawBody}`).digest('hex');
    const expectedSig = `sha256=${computedHash}`;

    const isInvalidAttack = String(attackMode || '').toUpperCase() === 'INVALID_HMAC';
    const receivedSig = isInvalidAttack
      ? `sha256=${'0'.repeat(16)}${computedHash.slice(16)}`
      : expectedSig;

    const sigBuf = Buffer.from(receivedSig);
    const expBuf = Buffer.from(expectedSig);

    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      await conn.rollback();
      await logSecurityEvent({
        userId: req.user.id,
        action: 'SEPAY_WEBHOOK_INVALID_SIGNATURE',
        severity: 'CRITICAL',
        ipAddress: ip,
        userAgent,
        details: { orderId: order.id, orderCode: order.order_code, mode: 'SANDBOX_RED_TEAM', receivedSig }
      });
      return res.status(401).json({
        success: false,
        errorCode: 'SEPAY_WEBHOOK_INVALID_SIGNATURE',
        error: 'Chữ ký HMAC-SHA256 Webhook SePay không hợp lệ! (Blocked by Fail-Closed timingSafeEqual)',
        data: {
          timestamp,
          receivedSignature: receivedSig.slice(0, 32) + '...',
          expectedSignatureSnippet: expectedSig.slice(0, 32) + '...'
        }
      });
    }

    if (order.status === 'PAID') {
      await conn.rollback();
      await recordPaymentLedger(pool, {
        gateway: 'SANDBOX_HMAC',
        gatewayTxId: null,
        orderId: order.id,
        orderCode: order.order_code,
        expectedAmount: order.amount,
        receivedAmount: order.amount,
        reconciliationStatus: 'DUPLICATE_IGNORED',
        ticketId: order.ticket_id,
        rawContent: `SECURE ${order.order_code}`
      });
      return res.json({
        success: true,
        message: 'Đơn hàng đã được thanh toán trước đó (Chặn gạch nợ trùng lặp).',
        data: { hmacDigestSnippet: expectedSig.slice(0, 32) + '...', timestamp }
      });
    }

    if (order.status === 'EXPIRED' || order.status === 'CANCELLED') {
      await conn.rollback();
      await recordPaymentLedger(pool, {
        gateway: 'SANDBOX_HMAC',
        orderId: order.id,
        orderCode: order.order_code,
        expectedAmount: order.amount,
        receivedAmount: order.amount,
        reconciliationStatus: 'EXPIRED_LATE_PAYMENT',
        rawContent: `SECURE ${order.order_code}`
      });
      return res.status(400).json({ success: false, error: `Đơn hàng đã ở trạng thái ${order.status}.` });
    }

    const [userRows] = await conn.execute(
      'SELECT id, email, device_public_key FROM users WHERE id = ?',
      [order.user_id]
    );
    const user = userRows[0];
    const ticketResult = await issueTicketOnPayment(conn, order, user);
    await recordPaymentLedger(conn, {
      gateway: 'SANDBOX_HMAC',
      gatewayTxId: `SIMHMAC-${order.order_code}`,
      orderId: order.id,
      orderCode: order.order_code,
      expectedAmount: order.amount,
      receivedAmount: order.amount,
      reconciliationStatus: 'MATCHED',
      ticketId: ticketResult.id,
      rawContent: `SECURE ${order.order_code}`
    });

    await conn.commit();

    cleanAndPromoteQueue(order.event_id).catch(err => console.error('[QueuePromote] Error:', err.message));
    createUserNotification({
      userId: order.user_id,
      type: 'PAYMENT',
      title: `Thanh toán thành công #${order.order_code}`,
      message: `Vé ${ticketResult.ticket_code} (${ticketResult.event_title || 'Sự kiện'}) đã được ký số ECDSA P-256 và chuyển vào ví.`,
      metadata: { orderCode: order.order_code, ticketId: ticketResult.id, ticketCode: ticketResult.ticket_code }
    }).catch(() => {});

    await logSecurityEvent({
      userId: order.user_id,
      action: 'SEPAY_PAYMENT_SUCCESS',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: {
        orderId: order.id,
        orderCode: order.order_code,
        transferAmount: Number(order.amount),
        ticketId: ticketResult.id,
        mode: 'SIGNED_WEBHOOK_SIMULATOR'
      }
    });

    return res.status(200).json({
      success: true,
      message: 'Xác thực HMAC-SHA256 thành công! Vé đã được ký số ECDSA P-256 và cấp phát.',
      data: {
        ticket: ticketResult,
        hmacDigestSnippet: expectedSig.slice(0, 32) + '...',
        timestamp
      }
    });
  } catch (err) {
    await conn.rollback();
    console.error('[Payment Simulate Signed Webhook] Error:', err);
    return res.status(500).json({ success: false, error: 'Internal server error.' });
  } finally {
    conn.release();
  }
});

/**
 * 3. Webhook nhận thông báo biến động số dư từ Cổng thanh toán / Ngân hàng (Napas247 / PayOS / SePay)
 * POST /api/payment/webhook
 * Bảo mật: Xác thực chữ ký số HMAC-SHA256
 */
router.post('/webhook', async (req, res) => {
  const { code, desc, data, signature } = req.body;
  const { ip, userAgent } = getClientInfo(req);

  // Kiểm tra chữ ký số HMAC-SHA256
  if (!signature || !data) {
    return res.status(400).json({ success: false, error: 'Missing signature or payload data.' });
  }

  try {
    const paymentSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!paymentSecret) {
      return res.status(500).json({ success: false, error: 'Webhook secret not configured.' });
    }
    // Sắp xếp các khóa và tạo chuỗi HMAC chuẩn hóa
    const sortedKeys = Object.keys(data).sort();
    const signString = sortedKeys.map(k => `${k}=${data[k]}`).join('&');
    const expectedSignature = crypto
      .createHmac('sha256', paymentSecret)
      .update(signString)
      .digest('hex');

    // Chống Timing Attack bằng timingSafeEqual
    const sigBuffer = Buffer.from(signature, 'hex');
    const expectedBuffer = Buffer.from(expectedSignature, 'hex');

    if (sigBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(sigBuffer, expectedBuffer)) {
      await logSecurityEvent({
        action: 'PAYMENT_WEBHOOK_TAMPERED',
        severity: 'CRITICAL',
        ipAddress: ip,
        userAgent,
        details: { receivedSignature: signature, expectedSignature }
      });
      return res.status(403).json({ success: false, error: 'Chữ ký số Webhook không hợp lệ! Bị từ chối vì bảo mật.' });
    }

    const { orderCode, amount } = data;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [orderRows] = await conn.execute(
        'SELECT * FROM orders WHERE order_code = ? FOR UPDATE',
        [orderCode]
      );

      if (orderRows.length === 0) {
        await conn.rollback();
        return res.status(404).json({ success: false, error: 'Order code not found.' });
      }

      const order = orderRows[0];

      if (order.status === 'PAID') {
        await conn.rollback();
        return res.json({ success: true, message: 'Order already marked as PAID.' });
      }

      if (order.status === 'EXPIRED' || order.status === 'CANCELLED') {
        await conn.rollback();
        return res.status(400).json({ success: false, error: `Order is already ${order.status}.` });
      }

      // Kiểm tra số tiền chuyển khoản
      if (Number(amount) < Number(order.amount)) {
        await conn.rollback();
        return res.status(400).json({ success: false, error: 'Số tiền thanh toán không đủ.' });
      }

      // Lấy thông tin người dùng
      const [userRows] = await conn.execute(
        'SELECT id, email, device_public_key FROM users WHERE id = ?',
        [order.user_id]
      );
      const user = userRows[0];

      // Ký số và xuất vé chính thức
      const ticketResult = await issueTicketOnPayment(conn, order, user);
      await recordPaymentLedger(conn, {
        gateway: 'WEBHOOK',
        gatewayTxId: `WH-${orderCode}`,
        orderId: order.id,
        orderCode,
        expectedAmount: order.amount,
        receivedAmount: amount,
        reconciliationStatus: 'MATCHED',
        ticketId: ticketResult.id,
        rawContent: `SECURE ${orderCode}`
      });

      await conn.commit();

      // Đôn người tiếp theo trong hàng đợi ảo vào phòng thanh toán
      cleanAndPromoteQueue(order.event_id).catch(err => console.error('[QueuePromote] Error:', err.message));
      createUserNotification({
        userId: order.user_id,
        type: 'PAYMENT',
        title: `Thanh toán thành công #${orderCode}`,
        message: `Vé ${ticketResult.ticket_code} đã được kích hoạt trong ví của bạn.`,
        metadata: { orderCode, ticketId: ticketResult.id, ticketCode: ticketResult.ticket_code }
      }).catch(() => {});

      await logSecurityEvent({
        userId: order.user_id,
        action: 'PAYMENT_SUCCESS_WEBHOOK',
        severity: 'INFO',
        ipAddress: ip,
        userAgent,
        details: { orderId: order.id, orderCode, ticketId: ticketResult.ticketId }
      });

      res.json({
        success: true,
        message: 'Thanh toán thành công. Vé điện tử đã được ký số và cấp phát.',
        data: ticketResult
      });
    } catch (err) {
      await conn.rollback();
      console.error('[Payment Webhook] Error:', err);
      res.status(500).json({ success: false, error: 'Internal server error while processing webhook.' });
    } finally {
      conn.release();
    }
  } catch (error) {
    console.error('[Payment Webhook] Outer error:', error);
    res.status(500).json({ success: false, error: 'Error processing webhook.' });
  }
});

/**
 * 3b. Webhook dành riêng cho SePay (Tự động gạch nợ từ biến động số dư ngân hàng)
 * POST /api/payment/sepay-webhook
 * Định dạng payload SePay: { id, gateway, accountNumber, content, transferType, transferAmount, ... }
 */
router.post('/sepay-webhook', async (req, res) => {
  const { ip, userAgent } = getClientInfo(req);
  const sepayData = req.body;

  console.log('[SePay Webhook] Received payload:', JSON.stringify(sepayData));

  // Công tắc mô phỏng sự cố Đứt cáp / Nghẽn Cổng nhận Webhook (Phục vụ Demo thực tế trên /lab):
  // Trả HTTP 504 để SePay đánh dấu webhook_success = 0 & xếp lịch Fibonacci Retry 33 phút -> Đơn treo PENDING thật 100%!
  const faultState = getWebhookFaultState();
  if (faultState.dropWebhookTimeout) {
    recordDroppedWebhookAttempt(sepayData);
    await logSecurityEvent({
      action: 'SEPAY_WEBHOOK_TIMEOUT_504_SIMULATED',
      severity: 'WARNING',
      ipAddress: ip,
      userAgent,
      details: {
        reason: 'Lab Webhook Congestion Switch is ON -> Returning HTTP 504 so client can recover via SePay API v2 Pull',
        content: sepayData?.content || sepayData?.description || null,
        referenceCode: sepayData?.referenceCode || sepayData?.reference_number || null,
        transferAmount: sepayData?.transferAmount ?? null
      }
    });
    return res.status(504).json({
      success: false,
      errorCode: 'WEBHOOK_GATEWAY_TIMEOUT_SIMULATED',
      error: 'Cổng nhận Webhook đang ở chế độ mô phỏng nghẽn mạng (HTTP 504). Hãy dùng SePay API Pull (/api/payment/verify-sepay) để khôi phục giao dịch!'
    });
  }

  // Phase 1 (FR-01, FR-02, FR-03): Bắt buộc xác thực Fail-Closed HMAC-SHA256 & Chống Replay Attack
  const sepaySigHeader = req.headers['x-sepay-signature'];
  const sepayTimestamp = req.headers['x-sepay-timestamp'];
  const webhookSecret = process.env.SEPAY_WEBHOOK_SECRET || process.env.PAYMENT_WEBHOOK_SECRET;

  if (!sepaySigHeader || !sepayTimestamp || !webhookSecret) {
    await logSecurityEvent({
      action: 'SEPAY_WEBHOOK_UNAUTHORIZED',
      severity: 'CRITICAL',
      ipAddress: ip,
      userAgent,
      details: { hasSignature: !!sepaySigHeader, hasTimestamp: !!sepayTimestamp }
    });
    return res.status(401).json({
      success: false,
      error: 'Chữ ký x-sepay-signature, x-sepay-timestamp và cấu hình bí mật là bắt buộc (Fail-Closed).'
    });
  }

  // Chống Replay Attack: kiểm tra timestamp không được lệch quá 5 phút (300 giây)
  const currentTime = Math.floor(Date.now() / 1000);
  const reqTime = parseInt(sepayTimestamp, 10);
  if (Number.isNaN(reqTime) || Math.abs(currentTime - reqTime) > 300) {
    await logSecurityEvent({
      action: 'SEPAY_WEBHOOK_REPLAY_ATTACK',
      severity: 'HIGH',
      ipAddress: ip,
      userAgent,
      details: { currentTime, reqTime }
    });
    return res.status(401).json({ success: false, error: 'Webhook timestamp expired (Replay Attack blocked).' });
  }

  // Tính toán lại chữ ký HMAC-SHA256 theo chuẩn SePay: {timestamp}.{raw_body}
  const rawBody = req.rawBody || JSON.stringify(req.body);
  const dataToSign = `${sepayTimestamp}.${rawBody}`;
  const computedHash = crypto.createHmac('sha256', webhookSecret).update(dataToSign).digest('hex');
  const expectedSig = `sha256=${computedHash}`;

  // So sánh an toàn chống Timing Attack
  const sigBuf = Buffer.from(String(sepaySigHeader));
  const expBuf = Buffer.from(expectedSig);

  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    await logSecurityEvent({
      action: 'SEPAY_WEBHOOK_INVALID_SIGNATURE',
      severity: 'CRITICAL',
      ipAddress: ip,
      userAgent,
      details: { received: sepaySigHeader }
    });
    return res.status(401).json({ success: false, error: 'Chữ ký HMAC-SHA256 không hợp lệ!' });
  }
  console.log('[SePay Webhook] HMAC-SHA256 signature verified successfully!');

  // Kiểm tra loại giao dịch: chỉ xử lý "in" (tiền vào)
  if (sepayData.transferType && sepayData.transferType.toLowerCase() !== 'in') {
    return res.json({ success: true, message: 'Bỏ qua giao dịch tiền ra (out).' });
  }

  // Trích xuất mã đơn hàng từ nội dung chuyển khoản (Hỗ trợ cả mã Base32 8 ký tự mới lẫn mã 6 số cũ)
  const content = (sepayData.content || sepayData.description || '').toUpperCase();
  const orderCode = extractOrderCodeFromContent(content);

  if (!orderCode) {
    console.warn('[SePay Webhook] Không tìm thấy mã đơn hàng trong nội dung:', content);
    return res.json({ success: false, message: 'Nội dung chuyển khoản không chứa mã đơn hàng hợp lệ.' });
  }

  const transferAmount = Number(sepayData.transferAmount || 0);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [orderRows] = await conn.execute(
      'SELECT * FROM orders WHERE order_code = ? FOR UPDATE',
      [orderCode]
    );

    if (orderRows.length === 0) {
      await conn.rollback();
      await recordPaymentLedger(pool, {
        gateway: 'SEPAY',
        gatewayTxId: sepayData.id ? `SEPAY-${sepayData.id}` : null,
        orderCode,
        expectedAmount: 0,
        receivedAmount: transferAmount,
        reconciliationStatus: 'ORPHAN_ORDER',
        rawContent: content
      });
      console.warn(`[SePay Webhook] Không tìm thấy đơn hàng với mã: ${orderCode}`);
      return res.json({ success: false, message: `Không tìm thấy mã đơn hàng ${orderCode}` });
    }

    const order = orderRows[0];
    const { primaryId: incomingGatewayTxId, aliasIds: incomingAliases } = buildSepayGatewayTxIds(sepayData);

    // Phân biệt rõ: (1) SePay bắn lặp lại CÙNG 1 mã giao dịch ngân hàng (kể cả khi đã được cứu trước đó qua API v2 Pull!)
    // vs (2) Giao dịch chuyển tiền THẬT thứ 2 trùng nội dung!
    const existingByAlias = await hasAnyGatewayTxAlias(conn, incomingAliases);
    if (existingByAlias) {
      await conn.rollback();
      await recordPaymentLedger(pool, {
        gateway: 'SEPAY',
        gatewayTxId: null,
        orderId: order.id,
        orderCode,
        expectedAmount: order.amount,
        receivedAmount: transferAmount,
        reconciliationStatus: 'DUPLICATE_IGNORED',
        ticketId: order.ticket_id,
        rawContent: content
      });
      return res.json({ success: true, message: 'Webhook lặp lại của cùng 1 giao dịch ngân hàng SePay đã xử lý trước đó (Idempotent).' });
    }

    if (order.status === 'PAID') {
      await conn.rollback();
      // Nếu có mã giao dịch ngân hàng MỚI KHÁC BIỆT chuyển trùng nội dung vào đơn đã PAID -> Tiền thừa thực tế, cần gắn cờ hoàn tiền!
      const isDistinctSecondTransfer = Boolean(incomingGatewayTxId);
      await recordPaymentLedger(pool, {
        gateway: 'SEPAY',
        gatewayTxId: incomingGatewayTxId,
        orderId: order.id,
        orderCode,
        expectedAmount: order.amount,
        receivedAmount: transferAmount,
        reconciliationStatus: isDistinctSecondTransfer ? 'OVERPAID_DUPLICATE' : 'DUPLICATE_IGNORED',
        ticketId: order.ticket_id,
        rawContent: content
      });
      if (isDistinctSecondTransfer) {
        await logSecurityEvent({
          userId: order.user_id,
          action: 'SEPAY_DUPLICATE_CONTENT_SECOND_TRANSFER',
          severity: 'WARNING',
          ipAddress: ip,
          userAgent,
          details: { orderCode, secondGatewayTxId: incomingGatewayTxId, surplusAmount: transferAmount }
        });
      }
      return res.json({
        success: true,
        message: isDistinctSecondTransfer
          ? 'Đơn đã PAID từ trước: Chặn xuất vé thứ 2 và đã ghi nhận khoản chuyển trùng nội dung (OVERPAID_DUPLICATE) vào sổ đối soát để hoàn tiền!'
          : 'Đơn hàng này đã được thanh toán trước đó (Chặn giao dịch trùng).'
      });
    }

    if (order.status === 'EXPIRED' || order.status === 'CANCELLED') {
      await conn.rollback();
      await recordPaymentLedger(pool, {
        gateway: 'SEPAY',
        gatewayTxId: sepayData.id ? `SEPAY-${sepayData.id}` : null,
        orderId: order.id,
        orderCode,
        expectedAmount: order.amount,
        receivedAmount: transferAmount,
        reconciliationStatus: 'EXPIRED_LATE_PAYMENT',
        rawContent: content
      });
      return res.json({ success: false, message: `Đơn hàng đã ở trạng thái ${order.status}. Đã ghi nhận vào sổ đối soát.` });
    }

    // Kiểm tra số tiền chuyển khoản
    if (transferAmount < Number(order.amount)) {
      await conn.rollback();
      await recordPaymentLedger(pool, {
        gateway: 'SEPAY',
        gatewayTxId: sepayData.id ? `SEPAY-${sepayData.id}` : null,
        orderId: order.id,
        orderCode,
        expectedAmount: order.amount,
        receivedAmount: transferAmount,
        reconciliationStatus: 'AMOUNT_MISMATCH',
        rawContent: content
      });
      console.warn(`[SePay Webhook] Số tiền không đủ: chuyển ${transferAmount}, cần ${order.amount}`);
      return res.json({ success: false, message: 'Số tiền chuyển khoản không đủ. Đã chuyển sang sổ đối soát.' });
    }

    // Chặn mã giao dịch ngân hàng SePay trùng lặp ở cấp độ Unique Key / Reference Alias
    if (incomingAliases.length > 0) {
      const dupTx = await hasAnyGatewayTxAlias(conn, incomingAliases);
      if (dupTx) {
        await conn.rollback();
        return res.json({ success: true, message: 'Mã giao dịch SePay đã được xử lý trước đó (Idempotent).' });
      }
    }

    // Lấy thông tin người mua vé
    const [userRows] = await conn.execute(
      'SELECT id, email, device_public_key FROM users WHERE id = ?',
      [order.user_id]
    );
    const user = userRows[0];

    // Ký số ECDSA P-256 và xuất vé chính thức
    const ticketResult = await issueTicketOnPayment(conn, order, user);
    await recordPaymentLedger(conn, {
      gateway: 'SEPAY',
      gatewayTxId: incomingGatewayTxId || `SEPAY-ORD-${orderCode}`,
      orderId: order.id,
      orderCode,
      expectedAmount: order.amount,
      receivedAmount: transferAmount,
      reconciliationStatus: transferAmount > Number(order.amount) ? 'AMOUNT_MISMATCH' : 'MATCHED',
      ticketId: ticketResult.id,
      rawContent: content
    });

    await conn.commit();

    // Tự động đôn người tiếp theo trong phòng chờ ảo
    cleanAndPromoteQueue(order.event_id).catch(err => console.error('[QueuePromote] Error:', err.message));
    createUserNotification({
      userId: order.user_id,
      type: 'PAYMENT',
      title: `SePay xác nhận thanh toán #${orderCode}`,
      message: `Đã nhận ${Number(transferAmount).toLocaleString('vi-VN')} ₫. Vé ${ticketResult.ticket_code} (${ticketResult.event_title || ''}) đã sẵn sàng trong ví.`,
      metadata: { orderCode, ticketId: ticketResult.id, ticketCode: ticketResult.ticket_code }
    }).catch(() => {});

    await logSecurityEvent({
      userId: order.user_id,
      action: 'SEPAY_PAYMENT_SUCCESS',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: {
        orderId: order.id,
        orderCode,
        transferAmount,
        ticketId: ticketResult.id || ticketResult.ticketId,
        sepayTransactionId: sepayData.id
      }
    });

    console.log(`[SePay Webhook] Thanh toán thành công cho đơn #${orderCode}, đã xuất vé ${ticketResult.ticket_code || ticketResult.ticketCode}`);

    // SePay yêu cầu trả về HTTP 200 JSON { success: true }
    return res.status(200).json({
      success: true,
      message: 'Xác thực thanh toán SePay thành công. Vé đã được ký số và cấp phát.',
      data: ticketResult
    });
  } catch (err) {
    await conn.rollback();
    console.error('[SePay Webhook] Error:', err);
    return res.status(500).json({ success: false, error: 'Internal Server Error' });
  } finally {
    conn.release();
  }
});

/**
 * 4. Giả lập thanh toán tức thì (Dành cho Demo / Báo cáo đồ án / Sandbox Test)
 * POST /api/payment/simulate-transfer
 * Người dùng hoặc giảng viên bấm nút "Giả lập quét mã và chuyển khoản" trên app hoặc Postman
 */
router.post('/simulate-transfer', authenticateToken, async (req, res) => {
  const { orderId, orderCode } = req.body;
  const { ip, userAgent } = getClientInfo(req);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    let query = 'SELECT * FROM orders WHERE ';
    let params = [];
    if (orderId) {
      query += 'id = ? FOR UPDATE';
      params.push(orderId);
    } else if (orderCode) {
      query += 'order_code = ? FOR UPDATE';
      params.push(orderCode);
    } else {
      await conn.rollback();
      return res.status(400).json({ success: false, error: 'orderId or orderCode required.' });
    }

    const [orders] = await conn.execute(query, params);
    if (orders.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: 'Order not found.' });
    }

    const order = orders[0];

    if (order.status === 'PAID') {
      await conn.rollback();
      return res.json({ success: true, message: 'Đơn hàng đã được thanh toán trước đó.' });
    }

    if (order.status === 'EXPIRED' || order.status === 'CANCELLED') {
      await conn.rollback();
      return res.status(400).json({ success: false, error: `Đơn hàng đã ở trạng thái ${order.status}.` });
    }

    const [userRows] = await conn.execute(
      'SELECT id, email, device_public_key FROM users WHERE id = ?',
      [order.user_id]
    );
    const user = userRows[0];

    // Xuất vé an toàn
    const ticketResult = await issueTicketOnPayment(conn, order, user);
    await recordPaymentLedger(conn, {
      gateway: 'SANDBOX',
      gatewayTxId: `SIM-${order.order_code}`,
      orderId: order.id,
      orderCode: order.order_code,
      expectedAmount: order.amount,
      receivedAmount: order.amount,
      reconciliationStatus: 'MATCHED',
      ticketId: ticketResult.id,
      rawContent: `SECURE ${order.order_code}`
    });

    await conn.commit();

    // Kích hoạt hàng đợi đôn người tiếp theo
    cleanAndPromoteQueue(order.event_id).catch(err => console.error('[QueuePromote] Error:', err.message));
    createUserNotification({
      userId: order.user_id,
      type: 'PAYMENT',
      title: `Đặt vé thành công #${order.order_code}`,
      message: `Vé ${ticketResult.ticket_code} (${ticketResult.event_title || ''}) đã được cấp phát vào ví của bạn.`,
      metadata: { orderCode: order.order_code, ticketId: ticketResult.id, ticketCode: ticketResult.ticket_code }
    }).catch(() => {});

    await logSecurityEvent({
      userId: order.user_id,
      action: 'PAYMENT_SIMULATED_SUCCESS',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: { orderId: order.id, orderCode: order.order_code, ticketId: ticketResult.id || ticketResult.ticketId }
    });

    res.json({
      success: true,
      message: '⚡ [Sandbox] Giả lập nhận tiền thành công! Vé đã được ký số và đưa vào ví.',
      data: ticketResult
    });
  } catch (err) {
    await conn.rollback();
    console.error('[Payment Simulate] Error:', err);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  } finally {
    conn.release();
  }
});

/**
 * 5. Hủy đơn thanh toán & giải phóng lượt phòng chờ ảo ngay lập tức cho người tiếp theo
 * POST /api/payment/cancel-order
 */
router.post('/cancel-order', authenticateToken, async (req, res) => {
  const { orderId } = req.body || {};
  if (!orderId) {
    return res.status(400).json({ success: false, error: 'orderId is required.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(
      'SELECT id, event_id, user_id, status FROM orders WHERE id = ? AND user_id = ? FOR UPDATE',
      [orderId, req.user.id]
    );
    if (rows.length > 0) {
      const order = rows[0];
      if (order.status === 'PENDING') {
        await conn.execute("UPDATE orders SET status = 'CANCELLED' WHERE id = ?", [order.id]);
        await conn.execute('UPDATE events SET available_tickets = available_tickets + 1 WHERE id = ?', [order.event_id]);
      }
      await conn.execute(
        "UPDATE checkout_queue SET status = 'CANCELLED' WHERE event_id = ? AND user_id = ? AND status = 'ACTIVE'",
        [order.event_id, req.user.id]
      );
      await conn.commit();
      cleanAndPromoteQueue(order.event_id).catch(err => console.error('[QueuePromote] Error:', err.message));
    } else {
      await conn.rollback();
    }
    res.json({ success: true, message: 'Đã hủy đơn và nhường lượt phòng chờ.' });
  } catch (err) {
    await conn.rollback();
    console.error('[Payment Cancel] Error:', err);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  } finally {
    conn.release();
  }
});

/**
 * 5b. Mô phỏng kịch bản: Tiền ĐÃ chuyển khoản về tài khoản MB Bank trên SePay thành công,
 * NHƯNG thông báo Webhook từ SePay bị nghẽn mạng / rớt gói tin (Đơn hàng vẫn treo ở trạng thái PENDING).
 * POST /api/payment/simulate-congested-webhook
 */
router.post('/simulate-congested-webhook', authenticateToken, async (req, res) => {
  const { orderId, orderCode, customAmount } = req.body || {};
  const { ip, userAgent } = getClientInfo(req);

  if (!orderId && !orderCode) {
    return res.status(400).json({ success: false, error: 'orderId or orderCode is required.' });
  }

  try {
    const query = orderId
      ? 'SELECT * FROM orders WHERE id = ?'
      : 'SELECT * FROM orders WHERE order_code = ?';
    const [rows] = await pool.execute(query, [orderId || orderCode]);
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Order not found.' });
    }
    const order = rows[0];
    if (order.user_id !== req.user.id && !['STAFF', 'ORGANIZER', 'ADMIN'].includes(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    const amountIn = customAmount != null ? Number(customAmount) : Number(order.amount);
    const bankTx = recordCongestedSepayBankTransfer({
      orderCode: order.order_code,
      amountIn,
      accountNumber: BANK_ACCOUNT_NO,
      bankBrandName: BANK_ID
    });

    await logSecurityEvent({
      userId: req.user.id,
      action: 'SEPAY_WEBHOOK_CONGESTION_SIMULATED',
      severity: 'WARNING',
      ipAddress: ip,
      userAgent,
      details: {
        orderId: order.id,
        orderCode: order.order_code,
        orderStatusStill: order.status,
        sepayTxId: bankTx.id,
        amountIn
      }
    });

    return res.json({
      success: true,
      message: `Tiền (${amountIn.toLocaleString('vi-VN')} ₫) đã về sao kê MB Bank / SePay (Mã GD: FT-${bankTx.id}), nhưng Webhook bị nghẽn mạng nên đơn #${order.order_code} vẫn đang treo '${order.status}'!`,
      data: {
        orderId: order.id,
        orderCode: order.order_code,
        orderStatus: order.status,
        expectedAmount: Number(order.amount),
        settledBankTransaction: bankTx
      }
    });
  } catch (err) {
    console.error('[Payment Simulate Congested Webhook] Error:', err);
    return res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * 5c. Chủ động gọi API SePay (`GET https://my.sepay.vn/userapi/transactions/list`) để kiểm tra & khôi phục giao dịch
 * khi thông báo Webhook bị nghẽn, tiền đã về ngân hàng nhưng đơn vẫn chưa báo PAID.
 * POST /api/payment/verify-sepay
 */
router.post('/verify-sepay', authenticateToken, verifySepayRateLimiter, async (req, res) => {
  const { orderId, orderCode } = req.body || {};
  const { ip, userAgent } = getClientInfo(req);

  if (!orderId && !orderCode) {
    return res.status(400).json({ success: false, error: 'orderId or orderCode is required.' });
  }

  // Bước 1: Tra cứu thông tin đơn trước để lấy order_code chuẩn
  let targetOrderCode = orderCode;
  try {
    const preQuery = orderId
      ? 'SELECT id, order_code, user_id FROM orders WHERE id = ?'
      : 'SELECT id, order_code, user_id FROM orders WHERE order_code = ?';
    const [preRows] = await pool.execute(preQuery, [orderId || orderCode]);
    if (preRows.length === 0) {
      return res.status(404).json({ success: false, error: 'Order not found.' });
    }
    if (preRows[0].user_id !== req.user.id && !['STAFF', 'ORGANIZER', 'ADMIN'].includes(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }
    targetOrderCode = preRows[0].order_code;
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Internal server error.' });
  }

  // Bước 2: Chủ động gọi REST API SePay kéo danh sách giao dịch ngân hàng mới nhất
  const sepayLookup = await findSepayTransactionForOrderCode(targetOrderCode, BANK_ACCOUNT_NO);
  const candidateTxs = sepayLookup.matchingTransactions || [];

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const lockQuery = orderId
      ? 'SELECT * FROM orders WHERE id = ? FOR UPDATE'
      : 'SELECT * FROM orders WHERE order_code = ? FOR UPDATE';
    const [orderRows] = await conn.execute(lockQuery, [orderId || targetOrderCode]);
    if (orderRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: 'Order not found.' });
    }

    const order = orderRows[0];

    // Nếu đơn đã PAID trước đó -> kiểm tra xem có phát sinh giao dịch chuyển tiền thừa thứ 2 cùng nội dung không, rồi trả về vé hiện có
    if (order.status === 'PAID' && order.ticket_id) {
      for (const extraTx of candidateTxs) {
        const { primaryId: extraGwId, aliasIds: extraAliases } = buildSepayGatewayTxIds(extraTx);
        const seen = await hasAnyGatewayTxAlias(conn, extraAliases);
        if (!seen && extraGwId) {
          await recordPaymentLedger(pool, {
            gateway: 'SEPAY_API_PULL',
            gatewayTxId: extraGwId,
            orderId: order.id,
            orderCode: order.order_code,
            expectedAmount: order.amount,
            receivedAmount: Number(extraTx.amount_in ?? extraTx.transferAmount ?? 0),
            reconciliationStatus: 'OVERPAID_DUPLICATE',
            ticketId: order.ticket_id,
            rawContent: String(extraTx.transaction_content || extraTx.content || '')
          });
        }
      }
      const [ticketRows] = await conn.execute(
        `SELECT t.id, t.ticket_code, t.event_id, t.status, t.issued_at, t.issued_timestamp,
                t.server_signature, t.nonce, t.qr_secret_seed, t.device_bound_public_key,
                e.title as event_title, e.location as event_location, e.start_time as event_start_time
         FROM tickets t JOIN events e ON t.event_id = e.id WHERE t.id = ?`,
        [order.ticket_id]
      );
      await conn.rollback();
      return res.json({
        success: true,
        alreadyPaid: true,
        foundOnSepay: true,
        recoveredFromWebhookCongestion: false,
        message: 'Đơn hàng này đã được xác nhận thanh toán và cấp vé.',
        data: {
          orderCode: order.order_code,
          status: 'PAID',
          sepayApiVersion: sepayLookup.apiVersion,
          liveApiCalled: sepayLookup.liveApiCalled,
          sepayEndpoint: sepayLookup.endpointQueried,
          ticket: ticketRows[0] || null
        }
      });
    }

    // Lọc lấy giao dịch SePay chưa từng được ghi sổ (Hỗ trợ khách lần 1 chuyển thiếu tiền, lần 2 chuyển lại đủ tiền cùng nội dung!)
    let matchedTx = null;
    for (const tx of candidateTxs) {
      const { aliasIds } = buildSepayGatewayTxIds(tx);
      const seen = await hasAnyGatewayTxAlias(conn, aliasIds);
      if (!seen) {
        matchedTx = tx;
        break;
      }
    }
    if (!matchedTx && candidateTxs.length > 0) {
      matchedTx = candidateTxs[0];
    }

    // Nếu chưa tìm thấy tiền vào trên SePay
    if (!matchedTx) {
      await conn.rollback();
      return res.json({
        success: false,
        foundOnSepay: false,
        message: `Đã gọi trực tiếp SePay Live API (${sepayLookup.apiVersion || 'v2'}) kiểm tra TK ${BANK_ACCOUNT_NO}: Hiện chưa có giao dịch tiền vào khớp nội dung 'SECURE ${order.order_code}'.`,
        data: {
          orderCode: order.order_code,
          status: order.status,
          sepayApiVersion: sepayLookup.apiVersion,
          liveApiCalled: sepayLookup.liveApiCalled,
          sepayEndpoint: sepayLookup.endpointQueried,
          liveApiConfigured: sepayLookup.liveApiConfigured
        }
      });
    }

    const { primaryId: gatewayTxId, aliasIds: matchedAliases } = buildSepayGatewayTxIds(matchedTx);
    const receivedAmount = Number(matchedTx.amount_in ?? matchedTx.transferAmount ?? 0);
    const rawContent = String(matchedTx.transaction_content || matchedTx.content || `SECURE ${order.order_code}`);

    // Chống tiêu thụ trùng 1 mã giao dịch SePay (kiểm tra cả SEPAY-REF-FT... và SEPAY-<id>)
    const existingLedger = await hasAnyGatewayTxAlias(conn, matchedAliases);
    if (existingLedger) {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        foundOnSepay: true,
        errorCode: 'DUPLICATE_SEPAY_TX_BLOCKED',
        error: `Giao dịch ngân hàng ${existingLedger.gateway_tx_id} đã được đối soát trước đó (${existingLedger.reconciliation_status}). Chặn xuất vé trùng!`
      });
    }

    // Kiểm tra chuyển thiếu tiền
    if (receivedAmount < Number(order.amount)) {
      await conn.rollback();
      await recordPaymentLedger(pool, {
        gateway: 'SEPAY_API_PULL',
        gatewayTxId,
        orderId: order.id,
        orderCode: order.order_code,
        expectedAmount: order.amount,
        receivedAmount,
        reconciliationStatus: 'AMOUNT_MISMATCH',
        rawContent
      });
      await logSecurityEvent({
        userId: order.user_id,
        action: 'SEPAY_PULL_AMOUNT_MISMATCH',
        severity: 'WARNING',
        ipAddress: ip,
        userAgent,
        details: { orderCode: order.order_code, expected: Number(order.amount), receivedAmount, gatewayTxId }
      });
      return res.status(400).json({
        success: false,
        foundOnSepay: true,
        errorCode: 'AMOUNT_MISMATCH',
        error: `Phát hiện giao dịch trên SePay nhưng số tiền chuyển (${receivedAmount.toLocaleString('vi-VN')} ₫) nhỏ hơn giá vé (${Number(order.amount).toLocaleString('vi-VN')} ₫). Đã chuyển vào sổ đối soát!`
      });
    }

    // Kiểm tra đơn đã hết hạn giữ ghế trước đó
    if (order.status === 'EXPIRED' || order.status === 'CANCELLED') {
      await conn.rollback();
      await recordPaymentLedger(pool, {
        gateway: 'SEPAY_API_PULL',
        gatewayTxId,
        orderId: order.id,
        orderCode: order.order_code,
        expectedAmount: order.amount,
        receivedAmount,
        reconciliationStatus: 'EXPIRED_LATE_PAYMENT',
        rawContent
      });
      return res.status(400).json({
        success: false,
        foundOnSepay: true,
        errorCode: 'EXPIRED_LATE_PAYMENT',
        error: `Tìm thấy tiền về trên SePay nhưng đơn #${order.order_code} đã ở trạng thái ${order.status}. Hệ thống đã ghi vào sổ đối soát để hoàn tiền!`
      });
    }

    // KHÔI PHỤC THÀNH CÔNG GIAO DỊCH BỊ NGHẼN WEBHOOK -> KÝ SỐ ECDSA P-256 & CẤP VÉ!
    const [userRows] = await conn.execute(
      'SELECT id, email, device_public_key FROM users WHERE id = ?',
      [order.user_id]
    );
    const user = userRows[0];
    const ticketResult = await issueTicketOnPayment(conn, order, user);

    await recordPaymentLedger(conn, {
      gateway: 'SEPAY_API_PULL',
      gatewayTxId,
      orderId: order.id,
      orderCode: order.order_code,
      expectedAmount: order.amount,
      receivedAmount,
      reconciliationStatus: receivedAmount > Number(order.amount) ? 'AMOUNT_MISMATCH' : 'MATCHED',
      ticketId: ticketResult.id,
      rawContent
    });

    await conn.commit();

    cleanAndPromoteQueue(order.event_id).catch(() => {});
    createUserNotification({
      userId: order.user_id,
      type: 'PAYMENT',
      title: `Khôi phục giao dịch SePay #${order.order_code} thành công`,
      message: `Hệ thống đã chủ động truy vấn SePay API, xác nhận khoản chuyển ${receivedAmount.toLocaleString('vi-VN')} ₫ và cấp vé ${ticketResult.ticket_code}.`,
      metadata: { orderCode: order.order_code, ticketId: ticketResult.id, gatewayTxId }
    }).catch(() => {});

    await logSecurityEvent({
      userId: order.user_id,
      action: 'SEPAY_PULL_RECOVERY_SUCCESS',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: {
        orderId: order.id,
        orderCode: order.order_code,
        gatewayTxId,
        receivedAmount,
        ticketId: ticketResult.id,
        source: matchedTx.source
      }
    });

    return res.json({
      success: true,
      foundOnSepay: true,
      recoveredFromWebhookCongestion: true,
      message: `Đã đối chiếu trực tiếp SePay API ${sepayLookup.apiVersion || 'v2'} (${gatewayTxId}): Xác nhận tiền đã về! Vé ${ticketResult.ticket_code} vừa được ký số ECDSA P-256 và cấp phát.`,
      data: {
        orderCode: order.order_code,
        status: 'PAID',
        gatewayTxId,
        sepayApiVersion: sepayLookup.apiVersion,
        liveApiCalled: sepayLookup.liveApiCalled,
        sepayEndpoint: sepayLookup.endpointQueried,
        sepayTransaction: matchedTx,
        ticket: ticketResult
      }
    });
  } catch (err) {
    await conn.rollback();
    console.error('[Payment Verify SePay] Error:', err);
    return res.status(500).json({ success: false, error: 'Internal server error during SePay verification.' });
  } finally {
    conn.release();
  }
});

/**
 * 6. Đối soát giao dịch tự động 3 bên: Sổ cái Ngân hàng (payment_transactions) ↔ Đơn hàng (orders) ↔ Vé cấp phát (tickets)
 * GET /api/payment/reconciliation (RBAC: ORGANIZER, ADMIN)
 */
async function buildReconciliationReport() {
  // Tự động đồng bộ các đơn PAID cũ (trước khi có bảng payment_transactions) vào sổ đối soát
  await pool.execute(`
    INSERT IGNORE INTO payment_transactions (
      id, gateway, gateway_tx_id, order_id, order_code,
      expected_amount, received_amount, reconciliation_status, ticket_id, raw_content, created_at
    )
    SELECT UUID(), 'LEGACY_SYNC', CONCAT('ORD-', o.order_code), o.id, o.order_code,
           o.amount, o.amount, 'MATCHED', o.ticket_id, o.transfer_content, COALESCE(o.paid_at, o.created_at)
    FROM orders o
    WHERE o.status = 'PAID'
      AND NOT EXISTS (
        SELECT 1 FROM payment_transactions pt WHERE pt.order_id = o.id
      )
  `);

  const [paidOrderStats] = await pool.execute(
    `SELECT COUNT(*) as paidOrdersCount,
            COALESCE(SUM(amount), 0) as totalOrderPaidAmount,
            SUM(CASE WHEN ticket_id IS NULL THEN 1 ELSE 0 END) as paidOrdersWithoutTicket
     FROM orders WHERE status = 'PAID'`
  );

  const [ledgerStats] = await pool.execute(
    `SELECT COUNT(*) as totalBankTx,
            SUM(CASE WHEN reconciliation_status = 'MATCHED' THEN 1 ELSE 0 END) as matchedCount,
            SUM(CASE WHEN reconciliation_status IN ('AMOUNT_MISMATCH', 'EXPIRED_LATE_PAYMENT', 'ORPHAN_ORDER', 'OVERPAID_DUPLICATE') AND resolved = 0 THEN 1 ELSE 0 END) as discrepancyCount,
            SUM(CASE WHEN reconciliation_status = 'DUPLICATE_IGNORED' THEN 1 ELSE 0 END) as duplicateBlockedCount,
            COALESCE(SUM(CASE WHEN reconciliation_status = 'MATCHED' THEN received_amount ELSE 0 END), 0) as matchedBankAmount
     FROM payment_transactions`
  );

  const [txRows] = await pool.execute(
    `SELECT pt.id, pt.gateway, pt.gateway_tx_id, pt.order_id, pt.order_code,
            pt.expected_amount, pt.received_amount, pt.reconciliation_status,
            pt.ticket_id, pt.resolved, pt.raw_content, pt.created_at,
            o.status as order_status, e.title as event_title, t.ticket_code
     FROM payment_transactions pt
     LEFT JOIN orders o ON pt.order_id = o.id
     LEFT JOIN events e ON o.event_id = e.id
     LEFT JOIN tickets t ON COALESCE(pt.ticket_id, o.ticket_id) = t.id
     ORDER BY pt.created_at DESC
     LIMIT 40`
  );

  const os = paidOrderStats[0] || {};
  const ls = ledgerStats[0] || {};
  const totalOrderPaidAmount = Number(os.totalOrderPaidAmount || 0);
  const matchedBankAmount = Number(ls.matchedBankAmount || 0);
  const paidWithoutTicket = Number(os.paidOrdersWithoutTicket || 0);
  const discrepancyCount = Number(ls.discrepancyCount || 0);

  return {
    summary: {
      totalBankTx: Number(ls.totalBankTx || 0),
      matchedCount: Number(ls.matchedCount || 0),
      discrepancyCount,
      duplicateBlockedCount: Number(ls.duplicateBlockedCount || 0),
      matchedBankAmount,
      totalOrderPaidAmount,
      paidOrdersCount: Number(os.paidOrdersCount || 0),
      paidOrdersWithoutTicket: paidWithoutTicket,
      ledgerBalanced: Math.abs(totalOrderPaidAmount - matchedBankAmount) < 1 && paidWithoutTicket === 0 && discrepancyCount === 0
    },
    transactions: txRows.map(r => ({
      id: r.id,
      gateway: r.gateway,
      gatewayTxId: r.gateway_tx_id,
      orderId: r.order_id,
      orderCode: r.order_code,
      expectedAmount: Number(r.expected_amount || 0),
      receivedAmount: Number(r.received_amount || 0),
      reconciliationStatus: r.reconciliation_status,
      resolved: Boolean(r.resolved),
      orderStatus: r.order_status || 'UNKNOWN',
      eventTitle: r.event_title || 'Giao dịch vãng lai / Không rõ sự kiện',
      ticketCode: r.ticket_code || null,
      rawContent: r.raw_content,
      createdAt: r.created_at
    }))
  };
}

router.get('/reconciliation', authenticateToken, authorizeRoles('ORGANIZER', 'ADMIN'), async (req, res) => {
  try {
    const report = await buildReconciliationReport();
    res.json({ success: true, data: report });
  } catch (err) {
    console.error('[Payment Reconciliation] Error:', err);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Quét đồng bộ chủ động từ SePay API: Tự động phát hiện các giao dịch tiền đã về sao kê ngân hàng
 * nhưng bị rớt/nghẽn Webhook để tự động cấp vé (nếu đơn còn PENDING & đủ tiền) hoặc gắn cờ lệch đối soát.
 */
async function sweepSepayStatementForDroppedWebhooks() {
  let recoveredOrdersCount = 0;
  let newlyFlaggedAnomalies = 0;

  const pulled = await pullRecentSepayTransactions({ accountNumber: BANK_ACCOUNT_NO, limit: 35 });
  for (const tx of pulled.transactions) {
    const amountIn = Number(tx.amount_in ?? tx.transferAmount ?? 0);
    if (amountIn <= 0) continue;

    const { primaryId: gatewayTxId, aliasIds } = buildSepayGatewayTxIds(tx);
    if (!gatewayTxId) continue;
    const exists = await hasAnyGatewayTxAlias(pool, aliasIds);
    if (exists) continue;

    const rawContent = String(tx.transaction_content || tx.content || '');
    const orderCode = extractOrderCodeFromContent(rawContent);
    if (!orderCode) continue;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [ordRows] = await conn.execute('SELECT * FROM orders WHERE order_code = ? FOR UPDATE', [orderCode]);
      if (ordRows.length === 0) {
        await conn.rollback();
        await recordPaymentLedger(pool, {
          gateway: 'SEPAY_API_PULL',
          gatewayTxId,
          orderCode,
          expectedAmount: 0,
          receivedAmount: amountIn,
          reconciliationStatus: 'ORPHAN_ORDER',
          rawContent
        });
        newlyFlaggedAnomalies++;
        continue;
      }

      const order = ordRows[0];
      if (order.status === 'PAID') {
        await conn.rollback();
        // Giao dịch ngân hàng MỚI (gatewayTxId chưa có trong sổ) nhưng đơn đã PAID -> Chuyển tiền trùng nội dung lần 2, cần hoàn tiền!
        await recordPaymentLedger(pool, {
          gateway: 'SEPAY_API_PULL',
          gatewayTxId,
          orderId: order.id,
          orderCode,
          expectedAmount: order.amount,
          receivedAmount: amountIn,
          reconciliationStatus: 'OVERPAID_DUPLICATE',
          ticketId: order.ticket_id,
          rawContent
        });
        newlyFlaggedAnomalies++;
        continue;
      }

      if (amountIn < Number(order.amount)) {
        await conn.rollback();
        await recordPaymentLedger(pool, {
          gateway: 'SEPAY_API_PULL',
          gatewayTxId,
          orderId: order.id,
          orderCode,
          expectedAmount: order.amount,
          receivedAmount: amountIn,
          reconciliationStatus: 'AMOUNT_MISMATCH',
          rawContent
        });
        newlyFlaggedAnomalies++;
        continue;
      }

      if (order.status === 'EXPIRED' || order.status === 'CANCELLED') {
        await conn.rollback();
        await recordPaymentLedger(pool, {
          gateway: 'SEPAY_API_PULL',
          gatewayTxId,
          orderId: order.id,
          orderCode,
          expectedAmount: order.amount,
          receivedAmount: amountIn,
          reconciliationStatus: 'EXPIRED_LATE_PAYMENT',
          rawContent
        });
        newlyFlaggedAnomalies++;
        continue;
      }

      // Đơn đang PENDING bị nghẽn Webhook + Tiền về đủ -> Tự động khôi phục & cấp vé!
      const [uRows] = await conn.execute('SELECT id, email, device_public_key FROM users WHERE id = ?', [order.user_id]);
      const ticketResult = await issueTicketOnPayment(conn, order, uRows[0]);
      await recordPaymentLedger(conn, {
        gateway: 'SEPAY_API_PULL',
        gatewayTxId,
        orderId: order.id,
        orderCode,
        expectedAmount: order.amount,
        receivedAmount: amountIn,
        reconciliationStatus: amountIn > Number(order.amount) ? 'AMOUNT_MISMATCH' : 'MATCHED',
        ticketId: ticketResult.id,
        rawContent
      });
      await conn.commit();
      recoveredOrdersCount++;

      createUserNotification({
        userId: order.user_id,
        type: 'PAYMENT',
        title: `Đối soát SePay tự động cấp vé #${orderCode}`,
        message: `Hệ thống đối soát SePay đã khôi phục giao dịch bị nghẽn thông báo và cấp vé ${ticketResult.ticket_code}.`,
        metadata: { orderCode, ticketId: ticketResult.id, gatewayTxId }
      }).catch(() => {});
    } catch (e) {
      await conn.rollback();
    } finally {
      conn.release();
    }
  }

  return {
    recoveredOrdersCount,
    newlyFlaggedAnomalies,
    liveApiConfigured: pulled.liveApiConfigured
  };
}

/**
 * Chạy phiên đối soát chủ động (Quét SePay API Pull + Đối chiếu 3 sổ cái) hoặc xử lý giao dịch lệch
 * POST /api/payment/reconciliation/run
 */
router.post('/reconciliation/run', authenticateToken, authorizeRoles('ORGANIZER', 'ADMIN'), async (req, res) => {
  const { resolveTxId } = req.body || {};
  const { ip, userAgent } = getClientInfo(req);

  try {
    if (resolveTxId) {
      await pool.execute(
        'UPDATE payment_transactions SET resolved = 1 WHERE id = ?',
        [resolveTxId]
      );
    }

    const sweepResult = await sweepSepayStatementForDroppedWebhooks();
    const report = await buildReconciliationReport();
    report.summary.recoveredOrdersCount = sweepResult.recoveredOrdersCount;

    await logSecurityEvent({
      userId: req.user.id,
      action: resolveTxId ? 'PAYMENT_DISCREPANCY_RESOLVED' : 'PAYMENT_RECONCILIATION_EXECUTED',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: {
        resolveTxId: resolveTxId || null,
        recoveredFromSepayPull: sweepResult.recoveredOrdersCount,
        newlyFlaggedAnomalies: sweepResult.newlyFlaggedAnomalies,
        matchedCount: report.summary.matchedCount,
        discrepancyCount: report.summary.discrepancyCount,
        duplicateBlockedCount: report.summary.duplicateBlockedCount,
        ledgerBalanced: report.summary.ledgerBalanced
      }
    });

    const recoveryNote = sweepResult.recoveredOrdersCount > 0
      ? ` Đã tự động khôi phục & xuất vé cho ${sweepResult.recoveredOrdersCount} đơn bị nghẽn Webhook từ SePay!`
      : '';

    res.json({
      success: true,
      message: resolveTxId
        ? 'Đã xác nhận xử lý chênh lệch giao dịch trên sổ đối soát.'
        : `Đã hoàn tất đối soát 3 bên & đồng bộ sao kê SePay.${recoveryNote}`,
      data: report
    });
  } catch (err) {
    console.error('[Payment Reconciliation Run] Error:', err);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

export default router;

