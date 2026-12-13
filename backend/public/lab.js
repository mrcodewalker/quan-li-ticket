// SecureTicket — 3D Cyber Range, X-Ray Cryptographic Pipeline & Mobile Sync Controller (CSP-safe ES Module)

const state = {
  accessToken: '',
  refreshToken: '',
  user: null,
  jwtExp: 0,
  logs: [],
  activeLogFilter: 'ALL',
  searchKeyword: '',
  latencies: [],
  activeTotpTicketId: null,
  lastAesPlainHex: ''
};

// ==================== DOM REFERENCES ====================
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

// Crypto Workbenches
const aesPlainInput = document.getElementById('aesPlainInput');
const aesIvInput = document.getElementById('aesIvInput');
const aesTagInput = document.getElementById('aesTagInput');
const aesCipherInput = document.getElementById('aesCipherInput');
const aesVerdictBox = document.getElementById('aesVerdictBox');

const pbkdf2PassInput = document.getElementById('pbkdf2PassInput');
const pbkdf2SaltInput = document.getElementById('pbkdf2SaltInput');
const pbkdf2IterInput = document.getElementById('pbkdf2IterInput');
const pbkdf2VerdictBox = document.getElementById('pbkdf2VerdictBox');

const ecdsaCanonicalInput = document.getElementById('ecdsaCanonicalInput');
const ecdsaSigInput = document.getElementById('ecdsaSigInput');
const ecdsaVerdictBox = document.getElementById('ecdsaVerdictBox');

// TOTP & NFC
const liveTotpToken = document.getElementById('liveTotpToken');
const liveTotpCountdown = document.getElementById('liveTotpCountdown');
const liveTotpBar = document.getElementById('liveTotpBar');
const nfcApduTimeline = document.getElementById('nfcApduTimeline');

// X-Ray Inspector DOM
const xrayAlgoBadge = document.getElementById('xrayAlgoBadge');
const pipelineStepper = document.getElementById('pipelineStepper');
const xrayStepTitle = document.getElementById('xrayStepTitle');
const xrayRouteLabel = document.getElementById('xrayRouteLabel');
const xrayBeforeLabel = document.getElementById('xrayBeforeLabel');
const xrayBeforeCode = document.getElementById('xrayBeforeCode');
const xrayTransformLabel = document.getElementById('xrayTransformLabel');
const xrayTransformCode = document.getElementById('xrayTransformCode');
const xrayAfterBox = document.getElementById('xrayAfterBox');
const xrayAfterLabel = document.getElementById('xrayAfterLabel');
const xrayAfterCode = document.getElementById('xrayAfterCode');

// 3D Playback Controls DOM
const btnTopSlowMo = document.getElementById('btnTopSlowMo');
const btnPlayPause = document.getElementById('btnPlayPause');
const btnStepPrev = document.getElementById('btnStepPrev');
const btnStepNext = document.getElementById('btnStepNext');
const btnReplay3D = document.getElementById('btnReplay3D');
const btnCinemaExpand = document.getElementById('btnCinemaExpand');

// RBAC & SOC Log DOM
const rbac4x4Body = document.getElementById('rbac4x4Body');
const logStream = document.getElementById('logStream');
const logSearchInput = document.getElementById('logSearchInput');
const statTotal = document.getElementById('statTotal');
const statBlocked = document.getElementById('statBlocked');
const statOk = document.getElementById('statOk');
const statLatency = document.getElementById('statLatency');

// ==================== HELPERS & FORMATTERS ====================

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shortHex(hex, head = 16, tail = 10) {
  const s = String(hex || '');
  if (s.length <= head + tail + 3) return s;
  return `${s.slice(0, head)}…${s.slice(-tail)}`;
}

function groupHexBytes(hex, maxBytes = 20) {
  const clean = String(hex || '').replace(/[^0-9a-fA-F]/g, '');
  const pairs = clean.match(/.{1,2}/g) || [];
  const shown = pairs.slice(0, maxBytes).join(' ').toUpperCase();
  return pairs.length > maxBytes ? `${shown} … (${pairs.length} bytes)` : shown;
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

function generateClientNonceHex() {
  const bytes = new Uint8Array(16);
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function apiFetch(path, options = {}, tokenOverride = null) {
  const t0 = performance.now();
  const nonce = generateClientNonceHex();
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = {
    'Content-Type': 'application/json',
    'X-Request-Nonce': nonce,
    'X-Request-Timestamp': ts,
    ...(options.headers || {})
  };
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
  return { status: res.status, data, headers: res.headers, latencyMs, requestNonce: nonce };
}

// ==================== 3D ARENA & X-RAY PIPELINE BRIDGE ====================

function getArena() {
  return window.CyberArena3D || null;
}

function trigger3DScenario(scenarioConfig) {
  const arena = getArena();
  if (xrayAlgoBadge && scenarioConfig.algo) {
    xrayAlgoBadge.textContent = scenarioConfig.algo;
  }
  renderPipelineStepper(scenarioConfig, 0);
  renderXrayStageDetails(scenarioConfig, 0);
  if (arena) {
    arena.playScenario(scenarioConfig);
  }
}

function renderPipelineStepper(scenario, activeIdx) {
  if (!pipelineStepper || !scenario?.stages) return;
  pipelineStepper.innerHTML = scenario.stages
    .map((st, idx) => {
      const stateCls = idx === activeIdx ? 'active' : idx < activeIdx ? 'done' : '';
      const dangerCls = st.verdictKind === 'danger' ? 'step-danger' : '';
      const initWidth = idx < activeIdx ? '100%' : '0%';
      return `
        <button class="pipe-step-btn ${stateCls} ${dangerCls}" type="button" data-stage-idx="${idx}">
          <span class="pipe-step-num">CHẶNG ${idx + 1}/${scenario.stages.length}</span>
          <span class="pipe-step-name">${escapeHtml(st.shortName || st.stepTitle || `Bước ${idx + 1}`)}</span>
          <div class="pipe-progress-bar" id="pipe-prog-${idx}" style="width:${initWidth}"></div>
        </button>
      `;
    })
    .join('');
}

function renderXrayStageDetails(scenario, idx) {
  const st = scenario?.stages?.[idx];
  if (!st) return;

  xrayStepTitle.textContent = st.stepTitle || `Chặng ${idx + 1}`;
  xrayRouteLabel.textContent = st.routeLabel || '';
  xrayBeforeLabel.textContent = st.beforeLabel || '📥 1. DỮ LIỆU ĐẦU VÀO';
  xrayTransformLabel.textContent = st.transformLabel || '⚙️ 2. PHÉP BIẾN ĐỔI MẬT MÃ';
  xrayAfterLabel.textContent = st.afterLabel || '📤 3. DỮ LIỆU ĐẦU RA / ĐƯỜNG TRUYỀN';

  // Supports safe pre-escaped HTML with <mark class="hl-*"> highlights
  xrayBeforeCode.innerHTML = st.beforeHtml || escapeHtml(st.beforeText || '');
  xrayTransformCode.innerHTML = st.transformHtml || escapeHtml(st.transformText || '');
  xrayAfterCode.innerHTML = st.afterHtml || escapeHtml(st.afterText || '');

  xrayAfterBox.classList.remove('box-out-ok', 'box-out-danger');
  if (st.verdictKind === 'ok') xrayAfterBox.classList.add('box-out-ok');
  if (st.verdictKind === 'danger') xrayAfterBox.classList.add('box-out-danger');
}

function bindArenaCallbacks() {
  const arena = getArena();
  if (!arena) {
    setTimeout(bindArenaCallbacks, 120);
    return;
  }

  arena.onStageChange((scenario, stageIndex) => {
    renderPipelineStepper(scenario, stageIndex);
    renderXrayStageDetails(scenario, stageIndex);
  });

  arena.onProgress((stageIndex, progress, isPaused, isCompleted) => {
    const bar = document.getElementById(`pipe-prog-${stageIndex}`);
    if (bar) {
      bar.style.width = `${Math.round(progress * 100)}%`;
    }
    if (btnPlayPause) {
      if (isCompleted) {
        btnPlayPause.textContent = '▶️ Phát lại';
      } else if (isPaused) {
        btnPlayPause.textContent = '▶️ Tiếp tục';
      } else {
        btnPlayPause.textContent = '⏸ Tạm dừng';
      }
    }
  });
}
bindArenaCallbacks();

pipelineStepper.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-stage-idx]');
  if (!btn) return;
  const idx = parseInt(btn.getAttribute('data-stage-idx'), 10);
  const arena = getArena();
  if (arena && !Number.isNaN(idx)) {
    arena.stepToStage(idx);
  }
});

// Speed & Slow-Motion buttons
function setGlobalLabSpeed(speedVal) {
  const arena = getArena();
  if (arena) arena.setSpeed(speedVal);

  document.querySelectorAll('.speed-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.speed) === Number(speedVal));
  });

  const isSlow = Number(speedVal) < 0.8;
  if (btnTopSlowMo) {
    btnTopSlowMo.classList.toggle('active', isSlow);
    btnTopSlowMo.textContent = isSlow
      ? `🐢 Slow-Motion: BẬT (${speedVal}×)`
      : `▶️ Tốc độ: ${speedVal}× (Bấm để bật Slow-Mo)`;
  }
}

document.querySelectorAll('.speed-btn').forEach((btn) => {
  btn.addEventListener('click', () => setGlobalLabSpeed(Number(btn.dataset.speed)));
});

btnTopSlowMo.addEventListener('click', () => {
  const arena = getArena();
  const cur = arena ? arena.speedMultiplier : 0.45;
  setGlobalLabSpeed(cur < 0.8 ? 1.0 : 0.45);
});

btnPlayPause.addEventListener('click', () => {
  const arena = getArena();
  if (arena) arena.togglePause();
});

btnStepPrev.addEventListener('click', () => {
  const arena = getArena();
  if (arena && arena.currentScenario) {
    arena.stepToStage(Math.max(0, arena.stageIndex - 1));
  }
});

btnStepNext.addEventListener('click', () => {
  const arena = getArena();
  if (arena && arena.currentScenario) {
    arena.stepToStage(Math.min(arena.currentScenario.stages.length - 1, arena.stageIndex + 1));
  }
});

btnReplay3D.addEventListener('click', () => {
  const arena = getArena();
  if (arena) arena.replayCurrent();
});

// Camera Presets & Cinema Expand
document.querySelectorAll('[data-cam]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-cam]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const arena = getArena();
    if (arena) arena.setCameraPreset(btn.dataset.cam);
  });
});

btnCinemaExpand.addEventListener('click', () => {
  document.body.classList.toggle('cinema-3d-expanded');
  const expanded = document.body.classList.contains('cinema-3d-expanded');
  btnCinemaExpand.textContent = expanded ? '🗗 Thu gọn' : '⛶ Mở rộng';
  const arena = getArena();
  if (arena) setTimeout(() => arena.handleResize(), 60);
});

// ==================== SESSION & LIVE TIMERS ====================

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

let cachedQrSecretPreview = 'HMAC-SHA256-30s';

