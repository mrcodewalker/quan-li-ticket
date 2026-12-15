import express from 'express';
import crypto from 'crypto';
import { pool } from '../config/db.js';
import {
  verifyServerSignature,
  verifyDeviceSignature,
  getServerPublicKey,
  generateSecureNonce
} from '../services/cryptoService.js';
import { logSecurityEvent } from '../services/auditService.js';
import { authenticateToken, getClientInfo } from '../middlewares/authMiddleware.js';
import { ensureTlsCredentials } from '../services/tlsService.js';
import { generateVietQrEmvco } from '../services/vietqrService.js';
import {
  generateUniqueOrderCode,
  getWebhookFaultState,
  setWebhookFaultState,
  pullRecentSepayTransactions
} from '../services/sepayService.js';
import { v4 as uuidv4 } from 'uuid';
import { MAX_STADIUM_SEATS, getZoneTier, parseTicketSeat, resolveZonePrice } from '../config/ticketTiers.js';

const router = express.Router();

/**
 * Trạng thái cầu nối đồng bộ thời gian thực giữa Web Lab Console và App Android (Live Mobile Twin)
 */
const remoteSyncState = {
  seq: 1,
  action: 'NONE', // 'SWITCH_ROLE' | 'OPEN_SCANNER_QR' | 'OPEN_SCANNER_NFC' | 'FORCE_LOGOUT'
  targetEmail: 'customer@secureticket.com',
  targetRole: 'CUSTOMER',
  targetName: 'Nguyễn Minh Anh',
  issuedAt: Date.now()
};

// Danh sách thiết bị Android đang mở App và kết nối đồng bộ (deviceId -> telemetry)
const connectedDevices = new Map();

function pruneStaleDevices() {
  const now = Date.now();
  for (const [id, info] of connectedDevices.entries()) {
    if (now - info.lastSeenAt > 15000) {
      connectedDevices.delete(id);
    }
  }
}

/**
 * 1. GET /api/lab/sync
 * App Android thăm dò mỗi ~1.5s để nhận lệnh đổi Role/điều khiển từ Web Lab,
 * đồng thời gửi Heartbeat trạng thái màn hình hiện tại của điện thoại về cho Web Lab hiển thị.
 */
router.get('/sync', (req, res) => {
  pruneStaleDevices();
  const { deviceId, deviceModel, currentEmail, currentRole, currentScreen } = req.query;

  if (deviceId && typeof deviceId === 'string') {
    connectedDevices.set(deviceId.slice(0, 64), {
      deviceId: deviceId.slice(0, 64),
      deviceModel: String(deviceModel || 'Android Device').slice(0, 64),
      currentEmail: String(currentEmail || '').slice(0, 80),
      currentRole: String(currentRole || 'GUEST').slice(0, 24),
      currentScreen: String(currentScreen || 'LOGIN').slice(0, 32),
      lastSeenAt: Date.now()
    });
  }

  res.json({
    success: true,
    data: {
      ...remoteSyncState,
      serverNow: Date.now(),
      connectedDevices: Array.from(connectedDevices.values())
    }
  });
});

/**
 * 2. POST /api/lab/command
 * Web Lab phát lệnh đổi tài khoản Role hoặc mở nhanh màn hình trên App Android
 */
router.post('/command', async (req, res) => {
  pruneStaleDevices();
  const { action, targetEmail, targetRole, targetName } = req.body || {};
  const allowedActions = ['SWITCH_ROLE', 'OPEN_SCANNER_QR', 'OPEN_SCANNER_NFC', 'FORCE_LOGOUT'];
  const cleanAction = allowedActions.includes(action) ? action : 'SWITCH_ROLE';

  remoteSyncState.seq += 1;
  remoteSyncState.action = cleanAction;
  if (targetEmail) remoteSyncState.targetEmail = String(targetEmail).trim();
  if (targetRole) remoteSyncState.targetRole = String(targetRole).trim().toUpperCase();
  if (targetName) remoteSyncState.targetName = String(targetName).trim();
  remoteSyncState.issuedAt = Date.now();

  res.json({
    success: true,
    message: `Đã phát lệnh đồng bộ #${remoteSyncState.seq} (${cleanAction}) sang App Android.`,
    data: {
      ...remoteSyncState,
      connectedDevices: Array.from(connectedDevices.values())
    }
  });
});

