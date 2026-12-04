// components/FollowButton.tsx
'use client';

import { useState, useEffect } from 'react';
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
  getCurrentWebUid,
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
  const app = !getApps().length ? initializeApp(firebaseConfig) : getApps()[0];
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
  const [isFollowing, setIsFollowing] = useState(false);
  const [followerCount, setFollowerCount] = useState<number | null>(null);
  const [isSelf, setIsSelf] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!targetUid) return;
    let mounted = true;

    const currentUid = getCurrentWebUid();
    if (currentUid && currentUid === targetUid) {
      setIsSelf(true);
    }

    // フォロー状態の取得
    checkIsFollowingWeb(targetUid)
      .then((res) => {
        if (mounted) setIsFollowing(res);
      })
      .catch(() => {});

    // フォロワー数の取得
    if (showFollowerCount) {
      const q = query(
        collection(getDb(), 'follows'),
        where('targetUid', '==', targetUid)
      );
      getCountFromServer(q)
        .then((snap) => {
          if (mounted) setFollowerCount(snap.data().count);
        })
        .catch(() => {});
    }

    return () => {
      mounted = false;
    };
  }, [targetUid, showFollowerCount]);

  if (!targetUid || isSelf) {
    return null;
  }

  const handleClick = async () => {
    if (isLoading) return;
    setIsLoading(true);

    const prevFollowing = isFollowing;
    const nextFollowing = !prevFollowing;

    // 楽観的UI更新
    setIsFollowing(nextFollowing);
    if (followerCount !== null) {
      setFollowerCount(Math.max(0, followerCount + (nextFollowing ? 1 : -1)));
    }

    try {
      const confirmed = await toggleWebFollow(targetUid);
      setIsFollowing(confirmed);
    } catch (err) {
      console.error('Follow toggle failed:', err);
      // エラー時は元に戻す
      setIsFollowing(prevFollowing);
      if (followerCount !== null) {
        setFollowerCount(Math.max(0, followerCount + (prevFollowing ? 1 : -1)));
      }
    } finally {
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
      <button
        type="button"
        onClick={handleClick}
        disabled={isLoading}
        className={`text-xs font-bold px-4 py-2 rounded-lg border transition cursor-pointer ${
          isFollowing
            ? 'bg-white/10 text-gray-200 border-white/20 hover:bg-white/15'
            : 'bg-amber-500 text-black border-amber-400 hover:bg-amber-400'
        }`}
      >
        {isFollowing ? '✓ フォロー中' : '+ フォローする'}
      </button>
    </div>
  );
}