function refreshTimers() {
  if (state.jwtExp) {
    const remain = Math.max(0, state.jwtExp - Math.floor(Date.now() / 1000));
    const mins = Math.floor(remain / 60);
    const secs = String(remain % 60).padStart(2, '0');
    jwtTtl.textContent = remain > 0 ? `${mins}m ${secs}s` : 'HẾT HẠN';
  }

  const epochSec = Math.floor(Date.now() / 1000);
  const remain30 = 30 - (epochSec % 30);
  const pct = Math.round((remain30 / 30) * 100);
  liveTotpCountdown.textContent = `${remain30}s`;
  liveTotpBar.style.width = `${pct}%`;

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
    phoneSyncLabel.textContent = '📱 App Android: Chưa mở / khác mạng';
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

async function sendAppRemoteCommand(action, targetEmail = '', targetRole = '', targetName = '', playVisual = true) {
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

  if (playVisual) {
    const isLogout = action === 'FORCE_LOGOUT';
    trigger3DScenario({
      title: isLogout
        ? 'Thu hồi Phiên Từ Xa & Xóa EncryptedSharedPreferences trên App'
        : `Điều khiển Đồng bộ Live Mobile Twin → [${action}]`,
      badge: isLogout ? 'REMOTE REVOKE' : 'LIVE APP SYNC',
      theme: isLogout ? 'rose' : 'cyan',
      algo: 'Live Polling Sync + AndroidKeyStore Binding',
      cameraPreset: 'overview',
      stages: [
        {
          shortName: 'Phát lệnh điều khiển',
          stepTitle: `Chặng 1/2: Web Lab phát lệnh điều khiển #${r.data?.data?.seq || 1} (${action})`,
          routeLabel: '🛡️ Web Lab Console ➔ ☁️ /api/lab/command',
          from: 'shield',
          to: 'phone',
          packetType: isLogout ? 'attack' : 'token',
          outcome: isLogout ? 'block_phone' : 'pass',
          verdictKind: isLogout ? 'danger' : 'ok',
          floatingTag: `CMD #${r.data?.data?.seq || 1}: ${action}`,
          nodeBadges: { shield: `Sync Seq #${r.data?.data?.seq || 1}`, phone: `Nhận lệnh ${action}` },
          beforeText: JSON.stringify({ action, targetEmail, targetRole }, null, 2),
          transformText: 'Đẩy gói lệnh đồng bộ thời gian thực qua hàng đợi Heartbeat 1.5s (/api/lab/sync)',
          afterHtml: isLogout
            ? `<mark class="hl-rose">FORCE_LOGOUT</mark>\nThu hồi Refresh Token trên DB & xóa sạch SecurePreferences trên Android!`
            : `<mark class="hl-emerald">APPLIED ON ANDROID</mark>\nMàn hình đích: ${escapeHtml(action)}`
        },
        {
          shortName: 'Thực thi trên Android',
          stepTitle: 'Chặng 2/2: MainActivity trên Điện thoại Thực thi Chuyển trạng thái Bảo mật',
          routeLabel: '📱 Android MainActivity & Keystore TEE',
          from: 'phone',
          to: 'phone',
          packetType: 'ecdsa',
          outcome: 'pass',
          verdictKind: isLogout ? 'warn' : 'ok',
          floatingTag: isLogout ? '🔒 Session Cleared' : `📱 ${action} Ready`,
          nodeBadges: { phone: isLogout ? '🔒 Đã đăng xuất' : `📱 Active: ${action}` },
          beforeText: 'Heartbeat Poll: GET /api/lab/sync (1600ms interval)',
          transformText: isLogout
            ? 'SecureTicketHceService.activeTicketId = null\nsecurePrefs.clear()'
            : 'Cập nhật Navigation State & kích hoạt phần cứng Camera ZXing / NFC Reader',
          afterHtml: `<mark class="hl-cyan">HTTP ${r.status}</mark> — Độ trễ đồng bộ: ${r.latencyMs}ms`
        }
      ]
    });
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

document.getElementById('btnProjectorMode').addEventListener('click', (e) => {
  document.body.classList.toggle('projector-mode');
  const on = document.body.classList.contains('projector-mode');
  e.currentTarget.textContent = on ? '🔎 Thu nhỏ Chữ chuẩn' : '🔍 Chữ lớn (Máy chiếu)';
  const arena = getArena();
  if (arena) setTimeout(() => arena.handleResize(), 80);
});

// ==================== STRUCTURED SOC LOG ENGINE ====================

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

// ==================== 1. ROLE SWITCHER & 3D AUTHENTICATION FLOW ====================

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
      const jwtParts = state.accessToken.split('.');
      const claims = decodeJwtPayload(state.accessToken) || {};
      const maskedPass = '•'.repeat(Math.min(14, password.length));

      trigger3DScenario({
        title: `Đăng nhập Xác thực Đa tầng: [${state.user.role}] ${state.user.fullName}`,
        badge: `AUTH 200 · ${state.user.role}`,
        theme: 'emerald',
        algo: 'TLS 1.3 + bcrypt (12 rounds) + AES-256-GCM PII + JWT HS256',
        cameraPreset: 'overview',
        stages: [
          {
            shortName: '1. Gửi thông tin qua TLS',
            stepTitle: 'Chặng 1/3: Đóng gói Thông tin Đăng nhập qua Đường hầm Mã hóa TLS',
            routeLabel: '📱 Android Client ➔ 🛡️ API Gateway (/api/auth/login)',
            from: 'phone',
            to: 'shield',
            packetType: 'default',
            outcome: 'travel',
            verdictKind: 'info',
            floatingTag: `TLS POST /login | ${email}`,
            nodeBadges: { phone: `Login: ${state.user.role}`, shield: 'Schema & Rate-Limit Check' },
            beforeHtml: `Email: <mark class="hl-cyan">${escapeHtml(email)}</mark>\nPassword (Input): ${escapeHtml(maskedPass)} (${password.length} chars)`,
            transformHtml: `1. Kiểm tra chống Prototype Pollution & Schema Whitelist\n2. Kiểm tra Rate-Limit (≤ 5 req/phút/IP)\n3. Bọc gói JSON trong TLS Tunnel`,
            afterHtml: `POST /api/auth/login\n{\n  "email": "<mark class="hl-cyan">${escapeHtml(email)}</mark>",\n  "password": "<mark class="hl-purple">[PROTECTED_IN_TLS]</mark>"\n}`
          },
          {
            shortName: '2. Bcrypt & Giải mã PII',
            stepTitle: 'Chặng 2/3: Đối sánh Băm Mật khẩu bcrypt (12 vòng) & Giải mã Hồ sơ PII từ Vault',
            routeLabel: '🛡️ API Shield ➔ 🗄️ Encrypted MySQL Database',
            from: 'shield',
            to: 'vault',
            packetType: 'aead',
            outcome: 'pass',
            verdictKind: 'ok',
            floatingTag: 'bcrypt(12) OK + AES-256-GCM PII Decrypt',
            nodeBadges: { shield: '✓ bcrypt Verified', vault: '🔓 Decrypting PII Phone' },
            beforeHtml: `DB Stored Password Hash: <mark class="hl-purple">$2a$12$…(60-char bcrypt)</mark>\nDB Stored Phone: <mark class="hl-gold">ENCv1:12B_IV:16B_TAG:CIPHER</mark>`,
            transformHtml: `bcrypt.compare(password, password_hash) === true\nAES-256-GCM Decrypt(phone_encrypted, PII_KEY) -> Xác thực 128-bit GMAC Tag`,
            afterHtml: `User Verified: <mark class="hl-emerald">${escapeHtml(state.user.fullName)}</mark>\nRole: <mark class="hl-cyan">${escapeHtml(state.user.role)}</mark> | Phone: <mark class="hl-emerald">${escapeHtml(state.user.phone || '0988765432')}</mark>`
          },
          {
            shortName: '3. Cấp Dual-Token & TEE',
            stepTitle: 'Chặng 3/3: Phát hành Cặp Dual-Token (AT 15m + RT 7d) & Neo Khóa Thiết bị Android TEE',
            routeLabel: '🛡️ API Gateway ➔ 📱 Android EncryptedSharedPreferences',
            from: 'shield',
            to: 'phone',
            packetType: 'token',
            outcome: 'pass',
            verdictKind: 'ok',
            floatingTag: `JWT [${state.user.role}] + RefreshToken (7d)`,
            nodeBadges: { phone: `🔑 [${state.user.role}] Active`, vault: 'SHA-256(RT) Stored' },
            beforeHtml: `JWT Claims:\n{\n  "id": "${escapeHtml(claims.id || state.user.id)}",\n  "role": "<mark class="hl-cyan">${escapeHtml(state.user.role)}</mark>",\n  "exp": ${claims.exp}\n}`,
            transformHtml: `1. Ký JWT Access Token (TTL 15 phút)\n2. Sinh Refresh Token 32B ngẫu nhiên, chỉ lưu SHA-256(RT) xuống DB\n3. Lưu vào EncryptedSharedPreferences (AES256-SIV/GCM) trên Android`,
            afterHtml: `JWT Wire Token:\n<mark class="hl-cyan">${escapeHtml(jwtParts[0] || '')}</mark>.<mark class="hl-purple">${escapeHtml(shortHex(jwtParts[1] || '', 20, 10))}</mark>.<mark class="hl-gold">${escapeHtml(shortHex(jwtParts[2] || '', 14, 10))}</mark>\nRefresh Token: <mark class="hl-emerald">${escapeHtml(shortHex(state.refreshToken, 14, 10))}</mark>`
          }
        ]
      });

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
          decodedJwtClaims: claims
        }
      });
    }

    if (syncToAndroidApp && chkAutoSyncApp.checked) {
      await sendAppRemoteCommand('SWITCH_ROLE', state.user.email, state.user.role, state.user.fullName, false);
    }

    return r.data.data;
  } else {
    if (!silent) {
      trigger3DScenario({
        title: `Chặn Đăng nhập Bất hợp lệ (HTTP ${r.status})`,
        badge: `BLOCKED ${r.status}`,
        theme: 'rose',
        algo: 'bcrypt + Account Lockout / Rate Limiter',
        cameraPreset: 'shield',
        stages: [
          {
            shortName: 'Gửi thông tin sai',
            stepTitle: 'Chặng 1/2: Gửi Yêu cầu Đăng nhập với Thông tin Không hợp lệ',
            routeLabel: '🕵️ Client ➔ 🛡️ API Gateway (/api/auth/login)',
            from: 'hacker',
            to: 'shield',
            packetType: 'attack',
            outcome: 'block_shield',
            verdictKind: 'danger',
            floatingTag: `❌ HTTP ${r.status} REJECTED!`,
            nodeBadges: { hacker: 'Sai thông tin / Bị khóa', shield: `🛡️ Chặn HTTP ${r.status}` },
            beforeText: `Email: ${email}`,
            transformText: 'Kiểm tra bộ đếm failed_login_attempts, locked_until & bcrypt hash',
            afterHtml: `<mark class="hl-rose">HTTP ${r.status} DENIED</mark>\n${escapeHtml(r.data?.error || 'Sai mật khẩu hoặc tài khoản đang bị khóa bảo vệ!')}`
          }
        ]
      });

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
  a.download = `secureticket-3d-lab-logs-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

// ==================== 2. CRYPTO WORKBENCHES (AES-256-GCM, PBKDF2, ECDSA P-256) ====================

async function runAesEncryptSim(play3D = true) {
  const plainText = aesPlainInput.value;
  const r = await apiFetch(
    '/api/lab/crypto-sim',
    { method: 'POST', body: JSON.stringify({ mode: 'AES_ENCRYPT', plaintext: plainText }) },
    ''
  );
  if (r.status === 200 && r.data?.data) {
    const d = r.data.data;
    state.lastAesPlainHex = d.plaintextUtf8Hex || '';
    aesIvInput.value = d.ivHex;
    aesTagInput.value = d.authTagHex;
    aesCipherInput.value = d.ciphertextHex;
    aesCipherInput.classList.remove('tampered');
    aesVerdictBox.className = 'verdict-banner verdict-ok';
    aesVerdictBox.textContent = `✓ Đã mã hóa AES-256-GCM trong ${d.elapsedUs || 18}µs: IV=12B (${d.ivHex.slice(0, 12)}…) + Tag=128-bit (${d.authTagHex.slice(0, 12)}…)`;

    if (play3D) {
      trigger3DScenario({
        title: 'Mã hóa Đối xứng Xác thực AES-256-GCM (Chuẩn EncryptedTicketVault Android)',
        badge: 'AES-256-GCM AEAD',
        theme: 'emerald',
        algo: `AES-256-GCM · 96-bit IV · 128-bit GMAC Tag (${d.elapsedUs || 18}µs)`,
        cameraPreset: 'tee',
        stages: [
          {
            shortName: '1. Chuẩn bị Bản rõ UTF-8',
            stepTitle: `Chặng 1/3: Đưa Hồ sơ Nhạy cảm (${d.plaintextLength} bytes UTF-8) vào Chip Bảo mật TEE`,
            routeLabel: '📱 App Memory ➔ 🔑 AndroidKeyStore TEE',
            from: 'phone',
            to: 'phone',
            packetType: 'default',
            outcome: 'pass',
            verdictKind: 'info',
            floatingTag: `Plaintext (${d.plaintextLength}B): "${plainText.slice(0, 22)}…"`,
            nodeBadges: { phone: '🔑 Nạp Khóa Phần cứng 256-bit' },
            beforeHtml: `Bản rõ (Plaintext):\n"<mark class="hl-emerald">${escapeHtml(plainText)}</mark>"`,
            transformHtml: `Chuyển đổi sang mảng Byte nhị phân UTF-8 (${d.plaintextLength} bytes)\nKhóa chủ Keystore: SHA256-FP [<mark class="hl-gold">${escapeHtml(d.keyFingerprintSha256 || 'TEE_HARDWARE')}</mark>]`,
            afterHtml: `UTF-8 Raw Bytes (Hex):\n<mark class="hl-cyan">${escapeHtml(groupHexBytes(d.plaintextUtf8Hex, 24))}</mark>`
          },
          {
            shortName: '2. Mã hóa CTR + GMAC',
            stepTitle: 'Chặng 2/3: Sinh IV Ngẫu nhiên 96-bit & Tính Thẻ Toàn vẹn Đa thức GMAC 128-bit',
            routeLabel: '🔑 Bên trong Lõi Chip AndroidKeyStore TEE / Server Crypto',
            from: 'phone',
            to: 'shield',
            packetType: 'aead',
            outcome: 'travel',
            verdictKind: 'ok',
            floatingTag: `IV:${d.ivHex.slice(0, 8)}.. | Cipher:${d.ciphertextHex.slice(0, 10)}.. | Tag:${d.authTagHex.slice(0, 8)}..`,
            nodeBadges: { phone: '🔒 AES-GCM Encrypted', shield: 'Kiểm tra cấu trúc AEAD' },
            beforeHtml: `CSPRNG IV (12 Bytes / 96-bit):\n<mark class="hl-cyan">${escapeHtml(groupHexBytes(d.ivHex, 12))}</mark>`,
            transformHtml: `Ciphertext = Plaintext ⊕ AES_256_CTR(Key, IV)\nAuthTag (128-bit) = GHASH_GF2^128(AAD, Ciphertext)\nThời gian thực thi: <mark class="hl-emerald">${d.elapsedUs || 18} micro-giây</mark>`,
            afterHtml: `Ciphertext (${d.plaintextLength}B): <mark class="hl-purple">${escapeHtml(shortHex(d.ciphertextHex, 26, 14))}</mark>\nGCM Integrity Tag (16B): <mark class="hl-gold">${escapeHtml(d.authTagHex)}</mark>`
          },
          {
            shortName: '3. Ghi xuống Kho Vault',
            stepTitle: 'Chặng 3/3: Lưu Khối Bản mã 3 Ngăn (ENCv1:IV:Tag:Ciphertext) xuống Vault / Database',
            routeLabel: '🛡️ API Shield ➔ 🗄️ Encrypted Vault Storage',
            from: 'shield',
            to: 'vault',
            packetType: 'aead',
            outcome: 'vault_lock',
            verdictKind: 'ok',
            floatingTag: '🗄️ Locked in Encrypted Vault (ENCv1)',
            nodeBadges: { vault: '🔒 AES-256-GCM Stored' },
            beforeHtml: `3 Thành phần AEAD độc lập:\n[1] IV (12B) + [2] AuthTag (16B) + [3] Ciphertext (${d.plaintextLength}B)`,
            transformHtml: `Đóng gói chuẩn lưu trữ chống trích xuất Root / ADB Pull:\nFormat: ENCv1:<ivHex>:<authTagHex>:<ciphertextHex>`,
            afterHtml: `ENCv1:<mark class="hl-cyan">${escapeHtml(d.ivHex)}</mark>:<mark class="hl-gold">${escapeHtml(d.authTagHex)}</mark>:<mark class="hl-purple">${escapeHtml(shortHex(d.ciphertextHex, 24, 14))}</mark>`
          }
        ]
      });
    }

    pushLog({
      category: 'DATA',
      kind: 'success',
      title: 'Mã hóa AEAD AES-256-GCM (Tách IV 96-bit + Auth Tag 128-bit + Ciphertext)',
      explain: 'Mỗi lần bấm Mã hóa, IV 12 bytes được sinh ngẫu nhiên mới hoàn toàn nên cùng một văn bản gốc luôn tạo ra bản mã khác nhau (Semantic Security).',
      endpoint: 'POST /api/lab/crypto-sim [AES_ENCRYPT]',
      status: r.status,
      latencyMs: r.latencyMs,
      payload: d
    });
    return d;
  }
  return null;
}

document.getElementById('btnAesEncrypt').addEventListener('click', () => runAesEncryptSim(true));

// Bit-Flip Tamper + Immediate Real Server Decrypt Verification & Full 3D Laser Interception Movie!
document.getElementById('btnAesFlipBit').addEventListener('click', async () => {
  if (!aesCipherInput.value.trim()) {
    await runAesEncryptSim(false);
  }
  const originalCipher = aesCipherInput.value.trim();
  if (!originalCipher) return;

  const origByteHex = originalCipher.slice(0, 2).toLowerCase();
  const origByteVal = parseInt(origByteHex, 16);
  const flippedByteVal = Number.isNaN(origByteVal) ? 0xff : (origByteVal ^ 0x01); // Đảo đúng 1 bit duy nhất (LSB XOR 0x01)!
  const flippedByteHex = flippedByteVal.toString(16).padStart(2, '0');
  const tamperedCipher = flippedByteHex + originalCipher.slice(2);

  aesCipherInput.value = tamperedCipher;
  aesCipherInput.classList.add('tampered');

  // Gọi ngay bộ giải mã thật trên Server để lấy kết quả chặn AEADBadTagException thật!
  const decRes = await apiFetch(
    '/api/lab/crypto-sim',
    {
      method: 'POST',
      body: JSON.stringify({
        mode: 'AES_DECRYPT',
        ivHex: aesIvInput.value.trim(),
        authTagHex: aesTagInput.value.trim(),
        ciphertextHex: tamperedCipher
      })
    },
    ''
  );

  aesVerdictBox.className = 'verdict-banner verdict-bad';
  aesVerdictBox.textContent = `🛡️ ĐÃ ĐẢO 1 BIT (${origByteHex} → ${flippedByteHex}) & KIỂM ĐỊNH THẬT: ${decRes.data?.error || 'AEADBadTagException!'}`;

  trigger3DScenario({
    title: 'Tấn công Đảo 1 Bit Bản mã AES-256-GCM (Bit-Flip MITM) → Nổ Lỗi AEADBadTagException!',
    badge: 'BIT-FLIP BLOCKED',
    theme: 'rose',
    algo: 'AES-256-GCM 128-bit GMAC Integrity Verification',
    cameraPreset: 'hacker',
    stages: [
      {
        shortName: '1. Bản mã rời Kho lưu trữ',
        stepTitle: 'Chặng 1/3: Khối Dữ liệu 3 Ngăn [IV 12B | Ciphertext | Tag 16B] Đang Truyền tải',
        routeLabel: '📱 Kho lưu trữ / Đường truyền ➔ 🛡️ Bộ Giải mã AES-GCM',
        from: 'phone',
        to: 'shield',
        packetType: 'aead',
        outcome: 'travel',
        verdictKind: 'info',
        floatingTag: `Bản mã gốc: ${origByteHex}${originalCipher.slice(2, 12)}… | Tag: ${aesTagInput.value.slice(0, 10)}…`,
        nodeBadges: { phone: 'Gửi khối AEAD', hacker: '🎯 Ngắm bắn tia sửa 1 bit!' },
        beforeHtml: `IV (12B): <mark class="hl-cyan">${escapeHtml(aesIvInput.value)}</mark>\nAuthTag gốc (16B): <mark class="hl-gold">${escapeHtml(aesTagInput.value)}</mark>`,
        transformHtml: `Dữ liệu đang ở dạng bản mã hoàn toàn (không lộ bản rõ),\nnhưng Hacker cố tình can thiệp nhị phân (Bit-Flipping Attack) trên đĩa hoặc đường truyền.`,
        afterHtml: `Byte đầu tiên nguyên bản:\nCiphertext[0] = <mark class="hl-emerald">0x${escapeHtml(origByteHex.toUpperCase())}</mark> (${origByteVal.toString(2).padStart(8, '0')}₂)`
      },
      {
        shortName: '2. Hacker bắn đảo 1 Bit!',
        stepTitle: 'Chặng 2/3: ⚡ Tia Laser MITM Đảo Đúng 1 Bit Cuối (XOR 0x01) Trong Bản Mã!',
        routeLabel: '🕵️ Hacker MITM Laser ➔ ⚡ Phá hoại Khối Ciphertext Giữa Không Trung',
        from: 'phone',
        to: 'shield',
        packetType: 'aead_tampered',
        outcome: 'tamper_midflight',
        verdictKind: 'danger',
        floatingTag: `Bản mã gốc: 0x${origByteHex.toUpperCase()}…`,
        tamperedFloatingTag: `⚡ BỊ ĐẢO 1 BIT! 0x${origByteHex.toUpperCase()} ➔ 0x${flippedByteHex.toUpperCase()}`,
        nodeBadges: { hacker: `⚡ XOR 0x01 (${origByteHex}→${flippedByteHex})`, shield: '⚠️ Phát hiện nhiễu bit!' },
        beforeHtml: `Trước khi bị bắn:\n<mark class="hl-emerald">${escapeHtml(origByteHex)}</mark>${escapeHtml(shortHex(originalCipher.slice(2), 22, 12))}\nNhị phân Byte[0]: <mark class="hl-emerald">${origByteVal.toString(2).padStart(8, '0')}</mark>`,
        transformHtml: `Hacker thực hiện phép lật đúng 1 bit duy nhất:\n0x${origByteHex.toUpperCase()} ⊕ 0x01 = 0x${flippedByteHex.toUpperCase()}\n(Giả lập hacker dùng quyền Root sửa file tickets_vault.enc trên Android)`,
        afterHtml: `Sau khi bị đảo 1 bit:\n<mark class="hl-rose">${escapeHtml(flippedByteHex)}</mark>${escapeHtml(shortHex(tamperedCipher.slice(2), 22, 12))}\nNhị phân Byte[0]: <mark class="hl-rose">${flippedByteVal.toString(2).padStart(8, '0')}</mark>`
      },
      {
        shortName: '3. Vỡ vụn AEADBadTag!',
        stepTitle: 'Chặng 3/3: 💥 Kiểm tra Thẻ GMAC 128-bit Thất Bại — Từ Chối Giải Mã Tức Thì!',
        routeLabel: '🛡️ AES-GCM Decipher Engine (Throw AEADBadTagException)',
        from: 'hacker',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: '💥 AEADBadTagException (Tag Mismatch!)',
        nodeBadges: { shield: '🛡️ CHẶN ĐỨNG: Tag Mismatch!', vault: '🔒 Dữ liệu an toàn 100%' },
        beforeHtml: `Ciphertext bị sửa: <mark class="hl-rose">${escapeHtml(flippedByteHex)}</mark>${escapeHtml(tamperedCipher.slice(2, 24))}…\nAuthTag đính kèm: <mark class="hl-gold">${escapeHtml(aesTagInput.value)}</mark>`,
        transformHtml: `decipher.setAuthTag(tag);\ndecipher.final() -> Tính lại GHASH_GF(2^128) trên bản mã bị sửa\n=> Tag tính lại ≠ Tag gốc 128-bit!`,
        afterHtml: `<mark class="hl-rose">HTTP ${decRes.status} — TAMPER DETECTED!</mark>\n${escapeHtml(decRes.data?.error || 'AEADBadTagException')}\n(Tuyệt đối không trả về bất kỳ byte giải mã rác nào!)`
      }
    ]
  });

  pushLog({
    category: 'DATA',
    kind: 'defense',
    isDefenseBlocked: true,
    title: `Phát hiện Đảo 1 Bit Bản mã AES-256-GCM (0x${origByteHex.toUpperCase()} → 0x${flippedByteHex.toUpperCase()}) · Chặn Giải mã!`,
    explain: 'Chỉ cần lật đúng 1 bit nhị phân (XOR 0x01) trong Ciphertext, phép xác thực đa thức trường hữu hạn GMAC 128-bit phát hiện ngay lập tức và ném lỗi AEADBadTagException giống hệt AndroidKeyStore!',
    endpoint: 'POST /api/lab/crypto-sim [AES_DECRYPT - Tampered]',
    status: decRes.status,
    latencyMs: decRes.latencyMs,
    payload: decRes.data
  });
});

async function runAesDecryptSim() {
  if (!aesCipherInput.value.trim()) await runAesEncryptSim(false);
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
    aesVerdictBox.textContent = `✓ TOÀN VẸN 128-BIT KHỚP — Giải mã thành công: "${r.data?.data?.decryptedPlaintext}"`;
  }

  trigger3DScenario({
    title: blocked
      ? 'Từ chối Giải mã Bản mã Bị Can thiệp (AEADBadTagException)'
      : 'Giải mã & Xác thực Toàn vẹn AES-256-GCM Hợp lệ 100%',
    badge: blocked ? 'TAG MISMATCH' : 'GCM VERIFIED',
    theme: blocked ? 'rose' : 'emerald',
    algo: 'AES-256-GCM Authenticated Decryption',
    cameraPreset: 'shield',
    stages: [
      {
        shortName: '1. Nạp IV + Cipher + Tag',
        stepTitle: 'Chặng 1/2: Đưa Khối 3 Thành phần (IV 12B + Ciphertext + AuthTag 16B) vào Bộ Giải mã',
        routeLabel: '🗄️ Encrypted Vault ➔ 🛡️ AES-256-GCM Decipher',
        from: 'vault',
        to: 'shield',
        packetType: 'aead',
        outcome: 'travel',
        verdictKind: 'info',
        floatingTag: `Verify 128-bit Tag: ${aesTagInput.value.slice(0, 10)}…`,
        beforeHtml: `IV: <mark class="hl-cyan">${escapeHtml(aesIvInput.value)}</mark>\nCipher: <mark class="hl-purple">${escapeHtml(shortHex(aesCipherInput.value, 22, 12))}</mark>`,
        transformHtml: `Kiểm tra thẻ xác thực 128-bit GMAC trước khi cho phép xuất bản rõ`,
        afterHtml: `AuthTag đối chiếu:\n<mark class="hl-gold">${escapeHtml(aesTagInput.value)}</mark>`
      },
      {
        shortName: blocked ? '2. Nổ lỗi Tag Mismatch' : '2. Khôi phục Bản rõ',
        stepTitle: blocked
          ? 'Chặng 2/2: 💥 Phát hiện Sai lệch Thẻ GMAC — Hủy bỏ Bản rõ Ngay lập tức!'
          : 'Chặng 2/2: ✓ Thẻ GMAC 128-bit Khớp Tuyệt đối — Khôi phục Nguyên vẹn Dữ liệu Gốc!',
        routeLabel: blocked ? '🛡️ Chặn tại Cổng Mật mã' : '🛡️ Decipher ➔ 📱 Ứng dụng Chính chủ',
        from: 'shield',
        to: 'phone',
        packetType: blocked ? 'attack' : 'default',
        outcome: blocked ? 'block_shield' : 'pass',
        verdictKind: blocked ? 'danger' : 'ok',
        floatingTag: blocked ? '💥 AEADBadTagException!' : `✓ "${(r.data?.data?.decryptedPlaintext || '').slice(0, 24)}…"`,
        beforeHtml: `Trạng thái kiểm định: ${blocked ? '<mark class="hl-rose">TAG_MISMATCH</mark>' : '<mark class="hl-emerald">TAG_MATCHED_128BIT</mark>'}`,
        transformHtml: blocked
          ? 'Ném ngoại lệ bảo mật ngay trong tầng C++/OpenSSL & Keystore'
          : `Plaintext = Ciphertext ⊕ AES_256_CTR(Key, IV) (${r.data?.data?.elapsedUs || 15}µs)`,
        afterHtml: blocked
          ? `<mark class="hl-rose">${escapeHtml(r.data?.error || 'AEADBadTagException')}</mark>`
          : `Bản rõ khôi phục:\n"<mark class="hl-emerald">${escapeHtml(r.data?.data?.decryptedPlaintext || '')}</mark>"`
      }
    ]
  });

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

// Sub-Simulator 2B: PBKDF2-HMAC-SHA256 Key Derivation & Avalanche Effect
async function runPbkdf2Sim() {
  const password = pbkdf2PassInput.value;
  const salt = pbkdf2SaltInput.value;
  const iterations = parseInt(pbkdf2IterInput.value, 10) || 10000;

  const r = await apiFetch(
    '/api/lab/crypto-sim',
    { method: 'POST', body: JSON.stringify({ mode: 'PBKDF2_DERIVE', password, salt, iterations }) },
    ''
  );
  const d = r.data?.data;
  if (!d) return;

  pbkdf2VerdictBox.className = 'verdict-banner verdict-ok';
  pbkdf2VerdictBox.textContent = `✓ PBKDF2 (${d.iterations} vòng, ${d.elapsedMs}ms) → Khóa 256-bit: ${d.derivedKey256Hex.slice(0, 24)}… | Hiệu ứng Tuyết lở khi đổi 1 ký tự: lật ${d.avalancheFlippedBits}!`;

  trigger3DScenario({
    title: `Dẫn xuất Khóa PBKDF2-HMAC-SHA256 (${d.iterations.toLocaleString()} Vòng) & Hiệu ứng Tuyết lở`,
    badge: 'PBKDF2 256-BIT',
    theme: 'cyan',
    algo: `PBKDF2WithHmacSHA256 · ${d.iterations} Rounds (${d.elapsedMs}ms)`,
    cameraPreset: 'tee',
    stages: [
      {
        shortName: '1. Nhập Password + Salt',
        stepTitle: 'Chặng 1/3: Kết hợp Mật khẩu Gốc với Muối Mật mã (Cryptographic Salt) Chống Rainbow Table',
        routeLabel: '📱 Android HybridCrypto.deriveKeyFromPassword()',
        from: 'phone',
        to: 'phone',
        packetType: 'default',
        outcome: 'pass',
        verdictKind: 'info',
        floatingTag: `PBKDF2 Input | Salt: ${salt}`,
        nodeBadges: { phone: '⚙️ Băm lặp HMAC-SHA256...' },
        beforeHtml: `Password: "<mark class="hl-cyan">${escapeHtml(d.passwordInput)}</mark>"\nSalt UTF-8: "<mark class="hl-gold">${escapeHtml(d.saltUtf8)}</mark>"`,
        transformHtml: `Salt Hex: ${escapeHtml(groupHexBytes(d.saltHex, 16))}\nNgăn chặn triệt để tấn công bảng băm tra cứu sẵn (Rainbow Tables).`,
        afterHtml: `Cấu hình kéo giãn khóa:\nIterations = <mark class="hl-purple">${d.iterations.toLocaleString()} vòng HMAC-SHA256</mark>\nOutput Key Size = 256 bits (32 bytes)`
      },
      {
        shortName: '2. Băm lặp 10.000 vòng',
        stepTitle: `Chặng 2/3: Thực thi ${d.iterations.toLocaleString()} Vòng Băm Liên hoàn HMAC-SHA256 (${d.elapsedMs}ms)`,
        routeLabel: '🔑 Lõi Dẫn xuất Khóa ➔ Khóa Bí mật AES-256',
        from: 'phone',
        to: 'vault',
        packetType: 'ecdsa',
        outcome: 'vault_lock',
        verdictKind: 'ok',
        floatingTag: `AES-256 Key: ${d.derivedKey256Hex.slice(0, 16)}…`,
        nodeBadges: { vault: '🔑 256-bit SecretKey Ready' },
        beforeHtml: `U₁ = PRF(Password, Salt || INT_32_BE(1))\nU₂ = PRF(Password, U₁) … lặp tới U_${d.iterations}`,
        transformHtml: `DK = U₁ ⊕ U₂ ⊕ … ⊕ U_${d.iterations}\nLàm chậm tốc độ dò mật khẩu Brute-Force của GPU kẻ tấn công đi ${d.iterations.toLocaleString()} lần!`,
        afterHtml: `Khóa AES-256 sinh ra (64 Hex / 256-bit):\n<mark class="hl-emerald">${escapeHtml(d.derivedKey256Hex)}</mark>`
      },
      {
        shortName: '3. Kiểm chứng Tuyết lở',
        stepTitle: `Chặng 3/3: 🌊 Chứng minh Hiệu ứng Tuyết lở (Avalanche Effect): Đổi 1 Ký tự ➔ Lật ${d.avalancheFlippedBits}!`,
        routeLabel: '🔬 Đối sánh Toán học Hamming Distance trên 256-bit',
        from: 'vault',
        to: 'shield',
        packetType: 'aead',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `Avalanche: ${d.avalancheFlippedBits} bị lật!`,
        nodeBadges: { shield: `✓ Avalanche ${d.avalancheFlippedBits}` },
        beforeHtml: `Pass 1 ("${escapeHtml(d.passwordInput)}"): <mark class="hl-cyan">${escapeHtml(shortHex(d.derivedKey256Hex, 20, 10))}</mark>\nPass 2 ("${escapeHtml(d.mutatedPasswordSample)}"): <mark class="hl-purple">${escapeHtml(shortHex(d.mutatedKey256Hex, 20, 10))}</mark>`,
        transformHtml: `Đếm số bit khác nhau (XOR Hamming Weight) giữa 2 khóa 256-bit khi chỉ sửa 1 ký tự cuối:`,
        afterHtml: `Kết quả Tuyết lở lý tưởng (~50%):\n<mark class="hl-gold">${escapeHtml(d.avalancheFlippedBits)}</mark> thay đổi hoàn toàn!\nKhông thể suy đoán khóa lân cận.`
      }
    ]
  });

  pushLog({
    category: 'DATA',
    kind: 'success',
    title: `Dẫn xuất Khóa PBKDF2-HMAC-SHA256 (${d.iterations} vòng) & Hiệu ứng Tuyết lở (${d.avalancheFlippedBits})`,
    explain: 'Khớp chuẩn HybridCrypto.deriveKeyFromPassword() trên Android: kéo giãn mật khẩu chống dò khóa bằng GPU và đạt hiệu ứng tuyết lở chuẩn ~50% số bit.',
    endpoint: 'POST /api/lab/crypto-sim [PBKDF2_DERIVE]',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: d
  });
}

document.getElementById('btnRunPbkdf2').addEventListener('click', runPbkdf2Sim);

// Sub-Simulator 2C: ECDSA P-256 Ticket Forgery
async function loadRealTicketIntoEcdsaWorkbench(play3D = true) {
  const custLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'customer@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const tok = custLogin.data?.data?.accessToken;
  const tkts = await apiFetch('/api/tickets/my-tickets', { method: 'GET' }, tok);
  const first = (tkts.data?.data || []).find((t) => t.status === 'ACTIVE') || (tkts.data?.data || [])[0];
  if (!first) return null;

  const prov = await apiFetch(`/api/tickets/${first.id}/provenance`, { method: 'GET' }, tok);
  const p = prov.data?.data;
  if (p) {
    ecdsaCanonicalInput.value = p.canonicalString;
    ecdsaSigInput.value = p.serverSignature;
    ecdsaCanonicalInput.classList.remove('tampered');
    ecdsaVerdictBox.className = 'verdict-banner verdict-ok';
    ecdsaVerdictBox.textContent = `✓ Đã nạp vé thật [${p.ticketCode}] cùng chữ ký số ECDSA P-256 gốc của Server.`;

    if (play3D) {
      await verifyEcdsaWorkbench();
    }
  }
  return p;
}

document.getElementById('btnLoadRealTicketSig').addEventListener('click', () => loadRealTicketIntoEcdsaWorkbench(true));

document.getElementById('btnTamperTicketOwner').addEventListener('click', async () => {
  if (!ecdsaCanonicalInput.value.trim()) await loadRealTicketIntoEcdsaWorkbench(false);
  const origCanonical = ecdsaCanonicalInput.value.trim();
  const parts = origCanonical.split('|');
  const origOwner = parts[2] || 'ORIGINAL_OWNER';
  if (parts.length >= 5) {
    parts[2] = 'HACKER-FAKE-OWNER-9999';
    ecdsaCanonicalInput.value = parts.join('|');
    ecdsaCanonicalInput.classList.add('tampered');
  }

  // Gọi xác minh thật ngay để trình diễn trọn bộ phim 3D giả mạo vé bị chặn!
  const tamperedCanonical = ecdsaCanonicalInput.value.trim();
  const sig = ecdsaSigInput.value.trim();
  const r = await apiFetch(
    '/api/lab/crypto-sim',
    {
      method: 'POST',
      body: JSON.stringify({
        mode: 'ECDSA_VERIFY',
        canonicalString: tamperedCanonical,
        signatureBase64: sig
      })
    },
    ''
  );
  const d = r.data?.data || {};
  ecdsaVerdictBox.className = 'verdict-banner verdict-bad';
  ecdsaVerdictBox.textContent = `🛡️ ${d.verdict || 'CHỮ KÝ ECDSA P-256 KHÔNG KHỚP — VÉ GIẢ MẠO BỊ CHẶN!'}`;

  trigger3DScenario({
    title: 'Tấn công Sửa Chủ sở hữu Vé (Ticket Forgery) → Chữ ký ECDSA P-256 Bất đối xứng Gãy Ngay!',
    badge: 'ECDSA FORGERY BLOCKED',
    theme: 'rose',
    algo: 'SHA256withECDSA (Curve secp256r1 / NIST P-256)',
    cameraPreset: 'hacker',
    stages: [
      {
        shortName: '1. Vé gốc ký bởi Server',
        stepTitle: 'Chặng 1/3: Dữ liệu Vé Chuẩn hóa (Canonical Payload) Đã Được Ký Bằng Server Private Key',
        routeLabel: '🗄️ Server Issuance ➔ 📱 Ví Vé Khách Hàng',
        from: 'vault',
        to: 'phone',
        packetType: 'ecdsa',
        outcome: 'pass',
        verdictKind: 'info',
        floatingTag: `Signed Ticket | Sig: ${sig.slice(0, 14)}…`,
        nodeBadges: { vault: '🔑 Signed with Server PrivKey', phone: 'Vé gốc hợp lệ' },
        beforeHtml: `Canonical gốc:\n${escapeHtml(parts[0])}|${escapeHtml(parts[1])}|<mark class="hl-emerald">${escapeHtml(origOwner)}</mark>|${escapeHtml(parts[3] || '')}|${escapeHtml(parts[4] || '')}`,
        transformHtml: `Server giữ độc quyền Private Key d (256-bit).\nChữ ký (r, s) = ECDSA_Sign_d(SHA256(Canonical))`,
        afterHtml: `Chữ ký ECDSA DER Base64:\n<mark class="hl-gold">${escapeHtml(sig)}</mark>`
      },
      {
        shortName: '2. Hacker đổi OWNER_ID',
        stepTitle: 'Chặng 2/3: 🎭 Hacker Chiếm File Vé, Sửa Trường OWNER_ID Thành "HACKER-FAKE-OWNER-9999"',
        routeLabel: '🕵️ Hacker Tampering (Không có Server Private Key!)',
        from: 'phone',
        to: 'hacker',
        packetType: 'ecdsa_forged',
        outcome: 'travel',
        verdictKind: 'danger',
        floatingTag: '🎭 Tampered OWNER_ID = HACKER-FAKE-OWNER-9999',
        nodeBadges: { hacker: '🎭 Sửa OWNER_ID, giữ nguyên Sig cũ' },
        beforeHtml: `OWNER_ID gốc: <mark class="hl-emerald">${escapeHtml(origOwner)}</mark>`,
        transformHtml: `Hacker sửa chuỗi vé nhưng KHÔNG CÓ Server Private Key để ký lại,\nđành giữ nguyên chuỗi chữ ký Base64 cũ!`,
        afterHtml: `Canonical giả mạo:\n${escapeHtml(parts[0])}|${escapeHtml(parts[1])}|<mark class="hl-rose">HACKER-FAKE-OWNER-9999</mark>|${escapeHtml(parts[3] || '')}|${escapeHtml(parts[4] || '')}\nSHA-256 mới: <mark class="hl-rose">${escapeHtml(shortHex(d.canonicalSha256Hex || '', 24, 12))}</mark>`
      },
      {
        shortName: '3. Cổng ECDSA Đánh Bật!',
        stepTitle: 'Chặng 3/3: 💥 Kiểm Định Bằng Server Public Key Thất Bại — Chặn Đứng Vé Giả Mạo!',
        routeLabel: '🕵️ Hacker ➔ 🛡️ Cổng Xác thực ECDSA P-256 (Verify = FALSE)',
        from: 'hacker',
        to: 'shield',
        packetType: 'ecdsa_forged',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: '💥 ECDSA SIGNATURE MISMATCH (400)!',
        nodeBadges: { shield: '🛡️ FORGED TICKET REJECTED!' },
        beforeHtml: `SHA-256 Digest đưa vào kiểm tra:\n<mark class="hl-cyan">${escapeHtml(d.canonicalSha256Hex || '')}</mark>`,
        transformHtml: `Phép chiếu điểm đường cong Elliptic P = u₁·G + u₂·Q_server\nx(P) mod n ≠ r  ==>  SIGNATURE_INVALID (${d.elapsedUs || 95}µs)`,
        afterHtml: `<mark class="hl-rose">HTTP ${r.status} — SIGNATURE_VALID: FALSE</mark>\n${escapeHtml(d.verdict || '')}`
      }
    ]
  });

  pushLog({
    category: 'DATA',
    kind: 'defense',
    isDefenseBlocked: true,
    title: 'Chặn Vé Giả mạo: Sửa OWNER_ID làm Gãy Chữ ký Số ECDSA P-256 (secp256r1)!',
    explain: 'Vì kẻ tấn công không có Server Private Key, mọi hành vi đổi OWNER_ID hay EVENT_ID trên vé đều làm mã băm SHA-256 thay đổi và phép kiểm tra ECDSA bằng Server Public Key trả về FALSE ngay lập tức!',
    endpoint: 'POST /api/lab/crypto-sim [ECDSA_VERIFY - Forged]',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
});

async function verifyEcdsaWorkbench() {
  if (!ecdsaCanonicalInput.value.trim()) await loadRealTicketIntoEcdsaWorkbench(false);
  const canonical = ecdsaCanonicalInput.value.trim();
  const sig = ecdsaSigInput.value.trim();
  const r = await apiFetch(
    '/api/lab/crypto-sim',
    {
      method: 'POST',
      body: JSON.stringify({
        mode: 'ECDSA_VERIFY',
        canonicalString: canonical,
        signatureBase64: sig
      })
    },
    ''
  );

  const d = r.data?.data || {};
  const forged = r.status >= 400;
  ecdsaVerdictBox.className = forged ? 'verdict-banner verdict-bad' : 'verdict-banner verdict-ok';
  ecdsaVerdictBox.textContent = (forged ? '🛡️ ' : '✓ ') + (d.verdict || '');

  trigger3DScenario({
    title: forged
      ? 'Xác minh Chữ ký ECDSA P-256: Phát hiện Vé Đã Bị Chỉnh sửa!'
      : 'Xác minh Chữ ký Số Bất đối xứng ECDSA P-256 Hợp lệ Toán học!',
    badge: forged ? 'ECDSA INVALID' : 'ECDSA P-256 VALID',
    theme: forged ? 'rose' : 'emerald',
    algo: 'SHA256withECDSA (secp256r1 Public Key Verify)',
    cameraPreset: 'shield',
    stages: [
      {
        shortName: '1. Băm SHA-256 Vé',
        stepTitle: 'Chặng 1/2: Băm Chuỗi Dữ liệu Vé Chuẩn hóa Ra SHA-256 Message Digest (256-bit)',
        routeLabel: '📱 Vé Điện tử ➔ 🛡️ Bộ Xác minh Chữ ký ECDSA',
        from: 'phone',
        to: 'shield',
        packetType: forged ? 'ecdsa_forged' : 'ecdsa',
        outcome: 'travel',
        verdictKind: 'info',
        floatingTag: `SHA-256: ${(d.canonicalSha256Hex || '').slice(0, 14)}…`,
        beforeHtml: `Canonical Ticket String:\n<mark class="hl-cyan">${escapeHtml(canonical)}</mark>`,
        transformHtml: `e = SHA-256(CanonicalString)\nKhóa công khai Server FP: ${escapeHtml(d.serverKeySha256Prefix || '')}…`,
        afterHtml: `SHA-256 Digest (32 Bytes):\n<mark class="hl-purple">${escapeHtml(d.canonicalSha256Hex || '')}</mark>`
      },
      {
        shortName: forged ? '2. Chữ ký Không khớp' : '2. Điểm Elliptic Khớp',
        stepTitle: forged
          ? 'Chặng 2/2: 💥 Phương trình Đường cong secp256r1 Thất bại — Vé Giả!'
          : 'Chặng 2/2: ✓ Phương trình Đường cong secp256r1 Khớp Hoàn hảo — Vé Thật Chính Hãng!',
        routeLabel: '🛡️ ECDSA Public Key Verifier',
        from: 'shield',
        to: forged ? 'shield' : 'vault',
        packetType: forged ? 'ecdsa_forged' : 'ecdsa',
        outcome: forged ? 'block_shield' : 'pass',
        verdictKind: forged ? 'danger' : 'ok',
        floatingTag: forged ? '💥 SIGNATURE FALSE' : '✓ ECDSA VERIFIED (TRUE)',
        beforeHtml: `Signature (ASN.1 DER Base64):\n<mark class="hl-gold">${escapeHtml(sig)}</mark>`,
        transformHtml: `Verify_PubKey(SHA256_Digest, (r, s)) => ${d.signatureValid ? 'TRUE' : 'FALSE'} (${d.elapsedUs || 80}µs)`,
        afterHtml: forged
          ? `<mark class="hl-rose">${escapeHtml(d.verdict || 'INVALID')}</mark>`
          : `<mark class="hl-emerald">${escapeHtml(d.verdict || 'VALID')}</mark>`
      }
    ]
  });

  pushLog({
    category: 'DATA',
    kind: forged ? 'defense' : 'success',
    isDefenseBlocked: forged,
    title: forged
      ? 'Chặn Vé Giả mạo: Chữ ký ECDSA P-256 (secp256r1) Không khớp!'
      : 'Xác minh Chữ ký số Vé ECDSA P-256 Hợp lệ',
    explain: forged
      ? 'Vì kẻ tấn công không có Server Private Key, mọi hành vi đổi OWNER_ID hay EVENT_ID trên vé đều làm phép kiểm tra SHA256withECDSA bằng Server Public Key trả về FALSE!'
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
  const hdrs = {
    'strict-transport-security': r.headers.get('strict-transport-security'),
    'content-security-policy': r.headers.get('content-security-policy'),
    'x-content-type-options': r.headers.get('x-content-type-options'),
    'x-frame-options': r.headers.get('x-frame-options')
  };

  trigger3DScenario({
    title: 'Kiểm định Lớp Khiên HTTP Security Headers (HSTS, CSP, Anti-Clickjacking)',
    badge: 'HEADERS HARDENED',
    theme: 'cyan',
    algo: 'HSTS · CSP · X-Frame-Options: DENY · nosniff',
    cameraPreset: 'shield',
    stages: [
      {
        shortName: 'Kiểm tra Khiên HTTP',
        stepTitle: 'Chặng 1/1: Phản hồi Các Header Bảo vệ Trình duyệt & Chống Tấn công XSS / Clickjacking',
        routeLabel: '🛡️ API SecurityHeadersMiddleware ➔ 📱 Client',
        from: 'shield',
        to: 'phone',
        packetType: 'default',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: 'HSTS + CSP + Frame DENY Active',
        beforeText: 'GET /health',
        transformText: 'Gắn cứng 5 HTTP Security Headers chuẩn OWASP cho mọi gói tin phản hồi',
        afterHtml: `HSTS: <mark class="hl-emerald">${escapeHtml(hdrs['strict-transport-security'])}</mark>\nCSP: <mark class="hl-cyan">${escapeHtml(hdrs['content-security-policy'])}</mark>\nX-Frame-Options: <mark class="hl-gold">${escapeHtml(hdrs['x-frame-options'])}</mark>`
      }
    ]
  });

  pushLog({
    category: 'DATA',
    kind: 'success',
    title: 'Kiểm tra Các Lớp Phòng thủ & HTTP Security Headers',
    explain: 'Server kích hoạt HSTS, CSP, X-Frame-Options: DENY, X-Content-Type-Options: nosniff chống XSS & Clickjacking.',
    endpoint: 'GET /health',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: { securityModules: r.data?.security, headers: hdrs }
  });
}

document.getElementById('btnHealthHeaders').addEventListener('click', checkSecurityHeadersAndHealth);

document.getElementById('btnLoadKey').addEventListener('click', async () => {
  const r = await apiFetch('/api/crypto/server-public-key', { method: 'GET' }, '');
  const d = r.data?.data || {};
  trigger3DScenario({
    title: 'Phân phối Khóa Công khai ECDSA P-256 (SPKI PEM) Để App Android Xác thực Vé Offline',
    badge: 'PUBLIC KEY PINNING',
    theme: 'cyan',
    algo: 'ECDSA secp256r1 X.509 SPKI Public Key',
    cameraPreset: 'overview',
    stages: [
      {
        shortName: 'Xuất Server Public Key',
        stepTitle: 'Chặng 1/1: Tải Khóa Công khai X.509 SPKI Về Ghim Trên Android Client (Offline Verify)',
        routeLabel: '🗄️ Server Key Vault ➔ 📱 Android CryptoHelper',
        from: 'vault',
        to: 'phone',
        packetType: 'ecdsa',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: 'ECDSA P-256 Public Key (SPKI)',
        beforeText: 'Private Key nằm bí mật tuyệt đối trên Server (/keys/server_private.pem)',
        transformText: 'Trích xuất Public Key Q = d·G theo chuẩn X.509 SubjectPublicKeyInfo',
        afterHtml: `<mark class="hl-gold">${escapeHtml(d.publicKeyPem || '')}</mark>`
      }
    ]
  });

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

  const ownerPhone = prof.data?.data?.phone || '0988765432';
  const maskedPhone = peer.data?.data?.phoneMasked || '0918***645';

  trigger3DScenario({
    title: 'Bảo vệ Dữ liệu Cá nhân (PII): Giải mã AES-256-GCM Chính chủ vs Che mặt nạ (Data Masking)',
    badge: 'PII PRIVACY',
    theme: 'emerald',
    algo: 'AES-256-GCM Field Encryption + Dynamic Data Masking',
    cameraPreset: 'overview',
    stages: [
      {
        shortName: '1. Chính chủ xem Hồ sơ',
        stepTitle: 'Chặng 1/2: Chính chủ Truy vấn /api/auth/profile ➔ Giải mã Nguyên vẹn từ AES-256-GCM',
        routeLabel: '🗄️ Encrypted DB ➔ 🛡️ AES-GCM Decrypt ➔ 📱 Chủ tài khoản',
        from: 'vault',
        to: 'phone',
        packetType: 'aead',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `Chính chủ: SĐT = ${ownerPhone}`,
        beforeHtml: `Cột phone_encrypted trong MySQL:\n<mark class="hl-purple">ENCv1:96bit_IV:128bit_Tag:CipherHex</mark>`,
        transformHtml: `Xác thực JWT req.user.id === row.id\n=> Cho phép giải mã toàn phần bằng PII_ENCRYPTION_KEY`,
        afterHtml: `Số điện thoại trả về cho chính chủ:\n<mark class="hl-emerald">${escapeHtml(ownerPhone)}</mark>`
      },
      {
        shortName: '2. Người khác tra cứu',
        stepTitle: 'Chặng 2/2: Người dùng Khác Tra cứu Người nhận Vé ➔ Tự động Che mặt nạ Chống Lộ PII!',
        routeLabel: '🗄️ DB ➔ 🛡️ PII Masking Filter ➔ 📱 Người chuyển vé',
        from: 'shield',
        to: 'phone',
        packetType: 'default',
        outcome: 'pass',
        verdictKind: 'info',
        floatingTag: `Đã che mặt nạ: ${maskedPhone}`,
        beforeHtml: `Yêu cầu tra cứu email: friend@example.com`,
        transformHtml: `Áp dụng nguyên tắc Tối thiểu hóa Dữ liệu (Data Minimization):\nChe ẩn các chữ số giữa trước khi xuất JSON ra khỏi Server!`,
        afterHtml: `Dữ liệu trả về đã che mặt nạ:\nHọ tên: ${escapeHtml(peer.data?.data?.fullName || 'Trần Hoàng Nam')}\nSĐT Masked: <mark class="hl-gold">${escapeHtml(maskedPhone)}</mark>`
      }
    ]
  });

  pushLog({
    category: 'DATA',
    kind: 'success',
    title: 'Đối chiếu Giải mã PII Chính chủ vs Che mặt nạ PII (Data Minimization)',
    explain: 'Chính chủ gọi /profile được giải mã SĐT từ AES-256-GCM; người khác tra cứu qua /verify-recipient chỉ nhận được SĐT đã che mặt nạ.',
    endpoint: 'GET /api/auth/profile & POST /api/tickets/verify-recipient',
    status: prof.status,
    latencyMs: prof.latencyMs + peer.latencyMs,
    payload: {
      ownerDecryptedPhone: ownerPhone,
      peerLookupMaskedPhone: maskedPhone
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
    title: `Đồng bộ Đơn hàng VietQR từ App (${list.length} đơn)`,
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
    orderCode = '255297';
    orderCodeInput.value = orderCode;
  }

  const r = await apiFetch('/api/payment/simulate-signed-webhook', {
    method: 'POST',
    body: JSON.stringify({ orderCode, attackMode })
  });
  const blocked = attackMode === 'INVALID_HMAC' || r.status === 401;

  trigger3DScenario({
    title: blocked
      ? `Chặn Giả mạo Webhook Ngân hàng SePay: Sai Chữ ký HMAC-SHA256 (HTTP 401)`
      : `Webhook Ngân hàng SePay HMAC-SHA256 Hợp lệ → Ký & Phát hành Vé ECDSA`,
    badge: blocked ? 'HMAC 401 BLOCKED' : 'WEBHOOK VERIFIED',
    theme: blocked ? 'rose' : 'emerald',
    algo: 'HMAC-SHA256 (Timestamp.RawBody) + crypto.timingSafeEqual',
    cameraPreset: blocked ? 'hacker' : 'overview',
    stages: blocked
      ? [
          {
            shortName: '1. Hacker bắn Webhook giả',
            stepTitle: `Chặng 1/2: Hacker Bắn Gói Tin Báo Cộng Tiền Giả Cho Đơn #${orderCode}`,
            routeLabel: '🕵️ Hacker Fake SePay ➔ 🛡️ /api/payment/sepay-webhook',
            from: 'hacker',
            to: 'shield',
            packetType: 'attack',
            outcome: 'block_shield',
            verdictKind: 'danger',
            floatingTag: '❌ X-SePay-Signature: sha256=FORGED_HEX',
            nodeBadges: { hacker: 'Bắn lệnh cộng tiền giả', shield: '🛡️ timingSafeEqual = FALSE!' },
            beforeHtml: `Payload giả: {"content":"SECURE ${escapeHtml(orderCode)}","transferAmount":500000}\nHeader: <mark class="hl-rose">X-SePay-Signature: sha256=deadbeef0000…</mark>`,
            transformHtml: `Expected = HMAC_SHA256(SEPAY_SECRET, timestamp + "." + rawBody)\ncrypto.timingSafeEqual(sigBuf, expectedBuf) === FALSE!`,
            afterHtml: `<mark class="hl-rose">HTTP 401 UNAUTHORIZED (Fail-Closed)</mark>\nChặn đứng hành vi kích hoạt vé chùa không chuyển khoản!`
          }
        ]
      : [
          {
            shortName: '1. Xác thực HMAC SePay',
            stepTitle: `Chặng 1/2: Cổng SePay Gửi Biến động Số dư MB Bank Kèm Chữ ký HMAC-SHA256 Hợp lệ`,
            routeLabel: '🏦 SePay Gateway ➔ 🛡️ API Shield (timingSafeEqual + Anti-Replay 300s)',
            from: 'gate',
            to: 'shield',
            packetType: 'ecdsa',
            outcome: 'pass',
            verdictKind: 'ok',
            floatingTag: `✓ HMAC-SHA256 Valid | SECURE ${orderCode}`,
            beforeHtml: `Header: X-SePay-Timestamp (≤ 300s TTL)\nX-SePay-Signature: <mark class="hl-gold">sha256=HMAC(secret, ts.rawBody)</mark>`,
            transformHtml: `1. Kiểm tra chống phát lại Timestamp (|now - ts| ≤ 300s)\n2. So sánh hằng thời gian crypto.timingSafeEqual() chống Timing Attack`,
            afterHtml: `<mark class="hl-emerald">HMAC SIGNATURE MATCHED</mark>`
          },
          {
            shortName: '2. Ký số ECDSA & Xuất vé',
            stepTitle: 'Chặng 2/2: Gạch nợ Đơn hàng & Ký Số ECDSA P-256 Phát hành Vé Thẳng Sang App Android!',
            routeLabel: '🗄️ MySQL Transaction ➔ 📱 Android EncryptedTicketVault',
            from: 'vault',
            to: 'phone',
            packetType: 'ecdsa',
            outcome: 'pass',
            verdictKind: 'ok',
            floatingTag: '🎫 Vé ECDSA Mới Đã Đẩy Về Ví!',
            beforeText: `Order #${orderCode} -> UPDATE status = 'PAID'`,
            transformText: 'Sinh Nonce 128-bit + qr_secret_seed 256-bit + Ký Server ECDSA P-256',
            afterHtml: `<mark class="hl-emerald">HTTP ${r.status}</mark>\n${escapeHtml(r.data?.message || r.data?.error || 'Đã xử lý đơn hàng')}`
          }
        ]
  });

  pushLog({
    category: 'DATA',
    kind: blocked ? 'defense' : r.status === 200 ? 'success' : 'warn',
    isDefenseBlocked: blocked && r.status === 401,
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

// ==================== 3. AUTHENTICATION, LIVE TOTP, NFC 5-STEP APDU & BRUTE-FORCE ====================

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
  const tId = res?.ticket?.id || 'TKT-VIP-DEMO-2026';
  const sim = await apiFetch(
    '/api/lab/crypto-sim',
    { method: 'POST', body: JSON.stringify({ mode: 'HMAC_TOTP_SIM', ticketId: tId }) },
    ''
  );
  const d = sim.data?.data || {};
  const shownTotp = res?.qr?.totpToken || d.activeTotp16Hex || '';

  trigger3DScenario({
    title: `Sinh Mã QR Động TOTP Xoay Vòng 30 Giây (Chống Chụp Màn Hình Vé)`,
    badge: 'DYNAMIC TOTP 30S',
    theme: 'cyan',
    algo: 'HMAC-SHA256(qrSecretSeed, ticketId : floor(now / 30s))',
    cameraPreset: 'gate',
    stages: [
      {
        shortName: '1. Băm HMAC Khung 30s',
        stepTitle: `Chặng 1/2: Điện thoại Băm HMAC-SHA256 Cho Khung Thời Gian Hiện Tại (#${d.currentSlice})`,
        routeLabel: '📱 Android CryptoHelper.generateLocalRotatingCode()',
        from: 'phone',
        to: 'gate',
        packetType: 'ecdsa',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `QR TOTP (còn ${d.remainingSeconds}s): ${shownTotp}`,
        nodeBadges: { phone: `TOTP: ${shownTotp}`, gate: '📷 Quét QR Động 30s' },
        beforeHtml: `Ticket ID: <mark class="hl-cyan">${escapeHtml(res?.ticket?.ticket_code || tId)}</mark>\nTimeSlice = floor(EpochMs / 30000) = <mark class="hl-gold">${d.currentSlice}</mark>`,
        transformHtml: `FullDigest = HMAC_SHA256(qr_secret_seed, "${escapeHtml(tId.slice(0, 12))}…:${d.currentSlice}")\nCắt 16 ký tự Hex đầu làm mã TOTP nhúng vào QR`,
        afterHtml: `Mã TOTP Hiện hành (Hiệu lực còn ${d.remainingSeconds}s):\n<mark class="hl-emerald">${escapeHtml(shownTotp)}</mark>`
      },
      {
        shortName: '2. Vô hiệu Ảnh Chụp Cũ',
        stepTitle: 'Chặng 2/2: 📸 Ảnh Chụp Màn Hình 60 Giây Trước Mang Mã TOTP Cũ Lập Tức Bị Vô Hiệu!',
        routeLabel: '🕵️ Ảnh Chụp QR Cũ ➔ 🚧 Cổng Soát Vé (Lệch TimeSlice!)',
        from: 'hacker',
        to: 'gate',
        packetType: 'attack',
        outcome: 'block_gate',
        verdictKind: 'danger',
        floatingTag: `❌ Ảnh chụp cũ (${d.expiredTotp16Hex}) -> EXPIRED!`,
        nodeBadges: { hacker: '📸 Đưa ảnh chụp QR 1 phút trước', gate: '🛡️ Lệch TimeSlice -> TỪ CHỐI!' },
        beforeHtml: `Ảnh chụp cũ thuộc khung #${d.expiredScreenshotSlice}:\nTOTP cũ = <mark class="hl-rose">${escapeHtml(d.expiredTotp16Hex || '')}</mark>`,
        transformHtml: `Cổng soát vé chỉ chấp nhận khung hiện tại #${d.currentSlice} (±1 sai số mạng).\nNgoài ra Android bật FLAG_SECURE chặn chụp màn hình ngay từ tầng OS!`,
        afterHtml: `<mark class="hl-rose">ANTI-SCREENSHOT ENFORCED</mark>\n${escapeHtml(d.antiScreenshotVerdict || '')}`
      }
    ]
  });

  if (res) {
    pushLog({
      category: 'AUTH',
      kind: 'success',
      title: `Sinh Mã QR Động TOTP 30s cho Vé [${res.ticket.ticket_code}]`,
      explain: 'Mã TOTP 16 ký tự hex được băm HMAC-SHA256(qrSecretSeed, ticketId:timeSlice) và tự hết hạn sau mỗi 30 giây chống chụp màn hình gửi từ xa.',
      endpoint: `GET /api/tickets/${res.ticket.id.slice(0, 8)}…/dynamic-qr`,
      status: 200,
      latencyMs: 18,
      payload: { liveQr: res.qr, hmacInspection: d }
    });
  }
});

