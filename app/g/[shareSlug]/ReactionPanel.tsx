// app/g/[shareSlug]/ReactionPanel.tsx
'use client';

import { useState, useEffect } from 'react';
import {
  ReactionKey,
  getMyWebReaction,
  toggleWebReaction,
} from '@/lib/socialActions';

interface ReactionPanelProps {
  itemId: string;
  initialCounts?: {
    likesCount?: number;
    reactPaint?: number;
    reactColor?: number;
    reactDetail?: number;
    reactCheer?: number;
  };
}

const SUB_REACTIONS: { key: Exclude<ReactionKey, 'likesCount'>; emoji: string; label: string }[] = [
  { key: 'reactPaint', emoji: '🎨', label: '塗装・仕上げが素敵' },
  { key: 'reactColor', emoji: '✨', label: 'カラーリング最高' },
  { key: 'reactDetail', emoji: '🛠️', label: '工作・ディテール凄い' },
  { key: 'reactCheer', emoji: '🔥', label: 'このキット好き / 応援！' },
];

export default function ReactionPanel({ itemId, initialCounts }: ReactionPanelProps) {
  const [counts, setCounts] = useState<Record<ReactionKey, number>>({
    likesCount: initialCounts?.likesCount ?? 0,
    reactPaint: initialCounts?.reactPaint ?? 0,
    reactColor: initialCounts?.reactColor ?? 0,
    reactDetail: initialCounts?.reactDetail ?? 0,
    reactCheer: initialCounts?.reactCheer ?? 0,
  });

  const [selectedKey, setSelectedKey] = useState<ReactionKey | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    getMyWebReaction(itemId)
      .then((key) => {
        if (mounted && key) setSelectedKey(key);
      })
      .catch(() => {
        // 未認証時は無視
      });
    return () => {
      mounted = false;
    };
  }, [itemId]);

  const handleToggleReaction = async (key: ReactionKey) => {
    if (isUpdating) return;
    setIsUpdating(true);
    setErrorMessage(null);

    const prevSelected = selectedKey;
    const prevCounts = { ...counts };

    // 楽観的UI更新（即時反映）
    const nextCounts = { ...counts };
    if (prevSelected === key) {
      nextCounts[key] = Math.max(0, nextCounts[key] - 1);
      setSelectedKey(null);
    } else {
      if (prevSelected) {
        nextCounts[prevSelected] = Math.max(0, nextCounts[prevSelected] - 1);
      }
      nextCounts[key] = nextCounts[key] + 1;
      setSelectedKey(key);
    }
    setCounts(nextCounts);

    try {
      await toggleWebReaction(itemId, key);
    } catch (err: unknown) {
      console.error('Reaction update failed:', err);
      // エラー時は画面表示を元に戻す
      setSelectedKey(prevSelected);
      setCounts(prevCounts);

      const firebaseErr = err as { code?: string; message?: string };
      setErrorMessage(
        firebaseErr?.code === 'permission-denied'
          ? 'Firestoreのセキュリティルールで更新が拒否されました'
          : `更新エラー: ${firebaseErr?.message || '通信に失敗しました'}`
      );
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <div className="bg-[#1E293B] border border-white/10 rounded-2xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white">
            この作品にリアクションを送る
          </h3>
          <p className="text-[11px] text-gray-400 mt-0.5">
            ログイン不要・ワンタップでモデラーを応援できます
          </p>
        </div>

        {/* メインの「いいね！」ボタン */}
        <button
          type="button"
          onClick={() => handleToggleReaction('likesCount')}
          disabled={isUpdating}
          className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm transition cursor-pointer shadow ${
            selectedKey === 'likesCount'
              ? 'bg-rose-500 text-white border border-rose-400'
              : 'bg-[#0F172A] text-gray-200 border border-white/15 hover:border-rose-500/60 hover:text-rose-300'
          }`}
        >
          <span className="text-base leading-none">
            {selectedKey === 'likesCount' ? '❤️' : '🤍'}
          </span>
          <span>いいね！</span>
          <span
            className={`font-mono text-xs px-2 py-0.5 rounded-full ${
              selectedKey === 'likesCount' ? 'bg-black/25 text-white' : 'bg-white/10 text-gray-300'
            }`}
          >
            {counts.likesCount}
          </span>
        </button>
      </div>

      {/* 褒めリアクションチップ一覧 */}
      <div className="flex flex-wrap gap-2 pt-3 border-t border-white/5">
        {SUB_REACTIONS.map(({ key, emoji, label }) => {
          const isActive = selectedKey === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => handleToggleReaction(key)}
              disabled={isUpdating}
              className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full border transition cursor-pointer ${
                isActive
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200 font-bold'
                  : 'bg-[#0F172A]/80 border-white/10 text-gray-300 hover:border-amber-500/50 hover:text-white'
              }`}
            >
              <span>{emoji}</span>
              <span>{label}</span>
              {counts[key] > 0 && (
                <span
                  className={`font-mono text-[11px] ml-0.5 px-1.5 rounded-full ${
                    isActive ? 'bg-amber-500/30 text-amber-100' : 'bg-white/10 text-gray-400'
                  }`}
                >
                  {counts[key]}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {errorMessage && (
        <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
          {errorMessage}
        </p>
      )}
    </div>
  );
}