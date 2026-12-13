import express from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';
import { authenticateToken, authorizeRoles, getClientInfo } from '../middlewares/authMiddleware.js';
import { createRateLimiter, validateRequestSchema, requireAuthNonce } from '../middlewares/securityMiddleware.js';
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
import { verifyFirebaseEmailToken, verifyFirebaseGoogleToken } from '../services/firebase-auth-service.js';

const router = express.Router();
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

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


function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function maskPhone(rawPhone) {
  const plain = decryptCustomerPII(rawPhone) || rawPhone || '';
  const digits = String(plain).replace(/\D/g, '');
  if (digits.length >= 7) {
    return `${digits.slice(0, 4)}***${digits.slice(-3)}`;
  }
  return digits ? '***' : 'Chưa cập nhật';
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
    jti: uuidv4(),
    ...(extraClaims.authNonce ? { nonce: extraClaims.authNonce } : {})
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
 * 1. Đăng ký tài khoản mới ở trạng thái chờ xác minh email Firebase.
 */
router.post(
  '/register',
  registerRateLimiter,
  requireAuthNonce,
  validateRequestSchema({
    requiredFields: ['email', 'fullName', 'captchaId', 'captchaAnswer', 'firebaseIdToken'],
    allowedFields: ['email', 'fullName', 'phone', 'role', 'captchaId', 'captchaAnswer', 'firebaseIdToken', 'nonce', 'clientNonce', 'timestamp']
  }),
  async (req, res) => {
    const { email, fullName, phone, role, captchaId, captchaAnswer, firebaseIdToken } = req.body;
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

    const displayName = typeof fullName === 'string' ? fullName.trim() : '';
    if (!displayName || displayName.length > 255 ||
        typeof firebaseIdToken !== 'string' || firebaseIdToken.length < 100 || firebaseIdToken.length > 8192) {
      return res.status(400).json({
        success: false,
        error: 'Thông tin đăng ký hoặc Firebase ID token không hợp lệ.'
      });
    }

    try {
      const identity = await verifyFirebaseEmailToken(firebaseIdToken);
      if (identity.email.trim().toLowerCase() !== cleanEmail) {
        return res.status(401).json({ success: false, error: 'Email không khớp tài khoản Firebase.' });
      }
      const [existing] = await pool.execute(
        'SELECT id, oauth_provider, oauth_sub, is_active FROM users WHERE LOWER(email) = ?', [cleanEmail]
      );
      if (existing.length > 0) {
        if (existing[0].oauth_provider === 'FIREBASE_EMAIL_PENDING' &&
            existing[0].oauth_sub === identity.uid && !existing[0].is_active) {
          return res.json({
            success: true,
            message: 'Tài khoản đang chờ xác minh email Firebase.',
            data: { userId: existing[0].id, email: cleanEmail, emailVerified: false }
          });
        }
        return res.status(409).json({ success: false, error: 'Email này đã được đăng ký trên hệ thống.' });
      }

      const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
      const userId = uuidv4();
      const assignedRole = 'CUSTOMER';
      const encryptedPhone = phone ? encryptCustomerPII(phone) : null;

      await pool.execute(
        `INSERT INTO users (id, email, password_hash, full_name, phone, role, is_active, oauth_provider, oauth_sub)
         VALUES (?, ?, ?, ?, ?, 'CUSTOMER', 0, 'FIREBASE_EMAIL_PENDING', ?)`,
        [userId, cleanEmail, passwordHash, displayName, encryptedPhone, identity.uid]
      );

      await logSecurityEvent({
        userId,
        action: 'USER_REGISTER_PENDING_EMAIL_VERIFICATION',
        severity: 'INFO',
        ipAddress: ip,
        userAgent,
        details: { email: cleanEmail, role: assignedRole, piiEncrypted: !!encryptedPhone, captchaVerified: true }
      }).catch(error => console.warn('[Email OTP] Registration audit failed:', error.code || 'UNKNOWN'));

      res.status(201).json({
        success: true,
        message: 'Tài khoản đã được tạo. Vui lòng xác minh email Firebase.',
        data: {
          userId,
          email: cleanEmail,
          fullName: displayName,
          role: assignedRole,
          emailVerified: false
        }
      });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ success: false, error: 'Email này đã được đăng ký trên hệ thống.' });
      }
      if (error.statusCode || error.code?.startsWith('auth/')) {
        const status = error.statusCode || 401;
        return res.status(status).json({
          success: false,
          errorCode: error.errorCode || null,
          error: error.statusCode ? error.message : 'Firebase ID token không hợp lệ.'
        });
      }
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
  requireAuthNonce,
  validateRequestSchema({
    requiredFields: ['email', 'password'],
    allowedFields: ['email', 'password', 'captchaId', 'captchaAnswer', 'nonce', 'clientNonce', 'timestamp']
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

      if (user.oauth_provider === 'FIREBASE_EMAIL_PENDING' || user.oauth_provider === 'FIREBASE_EMAIL') {
        return res.status(409).json({
          success: false,
          errorCode: 'USE_FIREBASE_EMAIL',
          error: 'Tài khoản này đăng nhập qua Firebase Email/Password.'
        });
      }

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

      const { accessToken, refreshToken } = issueTokenPair(user, { authNonce: req.authNonce });
      const refreshExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      await saveRefreshTokenRecord(user.id, refreshToken, refreshExpiresAt);

      await logSecurityEvent({
        userId: user.id,
        action: 'LOGIN_SUCCESS',
        severity: 'INFO',
        ipAddress: ip,
        userAgent,
        details: { email: user.email, role: user.role, authNonce: req.authNonce?.slice(0, 12) }
      });

      const decryptedPhone = decryptCustomerPII(user.phone) || '0988.765.432';

      res.json({
        success: true,
        message: 'Login successful.',
        data: {
          accessToken,
          refreshToken,
          expiresIn: 900,
          authNonce: req.authNonce,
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

async function resolveOrCreateFirebaseUser(identity) {
  const email = identity.email.trim().toLowerCase();
  const provider = 'FIREBASE_GOOGLE';
  const lockName = `firebase-google:${crypto.createHash('sha256').update(email).digest('hex').slice(0, 40)}`;
  const connection = await pool.getConnection();
  let locked = false;
  try {
    const [lockRows] = await connection.execute('SELECT GET_LOCK(?, 5) AS acquired', [lockName]);
    locked = lockRows[0]?.acquired === 1;
    if (!locked) {
      const error = new Error('Không thể xử lý đăng nhập Google lúc này. Vui lòng thử lại.');
      error.statusCode = 503;
      throw error;
    }

    const [linked] = await connection.execute(
      'SELECT id, email, full_name, phone, role, is_active, device_public_key, oauth_provider FROM users WHERE oauth_provider = ? AND oauth_sub = ?',
      [provider, identity.uid]
    );
    if (linked.length > 0) {
      if (linked[0].is_active === 0 || linked[0].is_active === false) {
        const error = new Error('Tài khoản đã bị khóa.');
        error.statusCode = 403;
        throw error;
      }
      return linked[0];
    }

    const [sameEmail] = await connection.execute('SELECT id FROM users WHERE LOWER(email) = ?', [email]);
    if (sameEmail.length > 0) {
      const error = new Error('Email đã có tài khoản. Hãy đăng nhập bằng phương thức đăng ký ban đầu.');
      error.statusCode = 409;
      throw error;
    }

    const userId = uuidv4();
    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
    const displayName = String(identity.name || '').trim().slice(0, 255) || email.split('@')[0];
    await connection.execute(
      `INSERT INTO users (id, email, password_hash, full_name, role, is_active, oauth_provider, oauth_sub)
       VALUES (?, ?, ?, ?, 'CUSTOMER', 1, ?, ?)`,
      [userId, email, passwordHash, displayName, provider, identity.uid]
    );
    return {
      id: userId,
      email,
      full_name: displayName,
      phone: null,
      role: 'CUSTOMER',
      is_active: 1,
      device_public_key: null,
      oauth_provider: provider
    };
  } finally {
    try {
      if (locked) await connection.execute('SELECT RELEASE_LOCK(?)', [lockName]);
      connection.release();
    } catch (_) {
      connection.destroy();
    }
  }
}

async function resolveFirebaseEmailUser(identity) {
  const email = identity.email.trim().toLowerCase();
  const [rows] = await pool.execute(
    `SELECT id, email, full_name, phone, role, is_active, device_public_key, oauth_provider
     FROM users WHERE oauth_sub = ? AND LOWER(email) = ?
       AND oauth_provider IN ('FIREBASE_EMAIL_PENDING', 'FIREBASE_EMAIL')`,
    [identity.uid, email]
  );
  if (rows.length === 0) {
    const error = new Error('Chưa hoàn tất đăng ký tài khoản. Vui lòng đăng ký lại và giải CAPTCHA.');
    error.statusCode = 409;
    throw error;
  }

  const user = rows[0];
  if (user.oauth_provider === 'FIREBASE_EMAIL_PENDING') {
    await pool.execute(
      `UPDATE users SET oauth_provider = 'FIREBASE_EMAIL', is_active = 1
       WHERE id = ? AND oauth_provider = 'FIREBASE_EMAIL_PENDING' AND is_active = 0`,
      [user.id]
    );
    user.is_active = 1;
  }
  if (!user.is_active) {
    const error = new Error('Tài khoản đã bị khóa.');
    error.statusCode = 403;
    throw error;
  }
  return user;
}

/**
 * Đổi Firebase ID token của Google hoặc Email/Password đã xác minh thành JWT của API.
 */
router.post('/oauth/token', oauthRateLimiter, requireAuthNonce, async (req, res) => {
  const { grantType, googleIdToken, firebaseIdToken } = req.body || {};
  const idToken = grantType === 'firebase_google' ? googleIdToken : firebaseIdToken;
  if (!['firebase_google', 'firebase_email'].includes(grantType) ||
      typeof idToken !== 'string' || idToken.length < 100 || idToken.length > 8192) {
    return res.status(400).json({ success: false, error: 'Firebase ID token không hợp lệ.' });
  }

  try {
    const identity = grantType === 'firebase_google'
      ? await verifyFirebaseGoogleToken(idToken)
      : await verifyFirebaseEmailToken(idToken, true);
    const user = grantType === 'firebase_google'
      ? await resolveOrCreateFirebaseUser(identity)
      : await resolveFirebaseEmailUser(identity);
    const { accessToken, refreshToken } = issueTokenPair(user, { amr: [grantType], authNonce: req.authNonce });
    await saveRefreshTokenRecord(user.id, refreshToken, new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));
    const { ip, userAgent } = getClientInfo(req);
    await logSecurityEvent({
      userId: user.id,
      action: grantType === 'firebase_google' ? 'FIREBASE_GOOGLE_LOGIN_SUCCESS' : 'FIREBASE_EMAIL_LOGIN_SUCCESS',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: { role: user.role }
    });
    return res.json({
      success: true,
      data: {
        accessToken,
        refreshToken,
        tokenType: 'Bearer',
        expiresIn: 900,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          phone: decryptCustomerPII(user.phone) || null,
          role: user.role,
          isDeviceBound: !!user.device_public_key,
          oauthProvider: user.oauth_provider
        }
      }
    });
  } catch (error) {
    const status = error.statusCode || (error.code?.startsWith('auth/') ? 401 : 500);
    if (status === 500) console.error('[Firebase Auth] Login error:', error);
    return res.status(status).json({
      success: false,
      errorCode: error.errorCode || null,
      error: status === 401 ? 'Firebase ID token không hợp lệ hoặc đã hết hạn.' :
        status === 500 ? 'Không thể xác thực Firebase lúc này.' : error.message
    });
  }
});

/**
 * 3. Xoay vòng cặp khóa phiên (Refresh Token Rotation & Token Reuse Detection)
 */
router.post(
  '/refresh',
  requireAuthNonce,
  validateRequestSchema({
    requiredFields: ['refreshToken'],
    allowedFields: ['refreshToken', 'nonce', 'clientNonce', 'timestamp']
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

    const { accessToken: newAccessToken, refreshToken: newRefreshToken } = issueTokenPair(decoded, { authNonce: req.authNonce });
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
router.post('/logout', requireAuthNonce, async (req, res) => {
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
router.post('/bind-device', authenticateToken, requireAuthNonce, async (req, res) => {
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
  requireAuthNonce,
  validateRequestSchema({
    requiredFields: ['currentPassword', 'newPassword'],
    allowedFields: ['currentPassword', 'newPassword', 'nonce', 'clientNonce', 'timestamp']
  }),
  async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const { ip, userAgent } = getClientInfo(req);

    if (String(newPassword).length < 8) {
      return res.status(400).json({ success: false, error: 'Mật khẩu mới phải từ 8 ký tự trở lên.' });
    }

    try {
      const [rows] = await pool.execute('SELECT password_hash, oauth_provider FROM users WHERE id = ?', [req.user.id]);
      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: 'User not found.' });
      }
      if (rows[0].oauth_provider === 'FIREBASE_EMAIL') {
        return res.status(409).json({
          success: false,
          errorCode: 'USE_FIREBASE_PASSWORD_RESET',
          error: 'Mật khẩu tài khoản này do Firebase quản lý. Hãy dùng chức năng đặt lại mật khẩu qua email.'
        });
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
      const [rows] = await pool.execute('SELECT id, email, full_name, role, oauth_provider FROM users WHERE id = ?', [id]);
      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản.' });
      }
      const target = rows[0];

      if (target.oauth_provider === 'FIREBASE_EMAIL_PENDING') {
        return res.status(409).json({ success: false, error: 'Tài khoản đang chờ xác minh email, chưa thể đổi trạng thái.' });
      }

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
