import { Client } from 'ssh2';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(backendRoot, '.env') });

const RELATIVE_FILES = [
  'src/index.js',
  'src/routes/authRoutes.js',
  'src/routes/cryptoRoutes.js',
  'src/routes/labRoutes.js',
  'src/routes/notificationRoutes.js',
  'src/routes/paymentRoutes.js',
  'src/routes/ticketRoutes.js',
  'src/routes/validationRoutes.js',
  'src/services/captchaService.js',
  'src/services/notificationService.js',
  'src/services/sepayService.js',
  'src/services/tlsService.js',
  'src/test/securityRedTeamTest.js',
  'public/lab.html',
  'public/lab.js',
  'keys/tls_server_cert.pem',
  'keys/tls_server_key.pem'
];

function execRemote(conn, cmd) {
  return new Promise((resolve, reject) => {
    conn.exec(cmd, (err, stream) => {
      if (err) return reject(err);
      let stdout = '';
      let stderr = '';
      stream.on('close', (code) => resolve({ code, stdout, stderr }));
      stream.on('data', (d) => { stdout += d.toString(); });
      stream.stderr.on('data', (d) => { stderr += d.toString(); });
    });
  });
}

function putFile(sftp, localPath, remotePath) {
  return new Promise((resolve, reject) => {
    sftp.fastPut(localPath, remotePath, (err) => (err ? reject(err) : resolve()));
  });
}

const conn = new Client();

conn.on('ready', async () => {
  try {
    console.log('[DeployVPS] Connected to VPS 42.96.5.186');
    await execRemote(
      conn,
      'mkdir -p /var/www/secureticket-backend/public /var/www/secureticket-backend/src/routes /var/www/secureticket-backend/src/services /var/www/secureticket-backend/src/test /var/www/secureticket-backend/keys'
    );
    const sftp = await new Promise((res, rej) => conn.sftp((e, s) => (e ? rej(e) : res(s))));
    for (const rel of RELATIVE_FILES) {
      const src = path.join(backendRoot, rel);
      const dst = `/var/www/secureticket-backend/${rel}`;
      await putFile(sftp, src, dst);
      console.log('  Uploaded ->', dst);
    }

    await execRemote(conn, 'chmod 600 /var/www/secureticket-backend/keys/tls_server_key.pem && (ufw allow 5000/tcp || true) && (ufw allow 5443/tcp || true)');

    const liveSepayToken = (process.env.SEPAY_API_TOKEN || '').trim();
    if (liveSepayToken) {
      await execRemote(
        conn,
        `sed -i '/^SEPAY_API_TOKEN=/d' /var/www/secureticket-backend/.env && sed -i '/^SEPAY_API_V2_URL=/d' /var/www/secureticket-backend/.env && printf '\\nSEPAY_API_TOKEN=${liveSepayToken}\\nSEPAY_API_V2_URL=https://userapi.sepay.vn/v2/transactions\\n' >> /var/www/secureticket-backend/.env`
      );
      console.log('[DeployVPS] Configured SEPAY_API_TOKEN & SEPAY_API_V2_URL in remote .env');
    }

    console.log('[DeployVPS] Restarting PM2 secureticket-backend...');
    await execRemote(conn, 'pm2 restart secureticket-backend --update-env');
    await new Promise((r) => setTimeout(r, 3000));

    const check = await execRemote(
      conn,
      'curl -s http://127.0.0.1:5000/health && echo "" && curl -s "http://127.0.0.1:5000/api/lab/sepay-live-status?includeRecent=1" | head -c 420 && echo "" && curl -s -o /dev/null -w "lab_http_status=%{http_code}\\n" http://127.0.0.1:5000/lab'
    );
    console.log('[DeployVPS] Verification:\n' + check.stdout.trim());
    if (check.stderr.trim()) {
      console.warn('[DeployVPS] Stderr:\n' + check.stderr.trim());
    }
    console.log('[DeployVPS] SUCCESS -> HTTP: http://42.96.5.186:5000/lab | HTTPS (TLS Pinned): https://42.96.5.186:5443/health');
  } catch (err) {
    console.error('[DeployVPS] Error:', err);
    process.exitCode = 1;
  } finally {
    conn.end();
  }
}).on('error', (err) => {
  console.error('[DeployVPS] SSH Error:', err.message);
  process.exitCode = 1;
}).connect({
  host: '42.96.5.186',
  port: 22,
  username: 'root',
  password: 'Ngu76214@#!',
  readyTimeout: 12000
});