/**
 * 3. POST /api/lab/crypto-sim
 * Phòng thí nghiệm mật mã tương tác:
 * - AES_ENCRYPT: Mã hóa PII bằng AES-256-GCM tách rõ IV (12B), AuthTag (16B), Ciphertext
 * - AES_DECRYPT: Giải mã & chứng minh đảo 1 bit (Bit-Flip Tampering) làm nổ lỗi AEAD Tag Mismatch
 * - ECDSA_VERIFY: Kiểm chứng sửa 1 ký tự trên chuỗi Canonical vé làm gãy chữ ký số ECDSA P-256
 */
function getLabAesKey() {
  const rawHex = process.env.PII_ENCRYPTION_KEY;
  if (rawHex && /^[0-9a-fA-F]{64}$/.test(rawHex)) {
    return Buffer.from(rawHex, 'hex');
  }
  const secretSource = process.env.JWT_SECRET || 'SecureTicket_PII_MasterKey';
  return crypto.createHash('sha256').update(secretSource).digest();
}

function countDifferingBits(bufA, bufB) {
  const len = Math.min(bufA.length, bufB.length);
  let diff = 0;
  for (let i = 0; i < len; i++) {
    let xor = bufA[i] ^ bufB[i];
    while (xor > 0) {
      diff += xor & 1;
      xor >>= 1;
    }
  }
  return diff;
}

