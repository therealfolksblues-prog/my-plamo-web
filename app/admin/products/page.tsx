// app/admin/products/page.tsx
'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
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
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  writeBatch,
  QueryDocumentSnapshot,
  DocumentData,
} from 'firebase/firestore';
import {
  getStorage,
  ref,
  uploadBytes,
  getDownloadURL,
} from 'firebase/storage';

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
const storage = getStorage(app);

const ADMIN_EMAIL = process.env.NEXT_PUBLIC_ADMIN_EMAIL || '';
const PAGE_SIZE = 100;

const GRADE_PRESETS = [
  'HG',
  'RG',
  'MG',
  'PG',
  'EG',
  'SD',
  'MGSD',
  'FULL MECHANICS',
  'RE/100',
  '旧キット',
  'その他',
];

const SCALE_PRESETS = ['1/144', '1/100', '1/60', '1/48', 'ノンスケール'];

const EXCLUDE_WORD_PRESETS = [
  '『中古』',
  '{PTM}',
  '【中古】',
  '（中古）',
  '(中古)',
  '中古',
  'PTM',
  'ジャンク',
  '箱傷み',
  '訳あり',
  '未開封',
  '未組立',
];

type FilterMode = 'all' | 'unedited' | 'noImage' | 'apiAuto';

interface ProductItem {
  id: string;
  janCode: string;
  name: string;
  maker: string;
  scale: string;
  grade: string;
  imageUrl: string;
  source?: string;
  isEdited?: boolean;
  editedAt?: any;
  updatedAt?: any;
}

interface BulkCleanupRow {
  id: string;
  janCode: string;
  beforeName: string;
  afterName: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 登録済みの除外文字列を長い順に除去し、空になった括弧と連続スペースを整える
 */
function applyExcludeWords(rawName: string, excludeWords: string[]): string {
  if (!rawName) return '';
  let result = String(rawName);

  const sortedWords = [...excludeWords]
    .map((w) => w.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  if (sortedWords.length > 0) {
    const pattern = sortedWords.map(escapeRegExp).join('|');
    result = result.replace(new RegExp(pattern, 'gi'), ' ');
  }

  return result
    .replace(/(『\s*』|\{\s*\}|【\s*】|\[\s*\]|［\s*］|\(\s*\)|（\s*）)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 管理画面で未編集（要確認）の商品データかどうかを判定する
 */
function isUneditedProduct(item: ProductItem): boolean {
  if (item.isEdited === true) return false;

  const hasNoImage = !item.imageUrl || item.imageUrl.trim() === '';
  const hasUncertainGrade = !item.grade || item.grade === 'その他';
  const hasNoScale = !item.scale || item.scale.trim() === '';
  const isFromApi = item.source === 'yahoo_api';
  const hasNoName =
    !item.name || item.name.trim() === '' || item.name === '商品名不明';

  return hasNoImage || hasUncertainGrade || hasNoScale || isFromApi || hasNoName;
}

function mapProductDoc(d: QueryDocumentSnapshot<DocumentData>): ProductItem {
  const data = d.data();
  return {
    id: d.id,
    janCode: data.janCode || d.id,
    name: data.name || '',
    maker: data.maker || '',
    scale: data.scale || '',
    grade: data.grade || '',
    imageUrl: data.imageUrl || '',
    source: data.source || '',
    isEdited: data.isEdited === true,
    editedAt: data.editedAt,
    updatedAt: data.updatedAt,
  };
}

/**
 * ブラウザ標準の Canvas API で画像を長辺 maxSize 以下・JPEG 品質 quality にリサイズする
 */
function resizeImageToJpeg(
  file: File,
  maxSize = 1200,
  quality = 0.8
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new window.Image();

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);

      let { width, height } = img;
      if (width > maxSize || height > maxSize) {
        if (width >= height) {
          height = Math.round((height * maxSize) / width);
          width = maxSize;
        } else {
          width = Math.round((width * maxSize) / height);
          height = maxSize;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvasコンテキストの取得に失敗しました'));
        return;
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('画像の圧縮変換に失敗しました'));
          }
        },
        'image/jpeg',
        quality
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('画像の読み込みに失敗しました'));
    };

    img.src = objectUrl;
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function AdminProductsPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  // フォーム状態
  const [janCode, setJanCode] = useState('');
  const [name, setName] = useState('');
  const [maker, setMaker] = useState('BANDAI SPIRITS');
  const [grade, setGrade] = useState('HG');
  const [scale, setScale] = useState('1/144');
  const [imageUrl, setImageUrl] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [resizedBlob, setResizedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');

  // UI・一覧状態
  const [isExisting, setIsExisting] = useState(false);
  const [isCurrentEdited, setIsCurrentEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fetchingJan, setFetchingJan] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const [products, setProducts] = useState<ProductItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const lastDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);

  const [searchKeyword, setSearchKeyword] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');

