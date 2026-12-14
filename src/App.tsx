import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCircle2,
  ExternalLink,
  LogIn,
  LogOut,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  ArrowUpRight,
  AlertCircle,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { AddAppModal, type NewAppPayload } from './components/AddAppModal.tsx';
import { NativeApkStudio } from './components/NativeApkStudio.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './lib/firebase.ts';
import {
  getNotificationPermission,
  requestDeviceNotificationPermission,
  sendDeviceNotification,
  type NotificationPermissionState,
} from './lib/notifications.ts';
import { detectTabletEnvironment, TABLET_APP_CATALOG } from './lib/tabletDetector.ts';
import type {
  ApkMirrorRelease,
  AppCheckResult,
  TabletProfile,
  TrackedApp,
  UpdateAlert,
} from './types.ts';

type ActiveTab = 'apps' | 'feed' | 'alerts' | 'apk';

const LOCAL_STORAGE_KEYS = {
  profile: 'tabmirror_profile_v1',
  apps: 'tabmirror_apps_v1',
  alerts: 'tabmirror_alerts_v1',
  theme: 'tabmirror_theme_v1',
};

function sanitizeFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `item_${Date.now()}`;
}

function buildStarterApps(ownerId: string): TrackedApp[] {
  return TABLET_APP_CATALOG.slice(0, 4).map((item) => ({
    id: sanitizeFirestoreId(item.packageName),
    ownerId,
    name: item.name,
    packageName: item.packageName,
    developer: item.developer,
    currentVersion: item.sampleVersion,
    latestKnownVersion: '',
    latestReleaseUrl: '',
    latestPubDate: '',
    apkmirrorSlug: item.apkmirrorSlug,
    iconUrl: '',
    hasUpdate: false,
    notifyEnabled: true,
    lastCheckedAt: '',
  }));
}