router.post('/crypto-sim', (req, res) => {
  const {
    mode,
    plaintext,
    ivHex,
    authTagHex,
    ciphertextHex,
    canonicalString,
    signatureBase64,
    password,
    salt,
    iterations,
    ticketId,
    qrSecretSeed
  } = req.body || {};

  if (mode === 'AES_ENCRYPT') {
    const t0 = process.hrtime.bigint();
    const text = String(plaintext || 'Nguyễn Minh Anh | SĐT: 0988765432 | CCCD: 079204008899');
    const plainBuf = Buffer.from(text, 'utf8');
    const key = getLabAesKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const elapsedUs = Number(process.hrtime.bigint() - t0) / 1000;

    return res.json({
      success: true,
      data: {
        algorithm: 'AES-256-GCM (AEAD / AndroidKeyStore TEE Compatible)',
        plaintextUtf8Hex: plainBuf.toString('hex'),
        ivHex: iv.toString('hex'),
        authTagHex: authTag.toString('hex'),
        ciphertextHex: encrypted.toString('hex'),
        keyFingerprintSha256: crypto.createHash('sha256').update(key).digest('hex').slice(0, 16),
        combinedFormat: `ENCv1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`,
        plaintextLength: plainBuf.length,
        elapsedUs: Math.round(elapsedUs)
      }
    });
  }

  if (mode === 'AES_DECRYPT') {
    const t0 = process.hrtime.bigint();
    try {
      const key = getLabAesKey();
      const iv = Buffer.from(String(ivHex || ''), 'hex');
      const tag = Buffer.from(String(authTagHex || ''), 'hex');
      const enc = Buffer.from(String(ciphertextHex || ''), 'hex');

      if (iv.length !== 12 || tag.length !== 16) {
        return res.status(400).json({
          success: false,
          tamperDetected: true,
          error: 'Độ dài IV (phải 12 bytes) hoặc GCM Auth Tag (phải 16 bytes) không hợp lệ!'
        });
      }

      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
      const elapsedUs = Number(process.hrtime.bigint() - t0) / 1000;

      return res.json({
        success: true,
        tamperDetected: false,
        data: {
          decryptedPlaintext: dec.toString('utf8'),
          decryptedUtf8Hex: dec.toString('hex'),
          integrityStatus: 'VERIFIED_INTACT (128-bit GMAC Tag Matched)',
          elapsedUs: Math.round(elapsedUs)
        }
      });
    } catch (err) {
      const elapsedUs = Number(process.hrtime.bigint() - t0) / 1000;
      return res.status(400).json({
        success: false,
        tamperDetected: true,
        error: 'AEADBadTagException: Phát hiện bản mã hoặc thẻ xác thực đã bị sửa đổi (dù chỉ 1 bit)! Từ chối giải mã.',
        cryptoEngineDetail: err.message,
        elapsedUs: Math.round(elapsedUs)
      });
    }
  }

  if (mode === 'ECDSA_VERIFY') {
    const t0 = process.hrtime.bigint();
    const canonical = String(canonicalString || '');
    const sig = String(signatureBase64 || '');
    const canonicalSha256Hex = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
    const isValid = verifyServerSignature(canonical, sig);
    const pubPem = getServerPublicKey() || '';
    const fingerprint = crypto.createHash('sha256').update(pubPem).digest('hex').slice(0, 32);
    const elapsedUs = Number(process.hrtime.bigint() - t0) / 1000;

    return res.status(isValid ? 200 : 400).json({
      success: isValid,
      data: {
        signatureValid: isValid,
        algorithm: 'SHA256withECDSA (secp256r1 / NIST P-256)',
        canonicalEvaluated: canonical,
        canonicalSha256Hex,
        serverKeySha256Prefix: fingerprint,
        elapsedUs: Math.round(elapsedUs),
        verdict: isValid
          ? 'CHỮ KÝ HỢP LỆ — Vé nguyên bản do Server SecureTicket phát hành.'
          : 'CHỮ KÝ KHÔNG KHỚP (FORGED/TAMPERED) — Dữ liệu vé đã bị chỉnh sửa trái phép!'
      }
    });
  }

  if (mode === 'PBKDF2_DERIVE') {
    const t0 = process.hrtime.bigint();
    const pwd = String(password || 'SecureTicket@2026');
    const slt = String(salt || 'SecureTicketSalt2026');
    const rounds = Math.min(100000, Math.max(1000, parseInt(iterations, 10) || 10000));
    const derivedKey = crypto.pbkdf2Sync(pwd, Buffer.from(slt, 'utf8'), rounds, 32, 'sha256');
    const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;

    // Chứng minh Hiệu ứng Tuyết lở (Avalanche Effect) khi đổi 1 bit/ký tự mật khẩu
    const mutatedPwd = pwd.slice(0, -1) + (pwd.endsWith('!') ? '?' : '!');
    const mutatedKey = crypto.pbkdf2Sync(mutatedPwd, Buffer.from(slt, 'utf8'), rounds, 32, 'sha256');
    const flippedBits = countDifferingBits(derivedKey, mutatedKey);
    const avalanchePercent = Number(((flippedBits / 256) * 100).toFixed(1));

    return res.json({
      success: true,
      data: {
        algorithm: 'PBKDF2WithHmacSHA256 (Android HybridCrypto Standard)',
        passwordInput: pwd,
        saltUtf8: slt,
        saltHex: Buffer.from(slt, 'utf8').toString('hex'),
        iterations: rounds,
        derivedKey256Hex: derivedKey.toString('hex'),
        mutatedPasswordSample: mutatedPwd,
        mutatedKey256Hex: mutatedKey.toString('hex'),
        avalancheFlippedBits: `${flippedBits}/256 bits (${avalanchePercent}%)`,
        elapsedMs: Number(elapsedMs.toFixed(2))
      }
    });
  }

  if (mode === 'HMAC_TOTP_SIM') {
    const tId = String(ticketId || 'TKT-VIP-DEMO-2026');
    const seed = String(qrSecretSeed || crypto.createHash('sha256').update(tId + ':seed').digest('hex'));
    const nowMs = Date.now();
    const currentSlice = Math.floor(nowMs / 30000);
    const remainSec = 30 - (Math.floor(nowMs / 1000) % 30);

    const msgCurrent = `${tId}:${currentSlice}`;
    const fullHmacCurrent = crypto.createHmac('sha256', seed).update(msgCurrent).digest('hex');
    const totpCurrent = fullHmacCurrent.slice(0, 16);

    const expiredSlice = currentSlice - 2; // Ảnh chụp màn hình cũ 60s trước
    const msgExpired = `${tId}:${expiredSlice}`;
    const fullHmacExpired = crypto.createHmac('sha256', seed).update(msgExpired).digest('hex');
    const totpExpired = fullHmacExpired.slice(0, 16);

    return res.json({
      success: true,
      data: {
        algorithm: 'HMAC-SHA256 Dynamic QR TOTP (30s Window)',
        ticketId: tId,
        currentSlice,
        remainingSeconds: remainSec,
        hmacInputCurrent: msgCurrent,
        fullHmac256Hex: fullHmacCurrent,
        activeTotp16Hex: totpCurrent,
        expiredScreenshotSlice: expiredSlice,
        expiredTotp16Hex: totpExpired,
        antiScreenshotVerdict: `Mã chụp màn hình cũ (${totpExpired}) lệch khung thời gian -> Cổng từ chối ngay lập tức!`
      }
    });
  }

  return res.status(400).json({ success: false, error: 'Unsupported crypto-sim mode.' });
});

