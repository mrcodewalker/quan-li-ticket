import https from 'https';
import crypto from 'crypto';

/**
 * Sổ sao kê giao dịch ngân hàng giả lập phía Cổng SePay (Phục vụ kịch bản:
 * Khách ĐÃ chuyển khoản tiền về tài khoản MB Bank thành công, nhưng Webhook từ SePay bắn về
 * Server bị nghẽn mạng / timeout / rớt gói tin khiến đơn hàng vẫn treo ở trạng thái PENDING).
 */
const sandboxBankStatement = new Map(); // sepayTxId -> SePayTransactionObject

export function extractOrderCodeFromContent(rawContent) {
  const content = String(rawContent || '').toUpperCase();
  const match = content.match(/SECURE\s*([0-9A-Z]{4,12})/);
  if (match) return match[1];
  const numMatch = content.match(/\b\d{6,10}\b/);
  return numMatch ? numMatch[0] : null;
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
 * Ghi nhận một giao dịch tiền vào trên sao kê ngân hàng SePay nhưng KHÔNG bắn Webhook
 * (Mô phỏng sự cố nghẽn/mất thông báo Webhook thực tế).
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
    amount_in: String(Number(amountIn || 0).toFixed(2)),
    amount_out: '0.00',
    transaction_content: `SECURE ${orderCode} KHACH CHUYEN KHOAN VIETQR`,
    reference_number: referenceNumber,
    source: 'SEPAY_BANK_STATEMENT_POOL'
  };

  // Dọn dẹp nếu bộ nhớ có quá 500 giao dịch mẫu
  if (sandboxBankStatement.size > 500) {
    const oldestKey = sandboxBankStatement.keys().next().value;
    if (oldestKey) sandboxBankStatement.delete(oldestKey);
  }
  sandboxBankStatement.set(numericId, tx);
  return tx;
}

/**
 * Chủ động gọi REST API chính thức của SePay (`GET https://my.sepay.vn/userapi/transactions/list`)
 * để kéo danh sách biến động số dư mới nhất trực tiếp từ tài khoản ngân hàng.
 */
export function fetchLiveSepayTransactions({
  accountNumber = process.env.BANK_ACCOUNT_NO || '0696961698888',
  limit = 25
} = {}) {
  const apiToken = (process.env.SEPAY_API_TOKEN || '').trim();
  if (!apiToken) {
    return Promise.resolve({
      liveApiCalled: false,
      reason: 'SEPAY_API_TOKEN_NOT_SET',
      transactions: []
    });
  }

  const baseUrl = (process.env.SEPAY_API_BASE_URL || 'https://my.sepay.vn/userapi/transactions/list').trim();
  const query = `?account_number=${encodeURIComponent(accountNumber)}&limit=${encodeURIComponent(limit)}`;

  return new Promise((resolve) => {
    const req = https.get(
      `${baseUrl}${query}`,
      {
        timeout: 6500,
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
            const list = Array.isArray(parsed?.transactions)
              ? parsed.transactions
              : Array.isArray(parsed?.data)
              ? parsed.data
              : [];
            resolve({
              liveApiCalled: true,
              httpStatus: resp.statusCode,
              transactions: list.map((item) => ({
                ...item,
                source: 'SEPAY_LIVE_USERAPI'
              }))
            });
          } catch (err) {
            resolve({
              liveApiCalled: true,
              httpStatus: resp.statusCode,
              error: err.message,
              transactions: []
            });
          }
        });
      }
    );

    req.on('error', (err) => {
      resolve({
        liveApiCalled: true,
        error: err.message,
        transactions: []
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({
        liveApiCalled: true,
        error: 'SePay API request timeout (6.5s)',
        transactions: []
      });
    });
  });
}

/**
 * Tổng hợp sao kê từ SePay Live UserAPI (nếu có SEPAY_API_TOKEN) + Sổ sao kê SePay mô phỏng nghẽn Webhook
 */
export async function pullRecentSepayTransactions({
  accountNumber = process.env.BANK_ACCOUNT_NO || '0696961698888',
  limit = 25
} = {}) {
  const liveResult = await fetchLiveSepayTransactions({ accountNumber, limit });
  const sandboxList = Array.from(sandboxBankStatement.values()).reverse();

  // Tránh trùng ID nếu có
  const mergedMap = new Map();
  for (const tx of liveResult.transactions) {
    if (tx && tx.id != null) mergedMap.set(String(tx.id), tx);
  }
  for (const tx of sandboxList) {
    if (tx && tx.id != null && !mergedMap.has(String(tx.id))) {
      mergedMap.set(String(tx.id), tx);
    }
  }

  return {
    liveApiConfigured: Boolean((process.env.SEPAY_API_TOKEN || '').trim()),
    liveApiCalled: liveResult.liveApiCalled,
    liveApiError: liveResult.error || null,
    endpointQueried: 'GET https://my.sepay.vn/userapi/transactions/list',
    transactions: Array.from(mergedMap.values())
  };
}

/**
 * Tra cứu TẤT CẢ các giao dịch tiền vào khớp với một mã đơn hàng cụ thể (`orderCode`) trên SePay
 * (Hỗ trợ trường hợp khách chuyển thiếu ở GD 1 rồi chuyển lại đủ tiền ở GD 2 cùng nội dung,
 * hoặc 2 người cùng chuyển khoản trùng một nội dung SECURE <orderCode>).
 */
export async function findSepayTransactionForOrderCode(orderCode, accountNumber) {
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  const pulled = await pullRecentSepayTransactions({ accountNumber, limit: 35 });

  const matchingTransactions = pulled.transactions.filter((tx) => {
    const amountIn = Number(tx.amount_in ?? tx.transferAmount ?? 0);
    if (amountIn <= 0) return false;
    const content = String(tx.transaction_content || tx.content || tx.description || '').toUpperCase();
    const extracted = extractOrderCodeFromContent(content);
    return extracted === cleanCode || content.includes(`SECURE ${cleanCode}`) || content.includes(`SECURE${cleanCode}`);
  });

  return {
    ...pulled,
    matchingTransactions,
    matchedTransaction: matchingTransactions[0] || null
  };
}