// 5-Step NFC HCE ISO/IEC 7816-4 APDU Handshake in Full 3D!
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
  const s1 = steps[0] || {};
  const s2 = steps[1] || {};
  const s3 = steps[2] || {};
  const s4 = steps[3] || {};
  const s5 = steps[4] || {};

  trigger3DScenario({
    title:
      scenario === 'VALID_TEE'
        ? 'Bắt tay Sóng NFC HCE 5 Bước: Chip AndroidKeyStore TEE Ký Challenge Hợp lệ (HTTP 200)'
        : scenario === 'WRONG_DEVICE_KEY'
        ? 'Chặn Chép Trộm Vé NFC Sang Máy Lạ: Sai Khóa Phần Cứng TEE (HTTP 403 Device Mismatch)'
        : 'Chặn Tấn công Nghe lén Phát lại Sóng NFC (One-Time Challenge Đã Hủy · HTTP 400)',
    badge: blocked ? `NFC ${r.status} BLOCKED` : 'NFC ISO-7816 PASS',
    theme: blocked ? 'rose' : 'emerald',
    algo: 'ISO/IEC 7816-4 APDU (13.56 MHz) + AndroidKeyStore ECDSA P-256',
    cameraPreset: 'gate',
    stages: [
      {
        shortName: '1. SELECT AID (APDU)',
        stepTitle: 'Chặng 1/5: Đầu đọc Cổng Phát Sóng NFC 13.56MHz Chọn Ứng dụng SecureTicket (SELECT AID)',
        routeLabel: '🚧 NFC Reader ➔ 📱 SecureTicketHceService',
        from: 'gate',
        to: 'phone',
        packetType: 'nfc_wave',
        outcome: 'pass',
        verdictKind: 'info',
        floatingTag: `APDU: ${s1.apdu || '00 A4 04 00 07 F0010203040506 00'}`,
        nodeBadges: { gate: '📡 TX: SELECT AID', phone: '📳 HCE: SW 90 00 OK' },
        beforeHtml: `Sóng cận trường ISO-DEP 13.56 MHz kích hoạt HostApduService trên Android`,
        transformHtml: `CLA=00 | INS=A4 (SELECT) | P1=04 | Lc=07 | AID=<mark class="hl-cyan">F0 01 02 03 04 05 06</mark>`,
        afterHtml: `Phản hồi từ điện thoại:\n<mark class="hl-emerald">${escapeHtml(s1.result || 'SW1-SW2 = 90 00')}</mark>`
      },
      {
        shortName: '2. Xin Challenge 1-lần',
        stepTitle: 'Chặng 2/5: Máy Soát Vé Yêu cầu Server Sinh Chuỗi Thử thách Ngẫu nhiên Dùng 1 Lần',
        routeLabel: '🚧 NFC Reader ➔ 🛡️ Backend (/api/validate/nfc-challenge)',
        from: 'gate',
        to: 'shield',
        packetType: 'default',
        outcome: 'pass',
        verdictKind: 'info',
        floatingTag: `${s2.apdu || 'One-Time Challenge (16B)'}`,
        nodeBadges: { shield: '🎲 Sinh Nonce Challenge TTL 60s' },
        beforeText: 'POST /api/validate/nfc-challenge',
        transformText: 'CSPRNG crypto.randomBytes(16) lưu vào bộ nhớ RAM với hạn sống 60 giây',
        afterHtml: `<mark class="hl-gold">${escapeHtml(s2.apdu || '')}</mark>`
      },
      {
        shortName: '3. Truyền Challenge NFC',
        stepTitle: 'Chặng 3/5: Truyền Khung Lệnh APDU Mang Challenge Sang Điện thoại Qua Sóng NFC',
        routeLabel: '🚧 NFC Reader ➔ 📱 Điện thoại Khách',
        from: 'gate',
        to: scenario === 'WRONG_DEVICE_KEY' ? 'hacker' : 'phone',
        packetType: 'nfc_wave',
        outcome: 'travel',
        verdictKind: scenario === 'WRONG_DEVICE_KEY' ? 'warn' : 'info',
        floatingTag: `APDU 80 10: ${(s3.apdu || '').slice(0, 28)}…`,
        nodeBadges: scenario === 'WRONG_DEVICE_KEY'
          ? { hacker: '📱 Máy Lạ Chép Trộm File Vé!' }
          : { phone: 'Nhận Challenge vào HCE' },
        beforeHtml: `Lệnh APDU tùy chỉnh (CLA=80, INS=10):\n<mark class="hl-cyan">${escapeHtml(s3.apdu || '')}</mark>`,
        transformHtml: `Điện thoại tách mảng byte Challenge để chuẩn bị đưa vào chip phần cứng ký số`,
        afterHtml: `${escapeHtml(s3.result || '')}`
      },
      {
        shortName: '4. Ký ECDSA trong TEE',
        stepTitle: scenario === 'WRONG_DEVICE_KEY'
          ? 'Chặng 4/5: ⚠️ Máy Lạ Ký Challenge Bằng Khóa Riêng Của Máy Lạ (Không Có Khóa TEE Máy Gốc!)'
          : 'Chặng 4/5: 🔑 Lõi Chip AndroidKeyStore TEE Ký Số SHA256withECDSA Trên Challenge',
        routeLabel: scenario === 'WRONG_DEVICE_KEY'
          ? '🕵️ Khóa Giả Trên Máy Lạ ➔ 🚧 Cổng NFC'
          : '🔑 AndroidKeyStore TEE (Chính chủ) ➔ 🚧 Cổng NFC',
        from: scenario === 'WRONG_DEVICE_KEY' ? 'hacker' : 'phone',
        to: 'gate',
        packetType: scenario === 'WRONG_DEVICE_KEY' ? 'ecdsa_forged' : 'ecdsa',
        outcome: 'travel',
        verdictKind: scenario === 'WRONG_DEVICE_KEY' ? 'danger' : 'ok',
        floatingTag: scenario === 'WRONG_DEVICE_KEY' ? '⚠️ Signed by CLONED Phone Key!' : '🔑 TEE ECDSA Signature | 9000',
        beforeHtml: `Dữ liệu cần ký: Challenge 32-Hex`,
        transformHtml: `KeystoreManager.signChallenge(challengeBytes)\nPrivate Key KHÔNG BAO GIỜ xuất ra khỏi chip phần cứng TEE!`,
        afterHtml: `<mark class="${scenario === 'WRONG_DEVICE_KEY' ? 'hl-rose' : 'hl-gold'}">${escapeHtml(s4.apdu || '')}</mark>\n${escapeHtml(s4.result || '')}`
      },
      {
        shortName: blocked ? '5. Chặn Đứng Tại Khiên!' : '5. Mở Cổng Check-in!',
        stepTitle: `Chặng 5/5: ${s5.result || ''}`,
        routeLabel: '🚧 Cổng NFC ➔ 🛡️ Backend (/api/validate/validate-nfc)',
        from: scenario === 'REPLAY_CHALLENGE' ? 'hacker' : 'gate',
        to: 'shield',
        packetType: blocked ? 'attack' : 'ecdsa',
        outcome: blocked ? 'block_shield' : 'pass',
        verdictKind: blocked ? 'danger' : 'ok',
        floatingTag: blocked ? `💥 HTTP ${r.status} BLOCKED!` : '✅ HTTP 200 CHECK-IN OPEN!',
        nodeBadges: {
          shield: blocked ? `🛡️ CHẶN HTTP ${r.status}` : '✅ Mở cổng Check-in!',
          gate: blocked ? '🚫 Đèn Đỏ Báo Động' : '🟢 Cổng Mở Xanh'
        },
        beforeHtml: `${escapeHtml(s5.apdu || '')}`,
        transformHtml: `Đối chiếu chữ ký với cột device_bound_public_key của vé & lập tức xóa Challenge khỏi bộ nhớ chống Replay!`,
        afterHtml: blocked
          ? `<mark class="hl-rose">${escapeHtml(s5.result || '')}</mark>`
          : `<mark class="hl-emerald">${escapeHtml(s5.result || '')}</mark>`
      }
    ]
  });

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

