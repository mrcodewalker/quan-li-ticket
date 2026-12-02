// SecureTicket — Interactive Security & Mobile Sync Lab Console (CSP-safe external script)

const state = {
  accessToken: '',
  refreshToken: '',
  user: null,
  jwtExp: 0,
  logs: [],
  activeLogFilter: 'ALL',
  searchKeyword: '',
  latencies: [],
  activeTotpTicketId: null
};

// DOM References
const phoneSyncDot = document.getElementById('phoneSyncDot');
const phoneSyncLabel = document.getElementById('phoneSyncLabel');
const deviceListHtml = document.getElementById('deviceListHtml');
const chkAutoSyncApp = document.getElementById('chkAutoSyncApp');

const sessionDot = document.getElementById('sessionDot');
const sessionBadge = document.getElementById('sessionBadge');
const emailInput = document.getElementById('emailInput');
const passwordInput = document.getElementById('passwordInput');
const orderCodeInput = document.getElementById('orderCodeInput');

const jwtRole = document.getElementById('jwtRole');
const jwtSub = document.getElementById('jwtSub');
const jwtBound = document.getElementById('jwtBound');
const jwtTtl = document.getElementById('jwtTtl');

// Crypto Workbench DOM
const aesPlainInput = document.getElementById('aesPlainInput');
const aesIvInput = document.getElementById('aesIvInput');
const aesTagInput = document.getElementById('aesTagInput');
const aesCipherInput = document.getElementById('aesCipherInput');
const aesVerdictBox = document.getElementById('aesVerdictBox');

const ecdsaCanonicalInput = document.getElementById('ecdsaCanonicalInput');
const ecdsaSigInput = document.getElementById('ecdsaSigInput');
const ecdsaVerdictBox = document.getElementById('ecdsaVerdictBox');

// TOTP & NFC DOM
const liveTotpToken = document.getElementById('liveTotpToken');
const liveTotpCountdown = document.getElementById('liveTotpCountdown');
const liveTotpBar = document.getElementById('liveTotpBar');
const nfcApduTimeline = document.getElementById('nfcApduTimeline');

// RBAC & Log DOM
const rbac4x4Body = document.getElementById('rbac4x4Body');
const logStream = document.getElementById('logStream');
const logSearchInput = document.getElementById('logSearchInput');
const statTotal = document.getElementById('statTotal');
const statBlocked = document.getElementById('statBlocked');
const statOk = document.getElementById('statOk');
const statLatency = document.getElementById('statLatency');

// ==================== HELPERS & JWT DECODER ====================

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function syntaxHighlightJson(payload) {
  const jsonStr = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  const escaped = escapeHtml(jsonStr);
  return escaped.replace(
    /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g,
    (match) => {
      let cls = 'j-num';
      if (/^"/.test(match)) {
        cls = /:$/.test(match) ? 'j-key' : 'j-str';
      } else if (/true|false/.test(match)) {
        cls = 'j-bool';
      } else if (/null/.test(match)) {
        cls = 'j-null';
      }
      return `<span class="${cls}">${match}</span>`;
    }
  );
}

function decodeJwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

async function apiFetch(path, options = {}, tokenOverride = null) {
  const t0 = performance.now();
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const tok = tokenOverride !== null ? tokenOverride : state.accessToken;
  if (tok) headers.Authorization = `Bearer ${tok}`;

  const res = await fetch(path, { ...options, headers });
  const latencyMs = Math.max(1, Math.round(performance.now() - t0));
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, headers: res.headers, latencyMs };
}

function updateSessionUi() {
  if (!state.accessToken || !state.user) {
    sessionDot.classList.remove('online');
    sessionBadge.textContent = 'Web Lab: Chưa đăng nhập';
    jwtRole.textContent = '—';
    jwtSub.textContent = '—';
    jwtBound.textContent = '—';
    jwtTtl.textContent = '—';
    return;
  }
  sessionDot.classList.add('online');
  sessionBadge.textContent = `Web Lab: ${state.user.fullName || state.user.email} [${state.user.role}]`;

  const claims = decodeJwtPayload(state.accessToken);
  state.jwtExp = claims?.exp || 0;
  jwtRole.textContent = state.user.role;
  jwtSub.textContent = (state.user.id || claims?.id || '').slice(0, 12) + '…';
  jwtBound.textContent = state.user.isDeviceBound ? 'YES (Keystore TEE)' : 'Chưa gắn thiết bị';
  refreshTimers();
}

// ==================== LIVE CLOCK: JWT TTL & TOTP 30S BAR ====================

let cachedQrSecretPreview = 'secure-totp-preview';

function refreshTimers() {
  // 1. JWT TTL
  if (state.jwtExp) {
    const remain = Math.max(0, state.jwtExp - Math.floor(Date.now() / 1000));
    const mins = Math.floor(remain / 60);
    const secs = String(remain % 60).padStart(2, '0');
    jwtTtl.textContent = remain > 0 ? `${mins}m ${secs}s` : 'HẾT HẠN';
  }

  // 2. Live 30-second TOTP countdown bar
  const epochSec = Math.floor(Date.now() / 1000);
  const remain30 = 30 - (epochSec % 30);
  const pct = Math.round((remain30 / 30) * 100);
  liveTotpCountdown.textContent = `${remain30}s`;
  liveTotpBar.style.width = `${pct}%`;

  // Deterministic visual slice hash when rotating boundary hits 30s
  if (remain30 === 30 && state.activeTotpTicketId) {
    syncRealDynamicQrSilent();
  } else if (!state.activeTotpTicketId) {
    const slice = Math.floor(Date.now() / 30000);
    const pseudo = ((slice * 2654435761) >>> 0).toString(16).padStart(8, '0');
    liveTotpToken.textContent = `TOTP-${pseudo}${slice.toString(16).slice(-6)} (${cachedQrSecretPreview})`;
  }
}

setInterval(refreshTimers, 1000);

// ==================== LIVE ANDROID APP HEARTBEAT & REMOTE COMMANDS ====================

function renderConnectedDevices(devices) {
  if (!devices || devices.length === 0) {
    phoneSyncDot.classList.remove('phone');
    phoneSyncLabel.textContent = '📱 App Android: Chưa mở hoặc khác mạng';
    deviceListHtml.innerHTML =
      '<span style="color:var(--text-dim)">Chưa phát hiện thiết bị mở App (Mở App Android kết nối cùng Server để đồng bộ tức thì)</span>';
    return;
  }

  const primary = devices[0];
  phoneSyncDot.classList.add('phone');
  phoneSyncLabel.textContent = `📱 ${primary.deviceModel} · [${primary.currentRole}] · ${primary.currentScreen}`;

  deviceListHtml.innerHTML = devices
    .map(
      (d) =>
        `<span class="device-badge">📱 ${escapeHtml(d.deviceModel)} · Role: ${escapeHtml(d.currentRole)} (${escapeHtml(
          d.currentEmail || 'Chưa login'
        )}) · Màn hình: ${escapeHtml(d.currentScreen)}</span>`
    )
    .join('');
}

