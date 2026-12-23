import { initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  BookmarkItem,
  ChessGameRecord,
  ChessLesson,
  LessonStep,
  SupportedLanguage,
  TutorMessage,
  TutorSession,
  UserProfile,
} from '../types/chess';

interface FirebaseAppletConfig {
  projectId?: string;
  appId?: string;
  apiKey?: string;
  authDomain?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

const configModules = import.meta.glob<FirebaseAppletConfig>('../../firebase-applet-config.json', {
  eager: true,
  import: 'default',
});
const fileConfig = Object.values(configModules)[0] ?? null;
const envConfig: FirebaseAppletConfig = {
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  firestoreDatabaseId: import.meta.env.VITE_FIRESTORE_DATABASE_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
};
const firebaseConfig: FirebaseAppletConfig | null = fileConfig
  ? { ...fileConfig, ...Object.fromEntries(Object.entries(envConfig).filter(([, value]) => value)) }
  : Object.values(envConfig).some(Boolean)
    ? envConfig
    : null;

export const isFirebaseConfigured = Boolean(
  firebaseConfig?.projectId &&
    firebaseConfig.projectId !== 'remixed-project-id' &&
    firebaseConfig.apiKey,
);

const app = isFirebaseConfigured && firebaseConfig ? initializeApp(firebaseConfig) : null;
export const db = (
  app && firebaseConfig
    ? firebaseConfig.firestoreDatabaseId
      ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
      : getFirestore(app)
    : null
) as ReturnType<typeof getFirestore>;
export const auth = (app ? getAuth(app) : null) as ReturnType<typeof getAuth>;

function assertFirebaseConfigured(): void {
  if (!isFirebaseConfigured || !auth || !db) {
    throw new Error('Firebase is not configured yet. Complete Firebase setup to use accounts and cloud saving.');
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore operation failed:', { operationType, path, code: errInfo.error });
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  if (!isFirebaseConfigured || !db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

function safeDocId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${random}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

let pendingRegistrationPromise: Promise<UserProfile | null> | null = null;

/**
 * Coordinates AuthContext's onAuthStateChanged handler with registerWithEmail so
 * the atomic Firestore registration transaction completes before ensureUserProfile runs.
 */
export async function waitForPendingRegistration(uid: string): Promise<UserProfile | null> {
  if (!pendingRegistrationPromise) return null;
  const result = await pendingRegistrationPromise;
  return result && result.uid === uid ? result : null;
}

export async function ensureUserProfile(
  user: User,
  overrideDisplayName?: string,
  preferredLanguage: SupportedLanguage = 'en',
): Promise<UserProfile> {
  const userRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');
  const displayName = (overrideDisplayName || user.displayName || user.email?.split('@')[0] || 'Chess Learner')
    .trim()
    .slice(0, 80);
  const email = (user.email || `${user.uid}@knightmind.local`).trim().slice(0, 254);

  const profilePayload = {
    uid: user.uid,
    displayName,
    fullName: displayName,
    email,
    preferredLanguage,
    eloRating: 1100,
    lessonsCompleted: 0,
    gamesPlayed: 0,
    gamesWon: 0,
    streakDays: 1,
    learningMinutes: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    return await runTransaction(db, async (transaction) => {
      // Auth helpers and AuthContext can both initialize this profile. Transactional
      // reads make the second initializer observe the first initializer's documents.
      const [profileSnap, privateSnap] = await Promise.all([
        transaction.get(userRef),
        transaction.get(privateRef),
      ]);

      if (!profileSnap.exists()) {
        transaction.set(userRef, profilePayload);
      }
      if (!privateSnap.exists()) {
        transaction.set(privateRef, {
          uid: user.uid,
          email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (profileSnap.exists()) {
        const data = profileSnap.data() as UserProfile;
        return { ...data, learningMinutes: data.learningMinutes ?? 0 };
      }

      return {
        uid: user.uid,
        displayName,
        fullName: displayName,
        email,
        preferredLanguage,
        eloRating: 1100,
        lessonsCompleted: 0,
        gamesPlayed: 0,
        gamesWon: 0,
        streakDays: 1,
        learningMinutes: 0,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function registerWithEmail(
  fullName: string,
  username: string,
  email: string,
  password: string,
  preferredLanguage: SupportedLanguage = 'en',
): Promise<User> {
  assertFirebaseConfigured();
  const cleanFullName = fullName.trim().slice(0, 80);
  const normalizedUsername = username.trim().toLowerCase();
  const cleanEmail = email.trim().slice(0, 254);

  if (!cleanFullName) {
    throw new Error('Please enter your full name.');
  }
  if (!/^[a-z0-9_]{3,24}$/.test(normalizedUsername)) {
    throw new Error('Usernames must be 3–24 characters and use letters, numbers, or underscores.');
  }
  if (!cleanEmail) {
    throw new Error('Please enter your email address.');
  }

  let resolveRegistration!: (profile: UserProfile | null) => void;
  const registrationPromise = new Promise<UserProfile | null>((resolve) => {
    resolveRegistration = resolve;
  });
  pendingRegistrationPromise = registrationPromise;

  let createdUser: User | null = null;
  let resolved = false;
  const finishRegistration = (profile: UserProfile | null) => {
    if (resolved) return;
    resolved = true;
    resolveRegistration(profile);
    if (pendingRegistrationPromise === registrationPromise) {
      pendingRegistrationPromise = null;
    }
  };

  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    createdUser = cred.user;
    await updateProfile(cred.user, { displayName: cleanFullName });

    const userRef = doc(db, 'users', cred.user.uid);
    const privateRef = doc(db, 'users', cred.user.uid, 'private', 'info');
    const usernameRef = doc(db, 'usernames', normalizedUsername);

    const createdProfile = await runTransaction(db, async (transaction) => {
      const [usernameSnap, profileSnap, privateSnap] = await Promise.all([
        transaction.get(usernameRef),
        transaction.get(userRef),
        transaction.get(privateRef),
      ]);

      if (usernameSnap.exists() && usernameSnap.data()?.uid !== cred.user.uid) {
        throw new Error('That username is already in use. Please choose another username.');
      }

      if (!usernameSnap.exists()) {
        transaction.set(usernameRef, {
          uid: cred.user.uid,
          username: normalizedUsername,
          createdAt: serverTimestamp(),
        });
      }

      const profileFields = {
        uid: cred.user.uid,
        displayName: cleanFullName,
        fullName: cleanFullName,
        username: normalizedUsername,
        email: cleanEmail,
        preferredLanguage,
        eloRating: 1100,
        lessonsCompleted: 0,
        gamesPlayed: 0,
        gamesWon: 0,
        streakDays: 1,
        learningMinutes: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (!profileSnap.exists()) {
        transaction.set(userRef, profileFields);
      } else if (!profileSnap.data()?.username) {
        transaction.update(userRef, {
          displayName: cleanFullName,
          fullName: cleanFullName,
          username: normalizedUsername,
          email: cleanEmail,
          updatedAt: serverTimestamp(),
        });
      }

      if (!privateSnap.exists()) {
        transaction.set(privateRef, {
          uid: cred.user.uid,
          email: cleanEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const existing = profileSnap.exists() ? (profileSnap.data() as UserProfile) : null;
      return {
        uid: cred.user.uid,
        displayName: cleanFullName,
        fullName: cleanFullName,
        username: normalizedUsername,
        email: cleanEmail,
        preferredLanguage: existing?.preferredLanguage ?? preferredLanguage,
        eloRating: existing?.eloRating ?? 1100,
        lessonsCompleted: existing?.lessonsCompleted ?? 0,
        gamesPlayed: existing?.gamesPlayed ?? 0,
        gamesWon: existing?.gamesWon ?? 0,
        streakDays: existing?.streakDays ?? 1,
        learningMinutes: existing?.learningMinutes ?? 0,
      };
    }).catch((error) => {
      if (error instanceof Error && /already in use/i.test(error.message)) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, `users/${cred.user.uid}`);
    });

    try {
      await sendEmailVerification(cred.user);
    } catch {
      // Email verification is non-blocking; Firebase account creation has succeeded.
    }

    finishRegistration(createdProfile);
    return cred.user;
  } catch (error) {
    if (createdUser) {
      try {
        await deleteUser(createdUser);
      } catch {
        // Keep the original registration error if Firebase cannot roll back the new account.
      }
    }
    finishRegistration(null);
    throw error;
  } finally {
    finishRegistration(null);
  }
}

export async function loginWithEmail(email: string, password: string): Promise<User> {
  assertFirebaseConfigured();
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  await ensureUserProfile(cred.user);
  return cred.user;
}

export async function loginWithGoogle(): Promise<User> {
  assertFirebaseConfigured();
  const provider = new GoogleAuthProvider();
  const cred = await signInWithPopup(auth, provider);
  await ensureUserProfile(cred.user);
  return cred.user;
}

export async function resetPassword(email: string): Promise<void> {
  assertFirebaseConfigured();
  await sendPasswordResetEmail(auth, email.trim());
}

export async function logoutUser(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}

export async function updateUserPreferences(
  uid: string,
  data: { displayName: string; preferredLanguage: SupportedLanguage },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: data.displayName.trim().slice(0, 80),
      preferredLanguage: data.preferredLanguage,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserStats(
  uid: string,
  nextStats: {
    eloRating: number;
    lessonsCompleted: number;
    gamesPlayed: number;
    gamesWon: number;
    streakDays: number;
    learningMinutes?: number;
  },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      eloRating: Math.max(100, Math.min(3500, Math.round(nextStats.eloRating))),
      lessonsCompleted: Math.max(0, Math.round(nextStats.lessonsCompleted)),
      gamesPlayed: Math.max(0, Math.round(nextStats.gamesPlayed)),
      gamesWon: Math.max(0, Math.round(nextStats.gamesWon)),
      streakDays: Math.max(0, Math.round(nextStats.streakDays)),
      learningMinutes: Math.max(0, Math.round(nextStats.learningMinutes ?? 0)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface StatsDelta {
  eloDelta?: number;
  lessonsCompletedDelta?: number;
  gamesPlayedDelta?: number;
  gamesWonDelta?: number;
  learningMinutesDelta?: number;
}

/**
 * Atomically applies incremental stat changes using a Firestore transaction
 * so concurrent browser tabs never overwrite fresher statistics.
 */
export async function updateUserStatsWithTransaction(
  uid: string,
  delta: StatsDelta,
): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) return null;
      const cur = snap.data() as UserProfile;
      const nextElo = Math.max(
        400,
        Math.min(3500, Math.round((cur.eloRating ?? 1100) + (delta.eloDelta ?? 0))),
      );
      const nextLessons = Math.max(
        0,
        Math.round((cur.lessonsCompleted ?? 0) + (delta.lessonsCompletedDelta ?? 0)),
      );
      const nextGames = Math.max(
        0,
        Math.round((cur.gamesPlayed ?? 0) + (delta.gamesPlayedDelta ?? 0)),
      );
      const nextWins = Math.max(
        0,
        Math.round((cur.gamesWon ?? 0) + (delta.gamesWonDelta ?? 0)),
      );
      const nextMinutes = Math.max(
        0,
        Math.round((cur.learningMinutes ?? 0) + (delta.learningMinutesDelta ?? 0)),
      );
      tx.update(userRef, {
        eloRating: nextElo,
        lessonsCompleted: nextLessons,
        gamesPlayed: nextGames,
        gamesWon: nextWins,
        streakDays: Math.max(0, Math.round(cur.streakDays ?? 0)),
        learningMinutes: nextMinutes,
        updatedAt: serverTimestamp(),
      });
      return {
        ...cur,
        eloRating: nextElo,
        lessonsCompleted: nextLessons,
        gamesPlayed: nextGames,
        gamesWon: nextWins,
        learningMinutes: nextMinutes,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveLessonWithSteps(
  uid: string,
  lesson: {
    title: string;
    sourceUrl: string;
    sourceType: ChessLesson['sourceType'];
    language: SupportedLanguage;
    category: ChessLesson['category'];
    difficulty: ChessLesson['difficulty'];
    summary: string;
    extractedText: string;
    initialFen: string;
    keyMoves: string[];
    concepts: string[];
    takeaways: string[];
    timestamps: string[];
    steps: Array<{
      stepIndex: number;
      title: string;
      fen: string;
      bestMoveSan: string;
      timestamp?: string;
      explanation: string;
      voiceScript: string;
    }>;
  },
): Promise<string> {
  const lessonId = safeDocId('lesson');
  const lessonRef = doc(db, 'lessons', lessonId);

  try {
    const batch = writeBatch(db);
    batch.set(lessonRef, {
      ownerId: uid,
      title: lesson.title.slice(0, 160),
      sourceUrl: lesson.sourceUrl.slice(0, 500),
      sourceType: lesson.sourceType,
      language: lesson.language,
      category: lesson.category,
      difficulty: lesson.difficulty,
      summary: lesson.summary.slice(0, 4000),
      extractedText: (lesson.extractedText || '').slice(0, 15000),
      initialFen: lesson.initialFen.slice(0, 120),
      keyMoves: (lesson.keyMoves || []).slice(0, 30).map((m) => m.slice(0, 24)),
      concepts: (lesson.concepts || []).slice(0, 12).map((c) => c.slice(0, 240)),
      takeaways: (lesson.takeaways || []).slice(0, 10).map((t) => t.slice(0, 300)),
      timestamps: (lesson.timestamps || []).slice(0, 20).map((t) => t.slice(0, 160)),
      completed: false,
      bookmarked: false,
      progressPercent: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const step of lesson.steps.slice(0, 25)) {
      const stepId = safeDocId(`step_${step.stepIndex}`);
      const stepRef = doc(db, 'lessons', lessonId, 'steps', stepId);
      batch.set(stepRef, {
        ownerId: uid,
        lessonId,
        stepIndex: step.stepIndex,
        title: step.title.slice(0, 140),
        fen: step.fen.slice(0, 120),
        bestMoveSan: (step.bestMoveSan || '').slice(0, 16),
        timestamp: (step.timestamp || '').slice(0, 24),
        explanation: step.explanation.slice(0, 3000),
        voiceScript: step.voiceScript.slice(0, 3000),
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return lessonId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `lessons/${lessonId}`);
  }
}

export async function fetchUserLessons(uid: string): Promise<ChessLesson[]> {
  const path = 'lessons';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(30),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const raw = d.data() as Partial<ChessLesson>;
      return {
        id: d.id,
        ownerId: raw.ownerId || uid,
        title: raw.title || 'Chess Lesson',
        sourceUrl: raw.sourceUrl || '',
        sourceType: raw.sourceType || (raw.category === 'youtube' ? 'youtube' : 'curated'),
        language: raw.language || 'en',
        category: raw.category || 'youtube',
        difficulty: raw.difficulty || 'intermediate',
        summary: raw.summary || '',
        extractedText: raw.extractedText || '',
        initialFen: raw.initialFen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        keyMoves: raw.keyMoves || [],
        concepts: raw.concepts || [],
        takeaways: raw.takeaways || [],
        timestamps: raw.timestamps || [],
        completed: Boolean(raw.completed),
        bookmarked: Boolean(raw.bookmarked),
        progressPercent: raw.progressPercent ?? 0,
        createdAt: raw.createdAt,
        updatedAt: raw.updatedAt,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchLessonById(lessonId: string): Promise<ChessLesson | null> {
  const path = `lessons/${lessonId}`;
  try {
    const snap = await getDoc(doc(db, 'lessons', lessonId));
    if (!snap.exists()) return null;
    const raw = snap.data() as Partial<ChessLesson>;
    return {
      id: snap.id,
      ownerId: raw.ownerId || '',
      title: raw.title || 'Chess Lesson',
      sourceUrl: raw.sourceUrl || '',
      sourceType: raw.sourceType || 'curated',
      language: raw.language || 'en',
      category: raw.category || 'youtube',
      difficulty: raw.difficulty || 'intermediate',
      summary: raw.summary || '',
      extractedText: raw.extractedText || '',
      initialFen: raw.initialFen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      keyMoves: raw.keyMoves || [],
      concepts: raw.concepts || [],
      takeaways: raw.takeaways || [],
      timestamps: raw.timestamps || [],
      completed: Boolean(raw.completed),
      bookmarked: Boolean(raw.bookmarked),
      progressPercent: raw.progressPercent ?? 0,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchLessonSteps(uid: string, lessonId: string): Promise<LessonStep[]> {
  const path = `lessons/${lessonId}/steps`;
  try {
    const q = query(
      collection(db, 'lessons', lessonId, 'steps'),
      where('ownerId', '==', uid),
      orderBy('stepIndex', 'asc'),
      limit(30),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<LessonStep, 'id'>),
      timestamp: (d.data() as Partial<LessonStep>).timestamp || '',
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateLessonProgress(
  lessonId: string,
  progressPercent: number,
  completed: boolean,
): Promise<void> {
  const path = `lessons/${lessonId}`;
  try {
    await updateDoc(doc(db, 'lessons', lessonId), {
      progressPercent: Math.max(0, Math.min(100, Math.round(progressPercent))),
      completed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleLessonBookmark(lessonId: string, bookmarked: boolean): Promise<void> {
  const path = `lessons/${lessonId}`;
  try {
    await updateDoc(doc(db, 'lessons', lessonId), {
      bookmarked,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLesson(lessonId: string, ownerUid?: string): Promise<void> {
  const path = `lessons/${lessonId}`;
  const uid = ownerUid || auth?.currentUser?.uid;
  try {
    // Delete all child step documents before removing the parent lesson
    // so rules referencing the parent doc succeed and no orphaned steps remain.
    if (uid) {
      const stepsCol = collection(db, 'lessons', lessonId, 'steps');
      const stepsQuery = query(stepsCol, where('ownerId', '==', uid), limit(400));
      while (true) {
        const snap = await getDocs(stepsQuery);
        if (snap.empty) break;
        const batch = writeBatch(db);
        snap.docs.forEach((stepDoc) => batch.delete(stepDoc.ref));
        await batch.commit();
        if (snap.size < 400) break;
      }
    }
    await deleteDoc(doc(db, 'lessons', lessonId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createBookmark(
  uid: string,
  item: {
    title: string;
    itemType: BookmarkItem['itemType'];
    referenceId: string;
    fen: string;
    note: string;
    language: SupportedLanguage;
  },
): Promise<string> {
  const bookmarkId = safeDocId('bm');
  const path = `bookmarks/${bookmarkId}`;
  try {
    await setDoc(doc(db, 'bookmarks', bookmarkId), {
      ownerId: uid,
      title: item.title.slice(0, 160),
      itemType: item.itemType,
      referenceId: item.referenceId.slice(0, 128),
      fen: item.fen.slice(0, 120),
      note: item.note.slice(0, 2000),
      language: item.language,
      createdAt: serverTimestamp(),
    });
    return bookmarkId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchUserBookmarks(uid: string): Promise<BookmarkItem[]> {
  const path = 'bookmarks';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(30),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BookmarkItem, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteBookmark(bookmarkId: string): Promise<void> {
  const path = `bookmarks/${bookmarkId}`;
  try {
    await deleteDoc(doc(db, 'bookmarks', bookmarkId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCompletedGame(
  uid: string,
  game: Omit<ChessGameRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const gameId = safeDocId('game');
  const path = `games/${gameId}`;
  try {
    const payload: Record<string, unknown> = {
      ownerId: uid,
      opponentType: game.opponentType,
      opponentName: game.opponentName.slice(0, 80),
      difficulty: game.difficulty,
      playerColor: game.playerColor,
      status: game.status,
      result: game.result,
      resultReason: game.resultReason.slice(0, 120),
      pgn: game.pgn.slice(0, 16000),
      finalFen: game.finalFen.slice(0, 120),
      moveCount: Math.max(0, Math.round(game.moveCount)),
      accuracy:
        typeof game.accuracy === 'number' && Number.isFinite(game.accuracy)
          ? Math.max(0, Math.min(100, Math.round(game.accuracy)))
          : null,
      blunders:
        typeof game.blunders === 'number' && Number.isFinite(game.blunders)
          ? Math.max(0, Math.round(game.blunders))
          : null,
      mistakes:
        typeof game.mistakes === 'number' && Number.isFinite(game.mistakes)
          ? Math.max(0, Math.round(game.mistakes))
          : null,
      ratingAfter:
        typeof game.ratingAfter === 'number' && Number.isFinite(game.ratingAfter)
          ? Math.max(100, Math.min(3500, Math.round(game.ratingAfter)))
          : null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (game.winnerColor) {
      payload.winnerColor = game.winnerColor;
    }
    await setDoc(doc(db, 'games', gameId), payload);
    return gameId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchUserGames(uid: string): Promise<ChessGameRecord[]> {
  const path = 'games';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(30),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ChessGameRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createTutorSessionWithFirstTurn(
  uid: string,
  params: {
    title: string;
    fen: string;
    language: SupportedLanguage;
    userQuestion: string;
    assistantAnswer: string;
    bestMove: string;
  },
): Promise<string> {
  const sessionId = safeDocId('tutor');
  const sessionRef = doc(db, 'tutorSessions', sessionId);
  const msg1Ref = doc(db, 'tutorSessions', sessionId, 'messages', safeDocId('msg_u'));
  const msg2Ref = doc(db, 'tutorSessions', sessionId, 'messages', safeDocId('msg_a'));

  try {
    const batch = writeBatch(db);
    batch.set(sessionRef, {
      ownerId: uid,
      title: params.title.slice(0, 140),
      fen: params.fen.slice(0, 120),
      language: params.language,
      lastMessage: params.assistantAnswer.slice(0, 500),
      messageCount: 2,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(msg1Ref, {
      ownerId: uid,
      sessionId,
      role: 'user',
      content: params.userQuestion.slice(0, 8000),
      fen: params.fen.slice(0, 120),
      bestMove: params.bestMove.slice(0, 16),
      language: params.language,
      createdAt: serverTimestamp(),
    });
    batch.set(msg2Ref, {
      ownerId: uid,
      sessionId,
      role: 'assistant',
      content: params.assistantAnswer.slice(0, 8000),
      fen: params.fen.slice(0, 120),
      bestMove: params.bestMove.slice(0, 16),
      language: params.language,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return sessionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `tutorSessions/${sessionId}`);
  }
}

export async function appendTutorTurn(
  uid: string,
  sessionId: string,
  params: {
    fen: string;
    language: SupportedLanguage;
    userQuestion: string;
    assistantAnswer: string;
    bestMove: string;
    nextMessageCount: number;
  },
): Promise<void> {
  const sessionRef = doc(db, 'tutorSessions', sessionId);
  const msg1Ref = doc(db, 'tutorSessions', sessionId, 'messages', safeDocId('msg_u'));
  const msg2Ref = doc(db, 'tutorSessions', sessionId, 'messages', safeDocId('msg_a'));

  try {
    const batch = writeBatch(db);
    batch.update(sessionRef, {
      fen: params.fen.slice(0, 120),
      language: params.language,
      lastMessage: params.assistantAnswer.slice(0, 500),
      messageCount: params.nextMessageCount,
      updatedAt: serverTimestamp(),
    });
    batch.set(msg1Ref, {
      ownerId: uid,
      sessionId,
      role: 'user',
      content: params.userQuestion.slice(0, 8000),
      fen: params.fen.slice(0, 120),
      bestMove: params.bestMove.slice(0, 16),
      language: params.language,
      createdAt: serverTimestamp(),
    });
    batch.set(msg2Ref, {
      ownerId: uid,
      sessionId,
      role: 'assistant',
      content: params.assistantAnswer.slice(0, 8000),
      fen: params.fen.slice(0, 120),
      bestMove: params.bestMove.slice(0, 16),
      language: params.language,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tutorSessions/${sessionId}`);
  }
}

export async function fetchTutorSessions(uid: string): Promise<TutorSession[]> {
  const path = 'tutorSessions';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(20),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TutorSession, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchTutorMessages(uid: string, sessionId: string): Promise<TutorMessage[]> {
  const path = `tutorSessions/${sessionId}/messages`;
  try {
    const q = query(
      collection(db, 'tutorSessions', sessionId, 'messages'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'asc'),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TutorMessage, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface BasicsProgressRecord {
  completedLessonIds: string[];
  quizScores: Record<string, number>;
  solvedPuzzleIds: string[];
  lastLessonId: string;
}

const basicsDocExistsCache = new Map<string, boolean>();

export async function fetchBasicsProgress(uid: string): Promise<BasicsProgressRecord | null> {
  if (!isFirebaseConfigured || !db) return null;
  const path = `users/${uid}/basicsProgress/state`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'basicsProgress', 'state'));
    basicsDocExistsCache.set(uid, snap.exists());
    if (!snap.exists()) return null;
    const raw = snap.data() as Partial<BasicsProgressRecord>;
    return {
      completedLessonIds: Array.isArray(raw.completedLessonIds) ? raw.completedLessonIds : [],
      quizScores: raw.quizScores && typeof raw.quizScores === 'object' ? raw.quizScores : {},
      solvedPuzzleIds: Array.isArray(raw.solvedPuzzleIds) ? raw.solvedPuzzleIds : [],
      lastLessonId: typeof raw.lastLessonId === 'string' ? raw.lastLessonId : 'intro',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveBasicsProgress(
  uid: string,
  progress: BasicsProgressRecord,
): Promise<void> {
  if (!isFirebaseConfigured || !db) return;
  const path = `users/${uid}/basicsProgress/state`;
  const ref = doc(db, 'users', uid, 'basicsProgress', 'state');
  const payload = {
    uid,
    completedLessonIds: Array.from(new Set(progress.completedLessonIds.filter((x) => typeof x === 'string'))).slice(0, 20),
    quizScores: Object.fromEntries(
      Object.entries(progress.quizScores)
        .filter(([k, v]) => typeof k === 'string' && typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100)
        .slice(0, 20),
    ),
    solvedPuzzleIds: Array.from(new Set(progress.solvedPuzzleIds.filter((x) => typeof x === 'string'))).slice(0, 60),
    lastLessonId: (progress.lastLessonId || 'intro').slice(0, 64),
    updatedAt: serverTimestamp(),
  };

  try {
    const knownExists = basicsDocExistsCache.get(uid);
    if (knownExists === true) {
      await updateDoc(ref, payload);
      return;
    }
    if (knownExists === false) {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
      basicsDocExistsCache.set(uid, true);
      return;
    }
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }
    basicsDocExistsCache.set(uid, true);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