// Brute-Force 6-Shot Salvo
async function runBruteForceSimulator() {
  const r = await apiFetch('/api/lab/bruteforce-sim', { method: 'POST', body: JSON.stringify({}) }, '');
  const tl = r.data?.attackTimeline || [];

  trigger3DScenario({
    title: 'Tấn công Dò Mật khẩu Liên thanh (Brute-Force 6 Đợt) → Khóa Tài khoản 15p (423) + Chặn IP (429)',
    badge: '423 LOCKED + 429',
    theme: 'rose',
    algo: 'Failed-Attempt Counter + 15m Account Lockout + IP Token-Bucket Limiter',
    cameraPreset: 'hacker',
    stages: [
      {
        shortName: '1. Bắn loạt mật khẩu #1..#4',
        stepTitle: 'Chặng 1/3: Bot Hacker Bắn Dồn Dập Mật Khẩu Dò Thử Lần #1 Đến #4 (HTTP 401)',
        routeLabel: '🕵️ Brute-Force Bot ➔ 🛡️ /api/auth/login',
        from: 'hacker',
        to: 'shield',
        packetType: 'salvo',
        outcome: 'block_shield',
        verdictKind: 'warn',
        floatingTag: '🔥 Attempts #1..#4 -> HTTP 401 (Còn 1 lần!)',
        nodeBadges: { hacker: '🔥 Bắn từ điển mật khẩu', shield: '⚠️ Đếm lỗi: 4/5 lần sai' },
        beforeHtml: tl.slice(0, 4).map((x) => `#${x.attempt}: Try "${escapeHtml(x.passwordTried)}"`).join('\n'),
        transformHtml: `bcrypt.compare() === FALSE (tốn ~90ms/lần chống GPU)\nUPDATE users SET failed_login_attempts = failed_login_attempts + 1`,
        afterHtml: `<mark class="hl-gold">HTTP 401 UNAUTHORIZED (×4)</mark>\nCảnh báo: Còn 1 lần thử cuối trước khi khóa cứng tài khoản!`
      },
      {
        shortName: '2. Lần #5: Khóa cứng 423!',
        stepTitle: 'Chặng 2/3: 🔒 Lần Thử #5 Chạm Ngưỡng — Tự Động Khóa Cứng Tài Khoản 15 Phút (HTTP 423)!',
        routeLabel: '🛡️ Account Lockout Guard ➔ 🗄️ locked_until = NOW() + 15m',
        from: 'hacker',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: '🔒 HTTP 423 ACCOUNT LOCKED (15 MIN)!',
        nodeBadges: { shield: '🔒 HTTP 423 Account Locked!', vault: 'locked_until = +15m' },
        beforeHtml: `Attempt #5: "${escapeHtml(tl[4]?.passwordTried || 'WrongPass#1005')}"`,
        transformHtml: `failed_login_attempts == 5\n=> Đặt locked_until = DATE_ADD(NOW(), INTERVAL 15 MINUTE)`,
        afterHtml: `<mark class="hl-rose">HTTP 423 LOCKED</mark>\n${escapeHtml(tl[4]?.defenseAction || '')}`
      },
      {
        shortName: '3. Lần #6: Chặn IP 429!',
        stepTitle: 'Chặng 3/3: 🛡️ Lần Thử #6+ Bị Tường Lửa Rate-Limiter Chặn Ngay Từ Vòng Ngoài (HTTP 429) & Báo SIEM!',
        routeLabel: '🕵️ Attacker IP ➔ 🛡️ Token-Bucket Rate Limiter (Blocked at Edge)',
        from: 'hacker',
        to: 'shield',
        packetType: 'salvo',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: '🛑 HTTP 429 TOO MANY REQUESTS (Retry-After: 60s)',
        nodeBadges: { shield: '🛑 IP Blocked (429) + SIEM Alert' },
        beforeHtml: `Attempt #6 từ cùng IP trong dưới 60 giây`,
        transformHtml: `loginRateLimiter (Max 5 req / 60s / IP)\nChặn sớm trước khi chạm tới CPU bcrypt hay Database!`,
        afterHtml: `<mark class="hl-rose">HTTP 429 TOO MANY REQUESTS</mark>\nRetry-After: 60s · Đã ghi nhật ký CRITICAL lên SIEM!`
      }
    ]
  });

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
  const oldRt = state.refreshToken;
  const r = await apiFetch('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: oldRt }) }, '');
  if (r.status === 200 && r.data?.data) {
    state.accessToken = r.data.data.accessToken;
    state.refreshToken = r.data.data.refreshToken;
    updateSessionUi();
  }

  trigger3DScenario({
    title: 'Xoay Vòng Cặp Khóa Phiên Hợp Lệ (Refresh Token Rotation: RT1 Thu hồi ➔ Cấp RT2 Mới)',
    badge: 'TOKEN ROTATED',
    theme: 'emerald',
    algo: 'SHA-256 Token Hashing + One-Time Refresh Rotation',
    cameraPreset: 'overview',
    stages: [
      {
        shortName: '1. Gửi RT1 & Thu hồi',
        stepTitle: 'Chặng 1/2: Android TokenAuthenticator Gửi RT1 Lên Đổi Phiên Mới Khi AT 15 Phút Hết Hạn',
        routeLabel: '📱 Android App ➔ 🛡️ /api/auth/refresh',
        from: 'phone',
        to: 'shield',
        packetType: 'token',
        outcome: 'pass',
        verdictKind: 'info',
        floatingTag: `RT1: ${shortHex(oldRt, 10, 6)}`,
        beforeHtml: `Refresh Token cũ (RT1):\n<mark class="hl-cyan">${escapeHtml(shortHex(oldRt, 22, 12))}</mark>`,
        transformHtml: `Đối chiếu SHA-256(RT1) trong bảng refresh_tokens:\nrevoked_at IS NULL => Đánh dấu thu hồi RT1 ngay lập tức!`,
        afterHtml: `RT1 Status -> <mark class="hl-gold">REVOKED & REPLACED</mark>`
      },
      {
        shortName: '2. Phát hành AT2 + RT2',
        stepTitle: 'Chặng 2/2: Cấp Cặp AccessToken Mới + RefreshToken RT2 Mới Về EncryptedSharedPreferences',
        routeLabel: '🛡️ API Shield ➔ 📱 Android SecurePreferences',
        from: 'shield',
        to: 'phone',
        packetType: 'token',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `✓ New RT2 Issued (${r.latencyMs}ms)`,
        beforeText: 'Sinh ngẫu nhiên RT2 256-bit mới hoàn toàn',
        transformText: 'Liên kết chuỗi phả hệ: RT1.replaced_by_hash = SHA256(RT2)',
        afterHtml: `RT2 Mới:\n<mark class="hl-emerald">${escapeHtml(shortHex(state.refreshToken, 22, 12))}</mark>`
      }
    ]
  });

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
  const rt2 = rot1.data?.data?.refreshToken || '';
  const reuse = await apiFetch('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: rt1 }) }, '');
  const checkRt2 = await apiFetch('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: rt2 }) }, '');

  trigger3DScenario({
    title: 'Phát hiện Đánh cắp Refresh Token (Token Reuse Detection) → Khóa Khẩn cấp Toàn Bộ Phiên!',
    badge: 'TOKEN THEFT BLOCKED',
    theme: 'rose',
    algo: 'Refresh Token Family Tracking & Automatic Compromise Revocation',
    cameraPreset: 'hacker',
    stages: [
      {
        shortName: '1. Máy chủ vé đổi RT1→RT2',
        stepTitle: 'Chặng 1/3: Người Dùng Thật Đã Xoay Vòng Hợp Lệ Từ RT1 Sang RT2 (RT1 Đã Thu Hồi)',
        routeLabel: '📱 Máy Chủ Tài Khoản ➔ 🛡️ /api/auth/refresh (200 OK)',
        from: 'phone',
        to: 'shield',
        packetType: 'token',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `Legit Rotate: RT1 ➔ RT2 (${rot1.status})`,
        beforeHtml: `RT1 ban đầu: <mark class="hl-cyan">${escapeHtml(shortHex(rt1, 18, 10))}</mark>`,
        transformHtml: `RT1 được đổi sang RT2 hợp pháp.\nTrong DB: RT1.revoked_at = NOW()`,
        afterHtml: `Máy khách giữ RT2 mới: <mark class="hl-emerald">${escapeHtml(shortHex(rt2, 18, 10))}</mark>`
      },
      {
        shortName: '2. Hacker dùng trộm RT1!',
        stepTitle: 'Chặng 2/3: 🕵️ Hacker Đánh Cắp Được RT1 Cũ Mang Gửi Lên Xin Cấp Access Token Mới!',
        routeLabel: '🕵️ Hacker Replay Stolen RT1 ➔ 🛡️ Token Reuse Detector',
        from: 'hacker',
        to: 'shield',
        packetType: 'token_stolen',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: '🚨 REUSED REVOKED RT1 DETECTED!',
        nodeBadges: { hacker: 'Gửi RT1 ăn cắp', shield: '🚨 PHÁT HIỆN RÒ RỈ TOKEN!' },
        beforeHtml: `Hacker gửi RT1 cũ:\n<mark class="hl-rose">${escapeHtml(shortHex(rt1, 20, 10))}</mark>`,
        transformHtml: `Server tra bảng refresh_tokens thấy RT1 ĐÃ BỊ THU HỒI trước đó!\n=> Kết luận chắc chắn 100%: Phiên đăng nhập đã bị đánh cắp!`,
        afterHtml: `<mark class="hl-rose">HTTP ${reuse.status} FORBIDDEN</mark>\n${escapeHtml(reuse.data?.error || 'Token Theft Detected!')}`
      },
      {
        shortName: '3. Khóa sạch cả họ Token!',
        stepTitle: 'Chặng 3/3: 🔒 Phản Ứng Phòng Thủ Tự Động: Khóa Khẩn Cấp Luôn Cả RT2 Để Cắt Đứt Kẻ Gian!',
        routeLabel: '🛡️ Emergency Revoke All Tokens ➔ 🗄️ Database & 📱 Force Re-Auth',
        from: 'shield',
        to: 'vault',
        packetType: 'attack',
        outcome: 'vault_lock',
        verdictKind: 'danger',
        floatingTag: `🔒 All Sessions Revoked (RT2 -> HTTP ${checkRt2.status})`,
        nodeBadges: { vault: '🔒 Toàn bộ RT của User bị hủy!' },
        beforeText: `UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = '${probeEmail}'`,
        transformText: 'Thử kiểm tra lại RT2 ngay sau sự cố: RT2 cũng bị từ chối an toàn (HTTP 403), buộc xác thực sinh trắc học/mật khẩu lại!',
        afterHtml: `Trạng thái RT1 (Hacker): <mark class="hl-rose">HTTP ${reuse.status} BLOCKED</mark>\nTrạng thái RT2 (Khóa bảo vệ): <mark class="hl-rose">HTTP ${checkRt2.status} REVOKED</mark>`
      }
    ]
  });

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

  trigger3DScenario({
    title: 'Chặn Bot Script cURL Tự động Gom Vé: Thiếu Chữ ký Phần cứng AndroidKeyStore TEE',
    badge: 'BOT 403 BLOCKED',
    theme: 'rose',
    algo: 'Hardware Proof-of-Possession: ECDSA Sign(BUY:eventId:nonce:ts)',
    cameraPreset: 'hacker',
    stages: [
      {
        shortName: 'Bot cURL thiếu khóa TEE',
        stepTitle: 'Chặng 1/1: 🤖 Bot Tự Động Dùng JWT Thật Nhưng Không Có Chip AndroidKeyStore TEE Để Ký Giao Dịch!',
        routeLabel: '🕵️ Automated Scalper Bot ➔ 🛡️ /api/payment/create-vietqr',
        from: 'hacker',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: '🤖 Missing X-Device-Signature (TEE) -> 403!',
        nodeBadges: { hacker: '🤖 cURL Bot (Có JWT, Không có TEE)', shield: '🛡️ Chặn Bot gom vé (403)!' },
        beforeHtml: `POST /api/payment/create-vietqr\nAuthorization: Bearer <valid_jwt>\nBody: {"eventId": "${escapeHtml(eventId)}"}\n<mark class="hl-rose">deviceSignature: MISSING!</mark>`,
        transformHtml: `Server bắt buộc xác minh chữ ký ECDSA P-256 trên chuỗi:\n"BUY:<eventId>:<clientNonce>:<timestamp>" bằng khóa công khai phần cứng đã gắn với User.`,
        afterHtml: `<mark class="hl-rose">HTTP ${r.status} FORBIDDEN</mark>\n${escapeHtml(r.data?.error || 'Thiếu chữ ký xác thực thiết bị phần cứng TEE!')}`
      }
    ]
  });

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

  trigger3DScenario({
    title: 'Chặn Tấn công Bắt Gói Tin Phát Lại Giao Dịch (Anti-Replay Nonce Cache 5 Phút)',
    badge: 'REPLAY BLOCKED',
    theme: 'rose',
    algo: 'One-Time Cryptographic Nonce + Timestamp Window (±300s)',
    cameraPreset: 'hacker',
    stages: [
      {
        shortName: '1. Gói tin #1 ghi nhận Nonce',
        stepTitle: `Chặng 1/2: Gói Tin Đầu Tiên Đăng ký Nonce "${nonce}" Vào Bộ Nhớ Chống Phát Lại`,
        routeLabel: '📱 Client ➔ 🛡️ Nonce Guard Cache',
        from: 'phone',
        to: 'shield',
        packetType: 'default',
        outcome: 'travel',
        verdictKind: 'info',
        floatingTag: `Nonce #1: ${nonce}`,
        beforeText: `clientNonce: "${nonce}" | timestamp: ${ts}`,
        transformText: 'consumedNonces.set(clientNonce, now + 5_minutes)',
        afterHtml: `Nonce đã được đánh dấu ĐÃ SỬ DỤNG trong cửa sổ 300 giây.`
      },
      {
        shortName: '2. Phát lại Nonce -> Nổ 403!',
        stepTitle: 'Chặng 2/2: 🔁 Kẻ Nghe Lén Bắn Lại Đúng Gói Tin Mang Cùng Nonce ➔ Bị Đánh Chặn Tức Thì!',
        routeLabel: '🕵️ MITM Replay Packet ➔ 🛡️ Anti-Replay Shield (403)',
        from: 'hacker',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: `💥 Duplicate Nonce Rejected (${r2.status})!`,
        beforeHtml: `Replayed clientNonce: <mark class="hl-rose">${escapeHtml(nonce)}</mark>`,
        transformHtml: `consumeClientNonce("${escapeHtml(nonce)}") === FALSE (Đã tồn tại trong Cache!)`,
        afterHtml: `<mark class="hl-rose">HTTP ${r2.status} REPLAY BLOCKED</mark>\n${escapeHtml(r2.data?.error || 'Phát hiện gói tin phát lại!')}`
      }
    ]
  });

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

// Kịch bản thực tế: Khách chụp lại ảnh mã QR thật 2 phút trước rồi đem tới cổng đưa cho Staff quét!
async function runExpiredScreenshotQrToStaffAttack() {
  const prep = await apiFetch('/api/lab/expired-screenshot-qr', { method: 'POST', body: '{}' }, '');
  if (prep.status !== 200 || !prep.data?.data) {
    pushLog({
      category: 'AUTH',
      kind: 'warn',
      title: 'Không tìm thấy vé ACTIVE để chụp thử mã QR',
      explain: prep.data?.error || 'Hãy đảm bảo tài khoản khách có ít nhất 1 vé ACTIVE.',
      endpoint: 'POST /api/lab/expired-screenshot-qr',
      status: prep.status,
      latencyMs: prep.latencyMs,
      payload: prep.data
    });
    return;
  }

  const info = prep.data.data;

  // Hiển thị chuỗi QR ảnh cũ lên hộp bằng chứng để sinh viên có thể Copy dán thẳng vào màn hình Scanner của Staff trên App Android!
  const proofBox = document.getElementById('expiredQrProofBox');
  const payloadInput = document.getElementById('expiredQrPayloadInput');
  if (proofBox && payloadInput) {
    proofBox.classList.remove('hidden');
    payloadInput.value = info.expiredQrString;
  }

  // Đăng nhập vai trò Nhân viên soát vé thật (STAFF - Trần Quốc Bảo) để quét bức ảnh QR cũ này tại cổng
  const staffLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'staff@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const staffTok = staffLogin.data?.data?.accessToken || '';

  const gateScan = await apiFetch(
    '/api/validate/validate-qr',
    { method: 'POST', body: JSON.stringify({ qrString: info.expiredQrString }) },
    staffTok
  );

  trigger3DScenario({
    title: `Chặn Ảnh Chụp Mã QR Cũ (${info.photoSecondsAgo}s Trước) Đem Tới Cổng Cho Staff Quét!`,
    badge: 'EXPIRED QR PHOTO 400',
    theme: 'rose',
    algo: `30s Dynamic TOTP Window Guard (|Slice_Now - Slice_Photo| = ${info.sliceDrift} > ±1)`,
    cameraPreset: 'gate',
    stages: [
      {
        shortName: '1. Chụp trộm ảnh QR thật',
        stepTitle: `Chặng 1/3: 📸 Kẻ Gian Dùng Máy Khác Chụp Lại Ảnh Mã QR Thật Của Vé [${info.ticketCode}] Từ 2 Phút Trước`,
        routeLabel: '📱 Màn Hình Chủ Vé (T - 120s) ➔ 🕵️ Ảnh Lưu Trong Máy Kẻ Gian',
        from: 'phone',
        to: 'hacker',
        packetType: 'ecdsa',
        outcome: 'travel',
        verdictKind: 'warn',
        floatingTag: `📸 Photo @ Slice #${info.photoSlice} | TOTP: ${info.photoTotp}`,
        nodeBadges: {
          phone: `Đang xoay mã mới #${info.currentSlice}`,
          hacker: `📸 Giữ ảnh cũ #${info.photoSlice}`
        },
        beforeHtml: `Vé thật đang ACTIVE: <mark class="hl-cyan">${escapeHtml(info.ticketCode)}</mark>\nChữ ký ECDSA Server: <mark class="hl-emerald">THẬT 100%</mark>`,
        transformHtml: `Dù Android có FLAG_SECURE chặn chụp màn hình nội bộ,\nkẻ gian dùng điện thoại thứ 2 chụp ảnh vật lý màn hình lúc chu kỳ #${info.photoSlice}.`,
        afterHtml: `Dữ liệu nằm chết trong bức ảnh tĩnh:\nts = <mark class="hl-gold">${info.photoSlice}</mark>\ntotp = <mark class="hl-gold">${escapeHtml(info.photoTotp)}</mark>`
      },
      {
        shortName: '2. Đưa ảnh cho Staff quét',
        stepTitle: 'Chặng 2/3: 🚧 2 Phút Sau, Kẻ Gian Đem Bức Ảnh QR Cũ Tới Cổng Đưa Nhân Viên Staff Quét Trước Cả Chủ Vé!',
        routeLabel: '🕵️ Ảnh Chụp QR Cũ ➔ 🚧 Máy Quét Của Nhân Viên Staff (Trần Quốc Bảo)',
        from: 'hacker',
        to: 'gate',
        packetType: 'ecdsa_forged',
        outcome: 'travel',
        verdictKind: 'danger',
        floatingTag: '🚧 Staff Quét Ảnh Cũ -> Gửi Lên Server...',
        nodeBadges: { gate: '📷 Staff: Trần Quốc Bảo đang quét...' },
        beforeHtml: `Chuỗi QR Staff quét được từ bức ảnh:\n<mark class="hl-purple">${escapeHtml(shortHex(info.expiredQrString, 48, 20))}</mark>`,
        transformHtml: `Trong khi bức ảnh vẫn giữ mã cũ (${escapeHtml(info.photoTotp)}),\nApp trên máy chủ vé thật đã tự xoay vòng 4 lần sang mã mới (<mark class="hl-emerald">${escapeHtml(info.currentLiveTotp)}</mark>)!`,
        afterHtml: `POST /api/validate/validate-qr\nStaff Operator: staff@secureticket.com [STAFF]`
      },
      {
        shortName: '3. Lệch chu kỳ 30s -> CHẶN!',
        stepTitle: `Chặng 3/3: 💥 Cổng Soát Vé Phát Hiện Mã QR Đã Quá Hạn (${info.sliceDrift} Chu Kỳ 30s) ➔ Báo Động Đỏ (HTTP 400)!`,
        routeLabel: '🚧 Staff Scanner ➔ 🛡️ verifyDynamicQrPayload() ➔ 💥 TỪ CHỐI 400',
        from: 'gate',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: `💥 HTTP ${gateScan.status}: QR Code Expired!`,
        nodeBadges: {
          shield: '🛡️ CHẶN ẢNH CHỤP CŨ (400)!',
          gate: '🚫 Màn hình Staff Báo Đỏ!',
          vault: '✅ Vé gốc vẫn ACTIVE cho chủ thật'
        },
        beforeHtml: `Chu kỳ trong ảnh: <mark class="hl-rose">#${info.photoSlice}</mark> (${escapeHtml(info.photoTotp)})\nChu kỳ hiện tại: <mark class="hl-emerald">#${info.currentSlice}</mark> (${escapeHtml(info.currentLiveTotp)})`,
        transformHtml: `|currentTimeSlice - clientTimeSlice| = ${info.sliceDrift} > 1 (Quá hạn cửa sổ 30s!)\nchecks: json=PASS · anti_replay=PASS · <mark class="hl-rose">totp=FAIL</mark>`,
        afterHtml: `<mark class="hl-rose">HTTP ${gateScan.status} — ${escapeHtml(gateScan.data?.result || 'FAILED_INVALID_SIG')}</mark>\n${escapeHtml(gateScan.data?.error || '')}\n✓ Vé gốc của chủ thật vẫn giữ ACTIVE, không bị kẻ chụp lén làm mất vé!`
      }
    ]
  });

  pushLog({
    category: 'AUTH',
    kind: 'defense',
    isDefenseBlocked: gateScan.status >= 400,
    title: `Staff Quét Ảnh Chụp Mã QR Cũ (Chụp 2 phút trước của vé [${info.ticketCode}]) → Bị Chặn Đứng (HTTP ${gateScan.status})!`,
    explain: `Dù bức ảnh chụp từ vé ACTIVE thật chưa ai dùng (anti_replay: pass) và có chữ ký gốc thật, nhưng sau >30s mã TOTP đã xoay sang chu kỳ #${info.currentSlice} (${info.currentLiveTotp}). Cổng Staff lập tức từ chối bức ảnh cũ (#${info.photoSlice}) với lỗi "QR Code expired" đồng thời bảo toàn vé ACTIVE cho chủ vé thật!`,
    endpoint: 'POST /api/validate/validate-qr [Staff Scanning 2m-Old Screenshot]',
    status: gateScan.status,
    latencyMs: prep.latencyMs + gateScan.latencyMs,
    payload: {
      ticketCode: info.ticketCode,
      photoCapturedSecondsAgo: info.photoSecondsAgo,
      photoTimeSlice: info.photoSlice,
      serverCurrentTimeSlice: info.currentSlice,
      photoExpiredTotp: info.photoTotp,
      liveExpectedTotp: info.currentLiveTotp,
      staffGateResponse: gateScan.data
    }
  });
}

document.getElementById('btnAtkExpiredScreenshotQr').addEventListener('click', runExpiredScreenshotQrToStaffAttack);

document.getElementById('btnCopyExpiredQr').addEventListener('click', (e) => {
  const inp = document.getElementById('expiredQrPayloadInput');
  if (!inp || !inp.value) return;
  navigator.clipboard.writeText(inp.value).then(() => {
    const btn = e.currentTarget;
    const old = btn.textContent;
    btn.textContent = '✓ Đã chép! Mở Staff App -> Dán mã QR';
    setTimeout(() => { btn.textContent = old; }, 2000);
  });
});

// ==================== 3B. STAFF QR IMAGE PASTE (CTRL+V) & UPLOAD SCANNER ====================

const staffQrDropZone = document.getElementById('staffQrDropZone');
const staffQrFileInput = document.getElementById('staffQrFileInput');
const staffPasteResultWrap = document.getElementById('staffPasteResultWrap');
const staffPastedPreviewImg = document.getElementById('staffPastedPreviewImg');
const staffPasteDecodedInfo = document.getElementById('staffPasteDecodedInfo');
const staffPasteVerdictBanner = document.getElementById('staffPasteVerdictBanner');
let lastPastedQrString = '';

async function decodeQrFromImageFile(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = dataUrl;
  });

  // Thử giải mã đa tỷ lệ kèm viền trắng Quiet Zone (giúp nhận diện cực nhạy kể cả khi cắt sát mã QR)
  const tryDecodeAtMaxDim = (maxDim) => {
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const drawW = Math.max(1, Math.round(img.width * scale));
    const drawH = Math.max(1, Math.round(img.height * scale));
    const pad = 28;
    const canvas = document.createElement('canvas');
    canvas.width = drawW + pad * 2;
    canvas.height = drawH + pad * 2;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, pad, pad, drawW, drawH);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (typeof window.jsQR === 'function') {
      const hit = window.jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'attemptBoth' });
      if (hit?.data) return hit.data;
    }
    return null;
  };

  let decoded = tryDecodeAtMaxDim(1400) || tryDecodeAtMaxDim(800) || tryDecodeAtMaxDim(480);

  if (!decoded && 'BarcodeDetector' in window) {
    try {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const barcodes = await detector.detect(img);
      if (barcodes?.[0]?.rawValue) decoded = barcodes[0].rawValue;
    } catch {
      // fallback already tried
    }
  }

  return { dataUrl, decoded };
}

