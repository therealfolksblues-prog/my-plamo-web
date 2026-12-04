// lib/socialActions.ts
import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInAnonymously, User } from 'firebase/auth';
import {
  getFirestore,
  Firestore,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

function getDefaultApp(): FirebaseApp {
  const existing = getApps().find((a) => a.name === '[DEFAULT]');
  return existing ?? initializeApp(firebaseConfig);
}

function getNamedAuthApp(): FirebaseApp {
  const existing = getApps().find((a) => a.name === 'gunpla-auth-app');
  return existing ?? initializeApp(firebaseConfig, 'gunpla-auth-app');
}

function waitForAuthState(app: FirebaseApp): Promise<User | null> {
  const auth = getAuth(app);
  if (auth.currentUser) {
    return Promise.resolve(auth.currentUser);
  }
  return new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      resolve(user);
    });
  });
}

/**
 * 管理画面用（gunpla-auth-app）と公開ページ用（[DEFAULT]）の認証状態を解決する
 */
export async function resolveWebSession(): Promise<{
  uid: string;
  db: Firestore;
} | null> {
  if (typeof window === 'undefined') return null;

  // 1. 管理画面（Googleログイン等）のセッションを確認
  const namedApp = getNamedAuthApp();
  const namedUser = await waitForAuthState(namedApp);
  if (namedUser) {
    return { uid: namedUser.uid, db: getFirestore(namedApp) };
  }

  // 2. 公開ページ（匿名ログイン等）のセッションを確認
  const defaultApp = getDefaultApp();
  const defaultUser = await waitForAuthState(defaultApp);
  if (defaultUser) {
    return { uid: defaultUser.uid, db: getFirestore(defaultApp) };
  }

  return null;
}

/**
 * 書き込み用セッション取得（未ログイン時のみ匿名ログインを実行）
 */
async function ensureWebSession(): Promise<{
  uid: string;
  db: Firestore;
}> {
  const existing = await resolveWebSession();
  if (existing) return existing;

  const defaultApp = getDefaultApp();
  const auth = getAuth(defaultApp);
  const cred = await signInAnonymously(auth);
  return { uid: cred.user.uid, db: getFirestore(defaultApp) };
}

export type ReactionKey =
  | 'likesCount'
  | 'reactPaint'
  | 'reactColor'
  | 'reactDetail'
  | 'reactCheer';

export async function getMyWebReaction(itemId: string): Promise<ReactionKey | null> {
  const session = await resolveWebSession();
  if (!session) return null;

  const snap = await getDoc(
    doc(session.db, 'garage_items', itemId, 'reactions', session.uid)
  );
  if (!snap.exists()) return null;
  return (snap.data()?.type as ReactionKey) ?? null;
}

export async function toggleWebReaction(
  itemId: string,
  selectedKey: ReactionKey
): Promise<{
  activeKey: ReactionKey | null;
  prevKey: ReactionKey | null;
}> {
  const { uid, db } = await ensureWebSession();

  const itemRef = doc(db, 'garage_items', itemId);
  const reactionRef = doc(db, 'garage_items', itemId, 'reactions', uid);

  let prevKey: ReactionKey | null = null;
  let activeKey: ReactionKey | null = null;

  await runTransaction(db, async (tx) => {
    const itemSnap = await tx.get(itemRef);
    if (!itemSnap.exists()) {
      throw new Error('作品データが見つかりません');
    }

    const reactionSnap = await tx.get(reactionRef);
    const itemData = itemSnap.data() || {};
    prevKey = reactionSnap.exists()
      ? ((reactionSnap.data()?.type as ReactionKey) ?? null)
      : null;

    const counterUpdates: Record<string, number> = {};

    if (prevKey === selectedKey) {
      const currentVal = Number(itemData[selectedKey] || 0);
      counterUpdates[selectedKey] = currentVal > 0 ? currentVal - 1 : 0;
      tx.update(itemRef, counterUpdates);
      tx.delete(reactionRef);
      activeKey = null;
    } else {
      if (prevKey) {
        const prevVal = Number(itemData[prevKey] || 0);
        counterUpdates[prevKey] = prevVal > 0 ? prevVal - 1 : 0;
      }
      const nextVal = Number(itemData[selectedKey] || 0);
      counterUpdates[selectedKey] = nextVal + 1;

      tx.update(itemRef, counterUpdates);
      tx.set(reactionRef, {
        actorUid: uid,
        type: selectedKey,
        createdAt: serverTimestamp(),
      });
      activeKey = selectedKey;
    }
  });

  return { activeKey, prevKey };
}

export async function checkIsFollowingWeb(targetUid: string): Promise<boolean> {
  const session = await resolveWebSession();
  if (!session || !targetUid || session.uid === targetUid) return false;

  const snap = await getDoc(
    doc(session.db, 'follows', `${session.uid}_${targetUid}`)
  );
  return snap.exists();
}

export async function toggleWebFollow(targetUid: string): Promise<boolean> {
  const { uid, db } = await ensureWebSession();
  if (!targetUid || uid === targetUid) return false;

  const followRef = doc(db, 'follows', `${uid}_${targetUid}`);
  let nextState = false;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(followRef);
    if (snap.exists()) {
      tx.delete(followRef);
      nextState = false;
    } else {
      tx.set(followRef, {
        followerUid: uid,
        targetUid,
        createdAt: serverTimestamp(),
      });
      nextState = true;
    }
  });

  return nextState;
}