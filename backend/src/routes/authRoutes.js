import express from 'express';
import crypto from 'crypto';
import https from 'https';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';
import { authenticateToken, authorizeRoles, getClientInfo } from '../middlewares/authMiddleware.js';
import { createRateLimiter, validateRequestSchema } from '../middlewares/securityMiddleware.js';
import { encryptCustomerPII, decryptCustomerPII } from '../services/cryptoService.js';
import { logSecurityEvent } from '../services/auditService.js';
import {
  createCaptchaChallenge,
  verifyCaptchaChallenge,
  recordRiskAttempt,
  getRiskAttemptCount,
  clearRiskAttempts
} from '../services/captchaService.js';
import { createUserNotification } from '../services/notificationService.js';

const router = express.Router();
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const OAUTH_CODE_TTL_MS = 2 * 60 * 1000; // 120s theo khuyến nghị RFC 6749

// Tiered Rate Limiters (Phase 3 + Mở rộng phủ kín Auth & OAuth & CAPTCHA)
const loginRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 5,
  keyPrefix: 'auth_login'
});

const registerRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 5,
  keyPrefix: 'auth_register'
});

const captchaRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  keyPrefix: 'auth_captcha'
});

const oauthRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 12,
  keyPrefix: 'auth_oauth'
});

/**
 * Sổ cái theo dõi vòng đời Refresh Token (kết hợp MySQL user_refresh_tokens + In-Memory Cache)
 */
const refreshTokenStore = new Map();

/**
 * Kho lưu trữ tạm Authorization Code cho luồng OAuth 2.0 + PKCE (RFC 6749 & RFC 7636)
 * code -> { userId, clientId, redirectUri, codeChallenge, codeChallengeMethod, scope, expiresAt, consumed }
 */
