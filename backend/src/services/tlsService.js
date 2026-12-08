import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const KEYS_DIR = path.resolve(__dirname, '../../keys');

let tlsKeyPem = null;
let tlsCertPem = null;
let tlsSpkiPinSha256 = null;
let tlsCertFingerprintSha256 = null;

// --- Minimal ASN.1 DER Builder cho chứng chỉ X.509 v3 ECDSA P-256 ---
function derLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derNode(tag, contentBuf) {
  return Buffer.concat([Buffer.from([tag]), derLength(contentBuf.length), contentBuf]);
}

const derSeq = (...items) => derNode(0x30, Buffer.concat(items));
const derSet = (...items) => derNode(0x31, Buffer.concat(items));
const derOctet = (buf) => derNode(0x04, buf);
const derBitString = (buf) => derNode(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
const derBool = (val) => derNode(0x01, Buffer.from([val ? 0xff : 0x00]));
const derUtf8 = (str) => derNode(0x0c, Buffer.from(str, 'utf8'));
const derUtcTime = (date) => {
  const pad = (n) => String(n).padStart(2, '0');
  const yy = pad(date.getUTCFullYear() % 100);
  const str = `${yy}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return derNode(0x17, Buffer.from(str, 'ascii'));
};

function derInteger(bufOrNum) {
  let buf = typeof bufOrNum === 'number'
    ? Buffer.from([bufOrNum])
    : Buffer.from(bufOrNum);
  while (buf.length > 1 && buf[0] === 0x00 && (buf[1] & 0x80) === 0) {
    buf = buf.subarray(1);
  }
  if (buf[0] & 0x80) {
    buf = Buffer.concat([Buffer.from([0x00]), buf]);
  }
  return derNode(0x02, buf);
}

function derOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [40 * parts[0] + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    if (val === 0) {
      out.push(0);
    } else {
      const stack = [];
      while (val > 0) {
        stack.unshift(val & 0x7f);
        val = Math.floor(val / 128);
      }
      for (let j = 0; j < stack.length - 1; j++) stack[j] |= 0x80;
      out.push(...stack);
    }
  }
  return derNode(0x06, Buffer.from(out));
}

function buildDistinguishedName(cn, org) {
  return derSeq(
    derSet(derSeq(derOid('2.5.4.6'), derNode(0x13, Buffer.from('VN', 'ascii')))),
    derSet(derSeq(derOid('2.5.4.10'), derUtf8(org))),
    derSet(derSeq(derOid('2.5.4.3'), derUtf8(cn)))
  );
}

function generateSelfSignedTlsCertP256() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1'
  });

  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' });

  // ecdsa-with-SHA256 (1.2.840.10045.4.3.2)
  const sigAlg = derSeq(derOid('1.2.840.10045.4.3.2'));
  const serial = crypto.randomBytes(16);
  serial[0] &= 0x7f;

  const subject = buildDistinguishedName('api.secureticket.vn', 'SecureTicket Zero-Trust TLS');
  const now = new Date(Date.now() - 24 * 3600 * 1000);
  const notAfter = new Date(Date.now() + 10 * 365 * 24 * 3600 * 1000); // 10 years (up to 2036 < 2050 UTCTime)
  const validity = derSeq(derUtcTime(now), derUtcTime(notAfter));

  // Subject Alternative Names (SANs): DNS + IPv4 cho cả Domain, Emulator 10.0.2.2, Localhost và VPS 42.96.5.186
  const dnsNames = ['api.secureticket.vn', 'localhost'];
  const ipAddresses = [
    [127, 0, 0, 1],
    [10, 0, 2, 2],
    [42, 96, 5, 186]
  ];
  const sanEntries = [
    ...dnsNames.map(d => derNode(0x82, Buffer.from(d, 'ascii'))),
    ...ipAddresses.map(octets => derNode(0x87, Buffer.from(octets)))
  ];
  const sanExt = derSeq(
    derOid('2.5.29.17'),
    derOctet(derSeq(...sanEntries))
  );

  // Basic Constraints: CA:TRUE (để Android network_security_config có thể neo trust anchor trực tiếp vào cert này)
  const basicConstraintsExt = derSeq(
    derOid('2.5.29.19'),
    derBool(true),
    derOctet(derSeq(derBool(true)))
  );

  // KeyUsage: digitalSignature (bit 0) | keyCertSign (bit 5) => 0x84 with 2 unused bits
  const keyUsageExt = derSeq(
    derOid('2.5.29.15'),
    derBool(true),
    derOctet(derNode(0x03, Buffer.from([0x02, 0x84])))
  );

  // ExtendedKeyUsage: serverAuth (1.3.6.1.5.5.7.3.1)
  const extKeyUsageExt = derSeq(
    derOid('2.5.29.37'),
    derOctet(derSeq(derOid('1.3.6.1.5.5.7.3.1')))
  );

  const extensions = derNode(0xa3, derSeq(basicConstraintsExt, keyUsageExt, extKeyUsageExt, sanExt));

  const tbsCertificate = derSeq(
    derNode(0xa0, derInteger(2)), // X.509 v3
    derInteger(serial),
    sigAlg,
    subject,
    validity,
    subject,
    spkiDer,
    extensions
  );

  const signer = crypto.createSign('SHA256');
  signer.update(tbsCertificate);
  signer.end();
  const signatureDer = signer.sign(privateKey);

  const certDer = derSeq(tbsCertificate, sigAlg, derBitString(signatureDer));
  const b64 = certDer.toString('base64').match(/.{1,64}/g).join('\n');
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;

  return { privPem, certPem };
}

export function ensureTlsCredentials() {
  if (tlsKeyPem && tlsCertPem && tlsSpkiPinSha256) {
    return {
      key: tlsKeyPem,
      cert: tlsCertPem,
      spkiPinSha256: tlsSpkiPinSha256,
      fingerprintSha256: tlsCertFingerprintSha256
    };
  }

  if (!fs.existsSync(KEYS_DIR)) {
    fs.mkdirSync(KEYS_DIR, { recursive: true });
  }

  const keyPath = process.env.TLS_KEY_PATH
    ? path.resolve(process.env.TLS_KEY_PATH)
    : path.join(KEYS_DIR, 'tls_server_key.pem');
  const certPath = process.env.TLS_CERT_PATH
    ? path.resolve(process.env.TLS_CERT_PATH)
    : path.join(KEYS_DIR, 'tls_server_cert.pem');

  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    tlsKeyPem = fs.readFileSync(keyPath, 'utf8');
    tlsCertPem = fs.readFileSync(certPath, 'utf8');
  } else {
    const { privPem, certPem } = generateSelfSignedTlsCertP256();
    fs.writeFileSync(keyPath, privPem, { mode: 0o600 });
    fs.writeFileSync(certPath, certPem);
    tlsKeyPem = privPem;
    tlsCertPem = certPem;
  }

  // Trích xuất mã băm SPKI SHA-256 chuẩn OkHttp CertificatePinner & Android <pin-set>
  const x509 = new crypto.X509Certificate(tlsCertPem);
  const spkiDer = x509.publicKey.export({ type: 'spki', format: 'der' });
  const spkiHashBase64 = crypto.createHash('sha256').update(spkiDer).digest('base64');
  tlsSpkiPinSha256 = `sha256/${spkiHashBase64}`;
  tlsCertFingerprintSha256 = x509.fingerprint256;

  return {
    key: tlsKeyPem,
    cert: tlsCertPem,
    spkiPinSha256: tlsSpkiPinSha256,
    spkiHashBase64,
    fingerprintSha256: tlsCertFingerprintSha256,
    subject: x509.subject,
    validTo: x509.validTo
  };
}
