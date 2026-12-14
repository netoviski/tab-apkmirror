import type { Architecture } from '../types.ts';

export interface DetectedTabletInfo {
  suggestedDeviceName: string;
  androidVersion: string;
  architecture: Architecture;
  dpi: string;
  screenInfo: string;
  isAndroid: boolean;
  isTabletLike: boolean;
}

export interface CatalogApp {
  name: string;
  packageName: string;
  developer: string;
  apkmirrorSlug: string;
  sampleVersion: string;
  category: string;
}

export const TABLET_APP_CATALOG: CatalogApp[] = [
  {
    name: 'Google Chrome',
    packageName: 'com.android.chrome',
    developer: 'Google LLC',
    apkmirrorSlug: 'google-inc/chrome',
    sampleVersion: '158.0.8127.125',
    category: 'Navegador',
  },
  {
    name: 'Telegram',
    packageName: 'org.telegram.messenger',
    developer: 'Telegram FZ-LLC',
    apkmirrorSlug: 'telegram-fz-llc/telegram',
    sampleVersion: '13.4.0',
    category: 'Mensagens',
  },
  {
    name: 'Tailscale',
    packageName: 'com.tailscale.ipn',
    developer: 'Tailscale Inc.',
    apkmirrorSlug: 'tailscale-inc/tailscale',
    sampleVersion: '1.104.0',
    category: 'Rede / VPN',
  },
  {
    name: 'Firefox Nightly for Developers',
    packageName: 'org.mozilla.fenix',
    developer: 'Mozilla',
    apkmirrorSlug: 'mozilla/firefox-fenix',
    sampleVersion: '163.0a1',
    category: 'Navegador',
  },
  {
    name: 'WhatsApp Messenger',
    packageName: 'com.whatsapp',
    developer: 'WhatsApp LLC',
    apkmirrorSlug: 'whatsapp-inc/whatsapp',
    sampleVersion: '2.26.1.10',
    category: 'Mensagens',
  },
  {
    name: 'YouTube',
    packageName: 'com.google.android.youtube',
    developer: 'Google LLC',
    apkmirrorSlug: 'google-inc/youtube',
    sampleVersion: '20.48.35',
    category: 'Mídia',
  },
  {
    name: 'Spotify',
    packageName: 'com.spotify.music',
    developer: 'Spotify AB',
    apkmirrorSlug: 'spotify-ab/spotify-music-and-podcasts',
    sampleVersion: '9.0.10',
    category: 'Música',
  },
  {
    name: 'Netflix',
    packageName: 'com.netflix.mediaclient',
    developer: 'Netflix, Inc.',
    apkmirrorSlug: 'netflix-inc/netflix',
    sampleVersion: '8.140.0',
    category: 'Streaming',
  },
  {
    name: 'VLC for Android',
    packageName: 'org.videolan.vlc',
    developer: 'Videolabs',
    apkmirrorSlug: 'videolabs/vlc',
    sampleVersion: '3.6.3',
    category: 'Mídia',
  },
  {
    name: 'Discord',
    packageName: 'com.discord',
    developer: 'Discord Inc.',
    apkmirrorSlug: 'discord-inc/discord-chat-for-gamers',
    sampleVersion: '264.15',
    category: 'Comunicação',
  },
  {
    name: 'Microsoft OneNote',
    packageName: 'com.microsoft.office.onenote',
    developer: 'Microsoft Corporation',
    apkmirrorSlug: 'microsoft-corporation/onenote',
    sampleVersion: '16.0.18324',
    category: 'Produtividade',
  },
  {
    name: 'Nova Launcher',
    packageName: 'com.teslacoilsw.launcher',
    developer: 'TeslaCoil Software',
    apkmirrorSlug: 'teslacoil-software/nova-launcher',
    sampleVersion: '8.0.18',
    category: 'Personalização',
  },
];

export function detectTabletEnvironment(): DetectedTabletInfo {
  if (typeof navigator === 'undefined') {
    return {
      suggestedDeviceName: 'Tablet Android',
      androidVersion: '14',
      architecture: 'arm64-v8a',
      dpi: 'nodpi / 320dpi',
      screenInfo: '1280 x 800',
      isAndroid: false,
      isTabletLike: true,
    };
  }

  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const androidMatch = ua.match(/Android\s+([\d.]+)/i);
  const androidVersion = androidMatch ? androidMatch[1] : '14';

  let arch: Architecture = 'arm64-v8a';
  if (/x86_64|x64|win64/i.test(ua) && !isAndroid) {
    arch = 'arm64-v8a';
  } else if (/armeabi|armv7/i.test(ua)) {
    arch = 'armeabi-v7a';
  } else if (/x86_64/i.test(ua)) {
    arch = 'x86_64';
  }

  let suggestedDeviceName = 'Meu Tablet Android';
  const modelMatch = ua.match(/Android\s+[\d.]+;\s*([^;)]+)/i);
  if (modelMatch && modelMatch[1] && !/K/i.test(modelMatch[1].trim())) {
    suggestedDeviceName = modelMatch[1].trim();
  } else if (/SM-T|SM-X/i.test(ua)) {
    suggestedDeviceName = 'Samsung Galaxy Tab';
  } else if (/iPad/i.test(ua)) {
    suggestedDeviceName = 'Tablet (iPadOS)';
  }

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  let dpi = 'nodpi';
  if (dpr >= 3) dpi = '480dpi (xxhdpi)';
  else if (dpr >= 2) dpi = '320dpi (xhdpi)';
  else if (dpr >= 1.5) dpi = '240dpi (hdpi)';
  else dpi = '160dpi (mdpi)';

  const w = typeof window !== 'undefined' ? window.screen.width : 1280;
  const h = typeof window !== 'undefined' ? window.screen.height : 800;
  const minSide = Math.min(w, h);
  const isTabletLike = minSide >= 600 || !/Mobile/i.test(ua);

  return {
    suggestedDeviceName,
    androidVersion,
    architecture: arch,
    dpi,
    screenInfo: `${w} × ${h} · ${dpr}x`,
    isAndroid,
    isTabletLike,
  };
}

export function parsePackageListText(raw: string): Array<{
  packageName: string;
  name: string;
  developer: string;
  apkmirrorSlug: string;
  currentVersion: string;
}> {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const parsed: Array<{
    packageName: string;
    name: string;
    developer: string;
    apkmirrorSlug: string;
    currentVersion: string;
  }> = [];

  const seen = new Set<string>();

  for (const line of lines) {
    // Supports: "package:com.android.chrome" or "com.android.chrome 158.0" or "com.android.chrome"
    const clean = line.replace(/^package:/i, '').trim();
    const match = clean.match(/^([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)(?:\s+([^\s]+))?/);
    if (!match) continue;

    const pkg = match[1];
    const ver = match[2] || '1.0.0';
    if (seen.has(pkg)) continue;
    seen.add(pkg);

    const catalogMatch = TABLET_APP_CATALOG.find(
      (item) => item.packageName.toLowerCase() === pkg.toLowerCase(),
    );

    const segments = pkg.split('.');
    const rawName = segments[segments.length - 1] || pkg;
    const prettyName = rawName.charAt(0).toUpperCase() + rawName.slice(1);

    parsed.push({
      packageName: pkg,
      name: catalogMatch?.name || prettyName,
      developer: catalogMatch?.developer || segments[1] || 'Desenvolvedor',
      apkmirrorSlug: catalogMatch?.apkmirrorSlug || '',
      currentVersion: ver,
    });
  }

  return parsed;
}