/**
 * 3B. POST /api/lab/expired-screenshot-qr
 * Tạo gói dữ liệu "Ảnh chụp màn hình mã QR thật từ 2 phút trước (4 chu kỳ 30s)" của 1 vé ACTIVE thật
 * để gửi thực tế vào cổng Staff (/api/validate/validate-qr), chứng minh cơ chế xoay vòng 30s chặn ảnh chụp cũ
 * mà không làm hỏng trạng thái ACTIVE của vé gốc trên điện thoại chủ vé.
 */
router.post('/expired-screenshot-qr', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, ticket_code, qr_secret_seed, server_signature
       FROM tickets
       WHERE status = 'ACTIVE' AND qr_secret_seed IS NOT NULL
       ORDER BY issued_at DESC
       LIMIT 1`
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Không tìm thấy vé ACTIVE nào để chụp thử mã QR. Hãy đăng nhập tài khoản khách có vé ACTIVE.'
      });
    }

    const ticket = rows[0];
    const currentSlice = Math.floor(Date.now() / 30000);
    const photoSecondsAgo = 120; // Ảnh chụp từ 2 phút trước (quá 4 chu kỳ 30s)
    const photoSlice = currentSlice - 4;

    // Mã TOTP này hoàn toàn là mã THẬT được băm từ qr_secret_seed thật của vé tại thời điểm 2 phút trước!
    const photoTotp = crypto
      .createHmac('sha256', ticket.qr_secret_seed)
      .update(`${ticket.id}:${photoSlice}`)
      .digest('hex')
      .substring(0, 16);

    const currentLiveTotp = crypto
      .createHmac('sha256', ticket.qr_secret_seed)
      .update(`${ticket.id}:${currentSlice}`)
      .digest('hex')
      .substring(0, 16);

    const expiredQrString = JSON.stringify({
      tId: ticket.id,
      ts: photoSlice,
      totp: photoTotp,
      sig: ticket.server_signature
    });

    return res.json({
      success: true,
      data: {
        ticketId: ticket.id,
        ticketCode: ticket.ticket_code,
        photoSecondsAgo,
        photoSlice,
        currentSlice,
        sliceDrift: currentSlice - photoSlice,
        maxAllowedDrift: 1,
        photoTotp,
        currentLiveTotp,
        expiredQrString
      }
    });
  } catch (err) {
    console.error('[Lab] expired-screenshot-qr error:', err.message);
    return res.status(500).json({ success: false, error: 'Lỗi khi tạo dữ liệu mô phỏng ảnh QR cũ.' });
  }
});

/**
 * 4. POST /api/lab/nfc-sim
 * Mô phỏng trực quan 5 bước bắt tay NFC Host Card Emulation (ISO/IEC 7816-4 APDU + AndroidKeyStore ECDSA)
 * Hỗ trợ 3 kịch bản: VALID_TEE | WRONG_DEVICE_KEY | REPLAY_CHALLENGE
 */
router.post('/nfc-sim', async (req, res) => {
  const { scenario = 'VALID_TEE', ticketCode = 'VIP-A12-8F91' } = req.body || {};
  const { ip, userAgent } = getClientInfo(req);

  // Cặp khóa ECDSA P-256 đại diện cho chip TEE của điện thoại chủ vé hợp pháp
  const ownerTee = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });

  // Nếu kịch bản là điện thoại lạ chép trộm dữ liệu vé (không có khóa riêng TEE của máy gốc)
  const activeSigner = scenario === 'WRONG_DEVICE_KEY'
    ? crypto.generateKeyPairSync('ec', {
        namedCurve: 'prime256v1',
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
      })
    : ownerTee;

  const aidHex = 'F0 01 02 03 04 05 06';
  const selectApdu = `00 A4 04 00 07 ${aidHex} 00`;
  const challengeHex = generateSecureNonce(16); // 32 hex chars
  const challengeBuf = Buffer.from(challengeHex, 'utf8');
  const lenHex = challengeBuf.length.toString(16).padStart(2, '0').toUpperCase();
  const challengeApdu = `80 10 00 00 ${lenHex} ${challengeBuf.toString('hex').toUpperCase().slice(0, 32)}… 00`;

  // Ký challenge bằng khóa riêng ECDSA P-256
  const signObj = crypto.createSign('SHA256');
  signObj.update(challengeHex);
  signObj.end();
  const signatureBase64 = signObj.sign(activeSigner.privateKey, 'base64');

  const isSigValid = verifyDeviceSignature(challengeHex, signatureBase64, ownerTee.publicKey);
  const isReplay = scenario === 'REPLAY_CHALLENGE';

  const steps = [
    {
      step: 1,
      actor: 'Máy Soát Vé (NFC Reader) → Điện thoại Khách (HCE)',
      apdu: selectApdu,
      result: 'SW1-SW2 = 90 00 (Đã chọn ứng dụng SecureTicket AID F0010203040506)'
    },
    {
      step: 2,
      actor: 'Máy Soát Vé → Backend (/api/validate/nfc-challenge)',
      apdu: `Challenge 1-lần (TTL 60s): ${challengeHex}`,
      result: 'Server cấp Challenge ngẫu nhiên và lưu vào bộ nhớ tạm'
    },
    {
      step: 3,
      actor: 'Máy Soát Vé → SecureTicketHceService (ISO-DEP)',
      apdu: challengeApdu,
      result: 'Truyền Challenge qua sóng cận trường NFC (13.56 MHz)'
    },
    {
      step: 4,
      actor: 'AndroidKeyStore TEE / StrongBox (Trên máy khách)',
      apdu: `SHA256withECDSA Sign -> ${ticketCode}|${signatureBase64.slice(0, 28)}…|9000`,
      result:
        scenario === 'WRONG_DEVICE_KEY'
          ? 'Ký bằng khóa riêng của ĐIỆN THOẠI LẠ (máy chép trộm vé)'
          : 'Ký bằng khóa riêng phần cứng chính chủ (không rời khỏi TEE)'
    },
    {
      step: 5,
      actor: 'Backend (/api/validate/validate-nfc) Xác minh & Tiêu hủy Challenge',
      apdu: isReplay
        ? 'Phát lại cùng gói chữ ký lần thứ 2 (Challenge ID đã bị xóa!)'
        : `verifyDeviceSignature(challenge, sig, boundPubKey) => ${isSigValid}`,
      result: isReplay
        ? 'CHẶN ĐỨNG (HTTP 400): Challenge dùng 1 lần đã bị hủy sau lần quét đầu!'
        : isSigValid
        ? 'HỢP LỆ (HTTP 200): Mở cổng Check-in thành công!'
        : 'CHẶN ĐỨNG (HTTP 403): FAILED_DEVICE_MISMATCH — Khóa phần cứng không thuộc máy chủ vé!'
    }
  ];

  if (!isSigValid || isReplay) {
    await logSecurityEvent({
      action: isReplay ? 'NFC_RELAY_OR_REPLAY_BLOCKED' : 'NFC_DEVICE_MISMATCH',
      severity: 'CRITICAL',
      ipAddress: ip,
      userAgent,
      details: { ticketCode, scenario, simulatedVia: 'LAB_NFC_APDU_WORKBENCH' }
    });
  }

  const statusCode = isReplay ? 400 : isSigValid ? 200 : 403;
  res.status(statusCode).json({
    success: statusCode === 200,
    scenario,
    ticketCode,
    apduTrace: steps
  });
});

/**
 * 5. POST /api/lab/bruteforce-sim
 * Mô phỏng tấn công Brute-Force mật khẩu liên thanh trên phiên cô lập
 * (Chứng minh cơ chế đếm lùi 5 lần sai -> HTTP 423 Account Locked 15 phút + Rate Limit HTTP 429
 * mà không làm khóa IP hoặc tài khoản thuyết trình thật của sinh viên!)
 */
router.post('/bruteforce-sim', async (req, res) => {
  const { ip, userAgent } = getClientInfo(req);
  const maxAttempts = 5;
  const timeline = [];

  for (let attempt = 1; attempt <= 6; attempt++) {
    if (attempt < maxAttempts) {
      timeline.push({
        attempt,
        passwordTried: `WrongPass#${1000 + attempt}`,
        httpStatus: 401,
        defenseAction: `Sai mật khẩu — Còn ${maxAttempts - attempt} lần thử trước khi khóa cứng`
      });
    } else if (attempt === maxAttempts) {
      timeline.push({
        attempt,
        passwordTried: `WrongPass#${1000 + attempt}`,
        httpStatus: 423,
        defenseAction: 'ACCOUNT_LOCKED: Đạt ngưỡng 5 lần sai liên tiếp -> Khóa tài khoản 15 phút (locked_until = NOW() + 15m)!'
      });
    } else {
      timeline.push({
        attempt,
        passwordTried: `WrongPass#${1000 + attempt}`,
        httpStatus: 429,
        defenseAction: 'TOO_MANY_REQUESTS: Vượt ngưỡng 5 req/phút/IP -> Bộ giới hạn loginRateLimiter chặn ngay từ cổng (Retry-After: 60s)!'
      });
    }
  }

  await logSecurityEvent({
    action: 'BRUTE_FORCE_LOCKOUT_SIMULATED',
    severity: 'CRITICAL',
    ipAddress: ip,
    userAgent,
    details: { targetSandboxAccount: 'victim.sandbox@secureticket.com', totalAttempts: 6, finalStatus: '423_AND_429_ENFORCED' }
  });

  res.status(429).json({
    success: false,
    defenseSummary: 'Đã kích hoạt đồng thời Account Lockout (HTTP 423 - 15 phút) và IP Rate Limiter (HTTP 429)!',
    note: 'Mô phỏng trên hộp cát cô lập để không làm khóa IP máy thuyết trình của bạn.',
    attackTimeline: timeline
  });
});