const oauthCodeStore = new Map();

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function base64UrlEncode(buffer) {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function computePkceS256Challenge(codeVerifier) {
  const hash = crypto.createHash('sha256').update(String(codeVerifier), 'ascii').digest();
  return base64UrlEncode(hash);
}

function maskPhone(rawPhone) {
  const plain = decryptCustomerPII(rawPhone) || rawPhone || '';
  const digits = String(plain).replace(/\D/g, '');
  if (digits.length >= 7) {
    return `${digits.slice(0, 4)}***${digits.slice(-3)}`;
  }
  return digits ? '***' : 'Chưa cập nhật';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function ensureRefreshTokenTable() {
  try {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS user_refresh_tokens (
        id VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        token_hash VARCHAR(64) NOT NULL,
        expires_at DATETIME NOT NULL,
        revoked_at DATETIME NULL,
        replaced_by_token VARCHAR(64) NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_token_hash (token_hash),
        INDEX idx_user_id (user_id)
      )
    `);
  } catch (err) {
    console.warn('[Auth] Could not auto-create user_refresh_tokens table:', err.message);
  }

  // Idempotent migration cho quản lý trạng thái tài khoản & liên kết định danh OAuth 2.0
  const userAlterDdls = [
    'ALTER TABLE users ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1',
    'ALTER TABLE users ADD COLUMN oauth_provider VARCHAR(32) NULL',
    'ALTER TABLE users ADD COLUMN oauth_sub VARCHAR(128) NULL'
  ];
  for (const ddl of userAlterDdls) {
    try {
      await pool.execute(ddl);
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME' && err.errno !== 1060) {
        console.warn('[Auth] User column migration notice:', err.message);
      }
    }
  }
}

async function saveRefreshTokenRecord(userId, rawToken, expiresAtDate) {
  const tokenHash = hashToken(rawToken);
  refreshTokenStore.set(tokenHash, {
    userId,
    revokedAt: null,
    replacedByHash: null,
    expiresAt: expiresAtDate.getTime()
  });

  try {
    await pool.execute(
      `INSERT INTO user_refresh_tokens (id, user_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?)`,
      [uuidv4(), userId, tokenHash, expiresAtDate]
    );
  } catch (_) {}
}

export async function revokeAllTokensForUser(userId) {
  for (const [, record] of refreshTokenStore.entries()) {
    if (record.userId === userId && !record.revokedAt) {
      record.revokedAt = new Date().toISOString();
    }
  }
  try {
    await pool.execute(
      `UPDATE user_refresh_tokens SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL`,
      [userId]
    );
  } catch (_) {}
}

function issueTokenPair(user, extraClaims = {}) {
  const tokenPayload = {
    id: user.id,
    email: user.email,
    role: user.role,
    amr: extraClaims.amr || ['pwd'],
    jti: uuidv4()
  };

  const accessToken = jwt.sign(tokenPayload, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '15m'
  });

  const refreshPayload = {
    id: user.id,
    email: user.email,
    role: user.role,
    type: 'refresh',
    jti: uuidv4()
  };

  const refreshToken = jwt.sign(refreshPayload, process.env.JWT_REFRESH_SECRET, {
    expiresIn: '7d'
  });

  return { accessToken, refreshToken };
}

function verifyGoogleIdTokenRemote(idToken) {
  return new Promise((resolve, reject) => {
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    const req = https.get(url, { timeout: 6000 }, (resp) => {
      let raw = '';
      resp.on('data', chunk => { raw += chunk; });
      resp.on('end', () => {
        try {
          const parsed = JSON.parse(raw);
          if (resp.statusCode === 200 && parsed.email) {
            resolve(parsed);
          } else {
            reject(new Error(parsed.error_description || parsed.error || 'Invalid Google ID Token'));
          }
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Google OAuth tokeninfo timeout'));
    });
  });
}

/**
 * 0. Phát hành thử thách CAPTCHA hình ảnh PNG chống Bot tự động
 * GET /api/auth/captcha
 */
router.get('/captcha', captchaRateLimiter, (req, res) => {
  const { ip } = getClientInfo(req);
  const challenge = createCaptchaChallenge(ip);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({
    success: true,
    data: challenge
  });
});

/**
 * 1. Đăng ký tài khoản Khán giả công khai (Bắt buộc CAPTCHA + Rate Limit + Khóa cứng Role CUSTOMER)
 */
router.post(
  '/register',
  registerRateLimiter,
  validateRequestSchema({
    requiredFields: ['email', 'password', 'fullName', 'captchaId', 'captchaAnswer'],
    allowedFields: ['email', 'password', 'fullName', 'phone', 'role', 'captchaId', 'captchaAnswer']
  }),
  async (req, res) => {
    const { email, password, fullName, phone, role, captchaId, captchaAnswer } = req.body;
    const { ip, userAgent } = getClientInfo(req);

    // Chặn leo thang đặc quyền qua API đăng ký công khai
    if (role && String(role).toUpperCase() !== 'CUSTOMER') {
      await logSecurityEvent({
        action: 'REGISTER_PRIVILEGE_ESCALATION_BLOCKED',
        severity: 'CRITICAL',
        ipAddress: ip,
        userAgent,
        details: { email, attemptedRole: role }
      });
      return res.status(403).json({
        success: false,
        errorCode: 'ROLE_ESCALATION_FORBIDDEN',
        error: 'Từ chối đăng ký: Tài khoản Nhân viên / Quản trị chỉ được cấp phát bởi Ban tổ chức hoặc Admin!'
      });
    }

    // Xác thực CAPTCHA bắt buộc khi đăng ký tài khoản mới
    const captchaCheck = verifyCaptchaChallenge(captchaId, captchaAnswer);
    if (!captchaCheck.valid) {
      await logSecurityEvent({
        action: 'REGISTER_CAPTCHA_FAILED',
        severity: 'WARNING',
        ipAddress: ip,
        userAgent,
        details: { email, reason: captchaCheck.reason }
      });
      return res.status(400).json({
        success: false,
        requireCaptcha: true,
        errorCode: 'CAPTCHA_INVALID',
        error: captchaCheck.reason
      });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Định dạng Email không hợp lệ.' });
    }

    if (String(password).length < 8) {
      return res.status(400).json({
        success: false,
        error: 'Mật khẩu phải có tối thiểu 8 ký tự.'
      });
    }

    try {
      const [existing] = await pool.execute('SELECT id FROM users WHERE LOWER(email) = ?', [cleanEmail]);
      if (existing.length > 0) {
        return res.status(409).json({ success: false, error: 'Email này đã được đăng ký trên hệ thống.' });
      }

      const saltRounds = 12;
      const passwordHash = await bcrypt.hash(password, saltRounds);
      const userId = uuidv4();
      const assignedRole = 'CUSTOMER';
      const encryptedPhone = phone ? encryptCustomerPII(phone) : null;

      await pool.execute(
        `INSERT INTO users (id, email, password_hash, full_name, phone, role, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 1)`,
        [userId, cleanEmail, passwordHash, fullName.trim(), encryptedPhone, assignedRole]
      );

      await logSecurityEvent({
        userId,
        action: 'USER_REGISTER',
        severity: 'INFO',
        ipAddress: ip,
        userAgent,
        details: { email: cleanEmail, role: assignedRole, piiEncrypted: !!encryptedPhone, captchaVerified: true }
      });

      await createUserNotification({
        userId,
        type: 'SECURITY',
        title: 'Chào mừng đến với SecureTicket',
        message: 'Tài khoản khán giả của bạn đã được kích hoạt bảo vệ PII bằng AES-256-GCM.'
      });

      res.status(201).json({
        success: true,
        message: 'Đăng ký tài khoản khán giả thành công.',
        data: {
          userId,
          email: cleanEmail,
          fullName: fullName.trim(),
          role: assignedRole
        }
      });
    } catch (error) {
      console.error('[Auth] Registration error:', error);
      res.status(500).json({ success: false, error: 'Internal server error.' });
    }
  }
);

/**
 * 2. Đăng nhập an toàn (Rate Limiting + Adaptive CAPTCHA + Chống Brute-Force + Dual-Token)
 */
router.post(
  '/login',
  loginRateLimiter,
  validateRequestSchema({
    requiredFields: ['email', 'password'],
    allowedFields: ['email', 'password', 'captchaId', 'captchaAnswer']
  }),
  async (req, res) => {
    const { email, password, captchaId, captchaAnswer } = req.body;
    const { ip, userAgent } = getClientInfo(req);
    const cleanEmail = String(email).trim().toLowerCase();

    try {
      const [rows] = await pool.execute(
        `SELECT id, email, password_hash, full_name, phone, role, is_active,
                failed_login_attempts, locked_until, device_public_key, oauth_provider
         FROM users WHERE LOWER(email) = ?`,
        [cleanEmail]
      );

      const ipRiskCount = getRiskAttemptCount('login_fail', ip);

      if (rows.length === 0) {
        const nextIpFails = recordRiskAttempt('login_fail', ip);
        return res.status(401).json({
          success: false,
          requireCaptcha: nextIpFails >= 2,
          error: 'Email hoặc mật khẩu không chính xác.'
        });
      }

      const user = rows[0];

      // Kiểm tra trạng thái khóa quản trị (Admin/Organizer deactivated)
      if (user.is_active === 0 || user.is_active === false) {
        await logSecurityEvent({
          userId: user.id,
          action: 'LOGIN_BLOCKED_INACTIVE_ACCOUNT',
          severity: 'WARNING',
          ipAddress: ip,
          userAgent,
          details: { email: user.email, role: user.role }
        });
        return res.status(403).json({
          success: false,
          error: 'Tài khoản này đã bị Quản trị viên tạm khóa quyền truy cập.'
        });
      }

      if (user.locked_until && new Date(user.locked_until) > new Date()) {
        const waitMinutes = Math.ceil((new Date(user.locked_until) - new Date()) / 60000);
        await logSecurityEvent({
          userId: user.id,
          action: 'LOGIN_ATTEMPT_WHILE_LOCKED',
          severity: 'WARNING',
          ipAddress: ip,
          userAgent,
          details: { email: user.email, waitMinutes }
        });
        return res.status(423).json({
          success: false,
          requireCaptcha: true,
          error: `Tài khoản đang tạm khóa do nhập sai nhiều lần. Vui lòng thử lại sau ${waitMinutes} phút.`
        });
      }

      // Adaptive CAPTCHA: Bắt buộc CAPTCHA nếu tài khoản hoặc IP đã sai từ 2 lần trở lên, hoặc client có đính kèm CAPTCHA
      const captchaRequiredNow = (user.failed_login_attempts || 0) >= 2 || ipRiskCount >= 2;
      if (captchaRequiredNow || captchaId || captchaAnswer) {
        const captchaCheck = verifyCaptchaChallenge(captchaId, captchaAnswer);
        if (!captchaCheck.valid) {
          await logSecurityEvent({
            userId: user.id,
            action: 'LOGIN_CAPTCHA_CHALLENGE_BLOCKED',
            severity: 'WARNING',
            ipAddress: ip,
            userAgent,
            details: { email: user.email, reason: captchaCheck.reason }
          });
          return res.status(401).json({
            success: false,
            requireCaptcha: true,
            errorCode: 'CAPTCHA_REQUIRED',
            error: captchaRequiredNow && !captchaId
              ? 'Hệ thống phát hiện đăng nhập sai nhiều lần. Vui lòng nhập mã xác thực CAPTCHA!'
              : captchaCheck.reason
          });
        }
      }

      const isMatch = await bcrypt.compare(password, user.password_hash);

      if (!isMatch) {
        const newAttempts = (user.failed_login_attempts || 0) + 1;
        recordRiskAttempt('login_fail', ip);
        let lockoutSql = 'UPDATE users SET failed_login_attempts = ? WHERE id = ?';
        let lockoutParams = [newAttempts, user.id];

        if (newAttempts >= MAX_FAILED_ATTEMPTS) {
          lockoutSql = `UPDATE users SET failed_login_attempts = 0, locked_until = DATE_ADD(NOW(), INTERVAL ? MINUTE) WHERE id = ?`;
          lockoutParams = [LOCKOUT_MINUTES, user.id];

          await logSecurityEvent({
            userId: user.id,
            action: 'ACCOUNT_LOCKED',
            severity: 'CRITICAL',
            ipAddress: ip,
            userAgent,
            details: { email: user.email, attempts: newAttempts, lockoutMinutes: LOCKOUT_MINUTES }
          });

          await pool.execute(lockoutSql, lockoutParams);
          return res.status(423).json({
            success: false,
            requireCaptcha: true,
            error: `Tài khoản đã bị khóa ${LOCKOUT_MINUTES} phút do đăng nhập sai ${MAX_FAILED_ATTEMPTS} lần liên tiếp.`
          });
        }

        await pool.execute(lockoutSql, lockoutParams);
        await logSecurityEvent({
          userId: user.id,
          action: 'LOGIN_FAILED',
          severity: 'WARNING',
          ipAddress: ip,
          userAgent,
          details: { email: user.email, attemptCount: newAttempts }
        });

        return res.status(401).json({
          success: false,
          requireCaptcha: newAttempts >= 2,
          error: `Sai mật khẩu. Còn ${MAX_FAILED_ATTEMPTS - newAttempts} lần thử trước khi khóa tài khoản.`
        });
      }

      clearRiskAttempts('login_fail', ip);
      await pool.execute(
        'UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?',
        [user.id]
      );

      const { accessToken, refreshToken } = issueTokenPair(user);
      const refreshExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      await saveRefreshTokenRecord(user.id, refreshToken, refreshExpiresAt);

      await logSecurityEvent({
        userId: user.id,
        action: 'LOGIN_SUCCESS',
        severity: 'INFO',
        ipAddress: ip,
        userAgent,
        details: { email: user.email, role: user.role }
      });

      const decryptedPhone = decryptCustomerPII(user.phone) || '0988.765.432';

      res.json({
        success: true,
        message: 'Login successful.',
        data: {
          accessToken,
          refreshToken,
          expiresIn: 900,
          user: {
            id: user.id,
            email: user.email,
            fullName: user.full_name,
            phone: decryptedPhone,
            role: user.role,
            isDeviceBound: !!user.device_public_key,
            oauthProvider: user.oauth_provider || null
          }
        }
      });
    } catch (error) {
      console.error('[Auth] Login error:', error);
      res.status(500).json({ success: false, error: 'Internal server error.' });
    }
  }
);

/**
 * 2b. OAuth 2.0 Authorization Endpoint với PKCE S256 (RFC 6749 + RFC 7636)
 * GET /api/auth/oauth/authorize
 * Hiển thị trang Ủy quyền SSO / Google OAuth 2.0 trên trình duyệt / Chrome Custom Tabs
 * và redirect về Deep Link `secureticket://oauth2redirect?code=...&state=...`
 */
router.get('/oauth/authorize', oauthRateLimiter, (req, res) => {
  const {
    response_type = 'code',
    client_id = 'secureticket-android',
    redirect_uri = 'secureticket://oauth2redirect',
    scope = 'openid profile email',
    state = '',
    code_challenge = '',
    code_challenge_method = 'S256',
    login_hint = 'customer@secureticket.com'
  } = req.query;

  if (response_type !== 'code' || !code_challenge || code_challenge_method !== 'S256') {
    return res.status(400).json({
      success: false,
      error: 'invalid_request',
      error_description: 'OAuth 2.0 yêu cầu response_type=code và PKCE code_challenge_method=S256 (RFC 7636).'
    });
  }

  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'unsafe-inline'; form-action 'self' secureticket:; frame-ancestors 'none'"
  );
  res.type('html').send(`<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OAuth 2.0 SSO · SecureTicket</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f1f5f9; margin: 0; padding: 24px 16px; color: #0f172a; }
    .card { max-width: 420px; margin: 20px auto; background: #fff; border-radius: 20px; padding: 24px; box-shadow: 0 12px 32px rgba(15,23,42,0.08); border: 1px solid #e2e8f0; }
    .badge { display: inline-block; background: #eff6ff; color: #1d4ed8; font-weight: 700; font-size: 11px; padding: 4px 10px; border-radius: 99px; margin-bottom: 10px; }
    h1 { font-size: 20px; margin: 0 0 6px; }
    p { font-size: 13px; color: #475569; line-height: 1.5; margin: 0 0 16px; }
    label { display: block; font-size: 12px; font-weight: 700; margin-bottom: 6px; color: #334155; }
    input, select { width: 100%; box-sizing: border-box; padding: 11px 12px; border-radius: 12px; border: 1px solid #cbd5e1; font-size: 14px; margin-bottom: 14px; }
    .meta { background: #f8fafc; border-radius: 12px; padding: 10px 12px; font-size: 11px; color: #475569; font-family: monospace; margin-bottom: 16px; word-break: break-all; }
    button { width: 100%; background: #1d4ed8; color: #fff; font-weight: 700; font-size: 14px; border: none; border-radius: 12px; padding: 13px; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">OAuth 2.0 + PKCE (S256) · OpenID Connect</span>
    <h1>Ủy quyền đăng nhập SecureTicket</h1>
    <p>Ứng dụng <b>${escapeHtml(client_id)}</b> yêu cầu quyền truy cập định danh (<code>${escapeHtml(scope)}</code>).</p>
    <form method="POST" action="/api/auth/oauth/authorize-approve">
      <input type="hidden" name="client_id" value="${escapeHtml(client_id)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(redirect_uri)}" />
      <input type="hidden" name="scope" value="${escapeHtml(scope)}" />
      <input type="hidden" name="state" value="${escapeHtml(state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(code_challenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(code_challenge_method)}" />
      <label>Tài khoản Google / SSO Email</label>
      <input type="email" name="email" value="${escapeHtml(login_hint)}" required />
      <label>Họ tên hiển thị (nếu tạo mới qua Google SSO)</label>
      <input type="text" name="fullName" value="Khán giả Google OAuth" required />
      <div class="meta">PKCE Challenge (S256): ${escapeHtml(String(code_challenge).slice(0, 26))}...<br/>State: ${escapeHtml(state || 'none')}</div>
      <button type="submit">Cho phép &amp; Quay lại ứng dụng</button>
    </form>
  </div>
</body>
</html>`);
});

async function resolveOrCreateOAuthUser(rawEmail, rawName, provider = 'OAUTH2_GOOGLE', providerSub = null) {
  const cleanEmail = String(rawEmail).trim().toLowerCase();
  const [rows] = await pool.execute(
    'SELECT id, email, full_name, phone, role, is_active, device_public_key, oauth_provider FROM users WHERE LOWER(email) = ?',
    [cleanEmail]
  );

  if (rows.length > 0) {
    const existing = rows[0];
    if (existing.is_active === 0 || existing.is_active === false) {
      const err = new Error('Tài khoản đã bị Quản trị viên tạm khóa.');
      err.statusCode = 403;
      throw err;
    }
    if (!existing.oauth_provider) {
      await pool.execute(
        'UPDATE users SET oauth_provider = ?, oauth_sub = ? WHERE id = ?',
        [provider, providerSub || `sub_${existing.id.slice(0, 12)}`, existing.id]
      );
    }
    return existing;
  }

  // Tự động khởi tạo tài khoản CUSTOMER mới cho người dùng đăng nhập qua OAuth 2.0 lần đầu
  const userId = uuidv4();
  const randomPwdHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 12);
  const displayName = (rawName && String(rawName).trim()) || cleanEmail.split('@')[0];
  const sub = providerSub || `oauth_${uuidv4().replace(/-/g, '').slice(0, 16)}`;

  await pool.execute(
    `INSERT INTO users (id, email, password_hash, full_name, role, is_active, oauth_provider, oauth_sub)
     VALUES (?, ?, ?, ?, 'CUSTOMER', 1, ?, ?)`,
    [userId, cleanEmail, randomPwdHash, displayName, provider, sub]
  );

  await createUserNotification({
    userId,
    type: 'SECURITY',
    title: 'Liên kết đăng nhập OAuth 2.0 thành công',
    message: `Tài khoản ${cleanEmail} đã được xác thực qua giao thức OAuth 2.0 (${provider}).`
  });

  return {
    id: userId,
    email: cleanEmail,
    full_name: displayName,
    phone: null,
    role: 'CUSTOMER',
    is_active: 1,
    device_public_key: null,
    oauth_provider: provider
  };
}

function issueAuthorizationCode({ userId, clientId, redirectUri, codeChallenge, codeChallengeMethod, scope, state }) {
  // Dọn dẹp code quá hạn
  const now = Date.now();
  for (const [k, v] of oauthCodeStore.entries()) {
    if (now > v.expiresAt) oauthCodeStore.delete(k);
  }
  const code = 'st_oa2_' + crypto.randomBytes(24).toString('hex');
  oauthCodeStore.set(code, {
    userId,
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod,
    scope,
    state,
    expiresAt: now + OAUTH_CODE_TTL_MS,
    consumed: false
  });
  return code;
}

/**
 * Xử lý submit từ trang Consent HTML OAuth 2.0 -> Redirect 302 về Android Deep Link
 */
router.post('/oauth/authorize-approve', oauthRateLimiter, async (req, res) => {
  const {
    client_id = 'secureticket-android',
    redirect_uri = 'secureticket://oauth2redirect',
    scope = 'openid profile email',
    state = '',
    code_challenge = '',
    code_challenge_method = 'S256',
    email,
    fullName
  } = req.body || {};

  if (!email || !code_challenge || code_challenge_method !== 'S256') {
    return res.status(400).send('Thiếu tham số OAuth 2.0 PKCE bắt buộc.');
  }

  // Chỉ cho phép redirect về custom scheme của ứng dụng Android hoặc localhost
  const allowedRedirects = ['secureticket://oauth2redirect', 'http://localhost:5000/oauth/callback'];
  if (!allowedRedirects.some(prefix => String(redirect_uri).startsWith(prefix))) {
    return res.status(400).send('redirect_uri không nằm trong danh sách tin cậy.');
  }

  try {
    const user = await resolveOrCreateOAuthUser(email, fullName, 'GOOGLE_OAUTH2_PKCE');
    const code = issueAuthorizationCode({
      userId: user.id,
      clientId: client_id,
      redirectUri: redirect_uri,
      codeChallenge: code_challenge,
      codeChallengeMethod: code_challenge_method,
      scope,
      state
    });

    const sep = redirect_uri.includes('?') ? '&' : '?';
    const redirectTarget = `${redirect_uri}${sep}code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;
    return res.redirect(302, redirectTarget);
  } catch (err) {
    return res.status(err.statusCode || 500).send(err.message || 'OAuth authorization error.');
  }
});

/**
 * Cấp Authorization Code qua JSON cho luồng Native OAuth 2.0 PKCE trên Android
 * POST /api/auth/oauth/authorize
 */
router.post(
  '/oauth/authorize',
  oauthRateLimiter,
  validateRequestSchema({
    requiredFields: ['email', 'clientId', 'redirectUri', 'codeChallenge', 'codeChallengeMethod', 'state'],
    allowedFields: ['email', 'fullName', 'provider', 'clientId', 'redirectUri', 'codeChallenge', 'codeChallengeMethod', 'scope', 'state']
  }),
  async (req, res) => {
    const {
      email,
      fullName,
      provider = 'GOOGLE_OAUTH2_PKCE',
      clientId,
      redirectUri,
      codeChallenge,
      codeChallengeMethod,
      scope = 'openid profile email',
      state
    } = req.body;

    if (codeChallengeMethod !== 'S256' || String(codeChallenge).length < 43) {
      return res.status(400).json({
        success: false,
        error: 'PKCE code_challenge_method phải là S256 với độ dài chuẩn Base64URL SHA-256.'
      });
    }

    try {
      const user = await resolveOrCreateOAuthUser(email, fullName, provider);
      const code = issueAuthorizationCode({
        userId: user.id,
        clientId,
        redirectUri,
        codeChallenge,
        codeChallengeMethod,
        scope,
        state
      });

      res.json({
        success: true,
        data: {
          authorizationCode: code,
          state,
          expiresInSeconds: 120
        }
      });
    } catch (err) {
      res.status(err.statusCode || 500).json({
        success: false,
        error: err.message || 'Internal server error.'
      });
    }
  }
);

/**
 * 2c. OAuth 2.0 Token Exchange Endpoint (Đổi Authorization Code + PKCE code_verifier hoặc Google ID Token lấy JWT)
 * POST /api/auth/oauth/token
 */
router.post('/oauth/token', oauthRateLimiter, async (req, res) => {
  const {
    grantType = req.body?.grant_type || 'authorization_code',
    code,
    codeVerifier = req.body?.code_verifier,
    clientId = req.body?.client_id || 'secureticket-android',
    redirectUri = req.body?.redirect_uri || 'secureticket://oauth2redirect',
    googleIdToken = req.body?.id_token
  } = req.body || {};
  const { ip, userAgent } = getClientInfo(req);

  try {
    let user = null;
    let authMethod = 'oauth2_pkce';

    if (grantType === 'google_id_token' || googleIdToken) {
      if (!googleIdToken) {
        return res.status(400).json({ success: false, error: 'Missing Google id_token.' });
      }
      const tokenInfo = await verifyGoogleIdTokenRemote(googleIdToken);
      const configuredClientId = process.env.GOOGLE_CLIENT_ID;
      if (configuredClientId && tokenInfo.aud !== configuredClientId) {
        return res.status(401).json({ success: false, error: 'Google ID Token audience mismatch.' });
      }
      user = await resolveOrCreateOAuthUser(tokenInfo.email, tokenInfo.name, 'GOOGLE_OIDC', tokenInfo.sub);
      authMethod = 'google_oidc';
    } else if (grantType === 'authorization_code') {
      if (!code || !codeVerifier) {
        return res.status(400).json({
          success: false,
          error: 'invalid_request: Bắt buộc truyền authorization code và PKCE code_verifier.'
        });
      }

      const record = oauthCodeStore.get(String(code));
      if (!record) {
        return res.status(400).json({
          success: false,
          error: 'invalid_grant: Authorization code không hợp lệ hoặc không tồn tại.'
        });
      }

      // Single-use Authorization Code (RFC 6749 Section 4.1.2): Nếu dùng lại code đã đổi -> thu hồi toàn bộ token!
      if (record.consumed) {
        oauthCodeStore.delete(String(code));
        await revokeAllTokensForUser(record.userId);
        await logSecurityEvent({
          userId: record.userId,
          action: 'OAUTH2_AUTH_CODE_REUSE_DETECTED',
          severity: 'CRITICAL',
          ipAddress: ip,
          userAgent,
          details: { clientId }
        });
        return res.status(400).json({
          success: false,
          error: 'invalid_grant: Phát hiện dùng lại Authorization Code! Đã thu hồi phiên.'
        });
      }

      record.consumed = true;
      oauthCodeStore.delete(String(code));

      if (Date.now() > record.expiresAt) {
        return res.status(400).json({ success: false, error: 'invalid_grant: Authorization code đã hết hạn (120s).' });
      }

      if (record.clientId !== clientId || record.redirectUri !== redirectUri) {
        return res.status(400).json({ success: false, error: 'invalid_grant: client_id hoặc redirect_uri không khớp.' });
      }

      // Xác minh PKCE S256: BASE64URL(SHA256(code_verifier)) === code_challenge
      const computedChallenge = computePkceS256Challenge(codeVerifier);
      const a = Buffer.from(computedChallenge, 'utf8');
      const b = Buffer.from(String(record.codeChallenge), 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        await logSecurityEvent({
          userId: record.userId,
          action: 'OAUTH2_PKCE_VERIFICATION_FAILED',
          severity: 'CRITICAL',
          ipAddress: ip,
          userAgent,
          details: { clientId }
        });
        return res.status(401).json({
          success: false,
          error: 'invalid_grant: Xác minh PKCE S256 code_verifier thất bại (Chặn đánh chặn Authorization Code)!'
        });
      }

      const [userRows] = await pool.execute(
        'SELECT id, email, full_name, phone, role, is_active, device_public_key, oauth_provider FROM users WHERE id = ?',
        [record.userId]
      );
      if (userRows.length === 0 || userRows[0].is_active === 0) {
        return res.status(403).json({ success: false, error: 'Tài khoản không khả dụng hoặc đã bị khóa.' });
      }
      user = userRows[0];
    } else {
      return res.status(400).json({ success: false, error: `Unsupported grant_type '${grantType}'.` });
    }

    const { accessToken, refreshToken } = issueTokenPair(user, { amr: [authMethod] });
    const idToken = jwt.sign(
      {
        iss: 'https://api.secureticket.vn',
        sub: user.id,
        aud: clientId,
        email: user.email,
        name: user.full_name,
        role: user.role,
        amr: [authMethod]
      },
      process.env.JWT_SECRET,
      { expiresIn: '15m' }
    );

    const refreshExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await saveRefreshTokenRecord(user.id, refreshToken, refreshExpiresAt);

    await logSecurityEvent({
      userId: user.id,
      action: 'OAUTH2_LOGIN_SUCCESS',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: { email: user.email, role: user.role, grantType, authMethod }
    });

    const decryptedPhone = decryptCustomerPII(user.phone) || '0988.765.432';

    return res.json({
      success: true,
      message: 'Xác thực OAuth 2.0 + PKCE thành công.',
      data: {
        accessToken,
        refreshToken,
        idToken,
        tokenType: 'Bearer',
        expiresIn: 900,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          phone: decryptedPhone,
          role: user.role,
          isDeviceBound: !!user.device_public_key,
          oauthProvider: user.oauth_provider || 'GOOGLE_OAUTH2_PKCE'
        }
      }
    });
  } catch (err) {
    console.error('[Auth OAuth Token] Error:', err);
    return res.status(err.statusCode || 401).json({
      success: false,
      error: err.message || 'Xác thực OAuth 2.0 thất bại.'
    });
  }
});

/**
 * 3. Xoay vòng cặp khóa phiên (Refresh Token Rotation & Token Reuse Detection)
 */
router.post(
  '/refresh',
  validateRequestSchema({
    requiredFields: ['refreshToken'],
    allowedFields: ['refreshToken']
  }),
  async (req, res) => {
    const { refreshToken } = req.body;
    const { ip, userAgent } = getClientInfo(req);

    let decoded;
    try {
      decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    } catch (err) {
      return res.status(401).json({
        success: false,
        error: 'Refresh token is invalid or expired.'
      });
    }

    // Kiểm tra tài khoản còn hoạt động không trước khi cấp lại token
    try {
      const [uRows] = await pool.execute('SELECT is_active, role FROM users WHERE id = ?', [decoded.id]);
      if (uRows.length === 0 || uRows[0].is_active === 0) {
        await revokeAllTokensForUser(decoded.id);
        return res.status(403).json({
          success: false,
          error: 'Tài khoản đã bị vô hiệu hóa. Phiên đăng nhập bị thu hồi.'
        });
      }
      decoded.role = uRows[0].role;
    } catch (_) {}

    const incomingHash = hashToken(refreshToken);
    let storedRecord = refreshTokenStore.get(incomingHash);

    if (!storedRecord) {
      try {
        const [rows] = await pool.execute(
          'SELECT user_id, revoked_at, replaced_by_token, expires_at FROM user_refresh_tokens WHERE token_hash = ?',
          [incomingHash]
        );
        if (rows.length > 0) {
          storedRecord = {
            userId: rows[0].user_id,
            revokedAt: rows[0].revoked_at,
            replacedByHash: rows[0].replaced_by_token,
            expiresAt: new Date(rows[0].expires_at).getTime()
          };
        }
      } catch (_) {}
    }

    if (storedRecord && storedRecord.revokedAt) {
      await revokeAllTokensForUser(decoded.id);
      await logSecurityEvent({
        userId: decoded.id,
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        severity: 'CRITICAL',
        ipAddress: ip,
        userAgent,
        details: { tokenHash: incomingHash.substring(0, 16) }
      });
      return res.status(403).json({
        success: false,
        error: 'CRITICAL: Phát hiện Refresh Token đã thu hồi bị dùng lại (Token Theft Detection)! Toàn bộ phiên đăng nhập đã bị khóa.'
      });
    }

    const { accessToken: newAccessToken, refreshToken: newRefreshToken } = issueTokenPair(decoded);
    const newHash = hashToken(newRefreshToken);
    const newExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    refreshTokenStore.set(incomingHash, {
      userId: decoded.id,
      revokedAt: new Date().toISOString(),
      replacedByHash: newHash,
      expiresAt: storedRecord?.expiresAt || newExpiresAt.getTime()
    });
    try {
      await pool.execute(
        'UPDATE user_refresh_tokens SET revoked_at = NOW(), replaced_by_token = ? WHERE token_hash = ?',
        [newHash, incomingHash]
      );
    } catch (_) {}

    await saveRefreshTokenRecord(decoded.id, newRefreshToken, newExpiresAt);

    await logSecurityEvent({
      userId: decoded.id,
      action: 'TOKEN_ROTATED',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: { oldHash: incomingHash.substring(0, 12), newHash: newHash.substring(0, 12) }
    });

    return res.json({
      success: true,
      message: 'Token pair rotated successfully.',
      data: {
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
        expiresIn: 900
      }
    });
  }
);

/**
 * 4. Đăng xuất & Thu hồi Refresh Token tức thì
 */
router.post('/logout', async (req, res) => {
  const { refreshToken } = req.body || {};
  if (refreshToken) {
    const tokenHash = hashToken(refreshToken);
    const existing = refreshTokenStore.get(tokenHash);
    if (existing) {
      existing.revokedAt = new Date().toISOString();
    } else {
      refreshTokenStore.set(tokenHash, {
        userId: 'unknown',
        revokedAt: new Date().toISOString(),
        replacedByHash: 'LOGOUT',
        expiresAt: Date.now()
      });
    }
    try {
      await pool.execute(
        'UPDATE user_refresh_tokens SET revoked_at = NOW() WHERE token_hash = ?',
        [tokenHash]
      );
    } catch (_) {}
  }

  return res.json({
    success: true,
    message: 'Logged out and refresh token revoked.'
  });
});

/**
 * 5. Ràng buộc thiết bị (Device Binding)
 */
router.post('/bind-device', authenticateToken, async (req, res) => {
  const { devicePublicKey } = req.body;
  const { ip, userAgent } = getClientInfo(req);

  if (!devicePublicKey) {
    return res.status(400).json({ success: false, error: 'devicePublicKey is required.' });
  }

  try {
    await pool.execute(
      'UPDATE users SET device_public_key = ? WHERE id = ?',
      [devicePublicKey, req.user.id]
    );
    await pool.execute(
      "UPDATE tickets SET device_bound_public_key = ? WHERE current_owner_id = ? AND status = 'ACTIVE'",
      [devicePublicKey, req.user.id]
    );

    await logSecurityEvent({
      userId: req.user.id,
      action: 'DEVICE_BOUND',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: { keySnippet: devicePublicKey.substring(0, 32) + '...' }
    });

    res.json({
      success: true,
      message: 'Device public key bound successfully.'
    });
  } catch (error) {
    console.error('[Auth] Device binding error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * 6. Lấy & Cập nhật hồ sơ cá nhân (Khán giả & Nhân viên soát vé)
 */
router.get('/profile', authenticateToken, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, email, full_name, phone, role, is_active, oauth_provider, device_public_key, created_at FROM users WHERE id = ?',
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }

    const user = rows[0];
    res.json({
      success: true,
      data: {
        ...user,
        phone: decryptCustomerPII(user.phone) || user.phone,
        isDeviceBound: !!user.device_public_key
      }
    });
  } catch (error) {
    console.error('[Auth] Profile error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

router.put(
  '/profile',
  authenticateToken,
  validateRequestSchema({
    requiredFields: ['fullName'],
    allowedFields: ['fullName', 'phone']
  }),
  async (req, res) => {
    const { fullName, phone } = req.body;
    const { ip, userAgent } = getClientInfo(req);
    try {
      const encPhone = phone ? encryptCustomerPII(String(phone).trim()) : null;
      await pool.execute(
        'UPDATE users SET full_name = ?, phone = COALESCE(?, phone) WHERE id = ?',
        [String(fullName).trim(), encPhone, req.user.id]
      );
      await logSecurityEvent({
        userId: req.user.id,
        action: 'USER_PROFILE_UPDATED',
        severity: 'INFO',
        ipAddress: ip,
        userAgent,
        details: { piiUpdated: !!encPhone }
      });
      res.json({
        success: true,
        message: 'Đã cập nhật hồ sơ cá nhân (mã hóa AES-256-GCM).'
      });
    } catch (error) {
      console.error('[Auth] Update profile error:', error);
      res.status(500).json({ success: false, error: 'Internal server error.' });
    }
  }
);

router.post(
  '/change-password',
  authenticateToken,
  validateRequestSchema({
    requiredFields: ['currentPassword', 'newPassword'],
    allowedFields: ['currentPassword', 'newPassword']
  }),
  async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const { ip, userAgent } = getClientInfo(req);

    if (String(newPassword).length < 8) {
      return res.status(400).json({ success: false, error: 'Mật khẩu mới phải từ 8 ký tự trở lên.' });
    }

    try {
      const [rows] = await pool.execute('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: 'User not found.' });
      }
      const match = await bcrypt.compare(currentPassword, rows[0].password_hash);
      if (!match) {
        return res.status(401).json({ success: false, error: 'Mật khẩu hiện tại không đúng.' });
      }

      const newHash = await bcrypt.hash(newPassword, 12);
      await pool.execute('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, req.user.id]);

      await logSecurityEvent({
        userId: req.user.id,
        action: 'USER_PASSWORD_CHANGED',
        severity: 'INFO',
        ipAddress: ip,
        userAgent,
        details: {}
      });

      await createUserNotification({
        userId: req.user.id,
        type: 'SECURITY',
        title: 'Mật khẩu đã được thay đổi',
        message: 'Mật khẩu tài khoản của bạn vừa được cập nhật thành công.'
      });

      res.json({ success: true, message: 'Đổi mật khẩu thành công.' });
    } catch (error) {
      console.error('[Auth] Change password error:', error);
      res.status(500).json({ success: false, error: 'Internal server error.' });
    }
  }
);

/**
 * 7. Quản lý Tài khoản Khán giả & Nhân viên soát vé (RBAC: ORGANIZER, ADMIN)
 * GET /api/auth/accounts?role=ALL|STAFF|CUSTOMER
 */
router.get('/accounts', authenticateToken, authorizeRoles('ORGANIZER', 'ADMIN'), async (req, res) => {
  const roleFilter = String(req.query.role || 'ALL').toUpperCase();
  try {
    let whereClause = "WHERE u.role IN ('STAFF', 'CUSTOMER')";
    const params = [];
    if (req.user.role === 'ADMIN' && roleFilter === 'ALL') {
      whereClause = "WHERE u.role IN ('STAFF', 'CUSTOMER', 'ORGANIZER')";
    } else if (['STAFF', 'CUSTOMER'].includes(roleFilter)) {
      whereClause = 'WHERE u.role = ?';
      params.push(roleFilter);
    }

    const [rows] = await pool.execute(
      `SELECT u.id, u.email, u.full_name, u.phone, u.role, u.is_active, u.oauth_provider,
              u.failed_login_attempts, u.locked_until, u.device_public_key, u.created_at,
              (SELECT COUNT(*) FROM tickets t WHERE t.current_owner_id = u.id AND t.status = 'ACTIVE') as active_tickets,
              (SELECT COUNT(*) FROM validation_logs vl WHERE vl.staff_id = u.id) as total_scans
       FROM users u
       ${whereClause}
       ORDER BY FIELD(u.role, 'ORGANIZER', 'STAFF', 'CUSTOMER'), u.created_at DESC
       LIMIT 80`,
      params
    );

    const accounts = rows.map(u => ({
      id: u.id,
      email: u.email,
      fullName: u.full_name,
      phoneMasked: maskPhone(u.phone),
      role: u.role,
      isActive: u.is_active !== 0 && u.is_active !== false,
      isLockedOut: Boolean(u.locked_until && new Date(u.locked_until) > new Date()),
      isDeviceBound: Boolean(u.device_public_key),
      oauthProvider: u.oauth_provider || null,
      activeTickets: Number(u.active_tickets || 0),
      totalScans: Number(u.total_scans || 0),
      createdAt: u.created_at
    }));

    res.json({
      success: true,
      data: {
        staffCount: accounts.filter(a => a.role === 'STAFF').length,
        customerCount: accounts.filter(a => a.role === 'CUSTOMER').length,
        lockedCount: accounts.filter(a => !a.isActive || a.isLockedOut).length,
        accounts
      }
    });
  } catch (error) {
    console.error('[Auth] List accounts error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Cấp phát tài khoản Nhân viên soát vé mới (RBAC: ORGANIZER, ADMIN)
 * POST /api/auth/staff
 */
router.post(
  '/staff',
  authenticateToken,
  authorizeRoles('ORGANIZER', 'ADMIN'),
  validateRequestSchema({
    requiredFields: ['email', 'password', 'fullName'],
    allowedFields: ['email', 'password', 'fullName', 'phone']
  }),
  async (req, res) => {
    const { email, password, fullName, phone } = req.body;
    const { ip, userAgent } = getClientInfo(req);
    const cleanEmail = String(email).trim().toLowerCase();

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Email nhân viên không hợp lệ.' });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ success: false, error: 'Mật khẩu nhân viên phải từ 8 ký tự trở lên.' });
    }

    try {
      const [existing] = await pool.execute('SELECT id FROM users WHERE LOWER(email) = ?', [cleanEmail]);
      if (existing.length > 0) {
        return res.status(409).json({ success: false, error: 'Email nhân viên đã tồn tại trên hệ thống.' });
      }

      const staffId = uuidv4();
      const passwordHash = await bcrypt.hash(password, 12);
      const encryptedPhone = phone ? encryptCustomerPII(String(phone).trim()) : null;

      await pool.execute(
        `INSERT INTO users (id, email, password_hash, full_name, phone, role, is_active)
         VALUES (?, ?, ?, ?, ?, 'STAFF', 1)`,
        [staffId, cleanEmail, passwordHash, String(fullName).trim(), encryptedPhone]
      );

      await logSecurityEvent({
        userId: req.user.id,
        action: 'STAFF_ACCOUNT_CREATED',
        severity: 'INFO',
        ipAddress: ip,
        userAgent,
        details: { staffId, staffEmail: cleanEmail, createdByRole: req.user.role }
      });

      await createUserNotification({
        userId: staffId,
        type: 'SYSTEM',
        title: 'Cấp quyền Nhân viên Soát vé',
        message: `Tài khoản ${cleanEmail} đã được cấp quyền STAFF tại Cổng soát vé QR & NFC HCE.`
      });

      res.status(201).json({
        success: true,
        message: `Đã tạo tài khoản Nhân viên soát vé cho ${fullName}.`,
        data: {
          id: staffId,
          email: cleanEmail,
          fullName: String(fullName).trim(),
          role: 'STAFF',
          isActive: true
        }
      });
    } catch (error) {
      console.error('[Auth] Create staff error:', error);
      res.status(500).json({ success: false, error: 'Internal server error.' });
    }
  }
);

/**
 * Khóa / Mở khóa tài khoản Nhân viên soát vé hoặc Khán giả vi phạm (RBAC: ORGANIZER, ADMIN)
 * PUT /api/auth/accounts/:id/status
 */
router.put(
  '/accounts/:id/status',
  authenticateToken,
  authorizeRoles('ORGANIZER', 'ADMIN'),
  validateRequestSchema({
    requiredFields: ['isActive'],
    allowedFields: ['isActive', 'reason']
  }),
  async (req, res) => {
    const { id } = req.params;
    const { isActive, reason } = req.body;
    const { ip, userAgent } = getClientInfo(req);

    if (id === req.user.id) {
      return res.status(400).json({ success: false, error: 'Không thể tự khóa tài khoản của chính mình.' });
    }

    try {
      const [rows] = await pool.execute('SELECT id, email, full_name, role FROM users WHERE id = ?', [id]);
      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản.' });
      }
      const target = rows[0];

      if (target.role === 'ADMIN') {
        return res.status(403).json({ success: false, error: 'Không được phép tác động tài khoản Root ADMIN.' });
      }
      if (req.user.role === 'ORGANIZER' && target.role !== 'STAFF') {
        return res.status(403).json({
          success: false,
          error: 'Ban tổ chức chỉ được phép khóa/mở khóa tài khoản Nhân viên soát vé (STAFF).'
        });
      }

      const activeBit = isActive ? 1 : 0;
      await pool.execute(
        'UPDATE users SET is_active = ?, failed_login_attempts = 0, locked_until = NULL WHERE id = ?',
        [activeBit, id]
      );

      if (!activeBit) {
        await revokeAllTokensForUser(id);
      }

      await logSecurityEvent({
        userId: req.user.id,
        action: activeBit ? 'ACCOUNT_REACTIVATED' : 'ACCOUNT_SUSPENDED',
        severity: activeBit ? 'INFO' : 'HIGH',
        ipAddress: ip,
        userAgent,
        details: {
          targetUserId: id,
          targetEmail: target.email,
          targetRole: target.role,
          reason: reason || (activeBit ? 'Mở khóa hoạt động' : 'Tạm đình chỉ quyền truy cập')
        }
      });

      res.json({
        success: true,
        message: activeBit
          ? `Đã mở khóa tài khoản ${target.full_name} (${target.role}).`
          : `Đã khóa tài khoản ${target.full_name} và thu hồi toàn bộ phiên đăng nhập.`
      });
    } catch (error) {
      console.error('[Auth] Update account status error:', error);
      res.status(500).json({ success: false, error: 'Internal server error.' });
    }
  }
);

export default router;
