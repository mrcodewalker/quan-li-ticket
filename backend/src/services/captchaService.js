import crypto from 'crypto';
import zlib from 'zlib';

const CAPTCHA_TTL_MS = 2 * 60 * 1000; // 120 giây
const CAPTCHA_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CAPTCHA_HMAC_SECRET = process.env.JWT_SECRET || 'SecureTicket_Captcha_HMAC_2026';

// captchaId -> { answerHash, expiresAt, ip }
const captchaStore = new Map();

// adaptiveRiskMap: `${scope}:${key}` -> { failures, resetAt }
const adaptiveRiskMap = new Map();

// Bảng bitmap font 5x7 rõ nét cho các ký tự CAPTCHA
const GLYPHS_5X7 = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  J: [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '2': [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  '3': [0x1e, 0x01, 0x01, 0x0e, 0x01, 0x01, 0x1e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c]
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(typeStr, dataBuf) {
  const typeBuf = Buffer.from(typeStr, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

function renderCaptchaPngBase64(code) {
  const width = 180;
  const height = 60;
  // Mỗi dòng PNG bắt đầu bằng 1 filter byte (0x00 = None) + width * 3 bytes RGB
  const rowStride = 1 + width * 3;
  const raw = Buffer.alloc(height * rowStride, 0);

  const setPixel = (x, y, r, g, b) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
    const offset = iy * rowStride + 1 + ix * 3;
    raw[offset] = r;
    raw[offset + 1] = g;
    raw[offset + 2] = b;
  };

  // 1. Nền sáng chuyển sắc nhẹ + nhiễu hạt chống OCR
  for (let y = 0; y < height; y++) {
    raw[y * rowStride] = 0; // PNG Filter type 0
    for (let x = 0; x < width; x++) {
      const noise = crypto.randomInt(-8, 9);
      const r = Math.min(255, Math.max(0, 240 + noise));
      const g = Math.min(255, Math.max(0, 245 + noise));
      const b = Math.min(255, Math.max(0, 255 + noise));
      setPixel(x, y, r, g, b);
    }
  }

  // 2. Vẽ các đường sóng nhiễu cắt ngang
  for (let l = 0; l < 4; l++) {
    const baseY = crypto.randomInt(12, height - 12);
    const amp = crypto.randomInt(4, 11);
    const freq = (crypto.randomInt(2, 5) * Math.PI) / width;
    const phase = crypto.randomInt(0, 628) / 100;
    const lr = crypto.randomInt(90, 175);
    const lg = crypto.randomInt(110, 185);
    const lb = crypto.randomInt(160, 225);
    for (let x = 0; x < width; x++) {
      const y = baseY + Math.sin(x * freq + phase) * amp;
      setPixel(x, y, lr, lg, lb);
      setPixel(x, y + 1, lr, lg, lb);
    }
  }

  // 3. Vẽ 5 ký tự với biến dạng sóng sin nhẹ và màu sắc đậm tương phản cao
  const palette = [
    [22, 56, 148],
    [15, 118, 110],
    [124, 45, 18],
    [109, 40, 217],
    [185, 28, 28]
  ];
  const scale = 4;
  const wavePhase = crypto.randomInt(0, 628) / 100;

  for (let idx = 0; idx < code.length; idx++) {
    const ch = code[idx];
    const glyph = GLYPHS_5X7[ch] || GLYPHS_5X7.A;
    const [cr, cg, cb] = palette[idx % palette.length];
    const originX = 16 + idx * 31 + crypto.randomInt(-2, 3);
    const originY = 15 + crypto.randomInt(-4, 5);
    const tilt = (crypto.randomInt(-18, 19)) / 100;

    for (let gy = 0; gy < 7; gy++) {
      const rowMask = glyph[gy];
      for (let gx = 0; gx < 5; gx++) {
        if ((rowMask >> (4 - gx)) & 1) {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const px = originX + gx * scale + sx + Math.round((gy * scale + sy - 14) * tilt);
              const py = originY + gy * scale + sy + Math.round(Math.sin(px / 14 + wavePhase) * 2.4);
              setPixel(px, py, cr, cg, cb);
            }
          }
        }
      }
    }
  }

  // 4. Chấm nhiễu muối tiêu nhẹ
  for (let d = 0; d < 95; d++) {
    setPixel(
      crypto.randomInt(2, width - 2),
      crypto.randomInt(2, height - 2),
      crypto.randomInt(60, 190),
      crypto.randomInt(70, 190),
      crypto.randomInt(100, 210)
    );
  }

  // Đóng gói chuẩn PNG (Signature + IHDR + IDAT + IEND)
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type 2 = Truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  const pngBuf = Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0))
  ]);

  return pngBuf.toString('base64');
}