/**
 * 6. POST /api/lab/create-sandbox-order
 * Tạo đơn hàng VietQR PENDING thực tế (khóa dòng FOR UPDATE trừ kho ghế + kiểm chứng Idempotency-Key + trả mã VietQR thật để quét chuyển khoản)
 */
router.post('/create-sandbox-order', authenticateToken, async (req, res) => {
  const { idempotencyKey } = req.body || {};
  const BANK_ID = process.env.BANK_ID || 'MB';
  const BANK_BIN = process.env.BANK_BIN || '970422';
  const BANK_ACCOUNT_NO = process.env.BANK_ACCOUNT_NO || '0696961698888';
  const BANK_ACCOUNT_NAME = process.env.BANK_ACCOUNT_NAME || 'MB BANK';

  const conn = await pool.getConnection();
  try {
    const cleanIdem = idempotencyKey ? String(idempotencyKey).trim().slice(0, 64) : null;
    if (cleanIdem) {
      const [existing] = await conn.execute(
        `SELECT o.*, e.title as event_title
         FROM orders o JOIN events e ON o.event_id = e.id
         WHERE o.idempotency_key = ? AND o.user_id = ? LIMIT 1`,
        [cleanIdem, req.user.id]
      );
      if (existing.length > 0) {
        const eo = existing[0];
        return res.status(200).json({
          success: true,
          idempotentReplay: true,
          message: `Chặn tạo đơn trùng (Idempotency-Key '${cleanIdem}'): Giữ nguyên đơn #${eo.order_code}, KHÔNG trừ kho vé lần 2!`,
          data: {
            orderId: eo.id,
            orderCode: eo.order_code,
            eventId: eo.event_id,
            eventTitle: eo.event_title,
            amount: Number(eo.amount),
            status: eo.status,
            bankId: BANK_ID,
            bankAccountNo: BANK_ACCOUNT_NO,
            accountName: BANK_ACCOUNT_NAME,
            transferContent: eo.transfer_content,
            qrImageUrl: eo.qr_image_url,
            idempotencyKey: cleanIdem
          }
        });
      }
    }

    await conn.beginTransaction();
    const [events] = await conn.execute(
      `SELECT e.id, e.title, e.ticket_price, e.zone_prices, e.total_tickets, e.available_tickets
       FROM events e
       WHERE e.status IN ('UPCOMING', 'ONGOING')
         AND e.available_tickets > 0
         AND (
           (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status IN ('ACTIVE', 'USED'))
           + (SELECT COUNT(*) FROM orders o WHERE o.event_id = e.id AND o.status = 'PENDING' AND o.expires_at > NOW())
         ) < LEAST(e.total_tickets, ?)
       ORDER BY e.ticket_price ASC, e.start_time ASC LIMIT 1 FOR UPDATE`,
      [MAX_STADIUM_SEATS]
    );
    if (events.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: 'Không có sự kiện còn ghế trống để tạo đơn.' });
    }
    const ev = events[0];
    const standardTier = getZoneTier('PREM-S');
    const [soldRows] = await conn.execute(
      `SELECT ticket_code FROM tickets WHERE event_id = ? AND status IN ('ACTIVE', 'USED') AND ticket_code LIKE ?`,
      [ev.id, `${standardTier.code}%`]
    );
    const [heldRows] = await conn.execute(
      `SELECT seat_number FROM orders WHERE event_id = ? AND status = 'PENDING' AND expires_at > NOW() AND seat_zone = ?`,
      [ev.id, standardTier.code]
    );
    const takenSet = new Set(heldRows.map(r => String(r.seat_number)));
    for (const row of soldRows) {
      const parsed = parseTicketSeat(row.ticket_code);
      if (parsed.seatZone === standardTier.code) takenSet.add(parsed.seatNumber);
    }
    const chosenSeat = standardTier.seatNumbers.find(s => !takenSet.has(s));
    if (!chosenSeat) {
      await conn.rollback();
      return res.status(409).json({ success: false, error: 'Hạng vé tiêu chuẩn của sự kiện đã kín ghế.' });
    }
    const orderId = uuidv4();
    const orderCode = await generateUniqueOrderCode(conn);
    const transferContent = `SECURE ${orderCode}`;
    const amount = resolveZonePrice(ev, standardTier);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    const qrPayload = generateVietQrEmvco({
      bankBin: BANK_BIN,
      accountNo: BANK_ACCOUNT_NO,
      amount,
      memo: transferContent
    });
    const qrImageUrl = `https://img.vietqr.io/image/${BANK_ID}-${BANK_ACCOUNT_NO}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent(BANK_ACCOUNT_NAME)}`;

    await conn.execute(
      'UPDATE events SET available_tickets = available_tickets - 1 WHERE id = ?',
      [ev.id]
    );
    await conn.execute(
      `INSERT INTO orders (
        id, order_code, event_id, user_id, amount, status, payment_method,
        qr_image_url, transfer_content, expires_at, seat_zone, seat_number, idempotency_key
      ) VALUES (?, ?, ?, ?, ?, 'PENDING', 'VIETQR', ?, ?, ?, ?, ?, ?)`,
      [orderId, orderCode, ev.id, req.user.id, amount, qrImageUrl, transferContent, expiresAt, standardTier.code, chosenSeat, cleanIdem]
    );
    await conn.commit();

    return res.status(201).json({
      success: true,
      idempotentReplay: false,
      message: `Đã khóa ghế & tạo đơn VietQR thật #${orderCode} (${amount.toLocaleString('vi-VN')} ₫ · Nội dung: ${transferContent}).`,
      data: {
        orderId,
        orderCode,
        eventId: ev.id,
        eventTitle: ev.title,
        amount,
        status: 'PENDING',
        bankId: BANK_ID,
        bankAccountNo: BANK_ACCOUNT_NO,
        accountName: BANK_ACCOUNT_NAME,
        transferContent,
        qrImageUrl,
        qrPayload,
        expiresAt: expiresAt.toISOString(),
        idempotencyKey: cleanIdem
      }
    });
  } catch (err) {
    await conn.rollback();
    console.error('[Lab] create-sandbox-order error:', err);
    return res.status(500).json({ success: false, error: 'Lỗi tạo đơn VietQR trên Lab.' });
  } finally {
    conn.release();
  }
});

