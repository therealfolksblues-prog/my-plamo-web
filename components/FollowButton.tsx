// components/FollowButton.tsx
'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { initializeApp, getApps } from 'firebase/app';
import {
  getFirestore,
  collection,
  query,
  where,
  getCountFromServer,
} from 'firebase/firestore';
import {
  checkIsFollowingWeb,
  resolveWebSession,
  toggleWebFollow,
} from '@/lib/socialActions';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

function getDb() {
  const existing = getApps().find((a) => a.name === '[DEFAULT]');
  const app = existing ?? initializeApp(firebaseConfig);
  return getFirestore(app);
}

interface FollowButtonProps {
  targetUid: string;
  showFollowerCount?: boolean;
}

export default function FollowButton({
  targetUid,
  showFollowerCount = true,
}: FollowButtonProps) {
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isSelf, setIsSelf] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followerCount, setFollowerCount] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // 高速連打を即座に防ぐ同期ロック
  const lockRef = useRef(false);

  const fetchFollowerCount = useCallback(async () => {
    if (!showFollowerCount || !targetUid) return;
    try {
      const q = query(
        collection(getDb(), 'follows'),
        where('targetUid', '==', targetUid)
      );
      const snap = await getCountFromServer(q);
      setFollowerCount(snap.data().count);
    } catch {
      // 取得エラー時は無視
    }
  }, [showFollowerCount, targetUid]);

  useEffect(() => {
    if (!targetUid) return;
    let mounted = true;

    async function init() {
      const session = await resolveWebSession();
      if (!mounted) return;

      if (session && session.uid === targetUid) {
        setIsSelf(true);
        setIsAuthReady(true);
        await fetchFollowerCount();
        return;
      }

      const following = await checkIsFollowingWeb(targetUid).catch(() => false);
      if (!mounted) return;

      setIsFollowing(following);
      setIsAuthReady(true);
      await fetchFollowerCount();
    }

    init();

    return () => {
      mounted = false;
    };
  }, [targetUid, fetchFollowerCount]);

  if (!targetUid || !isAuthReady) {
    return null;
  }

  const handleClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (lockRef.current || isSelf) return;
    lockRef.current = true;
    setIsLoading(true);

    const prevFollowing = isFollowing;
    const nextFollowing = !prevFollowing;

    setIsFollowing(nextFollowing);
    if (followerCount !== null) {
      setFollowerCount(Math.max(0, followerCount + (nextFollowing ? 1 : -1)));
    }

    try {
      const confirmed = await toggleWebFollow(targetUid);
      setIsFollowing(confirmed);
      // サーバー側の実際のフォロワー数と再同期
      await fetchFollowerCount();
    } catch (err) {
      console.error('Follow toggle failed:', err);
      setIsFollowing(prevFollowing);
      await fetchFollowerCount();
    } finally {
      lockRef.current = false;
      setIsLoading(false);
    }
  };

  return (
    <div className="inline-flex items-center gap-3">
      {showFollowerCount && followerCount !== null && (
        <span className="text-xs text-gray-300 font-mono">
          フォロワー <strong className="text-white">{followerCount}</strong>人
        </span>
      )}
      {!isSelf && (
        <button
          type="button"
          onClick={handleClick}
          disabled={isLoading}
          className={`text-xs font-bold px-4 py-2 rounded-lg border transition cursor-pointer disabled:opacity-60 ${
            isFollowing
              ? 'bg-white/10 text-gray-200 border-white/20 hover:bg-white/15'
              : 'bg-amber-500 text-black border-amber-400 hover:bg-amber-400'
          }`}
        >
          {isFollowing ? '✓ フォロー中' : '+ フォローする'}
        </button>
      )}
    </div>
  );
}