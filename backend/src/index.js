import express from 'express';
import https from 'https';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { validateEnv } from './config/envValidator.js';
import { testDbConnection } from './config/db.js';
import { initializeKeys } from './services/cryptoService.js';
import { ensureTlsCredentials } from './services/tlsService.js';
import { ensureNotificationsTable } from './services/notificationService.js';
import { securityHeadersMiddleware } from './middlewares/securityMiddleware.js';
import authRoutes, { ensureRefreshTokenTable } from './routes/authRoutes.js';
import eventRoutes, { ensureEventColumns } from './routes/eventRoutes.js';
import ticketRoutes from './routes/ticketRoutes.js';
import validationRoutes from './routes/validationRoutes.js';
import cryptoRoutes from './routes/cryptoRoutes.js';
import queueRoutes from './routes/queueRoutes.js';
import paymentRoutes, { ensureOrderColumns } from './routes/paymentRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import labRoutes from './routes/labRoutes.js';

dotenv.config();
validateEnv();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const app = express();
const PORT = process.env.PORT || 5000;
const HTTPS_PORT = process.env.HTTPS_PORT || 5443;

// Phase 3 (FR-14): HTTP Security Headers (HSTS, CSP, nosniff, Frame DENY)
app.use(securityHeadersMiddleware);

// Phase 3 (FR-15): Strict CORS Policy
const configuredOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
  : ['http://localhost:5000', 'http://10.0.2.2:5000', 'https://api.secureticket.vn'];
const allowedOrigins = [...new Set([...configuredOrigins, 'http://42.96.5.186:5000'])];

app.use(cors({
  origin: (origin, callback) => {
    // Cho phép Android Native App (không gửi Origin header) hoặc các Origin trong Whitelist
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('CORS policy blocked this origin'));
    }
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Device-Signature',
    'X-Client-Platform',
    'X-Request-Timestamp',
    'X-Request-Nonce',
    'X-Device-Integrity',
    'Idempotency-Key',
    'x-sepay-signature',
    'x-sepay-timestamp'
  ]
}));

app.use(express.json({
  limit: '1mb',
  verify: (req, res, buf) => {
    req.rawBody = buf.toString();
  }
}));
app.use(express.urlencoded({ extended: true }));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/validate', validationRoutes);
app.use('/api/crypto', cryptoRoutes);
app.use('/api/queue', queueRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/lab', labRoutes);

// PC Security & Red-Team Lab Console (served on PC browser, offloaded from mobile app)
app.get('/lab', (req, res) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'"
  );
  res.sendFile(path.resolve(__dirname, '../public/lab.html'));
});

app.get('/lab.js', (req, res) => {
  res.type('application/javascript');
  res.sendFile(path.resolve(__dirname, '../public/lab.js'));
});

app.get('/lab-3d.js', (req, res) => {
  res.type('application/javascript');
  res.sendFile(path.resolve(__dirname, '../public/lab-3d.js'));
});

app.get('/vendor/three.module.min.js', (req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.resolve(__dirname, '../public/vendor/three.module.min.js'));
});

app.get('/vendor/jsQR.js', (req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.resolve(__dirname, '../public/vendor/jsQR.js'));
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'UP',
    timestamp: new Date().toISOString(),
    service: 'SecureTicket Backend API',
    security: {
      ecdsaP256: true,
      dynamicTOTP: true,
      deviceBinding: true,
      antiReplay: true,
      dualTokenRotation: true,
      firebaseGoogleAuthConfigured: Boolean(process.env.FIREBASE_PROJECT_ID),
      captchaChallenge: true,
      tlsSpkiPinning: ensureTlsCredentials().spkiPinSha256,
      paymentReconciliation3Way: true,
      customerPiiEncryption: 'AES-256-GCM',
      webhookFailClosed: true
    }
  });
});

// 404 Handler
app.use((req, res) => {
  res.status(404).json({ success: false, error: 'Endpoint not found' });
});

// Global Error Handler
app.use((err, req, res, next) => {
  if (err && err.message === 'CORS policy blocked this origin') {
    return res.status(403).json({ success: false, error: err.message });
  }
  console.error('[Unhandled Error]', err);
  res.status(500).json({ success: false, error: 'Internal Server Error' });
});

// Start Server when executed directly
if (process.env.NODE_ENV !== 'test') {
  async function startServer() {
    try {
      console.log('--- Starting SecureTicket Server (Hardened Phase 1-3) ---');
      await testDbConnection();
      await ensureRefreshTokenTable();
      await ensureEventColumns();
      await ensureOrderColumns();
      await ensureNotificationsTable();
      await initializeKeys();
      const tlsCreds = ensureTlsCredentials();

      app.listen(PORT, '0.0.0.0', () => {
        console.log(`[Server] SecureTicket HTTP listening on http://0.0.0.0:${PORT}`);
        console.log(`[Server] Health check available at http://localhost:${PORT}/health`);
      });

      const httpsServer = https.createServer(
        {
          key: tlsCreds.key,
          cert: tlsCreds.cert,
          minVersion: 'TLSv1.2'
        },
        app
      );
      httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
        console.log(`[Server] SecureTicket HTTPS (TLS 1.2/1.3) listening on https://0.0.0.0:${HTTPS_PORT}`);
        console.log(`[TLS Pinning] Active SPKI SHA-256 Pin: ${tlsCreds.spkiPinSha256}`);
      });
    } catch (err) {
      console.error('[Server] Fatal startup error:', err);
      process.exit(1);
    }
  }

  startServer();
}
