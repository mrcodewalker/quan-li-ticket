// SecureTicket — 3D Cyber Security & Cryptographic Choreographer (Three.js r160, CSP-safe 'self')
import * as THREE from '/vendor/three.module.min.js';

const COLORS = {
  cyan: 0x22d3ee,
  blue: 0x3b82f6,
  emerald: 0x10b981,
  amber: 0xf59e0b,
  rose: 0xf43f5e,
  purple: 0xa855f7,
  gold: 0xfacc15,
  slate: 0x1e293b,
  white: 0xf8fafc
};

const NODE_POS = {
  phone:  new THREE.Vector3(-9.6, 1.5,  1.1),
  gate:   new THREE.Vector3(-2.6, 1.3,  4.9),
  hacker: new THREE.Vector3(-2.3, 3.6, -4.7),
  shield: new THREE.Vector3( 4.1, 1.7,  0.0),
  vault:  new THREE.Vector3( 9.9, 1.7, -0.3)
};

const CAMERA_PRESETS = {
  overview: { theta: 0.04,  phi: 1.06, radius: 22.5, target: new THREE.Vector3(0.2, 1.4, 0.3) },
  tee:      { theta: -0.45, phi: 1.12, radius: 9.2,  target: new THREE.Vector3(-9.4, 1.5, 1.1) },
  gate:     { theta: -0.15, phi: 1.08, radius: 10.2, target: new THREE.Vector3(-4.8, 1.3, 3.6) },
  hacker:   { theta: 0.28,  phi: 0.92, radius: 14.5, target: new THREE.Vector3(-1.0, 2.1, -1.5) },
  shield:   { theta: 0.35,  phi: 1.10, radius: 11.4, target: new THREE.Vector3(6.6, 1.7, -0.1) }
};

class CyberSecurityArena3D {
  constructor() {
    this.container = document.getElementById('arena3dViewport');
    this.overlayLayer = document.getElementById('arenaOverlayLayer');
    this.packetCallout = document.getElementById('floatingPacketTag');
    this.bannerTitleEl = document.getElementById('arenaScenarioTitle');
    this.bannerStateEl = document.getElementById('arenaScenarioBadge');

    this.speedMultiplier = 0.45; // Default Slow-Motion for clear lecturer visibility!
    this.isPaused = false;
    this.isCompleted = false;
    this.webglReady = false;

    // Active timeline choreography state
    this.currentScenario = null;
    this.stageIndex = -1;
    this.stageProgress = 0; // 0.0 -> 1.0
    this.stageBaseDurationSec = 2.1;
    this.onStageChangeCallback = null;
    this.onProgressCallback = null;

    // Visual effects lists
    this.activePackets = [];
    this.explosions = [];
    this.shockwaves = [];
    this.nfcWaves = [];
    this.laserBeam = null;
    this.cameraShake = 0;

    // Node meshes & status badges
    this.nodes = {};
    this.nodeLabels = {};
    this.conduits = {};

    // Camera orbit state
    this.camCur = {
      theta: CAMERA_PRESETS.overview.theta,
      phi: CAMERA_PRESETS.overview.phi,
      radius: CAMERA_PRESETS.overview.radius,
      target: CAMERA_PRESETS.overview.target.clone()
    };
    this.camGoal = {
      theta: CAMERA_PRESETS.overview.theta,
      phi: CAMERA_PRESETS.overview.phi,
      radius: CAMERA_PRESETS.overview.radius,
      target: CAMERA_PRESETS.overview.target.clone()
    };

    this.clock = new THREE.Clock();
    this.elapsedTotal = 0;

    if (this.container) {
      this.initScene();
    }
  }

