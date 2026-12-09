import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

async function verifyFirebaseToken(idToken) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) {
    const error = new Error('Firebase Authentication chưa được cấu hình trên máy chủ.');
    error.statusCode = 503;
    throw error;
  }

  if (!getApps().length) {
    initializeApp({ credential: applicationDefault(), projectId });
  }

  return getAuth().verifyIdToken(idToken, true);
}

export async function verifyFirebaseGoogleToken(idToken) {
  const decoded = await verifyFirebaseToken(idToken);
  if (decoded.firebase?.sign_in_provider !== 'google.com' ||
      decoded.email_verified !== true || !decoded.email || !decoded.uid) {
    const error = new Error('Firebase ID token không thuộc tài khoản Google đã xác minh email.');
    error.statusCode = 401;
    throw error;
  }
  return { uid: decoded.uid, email: decoded.email, name: decoded.name };
}

export async function verifyFirebaseEmailToken(idToken, requireVerified = false) {
  const decoded = await verifyFirebaseToken(idToken);
  if (decoded.firebase?.sign_in_provider !== 'password' || !decoded.email || !decoded.uid) {
    const error = new Error('Firebase ID token không thuộc tài khoản Email/Password.');
    error.statusCode = 401;
    throw error;
  }
  if (requireVerified && decoded.email_verified !== true) {
    const error = new Error('Vui lòng xác minh email trước khi đăng nhập.');
    error.statusCode = 403;
    error.errorCode = 'EMAIL_NOT_VERIFIED';
    throw error;
  }
  return { uid: decoded.uid, email: decoded.email, verified: decoded.email_verified === true };
}
