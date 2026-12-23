const { onDocumentCreated, onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onRequest } = require("firebase-functions/v2/https");
const { setGlobalOptions } = require("firebase-functions/v2");
const { defineSecret } = require("firebase-functions/params");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

// デフォルトは東京リージョン（asia-northeast1）を指定
setGlobalOptions({ region: "asia-northeast1" });

if (getApps().length === 0) {
  initializeApp();
}
const db = getFirestore();

// Firebase Secret Manager からシークレットを読み込み
const discordWebhookUrl = defineSecret("DISCORD_WEBHOOK_URL");
const yahooClientId = defineSecret("YAHOO_CLIENT_ID");

// 5種類のリアクション種別ごとの通知メッセージ定義（既存フィールド名・短縮キー両対応）
const REACTION_LABELS = {
  likesCount: "が「いいね！」しました",
  like: "が「いいね！」しました",
  reactPaint: "が🎨「塗装・仕上げが素敵」とリアクションしました",
  paint: "が🎨「塗装・仕上げが素敵」とリアクションしました",
  reactColor: "が✨「カラーリング最高」とリアクションしました",
  color: "が✨「カラーリング最高」とリアクションしました",
  reactDetail: "が🛠️「工作・ディテール凄い」とリアクションしました",
  build: "が🛠️「工作・ディテール凄い」とリアクションしました",
  reactCheer: "が🔥「このキット好き / 応援！」とリアクションしました",
  fire: "が🔥「このキット好き / 応援！」とリアクションしました",
};

// 管理者向け Webhook 送信ヘルパー
async function sendAdminNotification(message) {
  let webhookUrl = "";
  try {
    webhookUrl = discordWebhookUrl.value().trim();
  } catch (err) {
    console.warn("DISCORD_WEBHOOK_URL の取得に失敗したため管理者通知をスキップしました:", err);
    return;
  }

  if (!webhookUrl) {
    console.warn("DISCORD_WEBHOOK_URL が未設定のため管理者通知をスキップしました。");
    return;
  }

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: message }),
    });
    if (!res.ok) {
      console.error("Webhook送信エラー:", res.status, await res.text());
    }
  } catch (err) {
    console.error("管理者通知の送信に失敗しました:", err);
  }
}

// ユーザーの通知設定を確認（未設定項目はデフォルトで true）
function isNotificationEnabled(userData, settingKey) {
  const settings = userData?.notificationSettings || {};
  return settings[settingKey] !== false;
}

// 除外ワード設定の簡易キャッシュ（60秒間保持してFirestore読み取り回数を節約）
let excludeWordsCache = {
  words: [],
  fetchedAt: 0,
};
const EXCLUDE_WORDS_CACHE_TTL_MS = 60 * 1000;