export default function App() {
  const detected = useMemo(() => detectTabletEnvironment(), []);

  const [activeTab, setActiveTab] = useState<ActiveTab>('apps');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(LOCAL_STORAGE_KEYS.theme) === 'dark';
  });

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState('');

  const [profile, setProfile] = useState<TabletProfile>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(LOCAL_STORAGE_KEYS.profile);
        if (raw) return JSON.parse(raw) as TabletProfile;
      } catch {
        // Ignore malformed local data
      }
    }
    return {
      ownerId: 'local',
      deviceName: detected.suggestedDeviceName,
      androidVersion: detected.androidVersion,
      architecture: detected.architecture,
      dpi: detected.dpi,
      checkIntervalMinutes: 15,
      notificationsEnabled: true,
    };
  });

  const [trackedApps, setTrackedApps] = useState<TrackedApp[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(LOCAL_STORAGE_KEYS.apps);
        if (raw) return JSON.parse(raw) as TrackedApp[];
      } catch {
        // Ignore malformed local data
      }
    }
    return buildStarterApps('local');
  });

  const [alerts, setAlerts] = useState<UpdateAlert[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(LOCAL_STORAGE_KEYS.alerts);
        if (raw) return JSON.parse(raw) as UpdateAlert[];
      } catch {
        // Ignore malformed local data
      }
    }
    return [];
  });

  const [feedItems, setFeedItems] = useState<ApkMirrorRelease[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [feedFetchedAt, setFeedFetchedAt] = useState('');

  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [lastCheckTime, setLastCheckTime] = useState<string>('');
  const [checkMessage, setCheckMessage] = useState<string>('');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'updates' | 'uptodate'>('all');
  const [addModalOpen, setAddModalOpen] = useState(false);

  const [notifPermission, setNotifPermission] = useState<NotificationPermissionState>(() =>
    getNotificationPermission(),
  );

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem(LOCAL_STORAGE_KEYS.theme, 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem(LOCAL_STORAGE_KEYS.theme, 'light');
    }
  }, [darkMode]);

  // Persist local state when signed out
  useEffect(() => {
    if (!user) {
      localStorage.setItem(LOCAL_STORAGE_KEYS.profile, JSON.stringify(profile));
    }
  }, [profile, user]);

  useEffect(() => {
    if (!user) {
      localStorage.setItem(LOCAL_STORAGE_KEYS.apps, JSON.stringify(trackedApps));
    }
  }, [trackedApps, user]);

  useEffect(() => {
    if (!user) {
      localStorage.setItem(LOCAL_STORAGE_KEYS.alerts, JSON.stringify(alerts));
    }
  }, [alerts, user]);

  // Firebase Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // Ensure Firestore profile exists and subscribe to cloud data when signed in
  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;
    let active = true;

    const ensureProfile = async () => {
      const userPath = `users/${uid}`;
      try {
        const ref = doc(db, 'users', uid);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          const initialProfile: TabletProfile = {
            ownerId: uid,
            deviceName: profile.deviceName || detected.suggestedDeviceName,
            androidVersion: profile.androidVersion || detected.androidVersion,
            architecture: profile.architecture || detected.architecture,
            dpi: profile.dpi || detected.dpi,
            checkIntervalMinutes: profile.checkIntervalMinutes || 15,
            notificationsEnabled: true,
          };
          await setDoc(ref, {
            ...initialProfile,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (active) setProfile(initialProfile);

          // Seed initial apps once on brand new cloud account
          for (const starter of buildStarterApps(uid)) {
            const appRef = doc(db, 'users', uid, 'trackedApps', starter.id);
            await setDoc(appRef, {
              ownerId: uid,
              name: starter.name,
              packageName: starter.packageName,
              developer: starter.developer,
              currentVersion: starter.currentVersion,
              latestKnownVersion: '',
              latestReleaseUrl: '',
              latestPubDate: '',
              apkmirrorSlug: starter.apkmirrorSlug,
              iconUrl: '',
              hasUpdate: false,
              notifyEnabled: true,
              lastCheckedAt: '',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } else if (active) {
          const data = snap.data();
          setProfile({
            ownerId: uid,
            deviceName: String(data.deviceName || detected.suggestedDeviceName),
            androidVersion: String(data.androidVersion || detected.androidVersion),
            architecture: (data.architecture as TabletProfile['architecture']) || 'arm64-v8a',
            dpi: String(data.dpi || detected.dpi),
            checkIntervalMinutes: Number(data.checkIntervalMinutes || 15),
            notificationsEnabled: Boolean(data.notificationsEnabled ?? true),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, userPath);
      }
    };

    void ensureProfile();

    const appsPath = `users/${uid}/trackedApps`;
    const appsQuery = query(
      collection(db, appsPath),
      where('ownerId', '==', uid),
      limit(60),
    );
    const unsubApps = onSnapshot(
      appsQuery,
      (snapshot) => {
        const list: TrackedApp[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            name: String(data.name || ''),
            packageName: String(data.packageName || ''),
            developer: String(data.developer || ''),
            currentVersion: String(data.currentVersion || ''),
            latestKnownVersion: String(data.latestKnownVersion || ''),
            latestReleaseUrl: String(data.latestReleaseUrl || ''),
            latestPubDate: String(data.latestPubDate || ''),
            apkmirrorSlug: String(data.apkmirrorSlug || ''),
            iconUrl: String(data.iconUrl || ''),
            hasUpdate: Boolean(data.hasUpdate),
            notifyEnabled: Boolean(data.notifyEnabled ?? true),
            lastCheckedAt: String(data.lastCheckedAt || ''),
          };
        });
        setTrackedApps(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, appsPath);
      },
    );

    const alertsPath = `users/${uid}/notifications`;
    const alertsQuery = query(
      collection(db, alertsPath),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(40),
    );
    const unsubAlerts = onSnapshot(
      alertsQuery,
      (snapshot) => {
        const list: UpdateAlert[] = snapshot.docs.map((d) => {
          const data = d.data();
          const ts = data.createdAt as { toDate?: () => Date } | undefined;
          const dateStr = ts?.toDate ? ts.toDate().toLocaleString('pt-BR') : 'Agora';
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            appId: String(data.appId || ''),
            appName: String(data.appName || ''),
            packageName: String(data.packageName || ''),
            oldVersion: String(data.oldVersion || ''),
            newVersion: String(data.newVersion || ''),
            releaseUrl: String(data.releaseUrl || ''),
            read: Boolean(data.read),
            createdAtText: dateStr,
          };
        });
        setAlerts(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, alertsPath);
      },
    );

    return () => {
      active = false;
      unsubApps();
      unsubAlerts();
    };
  }, [authReady, user, detected.suggestedDeviceName, detected.androidVersion, detected.architecture, detected.dpi]);

  const loadFeed = useCallback(async (refresh = false) => {
    setFeedLoading(true);
    setFeedError('');
    try {
      const res = await fetch(`/api/apkmirror/feed${refresh ? '?refresh=1' : ''}`);
      const data = (await res.json()) as {
        ok?: boolean;
        items?: ApkMirrorRelease[];
        fetchedAt?: string;
        blocked?: boolean;
        error?: string;
      };
      if (!data.ok) {
        throw new Error(data.error || 'Falha ao buscar feed do APKMirror.');
      }
      setFeedItems(data.items || []);
      setFeedFetchedAt(data.fetchedAt || new Date().toISOString());
      if (data.blocked) {
        setFeedError('O APKMirror limitou temporariamente a resposta do feed. Tente novamente em instantes.');
      }
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Erro de conexão com o servidor.');
    } finally {
      setFeedLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFeed(false);
  }, [loadFeed]);

  const appsRef = useRef(trackedApps);
  appsRef.current = trackedApps;

  const checkUpdatesNow = useCallback(
    async (force = false) => {
      const currentApps = appsRef.current;
      if (currentApps.length === 0) {
        setCheckMessage('Adicione pelo menos 1 aplicativo do tablet para verificar.');
        return;
      }

      setCheckingUpdates(true);
      setCheckMessage('');
      try {
        const res = await fetch('/api/apkmirror/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            force,
            apps: currentApps.map((a) => ({
              id: a.id,
              name: a.name,
              packageName: a.packageName,
              developer: a.developer,
              currentVersion: a.currentVersion,
              apkmirrorSlug: a.apkmirrorSlug,
            })),
          }),
        });

        const data = (await res.json()) as {
          ok?: boolean;
          checkedAt?: string;
          results?: AppCheckResult[];
          error?: string;
        };

        if (!data.ok || !Array.isArray(data.results)) {
          throw new Error(data.error || 'Erro ao verificar atualizações.');
        }

        const resultMap = new Map(data.results.map((r) => [r.id, r]));
        const checkedAtText = new Date().toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
        });
        setLastCheckTime(checkedAtText);

        let updatesCount = 0;
        const newlyFoundAlerts: Array<{
          app: TrackedApp;
          latestVersion: string;
          releaseUrl: string;
        }> = [];

        const updatedLocalApps = currentApps.map((app) => {
          const match = resultMap.get(app.id);
          if (!match || !match.matched) {
            return { ...app, lastCheckedAt: checkedAtText };
          }
          if (match.hasUpdate) {
            updatesCount++;
            if (match.latestVersion && match.latestVersion !== app.latestKnownVersion) {
              newlyFoundAlerts.push({
                app,
                latestVersion: match.latestVersion,
                releaseUrl: match.releaseUrl,
              });
            }
          }
          return {
            ...app,
            latestKnownVersion: match.latestVersion || app.latestKnownVersion,
            latestReleaseUrl: match.releaseUrl || app.latestReleaseUrl,
            latestPubDate: match.pubDate || app.latestPubDate,
            iconUrl: match.iconUrl || app.iconUrl,
            hasUpdate: match.hasUpdate,
            lastCheckedAt: checkedAtText,
          };
        });

        if (user) {
          for (const app of updatedLocalApps) {
            const path = `users/${user.uid}/trackedApps`;
            try {
              await updateDoc(doc(db, path, app.id), {
                currentVersion: app.currentVersion,
                latestKnownVersion: app.latestKnownVersion,
                latestReleaseUrl: app.latestReleaseUrl,
                latestPubDate: app.latestPubDate,
                hasUpdate: app.hasUpdate,
                lastCheckedAt: app.lastCheckedAt,
                iconUrl: app.iconUrl,
                updatedAt: serverTimestamp(),
              });
            } catch (error) {
              handleFirestoreError(error, OperationType.UPDATE, `${path}/${app.id}`);
            }
          }

          for (const item of newlyFoundAlerts) {
            const alertId = sanitizeFirestoreId(
              `${item.app.id}_${item.latestVersion}_${Date.now()}`,
            );
            const alertPath = `users/${user.uid}/notifications`;
            try {
              await setDoc(doc(db, alertPath, alertId), {
                ownerId: user.uid,
                appId: item.app.id,
                appName: item.app.name,
                packageName: item.app.packageName,
                oldVersion: item.app.currentVersion,
                newVersion: item.latestVersion,
                releaseUrl: item.releaseUrl,
                read: false,
                createdAt: serverTimestamp(),
              });
            } catch (error) {
              handleFirestoreError(error, OperationType.CREATE, `${alertPath}/${alertId}`);
            }
          }
        } else {
          setTrackedApps(updatedLocalApps);
          if (newlyFoundAlerts.length > 0) {
            const newAlertItems: UpdateAlert[] = newlyFoundAlerts.map((item) => ({
              id: sanitizeFirestoreId(`${item.app.id}_${item.latestVersion}_${Date.now()}`),
              ownerId: 'local',
              appId: item.app.id,
              appName: item.app.name,
              packageName: item.app.packageName,
              oldVersion: item.app.currentVersion,
              newVersion: item.latestVersion,
              releaseUrl: item.releaseUrl,
              read: false,
              createdAtText: new Date().toLocaleString('pt-BR'),
            }));
            setAlerts((prev) => [...newAlertItems, ...prev].slice(0, 40));
          }
        }

        // Trigger real device notification for newly detected updates
        if (profile.notificationsEnabled) {
          for (const item of newlyFoundAlerts) {
            if (item.app.notifyEnabled) {
              await sendDeviceNotification({
                title: `Atualização para ${item.app.name}`,
                body: `Versão ${item.latestVersion} disponível no APKMirror (instalada: ${item.app.currentVersion}).`,
                url: item.releaseUrl,
                tag: `apkmirror-${item.app.packageName}`,
              });
            }
          }
        }

        setCheckMessage(
          updatesCount > 0
            ? `${updatesCount} atualização(ões) encontrada(s) no APKMirror.`
            : 'Varredura concluída. Nenhuma versão mais recente detectada no momento.',
        );
      } catch (err) {
        setCheckMessage(
          err instanceof Error ? err.message : 'Não foi possível concluir a verificação.',
        );
      } finally {
        setCheckingUpdates(false);
      }
    },
    [profile.notificationsEnabled, user],
  );

  // Automatic periodic check timer
  useEffect(() => {
    const minutes = Math.max(1, profile.checkIntervalMinutes || 15);
    const timer = setInterval(() => {
      if (navigator.onLine && appsRef.current.length > 0) {
        void checkUpdatesNow(false);
      }
    }, minutes * 60_000);
    return () => clearInterval(timer);
  }, [profile.checkIntervalMinutes, checkUpdatesNow]);

  const handleSignIn = async () => {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Erro ao entrar com Google.');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setTrackedApps(buildStarterApps('local'));
    setAlerts([]);
  };

  const handleEnableNotifications = async () => {
    const perm = await requestDeviceNotificationPermission();
    setNotifPermission(perm);
    if (perm === 'granted') {
      await sendDeviceNotification({
        title: 'TabMirror ativado neste dispositivo',
        body: 'Você receberá alertas aqui sempre que sair uma atualização no APKMirror.',
        tag: 'tabmirror-welcome',
      });
    }
  };

  const handleTestNotification = async () => {
    if (notifPermission !== 'granted') {
      await handleEnableNotifications();
      return;
    }
    await sendDeviceNotification({
      title: 'Teste de Notificação · TabMirror',
      body: 'As notificações de atualização do APKMirror estão funcionando neste tablet.',
      tag: 'tabmirror-test',
    });
  };

  const handleAddApps = async (items: NewAppPayload[]) => {
    const ownerId = user?.uid || 'local';
    if (user) {
      const basePath = `users/${user.uid}/trackedApps`;
      for (const item of items) {
        const appId = sanitizeFirestoreId(item.packageName);
        try {
          await setDoc(doc(db, basePath, appId), {
            ownerId,
            name: item.name.slice(0, 100),
            packageName: item.packageName.slice(0, 160),
            developer: item.developer.slice(0, 100),
            currentVersion: item.currentVersion.slice(0, 60),
            latestKnownVersion: '',
            latestReleaseUrl: '',
            latestPubDate: '',
            apkmirrorSlug: item.apkmirrorSlug.slice(0, 200),
            iconUrl: '',
            hasUpdate: false,
            notifyEnabled: true,
            lastCheckedAt: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `${basePath}/${appId}`);
        }
      }
    } else {
      const additions: TrackedApp[] = items.map((item) => ({
        id: sanitizeFirestoreId(item.packageName),
        ownerId: 'local',
        name: item.name,
        packageName: item.packageName,
        developer: item.developer,
        currentVersion: item.currentVersion,
        latestKnownVersion: '',
        latestReleaseUrl: '',
        latestPubDate: '',
        apkmirrorSlug: item.apkmirrorSlug,
        iconUrl: '',
        hasUpdate: false,
        notifyEnabled: true,
        lastCheckedAt: '',
      }));
      setTrackedApps((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const filtered = additions.filter((a) => !existingIds.has(a.id));
        return [...filtered, ...prev];
      });
    }
  };

  const handleMonitorFromFeed = async (release: ApkMirrorRelease) => {
    const pkg =
      release.packageName ||
      `apkmirror.${release.slug.replace(/[^a-z0-9]+/gi, '.').replace(/^\.+|\.+$/g, '')}`;
    await handleAddApps([
      {
        name: release.appName || release.title,
        packageName: pkg,
        developer: release.developer || 'APKMirror',
        currentVersion: '0.0.1',
        apkmirrorSlug: release.slug,
      },
    ]);
    setActiveTab('apps');
  };

  const handleMarkUpdated = async (app: TrackedApp) => {
    const nextVersion = app.latestKnownVersion || app.currentVersion;
    if (user) {
      const path = `users/${user.uid}/trackedApps`;
      try {
        await updateDoc(doc(db, path, app.id), {
          currentVersion: nextVersion,
          hasUpdate: false,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `${path}/${app.id}`);
      }
    } else {
      setTrackedApps((prev) =>
        prev.map((item) =>
          item.id === app.id
            ? { ...item, currentVersion: nextVersion, hasUpdate: false }
            : item,
        ),
      );
    }
  };

  const handleToggleNotify = async (app: TrackedApp) => {
    const nextVal = !app.notifyEnabled;
    if (user) {
      const path = `users/${user.uid}/trackedApps`;
      try {
        await updateDoc(doc(db, path, app.id), {
          notifyEnabled: nextVal,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `${path}/${app.id}`);
      }
    } else {
      setTrackedApps((prev) =>
        prev.map((item) =>
          item.id === app.id ? { ...item, notifyEnabled: nextVal } : item,
        ),
      );
    }
  };

  const handleDeleteApp = async (app: TrackedApp) => {
    if (user) {
      const path = `users/${user.uid}/trackedApps`;
      try {
        await deleteDoc(doc(db, path, app.id));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `${path}/${app.id}`);
      }
    } else {
      setTrackedApps((prev) => prev.filter((item) => item.id !== app.id));
    }
  };

  const handleMarkAlertRead = async (alert: UpdateAlert) => {
    if (user) {
      const path = `users/${user.uid}/notifications`;
      try {
        await updateDoc(doc(db, path, alert.id), { read: true });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `${path}/${alert.id}`);
      }
    } else {
      setAlerts((prev) =>
        prev.map((item) => (item.id === alert.id ? { ...item, read: true } : item)),
      );
    }
  };

  const handleSaveProfile = async (updated: TabletProfile) => {
    if (user) {
      const path = `users/${user.uid}`;
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          deviceName: updated.deviceName.slice(0, 80),
          androidVersion: updated.androidVersion.slice(0, 20),
          architecture: updated.architecture,
          dpi: updated.dpi.slice(0, 24),
          checkIntervalMinutes: updated.checkIntervalMinutes,
          notificationsEnabled: updated.notificationsEnabled,
          updatedAt: serverTimestamp(),
        });
        setProfile({ ...updated, ownerId: user.uid });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    } else {
      setProfile(updated);
    }
  };

  const existingPackageSet = useMemo(
    () => new Set(trackedApps.map((a) => a.packageName.toLowerCase())),
    [trackedApps],
  );

  const updatesAvailableCount = useMemo(
    () => trackedApps.filter((a) => a.hasUpdate).length,
    [trackedApps],
  );

  const unreadAlertsCount = useMemo(
    () => alerts.filter((a) => !a.read).length,
    [alerts],
  );

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return trackedApps.filter((app) => {
      if (statusFilter === 'updates' && !app.hasUpdate) return false;
      if (statusFilter === 'uptodate' && app.hasUpdate) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.packageName.toLowerCase().includes(q) ||
        app.developer.toLowerCase().includes(q)
      );
    });
  }, [trackedApps, searchQuery, statusFilter]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-24 md:pb-12">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('apps')}
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-white font-display whitespace-nowrap shrink-0"
          >
            TabMirror
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('apps')}
              className={`min-h-[44px] whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'apps'
                  ? 'text-slate-900 dark:text-white underline underline-offset-8 decoration-2 decoration-sky-600'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Meus Apps
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('feed')}
              className={`min-h-[44px] whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'feed'
                  ? 'text-slate-900 dark:text-white underline underline-offset-8 decoration-2 decoration-sky-600'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Feed APKMirror
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('alerts')}
              className={`min-h-[44px] whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'alerts'
                  ? 'text-slate-900 dark:text-white underline underline-offset-8 decoration-2 decoration-sky-600'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Notificações{unreadAlertsCount > 0 ? ` (${unreadAlertsCount})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('apk')}
              className={`min-h-[44px] whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'apk'
                  ? 'text-slate-900 dark:text-white underline underline-offset-8 decoration-2 decoration-sky-600'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              APK Android
            </button>
          </nav>

          <button
            type="button"
            disabled={checkingUpdates}
            onClick={() => void checkUpdatesNow(true)}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-slate-900 dark:bg-sky-500 px-4 py-2 text-sm font-medium text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-60 transition-opacity whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${checkingUpdates ? 'animate-spin' : ''}`} />
            {checkingUpdates ? 'Verificando...' : 'Verificar Agora'}
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Workspace Toolbar: Device context + Notification permission + PWA Install + Google Sync */}
        <section className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              Monitor de Atualizações do Tablet
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-mono">
              {profile.deviceName} · Android {profile.androidVersion} · {profile.architecture} ·{' '}
              {profile.dpi}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {notifPermission !== 'granted' ? (
              <button
                type="button"
                onClick={() => void handleEnableNotifications()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2 text-sm font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/70 transition-colors whitespace-nowrap shrink-0"
              >
                <BellRing className="w-4 h-4" />
                Ativar Alertas no Dispositivo
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleTestNotification()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Bell className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Testar Notificação
              </button>
            )}

            <PWAInstallButton />

            {user ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="w-4 h-4" />
                Sair ({user.displayName?.split(' ')[0] || 'Conta'})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-4 h-4" />
                Sincronizar na Nuvem
              </button>
            )}
          </div>
        </section>

        {authError && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {authError}
          </div>
        )}

        {checkMessage && (
          <div className="flex items-center justify-between gap-4 px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-700 dark:text-slate-200">
            <span>{checkMessage}</span>
            <button
              type="button"
              onClick={() => setCheckMessage('')}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              Fechar
            </button>
          </div>
        )}

        {/* 4-column KPI strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Apps Monitorados</p>
            <p className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-1">
              {trackedApps.length}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Atualizações Disponíveis</p>
            <p
              className={`text-2xl font-bold tabular-nums mt-1 ${
                updatesAvailableCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {updatesAvailableCount}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Última Varredura</p>
            <p className="text-2xl font-bold tabular-nums font-mono text-slate-900 dark:text-white mt-1">
              {lastCheckTime || '—'}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Alertas Não Lidos</p>
            <p className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-1">
              {unreadAlertsCount}
            </p>
          </div>
        </section>

        {/* Tab 1: Tracked Tablet Apps */}
        {activeTab === 'apps' && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 sm:w-72">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar app ou pacote..."
                    className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className={`min-h-[36px] px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === 'all'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('updates')}
                    className={`min-h-[36px] px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === 'updates'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Com Atualização
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('uptodate')}
                    className={`min-h-[36px] px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === 'uptodate'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Atualizados
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('apk')}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Smartphone className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  Quer em APK Nativo?
                </button>
                <button
                  type="button"
                  onClick={() => setAddModalOpen(true)}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-slate-900 dark:bg-sky-500 px-4 py-2 text-sm font-medium text-white dark:text-slate-950 hover:opacity-90 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  Adicionar Apps
                </button>
              </div>
            </div>

            {filteredApps.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
                <p className="text-base font-semibold text-slate-900 dark:text-white">
                  Nenhum aplicativo corresponde ao filtro
                </p>
                <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Adicione aplicativos do catálogo do tablet ou importe a saída de pacotes do seu
                  Android para monitorar lançamentos no APKMirror.
                </p>
                <button
                  type="button"
                  onClick={() => setAddModalOpen(true)}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-slate-900 dark:bg-sky-500 px-5 py-2.5 text-sm font-medium text-white dark:text-slate-950"
                >
                  <Plus className="w-4 h-4" />
                  Adicionar Aplicativo
                </button>
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
                {filteredApps.map((app) => {
                  const searchFallbackUrl = `https://www.apkmirror.com/?post_type=app_release&searchtype=apk&s=${encodeURIComponent(
                    app.name,
                  )}`;
                  const targetUrl = app.latestReleaseUrl || searchFallbackUrl;

                  return (
                    <div
                      key={app.id}
                      className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-4 sm:px-6 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="flex items-start sm:items-center gap-4 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 overflow-hidden">
                          {app.iconUrl ? (
                            <img
                              src={app.iconUrl}
                              alt={`Ícone do ${app.name}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-sm font-bold text-slate-600 dark:text-slate-300">
                              {app.name.slice(0, 2).toUpperCase()}
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                              {app.name}
                            </h3>
                            <span className="text-xs text-slate-400" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {app.developer}
                            </span>
                          </div>
                          <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                            {app.packageName} · Instalada {app.currentVersion}
                            {app.latestKnownVersion
                              ? ` · APKMirror ${app.latestKnownVersion}`
                              : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 shrink-0">
                        <div className="flex items-center gap-1.5 text-xs font-medium">
                          {app.hasUpdate ? (
                            <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                              <AlertCircle className="w-4 h-4 shrink-0" />
                              Atualização disponível ({app.latestKnownVersion})
                            </span>
                          ) : app.latestKnownVersion ? (
                            <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              Atualizado
                            </span>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400">
                              {app.lastCheckedAt
                                ? `Verificado às ${app.lastCheckedAt}`
                                : 'Aguardando varredura'}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {app.hasUpdate && (
                            <button
                              type="button"
                              onClick={() => void handleMarkUpdated(app)}
                              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                              title="Marcar versão como instalada no tablet"
                            >
                              <PackageCheck className="w-4 h-4 text-emerald-600" />
                              Já atualizei
                            </button>
                          )}

                          <a
                            href={targetUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                              app.hasUpdate
                                ? 'bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 hover:opacity-90'
                                : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            {app.hasUpdate ? 'Baixar APK' : 'APKMirror'}
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>

                          <button
                            type="button"
                            onClick={() => void handleToggleNotify(app)}
                            aria-label={
                              app.notifyEnabled ? 'Silenciar notificações' : 'Ativar notificações'
                            }
                            title={
                              app.notifyEnabled ? 'Notificações ativas' : 'Notificações pausadas'
                            }
                            className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border transition-colors ${
                              app.notifyEnabled
                                ? 'border-slate-200 dark:border-slate-700 text-sky-600 dark:text-sky-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                                : 'border-slate-200 dark:border-slate-800 text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            <Bell className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDeleteApp(app)}
                            aria-label={`Remover ${app.name}`}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-red-600 hover:border-red-200 dark:hover:border-red-900 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Tab 2: Live APKMirror Feed */}
        {activeTab === 'feed' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                  Lançamentos Recentes no APKMirror
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Feed RSS em tempo real direto de apkmirror.com
                  {feedFetchedAt
                    ? ` · Atualizado às ${new Date(feedFetchedAt).toLocaleTimeString('pt-BR')}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={feedLoading}
                onClick={() => void loadFeed(true)}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`w-4 h-4 ${feedLoading ? 'animate-spin' : ''}`} />
                Atualizar Feed
              </button>
            </div>

            {feedError && (
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200">
                {feedError}
              </div>
            )}

            {feedLoading && feedItems.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
                {[1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className="p-5 flex items-center justify-between gap-4">
                    <div className="space-y-2 flex-1">
                      <div className="h-4 w-48 bg-slate-200 dark:bg-slate-800 rounded" />
                      <div className="h-3 w-72 bg-slate-100 dark:bg-slate-800/60 rounded" />
                    </div>
                    <div className="h-10 w-28 bg-slate-100 dark:bg-slate-800 rounded-xl" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
                {feedItems.map((item) => {
                  const alreadyTracked =
                    (item.packageName &&
                      existingPackageSet.has(item.packageName.toLowerCase())) ||
                    trackedApps.some(
                      (a) =>
                        a.apkmirrorSlug &&
                        item.slug &&
                        a.apkmirrorSlug.toLowerCase() === item.slug.toLowerCase(),
                    );

                  return (
                    <div
                      key={item.releaseUrl}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:px-6"
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 overflow-hidden">
                          {item.iconUrl ? (
                            <img
                              src={item.iconUrl}
                              alt={`Ícone do ${item.appName}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-xs font-bold text-slate-500">APK</span>
                          )}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                            {item.appName}{' '}
                            <span className="font-mono text-xs text-sky-700 dark:text-sky-400">
                              {item.version}
                            </span>
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {item.developer || 'APKMirror'} ·{' '}
                            {item.pubDate
                              ? new Date(item.pubDate).toLocaleString('pt-BR')
                              : 'Recente'}
                            {item.packageName ? ` · ${item.packageName}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={alreadyTracked}
                          onClick={() => void handleMonitorFromFeed(item)}
                          className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                            alreadyTracked
                              ? 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                              : 'border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {alreadyTracked ? 'Monitorado' : 'Monitorar no Tablet'}
                        </button>
                        <a
                          href={item.releaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 text-xs font-medium hover:opacity-90 whitespace-nowrap"
                        >
                          Ver APK
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Tab 3: Notification Alerts History */}
        {activeTab === 'alerts' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                  Histórico de Notificações do Dispositivo
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Permissão atual no navegador:{' '}
                  <span className="font-mono font-medium">
                    {notifPermission === 'granted'
                      ? 'Permitida'
                      : notifPermission === 'denied'
                        ? 'Bloqueada nas configurações do navegador'
                        : notifPermission === 'unsupported'
                          ? 'Não suportada neste navegador'
                          : 'Aguardando autorização'}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleTestNotification()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-slate-900 dark:bg-sky-500 px-4 py-2 text-sm font-medium text-white dark:text-slate-950 hover:opacity-90"
              >
                <BellRing className="w-4 h-4" />
                Disparar Notificação de Teste
              </button>
            </div>

            {alerts.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-2">
                <p className="text-base font-semibold text-slate-900 dark:text-white">
                  Nenhum alerta registrado ainda
                </p>
                <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Sempre que uma verificação encontrar uma versão mais nova no APKMirror para um app
                  do seu tablet, enviaremos uma notificação para o dispositivo e registraremos aqui.
                </p>
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
                {alerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:px-6"
                  >
                    <div className="space-y-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {alert.appName}{' '}
                        <span className="font-mono text-xs text-amber-600 dark:text-amber-400">
                          {alert.oldVersion} → {alert.newVersion}
                        </span>
                      </p>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                        {alert.packageName} · {alert.createdAtText}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!alert.read && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAlertRead(alert)}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Marcar como lida
                        </button>
                      )}
                      {alert.releaseUrl && (
                        <a
                          href={alert.releaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 text-xs font-medium"
                        >
                          Baixar APK
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tab 4: Native Android APK Studio & Tablet Hardware Profile */}
        {activeTab === 'apk' && (
          <NativeApkStudio
            profile={profile}
            detectedScreen={detected.screenInfo}
            darkMode={darkMode}
            onToggleDarkMode={() => setDarkMode((prev) => !prev)}
            onSaveProfile={handleSaveProfile}
          />
        )}
      </main>

      {/* Mobile / Portrait Tablet Bottom Tab Bar (Thumb Zone, <= 15% height) */}
      <nav
        aria-label="Navegação principal"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-4 h-16">
          <button
            type="button"
            onClick={() => setActiveTab('apps')}
            className={`flex flex-col items-center justify-center min-h-[44px] text-[11px] font-medium ${
              activeTab === 'apps'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <PackageCheck className="w-5 h-5 mb-0.5" />
            <span>Apps</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('feed')}
            className={`flex flex-col items-center justify-center min-h-[44px] text-[11px] font-medium ${
              activeTab === 'feed'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <RefreshCw className="w-5 h-5 mb-0.5" />
            <span>Feed</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('alerts')}
            className={`flex flex-col items-center justify-center min-h-[44px] text-[11px] font-medium ${
              activeTab === 'alerts'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Bell className="w-5 h-5 mb-0.5" />
            <span>Alertas{unreadAlertsCount > 0 ? ` (${unreadAlertsCount})` : ''}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('apk')}
            className={`flex flex-col items-center justify-center min-h-[44px] text-[11px] font-medium ${
              activeTab === 'apk'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Smartphone className="w-5 h-5 mb-0.5" />
            <span>APK</span>
          </button>
        </div>
      </nav>

      <OfflineIndicator />

      <AddAppModal
        open={addModalOpen}
        existingPackages={existingPackageSet}
        onClose={() => setAddModalOpen(false)}
        onAddApps={handleAddApps}
      />
    </div>
  );
}
