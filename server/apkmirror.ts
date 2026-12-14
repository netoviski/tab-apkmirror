export interface ApkMirrorRelease {
  title: string;
  appName: string;
  version: string;
  developer: string;
  releaseUrl: string;
  pubDate: string;
  iconUrl: string;
  packageName: string;
  slug: string;
}

export interface TrackedAppInput {
  id: string;
  name: string;
  packageName: string;
  developer: string;
  currentVersion: string;
  apkmirrorSlug?: string;
}

export interface AppCheckResult {
  id: string;
  packageName: string;
  matched: boolean;
  latestVersion: string;
  releaseUrl: string;
  pubDate: string;
  iconUrl: string;
  hasUpdate: boolean;
  source: 'app-feed' | 'global-feed' | 'none';
  cloudflareLimited: boolean;
}

interface CacheEntry {
  fetchedAt: number;
  items: ApkMirrorRelease[];
  blocked: boolean;
}

const FEED_CACHE_MS = 90_000;
let globalFeedCache: CacheEntry | null = null;
const appFeedCache = new Map<string, CacheEntry>();

const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 14; Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#8217;/g, "'")
    .replace(/&#8211;/g, '-')
    .trim();
}

function extractTag(block: string, tagName: string): string {
  const escaped = tagName.replace(':', '\\:');
  const match = block.match(new RegExp(`<${escaped}[^>]*>([\\s\\S]*?)</${escaped}>`, 'i'));
  return match ? decodeXmlEntities(match[1]) : '';
}

function parseReleaseTitle(rawTitle: string): {
  appName: string;
  version: string;
  developer: string;
} {
  // Typical APKMirror title: "Google Chrome 159.0.8154.80 by Google LLC"
  const byIdx = rawTitle.lastIndexOf(' by ');
  const mainPart = byIdx > 0 ? rawTitle.slice(0, byIdx).trim() : rawTitle.trim();
  const developer = byIdx > 0 ? rawTitle.slice(byIdx + 4).trim() : '';

  // Find version token: usually begins with digit or "v" + digit
  const versionMatch = mainPart.match(/^(.*?)\s+(v?\d[\w.\-+]*)$/i);
  if (versionMatch) {
    return {
      appName: versionMatch[1].trim(),
      version: versionMatch[2].replace(/^v/i, '').trim(),
      developer,
    };
  }

  return {
    appName: mainPart,
    version: '',
    developer,
  };
}

function extractSlugFromLink(link: string): string {
  const match = link.match(/apkmirror\.com\/apk\/([^/]+\/[^/]+)\//i);
  return match ? match[1].toLowerCase() : '';
}

function extractPackageFromIcon(iconUrl: string): string {
  // Some APKMirror icon URLs look like: .../65a71d34ecd19_com.android.chrome-384x384.png
  const match = iconUrl.match(/_([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)(?:-\d+x\d+)?\.(?:png|jpg|webp)/i);
  return match ? match[1] : '';
}

export function parseApkMirrorRss(xml: string): ApkMirrorRelease[] {
  const items: ApkMirrorRelease[] = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);

  for (const match of itemMatches) {
    const block = match[1];
    const title = extractTag(block, 'title');
    const releaseUrl = extractTag(block, 'link');
    const pubDate = extractTag(block, 'pubDate');
    const contentEncoded = extractTag(block, 'content:encoded') || extractTag(block, 'description');

    const imgMatch = contentEncoded.match(/src=["']([^"']+)["']/i);
    const iconUrl = imgMatch ? imgMatch[1] : '';
    const packageName = extractPackageFromIcon(iconUrl);
    const slug = extractSlugFromLink(releaseUrl);
    const parsed = parseReleaseTitle(title);

    if (title && releaseUrl) {
      items.push({
        title,
        appName: parsed.appName,
        version: parsed.version,
        developer: parsed.developer,
        releaseUrl,
        pubDate,
        iconUrl,
        packageName,
        slug,
      });
    }
  }

  return items;
}

async function fetchRssUrl(url: string): Promise<{ items: ApkMirrorRelease[]; blocked: boolean }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });
    clearTimeout(timer);

    const text = await response.text();
    const isCloudflare =
      !response.ok ||
      text.includes('__cf_chl_opt') ||
      text.includes('Just a moment...') ||
      !text.includes('<rss');

    if (isCloudflare) {
      return { items: [], blocked: true };
    }

    return { items: parseApkMirrorRss(text), blocked: false };
  } catch {
    return { items: [], blocked: false };
  }
}

export async function getGlobalApkMirrorFeed(forceRefresh = false): Promise<{
  items: ApkMirrorRelease[];
  fetchedAt: number;
  blocked: boolean;
}> {
  const now = Date.now();
  if (!forceRefresh && globalFeedCache && now - globalFeedCache.fetchedAt < FEED_CACHE_MS) {
    return globalFeedCache;
  }

  const result = await fetchRssUrl('https://www.apkmirror.com/feed/');
  globalFeedCache = {
    fetchedAt: now,
    items: result.items,
    blocked: result.blocked,
  };
  return globalFeedCache;
}

