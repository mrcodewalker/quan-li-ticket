import express from 'express';
import { getServerPublicKey } from '../services/cryptoService.js';
import { ensureTlsCredentials } from '../services/tlsService.js';

const router = express.Router();

/**
 * Trả về Khóa công khai của Server (ECDSA P-256)
 * Android app sử dụng khóa này để kiểm tra tính toàn vẹn và xác thực vé
 */
router.get('/server-public-key', (req, res) => {
  const pem = getServerPublicKey();
  if (!pem) {
    return res.status(503).json({ success: false, error: 'Server keypair not ready.' });
  }

  // Chuyển đổi PEM thành clean Base64 (bỏ header/footer) để app Android dễ import vào X509EncodedKeySpec
  const rawBase64 = pem
    .replace('-----BEGIN PUBLIC KEY-----', '')
    .replace('-----END PUBLIC KEY-----', '')
    .replace(/\s+/g, '');

  res.json({
    success: true,
    data: {
      algorithm: 'ECDSA',
      curve: 'secp256r1 (P-256)',
      hash: 'SHA-256',
      publicKeyPem: pem,
      publicKeyBase64: rawBase64
    }
  });
});

/**
 * Trả về thông tin Chứng chỉ TLS X.509 & Mã ghim SPKI SHA-256 của Server
 * GET /api/crypto/tls-pin-info
 */
router.get('/tls-pin-info', (req, res) => {
  try {
    const tls = ensureTlsCredentials();
    res.json({
      success: true,
      data: {
        spkiPinSha256: tls.spkiPinSha256,
        backupPinSha256: 'sha256/C5+lpZ7tcVwmwQIMcRtPbsQtWLABXhQzejna0wHFr8M=',
        fingerprintSha256: tls.fingerprintSha256,
        httpsPort: Number(process.env.HTTPS_PORT || 5443),
        tlsProtocol: req.secure ? (req.socket?.getProtocol?.() || 'TLSv1.3') : 'TLSv1.2/TLSv1.3 Ready',
        isEncryptedTransport: Boolean(req.secure),
        certificatePem: tls.cert
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to load TLS certificate info.' });
  }
});

export default router;