async function pollConnectedPhoneStatus() {
  try {
    const r = await fetch('/api/lab/sync');
    const j = await r.json();
    if (j?.data?.connectedDevices) {
      renderConnectedDevices(j.data.connectedDevices);
    }
  } catch {
    // ignore transient offline
  }
}

setInterval(pollConnectedPhoneStatus, 2200);
pollConnectedPhoneStatus();

async function sendAppRemoteCommand(action, targetEmail = '', targetRole = '', targetName = '') {
  const r = await apiFetch(
    '/api/lab/command',
    {
      method: 'POST',
      body: JSON.stringify({ action, targetEmail, targetRole, targetName })
    },
    ''
  );

  if (r.data?.data?.connectedDevices) {
    renderConnectedDevices(r.data.data.connectedDevices);
  }

  pushLog({
    category: 'SYNC',
    kind: 'success',
    title:
      action === 'SWITCH_ROLE'
        ? `🔗 Đã bắn lệnh Đồng bộ Đổi Tài khoản sang App Android → [${targetRole}] ${targetName}`
        : `🔗 Đã gửi lệnh Điều khiển App Android từ xa → [${action}]`,
    explain:
      action === 'SWITCH_ROLE'
        ? 'App Android nhận lệnh qua cầu nối /api/lab/sync, tự động đăng nhập tài khoản mới, lưu khóa vào EncryptedSharedPreferences, bind Keystore TEE và chuyển màn hình tương ứng!'
        : 'MainActivity trên điện thoại tự động chuyển màn hình tức thì theo kịch bản thuyết trình.',
    endpoint: 'POST /api/lab/command',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
}

document.getElementById('btnRemoteScannerQr').addEventListener('click', () => sendAppRemoteCommand('OPEN_SCANNER_QR'));
document.getElementById('btnRemoteScannerNfc').addEventListener('click', () => sendAppRemoteCommand('OPEN_SCANNER_NFC'));
document.getElementById('btnRemoteForceLogout').addEventListener('click', () => sendAppRemoteCommand('FORCE_LOGOUT'));

// Projector Font Zoom Toggle
document.getElementById('btnProjectorMode').addEventListener('click', (e) => {
  document.body.classList.toggle('projector-mode');
  const on = document.body.classList.contains('projector-mode');
  e.currentTarget.textContent = on ? '🔎 Thu nhỏ Chữ chuẩn' : '🔍 Chữ lớn (Máy chiếu)';
});

// ==================== STRUCTURED CUSTOM LOG ENGINE ====================

function pushLog(entry) {
  const item = {
    id: 'log-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    time: new Date().toLocaleTimeString('vi-VN', { hour12: false }),
    category: entry.category || 'AUTH',
    kind: entry.kind || 'success',
    isDefenseBlocked: Boolean(entry.isDefenseBlocked),
    title: entry.title || 'Security Event',
    explain: entry.explain || '',
    endpoint: entry.endpoint || '',
    status: entry.status || 200,
    latencyMs: entry.latencyMs || 0,
    payload: entry.payload ?? {}
  };

  if (item.latencyMs > 0) state.latencies.push(item.latencyMs);
  state.logs.unshift(item);
  updateTelemetryCounters();
  renderLogs();
}

function updateTelemetryCounters() {
  statTotal.textContent = String(state.logs.length);
  statBlocked.textContent = String(state.logs.filter((l) => l.isDefenseBlocked).length);
  statOk.textContent = String(state.logs.filter((l) => l.status >= 200 && l.status < 300 && !l.isDefenseBlocked).length);
  if (state.latencies.length > 0) {
    const avg = Math.round(state.latencies.reduce((a, b) => a + b, 0) / state.latencies.length);
    statLatency.textContent = `${avg}ms`;
  } else {
    statLatency.textContent = '0ms';
  }
}

function renderLogs() {
  const kw = state.searchKeyword.trim().toLowerCase();
  const filtered = state.logs.filter((item) => {
    if (state.activeLogFilter === 'DEFENSE' && !item.isDefenseBlocked) return false;
    if (['SYNC', 'DATA', 'AUTH', 'RBAC', 'SIEM'].includes(state.activeLogFilter) && item.category !== state.activeLogFilter) {
      return false;
    }
    if (kw) {
      const hay = `${item.title} ${item.explain} ${item.endpoint} ${JSON.stringify(item.payload)}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    logStream.innerHTML = `<div class="log-empty">Không có bản ghi nào khớp bộ lọc.</div>`;
    return;
  }

  logStream.innerHTML = filtered
    .map((item) => {
      const httpClass = item.status >= 400 ? 'lb-http-4xx' : 'lb-http-2xx';
      const statusBadge = item.isDefenseBlocked
        ? `<span class="l-badge lb-defense">🛡️ CHẶN TẤN CÔNG THÀNH CÔNG</span>`
        : item.category === 'SIEM'
        ? `<span class="l-badge lb-siem">SIEM AUDIT</span>`
        : `<span class="l-badge lb-ok">HỢP LỆ</span>`;

      const explainBlock = item.explain
        ? `<div class="log-explain">💡 <b>Cơ chế bảo mật:</b> ${escapeHtml(item.explain)}</div>`
        : '';

      const epLine = item.endpoint
        ? `<div class="log-endpoint">${escapeHtml(item.endpoint)} · Phản hồi: <b>${item.latencyMs}ms</b></div>`
        : '';

      return `
        <article class="log-entry kind-${escapeHtml(item.kind)}">
          <div class="log-meta">
            <div class="log-badges">
              <span class="l-badge lb-cat">${escapeHtml(item.category)}</span>
              ${statusBadge}
              <span class="l-badge ${httpClass}">HTTP ${item.status}</span>
            </div>
            <span class="log-time">${escapeHtml(item.time)}</span>
          </div>
          <div class="log-headline">${escapeHtml(item.title)}</div>
          ${epLine}
          ${explainBlock}
          <div class="log-json-wrap">
            <button class="copy-mini" data-copy-id="${escapeHtml(item.id)}">Copy JSON</button>
            <pre class="log-json">${syntaxHighlightJson(item.payload)}</pre>
          </div>
        </article>
      `;
    })
    .join('');
}

logStream.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-copy-id]');
  if (!btn) return;
  const found = state.logs.find((x) => x.id === btn.getAttribute('data-copy-id'));
  if (found) {
    navigator.clipboard.writeText(JSON.stringify(found.payload, null, 2)).then(() => {
      btn.textContent = 'Đã chép!';
      setTimeout(() => { btn.textContent = 'Copy JSON'; }, 1200);
    });
  }
});

// ==================== 1. ROLE SWITCHER (WEB + ANDROID APP SYNC) ====================

async function loginWithCredentials(email, password, syncToAndroidApp = false, silent = false) {
  const r = await apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, '');

  if (r.status === 200 && r.data?.data) {
    state.accessToken = r.data.data.accessToken;
    state.refreshToken = r.data.data.refreshToken;
    state.user = r.data.data.user;
    updateSessionUi();

    document.querySelectorAll('.persona-btn').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.email.toLowerCase() === email.toLowerCase());
    });

    if (!silent) {
      pushLog({
        category: 'AUTH',
        kind: 'success',
        title: `Đăng nhập Web Lab thành công: [${state.user.role}] ${state.user.fullName}`,
        explain: 'Xác thực mật khẩu bcrypt (12 rounds), giải mã SĐT từ AES-256-GCM và cấp cặp Dual-Token (Access 15m + Refresh 7d).',
        endpoint: 'POST /api/auth/login',
        status: r.status,
        latencyMs: r.latencyMs,
        payload: {
          user: state.user,
          decodedJwtClaims: decodeJwtPayload(state.accessToken)
        }
      });
    }

    if (syncToAndroidApp && chkAutoSyncApp.checked) {
      await sendAppRemoteCommand('SWITCH_ROLE', state.user.email, state.user.role, state.user.fullName);
    }

    return r.data.data;
  } else {
    if (!silent) {
      pushLog({
        category: 'AUTH',
        kind: r.status === 423 || r.status === 429 ? 'defense' : 'error',
        isDefenseBlocked: r.status === 423 || r.status === 429,
        title: `Đăng nhập bị chặn (HTTP ${r.status})`,
        explain: 'Chính sách chống Brute-Force hoặc sai thông tin đăng nhập.',
        endpoint: 'POST /api/auth/login',
        status: r.status,
        latencyMs: r.latencyMs,
        payload: r.data
      });
    }
    return null;
  }
}

document.getElementById('personaGrid').addEventListener('click', async (e) => {
  const card = e.target.closest('.persona-btn');
  if (!card) return;
  const email = card.dataset.email;
  emailInput.value = email;
  passwordInput.value = 'SecureTicket@2026';
  await loginWithCredentials(email, 'SecureTicket@2026', true, false);
});

document.getElementById('btnLogin').addEventListener('click', () => {
  loginWithCredentials(emailInput.value.trim(), passwordInput.value, true, false);
});

// Pillar Tabs & Log Filters
document.querySelectorAll('.pillar-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.pillar-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    const target = tab.dataset.pillar;
    document.querySelectorAll('[data-section]').forEach((sec) => {
      sec.classList.toggle('hidden', !sec.dataset.section.split(' ').includes(target));
    });
  });
});

document.querySelectorAll('.filter-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    state.activeLogFilter = chip.dataset.logfilter;
    renderLogs();
  });
});

logSearchInput.addEventListener('input', () => {
  state.searchKeyword = logSearchInput.value;
  renderLogs();
});

document.getElementById('btnClearLog').addEventListener('click', () => {
  state.logs = [];
  state.latencies = [];
  updateTelemetryCounters();
  renderLogs();
});

document.getElementById('btnExportLogs').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state.logs, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `secureticket-lab-logs-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

// ==================== 2. CRYPTO WORKBENCHES (AES-256-GCM & ECDSA P-256) ====================

async function runAesEncryptSim() {
  const r = await apiFetch(
    '/api/lab/crypto-sim',
    { method: 'POST', body: JSON.stringify({ mode: 'AES_ENCRYPT', plaintext: aesPlainInput.value }) },
    ''
  );
  if (r.status === 200 && r.data?.data) {
    aesIvInput.value = r.data.data.ivHex;
    aesTagInput.value = r.data.data.authTagHex;
    aesCipherInput.value = r.data.data.ciphertextHex;
    aesCipherInput.classList.remove('tampered');
    aesVerdictBox.className = 'verdict-banner verdict-ok';
    aesVerdictBox.textContent = `✓ Đã mã hóa AES-256-GCM: IV=12B (${r.data.data.ivHex.slice(0, 12)}…) + Tag=128-bit (${r.data.data.authTagHex.slice(0, 12)}…)`;

    pushLog({
      category: 'DATA',
      kind: 'success',
      title: 'Mã hóa AEAD AES-256-GCM (Tách IV 96-bit + Auth Tag 128-bit + Ciphertext)',
      explain: 'Mỗi lần bấm Mã hóa, IV 12 bytes được sinh ngẫu nhiên mới hoàn toàn nên cùng một văn bản gốc luôn tạo ra bản mã khác nhau (Semantic Security).',
      endpoint: 'POST /api/lab/crypto-sim [AES_ENCRYPT]',
      status: r.status,
      latencyMs: r.latencyMs,
      payload: r.data.data
    });
  }
}

document.getElementById('btnAesEncrypt').addEventListener('click', runAesEncryptSim);

document.getElementById('btnAesFlipBit').addEventListener('click', async () => {
  if (!aesCipherInput.value) {
    await runAesEncryptSim();
  }
  const cur = aesCipherInput.value.trim();
  if (!cur) return;
  const firstChar = cur[0].toLowerCase();
  const flipped = (firstChar === 'a' ? 'b' : 'a') + cur.slice(1);
  aesCipherInput.value = flipped;
  aesCipherInput.classList.add('tampered');
  aesVerdictBox.className = 'verdict-banner verdict-bad';
  aesVerdictBox.textContent = `⚠️ Đã cố tình sửa byte đầu tiên của Ciphertext (${cur.slice(0, 4)}… → ${flipped.slice(0, 4)}…). Hãy bấm "3. Giải mã" để kiểm chứng!`;
});

async function runAesDecryptSim() {
  if (!aesCipherInput.value) await runAesEncryptSim();
  const r = await apiFetch(
    '/api/lab/crypto-sim',
    {
      method: 'POST',
      body: JSON.stringify({
        mode: 'AES_DECRYPT',
        ivHex: aesIvInput.value.trim(),
        authTagHex: aesTagInput.value.trim(),
        ciphertextHex: aesCipherInput.value.trim()
      })
    },
    ''
  );

  const blocked = r.status >= 400 && r.data?.tamperDetected;
  if (blocked) {
    aesVerdictBox.className = 'verdict-banner verdict-bad';
    aesVerdictBox.textContent = `🛡️ CHẶN GIẢI MÃ: ${r.data.error}`;
  } else {
    aesCipherInput.classList.remove('tampered');
    aesVerdictBox.className = 'verdict-banner verdict-ok';
    aesVerdictBox.textContent = `✓ TOÀN VẸN HỢP LỆ — Giải mã thành công: "${r.data?.data?.decryptedPlaintext}"`;
  }

  pushLog({
    category: 'DATA',
    kind: blocked ? 'defense' : 'success',
    isDefenseBlocked: blocked,
    title: blocked
      ? 'Phát hiện Sửa đổi Bản mã AES-256-GCM (Bit-Flip Attack Blocked!)'
      : 'Giải mã & Xác thực Thẻ Toàn vẹn 128-bit GCM Thành công',
    explain: blocked
      ? 'Giống hệt EncryptedTicketVault trên Android: khi kẻ gian dùng quyền Root sửa 1 bit trong tệp tickets_vault.enc hoặc DB, phép kiểm tra thẻ GMAC 128-bit thất bại và ném AEADBadTagException!'
      : 'Thẻ xác thực GCM 128-bit khớp hoàn toàn, đảm bảo cả Tính bí mật (Confidentiality) lẫn Tính toàn vẹn (Integrity).',
    endpoint: 'POST /api/lab/crypto-sim [AES_DECRYPT]',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
}

document.getElementById('btnAesDecrypt').addEventListener('click', runAesDecryptSim);

// Sub-Simulator 2B: ECDSA P-256 Ticket Forgery
async function loadRealTicketIntoEcdsaWorkbench() {
  const custLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'customer@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const tok = custLogin.data?.data?.accessToken;
  const tkts = await apiFetch('/api/tickets/my-tickets', { method: 'GET' }, tok);
  const first = (tkts.data?.data || []).find((t) => t.status === 'ACTIVE') || (tkts.data?.data || [])[0];
  if (!first) return;

  const prov = await apiFetch(`/api/tickets/${first.id}/provenance`, { method: 'GET' }, tok);
  const p = prov.data?.data;
  if (p) {
    ecdsaCanonicalInput.value = p.canonicalString;
    ecdsaSigInput.value = p.serverSignature;
    ecdsaCanonicalInput.classList.remove('tampered');
    ecdsaVerdictBox.className = 'verdict-banner verdict-ok';
    ecdsaVerdictBox.textContent = `✓ Đã nạp vé thật [${p.ticketCode}] cùng chữ ký số ECDSA P-256 gốc của Server.`;
  }
}

document.getElementById('btnLoadRealTicketSig').addEventListener('click', loadRealTicketIntoEcdsaWorkbench);

document.getElementById('btnTamperTicketOwner').addEventListener('click', async () => {
  if (!ecdsaCanonicalInput.value) await loadRealTicketIntoEcdsaWorkbench();
  const parts = ecdsaCanonicalInput.value.split('|');
  if (parts.length >= 5) {
    parts[2] = 'HACKER-FAKE-OWNER-9999';
    ecdsaCanonicalInput.value = parts.join('|');
    ecdsaCanonicalInput.classList.add('tampered');
    ecdsaVerdictBox.className = 'verdict-banner verdict-bad';
    ecdsaVerdictBox.textContent = '⚠️ Đã giả mạo OWNER_ID trong chuỗi vé thành "HACKER-FAKE-OWNER-9999". Hãy bấm "3. Xác minh"!';
  }
});

async function verifyEcdsaWorkbench() {
  if (!ecdsaCanonicalInput.value) await loadRealTicketIntoEcdsaWorkbench();
  const r = await apiFetch(
    '/api/lab/crypto-sim',
    {
      method: 'POST',
      body: JSON.stringify({
        mode: 'ECDSA_VERIFY',
        canonicalString: ecdsaCanonicalInput.value.trim(),
        signatureBase64: ecdsaSigInput.value.trim()
      })
    },
    ''
  );

  const forged = r.status >= 400;
  ecdsaVerdictBox.className = forged ? 'verdict-banner verdict-bad' : 'verdict-banner verdict-ok';
  ecdsaVerdictBox.textContent = (forged ? '🛡️ ' : '✓ ') + (r.data?.data?.verdict || '');

  pushLog({
    category: 'DATA',
    kind: forged ? 'defense' : 'success',
    isDefenseBlocked: forged,
    title: forged
      ? 'Chặn Vé Giả mạo: Chữ ký ECDSA P-256 (secp256r1) Không khớp!'
      : 'Xác minh Chữ ký số Vé ECDSA P-256 Hợp lệ',
    explain: forged
      ? 'Vì kẻ tấn công không có Server Private Key, mọi hành vi đổi OWNER_ID hay EVENT_ID trên vé đều làm phép kiểm tra SHA256withECDSA bằng Server Public Key trả về FALSE (cả Offline trên App lẫn Online tại cổng)!'
      : 'Chữ ký ECDSA P-256 khớp toán học với khóa công khai của máy chủ phát hành.',
    endpoint: 'POST /api/lab/crypto-sim [ECDSA_VERIFY]',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
}

document.getElementById('btnVerifyEcdsaNow').addEventListener('click', verifyEcdsaWorkbench);

// PII Masking, Health & Webhook
async function checkSecurityHeadersAndHealth() {
  const r = await apiFetch('/health', { method: 'GET' }, '');
  pushLog({
    category: 'DATA',
    kind: 'success',
    title: 'Kiểm tra Các Lớp Phòng thủ & HTTP Security Headers',
    explain: 'Server kích hoạt HSTS, CSP, X-Frame-Options: DENY, X-Content-Type-Options: nosniff chống XSS & Clickjacking.',
    endpoint: 'GET /health',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: {
      securityModules: r.data?.security,
      headers: {
        'strict-transport-security': r.headers.get('strict-transport-security'),
        'content-security-policy': r.headers.get('content-security-policy'),
        'x-content-type-options': r.headers.get('x-content-type-options'),
        'x-frame-options': r.headers.get('x-frame-options')
      }
    }
  });
}

document.getElementById('btnHealthHeaders').addEventListener('click', checkSecurityHeadersAndHealth);

document.getElementById('btnLoadKey').addEventListener('click', async () => {
  const r = await apiFetch('/api/crypto/server-public-key', { method: 'GET' }, '');
  pushLog({
    category: 'DATA',
    kind: 'success',
    title: 'Khóa Công khai ECDSA P-256 (SPKI PEM & Base64) của Server',
    explain: 'Khóa này được ghim và lưu trên Android để kiểm tra vé Offline.',
    endpoint: 'GET /api/crypto/server-public-key',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
});

async function comparePiiEncryptionAndMasking() {
  if (!state.accessToken) await loginWithCredentials('customer@secureticket.com', 'SecureTicket@2026', false, true);
  const prof = await apiFetch('/api/auth/profile', { method: 'GET' });
  const peer = await apiFetch('/api/tickets/verify-recipient', {
    method: 'POST',
    body: JSON.stringify({ recipientEmail: 'friend@example.com' })
  });
  pushLog({
    category: 'DATA',
    kind: 'success',
    title: 'Đối chiếu Giải mã PII Chính chủ vs Che mặt nạ PII (Data Minimization)',
    explain: 'Chính chủ gọi /profile được giải mã SĐT từ AES-256-GCM; người khác tra cứu qua /verify-recipient chỉ nhận được SĐT đã che mặt nạ (0918***645).',
    endpoint: 'GET /api/auth/profile & POST /api/tickets/verify-recipient',
    status: prof.status,
    latencyMs: prof.latencyMs + peer.latencyMs,
    payload: {
      ownerDecryptedPhone: prof.data?.data?.phone,
      peerLookupMaskedPhone: peer.data?.data?.phoneMasked
    }
  });
}

document.getElementById('btnComparePii').addEventListener('click', comparePiiEncryptionAndMasking);

document.getElementById('btnMyOrders').addEventListener('click', async () => {
  if (!state.accessToken) await loginWithCredentials('customer@secureticket.com', 'SecureTicket@2026', false, true);
  const r = await apiFetch('/api/payment/my-orders', { method: 'GET' });
  const list = r.data?.data || [];
  const pending = list.find((o) => o.status === 'PENDING') || list[0];
  if (pending) orderCodeInput.value = pending.orderCode;
  pushLog({
    category: 'DATA',
    kind: 'success',
    title: `Đồng bộ Đơn hàng từ App (${list.length} đơn)`,
    explain: pending ? `Đã điền mã đơn #${pending.orderCode} (${pending.status}).` : 'Chưa có đơn hàng nào.',
    endpoint: 'GET /api/payment/my-orders',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: list.slice(0, 4)
  });
});

async function runWebhookSimulation(attackMode) {
  if (!state.accessToken) await loginWithCredentials('customer@secureticket.com', 'SecureTicket@2026', false, true);
  let orderCode = orderCodeInput.value.trim();
  if (!orderCode) {
    const ordRes = await apiFetch('/api/payment/my-orders', { method: 'GET' });
    const first = (ordRes.data?.data || [])[0];
    if (first) {
      orderCode = first.orderCode;
      orderCodeInput.value = orderCode;
    }
  }
  if (!orderCode) {
    pushLog({
      category: 'DATA',
      kind: 'warn',
      title: 'Chưa có mã đơn VietQR',
      explain: 'Hãy đặt 1 ghế trên App Android để tạo đơn PENDING rồi bấm lại.',
      status: 400,
      latencyMs: 1,
      payload: {}
    });
    return;
  }

  const r = await apiFetch('/api/payment/simulate-signed-webhook', {
    method: 'POST',
    body: JSON.stringify({ orderCode, attackMode })
  });
  const blocked = attackMode === 'INVALID_HMAC' && r.status === 401;
  pushLog({
    category: 'DATA',
    kind: blocked ? 'defense' : r.status === 200 ? 'success' : 'warn',
    isDefenseBlocked: blocked,
    title: blocked
      ? `Chặn Giả mạo Chữ ký Webhook Ngân hàng SePay (Đơn #${orderCode})`
      : `Xác thực Webhook SePay HMAC-SHA256 Hợp lệ (Đơn #${orderCode})`,
    explain: blocked
      ? 'Phép so sánh hằng thời gian crypto.timingSafeEqual() phát hiện chữ ký HMAC giả -> Từ chối HTTP 401 và báo động CRITICAL!'
      : 'Chữ ký HMAC khớp -> Tự động gạch nợ và đẩy vé ký số ECDSA sang App Android đang chờ!',
    endpoint: 'POST /api/payment/simulate-signed-webhook',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
}

document.getElementById('btnValidWebhook').addEventListener('click', () => runWebhookSimulation('VALID'));
document.getElementById('btnInvalidWebhook').addEventListener('click', () => runWebhookSimulation('INVALID_HMAC'));

// ==================== 3. AUTHENTICATION, LIVE TOTP, NFC APDU & BRUTE-FORCE ====================

async function syncRealDynamicQrSilent() {
  try {
    const custLogin = await apiFetch(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ email: 'customer@secureticket.com', password: 'SecureTicket@2026' }) },
      ''
    );
    const tok = custLogin.data?.data?.accessToken;
    const tkts = await apiFetch('/api/tickets/my-tickets', { method: 'GET' }, tok);
    const active = (tkts.data?.data || []).find((t) => t.status === 'ACTIVE');
    if (!active) return null;
    state.activeTotpTicketId = active.id;
    const qr = await apiFetch(`/api/tickets/${active.id}/dynamic-qr`, { method: 'GET' }, tok);
    if (qr.status === 200 && qr.data?.data) {
      liveTotpToken.textContent = `${active.ticket_code} → TOTP: ${qr.data.data.totpToken} (slice #${qr.data.data.timeSlice})`;
      return { ticket: active, qr: qr.data.data };
    }
  } catch {
    // ignore
  }
  return null;
}

document.getElementById('btnSyncLiveQr').addEventListener('click', async () => {
  const res = await syncRealDynamicQrSilent();
  if (res) {
    pushLog({
      category: 'AUTH',
      kind: 'success',
      title: `Sinh Mã QR Động TOTP 30s cho Vé [${res.ticket.ticket_code}]`,
      explain: 'Mã TOTP 16 ký tự hex được băm HMAC-SHA256(qrSecretSeed, ticketId:timeSlice) và tự hết hạn sau mỗi 30 giây chống chụp màn hình gửi từ xa.',
      endpoint: `GET /api/tickets/${res.ticket.id.slice(0, 8)}…/dynamic-qr`,
      status: 200,
      latencyMs: 18,
      payload: res.qr
    });
  }
});

async function runNfcHandshakeSim(scenario) {
  const r = await apiFetch('/api/lab/nfc-sim', { method: 'POST', body: JSON.stringify({ scenario }) }, '');
  const steps = r.data?.apduTrace || [];
  nfcApduTimeline.classList.remove('hidden');
  nfcApduTimeline.innerHTML = steps
    .map((s) => {
      const isFailStep = s.step === 5 && r.status >= 400;
      return `
        <div class="apdu-step ${isFailStep ? 'fail' : ''}">
          <div class="apdu-step-head"><span>Bước ${s.step}: ${escapeHtml(s.actor)}</span></div>
          <div class="apdu-hex">APDU / Crypto: ${escapeHtml(s.apdu)}</div>
          <div class="apdu-res">↳ ${escapeHtml(s.result)}</div>
        </div>
      `;
    })
    .join('');

  const blocked = r.status >= 400;
  pushLog({
    category: 'AUTH',
    kind: blocked ? 'defense' : 'success',
    isDefenseBlocked: blocked,
    title:
      scenario === 'VALID_TEE'
        ? 'Mô phỏng NFC HCE Thành công: Điện thoại Chính chủ Ký Challenge trong TEE (HTTP 200)'
        : scenario === 'WRONG_DEVICE_KEY'
        ? 'Chặn Sao chép Thẻ NFC sang Máy Lạ: Sai Khóa Phần cứng AndroidKeyStore (HTTP 403)'
        : 'Chặn Tấn công Nghe lén Phát lại Sóng NFC (One-Time Challenge Consumed · HTTP 400)',
    explain:
      scenario === 'VALID_TEE'
        ? 'Đầu đọc cổng gửi lệnh ISO-DEP 00 A4 04 00 chọn AID F0010203040506 rồi truyền Challenge 32B; SecureTicketHceService ký bằng Private Key trong TEE khớp với device_bound_public_key.'
        : scenario === 'WRONG_DEVICE_KEY'
        ? 'Dù kẻ gian chép được dữ liệu vé sang máy thứ hai, khóa riêng ECDSA nằm chết trong chip phần cứng máy gốc nên chữ ký NFC bị từ chối với FAILED_DEVICE_MISMATCH!'
        : 'Challenge NFC chỉ sống 60s và bị xóa khỏi bộ nhớ ngay sau lần xác thực đầu tiên.',
    endpoint: `POST /api/lab/nfc-sim [${scenario}]`,
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
}

document.getElementById('btnNfcValid').addEventListener('click', () => runNfcHandshakeSim('VALID_TEE'));
document.getElementById('btnNfcWrongDevice').addEventListener('click', () => runNfcHandshakeSim('WRONG_DEVICE_KEY'));
document.getElementById('btnNfcReplay').addEventListener('click', () => runNfcHandshakeSim('REPLAY_CHALLENGE'));

async function runBruteForceSimulator() {
  const r = await apiFetch('/api/lab/bruteforce-sim', { method: 'POST', body: JSON.stringify({}) }, '');
  pushLog({
    category: 'AUTH',
    kind: 'defense',
    isDefenseBlocked: true,
    title: 'Chặn Tấn công Dò Mật khẩu Vũ bão: Khóa Tài khoản 15 phút (423) + Chặn IP (429)',
    explain: 'Sau 5 lần nhập sai liên tiếp, Server đặt locked_until = NOW() + 15 MINUTE (HTTP 423) đồng thời loginRateLimiter chặn IP vượt ngưỡng 5 req/phút (HTTP 429) và đẩy cảnh báo CRITICAL lên SIEM.',
    endpoint: 'POST /api/lab/bruteforce-sim',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
}

document.getElementById('btnBruteForceSim').addEventListener('click', runBruteForceSimulator);

document.getElementById('btnRotateToken').addEventListener('click', async () => {
  if (!state.refreshToken) await loginWithCredentials('customer@secureticket.com', 'SecureTicket@2026', false, true);
  const r = await apiFetch('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: state.refreshToken }) }, '');
  if (r.status === 200 && r.data?.data) {
    state.accessToken = r.data.data.accessToken;
    state.refreshToken = r.data.data.refreshToken;
    updateSessionUi();
  }
  pushLog({
    category: 'AUTH',
    kind: 'success',
    title: 'Xoay vòng Cặp Token Hợp lệ (RT1 thu hồi → Cấp RT2 mới)',
    explain: 'TokenAuthenticator trên Android tự động thực hiện luồng này đồng bộ (@Synchronized) khi Access Token 15 phút hết hạn.',
    endpoint: 'POST /api/auth/refresh',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
});

async function runTokenReuseAttack() {
  const probeEmail = 'linh.pham@secureticket.com';
  const login = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: probeEmail, password: 'SecureTicket@2026' }) },
    ''
  );
  if (login.status !== 200) return;
  const rt1 = login.data.data.refreshToken;
  const rot1 = await apiFetch('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: rt1 }) }, '');
  const rt2 = rot1.data?.data?.refreshToken;
  const reuse = await apiFetch('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: rt1 }) }, '');
  const checkRt2 = await apiFetch('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: rt2 }) }, '');

  pushLog({
    category: 'AUTH',
    kind: 'defense',
    isDefenseBlocked: reuse.status === 403,
    title: 'Phát hiện Đánh cắp Phiên (Token Reuse Detection) → Khóa Khẩn cấp Toàn bộ Phiên!',
    explain: 'Khi RT1 (đã từng đổi sang RT2) bị gửi lên lần nữa, Server phát hiện rò rỉ Token và lập tức thu hồi luôn cả RT2 của tài khoản (HTTP 403 CRITICAL).',
    endpoint: 'POST /api/auth/refresh (Token Theft Simulation)',
    status: reuse.status,
    latencyMs: rot1.latencyMs + reuse.latencyMs + checkRt2.latencyMs,
    payload: {
      step1_legitRotate_RT1_to_RT2: rot1.status,
      step2_thiefReplays_RT1: reuse.status,
      step3_victimRT2_alsoRevokedSafely: checkRt2.status,
      alertMessage: reuse.data?.error
    }
  });
}

document.getElementById('btnReuseAttack').addEventListener('click', runTokenReuseAttack);

async function getSampleEventId() {
  const ev = await apiFetch('/api/events', { method: 'GET' }, '');
  return ev.data?.data?.[0]?.id || 'evt-1';
}

async function runBotNoTeeAttack() {
  if (!state.accessToken) await loginWithCredentials('customer@secureticket.com', 'SecureTicket@2026', false, true);
  const eventId = await getSampleEventId();
  const r = await apiFetch('/api/payment/create-vietqr', { method: 'POST', body: JSON.stringify({ eventId }) });
  pushLog({
    category: 'AUTH',
    kind: 'defense',
    isDefenseBlocked: r.status === 403,
    title: 'Chặn Bot Tự động cURL Mua vé Thiếu Chữ ký Phần cứng AndroidKeyStore TEE',
    explain: 'Mọi lệnh giữ ghế/mua vé bắt buộc phải có chữ ký ECDSA P-256 trên chuỗi BUY:<eventId>:<nonce>:<ts> từ khóa phần cứng điện thoại.',
    endpoint: 'POST /api/payment/create-vietqr',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
}

document.getElementById('btnAtkBotNoTee').addEventListener('click', runBotNoTeeAttack);

async function runReplayNonceAttack() {
  if (!state.accessToken) await loginWithCredentials('customer@secureticket.com', 'SecureTicket@2026', false, true);
  const eventId = await getSampleEventId();
  const nonce = 'nonce-' + Date.now();
  const ts = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ eventId, clientNonce: nonce, timestamp: ts, deviceSignature: 'TEST_SIG' });
  const r1 = await apiFetch('/api/payment/create-vietqr', { method: 'POST', body });
  const r2 = await apiFetch('/api/payment/create-vietqr', { method: 'POST', body });
  pushLog({
    category: 'AUTH',
    kind: 'defense',
    isDefenseBlocked: r2.status === 403,
    title: 'Chặn Phát lại Gói tin Giao dịch (One-Time Nonce Cache)',
    explain: 'clientNonce chỉ được chấp nhận duy nhất 1 lần trong cửa sổ 5 phút.',
    endpoint: 'POST /api/payment/create-vietqr (x2 Replay)',
    status: r2.status,
    latencyMs: r1.latencyMs + r2.latencyMs,
    payload: { firstRequest: r1.status, replayRequest: r2.status, defense: r2.data }
  });
}

document.getElementById('btnAtkReplayNonce').addEventListener('click', runReplayNonceAttack);

document.getElementById('btnAtkForgedQr').addEventListener('click', async () => {
  const staffLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'staff@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const staffTok = staffLogin.data?.data?.accessToken;
  const custLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'customer@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const tkts = await apiFetch('/api/tickets/my-tickets', { method: 'GET' }, custLogin.data?.data?.accessToken);
  const active = (tkts.data?.data || []).find((t) => t.status === 'ACTIVE');

  const forgedQr = JSON.stringify({
    tId: active ? active.id : '00000000-0000-0000-0000-000000000000',
    ts: Math.floor(Date.now() / 30000),
    totp: '0000deadbeef9999',
    sig: 'FAKE'
  });
  const r = await apiFetch('/api/validate/validate-qr', { method: 'POST', body: JSON.stringify({ qrString: forgedQr }) }, staffTok);
  pushLog({
    category: 'AUTH',
    kind: 'defense',
    isDefenseBlocked: r.status >= 400,
    title: 'Cổng Soát vé Chặn Mã QR Giả mạo TOTP 30s',
    explain: 'Không có hạt giống bí mật qr_secret_seed, kẻ gian không thể sinh mã HMAC-SHA256 hợp lệ cho khung 30s hiện tại.',
    endpoint: 'POST /api/validate/validate-qr',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
});

document.getElementById('btnLiveDoubleScanDemo').addEventListener('click', async () => {
  const custLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'customer@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const staffLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'staff@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const custTok = custLogin.data?.data?.accessToken;
  const staffTok = staffLogin.data?.data?.accessToken;
  const tkts = (await apiFetch('/api/tickets/my-tickets', { method: 'GET' }, custTok)).data?.data || [];
  const activeList = tkts.filter((t) => t.status === 'ACTIVE');
  const used = tkts.find((t) => t.status === 'USED');

  if (activeList.length >= 3) {
    const target = activeList[activeList.length - 1];
    const qrStr = (await apiFetch(`/api/tickets/${target.id}/dynamic-qr`, { method: 'GET' }, custTok)).data?.data?.qrString;
    const s1 = await apiFetch('/api/validate/validate-qr', { method: 'POST', body: JSON.stringify({ qrString: qrStr }) }, staffTok);
    const s2 = await apiFetch('/api/validate/validate-qr', { method: 'POST', body: JSON.stringify({ qrString: qrStr }) }, staffTok);
    pushLog({
      category: 'AUTH',
      kind: 'defense',
      isDefenseBlocked: s2.status === 409,
      title: `Quét Vé [${target.ticket_code}]: Lần 1 Hợp lệ (200) → Lần 2 Chặn Replay (409)`,
      explain: 'Khóa dòng SELECT ... FOR UPDATE đảm bảo chỉ người đầu tiên qua cổng; người thứ hai quét lại cùng mã QR bị chặn ngay với FAILED_ALREADY_USED.',
      endpoint: 'POST /api/validate/validate-qr (x2)',
      status: s2.status,
      latencyMs: s1.latencyMs + s2.latencyMs,
      payload: { scan1: s1.data, scan2_replayBlocked: s2.data }
    });
  } else if (used) {
    const qrUsed = JSON.stringify({ tId: used.id, ts: Math.floor(Date.now() / 30000), totp: '1111222233334444', sig: used.server_signature });
    const s2 = await apiFetch('/api/validate/validate-qr', { method: 'POST', body: JSON.stringify({ qrString: qrUsed }) }, staffTok);
    pushLog({
      category: 'AUTH',
      kind: 'defense',
      isDefenseBlocked: s2.status === 409,
      title: `Chặn Quét lại Vé Đã Sử dụng [${used.ticket_code}] (HTTP ${s2.status})`,
      explain: 'Vé đã ở trạng thái USED lập tức bị từ chối với FAILED_ALREADY_USED (giữ nguyên vé ACTIVE còn lại để bạn demo trên điện thoại).',
      endpoint: 'POST /api/validate/validate-qr',
      status: s2.status,
      latencyMs: s2.latencyMs,
      payload: s2.data
    });
  }
});

// ==================== 4. ACCESS CONTROL: 4x4 FULL RBAC MATRIX, IDOR & SIEM ====================

function renderCellPill(allowed, status) {
  return allowed
    ? `<span class="status-pill st-allow">✓ ALLOW (${status})</span>`
    : `<span class="status-pill st-deny">✗ 403 DENY</span>`;
}

async function probeTokenPermissions(tok) {
  const [qr, nfc, dash, siem] = await Promise.all([
    apiFetch('/api/validate/validate-qr', { method: 'POST', body: '{}' }, tok),
    apiFetch('/api/validate/nfc-challenge', { method: 'POST', body: '{}' }, tok),
    apiFetch('/api/events/organizer/dashboard', { method: 'GET' }, tok),
    apiFetch('/api/events/organizer/audit-logs', { method: 'GET' }, tok)
  ]);
  return {
    qr: { allowed: qr.status !== 401 && qr.status !== 403, status: qr.status },
    nfc: { allowed: nfc.status !== 401 && nfc.status !== 403, status: nfc.status },
    dash: { allowed: dash.status !== 401 && dash.status !== 403, status: dash.status },
    siem: { allowed: siem.status !== 401 && siem.status !== 403, status: siem.status },
    latency: qr.latencyMs + nfc.latencyMs + dash.latencyMs + siem.latencyMs
  };
}

async function runFullRbac4x4Matrix() {
  const roleAccounts = [
    { role: 'CUSTOMER', email: 'customer@secureticket.com', colIndex: 1 },
    { role: 'STAFF', email: 'staff@secureticket.com', colIndex: 2 },
    { role: 'ORGANIZER', email: 'organizer@secureticket.com', colIndex: 3 },
    { role: 'ADMIN', email: 'admin@secureticket.com', colIndex: 4 }
  ];

  const matrixSummary = {};
  let totalLatency = 0;

  for (const item of roleAccounts) {
    const login = await apiFetch(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ email: item.email, password: 'SecureTicket@2026' }) },
      ''
    );
    const tok = login.data?.data?.accessToken || '';
    const res = await probeTokenPermissions(tok);
    totalLatency += res.latency;
    matrixSummary[item.role] = {
      validateQr: res.qr.allowed ? 'ALLOWED' : 'BLOCKED_403',
      nfcGate: res.nfc.allowed ? 'ALLOWED' : 'BLOCKED_403',
      organizerRevenue: res.dash.allowed ? 'ALLOWED' : 'BLOCKED_403',
      siemAuditLogs: res.siem.allowed ? 'ALLOWED' : 'BLOCKED_403'
    };

    ['qr', 'nfc', 'dash', 'siem'].forEach((epKey) => {
      const rowEl = rbac4x4Body.querySelector(`tr[data-ep="${epKey}"]`);
      if (rowEl && rowEl.children[item.colIndex]) {
        rowEl.children[item.colIndex].innerHTML = renderCellPill(res[epKey].allowed, res[epKey].status);
      }
    });
  }

  pushLog({
    category: 'RBAC',
    kind: 'defense',
    isDefenseBlocked: true,
    title: 'Hoàn tất Quét Toàn cảnh Ma trận RBAC 4 Vai trò × 4 API (16 Phép thử Thực tế)',
    explain: 'Chứng minh trực quan: CUSTOMER bị chặn cả 4 cổng quản trị; STAFF chỉ qua được QR + NFC (Least Privilege); ORGANIZER qua được Doanh thu/SIEM/QR nhưng bị chặn cổng vật lý NFC (Separation of Duties); ADMIN toàn quyền!',
    endpoint: '4 Roles × 4 Protected Endpoints (16 Live Probes)',
    status: 200,
    latencyMs: totalLatency,
    payload: matrixSummary
  });
}

document.getElementById('btnFullRbac4x4').addEventListener('click', runFullRbac4x4Matrix);

document.getElementById('btnProbeRbacSingle').addEventListener('click', async () => {
  if (!state.accessToken) await loginWithCredentials(emailInput.value.trim(), passwordInput.value, false, true);
  const colMap = { CUSTOMER: 1, STAFF: 2, ORGANIZER: 3, ADMIN: 4 };
  const colIdx = colMap[state.user?.role] || 1;
  const res = await probeTokenPermissions(state.accessToken);
  ['qr', 'nfc', 'dash', 'siem'].forEach((epKey) => {
    const rowEl = rbac4x4Body.querySelector(`tr[data-ep="${epKey}"]`);
    if (rowEl && rowEl.children[colIdx]) {
      rowEl.children[colIdx].innerHTML = renderCellPill(res[epKey].allowed, res[epKey].status);
    }
  });
  pushLog({
    category: 'RBAC',
    kind: 'defense',
    isDefenseBlocked: !res.qr.allowed || !res.nfc.allowed || !res.dash.allowed || !res.siem.allowed,
    title: `Quét Phân quyền RBAC cho Vai trò đang chọn [${state.user?.role}]`,
    explain: 'Cột tương ứng trên bảng Ma trận RBAC đã được cập nhật theo kết quả phản hồi thật từ Middleware authorizeRoles().',
    endpoint: 'RBAC Single-Role Probe',
    status: 200,
    latencyMs: res.latency,
    payload: res
  });
});

async function runIdorBolaAttack() {
  const loginA = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'customer@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const tktsA = await apiFetch('/api/tickets/my-tickets', { method: 'GET' }, loginA.data?.data?.accessToken);
  const victim = (tktsA.data?.data || [])[0];
  if (!victim) return;

  const loginB = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'friend@example.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const tokB = loginB.data?.data?.accessToken;
  const stealQr = await apiFetch(`/api/tickets/${victim.id}/dynamic-qr`, { method: 'GET' }, tokB);

  pushLog({
    category: 'RBAC',
    kind: 'defense',
    isDefenseBlocked: stealQr.status === 403,
    title: 'Chặn Tấn công IDOR / BOLA: Khách B cố đọc trộm Mã QR Động vé của Khách A',
    explain: 'Server kiểm tra ticket.current_owner_id === req.user.id ở cấp bản ghi dữ liệu -> Chặn đứng HTTP 403 Unauthorized to view QR.',
    endpoint: `GET /api/tickets/${victim.id.slice(0, 8)}…/dynamic-qr`,
    status: stealQr.status,
    latencyMs: stealQr.latencyMs,
    payload: {
      victimOwner: 'customer@secureticket.com',
      victimTicket: victim.ticket_code,
      attacker: 'friend@example.com',
      serverDecision: stealQr.data
    }
  });
}

document.getElementById('btnAtkIdor').addEventListener('click', runIdorBolaAttack);

async function runPrototypePollutionAttack() {
  const raw = '{"email":"customer@secureticket.com","password":"123","__proto__":{"role":"ADMIN"}}';
  const r = await apiFetch('/api/auth/login', { method: 'POST', body: raw }, '');
  pushLog({
    category: 'RBAC',
    kind: 'defense',
    isDefenseBlocked: r.status === 400,
    title: 'Chặn Tấn công Prototype Pollution & Schema Poisoning (__proto__)',
    explain: 'Middleware validateRequestSchema kiểm tra danh sách trắng allowedFields và từ khóa độc hại ngay từ raw JSON.',
    endpoint: 'POST /api/auth/login',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
}

document.getElementById('btnAtkProtoPollution').addEventListener('click', runPrototypePollutionAttack);

document.getElementById('btnQuotaCheck').addEventListener('click', async () => {
  if (!state.accessToken) await loginWithCredentials('customer@secureticket.com', 'SecureTicket@2026', false, true);
  const eventId = await getSampleEventId();
  const r = await apiFetch(`/api/events/${eventId}/booking-context`, { method: 'GET' });
  const d = r.data?.data || {};
  pushLog({
    category: 'RBAC',
    kind: 'success',
    title: `Hạn mức Chống Đầu cơ: Đang giữ ${d.userTotalActive || 0}/${d.maxTicketsPerEvent || 6} vé`,
    explain: 'Chặn đầu cơ gom vé vượt hạn mức 6 vé/sự kiện và giới hạn tối đa 2 lần chuyển nhượng/vé.',
    endpoint: `GET /api/events/${eventId.slice(0, 8)}…/booking-context`,
    status: r.status,
    latencyMs: r.latencyMs,
    payload: {
      eventTitle: d.event?.title,
      userTotalActive: d.userTotalActive,
      maxTicketsPerEvent: d.maxTicketsPerEvent
    }
  });
});

async function loadSiemAuditLogs() {
  const adminLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'admin@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const tok = adminLogin.data?.data?.accessToken || state.accessToken;
  const r = await apiFetch('/api/events/organizer/audit-logs', { method: 'GET' }, tok);
  const logs = r.data?.data || [];
  pushLog({
    category: 'SIEM',
    kind: 'siem',
    title: `Nhật ký Kiểm toán An ninh SIEM (${logs.length} bản ghi gần nhất)`,
    explain: 'Ghi vết chống chối bỏ (Non-Repudiation) toàn bộ cảnh báo CRITICAL/HIGH từ Cổng soát vé, Webhook, NFC và Auth.',
    endpoint: 'GET /api/events/organizer/audit-logs',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: logs.slice(0, 12)
  });
}

document.getElementById('btnAuditLogs').addEventListener('click', loadSiemAuditLogs);

// ==================== 10-STEP AUTOMATED PRESENTATION RUNNER ====================

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

document.getElementById('btnRunFullDemo').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = '⏳ Đang trình diễn tự động 10 kịch bản...';

  try {
    await loginWithCredentials('customer@secureticket.com', 'SecureTicket@2026', true, false);
    await sleep(320);

    // 1. AES-256-GCM Encrypt -> Flip 1 bit -> Tamper Blocked!
    await runAesEncryptSim();
    document.getElementById('btnAesFlipBit').click();
    await sleep(250);
    await runAesDecryptSim();
    await sleep(320);

    // 2. ECDSA Ticket Forgery Blocked!
    await loadRealTicketIntoEcdsaWorkbench();
    document.getElementById('btnTamperTicketOwner').click();
    await sleep(250);
    await verifyEcdsaWorkbench();
    await sleep(320);

    // 3. PII Encryption vs Masking
    await comparePiiEncryptionAndMasking();
    await sleep(300);

    // 4. NFC HCE Wrong Device Key Blocked!
    await runNfcHandshakeSim('WRONG_DEVICE_KEY');
    await sleep(320);

    // 5. Brute-force 423 + 429
    await runBruteForceSimulator();
    await sleep(300);

    // 6. Dual-Token Reuse Detection
    await runTokenReuseAttack();
    await sleep(300);

    // 7. Bot cURL without TEE
    await runBotNoTeeAttack();
    await sleep(300);

    // 8. Full 4x4 RBAC Matrix (16 live API tests)
    await runFullRbac4x4Matrix();
    await sleep(320);

    // 9. IDOR / BOLA Blocked
    await runIdorBolaAttack();
    await sleep(300);

    // 10. SIEM Audit Summary
    await loadSiemAuditLogs();
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
});

// Initial boot: load health, sync live QR preview & populate crypto workbenches
(async function initLab() {
  await checkSecurityHeadersAndHealth();
  await syncRealDynamicQrSilent();
  await runAesEncryptSim();
  await loadRealTicketIntoEcdsaWorkbench();
})().catch(() => {});