async function getExcludeWords() {
  const now = Date.now();
  if (now - excludeWordsCache.fetchedAt < EXCLUDE_WORDS_CACHE_TTL_MS) {
    return excludeWordsCache.words;
  }

  try {
    const snap = await db.collection("settings").doc("product_cleanup").get();
    const rawWords = snap.exists ? snap.data()?.excludeWords : [];
    const words = Array.isArray(rawWords)
      ? rawWords.map((w) => String(w || "").trim()).filter(Boolean)
      : [];
    excludeWordsCache = { words, fetchedAt: now };
    return words;
  } catch (err) {
    console.warn("除外ワード設定の取得に失敗しました:", err);
    return excludeWordsCache.words;
  }
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 登録済みの除外文字列＋通販サイト特有の装飾文字を除去してキット名を整形
function cleanProductName(rawName, extraExcludeWords = []) {
  if (!rawName) return "";
  let result = String(rawName);

  // 1. 管理画面で登録した除外文字列を長い順に除去
  const sortedWords = [...extraExcludeWords]
    .map((w) => String(w || "").trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  if (sortedWords.length > 0) {
    const pattern = sortedWords.map(escapeRegExp).join("|");
    result = result.replace(new RegExp(pattern, "gi"), " ");
  }

  // 2. 従来の汎用ノイズ除去＋空括弧・連続スペース整形
  return result
    .replace(/【[^】]*】/g, " ")
    .replace(/［[^］]*］/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/(送料無料|新品|未開封|未組立|プラモデル|ガンプラ|バンダイスピリッツ|BANDAI SPIRITS)/gi, " ")
    .replace(/(『\s*』|\{\s*\}|【\s*】|\[\s*\]|［\s*］|\(\s*\)|（\s*）)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// 商品名からガンプラのグレードを自動判定
function detectGrade(name) {
  const upper = String(name || "").toUpperCase();
  if (upper.includes("MGEX")) return "MGEX";
  if (upper.includes("MGSD")) return "MGSD";
  if (/\bPG\b|PERFECT GRADE/.test(upper)) return "PG";
  if (/\bMG\b|MASTER GRADE/.test(upper)) return "MG";
  if (/\bRG\b|REAL GRADE/.test(upper)) return "RG";
  if (/\bEG\b|ENTRY GRADE/.test(upper)) return "EG";
  if (/HGUC|HGCE|HGBF|HGBD|HGIBO|HGTWFM|\bHG\b|HIGH GRADE/.test(upper)) return "HG";
  if (/\bSD\b|SDCS|SDEX|BB戦士/.test(upper)) return "SD";
  if (upper.includes("30MM")) return "30MM";
  if (upper.includes("30MS")) return "30MS";
  return "その他";
}

// ============================================================================
// 1. 管理者向け通知：新規ユーザー登録（users ドキュメント作成時）
// ============================================================================
exports.notifyNewUser = onDocumentCreated(
  {
    document: "users/{userId}",
    secrets: [discordWebhookUrl],
  },
  async (event) => {
    const data = event.data?.data() || {};
    const userId = event.params.userId;
    const nickname = data.nickname || data.displayName || "未設定（匿名・初期状態）";
    const slug = data.userSlug ? `@${data.userSlug}` : "未設定";

    const text = [
      "👤 **新規ユーザーが登録されました！**",
      `・表示名: ${nickname}`,
      `・公開ID: ${slug}`,
      `・UID: \`${userId}\``,
    ].join("\n");

    await sendAdminNotification(text);
  }
);

// ============================================================================
// 2. 管理者向け通知：新規キット登録（garage_items ドキュメント作成時）
// ============================================================================
exports.notifyNewGarageItem = onDocumentCreated(
  {
    document: "garage_items/{itemId}",
    secrets: [discordWebhookUrl],
  },
  async (event) => {
    const data = event.data?.data() || {};
    const name = data.name || "名称未設定";
    const grade = data.grade || "-";
    const status = data.status || "積み";
    const hasImage = data.imageUrl ? "あり（ギャラリー掲載対象）" : "なし";
    const userId = data.userId || "不明";

    const text = [
      "📦 **新しいキットが登録されました！**",
      `・キット名: **${name}** (${grade})`,
      `・ステータス: ${status}`,
      `・写真: ${hasImage}`,
      `・ユーザーUID: \`${userId}\``,
    ].join("\n");

    await sendAdminNotification(text);
  }
);

// ============================================================================
// 3. アプリ内通知：フォローされたとき
// ============================================================================
exports.onUserFollowed = onDocumentCreated("follows/{followId}", async (event) => {
  const data = event.data?.data();
  if (!data) return;

  const { followerUid, targetUid } = data;
  if (!followerUid || !targetUid || followerUid === targetUid) return;

  const [targetSnap, followerSnap] = await Promise.all([
    db.collection("users").doc(targetUid).get(),
    db.collection("users").doc(followerUid).get(),
  ]);

  if (!targetSnap.exists) return;
  if (!isNotificationEnabled(targetSnap.data(), "followed")) return;

  const followerData = followerSnap.data() || {};
  const actorName = followerData.nickname || followerData.displayName || "モデラー";

  await db.collection("users").doc(targetUid).collection("notifications").add({
    type: "followed",
    actorUid: followerUid,
    actorName,
    actorAvatarUrl: followerData.avatarUrl || "",
    itemId: null,
    itemName: null,
    message: `${actorName} さんにフォローされました`,
    isRead: false,
    createdAt: FieldValue.serverTimestamp(),
  });
});

// ============================================================================
// 4. アプリ内通知：フォロー中ユーザーのキット登録・完成・写真追加
// ============================================================================
exports.onGarageItemAction = onDocumentWritten("garage_items/{itemId}", async (event) => {
  const before = event.data?.before?.data() || null;
  const after = event.data?.after?.data() || null;

  // 削除時や非公開アイテムは通知しない
  if (!after || after.isPublic === false) return;

  const authorUid = after.userId || after.authorUid;
  if (!authorUid) return;

  // アクション種別の判定（優先度: 新規登録 > 完成 > 写真追加）
  let actionType = null;
  let settingKey = null;
  let actionText = "";

  if (!before) {
    actionType = "followingNewItem";
    settingKey = "followingNewItem";
    actionText = `が新しいキット「${after.name}」を登録しました`;
  } else if (before.status !== "完成" && after.status === "完成") {
    actionType = "followingCompleted";
    settingKey = "followingCompleted";
    actionText = `が「${after.name}」を完成させました！`;
  } else if (!before.imageUrl && after.imageUrl) {
    actionType = "followingPhotoAdded";
    settingKey = "followingPhotoAdded";
    actionText = `が「${after.name}」の写真を投稿しました`;
  }

  if (!actionType) return;

  // フォロワー一覧を取得
  const followsSnap = await db
    .collection("follows")
    .where("targetUid", "==", authorUid)
    .get();

  if (followsSnap.empty) return;

  const authorSnap = await db.collection("users").doc(authorUid).get();
  const authorData = authorSnap.data() || {};
  const actorName = authorData.nickname || authorData.displayName || "モデラー";

  const followerUids = followsSnap.docs
    .map((d) => d.data().followerUid)
    .filter((uid) => uid && uid !== authorUid);

  if (followerUids.length === 0) return;

  const followerDocs = await Promise.all(
    followerUids.map((uid) => db.collection("users").doc(uid).get())
  );

  // Firestore バッチ上限（500件）を考慮して 450件ずつ書き込み
  const CHUNK_SIZE = 450;
  for (let i = 0; i < followerDocs.length; i += CHUNK_SIZE) {
    const chunk = followerDocs.slice(i, i + CHUNK_SIZE);
    const batch = db.batch();
    let count = 0;

    chunk.forEach((userSnap) => {
      if (!userSnap.exists) return;
      if (!isNotificationEnabled(userSnap.data(), settingKey)) return;

      const notifRef = db
        .collection("users")
        .doc(userSnap.id)
        .collection("notifications")
        .doc();

      batch.set(notifRef, {
        type: actionType,
        actorUid: authorUid,
        actorName,
        actorAvatarUrl: authorData.avatarUrl || "",
        itemId: event.params.itemId,
        itemName: after.name || "",
        message: `${actorName} さん${actionText}`,
        isRead: false,
        createdAt: FieldValue.serverTimestamp(),
      });
      count++;
    });

    if (count > 0) {
      await batch.commit();
    }
  }
});

// ============================================================================
// 5. アプリ内通知：作品へのいいね・リアクション（5種対応・カウントはクライアント側で管理）
// ============================================================================
exports.onItemReaction = onDocumentWritten(
  "garage_items/{itemId}/reactions/{actorUid}",
  async (event) => {
    const after = event.data?.after?.data() || null;
    const { itemId, actorUid } = event.params;

    // リアクション解除（ドキュメント削除）時は通知を送らない
    if (!after) return;

    const itemSnap = await db.collection("garage_items").doc(itemId).get();
    if (!itemSnap.exists) return;

    const itemData = itemSnap.data();
    const authorUid = itemData.userId || itemData.authorUid;

    // 自分自身の作品へのリアクションは通知しない
    if (!authorUid || authorUid === actorUid) return;

    // 投稿者の通知設定（itemReaction）を確認
    const authorSnap = await db.collection("users").doc(authorUid).get();
    if (!authorSnap.exists) return;
    if (!isNotificationEnabled(authorSnap.data(), "itemReaction")) return;

    // リアクションしたユーザー情報を取得してメッセージ作成
    const actorSnap = await db.collection("users").doc(actorUid).get();
    const actorData = actorSnap.data() || {};
    const actorName = actorData.nickname || actorData.displayName || "モデラー";
    const reactionType = REACTION_LABELS[after.type] ? after.type : "likesCount";
    const actionLabel = REACTION_LABELS[reactionType];
    const message = `${actorName} さん${actionLabel}（「${itemData.name}」）`;

    // 連打スパム防止（固定ID: reaction_{itemId}_{actorUid} で1作品1回のみ通知）
    const notifRef = db
      .collection("users")
      .doc(authorUid)
      .collection("notifications")
      .doc(`reaction_${itemId}_${actorUid}`);

    const existingNotif = await notifRef.get();
    if (existingNotif.exists) {
      await notifRef.update({
        type: "itemReaction",
        reactionType,
        message,
      });
      return;
    }

    await notifRef.set({
      type: "itemReaction",
      reactionType,
      actorUid,
      actorName,
      actorAvatarUrl: actorData.avatarUrl || "",
      itemId,
      itemName: itemData.name || "",
      message,
      isRead: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
);

// ============================================================================
// 6. アプリ内通知：作品へのコメント投稿（Web / アプリ共通）
// ============================================================================
exports.onItemCommentCreated = onDocumentCreated(
  "garage_items/{itemId}/comments/{commentId}",
  async (event) => {
    const commentData = event.data?.data();
    if (!commentData) return;

    const { itemId } = event.params;
    const actorUid = commentData.userId;
    if (!actorUid) return;

    const itemSnap = await db.collection("garage_items").doc(itemId).get();
    if (!itemSnap.exists) return;

    const itemData = itemSnap.data() || {};
    const authorUid = itemData.userId || itemData.authorUid;

    // 自分自身の作品へのコメントは通知しない
    if (!authorUid || authorUid === actorUid) return;

    // 作品オーナーの通知設定を確認（itemComment 未設定時はデフォルト true）
    const authorSnap = await db.collection("users").doc(authorUid).get();
    if (!authorSnap.exists) return;
    if (!isNotificationEnabled(authorSnap.data(), "itemComment")) return;

    const actorName = commentData.authorName || "モデラー";
    const rawText = String(commentData.text || "").trim();
    const preview =
      rawText.length > 30 ? `${rawText.slice(0, 30)}…` : rawText;
    const message = preview
      ? `${actorName} さんが「${itemData.name}」にコメントしました: 「${preview}」`
      : `${actorName} さんが「${itemData.name}」にコメントしました`;

    await db
      .collection("users")
      .doc(authorUid)
      .collection("notifications")
      .add({
        type: "itemComment",
        actorUid,
        actorName,
        actorAvatarUrl: commentData.authorAvatar || "",
        itemId,
        itemName: itemData.name || "",
        message,
        isRead: false,
        createdAt: FieldValue.serverTimestamp(),
      });
  }
);

// ============================================================================
// 7. FCM プッシュ通知：アプリ内通知が作成されたら登録済み端末へ送信
// ============================================================================
exports.sendPushOnNotification = onDocumentCreated(
  "users/{userId}/notifications/{notifId}",
  async (event) => {
    const notif = event.data?.data();
    if (!notif) return;

    const { userId } = event.params;
    const tokensSnap = await db
      .collection("users")
      .doc(userId)
      .collection("fcmTokens")
      .get();

    if (tokensSnap.empty) return;

    const tokens = tokensSnap.docs
      .map((d) => d.data().token || d.id)
      .filter(Boolean);

    if (tokens.length === 0) return;

    const response = await getMessaging().sendEachForMulticast({
      tokens,
      notification: {
        title: "GUNPLA ARCHIVE",
        body: notif.message || "新しいお知らせがあります",
      },
      data: {
        type: String(notif.type || ""),
        itemId: String(notif.itemId || ""),
        actorUid: String(notif.actorUid || ""),
      },
      android: {
        priority: "high",
      },
      apns: {
        payload: {
          aps: {
            sound: "default",
          },
        },
      },
    });

    // 失効した古いトークンを自動削除
    const cleanupPromises = [];
    response.responses.forEach((res, idx) => {
      if (!res.success) {
        const code = res.error?.code;
        if (
          code === "messaging/invalid-registration-token" ||
          code === "messaging/registration-token-not-registered"
        ) {
          cleanupPromises.push(tokensSnap.docs[idx].ref.delete());
        }
      }
    });
    if (cleanupPromises.length > 0) {
      await Promise.all(cleanupPromises);
    }
  }
);

// ============================================================================
// 8. JANコード商品検索API（Flutterアプリ用・us-central1維持）
// ============================================================================
exports.searchProductByJan = onRequest(
  {
    region: "us-central1",
    cors: true,
    secrets: [yahooClientId],
  },
  async (req, res) => {
    const rawJan = req.query.janCode || req.query.jan || "";
    const janCode = String(rawJan).replace(/[^0-9]/g, "");

    if (!janCode || janCode.length < 8) {
      res.status(400).json({ error: "Invalid janCode", product: null });
      return;
    }

    try {
      const appId = yahooClientId.value().trim();
      const apiUrl = `https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch?appid=${encodeURIComponent(
        appId
      )}&jan_code=${encodeURIComponent(janCode)}&results=5`;

      const apiRes = await fetch(apiUrl);
      if (!apiRes.ok) {
        console.error("Yahoo APIエラー:", apiRes.status, await apiRes.text());
        res.status(200).json({ product: null });
        return;
      }

      const data = await apiRes.json();
      const hits = Array.isArray(data.hits) ? data.hits : [];

      if (hits.length === 0) {
        res.status(200).json({ product: null });
        return;
      }

      // バンダイ・ガンプラ関連のヒットを優先して選択
      const bestHit =
        hits.find((h) => /ガンプラ|ガンダム|BANDAI|バンダイ|30MM|30MS/i.test(h.name || "")) ||
        hits[0];

      const excludeWords = await getExcludeWords();
      const cleanedName = cleanProductName(bestHit.name, excludeWords) || bestHit.name || "";
      const grade = detectGrade(cleanedName);
      const imageUrl = bestHit.image?.medium || bestHit.image?.small || "";
      const maker = bestHit.brand?.name || "BANDAI SPIRITS";

      const product = {
        janCode,
        name: cleanedName,
        grade,
        series: "",
        maker,
        imageUrl,
        price: Number(bestHit.price) || 0,
      };

      // 次回以降高速ヒットするよう Firestore の共有商品マスタ（products）にも自動保存
      const productRef = db.collection("products").doc(janCode);
      const existingSnap = await productRef.get();
      if (!existingSnap.exists) {
        await productRef.set({
          ...product,
          source: "yahoo_api",
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      res.status(200).json({ product });
    } catch (err) {
      console.error("searchProductByJan 実行エラー:", err);
      res.status(200).json({ product: null });
    }
  }
);