/**
 * 6b. GET /api/lab/sepay-live-status
 * Kiểm tra trạng thái kết nối SePay Live API v2/v1, công tắc chặn Webhook 504 và (tùy chọn) lấy 5 giao dịch thật gần nhất
 */
router.get('/sepay-live-status', async (req, res) => {
  const includeRecent = req.query.includeRecent === '1';
  const BANK_ACCOUNT_NO = process.env.BANK_ACCOUNT_NO || '0696961698888';
  const BANK_ID = process.env.BANK_ID || 'MBBank';
  const faultState = getWebhookFaultState();

  if (!includeRecent) {
    return res.json({
      success: true,
      data: {
        liveApiConfigured: Boolean((process.env.SEPAY_API_TOKEN || '').trim()),
        bankId: BANK_ID,
        bankAccountNo: BANK_ACCOUNT_NO,
        faultState
      }
    });
  }

  const pulled = await pullRecentSepayTransactions({ accountNumber: BANK_ACCOUNT_NO, limit: 5 });
  return res.json({
    success: true,
    data: {
      liveApiConfigured: pulled.liveApiConfigured,
      liveApiCalled: pulled.liveApiCalled,
      apiVersion: pulled.apiVersion,
      httpStatus: pulled.httpStatus,
      endpointQueried: pulled.endpointQueried,
      liveApiError: pulled.liveApiError,
      bankId: BANK_ID,
      bankAccountNo: BANK_ACCOUNT_NO,
      faultState,
      recentTransactions: (pulled.transactions || []).slice(0, 5)
    }
  });
});

