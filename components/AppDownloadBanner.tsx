// components/AppDownloadBanner.tsx
'use client';

import { useEffect, useState } from 'react';

const APP_STORE_URL = 'https://apps.apple.com/jp/app/id6840276738';
const GOOGLE_PLAY_URL =
  'https://play.google.com/store/apps/details?id=jp.gunpla_archive.app';

type DeviceOS = 'ios' | 'android' | 'other';

/**
 * ヘッダー右上用のコンパクトなダウンロードボタン
 * iOS端末はApp Store、Android端末はGoogle Playへ直接遷移し、PCは下部バナーへスクロールします
 */
export function HeaderAppDownloadButton() {
  const [os, setOs] = useState<DeviceOS>('other');

  useEffect(() => {
    const ua = navigator.userAgent;
    if (/iPhone|iPad|iPod/i.test(ua)) {
      setOs('ios');
    } else if (/Android/i.test(ua)) {
      setOs('android');
    }
  }, []);

  const href =
    os === 'ios'
      ? APP_STORE_URL
      : os === 'android'
        ? GOOGLE_PLAY_URL
        : '#app-download-banner';

  const isMobileStore = os === 'ios' || os === 'android';

  return (
    <a
      href={href}
      target={isMobileStore ? '_blank' : undefined}
      rel={isMobileStore ? 'noopener noreferrer' : undefined}
      className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black transition shadow-sm flex-shrink-0"
    >
      <svg
        className="w-3.5 h-3.5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="7 10 12 15 17 10" />
        <line x1="12" y1="15" x2="12" y2="3" />
      </svg>
      <span>アプリを入手</span>
    </a>
  );
}

/**
 * ページ下部用のアプリ紹介・ダウンロードバナー
 */
export function AppDownloadBanner() {
  return (
    <section
      id="app-download-banner"
      className="relative overflow-hidden bg-gradient-to-br from-[#1E293B] via-[#1E293B] to-[#0F172A] border border-amber-500/30 rounded-2xl p-6 sm:p-7 shadow-xl scroll-mt-20"
    >
      {/* 背景の装飾アクセント */}
      <div className="pointer-events-none absolute -right-10 -top-10 w-40 h-40 rounded-full bg-amber-500/10 blur-2xl" />

      <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30">
            <span>iOS / ANDROID APP</span>
            <span>•</span>
            <span>無料ダウンロード</span>
          </div>

          <h2 className="text-lg sm:text-xl font-bold text-white leading-snug">
            あなたのガンプラ制作・積みプラも記録しよう
          </h2>

          <p className="text-xs sm:text-sm text-gray-300 leading-relaxed">
            箱のバーコード読み取りで簡単登録。制作進捗や塗装レシピの管理から、Webガレージの公開・SNSシェアまでスマホひとつで完結します。
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-shrink-0">
          {/* App Store ボタン */}
          <a
            href={APP_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-3 px-4 py-3 rounded-xl bg-black hover:bg-neutral-900 text-white border border-white/20 hover:border-amber-400/60 transition shadow-lg group"
          >
            {/* Apple ロゴアイコン */}
            <svg
              className="w-6 h-6 flex-shrink-0 fill-current text-white"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.96 6.32c.67-.81 1.12-1.94 1-3.07-.96.04-2.13.64-2.82 1.45-.61.7-.115 1.85-1.01 2.96 1.08.08 2.16-.53 2.83-1.34" />
            </svg>

            <div className="text-left leading-tight">
              <div className="text-[10px] text-gray-400 tracking-wider">
                Download on the
              </div>
              <div className="text-sm font-bold text-white group-hover:text-amber-300 transition">
                App Store から入手
              </div>
            </div>
          </a>

          {/* Google Play ボタン */}
          <a
            href={GOOGLE_PLAY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-3 px-4 py-3 rounded-xl bg-black hover:bg-neutral-900 text-white border border-white/20 hover:border-amber-400/60 transition shadow-lg group"
          >
            {/* Google Play カラフルアイコン */}
            <svg
              className="w-6 h-6 flex-shrink-0"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                fill="#4285F4"
                d="M3.61 1.814L13.793 12 3.61 22.186a1.98 1.98 0 0 1-.61-1.425V3.239c0-.553.23-1.063.61-1.425z"
              />
              <path
                fill="#34A853"
                d="M17.296 15.503L13.793 12 3.61 22.186c.445.424 1.11.53 1.724.175l11.962-6.858z"
              />
              <path
                fill="#FBBC05"
                d="M20.505 10.275l-3.209-1.84L13.793 12l3.503 3.503 3.209-1.84a1.99 1.99 0 0 0 0-3.388z"
              />
              <path
                fill="#EA4335"
                d="M5.334 1.639C4.72 1.284 4.055 1.39 3.61 1.814L13.793 12l3.503-3.503L5.334 1.639z"
              />
            </svg>

            <div className="text-left leading-tight">
              <div className="text-[10px] text-gray-400 tracking-wider">
                GET IT ON
              </div>
              <div className="text-sm font-bold text-white group-hover:text-amber-300 transition">
                Google Play で入手
              </div>
            </div>
          </a>
        </div>
      </div>
    </section>
  );
}