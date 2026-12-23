import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

interface FirebaseAppletConfig {
  projectId: string;
}

function loadProjectId(): string | null {
  const environmentProjectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (environmentProjectId && environmentProjectId !== 'remixed-project-id') {
    return environmentProjectId;
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      console.warn(
        '[KnightMind AI] Firebase projectId not found in environment variables or firebase-applet-config.json. Auth-protected routes will require Firebase setup.',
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
// Verify Firebase Client SDK ID tokens using Google's public x509 certificates.
// No Firebase Admin service-account private key is required for ID token verification.
const adminApp = projectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId })
  : null;
const adminAuth = adminApp ? getAuth(adminApp) : null;

export function isFirebaseAuthConfigured(): boolean {
  return Boolean(adminAuth);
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
