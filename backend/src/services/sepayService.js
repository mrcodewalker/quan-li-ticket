import https from 'https';
import crypto from 'crypto';

/**
 * Sổ sao kê giao dịch ngân hàng giả lập dự phòng (chỉ dùng cho bộ kiểm thử Red-Team tự động offline
 * hoặc nút Sandbox khi giảng viên/sinh viên không tiện mở app ngân hàng chuyển tiền thật trên bục giảng).
 */
const sandboxBankStatement = new Map(); // txId -> SePayTransactionObject

/**
 * Công tắc mô phỏng sự cố Đứt cáp / Timeout Cổng nhận Webhook (/api/payment/sepay-webhook -> HTTP 504).
 * Khi bật lên trên Web Lab, nếu khách quét mã VietQR chuyển khoản tiền THẬT, SePay bắn Webhook về
 * sẽ nhận lỗi 504 (SePay gắn cờ webhook_success = 0 & đưa vào hàng đợi Retry Fibonacci 33 phút),
 * khiến đơn hàng treo PENDING thật 100% -> Sinh viên bấm gọi SePay Live API Pull để cứu đơn thật!
 */
const webhookFaultState = {
  dropWebhookTimeout: false,
  enabledAt: null,
  autoExpireMs: 15 * 60 * 1000, // Tự động tắt sau 15 phút để tránh quên bật làm nghẽn hệ thống lâu dài
  droppedCount: 0,
  lastDroppedAt: null,
  lastDroppedPayloadSnippet: null
};

export function getWebhookFaultState() {
  if (
    webhookFaultState.dropWebhookTimeout &&
    webhookFaultState.enabledAt &&
    Date.now() - webhookFaultState.enabledAt > webhookFaultState.autoExpireMs
  ) {
    webhookFaultState.dropWebhookTimeout = false;
    webhookFaultState.enabledAt = null;
  }
  return {
    dropWebhookTimeout: webhookFaultState.dropWebhookTimeout,
    enabledAt: webhookFaultState.enabledAt ? new Date(webhookFaultState.enabledAt).toISOString() : null,
    droppedCount: webhookFaultState.droppedCount,
    lastDroppedAt: webhookFaultState.lastDroppedAt,
    lastDroppedPayloadSnippet: webhookFaultState.lastDroppedPayloadSnippet
  };
}

export function setWebhookFaultState(enabled) {
  const active = Boolean(enabled);
  webhookFaultState.dropWebhookTimeout = active;
  webhookFaultState.enabledAt = active ? Date.now() : null;
  return getWebhookFaultState();
}

export function recordDroppedWebhookAttempt(payload) {
  webhookFaultState.droppedCount += 1;
  webhookFaultState.lastDroppedAt = new Date().toISOString();
  webhookFaultState.lastDroppedPayloadSnippet = {
    id: payload?.id || null,
    referenceCode: payload?.referenceCode || payload?.reference_number || null,
    content: String(payload?.content || payload?.description || '').slice(0, 80),
    transferAmount: payload?.transferAmount ?? payload?.amount_in ?? null
  };
}

/**
 * Chuẩn hóa mã định danh giao dịch ngân hàng duy nhất (Canonical Gateway Transaction ID)
 * đồng nhất giữa 3 nguồn của SePay:
 *  - Webhook Push (`referenceCode: "FT26..."`, `id: 105587744`)
 *  - SePay API v2 (`reference_number: "FT26..."`, `id: "18742e9b-..."` UUID)
 *  - SePay API v1 (`reference_number: "FT26..."`, `id: "105587744"`)
 * Giúp khi API Pull v2 đã cứu đơn xong mà vài phút sau SePay bắn lại Webhook Fibonacci Retry,
 * hệ thống nhận diện chính xác ĐÂY LÀ CÙNG 1 KHOẢN TIỀN (DUPLICATE_IGNORED) chứ không nhầm là khách chuyển lần 2!
 */