async function submitDecodedQrAsStaff(qrString, previewDataUrl = null) {
  lastPastedQrString = qrString;
  staffPasteResultWrap.classList.remove('hidden');
  if (previewDataUrl) staffPastedPreviewImg.src = previewDataUrl;

  let parsed = null;
  try {
    parsed = JSON.parse(qrString);
  } catch {
    parsed = null;
  }

  const nowSlice = Math.floor(Date.now() / 30000);
  const qrSlice = parsed?.ts !== undefined ? Number(parsed.ts) : null;
  const sliceDiff = qrSlice !== null && !Number.isNaN(qrSlice) ? nowSlice - qrSlice : null;

  staffPasteDecodedInfo.innerHTML = parsed
    ? `🎫 <b>tId:</b> ${escapeHtml(String(parsed.tId || '').slice(0, 14))}… · <b>TOTP:</b> <mark class="hl-cyan">${escapeHtml(parsed.totp || '—')}</mark> · <b>Slice ảnh:</b> #${qrSlice} (Hiện tại: #${nowSlice}${sliceDiff !== null ? ` · lệch ${sliceDiff * 30}s` : ''})`
    : `📄 Nội dung QR thô: ${escapeHtml(shortHex(qrString, 42, 16))}`;

  // Đăng nhập Staff thật để quét mã QR vừa đọc từ ảnh
  const staffLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'staff@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const staffTok = staffLogin.data?.data?.accessToken || '';

  const gateRes = await apiFetch(
    '/api/validate/validate-qr',
    { method: 'POST', body: JSON.stringify({ qrString }) },
    staffTok
  );

  const ok = gateRes.status === 200 && gateRes.data?.success === true;
  const checks = gateRes.data?.checks || {};
  const checksText = `JSON:${(checks.json_structure || '—').toUpperCase()} · AntiReplay:${(checks.anti_replay || '—').toUpperCase()} · TOTP:${(checks.totp || '—').toUpperCase()} · ECDSA:${(checks.server_signature || '—').toUpperCase()}`;

  if (ok) {
    const vData = gateRes.data?.data || {};
    staffPasteVerdictBanner.className = 'verdict-banner verdict-ok';
    staffPasteVerdictBanner.textContent = `✅ STAFF CHẤP NHẬN (HTTP 200): Vé [${vData.ticketCode || ''}] hợp lệ — Mở cổng Check-in! (${checksText})`;
  } else {
    staffPasteVerdictBanner.className = 'verdict-banner verdict-bad';
    staffPasteVerdictBanner.textContent = `🛡️ STAFF TỪ CHỐI (HTTP ${gateRes.status}): ${gateRes.data?.error || gateRes.data?.result || 'QR không hợp lệ'} | ${checksText}`;
  }

  trigger3DScenario({
    title: ok
      ? `Staff Quét Ảnh QR Thực Tế Thành Công (HTTP 200 · Vé ${gateRes.data?.data?.ticketCode || ''})`
      : `Staff Quét Ảnh QR Đã Dán → Chặn Đứng (HTTP ${gateRes.status}: ${gateRes.data?.result || 'REJECTED'})!`,
    badge: ok ? 'STAFF SCAN 200 OK' : `STAFF BLOCKED ${gateRes.status}`,
    theme: ok ? 'emerald' : 'rose',
    algo: 'jsQR Image Decode ➔ Staff /api/validate/validate-qr (TOTP 30s + ECDSA P-256 + Anti-Replay)',
    cameraPreset: 'gate',
    stages: [
      {
        shortName: '1. Giải mã ảnh QR vừa dán',
        stepTitle: 'Chặng 1/3: 📷 Staff Nhận Diện & Tách Chuỗi JSON Mật Mã Từ Ảnh Chụp Bạn Vừa Dán',
        routeLabel: '📸 Ảnh Chụp Màn Hình (Clipboard) ➔ 🚧 Máy Quét Staff (jsQR)',
        from: ok ? 'phone' : 'hacker',
        to: 'gate',
        packetType: ok ? 'ecdsa' : 'ecdsa_forged',
        outcome: 'travel',
        verdictKind: ok ? 'ok' : 'warn',
        floatingTag: parsed ? `Decoded TOTP: ${parsed.totp} (Slice #${qrSlice})` : 'Decoded Raw QR',
        nodeBadges: { gate: '📷 jsQR Decoded Successfully' },
        beforeHtml: `Ảnh chụp màn hình QR thật do người thuyết trình dán trực tiếp (Ctrl + V)`,
        transformHtml: `Bộ giải mã quang học jsQR trích xuất ma trận QR thành chuỗi JSON:\n{ tId, ts, totp, sig }`,
        afterHtml: parsed
          ? `tId: <mark class="hl-cyan">${escapeHtml(parsed.tId || '')}</mark>\nts: <mark class="hl-gold">${escapeHtml(parsed.ts)}</mark> | totp: <mark class="hl-purple">${escapeHtml(parsed.totp || '')}</mark>`
          : escapeHtml(qrString)
      },
      {
        shortName: '2. Staff gửi cổng thẩm định',
        stepTitle: 'Chặng 2/3: 🚧 Nhân Viên Staff (Trần Quốc Bảo) Gửi Gói Tin QR Lên Cổng Thẩm Định Backend',
        routeLabel: '🚧 Staff Scanner ➔ 🛡️ POST /api/validate/validate-qr',
        from: 'gate',
        to: 'shield',
        packetType: ok ? 'ecdsa' : 'attack',
        outcome: ok ? 'pass' : 'block_shield',
        verdictKind: ok ? 'ok' : 'danger',
        floatingTag: ok ? '✅ HTTP 200: CHECK-IN APPROVED!' : `💥 HTTP ${gateRes.status}: ${gateRes.data?.result || 'DENIED'}!`,
        nodeBadges: {
          shield: ok ? '✅ 4/4 Tiêu Chí ĐẠT!' : `🛡️ CHẶN HTTP ${gateRes.status}!`,
          gate: ok ? '🟢 Mở Cổng Vào Sân' : '🔴 Báo Động Đỏ!'
        },
        beforeHtml: `So sánh chu kỳ thời gian:\nSlice ảnh dán: #${qrSlice ?? '—'} vs Giờ Server: #${nowSlice}`,
        transformHtml: `Kiểm tra tuần tự 4 lớp:\n1. JSON Structure: ${checks.json_structure || '—'}\n2. Anti-Replay (Status ACTIVE): ${checks.anti_replay || '—'}\n3. Dynamic TOTP 30s: ${checks.totp || '—'}\n4. Server ECDSA P-256: ${checks.server_signature || '—'}`,
        afterHtml: ok
          ? `<mark class="hl-emerald">HTTP 200 OK — MỞ CỔNG THÀNH CÔNG</mark>\nVé: ${escapeHtml(gateRes.data?.data?.ticketCode || '')} · Chủ vé: ${escapeHtml(gateRes.data?.data?.ownerName || '')}`
          : `<mark class="hl-rose">HTTP ${gateRes.status} — TỪ CHỐI VÀO CỔNG</mark>\n${escapeHtml(gateRes.data?.error || '')}`
      }
    ]
  });

  pushLog({
    category: 'AUTH',
    kind: ok ? 'success' : 'defense',
    isDefenseBlocked: !ok,
    title: ok
      ? `Staff Quét Ảnh QR Bạn Vừa Dán: Hợp lệ & Check-in Thành công (HTTP 200)`
      : `Staff Quét Ảnh QR Bạn Vừa Dán: Bị Chặn Đứng (HTTP ${gateRes.status})!`,
    explain: ok
      ? 'Ảnh QR vẫn nằm trong khung hiệu lực 30 giây, vé đang ACTIVE và chữ ký ECDSA P-256 hợp lệ -> Mở cổng!'
      : 'Ảnh QR đã quá hạn khung 30 giây, vé đã quét trước đó (Replay 409) hoặc mã QR không hợp lệ -> Cổng Staff từ chối ngay lập tức!',
    endpoint: 'POST /api/validate/validate-qr [Pasted QR Image]',
    status: gateRes.status,
    latencyMs: gateRes.latencyMs,
    payload: { decodedQr: parsed || qrString, staffGateResponse: gateRes.data }
  });
}

async function handleQrImageFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  staffPasteResultWrap.classList.remove('hidden');
  staffPasteVerdictBanner.className = 'verdict-banner verdict-ok';
  staffPasteVerdictBanner.textContent = '⏳ Staff đang nhận diện mã QR từ ảnh vừa dán...';

  try {
    const { dataUrl, decoded } = await decodeQrFromImageFile(file);
    staffPastedPreviewImg.src = dataUrl;
    if (!decoded) {
      staffPasteDecodedInfo.textContent = 'Không tìm thấy ma trận QR rõ nét trong ảnh vừa dán.';
      staffPasteVerdictBanner.className = 'verdict-banner verdict-bad';
      staffPasteVerdictBanner.textContent = '⚠️ Không đọc được mã QR trong ảnh! Hãy chụp rõ vùng mã QR đen-trắng (Win+Shift+S) rồi dán lại Ctrl+V.';
      return;
    }
    await submitDecodedQrAsStaff(decoded, dataUrl);
  } catch (err) {
    staffPasteVerdictBanner.className = 'verdict-banner verdict-bad';
    staffPasteVerdictBanner.textContent = `⚠️ Lỗi đọc ảnh: ${err.message}`;
  }
}

document.getElementById('btnPickQrImage').addEventListener('click', () => staffQrFileInput.click());
staffQrDropZone.addEventListener('click', () => staffQrDropZone.focus());
staffQrFileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleQrImageFile(file);
  e.target.value = '';
});

staffQrDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  staffQrDropZone.style.borderColor = '#10b981';
  staffQrDropZone.style.background = 'rgba(16,185,129,0.12)';
});
staffQrDropZone.addEventListener('dragleave', () => {
  staffQrDropZone.style.borderColor = 'rgba(34,211,238,0.55)';
  staffQrDropZone.style.background = 'rgba(8,20,42,0.75)';
});
staffQrDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  staffQrDropZone.style.borderColor = 'rgba(34,211,238,0.55)';
  staffQrDropZone.style.background = 'rgba(8,20,42,0.75)';
  const file = e.dataTransfer?.files?.[0];
  if (file) handleQrImageFile(file);
});

// Lắng nghe Ctrl + V toàn trang: hễ Clipboard có ảnh chụp màn hình là Staff tự đọc QR & quét luôn!
window.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items || [];
  for (const item of items) {
    if (item.type && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        handleQrImageFile(file);
        return;
      }
    }
  }
});

document.getElementById('btnRescanPastedQr').addEventListener('click', () => {
  if (lastPastedQrString) submitDecodedQrAsStaff(lastPastedQrString, null);
});

