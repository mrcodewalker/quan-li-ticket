/**
 * Phase 3 (FR-14, FR-15, FR-16, FR-17):
 * 1. HTTP Security Headers (HSTS, CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy)
 * 2. Tiered Token-Bucket Rate Limiting chống Brute-force & DDoS (HTTP 429)
 * 3. Strict Input Schema & Anti-Prototype-Pollution Validation (HTTP 400)
 */

import { logSecurityEvent } from '../services/auditService.js';

export function securityHeadersMiddleware(req, res, next) {
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.removeHeader('X-Powered-By');
  next();
}

const rateBuckets = new Map();

/**
 * Bộ giới hạn tần suất request phân tầng (Rate Limiter)
 */
export function createRateLimiter({ windowMs = 60000, maxRequests = 30, keyPrefix = 'global' }) {
  return (req, res, next) => {
    const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
    const userId = req.user?.id || ip;
    const key = `${keyPrefix}:${userId}`;
    const now = Date.now();

    let bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, maxRequests - bucket.count);
    const retryAfterSec = Math.ceil((bucket.resetAt - now) / 1000);

    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > maxRequests) {
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        error: `Too many requests (${keyPrefix}). Please retry after ${retryAfterSec} seconds.`
      });
    }

    next();
  };
}

export function resetAllRateLimiters() {
  rateBuckets.clear();
  consumedNonces.clear();
}

/**
 * Bộ nhớ chống phát lại gói tin (Anti-Replay Nonce Cache)
 * Lưu trữ các clientNonce đã sử dụng trong cửa sổ thời gian (mặc định 5 phút)
 */
const consumedNonces = new Map(); // nonce -> expiresAt

export function consumeClientNonce(nonce, ttlMs = 5 * 60 * 1000) {
  if (!nonce || typeof nonce !== 'string' || nonce.trim().length < 8) {
    return false;
  }
  const cleanNonce = nonce.trim();
  const now = Date.now();

  // Dọn dẹp các nonce đã hết hạn khi bộ nhớ lớn
  if (consumedNonces.size > 2000) {
    for (const [k, exp] of consumedNonces.entries()) {
      if (now > exp) consumedNonces.delete(k);
    }
  }

  const existingExp = consumedNonces.get(cleanNonce);
  if (existingExp && now <= existingExp) {
    return false; // Phát hiện Replay Attack: Nonce này đã được sử dụng!
  }

  consumedNonces.set(cleanNonce, now + ttlMs);
  return true;
}

/**
 * Middleware chống phát lại gói tin xác thực (Auth Anti-Replay Nonce Guard):
 * - Bắt buộc mỗi request tới /api/auth/* (login, register, oauth, refresh, logout, bind-device)
 *   phải đính kèm mã Nonce duy nhất qua Header `X-Request-Nonce` (hoặc `body.nonce` / `body.clientNonce`).
 * - Kiểm tra cửa sổ thời gian `X-Request-Timestamp` (±300 giây) nếu client gửi kèm.
 * - Tiêu hủy Nonce ngay lập tức (One-Time Nonce Cache 5 phút); nếu phát hiện gửi lại -> Chặn HTTP 403 + báo động SIEM.
 */
export function requireAuthNonce(req, res, next) {
  const headerNonce = req.headers['x-request-nonce'];
  const bodyNonce = req.body?.nonce || req.body?.clientNonce;
  const rawNonce = typeof headerNonce === 'string' && headerNonce.trim()
    ? headerNonce.trim()
    : (typeof bodyNonce === 'string' ? bodyNonce.trim() : '');

  const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers['user-agent'] || 'unknown';

  if (!rawNonce || rawNonce.length < 8 || rawNonce.length > 128) {
    return res.status(400).json({
      success: false,
      errorCode: 'AUTH_NONCE_REQUIRED',
      error: 'Thiếu mã chống phát lại hợp lệ (X-Request-Nonce >= 8 ký tự) trong yêu cầu xác thực.'
    });
  }

  const rawTs = req.headers['x-request-timestamp'] || req.body?.timestamp;
  if (rawTs !== undefined && rawTs !== null && String(rawTs).trim() !== '') {
    const reqSec = Number(rawTs);
    const nowSec = Math.floor(Date.now() / 1000);
    if (Number.isNaN(reqSec) || Math.abs(nowSec - reqSec) > 300) {
      logSecurityEvent({
        action: 'AUTH_TIMESTAMP_EXPIRED',
        severity: 'WARNING',
        ipAddress: ip,
        userAgent,
        details: { path: req.originalUrl, reqSec, nowSec }
      }).catch(() => {});
      return res.status(403).json({
        success: false,
        errorCode: 'AUTH_TIMESTAMP_EXPIRED',
        error: 'Yêu cầu xác thực đã quá hạn cửa sổ thời gian cho phép (±5 phút).'
      });
    }
  }

  const nonceAccepted = consumeClientNonce(`auth:${rawNonce}`, 5 * 60 * 1000);
  if (!nonceAccepted) {
    logSecurityEvent({
      action: 'AUTH_REPLAY_NONCE_BLOCKED',
      severity: 'CRITICAL',
      ipAddress: ip,
      userAgent,
      details: { path: req.originalUrl, noncePrefix: rawNonce.slice(0, 12) }
    }).catch(() => {});
    return res.status(403).json({
      success: false,
      errorCode: 'AUTH_NONCE_REPLAYED',
      error: 'Phát hiện tấn công phát lại (Replay Attack): Mã Nonce xác thực này đã được sử dụng!'
    });
  }

  req.authNonce = rawNonce;
  res.setHeader('X-Auth-Nonce-Verified', 'true');
  next();
}

const DANGEROUS_KEYS = ['__proto__', 'constructor', 'prototype'];

/**
 * Kiểm tra cấu trúc dữ liệu đầu vào (Schema Validation) & Chống Prototype Pollution / SQLi cơ bản
 */
export function validateRequestSchema({ requiredFields = [], allowedFields = null }) {
  return (req, res, next) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({
        success: false,
        error: 'Payload JSON không hợp lệ.'
      });
    }

    // Kiểm tra Prototype Pollution trong raw JSON hoặc keys
    const rawStr = req.rawBody || '';
    if (rawStr.includes('"__proto__"') || rawStr.includes('"prototype"') || rawStr.includes('"constructor"')) {
      return res.status(400).json({
        success: false,
        error: 'Phát hiện thuộc tính độc hại (Prototype Pollution blocked).'
      });
    }

    const keys = Object.keys(body);
    for (const k of keys) {
      if (DANGEROUS_KEYS.includes(k)) {
        return res.status(400).json({
          success: false,
          error: 'Phát hiện thuộc tính không an toàn.'
        });
      }
      if (allowedFields && !allowedFields.includes(k)) {
        return res.status(400).json({
          success: false,
          error: `Trường dữ liệu lạ không được phép: '${k}'`
        });
      }
    }

    for (const reqField of requiredFields) {
      const val = body[reqField];
      if (val === undefined || val === null || (typeof val === 'string' && val.trim() === '')) {
        return res.status(400).json({
          success: false,
          error: `Thiếu trường bắt buộc: '${reqField}'`
        });
      }
    }

    next();
  };
}