export function buildSepayGatewayTxIds(txOrWebhook) {
  if (!txOrWebhook) return { primaryId: null, aliasIds: [] };
  const ref = String(
    txOrWebhook.reference_number ||
    txOrWebhook.referenceCode ||
    ''
  ).trim().toUpperCase();
  const rawId = txOrWebhook.id != null ? String(txOrWebhook.id).trim() : '';

  const ids = [];
  if (ref) ids.push(`SEPAY-REF-${ref}`);
  if (rawId) ids.push(`SEPAY-${rawId}`);

  return {
    primaryId: ids[0] || null,
    aliasIds: ids
  };
}

/**
 * Trích xuất mã đơn hàng từ nội dung chuyển khoản của mọi ngân hàng Việt Nam
 * (Hỗ trợ cả trường hợp ngân hàng giữ dấu cách 'SECURE A7K9M2X4 FT...' lẫn xóa dấu cách 'SECUREA7K9M2X4...')
 */
export function extractOrderCodeFromContent(rawContent) {
  const content = String(rawContent || '').toUpperCase();
  // 1. Có dấu cách / dấu phân cách sau chữ SECURE (VD: 'SECURE A7K9M2X4 FT26...' hoặc 'SECURE 126277 FT26...')
  const spacedMatch = content.match(/SECURE[\s\-_.:]+([0-9A-Z]{6,10})\b/);
  if (spacedMatch) return spacedMatch[1];

  // 2. Ngân hàng xóa mất khoảng trắng sau chữ SECURE (VD: 'MBVCB.SECUREA7K9M2X4.CT...')
  // Mã đơn mới dài đúng 8 ký tự Base32, mã cũ dài 6 chữ số
  const compactBase32 = content.match(/SECURE([A-HJ-NP-Z2-9]{8})/);
  if (compactBase32) return compactBase32[1];
  const compactDigits = content.match(/SECURE(\d{6,8})/);
  if (compactDigits) return compactDigits[1];

  const fallbackMatch = content.match(/SECURE\s*([0-9A-Z]{4,12})/);
  if (fallbackMatch) return fallbackMatch[1];

  return null;
}

const ORDER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Sinh mã đơn chuyển khoản VietQR ngẫu nhiên mật mã CSPRNG 8 ký tự Base32 (> 1.09 nghìn tỷ tổ hợp),
 * loại bỏ ký tự dễ nhầm (0/O, 1/I) và kiểm tra chống đụng độ UNIQUE trực tiếp trên MySQL.
 */
export async function generateUniqueOrderCode(executor) {
  for (let attempt = 0; attempt < 5; attempt++) {
    let code = '';
    for (let i = 0; i < 8; i++) {
      code += ORDER_CODE_ALPHABET[crypto.randomInt(0, ORDER_CODE_ALPHABET.length)];
    }
    const [existing] = await executor.execute(
      'SELECT id FROM orders WHERE order_code = ? LIMIT 1',
      [code]
    );
    if (existing.length === 0) {
      return code;
    }
  }
  return crypto.randomBytes(5).toString('hex').toUpperCase();
}

/**
 * Ghi nhận một giao dịch tiền vào trên sổ sao kê dự phòng (Dành cho bộ test tự động offline / nút Sandbox)
 */
export function recordCongestedSepayBankTransfer({
  orderCode,
  amountIn,
  accountNumber = process.env.BANK_ACCOUNT_NO || '0696961698888',
  bankBrandName = process.env.BANK_ID || 'MBBank'
}) {
  const numericId = String(Date.now()).slice(-7) + String(crypto.randomInt(10, 99));
  const referenceNumber = `FT26${crypto.randomInt(10000000, 99999999)}`;
  const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);

  const tx = {
    id: numericId,
    bank_brand_name: bankBrandName,
    account_number: accountNumber,
    transaction_date: nowIso,
    transfer_type: 'in',
    amount_in: String(Number(amountIn || 0).toFixed(2)),
    amount_out: '0.00',
    transaction_content: `SECURE ${orderCode} KHACH CHUYEN KHOAN VIETQR`,
    reference_number: referenceNumber,
    webhook_success: 0,
    source: 'SEPAY_SANDBOX_FALLBACK'
  };

  if (sandboxBankStatement.size > 500) {
    const oldestKey = sandboxBankStatement.keys().next().value;
    if (oldestKey) sandboxBankStatement.delete(oldestKey);
  }
  sandboxBankStatement.set(referenceNumber, tx);
  return tx;
}

