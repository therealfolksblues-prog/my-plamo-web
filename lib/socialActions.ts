// lib/socialActions.ts
import { initializeApp, getApps } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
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

function getFirebaseClients() {
  const app = !getApps().length ? initializeApp(firebaseConfig) : getApps()[0];
  return {
    db: getFirestore(app),
    auth: getAuth(app),
  };
}

export type ReactionKey =
  | 'likesCount'
  | 'reactPaint'
  | 'reactColor'
  | 'reactDetail'
  | 'reactCheer';

export async function ensureWebUserUid(): Promise<string> {
  const { auth } = getFirebaseClients();
  if (auth.currentUser) {
    return auth.currentUser.uid;
  }
  const cred = await signInAnonymously(auth);
  return cred.user.uid;
}

export function getCurrentWebUid(): string | null {
  if (typeof window === 'undefined') return null;
  const { auth } = getFirebaseClients();
  return auth.currentUser?.uid ?? null;
}

export async function getMyWebReaction(itemId: string): Promise<ReactionKey | null> {
  const { auth, db } = getFirebaseClients();
  const uid = auth.currentUser?.uid;
  if (!uid) return null;

  const snap = await getDoc(doc(db, 'garage_items', itemId, 'reactions', uid));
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
  const uid = await ensureWebUserUid();
  const { db } = getFirebaseClients();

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
  const { auth, db } = getFirebaseClients();
  const myUid = auth.currentUser?.uid;
  if (!myUid || !targetUid || myUid === targetUid) return false;

  const snap = await getDoc(doc(db, 'follows', `${myUid}_${targetUid}`));
  return snap.exists();
}

export async function toggleWebFollow(targetUid: string): Promise<boolean> {
  const myUid = await ensureWebUserUid();
  if (!targetUid || myUid === targetUid) return false;

  const { db } = getFirebaseClients();
  const followRef = doc(db, 'follows', `${myUid}_${targetUid}`);
  const snap = await getDoc(followRef);

  if (snap.exists()) {
    await deleteDoc(followRef);
    return false;
  } else {
    await setDoc(followRef, {
      followerUid: myUid,
      targetUid,
      createdAt: serverTimestamp(),
    });
    return true;
  }
}