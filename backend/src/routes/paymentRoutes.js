import express from 'express';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';
import { authenticateToken, getClientInfo } from '../middlewares/authMiddleware.js';
import { consumeClientNonce } from '../middlewares/securityMiddleware.js';
import {
  signPayload,
  createTicketCanonicalString,
  generateSecureNonce,
  verifyDeviceSignature
} from '../services/cryptoService.js';
import { verifyCheckoutPass, cleanAndPromoteQueue } from '../services/queueService.js';
import { logSecurityEvent } from '../services/auditService.js';
import { generateVietQrEmvco } from '../services/vietqrService.js';
import {
  MAX_ACTIVE_TICKETS_PER_EVENT,
  getZoneTier,
  computeTierPrice,
  parseTicketSeat
} from '../config/ticketTiers.js';

const router = express.Router();

const BANK_ID = process.env.BANK_ID || 'MB';
const BANK_BIN = process.env.BANK_BIN || '970422';
const BANK_ACCOUNT_NO = process.env.BANK_ACCOUNT_NO || '0696961698888';
const BANK_ACCOUNT_NAME = process.env.BANK_ACCOUNT_NAME || 'MB BANK';
const VIETQR_TEMPLATE = process.env.VIETQR_TEMPLATE || 'compact2';

/**
 * Idempotent migration: bổ sung cột seat_zone và seat_number vào bảng orders nếu chưa có
 */
export async function ensureOrderColumns() {
  const columns = [
    'ALTER TABLE orders ADD COLUMN seat_zone VARCHAR(32) NULL',
    'ALTER TABLE orders ADD COLUMN seat_number VARCHAR(16) NULL'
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
}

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
 * 1. Tạo đơn hàng và mã thanh toán VietQR động (Có xác thực chữ ký phần cứng TEE & Anti-Replay)
 * POST /api/payment/create-vietqr
 */
router.post('/create-vietqr', authenticateToken, async (req, res) => {
  const { eventId, passToken, clientNonce, timestamp, deviceSignature, seatZone, seatNumber } = req.body;
  const { ip, userAgent } = getClientInfo(req);

  if (!eventId) {
    return res.status(400).json({ success: false, error: 'eventId is required.' });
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
      'SELECT id, title, available_tickets, ticket_price, status FROM events WHERE id = ? FOR UPDATE',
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
    // Sinh order_code ngẫu nhiên 6 chữ số
    const orderCode = String(Math.floor(100000 + Math.random() * 900000));
    const transferContent = `SECURE ${orderCode}`;
    const amount = computeTierPrice(event.ticket_price, tier.multiplier);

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
        qr_image_url, transfer_content, expires_at, seat_zone, seat_number
      ) VALUES (?, ?, ?, ?, ?, 'PENDING', 'VIETQR', ?, ?, ?, ?, ?)`,
      [orderId, orderCode, eventId, req.user.id, amount, qrImageUrl, transferContent, expiresAt, tier.code, chosenSeat]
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
      return res.json({
        success: true,
        message: 'Đơn hàng đã được thanh toán trước đó.',
        data: { hmacDigestSnippet: expectedSig.slice(0, 32) + '...', timestamp }
      });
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
    const ticketResult = await issueTicketOnPayment(conn, order, user);

    await conn.commit();

    cleanAndPromoteQueue(order.event_id).catch(err => console.error('[QueuePromote] Error:', err.message));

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

      await conn.commit();

      // Đôn người tiếp theo trong hàng đợi ảo vào phòng thanh toán
      cleanAndPromoteQueue(order.event_id).catch(err => console.error('[QueuePromote] Error:', err.message));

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

  // Trích xuất mã đơn hàng từ nội dung chuyển khoản (Ví dụ: "SECURE 255297" hoặc "SECURE255297")
  const content = (sepayData.content || sepayData.description || '').toUpperCase();
  const match = content.match(/SECURE\s*([0-9A-Z]{4,10})/);
  let orderCode = match ? match[1] : null;

  // Nếu không khớp regex SECURE, thử tìm mã số 6 chữ số
  if (!orderCode) {
    const numMatch = content.match(/\b\d{6}\b/);
    if (numMatch) {
      orderCode = numMatch[0];
    }
  }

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
      console.warn(`[SePay Webhook] Không tìm thấy đơn hàng với mã: ${orderCode}`);
      return res.json({ success: false, message: `Không tìm thấy mã đơn hàng ${orderCode}` });
    }

    const order = orderRows[0];

    if (order.status === 'PAID') {
      await conn.rollback();
      return res.json({ success: true, message: 'Đơn hàng này đã được thanh toán trước đó.' });
    }

    if (order.status === 'EXPIRED' || order.status === 'CANCELLED') {
      await conn.rollback();
      return res.json({ success: false, message: `Đơn hàng đã ở trạng thái ${order.status}.` });
    }

    // Kiểm tra số tiền chuyển khoản
    if (transferAmount < Number(order.amount)) {
      await conn.rollback();
      console.warn(`[SePay Webhook] Số tiền không đủ: chuyển ${transferAmount}, cần ${order.amount}`);
      return res.json({ success: false, message: 'Số tiền chuyển khoản không đủ.' });
    }

    // Lấy thông tin người mua vé
    const [userRows] = await conn.execute(
      'SELECT id, email, device_public_key FROM users WHERE id = ?',
      [order.user_id]
    );
    const user = userRows[0];

    // Ký số ECDSA P-256 và xuất vé chính thức
    const ticketResult = await issueTicketOnPayment(conn, order, user);

    await conn.commit();

    // Tự động đôn người tiếp theo trong phòng chờ ảo
    cleanAndPromoteQueue(order.event_id).catch(err => console.error('[QueuePromote] Error:', err.message));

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

    await conn.commit();

    // Kích hoạt hàng đợi đôn người tiếp theo
    cleanAndPromoteQueue(order.event_id).catch(err => console.error('[QueuePromote] Error:', err.message));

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

export default router;

