import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import express from 'express';
import authRouter from '../src/routes/authRoutes.js';

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);
let server;
let baseUrl;

before(async () => {
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
});

test('email-only OAuth authorization cannot issue a code', async () => {
  const response = await fetch(`${baseUrl}/api/auth/oauth/authorize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'someone@example.com' })
  });
  assert.equal(response.status, 404);
});

async function assertAuthRejected(path, body, status, expectedError) {
  const response = await fetch(`${baseUrl}/api/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Request-Nonce': randomUUID() },
    body: JSON.stringify(body)
  });
  assert.equal(response.status, status);
  assert.equal(response.headers.get('X-Auth-Nonce-Verified'), 'true');
  const result = await response.json();
  assert.equal(result.success, false);
  assert.match(result.error, expectedError);
  assert.equal(result.data?.accessToken, undefined);
  assert.equal(result.data?.refreshToken, undefined);
}

const invalidFirebaseToken = /Firebase ID token không hợp lệ/;

test('Google exchange rejects a missing Firebase token', async () => {
  await assertAuthRejected('oauth/token', { grantType: 'firebase_google' }, 400, invalidFirebaseToken);
});

test('Email exchange rejects a missing Firebase token', async () => {
  await assertAuthRejected('oauth/token', { grantType: 'firebase_email' }, 400, invalidFirebaseToken);
});

test('registration rejects the former password-only contract', async () => {
  await assertAuthRejected('register', {
    email: 'new@example.com', password: 'Secret123!', fullName: 'New User', captchaId: 'id', captchaAnswer: '1234'
  }, 400, /không được phép: 'password'/);
});

test('Google exchange rejects the former authorization code grant', async () => {
  await assertAuthRejected('oauth/token', {
    grantType: 'authorization_code', code: 'untrusted'
  }, 400, invalidFirebaseToken);
});

test('Google exchange does not issue JWTs when Firebase Admin is unconfigured', async () => {
  const previousProjectId = process.env.FIREBASE_PROJECT_ID;
  delete process.env.FIREBASE_PROJECT_ID;
  try {
    await assertAuthRejected('oauth/token', {
      grantType: 'firebase_google', googleIdToken: 'x'.repeat(120)
    }, 503, /Firebase Authentication chưa được cấu hình/);
  } finally {
    if (previousProjectId !== undefined) process.env.FIREBASE_PROJECT_ID = previousProjectId;
  }
});