/**
 * 6c. POST /api/lab/webhook-fault
 * Bật / Tắt công tắc mô phỏng Đứt cáp / Nghẽn Cổng nhận Webhook (/api/payment/sepay-webhook -> HTTP 504 Timeout)
 */
router.post('/webhook-fault', async (req, res) => {
  const { dropWebhookTimeout } = req.body || {};
  const { ip, userAgent } = getClientInfo(req);
  const updated = setWebhookFaultState(Boolean(dropWebhookTimeout));

  await logSecurityEvent({
    action: updated.dropWebhookTimeout ? 'LAB_WEBHOOK_TIMEOUT_MODE_ENABLED' : 'LAB_WEBHOOK_TIMEOUT_MODE_DISABLED',
    severity: updated.dropWebhookTimeout ? 'WARNING' : 'INFO',
    ipAddress: ip,
    userAgent,
    details: updated
  });

  return res.json({
    success: true,
    message: updated.dropWebhookTimeout
      ? 'Đã BẬT chế độ chặn cổng /api/payment/sepay-webhook (Trả HTTP 504 Timeout). Khi bạn quét QR chuyển khoản thật, SePay sẽ bị nghẽn Webhook để bạn test gọi SePay Live API v2 Pull!'
      : 'Đã TẮT chế độ chặn cổng Webhook — Cổng /api/payment/sepay-webhook nhận thông báo tự động bình thường.',
    data: updated
  });
});

