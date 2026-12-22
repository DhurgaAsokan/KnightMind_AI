import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

interface FirebaseAppletConfig {
  projectId: string;
}

function loadProjectId(): string | null {
  const environmentProjectId = process.env.FIREBASE_PROJECT_ID?.trim();
  if (environmentProjectId && environmentProjectId !== 'remixed-project-id') {
    return environmentProjectId;
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      console.warn(
        '[KnightMind AI] firebase-applet-config.json not found. Auth-protected routes will require Firebase setup.',
      );
      return null;
    }
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
      console.warn(
        '[KnightMind AI] Firebase projectId is not configured in firebase-applet-config.json.',
      );
      return null;
    }
    return parsed.projectId;
  } catch (error) {
    console.warn(
      '[KnightMind AI] Unable to read firebase-applet-config.json:',
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

const projectId = loadProjectId();
function loadAdminCredential() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return undefined;
  try {
    return cert(JSON.parse(raw));
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must contain valid service account JSON.');
  }
}

const adminCredential = loadAdminCredential();
const hasAdminCredentials = Boolean(
  adminCredential || process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.K_SERVICE,
);
const adminApp = projectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId, ...(adminCredential ? { credential: adminCredential } : {}) })
  : null;
const adminAuth = adminApp ? getAuth(adminApp) : null;
const adminDb = adminApp ? getFirestore(adminApp) : null;

function normalizeUsername(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Enter a valid username.');
  const username = value.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(username)) {
    throw new Error('Usernames must be 3–24 characters and use letters, numbers, or underscores.');
  }
  return username;
}

export async function claimUsernameForUser(value: unknown, uid: string): Promise<void> {
  if (!hasAdminCredentials) throw new Error('Username sign-in requires server-only Firebase Admin credentials.');
  if (!adminDb) throw new Error('Firebase username storage is not configured.');
  const username = normalizeUsername(value);
  const usernameRef = adminDb.collection('usernameMappings').doc(username);
  await adminDb.runTransaction(async (transaction) => {
    const current = await transaction.get(usernameRef);
    if (current.exists && current.get('uid') !== uid) throw new Error('That username is already in use.');
    transaction.set(usernameRef, { uid, createdAt: current.exists ? current.get('createdAt') : FieldValue.serverTimestamp() });
  });
}

export async function createUsernameLoginToken(value: unknown, password: unknown): Promise<string> {
  if (!hasAdminCredentials) throw new Error('Username sign-in requires server-only Firebase Admin credentials.');
  if (!adminDb || !adminAuth) throw new Error('Firebase username authentication is not configured.');
  const username = normalizeUsername(value);
  if (typeof password !== 'string' || password.length < 1 || password.length > 4096) {
    throw new Error('Invalid username or password.');
  }
  const mapping = await adminDb.collection('usernameMappings').doc(username).get();
  const uid = mapping.exists ? mapping.get('uid') : undefined;
  if (typeof uid !== 'string') throw new Error('Invalid username or password.');
  const user = await adminAuth.getUser(uid);
  if (!user.email) throw new Error('Invalid username or password.');

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  let apiKey = process.env.FIREBASE_WEB_API_KEY?.trim();
  if (!apiKey && fs.existsSync(configPath)) {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { apiKey?: string };
    apiKey = config.apiKey?.trim();
  }
  if (!apiKey) throw new Error('Firebase Web API key is not configured for username sign-in.');

  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: user.email, password, returnSecureToken: true }),
  });
  const result = (await response.json().catch(() => ({}))) as { localId?: string };
  if (!response.ok || result.localId !== uid) throw new Error('Invalid username or password.');
  return adminAuth.createCustomToken(uid);
}

export interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!adminAuth) {
    res.status(503).json({
      error: 'Firebase Authentication is not configured yet. Please complete Firebase setup first.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    next();
  } catch (error) {
    console.error('Firebase token verification failed:', error instanceof Error ? error.message : error);
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }
}

export async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  if (!adminAuth) {
    next();
    return;
  }

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) {
      try {
        req.user = await adminAuth.verifyIdToken(token);
      } catch {
        // Ignore invalid optional tokens
      }
    }
  }
  next();
}