  initScene() {
    try {
      const w = Math.max(320, this.container.clientWidth || 720);
      const h = Math.max(260, this.container.clientHeight || 360);

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x040814);
      this.scene.fog = new THREE.FogExp2(0x040814, 0.017);

      this.camera = new THREE.PerspectiveCamera(44, w / h, 0.1, 140);
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      this.renderer.setSize(w, h);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.18;

      this.container.insertBefore(this.renderer.domElement, this.container.firstChild);

      this.buildLights();
      this.buildEnvironment();
      this.buildAllNodes();
      this.buildNetworkConduits();
      this.buildNodeHtmlLabels();
      this.bindOrbitInteractions();

      window.addEventListener('resize', () => this.handleResize());
      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => this.handleResize()).observe(this.container);
      }

      this.webglReady = true;
      this.animate();
    } catch (err) {
      console.warn('[CyberArena3D] WebGL fallback mode:', err);
      this.webglReady = false;
      if (this.container) {
        const fb = document.createElement('div');
        fb.className = 'webgl-fallback-note';
        fb.textContent = 'Trình duyệt đang tắt tăng tốc phần cứng WebGL — Chế độ X-Ray Data Pipeline 2D vẫn hoạt động đầy đủ.';
        this.container.appendChild(fb);
      }
    }
  }

  buildLights() {
    const ambient = new THREE.AmbientLight(0x8ab4f8, 0.72);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(8, 18, 12);
    this.scene.add(keyLight);

    this.teePointLight = new THREE.PointLight(COLORS.emerald, 2.2, 9);
    this.teePointLight.position.copy(NODE_POS.phone);
    this.scene.add(this.teePointLight);

    this.hackerPointLight = new THREE.PointLight(COLORS.rose, 1.2, 10);
    this.hackerPointLight.position.copy(NODE_POS.hacker);
    this.scene.add(this.hackerPointLight);

    this.shieldPointLight = new THREE.PointLight(COLORS.cyan, 2.5, 11);
    this.shieldPointLight.position.copy(NODE_POS.shield);
    this.scene.add(this.shieldPointLight);

    this.vaultPointLight = new THREE.PointLight(COLORS.gold, 1.9, 9);
    this.vaultPointLight.position.copy(NODE_POS.vault);
    this.scene.add(this.vaultPointLight);
  }

  buildEnvironment() {
    // Cyber perspective grid floor
    const grid = new THREE.GridHelper(46, 46, 0x1e3a8a, 0x0f1d3a);
    grid.position.y = -0.55;
    grid.material.transparent = true;
    grid.material.opacity = 0.52;
    this.scene.add(grid);

    // Subtle reflective dark floor plate
    const floorGeo = new THREE.PlaneGeometry(54, 34);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x050b1a,
      roughness: 0.35,
      metalness: 0.75,
      transparent: true,
      opacity: 0.86
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.57;
    this.scene.add(floor);

    // Ambient floating cyber dust particles
    const count = 210;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const palette = [new THREE.Color(COLORS.cyan), new THREE.Color(COLORS.blue), new THREE.Color(COLORS.emerald), new THREE.Color(COLORS.purple)];
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 38;
      positions[i * 3 + 1] = Math.random() * 10 - 0.2;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 22;
      const c = palette[i % palette.length];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const pMat = new THREE.PointsMaterial({
      size: 0.11,
      vertexColors: true,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending
    });
    this.ambientStars = new THREE.Points(pGeo, pMat);
    this.scene.add(this.ambientStars);
  }

  createPedestal(pos, colorHex, radius = 1.65) {
    const group = new THREE.Group();
    group.position.set(pos.x, -0.52, pos.z);

    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius * 1.12, 0.12, 32),
      new THREE.MeshStandardMaterial({ color: 0x0d182f, metalness: 0.8, roughness: 0.25 })
    );
    group.add(base);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.84, radius * 0.98, 36),
      new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    group.add(ring);

    this.scene.add(group);
    return ring;
  }

  buildAllNodes() {
    // 1. ANDROID DEVICE + TRANSPARENT HARDWARE TEE / STRONGBOX CORE
    const phoneGroup = new THREE.Group();
    phoneGroup.position.copy(NODE_POS.phone);
    phoneGroup.rotation.y = 0.36;
    phoneGroup.rotation.z = -0.05;

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.85,
      roughness: 0.22,
      transparent: true,
      opacity: 0.55
    });
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.95, 3.45, 0.24), frameMat);
    phoneGroup.add(chassis);

    const chassisEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.98, 3.48, 0.26)),
      new THREE.LineBasicMaterial({ color: COLORS.cyan, transparent: true, opacity: 0.85 })
    );
    phoneGroup.add(chassisEdges);

    // Translucent glass screen revealing the TEE chip inside
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(1.76, 3.15),
      new THREE.MeshBasicMaterial({ color: 0x0ea5e9, transparent: true, opacity: 0.14, side: THREE.DoubleSide })
    );
    glass.position.z = 0.14;
    phoneGroup.add(glass);

    // Hardware TEE / StrongBox Glowing Crystal Core inside phone
    const teeCoreMat = new THREE.MeshStandardMaterial({
      color: COLORS.emerald,
      emissive: COLORS.emerald,
      emissiveIntensity: 0.95,
      metalness: 0.3,
      roughness: 0.15
    });
    const teeCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.46, 0), teeCoreMat);
    phoneGroup.add(teeCore);

    const teeRing1 = new THREE.Mesh(
      new THREE.TorusGeometry(0.72, 0.026, 12, 36),
      new THREE.MeshBasicMaterial({ color: COLORS.emerald })
    );
    const teeRing2 = new THREE.Mesh(
      new THREE.TorusGeometry(0.92, 0.02, 12, 36),
      new THREE.MeshBasicMaterial({ color: COLORS.cyan, transparent: true, opacity: 0.8 })
    );
    phoneGroup.add(teeRing1, teeRing2);

    this.scene.add(phoneGroup);
    const phoneBaseRing = this.createPedestal(NODE_POS.phone, COLORS.emerald, 1.7);
    this.nodes.phone = { group: phoneGroup, teeCore, teeCoreMat, teeRing1, teeRing2, baseRing: phoneBaseRing };

    // 2. STADIUM SMART GATE (NFC 13.56MHz & DYNAMIC QR SCANNER)
    const gateGroup = new THREE.Group();
    gateGroup.position.copy(NODE_POS.gate);
    gateGroup.rotation.y = -0.35;

    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x162442, metalness: 0.8, roughness: 0.25 });
    const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 2.5, 0.48), pillarMat);
    leftPillar.position.x = -0.88;
    const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 2.5, 0.48), pillarMat);
    rightPillar.position.x = 0.88;
    const topArch = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.3, 0.54), pillarMat);
    topArch.position.y = 1.32;
    gateGroup.add(leftPillar, rightPillar, topArch);

    const archGlow = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 0.09, 0.58),
      new THREE.MeshBasicMaterial({ color: COLORS.cyan })
    );
    archGlow.position.y = 1.15;
    gateGroup.add(archGlow);

    // Laser QR/NFC Scanning Curtain inside gate
    const scanLaser = new THREE.Mesh(
      new THREE.BoxGeometry(1.38, 0.05, 0.06),
      new THREE.MeshBasicMaterial({ color: COLORS.cyan })
    );
    gateGroup.add(scanLaser);

    // NFC 13.56MHz Antenna Emitter Ring facing Phone
    const nfcEmitter = new THREE.Mesh(
      new THREE.TorusGeometry(0.45, 0.035, 12, 32),
      new THREE.MeshBasicMaterial({ color: COLORS.cyan })
    );
    nfcEmitter.position.set(-1.08, 0.25, 0);
    nfcEmitter.rotation.y = Math.PI / 2;
    gateGroup.add(nfcEmitter);

    this.scene.add(gateGroup);
    const gateBaseRing = this.createPedestal(NODE_POS.gate, COLORS.cyan, 1.55);
    this.nodes.gate = { group: gateGroup, archGlow, scanLaser, nfcEmitter, baseRing: gateBaseRing };

    // 3. ATTACKER / RED-TEAM MITM DRONE
    const hackerGroup = new THREE.Group();
    hackerGroup.position.copy(NODE_POS.hacker);

    const hackerCoreMat = new THREE.MeshStandardMaterial({
      color: COLORS.rose,
      emissive: COLORS.rose,
      emissiveIntensity: 0.75,
      roughness: 0.25,
      metalness: 0.5
    });
    const hackerCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.68, 0), hackerCoreMat);
    hackerGroup.add(hackerCore);

    const hackerCage = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.02, 1),
      new THREE.MeshBasicMaterial({ color: COLORS.rose, wireframe: true, transparent: true, opacity: 0.45 })
    );
    hackerGroup.add(hackerCage);

    const hackerOrbit = new THREE.Mesh(
      new THREE.TorusGeometry(1.25, 0.025, 10, 32),
      new THREE.MeshBasicMaterial({ color: 0xfb7185, transparent: true, opacity: 0.7 })
    );
    hackerOrbit.rotation.x = Math.PI / 2.4;
    hackerGroup.add(hackerOrbit);

    this.scene.add(hackerGroup);
    const hackerBaseRing = this.createPedestal(NODE_POS.hacker, COLORS.rose, 1.4);
    this.nodes.hacker = { group: hackerGroup, hackerCore, hackerCoreMat, hackerCage, hackerOrbit, baseRing: hackerBaseRing, alertLevel: 0 };

    // 4. API GATEWAY & CRYPTOGRAPHIC VERIFICATION SHIELD DOME
    const shieldGroup = new THREE.Group();
    shieldGroup.position.copy(NODE_POS.shield);

    const domeWireMat = new THREE.MeshBasicMaterial({
      color: COLORS.cyan,
      wireframe: true,
      transparent: true,
      opacity: 0.48
    });
    const domeWire = new THREE.Mesh(new THREE.IcosahedronGeometry(1.92, 1), domeWireMat);
    shieldGroup.add(domeWire);

    const domeShellMat = new THREE.MeshStandardMaterial({
      color: COLORS.cyan,
      emissive: COLORS.cyan,
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.15,
      roughness: 0.1,
      side: THREE.DoubleSide
    });
    const domeShell = new THREE.Mesh(new THREE.SphereGeometry(1.82, 24, 24), domeShellMat);
    shieldGroup.add(domeShell);

    const hexPortalMat = new THREE.MeshBasicMaterial({ color: COLORS.emerald });
    const hexPortal = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.055, 12, 6), hexPortalMat);
    hexPortal.rotation.y = Math.PI / 2;
    shieldGroup.add(hexPortal);

    this.scene.add(shieldGroup);
    const shieldBaseRing = this.createPedestal(NODE_POS.shield, COLORS.cyan, 2.0);
    this.nodes.shield = { group: shieldGroup, domeWire, domeWireMat, domeShell, domeShellMat, hexPortal, hexPortalMat, baseRing: shieldBaseRing };

    // 5. SECURETICKET CORE & AES-256-GCM ENCRYPTED DATABASE VAULT
    const vaultGroup = new THREE.Group();
    vaultGroup.position.copy(NODE_POS.vault);

    const cylMat = new THREE.MeshStandardMaterial({ color: 0x111c38, metalness: 0.85, roughness: 0.2 });
    const ringGlowMat = new THREE.MeshBasicMaterial({ color: COLORS.purple });
    [-0.85, 0, 0.85].forEach((yy) => {
      const disk = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.58, 28), cylMat);
      disk.position.y = yy;
      vaultGroup.add(disk);

      const band = new THREE.Mesh(new THREE.TorusGeometry(1.17, 0.032, 10, 36), ringGlowMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = yy + 0.28;
      vaultGroup.add(band);
    });

    // Server ECDSA P-256 Master Key Crystal levitating above Vault
    const keyCrystalMat = new THREE.MeshStandardMaterial({
      color: COLORS.gold,
      emissive: COLORS.gold,
      emissiveIntensity: 0.85,
      metalness: 0.4,
      roughness: 0.15
    });
    const keyCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), keyCrystalMat);
    keyCrystal.position.y = 1.75;
    vaultGroup.add(keyCrystal);

    this.scene.add(vaultGroup);
    const vaultBaseRing = this.createPedestal(NODE_POS.vault, COLORS.purple, 1.7);
    this.nodes.vault = { group: vaultGroup, keyCrystal, keyCrystalMat, baseRing: vaultBaseRing };
  }

  makeCurve(fromKey, toKey, arcHeight = 1.6) {
    const a = NODE_POS[fromKey].clone();
    const b = NODE_POS[toKey].clone();
    const mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y += arcHeight;
    return new THREE.CatmullRomCurve3([a, mid, b]);
  }

  buildNetworkConduits() {
    const defs = [
      { key: 'phone_shield', from: 'phone', to: 'shield', arc: 1.5, color: 0x1d4ed8, opacity: 0.34 },
      { key: 'phone_gate',   from: 'phone', to: 'gate',   arc: 0.7, color: 0x0891b2, opacity: 0.36 },
      { key: 'gate_shield',  from: 'gate',  to: 'shield', arc: 0.9, color: 0x0d9488, opacity: 0.34 },
      { key: 'shield_vault', from: 'shield',to: 'vault',  arc: 0.7, color: 0x7c3aed, opacity: 0.38 },
      { key: 'hacker_shield',from: 'hacker',to: 'shield', arc: 1.1, color: 0x9f1239, opacity: 0.22 },
      { key: 'hacker_gate',  from: 'hacker',to: 'gate',   arc: 1.2, color: 0x9f1239, opacity: 0.18 }
    ];

    defs.forEach((d) => {
      const curve = this.makeCurve(d.from, d.to, d.arc);
      const geo = new THREE.TubeGeometry(curve, 36, 0.035, 8, false);
      const mat = new THREE.MeshBasicMaterial({ color: d.color, transparent: true, opacity: d.opacity });
      const mesh = new THREE.Mesh(geo, mat);
      this.scene.add(mesh);
      this.conduits[d.key] = { curve, mesh, mat, defaultOpacity: d.opacity, defaultColor: d.color };
    });
  }

  buildNodeHtmlLabels() {
    if (!this.overlayLayer) return;
    const meta = [
      { key: 'phone',  title: '📱 Android + TEE/StrongBox', status: 'Hardware Keystore Ready', offsetY: 2.35 },
      { key: 'gate',   title: '🚧 Cổng NFC 13.56MHz / QR',  status: 'ISO 7816-4 & TOTP 30s',   offsetY: 2.05 },
      { key: 'hacker', title: '🕵️ Red-Team / MITM Node',   status: 'Đang rình rập...',        offsetY: 1.55 },
      { key: 'shield', title: '🛡️ API Shield & Rate-Limit', status: 'ECDSA · HMAC · RBAC',     offsetY: 2.45 },
      { key: 'vault',  title: '🗄️ Encrypted DB & Vault',    status: 'AES-256-GCM Protected',   offsetY: 2.55 }
    ];

    meta.forEach((m) => {
      const el = document.createElement('div');
      el.className = `node3d-label node3d-${m.key}`;
      el.innerHTML = `<div class="n3d-title">${m.title}</div><div class="n3d-sub" id="n3d-sub-${m.key}">${m.status}</div>`;
      this.overlayLayer.appendChild(el);
      this.nodeLabels[m.key] = {
        el,
        subEl: el.querySelector('.n3d-sub'),
        defaultStatus: m.status,
        offsetY: m.offsetY
      };
    });
  }

  bindOrbitInteractions() {
    const dom = this.renderer.domElement;
    let dragging = false;
    let prevX = 0;
    let prevY = 0;

    dom.addEventListener('pointerdown', (e) => {
      dragging = true;
      prevX = e.clientX;
      prevY = e.clientY;
      dom.setPointerCapture(e.pointerId);
    });

    dom.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      prevX = e.clientX;
      prevY = e.clientY;
      this.camGoal.theta -= dx * 0.0065;
      this.camGoal.phi = Math.max(0.38, Math.min(1.42, this.camGoal.phi - dy * 0.0055));
    });

    const stopDrag = () => { dragging = false; };
    dom.addEventListener('pointerup', stopDrag);
    dom.addEventListener('pointercancel', stopDrag);

    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.camGoal.radius = Math.max(7.5, Math.min(31, this.camGoal.radius + e.deltaY * 0.014));
    }, { passive: false });
  }

  setCameraPreset(name) {
    const p = CAMERA_PRESETS[name] || CAMERA_PRESETS.overview;
    this.camGoal.theta = p.theta;
    this.camGoal.phi = p.phi;
    this.camGoal.radius = p.radius;
    this.camGoal.target.copy(p.target);
  }

  setSpeed(multiplier) {
    const val = Number(multiplier);
    if (!Number.isNaN(val) && val >= 0.1 && val <= 4) {
      this.speedMultiplier = val;
    }
  }

  togglePause(forceState = null) {
    if (this.isCompleted && this.currentScenario && forceState === null) {
      this.replayCurrent();
      return false;
    }
    this.isPaused = forceState !== null ? Boolean(forceState) : !this.isPaused;
    return this.isPaused;
  }

  handleResize() {
    if (!this.webglReady || !this.container) return;
    const w = Math.max(300, this.container.clientWidth);
    const h = Math.max(240, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  // ==================== PACKET & EFFECT BUILDERS ====================

  clearTransientStageObjects() {
    this.activePackets.forEach((pkt) => {
      this.scene.remove(pkt.mesh);
    });
    this.activePackets = [];

    if (this.laserBeam) {
      this.scene.remove(this.laserBeam);
      this.laserBeam = null;
    }

    this.nfcWaves.forEach((w) => this.scene.remove(w.mesh));
    this.nfcWaves = [];

    if (this.packetCallout) {
      this.packetCallout.classList.add('hidden');
    }
  }

  resetNodeVisuals() {
    Object.values(this.conduits).forEach((c) => {
      c.mat.color.setHex(c.defaultColor);
      c.mat.opacity = c.defaultOpacity;
    });
    if (this.nodes.shield) {
      this.setShieldColor(COLORS.cyan, 0.15);
    }
    if (this.nodes.hacker) {
      this.nodes.hacker.alertLevel = 0;
    }
    Object.values(this.nodeLabels).forEach((lbl) => {
      lbl.el.classList.remove('active-hop', 'danger-hop', 'ok-hop');
      if (lbl.subEl) lbl.subEl.textContent = lbl.defaultStatus;
    });
  }

  setShieldColor(colorHex, shellOpacity = 0.24) {
    if (!this.nodes.shield) return;
    this.nodes.shield.domeWireMat.color.setHex(colorHex);
    this.nodes.shield.domeShellMat.color.setHex(colorHex);
    this.nodes.shield.domeShellMat.emissive.setHex(colorHex);
    this.nodes.shield.domeShellMat.opacity = shellOpacity;
    this.nodes.shield.hexPortalMat.color.setHex(colorHex);
    if (this.shieldPointLight) this.shieldPointLight.color.setHex(colorHex);
  }

  createPacketMesh(packetType) {
    const group = new THREE.Group();

    if (packetType === 'aead' || packetType === 'aead_tampered') {
      // 3-Segment AEAD Capsule: [IV 12B (Cyan)] + [Ciphertext (Purple/Red)] + [AuthTag 16B (Gold)]
      const ivBlock = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.42, 0.42),
        new THREE.MeshStandardMaterial({ color: COLORS.cyan, emissive: COLORS.cyan, emissiveIntensity: 0.85 })
      );
      ivBlock.position.x = -0.52;

      const cipherMat = new THREE.MeshStandardMaterial({
        color: COLORS.purple,
        emissive: COLORS.purple,
        emissiveIntensity: 0.85
      });
      const cipherBlock = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.52, 0.52), cipherMat);

      const tagBlock = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.42, 0.42),
        new THREE.MeshStandardMaterial({ color: COLORS.gold, emissive: COLORS.gold, emissiveIntensity: 0.9 })
      );
      tagBlock.position.x = 0.52;

      group.add(ivBlock, cipherBlock, tagBlock);
      group.userData.cipherMat = cipherMat;
      group.userData.cipherBlock = cipherBlock;
      return group;
    }

    if (packetType === 'ecdsa' || packetType === 'ecdsa_forged') {
      const isForged = packetType === 'ecdsa_forged';
      const coreColor = isForged ? COLORS.rose : COLORS.emerald;
      const haloColor = isForged ? COLORS.rose : COLORS.gold;

      const prism = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.44, 0),
        new THREE.MeshStandardMaterial({ color: coreColor, emissive: coreColor, emissiveIntensity: 0.95 })
      );
      const sigHalo = new THREE.Mesh(
        new THREE.TorusGeometry(0.68, 0.04, 12, 32),
        new THREE.MeshBasicMaterial({ color: haloColor })
      );
      group.add(prism, sigHalo);
      group.userData.sigHalo = sigHalo;
      return group;
    }

    if (packetType === 'token' || packetType === 'token_stolen') {
      const isStolen = packetType === 'token_stolen';
      const orb1 = new THREE.Mesh(
        new THREE.SphereGeometry(0.3, 18, 18),
        new THREE.MeshBasicMaterial({ color: isStolen ? COLORS.rose : COLORS.cyan })
      );
      orb1.position.x = -0.28;
      const orb2 = new THREE.Mesh(
        new THREE.SphereGeometry(0.26, 18, 18),
        new THREE.MeshBasicMaterial({ color: isStolen ? COLORS.amber : COLORS.emerald })
      );
      orb2.position.x = 0.28;
      group.add(orb1, orb2);
      return group;
    }

    if (packetType === 'attack' || packetType === 'salvo') {
      const spike = new THREE.Mesh(
        new THREE.ConeGeometry(0.34, 0.92, 6),
        new THREE.MeshStandardMaterial({ color: COLORS.rose, emissive: COLORS.rose, emissiveIntensity: 1.1 })
      );
      spike.rotation.z = -Math.PI / 2;
      group.add(spike);
      return group;
    }

    // Default clean glowing data packet sphere + outer halo
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.36, 20, 20),
      new THREE.MeshBasicMaterial({ color: COLORS.cyan })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.56, 0.03, 10, 28),
      new THREE.MeshBasicMaterial({ color: COLORS.emerald })
    );
    group.add(core, ring);
    group.userData.sigHalo = ring;
    return group;
  }

  spawnShockwave(pos, colorHex, maxScale = 3.2) {
    if (!this.webglReady) return;
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 0.56, 36),
      new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.95 })
    );
    mesh.position.copy(pos);
    mesh.lookAt(this.camera.position);
    this.scene.add(mesh);
    this.shockwaves.push({ mesh, age: 0, life: 0.85, maxScale });
  }

  spawnShatterExplosion(pos, colorHex = COLORS.rose) {
    if (!this.webglReady) return;
    const shards = [];
    const geo = new THREE.TetrahedronGeometry(0.16, 0);
    for (let i = 0; i < 38; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? COLORS.amber : colorHex,
        transparent: true,
        opacity: 1.0
      });
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(pos);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 8.5,
        Math.random() * 5.5 + 1.0,
        (Math.random() - 0.5) * 8.5
      );
      this.scene.add(m);
      shards.push({ mesh: m, mat, vel });
    }
    this.explosions.push({ shards, age: 0, life: 1.15 });
    this.spawnShockwave(pos, colorHex, 4.1);
    this.cameraShake = 0.28;
  }

  updateLaserBeam(fromVec, toVec, colorHex = COLORS.rose) {
    if (!this.webglReady) return;
    if (this.laserBeam) {
      this.scene.remove(this.laserBeam);
      this.laserBeam = null;
    }
    const dir = toVec.clone().sub(fromVec);
    const len = dir.length();
    const mid = fromVec.clone().add(toVec).multiplyScalar(0.5);
    const geo = new THREE.CylinderGeometry(0.055, 0.055, len, 10);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.9 });
    const beam = new THREE.Mesh(geo, mat);
    beam.position.copy(mid);
    beam.lookAt(toVec);
    this.scene.add(beam);
    this.laserBeam = beam;
  }

  // ==================== SCENARIO TIMELINE CHOREOGRAPHER ====================

  playScenario(scenario) {
    if (!scenario || !Array.isArray(scenario.stages) || scenario.stages.length === 0) return;
    this.currentScenario = scenario;
    this.isPaused = false;
    this.isCompleted = false;

    if (this.bannerTitleEl) {
      this.bannerTitleEl.textContent = scenario.title || 'Mô phỏng Luồng Mật mã 3D';
    }
    if (this.bannerStateEl) {
      this.bannerStateEl.textContent = scenario.badge || 'LIVE 3D CRYPTO';
      this.bannerStateEl.className = `arena-badge badge-${scenario.theme || 'cyan'}`;
    }

    if (scenario.cameraPreset) {
      this.setCameraPreset(scenario.cameraPreset);
    }

    this.startStage(0);
  }

  replayCurrent() {
    if (this.currentScenario) {
      this.playScenario(this.currentScenario);
    }
  }

  stepToStage(idx) {
    if (!this.currentScenario) return;
    const clamped = Math.max(0, Math.min(this.currentScenario.stages.length - 1, idx));
    this.isCompleted = false;
    this.isPaused = false;
    this.startStage(clamped);
  }

  startStage(index) {
    if (!this.currentScenario) return;
    const stages = this.currentScenario.stages;
    if (index < 0 || index >= stages.length) return;

    this.clearTransientStageObjects();
    this.resetNodeVisuals();

    this.stageIndex = index;
    this.stageProgress = 0;
    this.stageImpactTriggered = false;
    this.stageMidTamperTriggered = false;

    const st = stages[index];
    this.stageBaseDurationSec = st.durationSec || 1.9;

    // Update node status badges & highlights
    if (st.nodeBadges) {
      Object.entries(st.nodeBadges).forEach(([nodeKey, text]) => {
        const lbl = this.nodeLabels[nodeKey];
        if (lbl && lbl.subEl) lbl.subEl.textContent = text;
      });
    }

    [st.from, st.to].forEach((k) => {
      if (k && this.nodeLabels[k]) {
        const cls = st.verdictKind === 'danger' ? 'danger-hop' : 'active-hop';
        this.nodeLabels[k].el.classList.add(cls);
      }
    });

    if (st.from === 'hacker' || st.packetType === 'aead_tampered' || st.packetType === 'attack' || st.packetType === 'salvo') {
      if (this.nodes.hacker) this.nodes.hacker.alertLevel = 1;
    }

    if (this.webglReady) {
      const fromKey = st.from || 'phone';
      const toKey = st.to || fromKey;

      // Highlight active conduit if exists
      const conduitKey = `${fromKey}_${toKey}`;
      const revKey = `${toKey}_${fromKey}`;
      const activeConduit = this.conduits[conduitKey] || this.conduits[revKey];
      if (activeConduit) {
        activeConduit.mat.opacity = 0.85;
        activeConduit.mat.color.setHex(
          st.verdictKind === 'danger' ? COLORS.rose : st.verdictKind === 'warn' ? COLORS.amber : COLORS.cyan
        );
      }

      if (fromKey === toKey) {
        // Internal Hardware Crypto operation (e.g., TEE keygen / AES encrypt inside phone / DB check)
        this.spawnShockwave(NODE_POS[fromKey], st.verdictKind === 'danger' ? COLORS.rose : COLORS.emerald, 2.5);
        const hoverMesh = this.createPacketMesh(st.packetType || 'aead');
        hoverMesh.position.copy(NODE_POS[fromKey]).add(new THREE.Vector3(0, 1.1, 0));
        this.scene.add(hoverMesh);
        this.activePackets.push({
          mesh: hoverMesh,
          curve: null,
          anchorPos: NODE_POS[fromKey].clone().add(new THREE.Vector3(0, 1.05, 0)),
          packetType: st.packetType || 'default',
          offsetProgress: 0
        });
      } else if (st.packetType === 'salvo') {
        // 6 rapid-fire Brute-Force projectiles
        const curve = this.makeCurve(fromKey, toKey, 1.25);
        for (let i = 0; i < 6; i++) {
          const m = this.createPacketMesh('salvo');
          this.scene.add(m);
          this.activePackets.push({
            mesh: m,
            curve,
            packetType: 'salvo',
            offsetProgress: -i * 0.12
          });
        }
      } else if (st.packetType === 'nfc_wave') {
        // 13.56 MHz electromagnetic rings travelling between Phone & Gate
        const curve = this.makeCurve(fromKey, toKey, 0.55);
        for (let i = 0; i < 3; i++) {
          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(0.45 + i * 0.12, 0.032, 12, 32),
            new THREE.MeshBasicMaterial({
              color: st.verdictKind === 'danger' ? COLORS.rose : COLORS.cyan,
              transparent: true,
              opacity: 0.9
            })
          );
          this.scene.add(ring);
          this.activePackets.push({
            mesh: ring,
            curve,
            packetType: 'nfc_wave',
            offsetProgress: -i * 0.16
          });
        }
      } else {
        const curve = this.makeCurve(fromKey, toKey, 1.35);
        const mesh = this.createPacketMesh(st.packetType || 'default');
        this.scene.add(mesh);
        this.activePackets.push({
          mesh,
          curve,
          packetType: st.packetType || 'default',
          offsetProgress: 0
        });
      }
    }

    if (typeof this.onStageChangeCallback === 'function') {
      this.onStageChangeCallback(this.currentScenario, this.stageIndex);
    }
  }

  onStageChange(cb) {
    this.onStageChangeCallback = cb;
  }

  onProgress(cb) {
    this.onProgressCallback = cb;
  }

  // ==================== MAIN 60FPS ANIMATION LOOP ====================

  projectToScreen(worldVec) {
    if (!this.webglReady || !this.container) return null;
    const v = worldVec.clone().project(this.camera);
    if (v.z > 1) return null;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    return {
      x: (v.x * 0.5 + 0.5) * w,
      y: (-v.y * 0.5 + 0.5) * h
    };
  }

  animate() {
    if (!this.webglReady) return;
    requestAnimationFrame(() => this.animate());

    const rawDt = Math.min(0.05, this.clock.getDelta());
    this.elapsedTotal += rawDt;
    const t = this.elapsedTotal;

    // 1. Idle living animations on the 5 architectural nodes
    if (this.nodes.phone) {
      this.nodes.phone.teeCore.rotation.y = t * 1.9;
      this.nodes.phone.teeCore.rotation.x = Math.sin(t * 1.3) * 0.4;
      this.nodes.phone.teeRing1.rotation.x = t * 1.6;
      this.nodes.phone.teeRing1.rotation.y = t * 1.1;
      this.nodes.phone.teeRing2.rotation.z = -t * 1.4;
    }

    if (this.nodes.gate) {
      this.nodes.gate.scanLaser.position.y = Math.sin(t * 2.8) * 0.85;
      const s = 1 + Math.sin(t * 4) * 0.12;
      this.nodes.gate.nfcEmitter.scale.set(s, s, s);
    }

    if (this.nodes.hacker) {
      const boost = this.nodes.hacker.alertLevel > 0 ? 3.2 : 1.0;
      this.nodes.hacker.group.position.y = NODE_POS.hacker.y + Math.sin(t * 2.2) * 0.22;
      this.nodes.hacker.hackerCore.rotation.y += rawDt * 1.2 * boost;
      this.nodes.hacker.hackerCage.rotation.x -= rawDt * 0.8 * boost;
      this.nodes.hacker.hackerOrbit.rotation.z += rawDt * 1.8 * boost;
      this.nodes.hacker.hackerCoreMat.emissiveIntensity = this.nodes.hacker.alertLevel > 0 ? 1.45 : 0.65;
    }

    if (this.nodes.shield) {
      this.nodes.shield.domeWire.rotation.y = t * 0.28;
      this.nodes.shield.hexPortal.rotation.z = t * 0.85;
    }

    if (this.nodes.vault) {
      this.nodes.vault.keyCrystal.rotation.y = t * 1.6;
      this.nodes.vault.keyCrystal.position.y = 1.75 + Math.sin(t * 2.5) * 0.14;
    }

    if (this.ambientStars) {
      this.ambientStars.rotation.y = t * 0.025;
    }

    // 2. Advance active choreography timeline (respecting Pause & Slow-Motion!)
    if (this.currentScenario && this.stageIndex >= 0) {
      const st = this.currentScenario.stages[this.stageIndex];
      if (!this.isPaused && !this.isCompleted) {
        const effectiveDt = rawDt * this.speedMultiplier;
        this.stageProgress += effectiveDt / this.stageBaseDurationSec;
      }

      const clampedP = Math.max(0, Math.min(1, this.stageProgress));
      if (typeof this.onProgressCallback === 'function') {
        this.onProgressCallback(this.stageIndex, clampedP, this.isPaused, this.isCompleted);
      }
      let leadWorldPos = null;

      this.activePackets.forEach((pkt, idx) => {
        const localP = Math.max(0, Math.min(1, this.stageProgress + (pkt.offsetProgress || 0)));
        if (pkt.curve) {
          const pos = pkt.curve.getPointAt(localP);
          const tangent = pkt.curve.getTangentAt(localP);
          pkt.mesh.position.copy(pos);
          if (pkt.packetType === 'nfc_wave' || pkt.packetType === 'salvo') {
            pkt.mesh.lookAt(pos.clone().add(tangent));
          } else {
            pkt.mesh.rotation.y = t * 2.2;
          }
          if (pkt.mesh.userData.sigHalo) {
            pkt.mesh.userData.sigHalo.rotation.x = t * 3.5;
            pkt.mesh.userData.sigHalo.rotation.y = t * 2.4;
          }
          if (idx === 0) leadWorldPos = pos;
        } else if (pkt.anchorPos) {
          pkt.mesh.position.copy(pkt.anchorPos);
          pkt.mesh.position.y += Math.sin(t * 4) * 0.12;
          pkt.mesh.rotation.y = t * 2.6;
          if (idx === 0) leadWorldPos = pkt.mesh.position.clone();
        }
      });

      // Mid-flight Hacker Bit-Flip Laser strike!
      if (st.packetType === 'aead_tampered' && leadWorldPos) {
        if (clampedP >= 0.36 && clampedP <= 0.78) {
          this.updateLaserBeam(NODE_POS.hacker, leadWorldPos, COLORS.rose);
          if (!this.stageMidTamperTriggered) {
            this.stageMidTamperTriggered = true;
            const leadMesh = this.activePackets[0]?.mesh;
            if (leadMesh?.userData?.cipherMat) {
              leadMesh.userData.cipherMat.color.setHex(COLORS.rose);
              leadMesh.userData.cipherMat.emissive.setHex(COLORS.rose);
              leadMesh.userData.cipherBlock.scale.set(1.25, 1.25, 1.25);
            }
            this.spawnShockwave(leadWorldPos, COLORS.rose, 2.0);
          }
        } else if (this.laserBeam) {
          this.scene.remove(this.laserBeam);
          this.laserBeam = null;
        }
      }

      // Update floating live data callout following the 3D packet!
      if (leadWorldPos && this.packetCallout && st.floatingTag) {
        let tagText = st.floatingTag;
        if (st.packetType === 'aead_tampered' && clampedP >= 0.38 && st.tamperedFloatingTag) {
          tagText = st.tamperedFloatingTag;
        }
        const screenPt = this.projectToScreen(leadWorldPos.clone().add(new THREE.Vector3(0, 0.85, 0)));
        if (screenPt) {
          this.packetCallout.classList.remove('hidden');
          this.packetCallout.className = `floating-packet-tag tag-${st.verdictKind || 'info'}`;
          this.packetCallout.style.left = `${Math.round(screenPt.x)}px`;
          this.packetCallout.style.top = `${Math.round(screenPt.y)}px`;
          this.packetCallout.textContent = tagText;
        }
      }

      // Impact moment near end of hop
      if (clampedP >= 0.94 && !this.stageImpactTriggered) {
        this.stageImpactTriggered = true;
        const targetKey = st.to || st.from || 'shield';
        const targetPos = NODE_POS[targetKey] || NODE_POS.shield;

        if (st.outcome === 'block_shield' || st.outcome === 'block_gate' || st.outcome === 'block_phone') {
          if (targetKey === 'shield') this.setShieldColor(COLORS.rose, 0.36);
          this.spawnShatterExplosion(targetPos, COLORS.rose);
        } else if (st.outcome === 'pass' || st.outcome === 'vault_lock') {
          if (targetKey === 'shield') this.setShieldColor(COLORS.emerald, 0.28);
          this.spawnShockwave(targetPos, COLORS.emerald, 3.0);
        }
      }

      // Move to next stage when current stage completes (with a brief pause on the final stage impact)
      const endThreshold = this.stageIndex === this.currentScenario.stages.length - 1 ? 1.38 : 1.05;
      if (!this.isPaused && !this.isCompleted && this.stageProgress >= endThreshold) {
        if (this.stageIndex < this.currentScenario.stages.length - 1) {
          this.startStage(this.stageIndex + 1);
        } else {
          // Hold final state cleanly until user replays or clicks next test
          this.isCompleted = true;
        }
      }
    }

    // 3. Update particle explosions & shockwaves
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i];
      ex.age += rawDt;
      const ratio = ex.age / ex.life;
      ex.shards.forEach((s) => {
        s.mesh.position.addScaledVector(s.vel, rawDt);
        s.vel.y -= 9.2 * rawDt;
        s.mesh.rotation.x += 6 * rawDt;
        s.mesh.rotation.y += 5 * rawDt;
        s.mat.opacity = Math.max(0, 1 - ratio);
      });
      if (ex.age >= ex.life) {
        ex.shards.forEach((s) => this.scene.remove(s.mesh));
        this.explosions.splice(i, 1);
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.age += rawDt;
      const r = sw.age / sw.life;
      const sc = 0.6 + r * sw.maxScale;
      sw.mesh.scale.set(sc, sc, sc);
      sw.mesh.lookAt(this.camera.position);
      sw.mesh.material.opacity = Math.max(0, (1 - r) * 0.9);
      if (sw.age >= sw.life) {
        this.scene.remove(sw.mesh);
        this.shockwaves.splice(i, 1);
      }
    }

    // 4. Smooth Orbit Camera Interpolation + Impact Micro-Shake
    const lerpFactor = Math.min(1, rawDt * 6.5);
    this.camCur.theta += (this.camGoal.theta - this.camCur.theta) * lerpFactor;
    this.camCur.phi += (this.camGoal.phi - this.camCur.phi) * lerpFactor;
    this.camCur.radius += (this.camGoal.radius - this.camCur.radius) * lerpFactor;
    this.camCur.target.lerp(this.camGoal.target, lerpFactor);

    const sinPhi = Math.sin(this.camCur.phi);
    const camX = this.camCur.target.x + this.camCur.radius * sinPhi * Math.sin(this.camCur.theta);
    const camY = this.camCur.target.y + this.camCur.radius * Math.cos(this.camCur.phi);
    const camZ = this.camCur.target.z + this.camCur.radius * sinPhi * Math.cos(this.camCur.theta);

    this.camera.position.set(camX, camY, camZ);
    if (this.cameraShake > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.cameraShake;
      this.camera.position.y += (Math.random() - 0.5) * this.cameraShake;
      this.cameraShake *= 0.86;
    }
    this.camera.lookAt(this.camCur.target);

    // 5. Project 3D Node Anchor Labels onto 2D HUD cleanly
    Object.entries(this.nodeLabels).forEach(([key, lbl]) => {
      const worldPos = NODE_POS[key].clone();
      worldPos.y += lbl.offsetY;
      const pt = this.projectToScreen(worldPos);
      if (pt) {
        lbl.el.style.left = `${Math.round(pt.x)}px`;
        lbl.el.style.top = `${Math.round(pt.y)}px`;
        lbl.el.style.opacity = '1';
      } else {
        lbl.el.style.opacity = '0';
      }
    });

    this.renderer.render(this.scene, this.camera);
  }
}

window.CyberArena3D = new CyberSecurityArena3D();
