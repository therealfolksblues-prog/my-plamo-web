// app/admin/users/page.tsx
'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { initializeApp, getApps } from 'firebase/app';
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
  doc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  limit,
  query,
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

const app = !getApps().length ? initializeApp(firebaseConfig) : getApps()[0];
const auth = getAuth(app);
const db = getFirestore(app);

const ADMIN_EMAIL = process.env.NEXT_PUBLIC_ADMIN_EMAIL || '';

type UserFilterMode = 'all' | 'banned' | 'unset' | 'admin';

interface UserRecord {
  uid: string;
  nickname: string;
  displayName: string;
  userSlug: string;
  avatarUrl: string;
  bio: string;
  isAdmin: boolean;
  isBanned: boolean;
  createdAt?: any;
  updatedAt?: any;
  itemCount: number;
  publicItemCount: number;
}

function formatDate(timestamp: any): string {
  if (!timestamp?.toDate) return '-';
  const d: Date = timestamp.toDate();
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export default function AdminUsersPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  const [users, setUsers] = useState<UserRecord[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [processingUid, setProcessingUid] = useState<string | null>(null);

  const [searchKeyword, setSearchKeyword] = useState('');
  const [filterMode, setFilterMode] = useState<UserFilterMode>('all');
  const [selectedUser, setSelectedUser] = useState<UserRecord | null>(null);

  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const isAuthorized =
    Boolean(user?.email) &&
    Boolean(ADMIN_EMAIL) &&
    user?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();

  // 認証監視
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // ユーザー一覧＆各ユーザーのキット数取得
  const fetchUsersAndCounts = useCallback(async () => {
    setLoadingList(true);
    try {
      const [usersSnap, itemsSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(500))),
        getDocs(query(collection(db, 'garage_items'), limit(2000))),
      ]);

      // userId ごとのキット総数・公開数を集計
      const countMap = new Map<string, { total: number; pub: number }>();
      itemsSnap.docs.forEach((d) => {
        const data = d.data();
        const ownerUid = data.userId || data.authorUid;
        if (!ownerUid) return;
        const current = countMap.get(ownerUid) || { total: 0, pub: 0 };
        current.total += 1;
        if (data.isPublic !== false) current.pub += 1;
        countMap.set(ownerUid, current);
      });

      const list: UserRecord[] = usersSnap.docs
        .map((d) => {
          const data = d.data();
          const counts = countMap.get(d.id) || { total: 0, pub: 0 };
          return {
            uid: d.id,
            nickname: data.nickname || '',
            displayName: data.displayName || '',
            userSlug: data.userSlug || '',
            avatarUrl: data.avatarUrl || '',
            bio: data.bio || data.profile || '',
            isAdmin: data.isAdmin === true,
            isBanned: data.isBanned === true,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
            itemCount: counts.total,
            publicItemCount: counts.pub,
          };
        })
        .sort((a, b) => {
          const timeA = a.createdAt?.toMillis?.() ?? a.updatedAt?.toMillis?.() ?? 0;
          const timeB = b.createdAt?.toMillis?.() ?? b.updatedAt?.toMillis?.() ?? 0;
          return timeB - timeA;
        });

      setUsers(list);
      if (selectedUser) {
        const updated = list.find((u) => u.uid === selectedUser.uid) || null;
        setSelectedUser(updated);
      }
    } catch (err) {
      console.error('Failed to fetch users:', err);
      setStatusMessage({
        type: 'error',
        text: 'ユーザー一覧の取得に失敗しました。',
      });
    } finally {
      setLoadingList(false);
    }
  }, [selectedUser]);

  useEffect(() => {
    if (isAuthorized) {
      fetchUsersAndCounts();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthorized]);

  const handleLogin = async () => {
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (err) {
      console.error(err);
      setStatusMessage({ type: 'error', text: 'ログインに失敗しました。' });
    }
  };

  // 利用停止（BAN）の切り替え
  const handleToggleBan = async (target: UserRecord) => {
    const nextBanned = !target.isBanned;
    const label = target.nickname || target.displayName || target.uid;
    const confirmText = nextBanned
      ? `「${label}」を利用停止（BAN）状態にしますか？`
      : `「${label}」の利用停止（BAN）を解除しますか？`;

    if (!window.confirm(confirmText)) return;

    setProcessingUid(target.uid);
    setStatusMessage(null);
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        isBanned: nextBanned,
        updatedAt: serverTimestamp(),
      });
      setStatusMessage({
        type: 'success',
        text: nextBanned
          ? `「${label}」を利用停止に設定しました。`
          : `「${label}」の利用停止を解除しました。`,
      });
      await fetchUsersAndCounts();
    } catch (err: any) {
      console.error(err);
      setStatusMessage({
        type: 'error',
        text: `更新に失敗しました: ${err?.message || '権限エラー'}`,
      });
    } finally {
      setProcessingUid(null);
    }
  };

  // 不適切な表示名・自己紹介のリセット
  const handleResetProfile = async (target: UserRecord) => {
    const label = target.nickname || target.displayName || target.uid;
    if (
      !window.confirm(
        `「${label}」の表示名・自己紹介・アバターURLを初期状態にリセットしますか？`
      )
    ) {
      return;
    }

    setProcessingUid(target.uid);
    setStatusMessage(null);
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        nickname: 'モデラー',
        displayName: 'モデラー',
        bio: '',
        avatarUrl: '',
        updatedAt: serverTimestamp(),
      });
      setStatusMessage({
        type: 'success',
        text: `UID: ${target.uid} のプロフィールをリセットしました。`,
      });
      await fetchUsersAndCounts();
    } catch (err: any) {
      console.error(err);
      setStatusMessage({
        type: 'error',
        text: `リセットに失敗しました: ${err?.message || '権限エラー'}`,
      });
    } finally {
      setProcessingUid(null);
    }
  };

  // 管理者権限の切り替え
  const handleToggleAdmin = async (target: UserRecord) => {
    if (target.uid === user?.uid) {
      setStatusMessage({
        type: 'error',
        text: '自分自身の管理者権限は変更できません。',
      });
      return;
    }

    const nextAdmin = !target.isAdmin;
    const label = target.nickname || target.displayName || target.uid;
    if (
      !window.confirm(
        nextAdmin
          ? `「${label}」に管理者権限（isAdmin）を付与しますか？`
          : `「${label}」の管理者権限を解除しますか？`
      )
    ) {
      return;
    }

    setProcessingUid(target.uid);
    setStatusMessage(null);
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        isAdmin: nextAdmin,
        updatedAt: serverTimestamp(),
      });
      setStatusMessage({
        type: 'success',
        text: nextAdmin
          ? `「${label}」に管理者権限を付与しました。`
          : `「${label}」の管理者権限を解除しました。`,
      });
      await fetchUsersAndCounts();
    } catch (err: any) {
      console.error(err);
      setStatusMessage({
        type: 'error',
        text: `権限変更に失敗しました: ${err?.message || '権限エラー'}`,
      });
    } finally {
      setProcessingUid(null);
    }
  };

  // ユーザードキュメント削除
  const handleDeleteUserDoc = async (target: UserRecord) => {
    if (target.uid === user?.uid) {
      setStatusMessage({
        type: 'error',
        text: '自分自身のユーザーデータは削除できません。',
      });
      return;
    }

    const label = target.nickname || target.displayName || target.uid;
    if (
      !window.confirm(
        `Firestore上のユーザーデータ「${label}」（UID: ${target.uid}）を削除しますか？\n※この操作は取り消せません。`
      )
    ) {
      return;
    }

    setProcessingUid(target.uid);
    setStatusMessage(null);
    try {
      await deleteDoc(doc(db, 'users', target.uid));
      if (selectedUser?.uid === target.uid) {
        setSelectedUser(null);
      }
      setStatusMessage({
        type: 'info',
        text: `ユーザーデータ（UID: ${target.uid}）を削除しました。`,
      });
      await fetchUsersAndCounts();
    } catch (err: any) {
      console.error(err);
      setStatusMessage({
        type: 'error',
        text: `削除に失敗しました: ${err?.message || '権限エラー'}`,
      });
    } finally {
      setProcessingUid(null);
    }
  };

  // フィルター件数集計
  const filterCounts = useMemo(() => {
    return {
      all: users.length,
      banned: users.filter((u) => u.isBanned).length,
      unset: users.filter((u) => !u.nickname && !u.displayName && !u.userSlug).length,
      admin: users.filter((u) => u.isAdmin).length,
    };
  }, [users]);

  // 一覧フィルタリング
  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (filterMode === 'banned' && !u.isBanned) return false;
      if (filterMode === 'unset' && (u.nickname || u.displayName || u.userSlug)) {
        return false;
      }
      if (filterMode === 'admin' && !u.isAdmin) return false;

      if (!searchKeyword.trim()) return true;
      const kw = searchKeyword.toLowerCase();
      return (
        u.nickname.toLowerCase().includes(kw) ||
        u.displayName.toLowerCase().includes(kw) ||
        u.userSlug.toLowerCase().includes(kw) ||
        u.uid.toLowerCase().includes(kw)
      );
    });
  }, [users, filterMode, searchKeyword]);

  if (authLoading) {
    return (
      <main className="min-h-screen bg-[#0F172A] text-white flex items-center justify-center">
        <p className="text-sm text-gray-400">認証状態を確認中...</p>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="min-h-screen bg-[#0F172A] text-white flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#1E293B] border border-white/10 rounded-2xl p-8 text-center space-y-6 shadow-xl">
          <h1 className="text-xl font-bold text-amber-400">
            GUNPLA ARCHIVE ユーザー管理
          </h1>
          <p className="text-xs text-gray-400 leading-relaxed">
            管理者アカウント（Google）でログインしてください。
          </p>
          <button
            type="button"
            onClick={handleLogin}
            className="w-full bg-amber-500 hover:bg-amber-400 text-black font-bold py-3 px-4 rounded-xl transition cursor-pointer"
          >
            Googleアカウントでログイン
          </button>
          <div>
            <Link href="/" className="text-xs text-gray-400 hover:underline">
              &larr; トップページへ戻る
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (!isAuthorized) {
    return (
      <main className="min-h-screen bg-[#0F172A] text-white flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#1E293B] border border-red-500/30 rounded-2xl p-8 text-center space-y-5 shadow-xl">
          <h1 className="text-lg font-bold text-red-400">アクセス権限がありません</h1>
          <p className="text-xs text-gray-300 leading-relaxed">
            現在ログイン中のアカウント（<span className="font-mono">{user.email}</span>）には管理者権限がありません。
          </p>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="bg-gray-700 hover:bg-gray-600 text-white text-xs font-semibold py-2.5 px-5 rounded-lg transition cursor-pointer"
          >
            ログアウトして別アカウントで試す
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#0F172A] text-white pb-20">
      {/* ヘッダー（/admin・/admin/products と共通デザイン） */}
      <header className="border-b border-white/10 bg-[#0F172A]/90 backdrop-blur sticky top-0 z-50">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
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

            <nav className="hidden sm:flex items-center gap-1 ml-2">
              <Link
                href="/admin"
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-gray-300 hover:text-amber-400 hover:bg-white/5 transition"
              >
                投稿モデレーション
              </Link>
              <Link
                href="/admin/products"
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-gray-300 hover:text-amber-400 hover:bg-white/5 transition"
              >
                商品マスタ管理
              </Link>
              <span className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-white">
                ユーザー管理
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/admin"
              className="sm:hidden px-2 py-1 rounded-lg text-[11px] font-medium bg-white/10 text-amber-400"
            >
              投稿
            </Link>
            <Link
              href="/admin/products"
              className="sm:hidden px-2 py-1 rounded-lg text-[11px] font-medium bg-white/10 text-amber-400"
            >
              商品DB
            </Link>
            <span className="text-gray-400 hidden md:inline font-mono text-xs">
              {user.email}
            </span>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="text-xs text-gray-400 hover:text-white transition cursor-pointer"
            >
              ログアウト
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 pt-8 space-y-6">
        {statusMessage && (
          <div
            className={`text-xs p-3.5 rounded-xl border leading-relaxed ${
              statusMessage.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : statusMessage.type === 'error'
                ? 'bg-red-500/15 border-red-500/40 text-red-300'
                : 'bg-blue-500/15 border-blue-500/40 text-blue-300'
            }`}
          >
            {statusMessage.text}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* --- 左カラム：ユーザー一覧（7/12） --- */}
          <section className="lg:col-span-7 bg-[#1E293B] border border-white/10 rounded-2xl p-6 space-y-4 shadow-xl h-fit">
            <div className="flex items-center justify-between">
              <h1 className="text-base font-bold text-white">
                登録ユーザー一覧（{filteredUsers.length}名）
              </h1>
              <button
                type="button"
                onClick={fetchUsersAndCounts}
                className="text-xs text-amber-400 hover:underline cursor-pointer"
              >
                再読込
              </button>
            </div>

            {/* 検索＆絞り込みタブ */}
            <div className="space-y-2.5">
              <input
                type="text"
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                placeholder="表示名・@公開ID・UIDで検索..."
                className="w-full bg-[#0F172A] border border-white/15 rounded-xl px-3.5 py-2 text-xs focus:outline-none focus:border-amber-500"
              />

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                    filterMode === 'all'
                      ? 'bg-amber-500 text-black font-bold'
                      : 'bg-[#0F172A] text-gray-300 border border-white/10 hover:border-white/25'
                  }`}
                >
                  すべて ({filterCounts.all})
                </button>

                <button
                  type="button"
                  onClick={() => setFilterMode('banned')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                    filterMode === 'banned'
                      ? 'bg-red-500 text-white font-bold'
                      : 'bg-[#0F172A] text-gray-300 border border-white/10 hover:border-white/25'
                  }`}
                >
                  利用停止中 ({filterCounts.banned})
                </button>

                <button
                  type="button"
                  onClick={() => setFilterMode('unset')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                    filterMode === 'unset'
                      ? 'bg-amber-500 text-black font-bold'
                      : 'bg-[#0F172A] text-gray-300 border border-white/10 hover:border-white/25'
                  }`}
                >
                  未設定・匿名 ({filterCounts.unset})
                </button>

                <button
                  type="button"
                  onClick={() => setFilterMode('admin')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                    filterMode === 'admin'
                      ? 'bg-amber-500 text-black font-bold'
                      : 'bg-[#0F172A] text-gray-300 border border-white/10 hover:border-white/25'
                  }`}
                >
                  管理者 ({filterCounts.admin})
                </button>
              </div>
            </div>

            {/* ユーザーリスト */}
            <div className="space-y-2 max-h-[650px] overflow-y-auto pr-1">
              {loadingList ? (
                <p className="text-xs text-gray-400 text-center py-8">
                  読み込み中...
                </p>
              ) : filteredUsers.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-8">
                  該当するユーザーはいません
                </p>
              ) : (
                filteredUsers.map((item) => {
                  const displayTitle =
                    item.nickname || item.displayName || '（表示名未設定）';
                  const isSelected = selectedUser?.uid === item.uid;
                  return (
                    <button
                      key={item.uid}
                      type="button"
                      onClick={() => setSelectedUser(item)}
                      className={`w-full text-left p-3 rounded-xl border transition flex items-center gap-3 cursor-pointer ${
                        isSelected
                          ? 'bg-amber-500/15 border-amber-500'
                          : 'bg-[#0F172A]/80 border-white/5 hover:border-white/20'
                      }`}
                    >
                      <div className="w-10 h-10 rounded-full bg-[#1E293B] border border-white/10 overflow-hidden flex-shrink-0 flex items-center justify-center">
                        {item.avatarUrl ? (
                          <img
                            src={item.avatarUrl}
                            alt={displayTitle}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-xs font-bold text-gray-400">
                            {displayTitle.slice(0, 1)}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-grow">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold text-white truncate">
                            {displayTitle}
                          </span>
                          {item.userSlug && (
                            <span className="text-[10px] font-mono text-amber-400">
                              @{item.userSlug}
                            </span>
                          )}
                          {item.isAdmin && (
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/40">
                              ADMIN
                            </span>
                          )}
                          {item.isBanned && (
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-red-500/20 text-red-300 border border-red-500/40">
                              利用停止中
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-[10px] text-gray-400 mt-1">
                          <span>
                            キット: {item.itemCount}件（公開 {item.publicItemCount}）
                          </span>
                          <span>登録日: {formatDate(item.createdAt)}</span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* --- 右カラム：選択ユーザーの詳細・管理操作（5/12） --- */}
          <section className="lg:col-span-5 bg-[#1E293B] border border-white/10 rounded-2xl p-6 space-y-5 shadow-xl h-fit">
            <h2 className="text-sm font-bold text-white border-b border-white/10 pb-3">
              ユーザー詳細・モデレーション
            </h2>

            {!selectedUser ? (
              <p className="text-xs text-gray-400 py-12 text-center leading-relaxed">
                左の一覧からユーザーを選択すると、
                <br />
                詳細確認や利用停止・プロフィールリセットが行えます。
              </p>
            ) : (
              <div className="space-y-5">
                {/* プロフィール概要 */}
                <div className="flex items-center gap-3.5">
                  <div className="w-14 h-14 rounded-full bg-[#0F172A] border border-white/15 overflow-hidden flex-shrink-0 flex items-center justify-center">
                    {selectedUser.avatarUrl ? (
                      <img
                        src={selectedUser.avatarUrl}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-sm font-bold text-gray-400">
                        No Img
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-base font-bold text-white truncate">
                      {selectedUser.nickname ||
                        selectedUser.displayName ||
                        '（表示名未設定）'}
                    </p>
                    <p className="text-xs font-mono text-amber-400">
                      {selectedUser.userSlug
                        ? `@${selectedUser.userSlug}`
                        : '公開ID未設定'}
                    </p>
                  </div>
                </div>

                {/* メタ情報 */}
                <div className="bg-[#0F172A] border border-white/10 rounded-xl p-3.5 space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">UID</span>
                    <span className="font-mono text-gray-200 select-all">
                      {selectedUser.uid}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">登録キット数</span>
                    <span className="text-gray-200">
                      計 {selectedUser.itemCount} 件（うち公開{' '}
                      {selectedUser.publicItemCount} 件）
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">登録日 / 更新日</span>
                    <span className="text-gray-200">
                      {formatDate(selectedUser.createdAt)} /{' '}
                      {formatDate(selectedUser.updatedAt)}
                    </span>
                  </div>
                  <div className="pt-1 border-t border-white/10">
                    <span className="text-gray-400 block mb-1">自己紹介</span>
                    <p className="text-gray-300 whitespace-pre-wrap text-[11px] leading-relaxed">
                      {selectedUser.bio || '（未入力）'}
                    </p>
                  </div>
                </div>

                {/* 公開ガレージ確認リンク */}
                {selectedUser.userSlug && (
                  <a
                    href={`/u/${encodeURIComponent(selectedUser.userSlug)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block w-full text-center bg-white/5 hover:bg-white/10 border border-white/15 text-amber-400 text-xs font-bold py-2.5 rounded-xl transition"
                  >
                    公開ガレージページを開く（/u/{selectedUser.userSlug}） ↗
                  </a>
                )}

                {/* 管理アクションボタン群 */}
                <div className="space-y-2.5 pt-2 border-t border-white/10">
                  <p className="text-[11px] font-bold text-gray-400">
                    管理者アクション
                  </p>

                  <button
                    type="button"
                    disabled={processingUid === selectedUser.uid}
                    onClick={() => handleToggleBan(selectedUser)}
                    className={`w-full text-xs font-bold py-2.5 px-4 rounded-xl border transition cursor-pointer ${
                      selectedUser.isBanned
                        ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/40'
                        : 'bg-red-500/15 hover:bg-red-500/25 text-red-300 border-red-500/40'
                    }`}
                  >
                    {selectedUser.isBanned
                      ? '利用停止（BAN）を解除する'
                      : 'アカウントを利用停止（BAN）にする'}
                  </button>

                  <button
                    type="button"
                    disabled={processingUid === selectedUser.uid}
                    onClick={() => handleResetProfile(selectedUser)}
                    className="w-full text-xs font-semibold py-2.5 px-4 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 transition cursor-pointer"
                  >
                    表示名・自己紹介を強制リセット
                  </button>

                  <button
                    type="button"
                    disabled={processingUid === selectedUser.uid}
                    onClick={() => handleToggleAdmin(selectedUser)}
                    className="w-full text-xs font-semibold py-2.5 px-4 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/40 transition cursor-pointer"
                  >
                    {selectedUser.isAdmin
                      ? '管理者権限（isAdmin）を解除'
                      : '管理者権限（isAdmin）を付与'}
                  </button>

                  <button
                    type="button"
                    disabled={processingUid === selectedUser.uid}
                    onClick={() => handleDeleteUserDoc(selectedUser)}
                    className="w-full text-xs font-semibold py-2.5 px-4 rounded-xl bg-transparent hover:bg-red-500/10 text-red-400 border border-red-500/30 transition cursor-pointer"
                  >
                    Firestoreのユーザーデータを削除
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}