  // 除外文字列設定＆一括クリーンアップ状態
  const [showExcludePanel, setShowExcludePanel] = useState(false);
  const [excludeWords, setExcludeWords] = useState<string[]>([]);
  const [excludeInput, setExcludeInput] = useState('');
  const [excludeDirty, setExcludeDirty] = useState(false);
  const [savingExclude, setSavingExclude] = useState(false);
  const [testTitle, setTestTitle] = useState('');
  const [excludeMessage, setExcludeMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [previewingBulk, setPreviewingBulk] = useState(false);
  const [applyingBulk, setApplyingBulk] = useState(false);
  const [bulkPreviewRows, setBulkPreviewRows] = useState<BulkCleanupRow[] | null>(null);
  const [bulkSkippedEmpty, setBulkSkippedEmpty] = useState(0);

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

  // 商品一覧の取得（100件ずつのカーソルページング）
  const fetchProductList = useCallback(async (loadMore = false) => {
    if (loadMore) {
      if (!lastDocRef.current) return;
      setLoadingMore(true);
    } else {
      setLoadingList(true);
    }

    try {
      const baseCol = collection(db, 'products');
      const q =
        loadMore && lastDocRef.current
          ? query(
              baseCol,
              orderBy('updatedAt', 'desc'),
              startAfter(lastDocRef.current),
              limit(PAGE_SIZE)
            )
          : query(baseCol, orderBy('updatedAt', 'desc'), limit(PAGE_SIZE));

      const snapshot = await getDocs(q);
      const fetched = snapshot.docs.map(mapProductDoc);

      lastDocRef.current =
        snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
      setHasMore(snapshot.docs.length === PAGE_SIZE);

      if (loadMore) {
        setProducts((prev) => {
          const existingIds = new Set(prev.map((item) => item.id));
          const appended = fetched.filter((item) => !existingIds.has(item.id));
          return [...prev, ...appended];
        });
      } else {
        setProducts(fetched);
      }
    } catch (err) {
      console.error('Failed to fetch products:', err);
    } finally {
      setLoadingList(false);
      setLoadingMore(false);
    }
  }, []);

  // 除外文字列設定の読み込み
  const fetchExcludeWords = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, 'settings', 'product_cleanup'));
      if (snap.exists()) {
        const raw = snap.data()?.excludeWords;
        const words = Array.isArray(raw)
          ? raw.map((w) => String(w || '').trim()).filter(Boolean)
          : [];
        setExcludeWords(words);
      } else {
        setExcludeWords([]);
      }
      setExcludeDirty(false);
    } catch (err) {
      console.error('Failed to fetch excludeWords:', err);
      setExcludeMessage({
        type: 'error',
        text: '除外文字列設定の読み込みに失敗しました（Firestoreルールに settings/product_cleanup が設定されているか確認してください）。',
      });
    }
  }, []);

  useEffect(() => {
    if (isAuthorized) {
      lastDocRef.current = null;
      setHasMore(false);
      fetchProductList(false);
      fetchExcludeWords();
    }
  }, [isAuthorized, fetchProductList, fetchExcludeWords]);

  // Googleログイン
  const handleLogin = async () => {
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (err) {
      console.error(err);
      setStatusMessage({ type: 'error', text: 'ログインに失敗しました。' });
    }
  };

  // 除外文字列の追加（カンマ・改行区切りで一括追加可）
  const addExcludeWordsList = (rawInput: string) => {
    const candidates = rawInput
      .split(/[,、\n\r]+/)
      .map((w) => w.trim())
      .filter(Boolean);

    if (candidates.length === 0) return;

    let addedCount = 0;
    setExcludeWords((prev) => {
      const next = [...prev];
      const existingLower = new Set(prev.map((w) => w.toLowerCase()));
      for (const word of candidates) {
        if (!existingLower.has(word.toLowerCase())) {
          next.push(word);
          existingLower.add(word.toLowerCase());
          addedCount += 1;
        }
      }
      return next;
    });

    if (addedCount > 0) {
      setExcludeDirty(true);
      setBulkPreviewRows(null);
      setExcludeMessage({
        type: 'info',
        text: `${addedCount} 件をリストに追加しました。「設定を保存」を押すと反映されます。`,
      });
    }
  };

  const handleAddExcludeFromInput = () => {
    addExcludeWordsList(excludeInput);
    setExcludeInput('');
  };

  const handleRemoveExcludeWord = (target: string) => {
    setExcludeWords((prev) => prev.filter((w) => w !== target));
    setExcludeDirty(true);
    setBulkPreviewRows(null);
  };

  // 除外文字列設定の保存
  const handleSaveExcludeWords = async () => {
    setSavingExclude(true);
    setExcludeMessage(null);
    try {
      await setDoc(
        doc(db, 'settings', 'product_cleanup'),
        {
          excludeWords,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setExcludeDirty(false);
      setExcludeMessage({
        type: 'success',
        text: `除外文字列（${excludeWords.length}件）を保存しました。Cloud Functions にも最大1分以内に自動反映されます。`,
      });
    } catch (err: any) {
      console.error('Failed to save excludeWords:', err);
      setExcludeMessage({
        type: 'error',
        text: `保存に失敗しました: ${err?.message || '権限または通信エラー'}`,
      });
    } finally {
      setSavingExclude(false);
    }
  };

  // 既存データへの一括適用：プレビュー抽出
  const handlePreviewBulkCleanup = async () => {
    if (excludeWords.length === 0) {
      setExcludeMessage({
        type: 'info',
        text: '先に除外したい文字列を1件以上登録してください。',
      });
      return;
    }

    setPreviewingBulk(true);
    setExcludeMessage(null);
    setBulkPreviewRows(null);
    setBulkSkippedEmpty(0);

    try {
      const snapshot = await getDocs(collection(db, 'products'));
      const rows: BulkCleanupRow[] = [];
      let skippedEmpty = 0;

      snapshot.docs.forEach((d) => {
        const data = d.data();
        const beforeName = String(data.name || '');
        if (!beforeName) return;

        const afterName = applyExcludeWords(beforeName, excludeWords);
        if (afterName === beforeName) return;

        if (!afterName) {
          skippedEmpty += 1;
          return;
        }

        rows.push({
          id: d.id,
          janCode: String(data.janCode || d.id),
          beforeName,
          afterName,
        });
      });

      setBulkPreviewRows(rows);
      setBulkSkippedEmpty(skippedEmpty);
      setExcludeMessage({
        type: 'info',
        text:
          rows.length > 0
            ? `対象商品 ${rows.length} 件を抽出しました。内容を確認してから「一括クリーンアップを実行」を押してください。`
            : '現在の除外文字列に該当する既存商品はありませんでした。',
      });
    } catch (err: any) {
      console.error('Failed to preview bulk cleanup:', err);
      setExcludeMessage({
        type: 'error',
        text: `プレビュー取得に失敗しました: ${err?.message || '通信エラー'}`,
      });
    } finally {
      setPreviewingBulk(false);
    }
  };

  // 既存データへの一括適用：Firestore更新実行
  const handleExecuteBulkCleanup = async () => {
    if (!bulkPreviewRows || bulkPreviewRows.length === 0) return;

    if (
      !window.confirm(
        `${bulkPreviewRows.length} 件の商品名から除外文字列を一括削除しますか？\n（プレビューに表示された変更がそのまま反映されます）`
      )
    ) {
      return;
    }

    setApplyingBulk(true);
    setExcludeMessage(null);

    try {
      const CHUNK_SIZE = 400;
      for (let i = 0; i < bulkPreviewRows.length; i += CHUNK_SIZE) {
        const chunk = bulkPreviewRows.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        chunk.forEach((row) => {
          batch.update(doc(db, 'products', row.id), {
            name: row.afterName,
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }

      const count = bulkPreviewRows.length;
      setBulkPreviewRows(null);
      setBulkSkippedEmpty(0);
      setExcludeMessage({
        type: 'success',
        text: `既存商品 ${count} 件の商品名から除外文字列を削除しました。`,
      });
      lastDocRef.current = null;
      setHasMore(false);
      await fetchProductList(false);
    } catch (err: any) {
      console.error('Failed to execute bulk cleanup:', err);
      setExcludeMessage({
        type: 'error',
        text: `一括更新に失敗しました: ${err?.message || '権限または通信エラー'}`,
      });
    } finally {
      setApplyingBulk(false);
    }
  };

  // 左フォームのキット名単体に除外文字列を適用
  const handleApplyExcludeToFormName = () => {
    if (!name.trim() || excludeWords.length === 0) return;
    const cleaned = applyExcludeWords(name, excludeWords);
    if (!cleaned) {
      setStatusMessage({
        type: 'error',
        text: '除外後にキット名が空になるため適用を中止しました。',
      });
      return;
    }
    if (cleaned === name.trim()) {
      setStatusMessage({
        type: 'info',
        text: '該当する除外文字列は含まれていませんでした。',
      });
      return;
    }
    setName(cleaned);
    setStatusMessage({
      type: 'info',
      text: `除外文字列を除去しました：「${cleaned}」`,
    });
  };

  // フォーム初期化
  const resetForm = () => {
    setJanCode('');
    setName('');
    setMaker('BANDAI SPIRITS');
    setGrade('HG');
    setScale('1/144');
    setImageUrl('');
    setImageFile(null);
    setResizedBlob(null);
    setPreviewUrl('');
    setIsExisting(false);
    setIsCurrentEdited(false);
    setStatusMessage(null);
  };

  // JANコードから既存データを読み込み
  const handleLookupJan = async (targetJan?: string) => {
    const cleanJan = (targetJan ?? janCode).trim();
    if (!cleanJan) {
      setStatusMessage({ type: 'error', text: 'JANコードを入力してください。' });
      return;
    }

    setFetchingJan(true);
    setStatusMessage(null);
    setImageFile(null);
    setResizedBlob(null);

    try {
      const docRef = doc(db, 'products', cleanJan);
      const snap = await getDoc(docRef);

      if (snap.exists()) {
        const data = snap.data();
        const loadedItem: ProductItem = {
          id: snap.id,
          janCode: cleanJan,
          name: data.name || '',
          maker: data.maker || '',
          scale: data.scale || '',
          grade: data.grade || '',
          imageUrl: data.imageUrl || '',
          source: data.source || '',
          isEdited: data.isEdited === true,
        };
        const unedited = isUneditedProduct(loadedItem);

        setJanCode(cleanJan);
        setName(data.name || '');
        setMaker(data.maker || 'BANDAI SPIRITS');
        setGrade(data.grade || 'HG');
        setScale(data.scale || '1/144');
        setImageUrl(data.imageUrl || '');
        setPreviewUrl(data.imageUrl || '');
        setIsExisting(true);
        setIsCurrentEdited(!unedited);
        setStatusMessage({
          type: 'info',
          text: unedited
            ? `未編集データ（JAN: ${cleanJan}）を読み込みました。内容を確認して保存すると「編集済み」になります。`
            : `登録済みデータ（JAN: ${cleanJan}）を読み込みました。`,
        });
      } else {
        setJanCode(cleanJan);
        setName('');
        setMaker('BANDAI SPIRITS');
        setGrade('HG');
        setScale('1/144');
        setImageUrl('');
        setPreviewUrl('');
        setIsExisting(false);
        setIsCurrentEdited(false);
        setStatusMessage({
          type: 'info',
          text: `未登録のJANコード（${cleanJan}）です。新規登録できます。`,
        });
      }
    } catch (err) {
      console.error(err);
      setStatusMessage({ type: 'error', text: 'データの読み込みに失敗しました。' });
    } finally {
      setFetchingJan(false);
    }
  };

  // 画像ファイル選択時に即座にリサイズ＆プレビュー生成
  const handleFileSelect = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatusMessage({ type: 'error', text: '画像ファイルを選択してください。' });
      return;
    }

    try {
      const compressed = await resizeImageToJpeg(file, 1200, 0.8);
      setImageFile(file);
      setResizedBlob(compressed);
      setPreviewUrl(URL.createObjectURL(compressed));
      setStatusMessage({
        type: 'info',
        text: `画像を自動リサイズしました（${formatBytes(file.size)} → ${formatBytes(compressed.size)} / 最大1200px）`,
      });
    } catch (err: any) {
      console.error(err);
      setStatusMessage({
        type: 'error',
        text: err?.message || '画像のリサイズ処理に失敗しました。',
      });
    }
  };

  // 保存・更新処理
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanJan = janCode.trim();

    if (!cleanJan || !name.trim()) {
      setStatusMessage({
        type: 'error',
        text: 'JANコードとキット名は必須です。',
      });
      return;
    }

    setSaving(true);
    setStatusMessage(null);

    try {
      let finalImageUrl = imageUrl.trim();

      if (imageFile) {
        const blobToUpload =
          resizedBlob ?? (await resizeImageToJpeg(imageFile, 1200, 0.8));
        const storageRef = ref(storage, `products/${cleanJan}_${Date.now()}.jpg`);
        await uploadBytes(storageRef, blobToUpload, {
          contentType: 'image/jpeg',
        });
        finalImageUrl = await getDownloadURL(storageRef);
      }

      const productPayload = {
        janCode: cleanJan,
        name: name.trim(),
        maker: maker.trim() || 'BANDAI SPIRITS',
        grade: grade.trim(),
        scale: scale.trim(),
        imageUrl: finalImageUrl,
        isEdited: true,
        editedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'products', cleanJan), productPayload, { merge: true });

      setImageUrl(finalImageUrl);
      setPreviewUrl(finalImageUrl);
      setImageFile(null);
      setResizedBlob(null);
      setIsExisting(true);
      setIsCurrentEdited(true);

      setStatusMessage({
        type: 'success',
        text: `「${name.trim()}」（JAN: ${cleanJan}）を編集済みとして保存しました。`,
      });

      lastDocRef.current = null;
      setHasMore(false);
      await fetchProductList(false);
    } catch (err: any) {
      console.error('Save error:', err);
      setStatusMessage({
        type: 'error',
        text: `保存に失敗しました: ${err?.message || '権限または通信エラー'}`,
      });
    } finally {
      setSaving(false);
    }
  };

  // 商品削除
  const handleDelete = async () => {
    const cleanJan = janCode.trim();
    if (!cleanJan || !isExisting) return;
    if (!window.confirm(`JAN: ${cleanJan}（${name}）を商品DBから削除しますか？`)) {
      return;
    }

    setSaving(true);
    try {
      await deleteDoc(doc(db, 'products', cleanJan));
      resetForm();
      setStatusMessage({
        type: 'info',
        text: `JAN: ${cleanJan} を削除しました。`,
      });
      lastDocRef.current = null;
      setHasMore(false);
      await fetchProductList(false);
    } catch (err) {
      console.error(err);
      setStatusMessage({ type: 'error', text: '削除に失敗しました。' });
    } finally {
      setSaving(false);
    }
  };

  // フィルター別件数の集計（読み込み済み分）
  const filterCounts = useMemo(() => {
    return {
      all: products.length,
      unedited: products.filter((item) => isUneditedProduct(item)).length,
      noImage: products.filter((item) => !item.imageUrl || item.imageUrl.trim() === '').length,
      apiAuto: products.filter((item) => item.source === 'yahoo_api' && !item.isEdited).length,
    };
  }, [products]);

  // 一覧のフィルタリング
  const filteredProducts = useMemo(() => {
    return products.filter((item) => {
      if (filterMode === 'unedited' && !isUneditedProduct(item)) return false;
      if (filterMode === 'noImage' && item.imageUrl && item.imageUrl.trim() !== '') {
        return false;
      }
      if (filterMode === 'apiAuto' && !(item.source === 'yahoo_api' && !item.isEdited)) {
        return false;
      }

      if (!searchKeyword.trim()) return true;
      const kw = searchKeyword.toLowerCase();
      return (
        item.name.toLowerCase().includes(kw) ||
        item.janCode.includes(kw) ||
        item.grade.toLowerCase().includes(kw)
      );
    });
  }, [products, filterMode, searchKeyword]);

  const testResultName = useMemo(() => {
    if (!testTitle.trim()) return '';
    return applyExcludeWords(testTitle, excludeWords);
  }, [testTitle, excludeWords]);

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
            GUNPLA ARCHIVE 商品DB管理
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
          {!ADMIN_EMAIL && (
            <p className="text-[11px] text-amber-400 bg-amber-500/10 p-2 rounded">
              ※ Vercelに環境変数 NEXT_PUBLIC_ADMIN_EMAIL が設定されていません。
            </p>
          )}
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
      {/* ヘッダー */}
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
              <span className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-white">
                商品マスタ管理
              </span>
              <Link
                href="/admin/users"
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-gray-300 hover:text-amber-400 hover:bg-white/5 transition"
              >
                ユーザー管理
              </Link>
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
              href="/admin/users"
              className="sm:hidden px-2 py-1 rounded-lg text-[11px] font-medium bg-white/10 text-amber-400"
            >
              ユーザー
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

      <div className="max-w-6xl mx-auto px-4 pt-6 space-y-6">
        {/* --- 除外文字列設定パネル（開閉式） --- */}
        <section className="bg-[#1E293B] border border-white/10 rounded-2xl shadow-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowExcludePanel((prev) => !prev)}
            className="w-full px-6 py-4 flex items-center justify-between gap-4 hover:bg-white/5 transition cursor-pointer text-left"
          >
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-sm font-bold text-white">
                除外文字列設定（商品名クリーンアップ）
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">
                登録中: {excludeWords.length}件
              </span>
              {excludeDirty && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-500/20 text-red-300 border border-red-500/40">
                  未保存の変更あり
                </span>
              )}
            </div>
            <span className="text-xs text-gray-400 flex-shrink-0">
              {showExcludePanel ? '閉じる ▲' : '設定を開く ▼'}
            </span>
          </button>

          {showExcludePanel && (
            <div className="px-6 pb-6 pt-2 border-t border-white/10 space-y-5">
              <p className="text-xs text-gray-400 leading-relaxed">
                ここで登録した文字列（例：<span className="font-mono text-gray-200">『中古』</span>、
                <span className="font-mono text-gray-200">{'{PTM}'}</span>）は、バーコード検索時の自動登録（Cloud Functions）と、
                下の「既存データへ一括適用」ボタンで商品名から自動的に削除されます。大文字・小文字は区別せず、長い文字列から順に処理されます。
              </p>

              {excludeMessage && (
                <div
                  className={`text-xs p-3 rounded-xl border leading-relaxed ${
                    excludeMessage.type === 'success'
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : excludeMessage.type === 'error'
                      ? 'bg-red-500/15 border-red-500/40 text-red-300'
                      : 'bg-blue-500/15 border-blue-500/40 text-blue-300'
                  }`}
                >
                  {excludeMessage.text}
                </div>
              )}

              {/* 追加フォーム */}
              <div className="space-y-2.5">
                <label className="block text-xs font-bold text-gray-300">
                  除外する文字列を追加（カンマまたは改行区切りで複数登録可）
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={excludeInput}
                    onChange={(e) => setExcludeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddExcludeFromInput();
                      }
                    }}
                    placeholder="例: 『中古』, {PTM}, 訳あり"
                    className="flex-grow bg-[#0F172A] border border-white/15 rounded-xl px-4 py-2 text-xs font-mono focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddExcludeFromInput}
                    className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold px-5 py-2 rounded-xl transition cursor-pointer flex-shrink-0"
                  >
                    リストに追加
                  </button>
                </div>

                {/* プリセット一括追加 */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-gray-400 mr-1">
                    よく使う候補:
                  </span>
                  {EXCLUDE_WORD_PRESETS.map((preset) => {
                    const exists = excludeWords.some(
                      (w) => w.toLowerCase() === preset.toLowerCase()
                    );
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={exists}
                        onClick={() => addExcludeWordsList(preset)}
                        className={`text-[11px] font-mono px-2 py-0.5 rounded-lg border transition ${
                          exists
                            ? 'bg-white/5 text-gray-500 border-white/5 cursor-default'
                            : 'bg-[#0F172A] text-gray-200 border-white/15 hover:border-amber-500/70 hover:text-amber-300 cursor-pointer'
                        }`}
                      >
                        + {preset}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 登録済みチップ一覧 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-gray-300">
                    登録済みの除外文字列
                  </span>
                  {excludeWords.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('除外文字列リストをすべて空にしますか？')) {
                          setExcludeWords([]);
                          setExcludeDirty(true);
                          setBulkPreviewRows(null);
                        }
                      }}
                      className="text-[11px] text-red-400 hover:underline cursor-pointer"
                    >
                      すべてクリア
                    </button>
                  )}
                </div>

                {excludeWords.length === 0 ? (
                  <p className="text-xs text-gray-500 bg-[#0F172A]/60 border border-white/5 rounded-xl px-4 py-3">
                    まだ登録されていません。上の入力欄または候補ボタンから追加してください。
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2 bg-[#0F172A]/60 border border-white/10 rounded-xl p-3">
                    {excludeWords.map((word) => (
                      <span
                        key={word}
                        className="inline-flex items-center gap-1.5 bg-[#1E293B] border border-amber-500/40 text-amber-200 text-xs font-mono px-2.5 py-1 rounded-lg"
                      >
                        <span>{word}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveExcludeWord(word)}
                          className="text-gray-400 hover:text-red-400 font-bold leading-none cursor-pointer"
                          aria-label={`${word} を削除`}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* テスト変換プレビュー */}
              <div className="bg-[#0F172A]/70 border border-white/10 rounded-xl p-3.5 space-y-2">
                <label className="block text-[11px] font-bold text-gray-300">
                  動作テスト（サンプル商品名を入力）
                </label>
                <input
                  type="text"
                  value={testTitle}
                  onChange={(e) => setTestTitle(e.target.value)}
                  placeholder="例: 『中古』{PTM} HGUC 1/144 RX-78-2 ガンダム"
                  className="w-full bg-[#0F172A] border border-white/15 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-amber-500"
                />
                {testTitle.trim() && (
                  <p className="text-xs text-emerald-300">
                    <span className="text-gray-400 mr-2">変換後:</span>
                    {testResultName || '（空になります）'}
                  </p>
                )}
              </div>

              {/* 保存＆一括適用ボタン */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={handlePreviewBulkCleanup}
                  disabled={previewingBulk || applyingBulk || excludeWords.length === 0}
                  className="bg-white/10 hover:bg-white/15 disabled:opacity-40 text-white text-xs font-bold px-4 py-2.5 rounded-xl border border-white/15 transition cursor-pointer"
                >
                  {previewingBulk
                    ? '対象商品をスキャン中...'
                    : '既存データから対象をプレビュー'}
                </button>

                <button
                  type="button"
                  onClick={handleSaveExcludeWords}
                  disabled={savingExclude}
                  className={`text-xs font-bold px-6 py-2.5 rounded-xl transition cursor-pointer ${
                    excludeDirty
                      ? 'bg-amber-500 hover:bg-amber-400 text-black shadow-lg'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  } disabled:opacity-50`}
                >
                  {savingExclude ? '保存中...' : '除外設定を保存'}
                </button>
              </div>

              {/* 一括適用プレビュー結果 */}
              {bulkPreviewRows && bulkPreviewRows.length > 0 && (
                <div className="space-y-3 pt-3 border-t border-white/10">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-amber-300">
                      変更対象プレビュー（{bulkPreviewRows.length}件
                      {bulkSkippedEmpty > 0
                        ? ` / 空になるためスキップ ${bulkSkippedEmpty}件`
                        : ''}
                      ）
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setBulkPreviewRows(null)}
                        className="text-xs text-gray-400 hover:text-white px-2 py-1 cursor-pointer"
                      >
                        キャンセル
                      </button>
                      <button
                        type="button"
                        onClick={handleExecuteBulkCleanup}
                        disabled={applyingBulk}
                        className="bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black text-xs font-bold px-4 py-2 rounded-xl transition cursor-pointer"
                      >
                        {applyingBulk
                          ? '更新中...'
                          : `${bulkPreviewRows.length}件を一括クリーンアップ`}
                      </button>
                    </div>
                  </div>

                  <div className="max-h-60 overflow-y-auto bg-[#0F172A] border border-white/10 rounded-xl divide-y divide-white/5">
                    {bulkPreviewRows.map((row) => (
                      <div key={row.id} className="p-2.5 text-[11px] space-y-0.5">
                        <div className="font-mono text-gray-500">{row.janCode}</div>
                        <div className="text-red-300 line-through">{row.beforeName}</div>
                        <div className="text-emerald-300 font-semibold">
                          → {row.afterName}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* --- 既存の2カラム本体 --- */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* 左カラム：登録・編集フォーム（7/12） */}
          <section className="lg:col-span-7 bg-[#1E293B] border border-white/10 rounded-2xl p-6 space-y-6 shadow-xl h-fit">
            <div className="flex items-center justify-between border-b border-white/10 pb-4 gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg font-bold">
                  {isExisting ? (
                    <span className="text-emerald-400">既存商品の編集・画像更新</span>
                  ) : (
                    <span className="text-amber-400">新規商品の登録</span>
                  )}
                </h1>
                {isExisting && (
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                      isCurrentEdited
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                        : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    }`}
                  >
                    {isCurrentEdited ? '編集済み' : '未編集'}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={resetForm}
                className="text-xs text-gray-300 bg-white/5 hover:bg-white/10 px-3 py-1.5 rounded-lg transition cursor-pointer flex-shrink-0"
              >
                フォームをクリア
              </button>
            </div>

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

            <form onSubmit={handleSave} className="space-y-5">
              {/* JANコード入力＆読込 */}
              <div>
                <label className="block text-xs font-bold text-gray-300 mb-1.5">
                  JANコード（13桁） <span className="text-red-400">*</span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={janCode}
                    onChange={(e) => setJanCode(e.target.value)}
                    placeholder="例: 4573102650000"
                    className="flex-grow bg-[#0F172A] border border-white/15 rounded-xl px-4 py-2.5 text-sm font-mono focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => handleLookupJan()}
                    disabled={fetchingJan}
                    className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition flex-shrink-0 cursor-pointer"
                  >
                    {fetchingJan ? '検索中...' : 'DBから読込'}
                  </button>
                </div>
              </div>

              {/* キット名 */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-gray-300">
                    キット名 <span className="text-red-400">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleApplyExcludeToFormName}
                    disabled={!name.trim() || excludeWords.length === 0}
                    className="text-[11px] text-amber-400 hover:underline disabled:opacity-40 disabled:no-underline cursor-pointer"
                  >
                    除外文字を適用
                  </button>
                </div>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例: HGUC 1/144 RX-78-2 ガンダム"
                  className="w-full bg-[#0F172A] border border-white/15 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-amber-500"
                />
              </div>

              {/* グレード選択 */}
              <div>
                <label className="block text-xs font-bold text-gray-300 mb-1.5">
                  グレード
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {GRADE_PRESETS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGrade(g)}
                      className={`text-xs px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                        grade === g
                          ? 'bg-amber-500 text-black font-bold border-amber-500'
                          : 'bg-[#0F172A] text-gray-300 border-white/10 hover:border-amber-500/50'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={grade}
                  onChange={(e) => setGrade(e.target.value)}
                  placeholder="自由入力も可能"
                  className="w-full bg-[#0F172A] border border-white/15 rounded-xl px-4 py-2 text-xs focus:outline-none focus:border-amber-500"
                />
              </div>

              {/* スケール・メーカー */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-300 mb-1.5">
                    スケール
                  </label>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {SCALE_PRESETS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setScale(s)}
                        className={`text-[11px] px-2 py-1 rounded-lg border transition cursor-pointer ${
                          scale === s
                            ? 'bg-amber-500 text-black font-bold border-amber-500'
                            : 'bg-[#0F172A] text-gray-300 border-white/10 hover:border-amber-500/50'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={scale}
                    onChange={(e) => setScale(e.target.value)}
                    className="w-full bg-[#0F172A] border border-white/15 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-300 mb-1.5">
                    メーカー
                  </label>
                  <input
                    type="text"
                    value={maker}
                    onChange={(e) => setMaker(e.target.value)}
                    className="w-full bg-[#0F172A] border border-white/15 rounded-xl px-4 py-2.5 text-sm mt-7 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              {/* 画像アップロード＆プレビュー */}
              <div className="space-y-3 pt-2 border-t border-white/10">
                <label className="block text-xs font-bold text-gray-300">
                  商品パッケージ画像（自動リサイズ・圧縮してアップロード）
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                  <div className="sm:col-span-4 aspect-square bg-[#0F172A] border border-white/15 rounded-xl overflow-hidden flex items-center justify-center relative">
                    {previewUrl ? (
                      <img
                        src={previewUrl}
                        alt="プレビュー"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <span className="text-xs text-gray-500">画像なし</span>
                    )}
                  </div>

                  <div className="sm:col-span-8 space-y-3">
                    <label
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleFileSelect(e.dataTransfer.files?.[0]);
                      }}
                      className="flex flex-col items-center justify-center border-2 border-dashed border-white/20 hover:border-amber-500/70 rounded-xl p-4 text-center cursor-pointer transition bg-[#0F172A]/50"
                    >
                      <span className="text-xs font-semibold text-amber-400">
                        クリックして画像を選択 / ここにドロップ
                      </span>
                      <span className="text-[11px] text-gray-400 mt-1">
                        {imageFile && resizedBlob
                          ? `選択中: ${imageFile.name}（圧縮後 ${formatBytes(resizedBlob.size)}）`
                          : 'JPG, PNG, WebP 対応（自動で長辺1200px・JPEG圧縮）'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => handleFileSelect(e.target.files?.[0])}
                        className="hidden"
                      />
                    </label>

                    <div>
                      <input
                        type="url"
                        value={imageUrl}
                        onChange={(e) => {
                          setImageUrl(e.target.value);
                          if (!imageFile) setPreviewUrl(e.target.value);
                        }}
                        placeholder="または画像URLを直接貼り付け (https://...)"
                        className="w-full bg-[#0F172A] border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-gray-300 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* 保存・削除ボタン */}
              <div className="pt-4 flex items-center justify-between gap-3">
                {isExisting ? (
                  <button
                    type="button"
                    onClick={handleDelete}
                    disabled={saving}
                    className="text-xs text-red-400 hover:bg-red-500/10 border border-red-500/30 px-4 py-3 rounded-xl transition cursor-pointer"
                  >
                    削除
                  </button>
                ) : (
                  <div />
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black font-bold text-sm px-8 py-3 rounded-xl transition shadow-lg cursor-pointer"
                >
                  {saving
                    ? 'アップロード・保存中...'
                    : isExisting
                    ? '商品情報を更新する'
                    : '商品DBに新規登録する'}
                </button>
              </div>
            </form>
          </section>

          {/* 右カラム：登録済み商品マスタ一覧（5/12） */}
          <section className="lg:col-span-5 bg-[#1E293B] border border-white/10 rounded-2xl p-6 space-y-4 shadow-xl h-fit">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white">
                登録済み商品DB（表示 {filteredProducts.length} / 読込 {products.length}件
                {hasMore ? '+' : ''}）
              </h2>
              <button
                type="button"
                onClick={() => {
                  lastDocRef.current = null;
                  setHasMore(false);
                  fetchProductList(false);
                }}
                className="text-xs text-amber-400 hover:underline cursor-pointer flex-shrink-0"
              >
                再読込
              </button>
            </div>

            {/* 絞り込み検索＆抽出タブ */}
            <div className="space-y-2.5">
              <input
                type="text"
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                placeholder="キット名・JAN・グレードで絞り込み..."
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
                  onClick={() => setFilterMode('unedited')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer flex items-center gap-1 ${
                    filterMode === 'unedited'
                      ? 'bg-amber-500 text-black font-bold'
                      : 'bg-[#0F172A] text-gray-300 border border-white/10 hover:border-white/25'
                  }`}
                >
                  <span>未編集のみ</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                      filterMode === 'unedited'
                        ? 'bg-black/20 text-black'
                        : filterCounts.unedited > 0
                        ? 'bg-amber-500/20 text-amber-400'
                        : 'bg-white/10 text-gray-400'
                    }`}
                  >
                    {filterCounts.unedited}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setFilterMode('noImage')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                    filterMode === 'noImage'
                      ? 'bg-amber-500 text-black font-bold'
                      : 'bg-[#0F172A] text-gray-300 border border-white/10 hover:border-white/25'
                  }`}
                >
                  画像なし ({filterCounts.noImage})
                </button>

                <button
                  type="button"
                  onClick={() => setFilterMode('apiAuto')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                    filterMode === 'apiAuto'
                      ? 'bg-amber-500 text-black font-bold'
                      : 'bg-[#0F172A] text-gray-300 border border-white/10 hover:border-white/25'
                  }`}
                >
                  API自動取得 ({filterCounts.apiAuto})
                </button>
              </div>
            </div>

            {/* 商品リスト */}
            <div className="space-y-2 max-h-[640px] overflow-y-auto pr-1">
              {loadingList ? (
                <p className="text-xs text-gray-400 text-center py-8">読み込み中...</p>
              ) : filteredProducts.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-8">
                  該当する商品はありません
                </p>
              ) : (
                filteredProducts.map((item) => {
                  const unedited = isUneditedProduct(item);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleLookupJan(item.janCode)}
                      className={`w-full text-left p-2.5 rounded-xl border transition flex items-center gap-3 cursor-pointer ${
                        janCode === item.janCode
                          ? 'bg-amber-500/15 border-amber-500'
                          : 'bg-[#0F172A]/80 border-white/5 hover:border-white/20'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-lg bg-[#1E293B] border border-white/10 overflow-hidden flex-shrink-0 flex items-center justify-center">
                        {item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-[10px] text-red-400 font-bold">
                            No Img
                          </span>
                        )}
                      </div>
                      <div className="min-w-0 flex-grow">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {item.grade && (
                            <span className="text-[10px] font-bold text-amber-400">
                              {item.grade}
                            </span>
                          )}
                          <span className="text-[10px] font-mono text-gray-400">
                            {item.janCode}
                          </span>
                          {unedited && (
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                              未編集
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-white truncate mt-0.5">
                          {item.name || '（名称未設定）'}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}

              {hasMore && (
                <button
                  type="button"
                  onClick={() => fetchProductList(true)}
                  disabled={loadingMore}
                  className="w-full mt-2 py-2.5 px-4 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-50 border border-white/15 text-xs font-bold text-amber-400 transition cursor-pointer"
                >
                  {loadingMore ? '読み込み中...' : `さらに${PAGE_SIZE}件読み込む`}
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}