function hashCaptchaAnswer(captchaId, normalizedAnswer) {
  return crypto
    .createHmac('sha256', CAPTCHA_HMAC_SECRET)
    .update(`${captchaId}:${normalizedAnswer}`)
    .digest('hex');
}

function cleanupExpiredCaptchas() {
  const now = Date.now();
  if (captchaStore.size > 1500) {
    for (const [id, entry] of captchaStore.entries()) {
      if (now > entry.expiresAt) captchaStore.delete(id);
    }
  }
  if (adaptiveRiskMap.size > 2000) {
    for (const [k, rec] of adaptiveRiskMap.entries()) {
      if (now > rec.resetAt) adaptiveRiskMap.delete(k);
    }
  }
}

/**
 * Sinh thử thách CAPTCHA hình ảnh PNG biến dạng sóng (Single-Use, TTL 120s).
 * Tuyệt đối không trả đáp án hay gợi ý dạng văn bản ra ngoài API.
 */
export function createCaptchaChallenge(ip = 'unknown') {
  cleanupExpiredCaptchas();
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += CAPTCHA_ALPHABET[crypto.randomInt(0, CAPTCHA_ALPHABET.length)];
  }
  const captchaId = crypto.randomUUID();
  const answerHash = hashCaptchaAnswer(captchaId, code);
  const imageBase64 = renderCaptchaPngBase64(code);

  captchaStore.set(captchaId, {
    answerHash,
    expiresAt: Date.now() + CAPTCHA_TTL_MS,
    ip
  });

  return {
    captchaId,
    imageBase64,
    mimeType: 'image/png',
    expiresInSeconds: Math.floor(CAPTCHA_TTL_MS / 1000)
  };
}

/**
 * Xác thực đáp án CAPTCHA (Tiêu hủy ngay sau lần thử đầu tiên để chống vét cạn).
 */
export function verifyCaptchaChallenge(captchaId, userAnswer) {
  if (!captchaId || !userAnswer || typeof captchaId !== 'string' || typeof userAnswer !== 'string') {
    return { valid: false, reason: 'Vui lòng nhập mã xác thực CAPTCHA.' };
  }

  const record = captchaStore.get(captchaId.trim());
  // Xóa ngay lập tức (One-Time Challenge) bất kể đúng hay sai
  captchaStore.delete(captchaId.trim());

  if (!record) {
    return { valid: false, reason: 'Mã CAPTCHA không tồn tại hoặc đã được sử dụng. Vui lòng tải mã mới.' };
  }

  if (Date.now() > record.expiresAt) {
    return { valid: false, reason: 'Mã CAPTCHA đã hết hạn (120s). Vui lòng tải mã mới.' };
  }

  const normalized = userAnswer.trim().toUpperCase();
  const computedHash = hashCaptchaAnswer(captchaId.trim(), normalized);
  const a = Buffer.from(computedHash, 'hex');
  const b = Buffer.from(record.answerHash, 'hex');

  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'Mã xác thực CAPTCHA không chính xác.' };
  }

  return { valid: true };
}

/**
 * Theo dõi tần suất hành vi nghi vấn theo IP/User để kích hoạt CAPTCHA thích ứng (Adaptive CAPTCHA)
 */
export function recordRiskAttempt(scope, key, windowMs = 5 * 60 * 1000) {
  const mapKey = `${scope}:${key}`;
  const now = Date.now();
  let rec = adaptiveRiskMap.get(mapKey);
  if (!rec || now > rec.resetAt) {
    rec = { count: 0, resetAt: now + windowMs };
  }
  rec.count += 1;
  adaptiveRiskMap.set(mapKey, rec);
  return rec.count;
}

export function getRiskAttemptCount(scope, key) {
  const rec = adaptiveRiskMap.get(`${scope}:${key}`);
  if (!rec || Date.now() > rec.resetAt) return 0;
  return rec.count;
}

export function clearRiskAttempts(scope, key) {
  adaptiveRiskMap.delete(`${scope}:${key}`);
}
