export type Architecture = 'arm64-v8a' | 'armeabi-v7a' | 'x86_64' | 'universal';

export interface TabletProfile {
  ownerId: string;
  deviceName: string;
  androidVersion: string;
  architecture: Architecture;
  dpi: string;
  checkIntervalMinutes: number;
  notificationsEnabled: boolean;
}

export interface TrackedApp {
  id: string;
  ownerId: string;
  name: string;
  packageName: string;
  developer: string;
  currentVersion: string;
  latestKnownVersion: string;
  latestReleaseUrl: string;
  latestPubDate: string;
  apkmirrorSlug: string;
  iconUrl: string;
  hasUpdate: boolean;
  notifyEnabled: boolean;
  lastCheckedAt: string;
}

export interface UpdateAlert {
  id: string;
  ownerId: string;
  appId: string;
  appName: string;
  packageName: string;
  oldVersion: string;
  newVersion: string;
  releaseUrl: string;
  read: boolean;
  createdAtText: string;
}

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

export interface AndroidProjectFile {
  path: string;
  language: string;
  description: string;
  content: string;
}
