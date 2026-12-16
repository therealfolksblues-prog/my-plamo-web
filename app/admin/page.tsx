// app/admin/page.tsx
'use client';

import { useState, useEffect, useCallback } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  collectionGroup,
  query,
  orderBy,
  limit,
  getDocs,
  getDoc,
  doc,
  updateDoc,
  deleteDoc,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain:
    typeof window !== 'undefined' &&
    window.location.hostname.endsWith('gunpla-archive.jp')
      ? window.location.hostname
      : process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const AUTH_APP_NAME = 'gunpla-auth-app';
const authApp = getApps().some((a) => a.name === AUTH_APP_NAME)
  ? getApp(AUTH_APP_NAME)
  : initializeApp(firebaseConfig, AUTH_APP_NAME);

const auth = getAuth(authApp);
const db = getFirestore(authApp);

const ADMIN_EMAIL = 'the.real.folks.blues@gmail.com';

type ModerationTab = 'items' | 'comments';

interface AdminGarageItem {
  id: string;
  name: string;
  grade: string;
  maker: string;
  status: string;
  imageUrl: string;
  isPublic: boolean;
  shareSlug: string;
  userId: string;
  authorName: string;
  memo: string;
  createdAtMs: number;
}

interface AdminCommentItem {
  id: string;
  itemId: string;
  itemName: string;
  itemSlug: string;
  userId: string;
  authorName: string;
  text: string;
  createdAtMs: number;
}