// ==================== BỘ ĐỆM & ĐIỀU TIẾT TỐC ĐỘ GỌI SEPAY (<= 3 REQ/S THEO DOCS SEPAY V2) ====================
const livePullCache = new Map(); // cacheKey -> { expiresAt, result }
let lastOutboundSepayCallMs = 0;

function performHttpsJsonGet(fullUrl, apiToken, timeoutMs = 6500) {
  return new Promise((resolve) => {
    const req = https.get(
      fullUrl,
      {
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${apiToken}`,
          Accept: 'application/json',
          'Content-Type': 'application/json'
        }
      },
      (resp) => {
        let raw = '';
        resp.on('data', (chunk) => {
          raw += chunk;
        });
        resp.on('end', () => {
          try {
            const parsed = JSON.parse(raw);
            resolve({
              ok: resp.statusCode >= 200 && resp.statusCode < 300,
              httpStatus: resp.statusCode,
              headers: resp.headers,
              parsed
            });
          } catch (err) {
            resolve({
              ok: false,
              httpStatus: resp.statusCode,
              error: `Invalid JSON from SePay (${resp.statusCode}): ${err.message}`,
              parsed: null
            });
          }
        });
      }
    );

    req.on('error', (err) => {
      resolve({ ok: false, httpStatus: 0, error: err.message, parsed: null });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, httpStatus: 504, error: `SePay API request timeout (${timeoutMs}ms)`, parsed: null });
    });
  });
}

function normalizeSepayTx(item, sourceTag) {
  const amountInNum = Number(item?.amount_in ?? item?.transferAmount ?? 0);
  const amountOutNum = Number(item?.amount_out ?? 0);
  const transferType = item?.transfer_type
    ? String(item.transfer_type).toLowerCase()
    : amountInNum > 0
    ? 'in'
    : 'out';

  return {
    id: item?.id != null ? String(item.id) : null,
    bank_brand_name: item?.bank_brand_name || item?.gateway || 'MBBank',
    account_number: String(item?.account_number || item?.accountNumber || ''),
    transaction_date: item?.transaction_date || item?.transactionDate || null,
    transfer_type: transferType,
    amount_in: amountInNum.toFixed(2),
    amount_out: amountOutNum.toFixed(2),
    transaction_content: String(item?.transaction_content || item?.content || item?.description || ''),
    reference_number: String(item?.reference_number || item?.referenceCode || ''),
    code: item?.code || null,
    webhook_success: item?.webhook_success != null ? Number(item.webhook_success) : null,
    source: sourceTag
  };
}

/**
 * Chủ động gọi REST API chính thức của SePay:
 *  - Ưu tiên SePay API v2 (`GET https://userapi.sepay.vn/v2/transactions`) hỗ trợ tìm kiếm `q`, `transfer_type=in` và cờ `webhook_success`
 *  - Tự động Fallback sang SePay API v1 (`GET https://my.sepay.vn/userapi/transactions/list`) nếu cần
 *  - Tích hợp Rate-Limit Guard (<= 3 requests/giây theo quy định SePay API v2) và Cache 1.2s chống dội request.
 */
export async function fetchLiveSepayTransactions({
  accountNumber = process.env.BANK_ACCOUNT_NO || '0696961698888',
  limit = 25,
  searchQuery = '',
  onlyFailedWebhooks = false
} = {}) {
  const apiToken = (process.env.SEPAY_API_TOKEN || '').trim();
  if (!apiToken) {
    return {
      liveApiCalled: false,
      apiVersion: null,
      endpointQueried: null,
      reason: 'SEPAY_API_TOKEN_NOT_SET',
      transactions: []
    };
  }

  const cacheKey = `${accountNumber}|${limit}|${searchQuery}|${onlyFailedWebhooks ? 'wh0' : 'all'}`;
  const cached = livePullCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.result, servedFromShortCache: true };
  }

  // Đảm bảo giãn cách tối thiểu 360ms giữa 2 lần gọi ra Internet tới SePay (< 3 req/s theo giới hạn của SePay)
  const now = Date.now();
  const waitMs = Math.max(0, 360 - (now - lastOutboundSepayCallMs));
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
  lastOutboundSepayCallMs = Date.now();

  // 1. Gọi chuẩn mới SePay API v2 (`https://userapi.sepay.vn/v2/transactions`)
  const v2Base = (process.env.SEPAY_API_V2_URL || 'https://userapi.sepay.vn/v2/transactions').trim();
  const v2Params = new URLSearchParams({
    page: '1',
    per_page: String(Math.min(100, Math.max(1, Number(limit) || 25))),
    transfer_type: 'in'
  });
  if (searchQuery) v2Params.set('q', String(searchQuery).trim());
  if (onlyFailedWebhooks) v2Params.set('webhook_success', '0');

  const v2Url = `${v2Base}?${v2Params.toString()}`;
  const v2Resp = await performHttpsJsonGet(v2Url, apiToken);

  if (v2Resp.ok && Array.isArray(v2Resp.parsed?.data)) {
    const cleanAcc = String(accountNumber || '').trim();
    const normalized = v2Resp.parsed.data
      .map((item) => normalizeSepayTx(item, 'SEPAY_LIVE_API_V2'))
      .filter((tx) => !cleanAcc || !tx.account_number || tx.account_number === cleanAcc);

    const result = {
      liveApiCalled: true,
      apiVersion: 'v2',
      httpStatus: v2Resp.httpStatus,
      endpointQueried: v2Url,
      rateLimitRemaining: v2Resp.headers?.['x-ratelimit-remaining'] ?? null,
      transactions: normalized
    };
    livePullCache.set(cacheKey, { expiresAt: Date.now() + 1200, result });
    return result;
  }

  // 2. Fallback tự động sang SePay API v1 (`https://my.sepay.vn/userapi/transactions/list`)
  const v1Base = (process.env.SEPAY_API_BASE_URL || 'https://my.sepay.vn/userapi/transactions/list').trim();
  const v1Params = new URLSearchParams({
    account_number: String(accountNumber || '').trim(),
    limit: String(Math.min(100, Math.max(1, Number(limit) || 25)))
  });
  const v1Url = `${v1Base}?${v1Params.toString()}`;
  const v1Resp = await performHttpsJsonGet(v1Url, apiToken);

  if (v1Resp.ok) {
    const rawList = Array.isArray(v1Resp.parsed?.transactions)
      ? v1Resp.parsed.transactions
      : Array.isArray(v1Resp.parsed?.data)
      ? v1Resp.parsed.data
      : [];
    const normalized = rawList
      .map((item) => normalizeSepayTx(item, 'SEPAY_LIVE_API_V1'))
      .filter((tx) => tx.transfer_type === 'in');

    const result = {
      liveApiCalled: true,
      apiVersion: 'v1',
      httpStatus: v1Resp.httpStatus,
      endpointQueried: v1Url,
      transactions: normalized
    };
    livePullCache.set(cacheKey, { expiresAt: Date.now() + 1200, result });
    return result;
  }

  return {
    liveApiCalled: true,
    apiVersion: 'v2+v1_failed',
    httpStatus: v2Resp.httpStatus || v1Resp.httpStatus || 502,
    endpointQueried: v2Url,
    error: v2Resp.error || v1Resp.error || `SePay HTTP ${v2Resp.httpStatus}`,
    transactions: []
  };
}

/**
 * Tổng hợp sao kê từ SePay Live API v2/v1 + Sổ sao kê dự phòng (nếu có dùng trong kịch bản test offline)
 */
export async function pullRecentSepayTransactions({
  accountNumber = process.env.BANK_ACCOUNT_NO || '0696961698888',
  limit = 25,
  searchQuery = '',
  onlyFailedWebhooks = false
} = {}) {
  const liveResult = await fetchLiveSepayTransactions({
    accountNumber,
    limit,
    searchQuery,
    onlyFailedWebhooks
  });
  const sandboxList = Array.from(sandboxBankStatement.values()).reverse();

  // Tránh trùng giao dịch theo reference_number hoặc ID
  const mergedMap = new Map();
  for (const tx of liveResult.transactions) {
    const key = tx.reference_number || tx.id;
    if (key) mergedMap.set(String(key), tx);
  }
  for (const tx of sandboxList) {
    const key = tx.reference_number || tx.id;
    if (key && !mergedMap.has(String(key))) {
      mergedMap.set(String(key), tx);
    }
  }

  return {
    liveApiConfigured: Boolean((process.env.SEPAY_API_TOKEN || '').trim()),
    liveApiCalled: liveResult.liveApiCalled,
    apiVersion: liveResult.apiVersion || null,
    httpStatus: liveResult.httpStatus || null,
    liveApiError: liveResult.error || null,
    endpointQueried: liveResult.endpointQueried || 'GET https://userapi.sepay.vn/v2/transactions',
    transactions: Array.from(mergedMap.values())
  };
}

/**
 * Kiểm tra xem một dòng giao dịch ngân hàng có chứa mã đơn `cleanCode` hay không
 * (Bất chấp ngân hàng giữ dấu cách 'SECURE A7K9M2X4' hay xóa dấu cách 'SECUREA7K9M2X4')
 */
function doesTransactionMatchOrderCode(tx, cleanCode) {
  if (!tx || !cleanCode) return false;
  const amountIn = Number(tx.amount_in ?? tx.transferAmount ?? 0);
  if (amountIn <= 0) return false;
  const content = String(tx.transaction_content || tx.content || tx.description || '').toUpperCase();
  const extracted = extractOrderCodeFromContent(content);
  if (extracted === cleanCode) return true;
  if (content.includes(`SECURE ${cleanCode}`) || content.includes(`SECURE${cleanCode}`)) return true;
  // Hỗ trợ trường hợp mã CSPRNG 8 ký tự đứng độc lập trong nội dung chuyển khoản
  if (cleanCode.length >= 6) {
    const escaped = cleanCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^0-9A-Z])${escaped}([^0-9A-Z]|$)`).test(content)) {
      return true;
    }
  }
  return false;
}

/**
 * Tra cứu TẤT CẢ các giao dịch tiền vào khớp với một mã đơn hàng cụ thể (`orderCode`) trên SePay:
 *  - Gọi thẳng SePay API v2 với tham số `?q=<orderCode>&transfer_type=in` để tìm chính xác ngay cả khi có nhiều giao dịch mới chèn lên
 *  - Nếu kết quả `q` trống (hoặc ngân hàng gộp chuỗi dính liền `SECUREA7K9M2X4`), tự động kéo 35 giao dịch tiền vào gần nhất để quét Regex
 */
export async function findSepayTransactionForOrderCode(orderCode, accountNumber) {
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  if (!cleanCode) {
    return {
      liveApiConfigured: Boolean((process.env.SEPAY_API_TOKEN || '').trim()),
      liveApiCalled: false,
      matchingTransactions: [],
      matchedTransaction: null
    };
  }

  // Bước 1: Tìm trực tiếp bằng tham số `q` của SePay API v2
  let pulled = await pullRecentSepayTransactions({
    accountNumber,
    limit: 30,
    searchQuery: cleanCode
  });
  let matchingTransactions = pulled.transactions.filter((tx) => doesTransactionMatchOrderCode(tx, cleanCode));

  // Bước 2: Nếu ngân hàng viết dính chuỗi `SECUREA7K9M2X4` khiến full-text `q` chưa bắt được, quét 35 giao dịch gần nhất không lọc `q`
  if (matchingTransactions.length === 0 && pulled.liveApiCalled) {
    const broadPulled = await pullRecentSepayTransactions({
      accountNumber,
      limit: 35,
      searchQuery: ''
    });
    pulled = broadPulled;
    matchingTransactions = broadPulled.transactions.filter((tx) => doesTransactionMatchOrderCode(tx, cleanCode));
  }

  return {
    ...pulled,
    matchingTransactions,
    matchedTransaction: matchingTransactions[0] || null
  };
}