async function getAppApkMirrorFeed(slug: string): Promise<CacheEntry> {
  const cleanSlug = slug
    .replace(/^https?:\/\/(www\.)?apkmirror\.com\/apk\//i, '')
    .replace(/\/feed\/?$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();

  if (!cleanSlug || !cleanSlug.includes('/')) {
    return { fetchedAt: Date.now(), items: [], blocked: false };
  }

  const now = Date.now();
  const cached = appFeedCache.get(cleanSlug);
  if (cached && now - cached.fetchedAt < FEED_CACHE_MS) {
    return cached;
  }

  const result = await fetchRssUrl(`https://www.apkmirror.com/apk/${cleanSlug}/feed/`);
  const entry: CacheEntry = {
    fetchedAt: now,
    items: result.items,
    blocked: result.blocked,
  };
  appFeedCache.set(cleanSlug, entry);
  return entry;
}

function tokenizeVersion(ver: string): Array<number | string> {
  const cleaned = ver
    .replace(/^v/i, '')
    .replace(/-(release|beta|alpha|canary).*$/i, '')
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(/[.\-_+]+/)
    .filter(Boolean)
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part.toLowerCase()));
}

export function isNewerVersion(installed: string, candidate: string): boolean {
  if (!candidate) return false;
  const a = tokenizeVersion(installed);
  const b = tokenizeVersion(candidate);
  if (a.length === 0) return Boolean(candidate);
  if (b.length === 0) return false;

  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;

    if (typeof av === 'number' && typeof bv === 'number') {
      if (bv > av) return true;
      if (bv < av) return false;
    } else {
      const sa = String(av);
      const sb = String(bv);
      if (sb > sa) return true;
      if (sb < sa) return false;
    }
  }
  return false;
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function matchReleaseToApp(app: TrackedAppInput, release: ApkMirrorRelease): boolean {
  if (
    release.packageName &&
    app.packageName &&
    release.packageName.toLowerCase() === app.packageName.toLowerCase()
  ) {
    return true;
  }

  const cleanSlug = (app.apkmirrorSlug || '')
    .replace(/^https?:\/\/(www\.)?apkmirror\.com\/apk\//i, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  if (cleanSlug && release.slug && release.slug === cleanSlug) {
    return true;
  }

  const normApp = normalizeText(app.name);
  const normRelease = normalizeText(release.appName);
  if (normApp && normRelease) {
    if (normRelease === normApp) return true;
    if (normApp.length >= 5 && (normRelease.startsWith(normApp + ' ') || normRelease.includes(normApp))) {
      return true;
    }
  }

  return false;
}

export async function checkTrackedAppsAgainstApkMirror(
  apps: TrackedAppInput[],
  forceRefresh = false,
): Promise<{
  checkedAt: string;
  globalFeedCount: number;
  results: AppCheckResult[];
}> {
  const globalFeed = await getGlobalApkMirrorFeed(forceRefresh);
  const results: AppCheckResult[] = [];

  // Limit per-app feed requests to max 5 per batch to stay polite to APKMirror
  let perAppRequests = 0;

  for (const app of apps) {
    let matchedRelease: ApkMirrorRelease | undefined;
    let source: AppCheckResult['source'] = 'none';
    let cloudflareLimited = false;

    if (app.apkmirrorSlug && perAppRequests < 5) {
      perAppRequests++;
      const appFeed = await getAppApkMirrorFeed(app.apkmirrorSlug);
      if (appFeed.blocked) {
        cloudflareLimited = true;
      } else if (appFeed.items.length > 0) {
        // Pick highest semantic version from app's RSS feed
        matchedRelease = appFeed.items.reduce((best, cur) =>
          isNewerVersion(best.version, cur.version) ? cur : best,
        );
        source = 'app-feed';
      }
    }

    if (!matchedRelease && globalFeed.items.length > 0) {
      const candidates = globalFeed.items.filter((item) => matchReleaseToApp(app, item));
      if (candidates.length > 0) {
        matchedRelease = candidates.reduce((best, cur) =>
          isNewerVersion(best.version, cur.version) ? cur : best,
        );
        source = 'global-feed';
      }
    }

    if (matchedRelease) {
      results.push({
        id: app.id,
        packageName: app.packageName,
        matched: true,
        latestVersion: matchedRelease.version || app.currentVersion,
        releaseUrl: matchedRelease.releaseUrl,
        pubDate: matchedRelease.pubDate,
        iconUrl: matchedRelease.iconUrl,
        hasUpdate: isNewerVersion(app.currentVersion, matchedRelease.version),
        source,
        cloudflareLimited,
      });
    } else {
      results.push({
        id: app.id,
        packageName: app.packageName,
        matched: false,
        latestVersion: '',
        releaseUrl: '',
        pubDate: '',
        iconUrl: '',
        hasUpdate: false,
        source: 'none',
        cloudflareLimited,
      });
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    globalFeedCount: globalFeed.items.length,
    results,
  };
}