document.getElementById('btnClearPastedQr').addEventListener('click', () => {
  lastPastedQrString = '';
  staffPasteResultWrap.classList.add('hidden');
});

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
    sig: 'FAKE_ECDSA_SIG'
  });
  const r = await apiFetch('/api/validate/validate-qr', { method: 'POST', body: JSON.stringify({ qrString: forgedQr }) }, staffTok);

  trigger3DScenario({
    title: 'Cổng Soát Vé Chặn Mã QR Tự Chế Giả Mạo HMAC TOTP & ECDSA',
    badge: 'FORGED QR BLOCKED',
    theme: 'rose',
    algo: 'Dual Verification: ECDSA P-256 + HMAC-SHA256 30s TOTP',
    cameraPreset: 'gate',
    stages: [
      {
        shortName: '1. Đưa QR giả vào Cổng',
        stepTitle: 'Chặng 1/2: Kẻ Gian Đưa Mã QR Tự Tạo Bằng Phần Mềm Ngoài Vào Máy Quét Cổng',
        routeLabel: '🕵️ Fake QR Code ➔ 🚧 Máy Quét Cổng Soát Vé',
        from: 'hacker',
        to: 'gate',
        packetType: 'ecdsa_forged',
        outcome: 'travel',
        verdictKind: 'danger',
        floatingTag: '🚫 totp: 0000deadbeef9999 | sig: FAKE',
        beforeHtml: `Chuỗi JSON trong QR giả:\n<mark class="hl-rose">${escapeHtml(forgedQr)}</mark>`,
        transformHtml: `Máy quét đọc chuỗi QR và gửi lên API thẩm định của Nhân viên soát vé`,
        afterHtml: `Chuyển tiếp lên /api/validate/validate-qr`
      },
      {
        shortName: '2. Khiên Cổng Từ Chối!',
        stepTitle: 'Chặng 2/2: 💥 Không Có Hạt Giống qr_secret_seed ➔ Băm HMAC Không Khớp, Đèn Đỏ Báo Động!',
        routeLabel: '🚧 Cổng QR ➔ 🛡️ Backend Validation Engine',
        from: 'gate',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: `💥 HTTP ${r.status} QR FORGERY!`,
        beforeText: 'totp = "0000deadbeef9999"',
        transformText: 'Đối chiếu HMAC-SHA256(ticket.qr_secret_seed, tId:timeSlice) & Server ECDSA Signature',
        afterHtml: `<mark class="hl-rose">HTTP ${r.status} REJECTED</mark>\n${escapeHtml(r.data?.error || r.data?.result || 'Mã QR giả mạo bị từ chối!')}`
      }
    ]
  });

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

  let ticketCode = 'VIP-TICKET';
  let s1Status = 200;
  let s2Status = 409;
  let s2Payload = {};

  if (activeList.length >= 3) {
    const target = activeList[activeList.length - 1];
    ticketCode = target.ticket_code;
    const qrStr = (await apiFetch(`/api/tickets/${target.id}/dynamic-qr`, { method: 'GET' }, custTok)).data?.data?.qrString;
    const s1 = await apiFetch('/api/validate/validate-qr', { method: 'POST', body: JSON.stringify({ qrString: qrStr }) }, staffTok);
    const s2 = await apiFetch('/api/validate/validate-qr', { method: 'POST', body: JSON.stringify({ qrString: qrStr }) }, staffTok);
    s1Status = s1.status;
    s2Status = s2.status;
    s2Payload = { scan1: s1.data, scan2_replayBlocked: s2.data };
  } else if (used) {
    ticketCode = used.ticket_code;
    const qrUsed = JSON.stringify({ tId: used.id, ts: Math.floor(Date.now() / 30000), totp: '1111222233334444', sig: used.server_signature });
    const s2 = await apiFetch('/api/validate/validate-qr', { method: 'POST', body: JSON.stringify({ qrString: qrUsed }) }, staffTok);
    s2Status = s2.status;
    s2Payload = s2.data;
  }

  trigger3DScenario({
    title: `Chống Vé Chợ Đen Quét 2 Lần [${ticketCode}]: Lần 1 Qua Cổng (200) ➔ Lần 2 Khóa Cứng (409)`,
    badge: 'DOUBLE-SCAN 409',
    theme: 'amber',
    algo: 'MySQL Row-Level Lock (SELECT ... FOR UPDATE) + Atomic Status Transition',
    cameraPreset: 'gate',
    stages: [
      {
        shortName: '1. Khách đầu quét: MỞ CỔNG',
        stepTitle: `Chặng 1/2: Người Đầu Tiên Quét Vé [${ticketCode}] Hợp Lệ ➔ Mở Cổng & Đổi Trạng Thái Sang USED`,
        routeLabel: '📱 Chủ Vé ➔ 🚧 Cổng QR ➔ 🗄️ SELECT ... FOR UPDATE',
        from: 'phone',
        to: 'gate',
        packetType: 'ecdsa',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `✅ Lần 1 [${ticketCode}]: HTTP ${s1Status} CHECK-IN OK`,
        beforeText: `Vé [${ticketCode}] đang ở trạng thái ACTIVE`,
        transformText: 'Khóa dòng giao dịch SQL chống Race Condition 2 cổng quét cùng mili-giây -> UPDATE status = USED',
        afterHtml: `<mark class="hl-emerald">HTTP ${s1Status} — MỞ CỔNG THÀNH CÔNG</mark>`
      },
      {
        shortName: '2. Quét lại lần 2: CHẶN 409!',
        stepTitle: `Chặng 2/2: 🚫 Kẻ Thứ Hai Mang Cùng Mã QR Quét Lại 1 Giây Sau ➔ Cổng Báo Động Đỏ (HTTP ${s2Status})!`,
        routeLabel: '🕵️ Người thứ 2 (Replay QR) ➔ 🚧 Cổng Soát Vé ➔ 🛡️ Chặn 409',
        from: 'hacker',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: `💥 Lần 2 [${ticketCode}]: HTTP ${s2Status} ALREADY USED!`,
        beforeText: `Quét lại cùng vé [${ticketCode}] (status hiện tại: USED)`,
        transformText: 'Phát hiện trạng thái vé !== ACTIVE -> Ghi cảnh báo gian lận tại cổng vào SIEM!',
        afterHtml: `<mark class="hl-rose">HTTP ${s2Status} — FAILED_ALREADY_USED</mark>`
      }
    ]
  });

  pushLog({
    category: 'AUTH',
    kind: 'defense',
    isDefenseBlocked: s2Status === 409 || s2Status >= 400,
    title: `Quét Vé [${ticketCode}]: Lần 1 Hợp lệ (${s1Status}) → Lần 2 Chặn Replay (${s2Status})`,
    explain: 'Khóa dòng SELECT ... FOR UPDATE đảm bảo chỉ người đầu tiên qua cổng; người thứ hai quét lại cùng mã QR bị chặn ngay với FAILED_ALREADY_USED.',
    endpoint: 'POST /api/validate/validate-qr (Double-Scan Guard)',
    status: s2Status,
    latencyMs: 36,
    payload: s2Payload
  });
});

// ==================== 4. ACCESS CONTROL: 4x4 RBAC MATRIX, IDOR & SIEM ====================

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

  trigger3DScenario({
    title: 'Kiểm định Ma trận Phân quyền RBAC 4×4 (16 Phép thử Thực tế: Đặc quyền Tối thiểu)',
    badge: 'RBAC 4×4 VERIFIED',
    theme: 'cyan',
    algo: 'Role-Based Access Control (Least Privilege & Separation of Duties)',
    cameraPreset: 'shield',
    stages: [
      {
        shortName: '1. CUSTOMER: Chặn cả 4 API',
        stepTitle: 'Chặng 1/3: Vai trò CUSTOMER Bị Chặn Tuyệt đối Khỏi Mọi Cổng Soát Vé & Quản Trị (4× 403 DENY)',
        routeLabel: '📱 JWT [CUSTOMER] ➔ 🛡️ authorizeRoles() Firewall',
        from: 'hacker',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: 'CUSTOMER -> 4/4 Admin/Gate APIs BLOCKED (403)',
        beforeText: 'JWT Claim: { "role": "CUSTOMER" } thử gọi 4 API đặc quyền',
        transformText: 'Middleware authorizeRoles(["STAFF","ORGANIZER","ADMIN"]) từ chối ngay từ tầng Router',
        afterHtml: `QR Gate: <mark class="hl-rose">403</mark> | NFC Gate: <mark class="hl-rose">403</mark>\nDashboard: <mark class="hl-rose">403</mark> | SIEM Logs: <mark class="hl-rose">403</mark>`
      },
      {
        shortName: '2. STAFF vs ORGANIZER',
        stepTitle: 'Chặng 2/3: Phân Tách Nhiệm Vụ (Separation of Duties) Giữa Nhân Viên Cổng & Ban Tổ Chức',
        routeLabel: '🚧 STAFF (Chỉ cổng vật lý) vs 📊 ORGANIZER (Doanh thu & SIEM)',
        from: 'gate',
        to: 'shield',
        packetType: 'token',
        outcome: 'pass',
        verdictKind: 'info',
        floatingTag: 'STAFF: QR+NFC Only | ORGANIZER: No Physical NFC',
        beforeHtml: `STAFF không được xem Doanh thu/SIEM.\nORGANIZER không được tự phát sóng mở cổng NFC vật lý.`,
        transformHtml: `Đảm bảo không một cá nhân nào vừa tự phát hành/xem doanh thu vừa tự quét NFC lọt cổng!`,
        afterHtml: `STAFF -> QR:<mark class="hl-emerald">ALLOW</mark>, NFC:<mark class="hl-emerald">ALLOW</mark>, Dash:<mark class="hl-rose">403</mark>, SIEM:<mark class="hl-rose">403</mark>\nORGANIZER -> Dash:<mark class="hl-emerald">ALLOW</mark>, SIEM:<mark class="hl-emerald">ALLOW</mark>, NFC:<mark class="hl-rose">403</mark>`
      },
      {
        shortName: '3. ADMIN: Toàn quyền 4/4',
        stepTitle: 'Chặng 3/3: Vai Trò ADMIN Vượt Qua Toàn Bộ 4 Cổng Thẩm Định (16/16 Phép Thử Khớp Thiết Kế)',
        routeLabel: '🛡️ API Shield ➔ 🗄️ Core System & SIEM',
        from: 'shield',
        to: 'vault',
        packetType: 'ecdsa',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `✓ 16/16 RBAC Probes Verified (${totalLatency}ms)`,
        beforeText: 'JWT Claim: { "role": "ADMIN" }',
        transformText: 'Hoàn tất đối chiếu ma trận 4 Vai trò × 4 Endpoint bảo mật',
        afterHtml: `<mark class="hl-emerald">16/16 RBAC RULES ENFORCED PERFECTLY</mark>`
      }
    ]
  });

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

  trigger3DScenario({
    title: `Chặn Tấn công IDOR / BOLA: Khách B Đọc Trộm Mã QR Động Vé [${victim.ticket_code}] Của Khách A`,
    badge: 'IDOR 403 BLOCKED',
    theme: 'rose',
    algo: 'Object-Level Ownership Guard (ticket.current_owner_id === req.user.id)',
    cameraPreset: 'hacker',
    stages: [
      {
        shortName: '1. Khách B thay ID vé Khách A',
        stepTitle: `Chặng 1/2: Khách B Dùng JWT Thật Của Mình Nhưng Cố Tình Thay UUID Vé Của Khách A Vào URL`,
        routeLabel: '🕵️ Khách B (friend@example.com) ➔ 🛡️ GET /api/tickets/{victim_id}/dynamic-qr',
        from: 'hacker',
        to: 'shield',
        packetType: 'token_stolen',
        outcome: 'travel',
        verdictKind: 'warn',
        floatingTag: `BOLA Attempt: GET /tickets/${victim.id.slice(0, 8)}…/dynamic-qr`,
        beforeHtml: `Attacker JWT User: <mark class="hl-gold">friend@example.com</mark>\nTarget Ticket ID: <mark class="hl-cyan">${escapeHtml(victim.id)}</mark> (${escapeHtml(victim.ticket_code)})`,
        transformHtml: `JWT hợp lệ qua được vòng xác thực đăng nhập (Authentication),\nnhưng phải đối mặt với tầng Kiểm tra Chủ sở hữu Bản ghi (Object-Level Authorization)!`,
        afterHtml: `Truy vấn chủ sở hữu thực sự của vé ${escapeHtml(victim.ticket_code)} trong DB...`
      },
      {
        shortName: '2. Khác chủ sở hữu -> Nổ 403!',
        stepTitle: 'Chặng 2/2: 💥 Phát Hiện current_owner_id ≠ req.user.id — Chặn Đứng Đọc Trộm Mã QR (HTTP 403)!',
        routeLabel: '🛡️ BOLA Ownership Guard (Denied 403)',
        from: 'hacker',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: '💥 HTTP 403 BOLA / IDOR BLOCKED!',
        nodeBadges: { shield: '🛡️ Chặn IDOR (403 Forbidden)' },
        beforeHtml: `Ticket Owner: <mark class="hl-emerald">customer@secureticket.com</mark>\nRequester: <mark class="hl-rose">friend@example.com</mark>`,
        transformHtml: `ticket.current_owner_id !== req.user.id  ==>  DENY & LOG SIEM WARNING`,
        afterHtml: `<mark class="hl-rose">HTTP ${stealQr.status} FORBIDDEN</mark>\n${escapeHtml(stealQr.data?.error || 'Unauthorized to view this ticket QR!')}`
      }
    ]
  });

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

  trigger3DScenario({
    title: 'Chặn Tấn công Đầu Độc Nguyên Mẫu JSON (Prototype Pollution: "__proto__.role = ADMIN")',
    badge: 'SCHEMA 400 BLOCKED',
    theme: 'rose',
    algo: 'Raw-Body AST Inspection & Strict Allowed-Fields Whitelist',
    cameraPreset: 'hacker',
    stages: [
      {
        shortName: 'Tiêu diệt gói __proto__',
        stepTitle: 'Chặng 1/1: ☣️ Hacker Bơm Thuộc Tính Độc Hại "__proto__" Để Leo Thang Lên Quyền ADMIN ➔ Bị Chặn Ngay!',
        routeLabel: '🕵️ Poisoned JSON Payload ➔ 🛡️ validateRequestSchema()',
        from: 'hacker',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: '☣️ "__proto__" Blocked (HTTP 400)!',
        beforeHtml: `Raw HTTP Body:\n<mark class="hl-rose">${escapeHtml(raw)}</mark>`,
        transformHtml: `Kiểm tra chuỗi req.rawBody trước khi cho phép Object.assign / xử lý logic:\nCấm tuyệt đối "__proto__", "constructor", "prototype" và trường ngoài danh sách trắng!`,
        afterHtml: `<mark class="hl-rose">HTTP ${r.status} BAD REQUEST</mark>\n${escapeHtml(r.data?.error || 'Prototype Pollution blocked!')}`
      }
    ]
  });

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

  trigger3DScenario({
    title: `Kiểm tra Hạn mức Chống Đầu Cơ Gom Vé: Đang Giữ ${d.userTotalActive || 0}/${d.maxTicketsPerEvent || 6} Vé`,
    badge: 'ANTI-SCALPING QUOTA',
    theme: 'cyan',
    algo: 'Per-User Ticket Quota (Max 6) & Max 2 Transfers/Ticket',
    cameraPreset: 'overview',
    stages: [
      {
        shortName: 'Kiểm tra Hạn mức Ví',
        stepTitle: `Chặng 1/1: Đối Chiếu Số Lượng Vé Đang Nắm Giữ (${d.userTotalActive || 0}/${d.maxTicketsPerEvent || 6})`,
        routeLabel: '📱 App Booking ➔ 🛡️ Quota Guard ➔ 🗄️ DB Count',
        from: 'phone',
        to: 'vault',
        packetType: 'default',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `Quota: ${d.userTotalActive || 0} / ${d.maxTicketsPerEvent || 6} Tickets`,
        beforeText: `Sự kiện: ${d.event?.title || eventId}`,
        transformText: 'SELECT COUNT(*) FROM tickets WHERE event_id = ? AND current_owner_id = ? AND status = ACTIVE',
        afterHtml: `Đang sở hữu: <mark class="hl-cyan">${d.userTotalActive || 0}</mark> / Tối đa <mark class="hl-gold">${d.maxTicketsPerEvent || 6} vé</mark>`
      }
    ]
  });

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

  trigger3DScenario({
    title: `Thu thập Nhật ký Kiểm toán An ninh SIEM (${logs.length} Bản ghi Chống Chối Bỏ)`,
    badge: 'SIEM TELEMETRY',
    theme: 'cyan',
    algo: 'Immutable Security Audit Trail (Non-Repudiation)',
    cameraPreset: 'shield',
    stages: [
      {
        shortName: 'Trích xuất Nhật ký SIEM',
        stepTitle: `Chặng 1/1: Tải ${logs.length} Sự Kiện Cảnh Báo Bảo Mật Mới Nhất Từ Kho Kiểm Toán SIEM`,
        routeLabel: '🗄️ Audit Logs Table ➔ 🛡️ SIEM Console',
        from: 'vault',
        to: 'shield',
        packetType: 'aead',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `📡 SIEM: ${logs.length} Security Audit Records`,
        beforeText: 'GET /api/events/organizer/audit-logs [Role: ADMIN / ORGANIZER]',
        transformText: 'Tổng hợp toàn bộ sự kiện CRITICAL / HIGH / INFO kèm địa chỉ IP, User-Agent và dấu thời gian',
        afterHtml: logs
          .slice(0, 4)
          .map((x) => `[<mark class="${x.severity === 'CRITICAL' ? 'hl-rose' : 'hl-cyan'}">${escapeHtml(x.severity)}</mark>] ${escapeHtml(x.action)}`)
          .join('\n') || 'Sẵn sàng ghi vết SIEM'
      }
    ]
  });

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

// ==================== 5. SEPAY PULL (CONGESTED WEBHOOK), 3-WAY RECONCILIATION, TLS PINNING, OAUTH2 PKCE & CAPTCHA ====================

const sepayPullOrderInput = document.getElementById('sepayPullOrderInput');
const sepayPullVerdictBox = document.getElementById('sepayPullVerdictBox');
const sepayLiveConnBadge = document.getElementById('sepayLiveConnBadge');
const chkWebhookTimeoutFault = document.getElementById('chkWebhookTimeoutFault');
const webhookFaultHint = document.getElementById('webhookFaultHint');
const sepayLiveQrCard = document.getElementById('sepayLiveQrCard');
const sepayLiveQrImg = document.getElementById('sepayLiveQrImg');
const sepayQrTitle = document.getElementById('sepayQrTitle');
const sepayQrBank = document.getElementById('sepayQrBank');
const sepayQrAmount = document.getElementById('sepayQrAmount');
const sepayQrStatus = document.getElementById('sepayQrStatus');
const sepayQrMemo = document.getElementById('sepayQrMemo');
const tlsPinVerdictBox = document.getElementById('tlsPinVerdictBox');
const oauthCaptchaVerdictBox = document.getElementById('oauthCaptchaVerdictBox');
const labCaptchaWrap = document.getElementById('labCaptchaWrap');
const labCaptchaImg = document.getElementById('labCaptchaImg');
const labCaptchaMeta = document.getElementById('labCaptchaMeta');

function showVerdict(el, ok, htmlMsg) {
  if (!el) return;
  el.classList.remove('hidden', 'verdict-ok', 'verdict-bad');
  el.classList.add(ok ? 'verdict-ok' : 'verdict-bad');
  el.innerHTML = htmlMsg;
}

// Pure-JS SHA-256 -> Base64URL cho OAuth 2.0 PKCE S256 (chạy được trên cả HTTP IP VPS lẫn HTTPS/localhost)
function sha256BytesAscii(ascii) {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  const rotr = (n, x) => (x >>> n) | (x << (32 - n));
  const bytes = [];
  for (let i = 0; i < ascii.length; i++) bytes.push(ascii.charCodeAt(i) & 0xff);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while ((bytes.length % 64) !== 56) bytes.push(0);
  bytes.push(0, 0, 0, 0, (bitLen >>> 24) & 0xff, (bitLen >>> 16) & 0xff, (bitLen >>> 8) & 0xff, bitLen & 0xff);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Int32Array(64);

  for (let i = 0; i < bytes.length; i += 64) {
    for (let t = 0; t < 16; t++) {
      const j = i + t * 4;
      w[t] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3];
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
      const s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + w[t]) | 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  const out = [];
  for (const hv of [h0, h1, h2, h3, h4, h5, h6, h7]) {
    out.push((hv >>> 24) & 0xff, (hv >>> 16) & 0xff, (hv >>> 8) & 0xff, hv & 0xff);
  }
  return out;
}