function formatDate(ms: number): string {
  if (!ms) return '-';
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}/${mm}/${dd} ${hh}:${min}`;
}

export default function AdminModerationPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);

  const [activeTab, setActiveTab] = useState<ModerationTab>('items');

  // 作品一覧状態
  const [items, setItems] = useState<AdminGarageItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [onlyPublic, setOnlyPublic] = useState(true);

  // コメント一覧状態
  const [comments, setComments] = useState<AdminCommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);

  // 共通コントロール状態
  const [fetchLimit, setFetchLimit] = useState(100);
  const [searchText, setSearchText] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // ログイン状態と管理者権限の確認
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        setIsAdmin(false);
        setAuthChecking(false);
        return;
      }

      const envAdminUid = process.env.NEXT_PUBLIC_ADMIN_UID?.trim();
      if (
        currentUser.email === ADMIN_EMAIL ||
        (envAdminUid && currentUser.uid === envAdminUid)
      ) {
        setIsAdmin(true);
        setAuthChecking(false);
        return;
      }

      try {
        const userSnap = await getDoc(doc(db, 'users', currentUser.uid));
        const flag = userSnap.exists() && userSnap.data()?.isAdmin === true;
        setIsAdmin(flag);
      } catch {
        setIsAdmin(false);
      } finally {
        setAuthChecking(false);
      }
    });

    return () => unsubscribe();
  }, []);

  // 投稿作品一覧の取得
  const loadItems = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingItems(true);
    setStatusMessage(null);
    try {
      const q = query(
        collection(db, 'garage_items'),
        orderBy('createdAt', 'desc'),
        limit(fetchLimit)
      );
      const snap = await getDocs(q);
      const list: AdminGarageItem[] = snap.docs.map((d) => {
        const data = d.data();
        const photos = Array.isArray(data.photoUrls) ? data.photoUrls : [];
        return {
          id: d.id,
          name: data.name || '名称未設定',
          grade: data.grade || '',
          maker: data.maker || '',
          status: data.status || '',
          imageUrl: data.imageUrl || photos[0] || '',
          isPublic: data.isPublic === true,
          shareSlug: data.shareSlug || d.id,
          userId: data.userId || data.authorUid || '',
          authorName: data.authorName || data.builderName || '',
          memo: data.memo || '',
          createdAtMs:
            data.createdAt?.toMillis?.() ?? data.updatedAt?.toMillis?.() ?? 0,
        };
      });
      setItems(list);
    } catch (err: any) {
      console.error('Admin items fetch error:', err);
      setStatusMessage(
        `作品一覧の取得に失敗しました: ${err?.message || '権限を確認してください'}`
      );
    } finally {
      setLoadingItems(false);
    }
  }, [isAdmin, fetchLimit]);

  // 全作品のコメント横断取得
  const loadComments = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingComments(true);
    setStatusMessage(null);
    try {
      let docs;
      try {
        const qOrdered = query(
          collectionGroup(db, 'comments'),
          orderBy('createdAt', 'desc'),
          limit(fetchLimit)
        );
        const snap = await getDocs(qOrdered);
        docs = snap.docs;
      } catch {
        // コレクショングループの単一フィールドインデックス未作成時は制限付き取得へフォールバック
        const qFallback = query(
          collectionGroup(db, 'comments'),
          limit(fetchLimit)
        );
        const snap = await getDocs(qFallback);
        docs = snap.docs;
      }

      // 親作品（garage_items/{itemId}）の名前とスラッグを解決
      const itemCache = new Map<string, { name: string; slug: string }>();
      items.forEach((it) => {
        itemCache.set(it.id, { name: it.name, slug: it.shareSlug });
      });

      const missingItemIds = Array.from(
        new Set(
          docs
            .map((d) => d.ref.parent.parent?.id || '')
            .filter((id) => id && !itemCache.has(id))
        )
      );

      await Promise.all(
        missingItemIds.map(async (itemId) => {
          try {
            const parentSnap = await getDoc(doc(db, 'garage_items', itemId));
            if (parentSnap.exists()) {
              const pData = parentSnap.data();
              itemCache.set(itemId, {
                name: pData.name || '名称未設定',
                slug: pData.shareSlug || itemId,
              });
            } else {
              itemCache.set(itemId, {
                name: '（削除済み作品）',
                slug: '',
              });
            }
          } catch {
            itemCache.set(itemId, { name: itemId, slug: itemId });
          }
        })
      );

      const commentList: AdminCommentItem[] = docs
        .map((d) => {
          const data = d.data();
          const itemId = d.ref.parent.parent?.id || '';
          const parentInfo = itemCache.get(itemId);
          return {
            id: d.id,
            itemId,
            itemName: parentInfo?.name || itemId || '不明な作品',
            itemSlug: parentInfo?.slug || '',
            userId: data.userId || '',
            authorName:
              data.authorName || data.userName || data.displayName || '',
            text: data.text || '',
            createdAtMs: data.createdAt?.toMillis?.() ?? 0,
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);

      setComments(commentList);
    } catch (err: any) {
      console.error('Admin comments fetch error:', err);
      setStatusMessage(
        `コメント一覧の取得に失敗しました: ${err?.message || '権限を確認してください'}`
      );
    } finally {
      setLoadingComments(false);
    }
  }, [isAdmin, fetchLimit, items]);

  useEffect(() => {
    if (isAdmin) {
      loadItems();
    }
  }, [isAdmin, loadItems]);

  useEffect(() => {
    if (isAdmin && activeTab === 'comments' && comments.length === 0) {
      loadComments();
    }
  }, [isAdmin, activeTab, comments.length, loadComments]);

  const handleLogin = async () => {
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
  };

  // 作品の公開／非公開切り替え
  const handleTogglePublic = async (item: AdminGarageItem) => {
    if (busyId) return;
    const nextPublic = !item.isPublic;
    setBusyId(item.id);
    setStatusMessage(null);
    try {
      await updateDoc(doc(db, 'garage_items', item.id), {
        isPublic: nextPublic,
      });
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id ? { ...it, isPublic: nextPublic } : it
        )
      );
      setStatusMessage(
        `「${item.name}」を${nextPublic ? '公開' : '非公開'}に変更しました。`
      );
    } catch (err: any) {
      console.error('Toggle public failed:', err);
      setStatusMessage(`更新に失敗しました: ${err?.message || '権限エラー'}`);
    } finally {
      setBusyId(null);
    }
  };

  // 作品の完全削除
  const handleDeleteItem = async (item: AdminGarageItem) => {
    if (busyId) return;
    const ok = window.confirm(
      `以下の投稿を完全に削除しますか？この操作は取り消せません。\n\nキット名: ${item.name}\nドキュメントID: ${item.id}`
    );
    if (!ok) return;

    setBusyId(item.id);
    setStatusMessage(null);
    try {
      await deleteDoc(doc(db, 'garage_items', item.id));
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      setStatusMessage(`「${item.name}」を削除しました。`);
    } catch (err: any) {
      console.error('Delete item failed:', err);
      setStatusMessage(`削除に失敗しました: ${err?.message || '権限エラー'}`);
    } finally {
      setBusyId(null);
    }
  };

  // コメントの削除
  const handleDeleteComment = async (comment: AdminCommentItem) => {
    if (busyId || !comment.itemId) return;
    const ok = window.confirm(
      `以下のコメントを削除しますか？この操作は取り消せません。\n\n対象作品: ${comment.itemName}\n内容: ${comment.text}`
    );
    if (!ok) return;

    const busyKey = `${comment.itemId}_${comment.id}`;
    setBusyId(busyKey);
    setStatusMessage(null);
    try {
      await deleteDoc(
        doc(db, 'garage_items', comment.itemId, 'comments', comment.id)
      );
      setComments((prev) =>
        prev.filter(
          (c) => !(c.id === comment.id && c.itemId === comment.itemId)
        )
      );
      setStatusMessage('コメントを削除しました。');
    } catch (err: any) {
      console.error('Delete comment failed:', err);
      setStatusMessage(
        `コメントの削除に失敗しました: ${err?.message || '権限エラー'}`
      );
    } finally {
      setBusyId(null);
    }
  };

  const filteredItems = items.filter((item) => {
    if (onlyPublic && !item.isPublic) return false;
    if (!searchText.trim()) return true;
    const kw = searchText.trim().toLowerCase();
    return (
      item.name.toLowerCase().includes(kw) ||
      item.maker.toLowerCase().includes(kw) ||
      item.memo.toLowerCase().includes(kw) ||
      item.authorName.toLowerCase().includes(kw) ||
      item.userId.toLowerCase().includes(kw) ||
      item.id.toLowerCase().includes(kw)
    );
  });

  const filteredComments = comments.filter((c) => {
    if (!searchText.trim()) return true;
    const kw = searchText.trim().toLowerCase();
    return (
      c.text.toLowerCase().includes(kw) ||
      c.authorName.toLowerCase().includes(kw) ||
      c.userId.toLowerCase().includes(kw) ||
      c.itemName.toLowerCase().includes(kw) ||
      c.itemId.toLowerCase().includes(kw)
    );
  });

  return (
    <main className="min-h-screen bg-[#0F172A] text-white">
      <header className="border-b border-white/10 bg-[#0F172A]/90 backdrop-blur sticky top-0 z-50">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="font-bold tracking-wider text-amber-400 text-sm"
            >
              GUNPLA ARCHIVE
            </Link>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/40">
              ADMIN
            </span>

            {isAdmin && (
              <nav className="hidden sm:flex items-center gap-1 ml-2">
                <span className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-white">
                  投稿・コメント管理
                </span>
                <Link
                  href="/admin/products"
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-gray-300 hover:text-amber-400 hover:bg-white/5 transition"
                >
                  商品マスタ管理
                </Link>
                <Link
                  href="/admin/users"
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-gray-300 hover:text-amber-400 hover:bg-white/5 transition"
                  >
                   ユーザー管理
                </Link>
              </nav>
            )}
          </div>

          <div className="flex items-center gap-3">
            {isAdmin && (
              <Link
                href="/admin/products"
                className="sm:hidden px-2.5 py-1 rounded-lg text-xs font-medium bg-white/10 text-amber-400"
              >
                商品マスタ
              </Link>
            )}
            {user && (
              <button
                type="button"
                onClick={() => signOut(auth)}
                className="text-xs text-gray-400 hover:text-white cursor-pointer"
              >
                ログアウト
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 py-8">
        {authChecking ? (
          <p className="text-sm text-gray-400 text-center py-20">
            認証状態を確認中...
          </p>
        ) : !user ? (
          <div className="max-w-md mx-auto bg-[#1E293B] border border-white/10 rounded-2xl p-8 text-center space-y-4">
            <h1 className="text-lg font-bold">管理者ログイン</h1>
            <p className="text-xs text-gray-400">
              モデレーション画面にアクセスするには管理者アカウントでログインしてください。
            </p>
            <button
              type="button"
              onClick={handleLogin}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs cursor-pointer"
            >
              Googleでログイン
            </button>
          </div>
        ) : !isAdmin ? (
          <div className="max-w-lg mx-auto bg-[#1E293B] border border-red-500/30 rounded-2xl p-8 text-center space-y-4">
            <h1 className="text-lg font-bold text-red-400">
              管理者権限がありません
            </h1>
            <p className="text-xs text-gray-300 leading-relaxed">
              現在のアカウント（{user.email}）には管理者権限が付与されていません。
            </p>
            <div className="bg-[#0F172A] border border-white/10 rounded-lg p-3 text-xs font-mono text-amber-300 select-all">
              {user.uid}
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* コントロールバー */}
            <section className="bg-[#1E293B] border border-white/10 rounded-2xl p-5 space-y-4">
              {/* モード切り替えタブ */}
              <div className="flex items-center gap-2 border-b border-white/10 pb-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('items')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                    activeTab === 'items'
                      ? 'bg-amber-500 text-black'
                      : 'bg-[#0F172A] text-gray-300 hover:text-white border border-white/10'
                  }`}
                >
                  投稿作品（{items.length}）
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('comments')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                    activeTab === 'comments'
                      ? 'bg-amber-500 text-black'
                      : 'bg-[#0F172A] text-gray-300 hover:text-white border border-white/10'
                  }`}
                >
                  コメント管理（{comments.length}）
                </button>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg font-bold">
                    {activeTab === 'items'
                      ? '投稿作品モデレーション'
                      : 'コメントモデレーション'}
                  </h1>
                  <p className="text-xs text-gray-400">
                    {activeTab === 'items'
                      ? `表示中: ${filteredItems.length} 件 / 取得済み: ${items.length} 件`
                      : `表示中: ${filteredComments.length} 件 / 取得済み: ${comments.length} 件`}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={fetchLimit}
                    onChange={(e) => setFetchLimit(Number(e.target.value))}
                    className="bg-[#0F172A] border border-white/15 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    <option value={50}>最新 50 件</option>
                    <option value={100}>最新 100 件</option>
                    <option value={200}>最新 200 件</option>
                  </select>
                  <button
                    type="button"
                    onClick={
                      activeTab === 'items' ? loadItems : loadComments
                    }
                    disabled={
                      activeTab === 'items' ? loadingItems : loadingComments
                    }
                    className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs cursor-pointer"
                  >
                    {(activeTab === 'items' ? loadingItems : loadingComments)
                      ? '読込中...'
                      : '再読み込み'}
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder={
                    activeTab === 'items'
                      ? 'キット名・メモ・モデラー名・UIDで絞り込み...'
                      : 'コメント本文・投稿者名・対象作品名・UIDで絞り込み...'
                  }
                  className="flex-1 bg-[#0F172A] border border-white/15 rounded-xl px-4 py-2.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-amber-500"
                />
                {activeTab === 'items' && (
                  <label className="inline-flex items-center gap-2 text-xs text-gray-300 px-3 py-2 bg-[#0F172A] border border-white/10 rounded-xl cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={onlyPublic}
                      onChange={(e) => setOnlyPublic(e.target.checked)}
                      className="accent-amber-500"
                    />
                    公開中（isPublic）のみ表示
                  </label>
                )}
              </div>

              {statusMessage && (
                <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
                  {statusMessage}
                </p>
              )}
            </section>

            {/* 投稿作品一覧 */}
            {activeTab === 'items' ? (
              <section className="space-y-3">
                {filteredItems.map((item) => (
                  <div
                    key={item.id}
                    className="bg-[#1E293B] border border-white/10 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-4 min-w-0 flex-1">
                      <div className="w-20 h-20 rounded-lg overflow-hidden bg-[#0F172A] border border-white/10 flex-shrink-0 relative flex items-center justify-center text-[10px] text-gray-500">
                        {item.imageUrl ? (
                          <Image
                            src={item.imageUrl}
                            alt={item.name}
                            fill
                            unoptimized={true}
                            className="object-cover"
                          />
                        ) : (
                          'NO IMAGE'
                        )}
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                              item.isPublic
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                : 'bg-gray-600/30 text-gray-300 border border-white/15'
                            }`}
                          >
                            {item.isPublic ? '公開中' : '非公開'}
                          </span>
                          {item.grade && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-400">
                              {item.grade}
                            </span>
                          )}
                          <span className="text-[11px] font-mono text-gray-400">
                            {formatDate(item.createdAtMs)}
                          </span>
                        </div>

                        <h2 className="font-bold text-sm text-white truncate">
                          {item.name}
                        </h2>

                        {item.memo && (
                          <p className="text-xs text-gray-400 line-clamp-1">
                            {item.memo}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-gray-500">
                          {item.authorName && (
                            <span className="text-gray-300 font-sans">
                              投稿者: {item.authorName}
                            </span>
                          )}
                          <span>UID: {item.userId || '-'}</span>
                          <Link
                            href={`/g/${item.shareSlug}`}
                            target="_blank"
                            className="text-amber-400 hover:underline font-sans"
                          >
                            公開ページを確認 ↗
                          </Link>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-center flex-shrink-0">
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => handleTogglePublic(item)}
                        className="px-3 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/15 text-gray-200 border border-white/15 cursor-pointer disabled:opacity-50"
                      >
                        {item.isPublic ? '非公開にする' : '公開に戻す'}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => handleDeleteItem(item)}
                        className="px-3 py-2 rounded-lg text-xs font-bold bg-red-600 hover:bg-red-500 text-white cursor-pointer disabled:opacity-50"
                      >
                        完全削除
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            ) : (
              /* コメント一覧 */
              <section className="space-y-3">
                {loadingComments ? (
                  <p className="text-xs text-gray-400 text-center py-10">
                    コメントを読み込み中...
                  </p>
                ) : filteredComments.length === 0 ? (
                  <p className="text-xs text-gray-400 text-center py-10">
                    該当するコメントはありません
                  </p>
                ) : (
                  filteredComments.map((comment) => {
                    const busyKey = `${comment.itemId}_${comment.id}`;
                    return (
                      <div
                        key={busyKey}
                        className="bg-[#1E293B] border border-white/10 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-amber-400">
                              {comment.authorName || '名称未設定ユーザー'}
                            </span>
                            <span className="text-[11px] font-mono text-gray-400">
                              {formatDate(comment.createdAtMs)}
                            </span>
                            <span className="text-[11px] font-mono text-gray-500">
                              UID: {comment.userId || '-'}
                            </span>
                          </div>

                          <p className="text-sm text-white whitespace-pre-wrap break-words bg-[#0F172A]/70 border border-white/5 rounded-lg px-3 py-2">
                            {comment.text}
                          </p>

                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-400">
                            <span>対象作品: {comment.itemName}</span>
                            {comment.itemSlug && (
                              <Link
                                href={`/g/${comment.itemSlug}`}
                                target="_blank"
                                className="text-amber-400 hover:underline"
                              >
                                作品ページを開く ↗
                              </Link>
                            )}
                          </div>
                        </div>

                        <div className="self-end sm:self-center flex-shrink-0">
                          <button
                            type="button"
                            disabled={busyId === busyKey}
                            onClick={() => handleDeleteComment(comment)}
                            className="px-3.5 py-2 rounded-lg text-xs font-bold bg-red-600 hover:bg-red-500 text-white cursor-pointer disabled:opacity-50"
                          >
                            コメント削除
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </main>
  );
}