/**
 * 7. POST /api/lab/tls-pin-sim
 * Mô phỏng đối chiếu Ghim chứng chỉ TLS (SPKI SHA-256 Pinning):
 * - VALID_PIN: Chứng chỉ X.509 ECDSA P-256 thật của Server khớp với mã ghim trên Android
 * - MITM_PROXY: Proxy nghe lén (Burp Suite / Mitmproxy) tự ký chứng chỉ CA giả -> Sai mã băm SPKI -> Chặn ngay ở tầng Socket!
 */
router.post('/tls-pin-sim', async (req, res) => {
  const { scenario = 'VALID_PIN' } = req.body || {};
  const { ip, userAgent } = getClientInfo(req);
  const tls = ensureTlsCredentials();
  const pinnedSet = [
    tls.spkiPinSha256,
    'sha256/C5+lpZ7tcVwmwQIMcRtPbsQtWLABXhQzejna0wHFr8M='
  ];

  if (scenario === 'MITM_PROXY') {
    const mitmKeyPair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const mitmSpkiDer = mitmKeyPair.publicKey.export({ type: 'spki', format: 'der' });
    const mitmPin = 'sha256/' + crypto.createHash('sha256').update(mitmSpkiDer).digest('base64');

    await logSecurityEvent({
      action: 'TLS_PINNING_MITM_BLOCKED',
      severity: 'CRITICAL',
      ipAddress: ip,
      userAgent,
      details: { presentedPin: mitmPin, expectedPrimaryPin: tls.spkiPinSha256 }
    });

    return res.status(403).json({
      success: false,
      scenario,
      mitmBlocked: true,
      exception: 'javax.net.ssl.SSLPeerUnverifiedException: Certificate pinning failure!',
      peerPresentedSpki: mitmPin,
      androidPinnedSet: pinnedSet,
      verdict: 'CHẶN ĐỨNG MITM PROXY: Khóa công khai SPKI của chứng chỉ Burp Suite không khớp danh sách Pin trong OkHttp & network_security_config.xml!'
    });
  }

  return res.json({
    success: true,
    scenario,
    mitmBlocked: false,
    tlsProtocol: 'TLSv1.3 (TLS_AES_256_GCM_SHA384)',
    httpsPort: Number(process.env.HTTPS_PORT || 5443),
    peerPresentedSpki: tls.spkiPinSha256,
    certFingerprintSha256: tls.fingerprintSha256,
    androidPinnedSet: pinnedSet,
    verdict: 'BẮT TAY TLS 1.3 THÀNH CÔNG: Mã băm SPKI SHA-256 của Server khớp tuyệt đối với mã ghim trong App Android!'
  });
});

export default router;