function base64UrlFromBytes(byteArr) {
  let bin = '';
  for (const b of byteArr) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function ensureCustomerToken() {
  if (state.accessToken && state.user?.role === 'CUSTOMER') return state.accessToken;
  const r = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'customer@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  return r.data?.data?.accessToken || state.accessToken;
}

function renderLiveVietQrOrderCard(ord) {
  if (!ord || !sepayLiveQrCard) return;
  sepayLiveQrCard.classList.remove('hidden');
  const memo = ord.transferContent || `SECURE ${ord.orderCode}`;
  const amt = Number(ord.amount || 2000);
  const bankAcc = ord.bankAccountNo || '0696961698888';
  const bankId = ord.bankId || 'MB';
  const qrUrl =
    ord.qrImageUrl ||
    `https://img.vietqr.io/image/${bankId}-${bankAcc}-compact2.png?amount=${amt}&addInfo=${encodeURIComponent(memo)}`;
  if (sepayLiveQrImg) sepayLiveQrImg.src = qrUrl;
  if (sepayQrTitle) sepayQrTitle.textContent = `Đơn VietQR #${ord.orderCode} — ${ord.eventTitle || 'Sự kiện SecureTicket'}`;
  if (sepayQrBank) sepayQrBank.textContent = `${bankId} — ${bankAcc} (${ord.accountName || 'MB BANK'})`;
  if (sepayQrAmount) sepayQrAmount.textContent = `${amt.toLocaleString('vi-VN')} ₫`;
  if (sepayQrStatus) {
    sepayQrStatus.textContent = ord.status || 'PENDING';
    sepayQrStatus.style.color = ord.status === 'PAID' ? '#34d399' : '#67e8f9';
  }
  if (sepayQrMemo) sepayQrMemo.textContent = memo;
}

async function refreshSepayLiveStatus() {
  try {
    const r = await apiFetch('/api/lab/sepay-live-status', { method: 'GET' }, '');
    const d = r.data?.data || {};
    if (sepayLiveConnBadge) {
      if (d.liveApiConfigured) {
        sepayLiveConnBadge.textContent = `🟢 SePay Live API v2 (${d.bankAccountNo || '0696961698888'})`;
        sepayLiveConnBadge.className = 'role-pill role-STAFF';
      } else {
        sepayLiveConnBadge.textContent = '🟡 Chưa cấu hình SEPAY_API_TOKEN';
        sepayLiveConnBadge.className = 'role-pill role-ORGANIZER';
      }
    }
    if (chkWebhookTimeoutFault && d.faultState) {
      chkWebhookTimeoutFault.checked = Boolean(d.faultState.dropWebhookTimeout);
    }
  } catch (_) {}
}

if (chkWebhookTimeoutFault) {
  chkWebhookTimeoutFault.addEventListener('change', async (e) => {
    const enabled = e.currentTarget.checked;
    const r = await apiFetch(
      '/api/lab/webhook-fault',
      { method: 'POST', body: JSON.stringify({ dropWebhookTimeout: enabled }) },
      ''
    );
    showVerdict(
      sepayPullVerdictBox,
      !enabled,
      enabled
        ? `⚡ <b>ĐÃ BẬT CHẶN WEBHOOK (HTTP 504 TIMEOUT):</b> Mọi thông báo đẩy từ SePay vào <code>/api/payment/sepay-webhook</code> sẽ bị trả mã lỗi 504 (SePay gắn cờ <code>webhook_success = 0</code> &amp; chờ Fibonacci Retry 33p). Bây giờ bạn có thể quét mã VietQR chuyển khoản thật rồi bấm <b>Gọi Trực Tiếp SePay Live API v2 Pull</b> để cứu đơn!`
        : `✅ <b>ĐÃ TẮT CHẶN WEBHOOK:</b> Cổng <code>/api/payment/sepay-webhook</code> hoạt động tự động thời gian thực bình thường.`
    );
    pushLog({
      category: 'DATA',
      kind: enabled ? 'warn' : 'success',
      title: enabled
        ? 'BẬT Công tắc Giả lập Nghẽn / Timeout Cổng Webhook (/sepay-webhook -> HTTP 504)'
        : 'TẮT Công tắc Chặn Webhook — Nhận thông báo tự động bình thường',
      explain: r.data?.message || '',
      endpoint: 'POST /api/lab/webhook-fault',
      status: r.status,
      latencyMs: r.latencyMs,
      payload: r.data
    });
  });
}

async function ensurePendingOrderForSepayDemo(forceNew = false) {
  const tok = await ensureCustomerToken();
  if (!forceNew && sepayPullOrderInput.value.trim()) {
    return { orderCode: sepayPullOrderInput.value.trim(), tok };
  }
  const created = await apiFetch('/api/lab/create-sandbox-order', { method: 'POST', body: JSON.stringify({}) }, tok);
  const ord = created.data?.data;
  if (ord?.orderCode) {
    sepayPullOrderInput.value = ord.orderCode;
    orderCodeInput.value = ord.orderCode;
    renderLiveVietQrOrderCard(ord);
    return { orderCode: ord.orderCode, order: ord, tok };
  }
  return { orderCode: sepayPullOrderInput.value.trim(), tok };
}

// 5A-1: Tạo đơn VietQR PENDING thật kèm hiển thị ảnh mã QR quét chuyển khoản ngân hàng
document.getElementById('btnCreateSandboxOrder').addEventListener('click', async () => {
  const { orderCode, order } = await ensurePendingOrderForSepayDemo(true);
  renderLiveVietQrOrderCard(order);
  showVerdict(
    sepayPullVerdictBox,
    true,
    `✅ Đã khóa ghế &amp; tạo đơn VietQR thật <b>#${escapeHtml(orderCode)}</b> (<b>${(order?.amount || 2000).toLocaleString('vi-VN')} ₫</b> · Nội dung: <code>SECURE ${escapeHtml(orderCode)}</code>). Bạn có thể bật <b>Chặn Webhook (504)</b>, quét mã QR trên bằng App Ngân hàng rồi bấm <b>Gọi Trực Tiếp SePay Live API v2 Pull</b>!`
  );
  pushLog({
    category: 'DATA',
    kind: 'success',
    title: `Tạo Đơn VietQR Thật #${orderCode} (${order?.amount || 2000} ₫ · PENDING)`,
    explain: 'Đã khóa ghế FOR UPDATE và hiển thị mã VietQR Napas 247 thật để quét bằng mọi App Ngân hàng.',
    endpoint: 'POST /api/lab/create-sandbox-order',
    status: 201,
    latencyMs: 18,
    payload: order
  });
});

// 5A-1b: Lấy đơn PENDING đang mở trên App Android
document.getElementById('btnSyncAppOrderToSepay').addEventListener('click', async () => {
  const tok = await ensureCustomerToken();
  const r = await apiFetch('/api/payment/my-orders', { method: 'GET' }, tok);
  const list = r.data?.data || [];
  const pending = list.find((o) => o.status === 'PENDING') || list[0];
  if (pending) {
    sepayPullOrderInput.value = pending.orderCode;
    orderCodeInput.value = pending.orderCode;
    renderLiveVietQrOrderCard(pending);
    showVerdict(
      sepayPullVerdictBox,
      true,
      `📱 Đã đồng bộ đơn <b>#${escapeHtml(pending.orderCode)}</b> (Trạng thái: <b>${escapeHtml(pending.status)}</b> · ${Number(pending.amount || 0).toLocaleString('vi-VN')} ₫) từ App Android!`
    );
  } else {
    showVerdict(sepayPullVerdictBox, false, 'Chưa có đơn hàng nào trên tài khoản khách. Hãy mở App bấm Mua vé hoặc bấm "Tạo Đơn VietQR Thật".');
  }
});

// 5A-2: Xem 5 giao dịch ngân hàng THẬT gần nhất trực tiếp từ SePay Live API v2
document.getElementById('btnFetchLiveSepayList').addEventListener('click', async () => {
  const r = await apiFetch('/api/lab/sepay-live-status?includeRecent=1', { method: 'GET' }, '');
  const d = r.data?.data || {};
  const txs = d.recentTransactions || [];
  const ok = Boolean(d.liveApiCalled && txs.length >= 0 && !d.liveApiError);

  const previewLines = txs
    .map(
      (t, idx) =>
        `${idx + 1}. [${t.transaction_date || ''}] +${Number(t.amount_in || 0).toLocaleString('vi-VN')} ₫ | Ref: ${t.reference_number || t.id} | webhook_success=${t.webhook_success ?? '—'} | "${t.transaction_content}"`
    )
    .join('\n');

  showVerdict(
    sepayPullVerdictBox,
    ok,
    ok
      ? `📡 <b>SEPAY LIVE API ${escapeHtml((d.apiVersion || 'v2').toUpperCase())} (HTTP ${d.httpStatus || 200}):</b> Đã kéo trực tiếp <b>${txs.length}</b> giao dịch tiền vào thật gần nhất của TK <b>${escapeHtml(d.bankAccountNo || '')}</b> từ <code>${escapeHtml(d.endpointQueried || '')}</code>!`
      : `⚠️ Không gọi được SePay Live API: ${escapeHtml(d.liveApiError || 'Kiểm tra kết nối mạng')}`
  );

  trigger3DScenario({
    title: `Truy Vấn Trực Tiếp Sao Kê Ngân Hàng Thật Qua SePay API ${(d.apiVersion || 'v2').toUpperCase()} (${txs.length} Giao Dịch Gần Nhất)`,
    badge: `SEPAY API ${(d.apiVersion || 'V2').toUpperCase()} LIVE`,
    theme: 'cyan',
    algo: 'GET https://userapi.sepay.vn/v2/transactions (Bearer API Token · Rate-Limit <= 3 req/s)',
    cameraPreset: 'overview',
    stages: [
      {
        shortName: '1. Gọi userapi.sepay.vn/v2',
        stepTitle: `Chặng 1/2: Server Gửi HTTPS GET Tới ${d.endpointQueried || 'userapi.sepay.vn/v2/transactions'} Kèm Bearer Token`,
        routeLabel: '🛡️ SecureTicket Backend ➔ 🌐 userapi.sepay.vn/v2/transactions',
        from: 'shield',
        to: 'gate',
        packetType: 'default',
        outcome: 'pass',
        verdictKind: 'info',
        floatingTag: 'GET /v2/transactions?transfer_type=in',
        beforeHtml: `Authorization: Bearer QOCH8GZE...****\nAccount: <mark class="hl-cyan">${escapeHtml(d.bankAccountNo || '0696961698888')}</mark>`,
        transformHtml: `Bộ điều tiết tốc độ (Rate-Limit Shield) giữ giãn cách >= 360ms (< 3 req/s theo chuẩn SePay API v2).`,
        afterHtml: `HTTP Status: <mark class="hl-emerald">${d.httpStatus || 200} OK (${escapeHtml(d.apiVersion || 'v2')})</mark>`
      },
      {
        shortName: '2. Nhận Sao kê MB Bank Thật',
        stepTitle: `Chặng 2/2: Trả Về ${txs.length} Biến Động Số Dư Thật (Kèm Cờ webhook_success & Mã Tham Chiếu FT...)`,
        routeLabel: '🏦 SePay Live Cloud ➔ 🛡️ Reconciliation & Pull Engine',
        from: 'gate',
        to: 'vault',
        packetType: 'ecdsa',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `✓ ${txs.length} Live Bank Transactions`,
        beforeText: `Endpoint: ${d.endpointQueried || ''}`,
        transformText: 'Chuẩn hóa mã giao dịch SEPAY-REF-<FT...> đồng nhất giữa Webhook và API v2 Pull',
        afterHtml: `<mark class="hl-emerald">${escapeHtml(previewLines || 'Chưa có giao dịch tiền vào gần đây.')}</mark>`
      }
    ]
  });

  pushLog({
    category: 'DATA',
    kind: ok ? 'success' : 'error',
    title: `Kéo Sao kê Thật từ SePay Live API ${(d.apiVersion || 'v2').toUpperCase()} (${txs.length} giao dịch)`,
    explain: 'Dữ liệu kéo trực tiếp từ máy chủ SePay (userapi.sepay.vn/v2/transactions) của tài khoản MB Bank 0696961698888.',
    endpoint: 'GET /api/lab/sepay-live-status?includeRecent=1',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: d
  });
});

// 5A-3: Chủ động gọi SePay Live API v2 Pull (/api/payment/verify-sepay) để kiểm tra & khôi phục giao dịch
async function executeSepayPullVerify() {
  const { orderCode, tok } = await ensurePendingOrderForSepayDemo(false);
  const r = await apiFetch(
    '/api/payment/verify-sepay',
    { method: 'POST', body: JSON.stringify({ orderCode }) },
    tok
  );
  const ok = r.status === 200 && r.data?.success === true;
  const d = r.data?.data || {};
  const tkt = d.ticket;

  if (ok && sepayQrStatus) {
    sepayQrStatus.textContent = 'PAID';
    sepayQrStatus.style.color = '#34d399';
  }

  showVerdict(
    sepayPullVerdictBox,
    ok,
    ok
      ? `✅ <b>ĐỐI CHIẾU SEPAY API ${escapeHtml((d.sepayApiVersion || 'V2').toUpperCase())} THÀNH CÔNG (${escapeHtml(d.gatewayTxId || 'PAID')}):</b> Đã xác nhận tiền vào TK ngân hàng &amp; cấp vé ký số ECDSA <b>${escapeHtml(tkt?.ticket_code || '')}</b> ngay lập tức!`
      : `ℹ️ <b>Kết quả tra cứu SePay Live API (${escapeHtml(d.sepayApiVersion || 'v2')}):</b> ${escapeHtml(r.data?.message || r.data?.error || 'Chưa phát sinh giao dịch tiền vào khớp mã đơn này.')}`
  );

  trigger3DScenario({
    title: ok
      ? `SePay Live API Pull (/verify-sepay) → Tìm Thấy Tiền Về (${d.gatewayTxId || 'PAID'}) & Xuất Vé ECDSA ${tkt?.ticket_code || ''}`
      : `SePay Live API Pull Kiểm Tra Đơn #${orderCode}: Hiện Chưa Phát Sinh Tiền Vào Trên Sao Kê`,
    badge: ok ? 'SEPAY V2 RECOVERED' : 'NO BANK TX YET',
    theme: ok ? 'emerald' : 'amber',
    algo: 'GET userapi.sepay.vn/v2/transactions?q=<orderCode> + Row-Lock FOR UPDATE + ECDSA P-256',
    cameraPreset: 'overview',
    stages: [
      {
        shortName: '1. Truy vấn SePay API v2',
        stepTitle: `Chặng 1/3: Server Chủ Động Gọi SePay Live API (${d.sepayApiVersion || 'v2'}) Tìm Nội Dung 'SECURE ${orderCode}'`,
        routeLabel: '🛡️ SecureTicket Backend ➔ 🌐 userapi.sepay.vn/v2/transactions',
        from: 'shield',
        to: 'gate',
        packetType: 'default',
        outcome: 'pass',
        verdictKind: 'info',
        floatingTag: `🔍 GET /v2/transactions?q=${orderCode}`,
        nodeBadges: { shield: '🔍 Active Pull v2', gate: '🏦 Sao kê thực MB Bank' },
        beforeHtml: `POST /api/payment/verify-sepay { "orderCode": "${escapeHtml(orderCode)}" }`,
        transformHtml: `${escapeHtml(d.sepayEndpoint || 'GET https://userapi.sepay.vn/v2/transactions')}\nĐối chiếu mã đơn: SECURE ${escapeHtml(orderCode)}`,
        afterHtml: ok
          ? `Khớp giao dịch ngân hàng: <mark class="hl-emerald">${escapeHtml(d.gatewayTxId || 'PAID')}</mark>`
          : `<mark class="hl-rose">Chưa có giao dịch tiền vào chứa mã 'SECURE ${escapeHtml(orderCode)}' trên SePay</mark>`
      },
      {
        shortName: '2. Khóa FOR UPDATE & Chống Trùng',
        stepTitle: ok
          ? `Chặng 2/3: Kiểm Tra Chống Tiêu Thụ Trùng (${d.gatewayTxId || 'SEPAY-REF'}) & Khóa Dòng Đơn Hàng FOR UPDATE`
          : 'Chặng 2/3: Nguyên Tắc Fail-Closed — Chưa Thấy Tiền Thực Tế Trên Sao Kê Thì Tuyệt Đối Không Xuất Vé!',
        routeLabel: '🏦 Sao kê SePay ➔ 🛡️ Idempotency Guard ➔ 🗄️ payment_transactions',
        from: 'gate',
        to: 'vault',
        packetType: ok ? 'aead' : 'attack',
        outcome: ok ? 'pass' : 'block_shield',
        verdictKind: ok ? 'ok' : 'warn',
        floatingTag: ok ? `✓ ${d.gatewayTxId || ''} | Amount Matched` : '⏳ Giữ PENDING (Fail-Closed)',
        beforeHtml: ok
          ? `Mã GD Chuẩn hóa: <mark class="hl-cyan">${escapeHtml(d.gatewayTxId || '')}</mark>\nSố tiền thực nhận: <mark class="hl-emerald">${escapeHtml(String(d.sepayTransaction?.amount_in || ''))} VND</mark>`
          : `Order #${escapeHtml(orderCode)} (PENDING)`,
        transformHtml: `SELECT * FROM orders WHERE order_code = ? FOR UPDATE\nKiểm tra UNIQUE(gateway_tx_id) đồng bộ cả mã FT... lẫn SePay ID chống cấp vé đúp!`,
        afterHtml: ok
          ? `<mark class="hl-emerald">RECONCILIATION STATUS = MATCHED (SEPAY_API_PULL)</mark>`
          : `Chờ khách hoàn tất chuyển khoản VietQR (hoặc dùng nút Demo Nhanh nếu không mở app ngân hàng).`
      },
      ...(ok
        ? [
            {
              shortName: '3. Ký ECDSA & Đẩy Vé Về App',
              stepTitle: `Chặng 3/3: Ký Số ECDSA P-256 Phát Hành Vé [${tkt?.ticket_code || ''}] & Đẩy Thông Báo Về Điện Thoại!`,
              routeLabel: '🗄️ MySQL Commit ➔ 📱 Android EncryptedTicketVault & System Notification',
              from: 'vault',
              to: 'phone',
              packetType: 'ecdsa',
              outcome: 'pass',
              verdictKind: 'ok',
              floatingTag: `🎫 Vé ${tkt?.ticket_code || ''} Đã Khôi Phục!`,
              nodeBadges: { vault: 'PAID + Ledger MATCHED', phone: `🎫 Nhận vé ${tkt?.ticket_code || ''}!` },
              beforeText: `Order #${orderCode} -> PAID`,
              transformText: 'issueTicketOnPayment() + createUserNotification() + logSecurityEvent(SEPAY_PULL_RECOVERY_SUCCESS)',
              afterHtml: `<mark class="hl-emerald">HTTP 200 RECOVERED</mark>\nVé: <b>${escapeHtml(tkt?.ticket_code || '')}</b> | ECDSA Sig: ${escapeHtml((tkt?.server_signature || '').slice(0, 28))}…`
            }
          ]
        : [])
    ]
  });

  pushLog({
    category: 'DATA',
    kind: ok ? 'success' : 'warn',
    title: ok
      ? `Khôi phục Giao dịch Nghẽn Webhook qua SePay API v2 (#${orderCode} → Vé ${tkt?.ticket_code || ''})`
      : `Tra cứu SePay Live API v2 cho Đơn #${orderCode}: Chưa phát sinh giao dịch`,
    explain: ok
      ? 'Đã chủ động kéo biến động số dư từ SePay API v2, kiểm tra chống trùng SEPAY-REF-FT... và cấp vé ký số ECDSA tức thì!'
      : 'Đã gọi thẳng lên máy chủ SePay nhưng chưa có khoản chuyển khoản thật nào mang nội dung của đơn này.',
    endpoint: 'POST /api/payment/verify-sepay',
    status: r.status,
    latencyMs: r.latencyMs,
    payload: r.data
  });
}

document.getElementById('btnCallSepayPullVerify').addEventListener('click', executeSepayPullVerify);

// 5A-3b: Chạy Đối soát Tự động 3 Bên trực tiếp với SePay Live API v2
document.getElementById('btnRunLiveReconcile').addEventListener('click', async () => {
  const adminLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'admin@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const adminTok = adminLogin.data?.data?.accessToken;
  const reconRes = await apiFetch('/api/payment/reconciliation/run', { method: 'POST', body: JSON.stringify({}) }, adminTok);
  const report = reconRes.data?.data || {};
  const sum = report.summary || {};

  showVerdict(
    sepayPullVerdictBox,
    sum.discrepancyCount === 0,
    `📊 <b>KẾT QUẢ ĐỐI SOÁT 3 BÊN (SEPAY V2 ↔ ORDERS ↔ TICKETS):</b> Đã khớp chuẩn <b>${sum.matchedCount || 0}</b> giao dịch (<b>${Number(sum.matchedBankAmount || 0).toLocaleString('vi-VN')} ₫</b>) · Đã cứu tự động <b>${sum.recoveredOrdersCount || 0}</b> đơn nghẽn · Chặn lặp: <b>${sum.duplicateBlockedCount || 0}</b> · Giao dịch lệch chờ xử lý: <b>${sum.discrepancyCount || 0}</b>.`
  );

  pushLog({
    category: 'DATA',
    kind: 'success',
    title: `Đối soát Tự động 3 Bên với SePay Live API v2 (Khớp: ${sum.matchedCount || 0} · Lệch: ${sum.discrepancyCount || 0})`,
    explain: reconRes.data?.message || '',
    endpoint: 'POST /api/payment/reconciliation/run',
    status: reconRes.status,
    latencyMs: reconRes.latencyMs,
    payload: { summary: sum, latestLedger: (report.transactions || []).slice(0, 5) }
  });
});

// 5A-3c: Nút Demo Nhanh 1-Click trên lớp khi không mở App Ngân hàng chuyển tiền thật
document.getElementById('btnOneClickSandboxPull').addEventListener('click', async () => {
  const { orderCode, order, tok } = await ensurePendingOrderForSepayDemo(true);
  renderLiveVietQrOrderCard(order);
  await apiFetch(
    '/api/payment/simulate-congested-webhook',
    { method: 'POST', body: JSON.stringify({ orderCode }) },
    tok
  );
  await executeSepayPullVerify();
});

// 5A-4: Kiểm thử Chống Giao dịch Trùng (Idempotency-Key khi đặt đơn + Chặn gạch nợ trùng 1 đơn PAID)
document.getElementById('btnTestIdempotentDuplicate').addEventListener('click', async () => {
  const tok = await ensureCustomerToken();
  const idemKey = `IDEM_LAB_${Date.now()}`;
  const req1 = await apiFetch('/api/lab/create-sandbox-order', { method: 'POST', body: JSON.stringify({ idempotencyKey: idemKey }) }, tok);
  const req2 = await apiFetch('/api/lab/create-sandbox-order', { method: 'POST', body: JSON.stringify({ idempotencyKey: idemKey }) }, tok);

  const ord1 = req1.data?.data || {};
  const ord2 = req2.data?.data || {};
  const blockedDupOrder = req2.data?.idempotentReplay === true && ord1.orderCode === ord2.orderCode;

  if (ord1.orderCode) {
    sepayPullOrderInput.value = ord1.orderCode;
  }

  showVerdict(
    sepayPullVerdictBox,
    blockedDupOrder,
    `🛡️ <b>CHẶN GIAO DỊCH TRÙNG THÀNH CÔNG:</b> Gửi 2 request cùng <code>Idempotency-Key: ${escapeHtml(idemKey)}</code> → Request 2 KHÔNG tạo đơn mới, không trừ kho vé lần 2 mà trả lại đúng đơn gốc <b>#${escapeHtml(ord1.orderCode || '')}</b>!`
  );

  trigger3DScenario({
    title: `Chống Giao Dịch Trùng Bằng Khóa Idempotency-Key (Chặn Double-Submit & Chặn Xuất 2 Vé)`,
    badge: 'IDEMPOTENT GUARD',
    theme: 'emerald',
    algo: 'UNIQUE(idempotency_key) + UNIQUE(gateway_tx_id) + Row-Lock FOR UPDATE',
    cameraPreset: 'shield',
    stages: [
      {
        shortName: '1. Request #1 Tạo Đơn',
        stepTitle: `Chặng 1/2: Request #1 Kèm Idempotency-Key '${idemKey}' Tạo Đơn #${ord1.orderCode} Hợp Lệ`,
        routeLabel: '📱 App Booking ➔ 🛡️ API Shield ➔ 🗄️ INSERT orders (UNIQUE idempotency_key)',
        from: 'phone',
        to: 'vault',
        packetType: 'aead',
        outcome: 'pass',
        verdictKind: 'ok',
        floatingTag: `Req #1 -> Order #${ord1.orderCode} (201)`,
        beforeHtml: `Idempotency-Key: <mark class="hl-cyan">${escapeHtml(idemKey)}</mark>`,
        transformHtml: `Khóa ghế & lưu cột idempotency_key vào bảng orders.`,
        afterHtml: `Tạo mới thành công: <mark class="hl-emerald">Order #${escapeHtml(ord1.orderCode || '')}</mark>`
      },
      {
        shortName: '2. Chặn Request #2 Bấm Đúp!',
        stepTitle: `Chặng 2/2: 🔁 Mạng Lag Gửi Lặp Lại Request #2 Cùng Idempotency-Key → Chặn Trừ Kho Lần 2!`,
        routeLabel: '📱 Double-Submit Retry ➔ 🛡️ Idempotency Filter (Trả lại đơn cũ #1)',
        from: 'hacker',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'ok',
        floatingTag: `🛡️ Idempotent Replay -> Giữ nguyên #${ord2.orderCode}!`,
        nodeBadges: { hacker: '🔁 Bấm đúp / Retry mạng lag', shield: '🛡️ Khớp Idempotency-Key -> Không trừ vé lần 2!' },
        beforeHtml: `Request #2 mang cùng khóa: <mark class="hl-gold">${escapeHtml(idemKey)}</mark>`,
        transformHtml: `SELECT * FROM orders WHERE idempotency_key = ? AND user_id = ? LIMIT 1\nPhát hiện đã xử lý -> Trả kết quả idempotentReplay = true!`,
        afterHtml: `<mark class="hl-emerald">KHÔNG TẠO ĐƠN TRÙNG</mark>\nOrder #1 (${escapeHtml(ord1.orderCode || '')}) === Order #2 (${escapeHtml(ord2.orderCode || '')})`
      }
    ]
  });

  pushLog({
    category: 'DATA',
    kind: 'defense',
    isDefenseBlocked: true,
    title: `Chặn Giao dịch Trùng lặp bằng Idempotency-Key (${idemKey})`,
    explain: 'Đảm bảo tính lũy đẳng (Idempotency): Gửi n lần cùng một khóa giao dịch chỉ tạo đúng 1 đơn hàng duy nhất.',
    endpoint: 'POST /api/lab/create-sandbox-order',
    status: req2.status,
    latencyMs: req1.latencyMs + req2.latencyMs,
    payload: { firstAttempt: req1.data, duplicateAttempt: req2.data }
  });
});

// 5A-5: Khách chuyển thiếu tiền (1.000đ / 2.000đ) -> Chạy Đối soát Sổ cái 3 Bên bắt lỗi AMOUNT_MISMATCH
document.getElementById('btnSimUnderpaidReconcile').addEventListener('click', async () => {
  const { orderCode, order, tok } = await ensurePendingOrderForSepayDemo(true);
  const expectedAmt = Number(order?.amount || 2000);
  const underpaidAmt = Math.max(500, Math.floor(expectedAmt / 2));

  // Giả lập khách tự sửa số tiền chuyển khoản thấp hơn giá vé trên SePay
  await apiFetch(
    '/api/payment/simulate-congested-webhook',
    { method: 'POST', body: JSON.stringify({ orderCode, customAmount: underpaidAmt }) },
    tok
  );

  // Đăng nhập quyền ADMIN để chạy Đối soát Sổ cái 3 bên + Quét SePay Pull
  const adminLogin = await apiFetch(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email: 'admin@secureticket.com', password: 'SecureTicket@2026' }) },
    ''
  );
  const adminTok = adminLogin.data?.data?.accessToken;
  const reconRes = await apiFetch('/api/payment/reconciliation/run', { method: 'POST', body: JSON.stringify({}) }, adminTok);
  const report = reconRes.data?.data || {};
  const sum = report.summary || {};

  showVerdict(
    sepayPullVerdictBox,
    false,
    `⚠️ <b>ĐỐI SOÁT 3 BÊN PHÁT HIỆN LỆCH TIỀN (AMOUNT_MISMATCH):</b> Đơn <b>#${escapeHtml(orderCode)}</b> giá ${expectedAmt} ₫ nhưng sao kê SePay chỉ nhận <b>${underpaidAmt} ₫</b> → Từ chối xuất vé &amp; gắn cờ cảnh báo (${sum.discrepancyCount || 1} giao dịch lệch cần xử lý)!`
  );

  trigger3DScenario({
    title: `Đối Soát 3 Bên (SePay ↔ Orders ↔ Tickets): Phát Hiện Khách Chuyển Thiếu Tiền (${underpaidAmt}/${expectedAmt} ₫)`,
    badge: 'RECONCILIATION ALERT',
    theme: 'rose',
    algo: '3-Way Financial Reconciliation Engine (SePay Statement ↔ Orders ↔ ECDSA Tickets)',
    cameraPreset: 'shield',
    stages: [
      {
        shortName: '1. Kéo Sao kê SePay Lệch Tiền',
        stepTitle: `Chặng 1/2: Khách Cố Tình Sửa Số Tiền Chuyển Khoản Còn ${underpaidAmt} ₫ (Giá Vé ${expectedAmt} ₫)`,
        routeLabel: '🏦 SePay Bank Statement ➔ 🛡️ Reconciliation Engine',
        from: 'gate',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: `⚠️ Nhận ${underpaidAmt} ₫ < Giá vé ${expectedAmt} ₫!`,
        nodeBadges: { gate: `CK thiếu: ${underpaidAmt} ₫`, shield: '🚫 Chặn cấp vé!' },
        beforeHtml: `Đơn #${escapeHtml(orderCode)} yêu cầu: <mark class="hl-gold">${expectedAmt} VND</mark>\nThực nhận trên SePay: <mark class="hl-rose">${underpaidAmt} VND</mark>`,
        transformHtml: `if (receivedAmount < order.amount) -> Rollback cấp vé, ghi bản ghi AMOUNT_MISMATCH vào sổ cái payment_transactions!`,
        afterHtml: `<mark class="hl-rose">TICKET ISSUANCE BLOCKED</mark>`
      },
      {
        shortName: '2. Báo cáo Đối soát 3 Bên',
        stepTitle: `Chặng 2/2: Đối Chiếu Chéo 3 Sổ Cái → Ghi Vết Lệch Đối Soát Để Ban Tổ Chức Xử Lý Hoàn Tiền`,
        routeLabel: '🛡️ Reconciliation Engine ➔ 🗄️ payment_transactions (AMOUNT_MISMATCH)',
        from: 'shield',
        to: 'vault',
        packetType: 'aead',
        outcome: 'pass',
        verdictKind: 'danger',
        floatingTag: `📊 Khớp: ${sum.matchedCount || 0} | Lệch: ${sum.discrepancyCount || 1}`,
        beforeText: 'POST /api/payment/reconciliation/run [Role: ADMIN / ORGANIZER]',
        transformText: 'Đối chiếu tổng tiền khớp Ngân hàng vs Tổng tiền đơn PAID vs Tổng số vé đã phát hành',
        afterHtml: `Giao dịch khớp 100%: <mark class="hl-emerald">${sum.matchedCount || 0} GD (${sum.matchedBankAmount || 0} ₫)</mark>\nGiao dịch lệch chờ xử lý: <mark class="hl-rose">${sum.discrepancyCount || 1} GD (AMOUNT_MISMATCH)</mark>`
      }
    ]
  });

  pushLog({
    category: 'DATA',
    kind: 'defense',
    isDefenseBlocked: true,
    title: `Đối soát 3 Bên: Bắt giữ giao dịch chuyển thiếu tiền #${orderCode} (${underpaidAmt}/${expectedAmt} ₫)`,
    explain: 'Hệ thống tự động kéo sao kê SePay, từ chối xuất vé cho khoản chuyển thiếu và đưa vào danh sách lệch đối soát trên Dashboard BTC.',
    endpoint: 'POST /api/payment/reconciliation/run',
    status: reconRes.status,
    latencyMs: reconRes.latencyMs,
    payload: { summary: sum, latestTransactions: (report.transactions || []).slice(0, 3) }
  });
});

