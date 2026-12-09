import assert from 'node:assert/strict';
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

test('Google exchange rejects a missing Firebase token', async () => {
  const response = await fetch(`${baseUrl}/api/auth/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grantType: 'firebase_google' })
  });
  assert.equal(response.status, 400);
});

test('Email exchange rejects a missing Firebase token', async () => {
  const response = await fetch(`${baseUrl}/api/auth/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grantType: 'firebase_email' })
  });
  assert.equal(response.status, 400);
});

test('registration rejects the former password-only contract', async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'new@example.com', password: 'Secret123!', fullName: 'New User', captchaId: 'id', captchaAnswer: '1234' })
  });
  assert.equal(response.status, 400);
});

test('Google exchange rejects the former authorization code grant', async () => {
  const response = await fetch(`${baseUrl}/api/auth/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grantType: 'authorization_code', code: 'untrusted' })
  });
  assert.equal(response.status, 400);
});

test('Google exchange does not issue JWTs when Firebase Admin is unconfigured', async () => {
  const previousProjectId = process.env.FIREBASE_PROJECT_ID;
  delete process.env.FIREBASE_PROJECT_ID;
  try {
    const response = await fetch(`${baseUrl}/api/auth/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grantType: 'firebase_google', googleIdToken: 'x'.repeat(120) })
    });
    assert.equal(response.status, 503);
  } finally {
    if (previousProjectId) process.env.FIREBASE_PROJECT_ID = previousProjectId;
  }
});