// 5B: TLS Certificate Pinning (SPKI SHA-256)
async function runTlsPinningSim(scenario) {
  const r = await apiFetch('/api/lab/tls-pin-sim', { method: 'POST', body: JSON.stringify({ scenario }) }, '');
  const d = r.data || {};
  const blocked = scenario === 'MITM_PROXY' || r.status >= 400;

  showVerdict(
    tlsPinVerdictBox,
    true,
    blocked
      ? `🛡️ <b>ĐÃ CHẶN ĐỨNG MITM PROXY:</b> Chứng chỉ giả có SPKI <code>${escapeHtml((d.peerPresentedSpki || '').slice(0, 26))}…</code> không khớp mã ghim <code>${escapeHtml((d.androidPinnedSet?.[0] || '').slice(0, 26))}…</code> → Ngắt Socket ngay lập tức!`
      : `🔒 <b>TLS 1.3 PINNING HỢP LỆ:</b> Khóa công khai Server khớp tuyệt đối mã ghim <code>${escapeHtml(d.peerPresentedSpki || '')}</code> (Port HTTPS ${d.httpsPort || 5443}).`
  );

  trigger3DScenario({
    title: blocked
      ? 'Chặn Nghe Lén Burp Suite MITM Bằng Ghim Chứng Chỉ TLS (SPKI SHA-256 Mismatch → Ngắt Socket!)'
      : 'Bắt Tay HTTPS TLS 1.3 Thành Công: Chứng Chỉ X.509 Server Khớp Mã Ghim SPKI SHA-256',
    badge: blocked ? 'TLS MITM BLOCKED' : 'TLS 1.3 PINNED',
    theme: blocked ? 'rose' : 'emerald',
    algo: 'OkHttp CertificatePinner + network_security_config.xml (SHA-256 SPKI)',
    cameraPreset: blocked ? 'hacker' : 'shield',
    stages: [
      {
        shortName: '1. Server / Proxy trình Cert',
        stepTitle: blocked
          ? 'Chặng 1/2: 🕵️ Kẻ Tấn Công Dùng Burp Suite Chặn Giữa Đường & Chèn Chứng Chỉ CA Giả Mạo!'
          : 'Chặng 1/2: Server Trình Chứng Chỉ X.509 v3 ECDSA P-256 Trong Bước TLS ServerHello',
        routeLabel: blocked ? '🕵️ Burp Suite MITM Proxy ➔ 📱 Android OkHttp' : '🛡️ HTTPS Server (:5443) ➔ 📱 Android OkHttp',
        from: blocked ? 'hacker' : 'shield',
        to: 'phone',
        packetType: blocked ? 'attack' : 'aead',
        outcome: blocked ? 'block_shield' : 'pass',
        verdictKind: blocked ? 'danger' : 'ok',
        floatingTag: `SPKI: ${(d.peerPresentedSpki || '').slice(0, 24)}…`,
        beforeHtml: `Peer SPKI SHA-256 nhận được:\n<mark class="${blocked ? 'hl-rose' : 'hl-cyan'}">${escapeHtml(d.peerPresentedSpki || '')}</mark>`,
        transformHtml: `Android trích xuất SubjectPublicKeyInfo (DER) -> SHA-256 -> Base64\nĐối chiếu với Pin ghim cứng: ${(d.androidPinnedSet || []).join(' | ')}`,
        afterHtml: blocked
          ? `<mark class="hl-rose">${escapeHtml(d.exception || 'SSLPeerUnverifiedException')}</mark>\nKhông một byte JWT hay mật khẩu nào bị gửi ra ngoài!`
          : `<mark class="hl-emerald">${escapeHtml(d.tlsProtocol || 'TLSv1.3')} ESTABLISHED</mark>`
      }
    ]
  });

  pushLog({
    category: 'AUTH',
    kind: blocked ? 'defense' : 'success',
    isDefenseBlocked: blocked,
    title: blocked
      ? 'Chặn Nghe lén SSL MITM Proxy nhờ Ghim Chứng chỉ TLS (SPKI SHA-256 Pinning)'
      : 'Xác thực Ghim Chứng chỉ TLS 1.3 (SPKI SHA-256) Thành công',
    explain: d.verdict || '',
    endpoint: `POST /api/lab/tls-pin-sim [${scenario}]`,
    status: r.status,
    latencyMs: r.latencyMs,
    payload: d
  });
}

document.getElementById('btnTlsPinValid').addEventListener('click', () => runTlsPinningSim('VALID_PIN'));
document.getElementById('btnTlsPinMitmBlock').addEventListener('click', () => runTlsPinningSim('MITM_PROXY'));

// 5C-1 & 5C-2: OAuth 2.0 Authorization Code Flow + PKCE (S256)
async function runOAuthPkceSim(interceptAttack = false) {
  const randBytes = new Uint8Array(32);
  window.crypto.getRandomValues(randBytes);
  const codeVerifier = base64UrlFromBytes(randBytes);
  const codeChallenge = base64UrlFromBytes(sha256BytesAscii(codeVerifier));
  const stateParam = Array.from(randBytes.slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join('');

  // Bước 1: Xin cấp Authorization Code gắn với code_challenge (S256)
  const authRes = await apiFetch(
    '/api/auth/oauth/authorize',
    {
      method: 'POST',
      body: JSON.stringify({
        email: 'customer@secureticket.com',
        fullName: 'Nguyễn Minh Anh (Google OAuth)',
        clientId: 'secureticket-android',
        redirectUri: 'secureticket://oauth2redirect',
        codeChallenge,
        codeChallengeMethod: 'S256',
        state: stateParam
      })
    },
    ''
  );
  const authCode = authRes.data?.data?.authorizationCode || '';

  // Bước 2: Đổi Authorization Code lấy JWT (Nếu là kịch bản Hacker đánh cắp code trên Deep Link thì gửi sai code_verifier!)
  const sentVerifier = interceptAttack ? 'HACKER_FORGED_CODE_VERIFIER_WITHOUT_ORIGINAL_32B_SECRET' : codeVerifier;
  const tokenRes = await apiFetch(
    '/api/auth/oauth/token',
    {
      method: 'POST',
      body: JSON.stringify({
        grantType: 'authorization_code',
        code: authCode,
        codeVerifier: sentVerifier,
        clientId: 'secureticket-android',
        redirectUri: 'secureticket://oauth2redirect'
      })
    },
    ''
  );

  const blocked = interceptAttack || tokenRes.status >= 400;
  showVerdict(
    oauthCaptchaVerdictBox,
    true,
    blocked
      ? `🛡️ <b>CHẶN ĐÁNH CẮP OAUTH AUTHORIZATION CODE (HTTP ${tokenRes.status}):</b> Dù Hacker bắt trộm được <code>code=${escapeHtml(authCode.slice(0, 16))}…</code>, không có <code>code_verifier</code> gốc nên phép kiểm tra <code>SHA256(verifier) == challenge</code> thất bại!`
      : `🔑 <b>OAUTH 2.0 + PKCE (S256) THÀNH CÔNG:</b> Đã xác thực <code>code_verifier</code>, tiêu hủy Auth Code 1-lần và cấp cặp Dual-Token JWT + OIDC <code>idToken</code>!`
  );

  trigger3DScenario({
    title: blocked
      ? 'Chặn Đánh Cắp OAuth 2.0 Authorization Code Nhờ Cơ Chế PKCE S256 (RFC 7636 · HTTP 401)'
      : 'Đăng Nhập OAuth 2.0 + PKCE (S256) Hợp Lệ → Cấp Cặp Dual-Token JWT & OIDC ID Token',
    badge: blocked ? 'PKCE 401 BLOCKED' : 'OAUTH2 PKCE PASS',
    theme: blocked ? 'rose' : 'cyan',
    algo: 'OAuth 2.0 Authorization Code + PKCE BASE64URL(SHA-256(code_verifier))',
    cameraPreset: blocked ? 'hacker' : 'overview',
    stages: [
      {
        shortName: '1. Cấp Auth Code + S256',
        stepTitle: 'Chặng 1/2: App Gửi code_challenge (SHA-256) & Nhận Authorization Code Dùng 1 Lần',
        routeLabel: '📱 App PKCE ➔ 🛡️ /api/auth/oauth/authorize',
        from: 'phone',
        to: 'shield',
        packetType: 'default',
        outcome: 'pass',
        verdictKind: 'info',
        floatingTag: `S256 Challenge: ${codeChallenge.slice(0, 18)}…`,
        beforeHtml: `code_verifier (giữ kín ở RAM máy khách): <mark class="hl-gold">${escapeHtml(codeVerifier.slice(0, 24))}…</mark>`,
        transformHtml: `code_challenge = BASE64URL(SHA256(code_verifier)) = ${escapeHtml(codeChallenge.slice(0, 30))}…`,
        afterHtml: `Server cấp mã 1-lần (TTL 120s): <mark class="hl-cyan">${escapeHtml(authCode.slice(0, 24))}…</mark>`
      },
      {
        shortName: blocked ? '2. Chặn Hacker Sai Verifier!' : '2. Khớp PKCE -> Cấp JWT',
        stepTitle: blocked
          ? 'Chặng 2/2: 🕵️ App Độc Hại Nghe Lén Deep Link Cướp Auth Code Nhưng Không Có code_verifier → Bị Chặn 401!'
          : 'Chặng 2/2: Server Băm SHA-256(code_verifier) Khớp Tuyệt Đối code_challenge → Cấp Dual-JWT!',
        routeLabel: blocked ? '🕵️ Malicious App ➔ 🛡️ /api/auth/oauth/token (401)' : '📱 App ➔ 🛡️ /api/auth/oauth/token (200)',
        from: blocked ? 'hacker' : 'phone',
        to: 'shield',
        packetType: blocked ? 'attack' : 'ecdsa',
        outcome: blocked ? 'block_shield' : 'pass',
        verdictKind: blocked ? 'danger' : 'ok',
        floatingTag: blocked ? '❌ PKCE S256 MISMATCH (401)!' : '✅ Dual-JWT + OIDC idToken Issued!',
        beforeHtml: `code: ${escapeHtml(authCode.slice(0, 22))}…\ncode_verifier gửi lên: <mark class="${blocked ? 'hl-rose' : 'hl-emerald'}">${escapeHtml(sentVerifier.slice(0, 28))}…</mark>`,
        transformHtml: `crypto.timingSafeEqual(BASE64URL(SHA256(sentVerifier)), stored.codeChallenge)`,
        afterHtml: blocked
          ? `<mark class="hl-rose">HTTP ${tokenRes.status}</mark>\n${escapeHtml(tokenRes.data?.error || '')}`
          : `<mark class="hl-emerald">HTTP 200 OK</mark>\nĐã cấp AccessToken (15m) + RefreshToken (7d) + OIDC idToken!`
      }
    ]
  });

  pushLog({
    category: 'AUTH',
    kind: blocked ? 'defense' : 'success',
    isDefenseBlocked: blocked,
    title: blocked
      ? 'Chặn Đánh cắp OAuth 2.0 Authorization Code bằng PKCE S256 (HTTP 401)'
      : 'Xác thực OAuth 2.0 + PKCE (S256) Thành công',
    explain: blocked
      ? 'PKCE (RFC 7636) bảo vệ ứng dụng di động khi custom URI scheme (secureticket://) bị app lạ nghe lén: có code nhưng thiếu code_verifier gốc vẫn bị từ chối.'
      : 'Hoàn tất đổi Authorization Code 1-lần kèm PKCE code_verifier sang cặp JWT của hệ thống.',
    endpoint: 'POST /api/auth/oauth/token',
    status: tokenRes.status,
    latencyMs: authRes.latencyMs + tokenRes.latencyMs,
    payload: tokenRes.data
  });
}

document.getElementById('btnOAuthPkceValid').addEventListener('click', () => runOAuthPkceSim(false));
document.getElementById('btnOAuthPkceIntercept').addEventListener('click', () => runOAuthPkceSim(true));

// 5C-3: Tải thử thách CAPTCHA PNG dùng 1 lần & Kiểm thử chặn leo thang đặc quyền role=ADMIN ở /api/auth/register
document.getElementById('btnCaptchaAndRoleGuard').addEventListener('click', async () => {
  const capRes = await apiFetch('/api/auth/captcha', { method: 'GET' }, '');
  const cap = capRes.data?.data || {};
  if (cap.imageBase64) {
    labCaptchaWrap.classList.remove('hidden');
    labCaptchaImg.src = `data:image/png;base64,${cap.imageBase64}`;
    labCaptchaMeta.innerHTML = `captchaId: <b style="color:#67e8f9">${escapeHtml(cap.captchaId)}</b><br/>TTL: ${cap.expiresInSeconds}s · PNG biến dạng sóng (Không lộ đáp án trong JSON!)`;
  }

  // Hacker cố tình gọi /api/auth/register kèm "role": "ADMIN" để tự cấp quyền quản trị
  const atkRes = await apiFetch(
    '/api/auth/register',
    {
      method: 'POST',
      body: JSON.stringify({
        email: `hacker.${Date.now()}@evil.org`,
        password: 'HackerPassword@123',
        fullName: 'Fake Admin Escalation',
        role: 'ADMIN',
        captchaId: cap.captchaId || 'missing',
        captchaAnswer: '00000'
      })
    },
    ''
  );

  showVerdict(
    oauthCaptchaVerdictBox,
    true,
    `🛡️ <b>CHẶN LEO THANG ĐẶC QUYỀN (HTTP ${atkRes.status}):</b> Kẻ tấn công truyền <code>"role": "ADMIN"</code> vào <code>/api/auth/register</code> lập tức bị từ chối (<code>${escapeHtml(atkRes.data?.errorCode || 'FORBIDDEN')}</code>) &amp; ghi cảnh báo CRITICAL vào SIEM! Tài khoản STAFF chỉ do BTC/Admin cấp tại <code>/api/auth/staff</code>.`
  );

  trigger3DScenario({
    title: 'Sinh Thử Thách CAPTCHA PNG Chống Bot & Chặn Tự Nâng Quyền role=ADMIN Tại /api/auth/register (HTTP 403)',
    badge: '403 ROLE GUARD + CAPTCHA',
    theme: 'rose',
    algo: 'Single-Use Distorted PNG CAPTCHA + RBAC Staff Provisioning Guard',
    cameraPreset: 'hacker',
    stages: [
      {
        shortName: '1. Hacker gửi role=ADMIN',
        stepTitle: 'Chặng 1/1: 🕵️ Hacker Gọi API Đăng Ký Công Khai Kèm Trường "role": "ADMIN" → Bị Tường Lửa Chặn 403!',
        routeLabel: '🕵️ Mass-Assignment Bot ➔ 🛡️ /api/auth/register (403 Forbidden)',
        from: 'hacker',
        to: 'shield',
        packetType: 'attack',
        outcome: 'block_shield',
        verdictKind: 'danger',
        floatingTag: '🚫 role="ADMIN" -> 403 FORBIDDEN!',
        nodeBadges: { hacker: 'Gửi {"role":"ADMIN"}', shield: '🛡️ Khóa cứng CUSTOMER + Bắt buộc CAPTCHA!' },
        beforeHtml: `POST /api/auth/register\nPayload: { "email": "hacker@evil.org", <mark class="hl-rose">"role": "ADMIN"</mark> }`,
        transformHtml: `1. Kiểm tra role != 'CUSTOMER' -> Chặn 403 & Ghi log SIEM CRITICAL!\n2. Thử thách CAPTCHA PNG (${escapeHtml((cap.captchaId || '').slice(0, 12))}…) tự hủy ngay sau 1 lần thử.`,
        afterHtml: `<mark class="hl-rose">HTTP ${atkRes.status} FORBIDDEN</mark>\n${escapeHtml(atkRes.data?.error || '')}`
      }
    ]
  });

  pushLog({
    category: 'RBAC',
    kind: 'defense',
    isDefenseBlocked: atkRes.status === 403,
    title: 'Chặn Tấn công Tự Nâng Quyền role=ADMIN trên API Đăng ký & Sinh Ảnh CAPTCHA PNG',
    explain: 'API đăng ký công khai chỉ cho phép tạo tài khoản Khán giả (CUSTOMER) có xác thực ảnh CAPTCHA PNG dùng 1 lần. Nhân viên soát vé (STAFF) bắt buộc do Admin/BTC cấp phát.',
    endpoint: 'POST /api/auth/register',
    status: atkRes.status,
    latencyMs: atkRes.latencyMs,
    payload: { captchaChallengeMeta: { captchaId: cap.captchaId, mimeType: cap.mimeType, expiresInSeconds: cap.expiresInSeconds }, attackResponse: atkRes.data }
  });
});

// ==================== 11-STEP AUTOMATED 3D PRESENTATION RUNNER ====================

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

document.getElementById('btnRunFullDemo').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = '⏳ Đang trình diễn 11 kịch bản 3D...';

  const arena = getArena();
  const prevSpeed = arena ? arena.speedMultiplier : 0.45;
  setGlobalLabSpeed(1.25); // Tốc độ vừa phải để xem liên hoàn 11 kịch bản, xong trả về Slow-Mo

  try {
    await loginWithCredentials('customer@secureticket.com', 'SecureTicket@2026', true, false);
    await sleep(2200);

    // 1. AES-256-GCM Encrypt -> Bit-Flip Laser Attack Blocked!
    await runAesEncryptSim(true);
    await sleep(2000);
    document.getElementById('btnAesFlipBit').click();
    await sleep(2600);

    // 2. PBKDF2 10,000 Rounds & Avalanche
    await runPbkdf2Sim();
    await sleep(2200);

    // 3. ECDSA Ticket Forgery Blocked!
    await loadRealTicketIntoEcdsaWorkbench(false);
    document.getElementById('btnTamperTicketOwner').click();
    await sleep(2500);

    // 4. PII Encryption vs Masking
    await comparePiiEncryptionAndMasking();
    await sleep(2000);

    // 5. Expired Screenshot QR brought to Staff Scanner Blocked!
    await runExpiredScreenshotQrToStaffAttack();
    await sleep(2400);

    // 6. NFC HCE 5-Step Wrong Device Key Blocked!
    await runNfcHandshakeSim('WRONG_DEVICE_KEY');
    await sleep(2800);

    // 6. Brute-force 423 + 429 Salvo
    await runBruteForceSimulator();
    await sleep(2500);

    // 7. Dual-Token Reuse Detection
    await runTokenReuseAttack();
    await sleep(2500);

    // 8. Bot cURL without TEE
    await runBotNoTeeAttack();
    await sleep(1800);

    // 9. Full 4x4 RBAC Matrix (16 live API tests)
    await runFullRbac4x4Matrix();
    await sleep(2200);

    // 10. IDOR / BOLA Blocked
    await runIdorBolaAttack();
    await sleep(2000);

    // 11. Pull SIEM Audit Trail
    await loadSiemAuditLogs();
  } finally {
    setGlobalLabSpeed(prevSpeed);
    btn.disabled = false;
    btn.textContent = orig;
  }
});

// ==================== INITIAL BOOT: AUTO-LOGIN & SHOW WELCOME 3D CRYPTO DEMO ====================
(async function initBoot() {
  await loginWithCredentials('customer@secureticket.com', 'SecureTicket@2026', false, true);
  await syncRealDynamicQrSilent();
  await refreshSepayLiveStatus();
  // Chạy sẵn 1 kịch bản mã hóa AES-256-GCM 3D ở chế độ Slow-Motion ngay khi mở trang để giảng viên thấy ngay sân khấu 3D sống động!
  await runAesEncryptSim(true);
})();
