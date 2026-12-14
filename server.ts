import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkTrackedAppsAgainstApkMirror,
  getGlobalApkMirrorFeed,
  type TrackedAppInput,
} from './server/apkmirror.ts';
import {
  buildAndroidProjectZip,
  buildSingleFileGithubWorkflow,
  getAndroidProjectFiles,
} from './server/androidProjectGenerator.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'tabmirror-api' });
  });

  app.get('/api/apkmirror/feed', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const feed = await getGlobalApkMirrorFeed(force);
      res.json({
        ok: true,
        fetchedAt: new Date(feed.fetchedAt).toISOString(),
        blocked: feed.blocked,
        items: feed.items,
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Erro ao consultar feed do APKMirror',
      });
    }
  });

  app.post('/api/apkmirror/check', async (req, res) => {
    try {
      const body = req.body as { apps?: TrackedAppInput[]; force?: boolean };
      if (!Array.isArray(body?.apps)) {
        res.status(400).json({ ok: false, error: 'Lista de aplicativos inválida.' });
        return;
      }

      const sanitizedApps = body.apps.slice(0, 60).map((item) => ({
        id: String(item.id || ''),
        name: String(item.name || '').slice(0, 100),
        packageName: String(item.packageName || '').slice(0, 160),
        developer: String(item.developer || '').slice(0, 100),
        currentVersion: String(item.currentVersion || '0').slice(0, 60),
        apkmirrorSlug: item.apkmirrorSlug ? String(item.apkmirrorSlug).slice(0, 200) : undefined,
      }));

      const report = await checkTrackedAppsAgainstApkMirror(sanitizedApps, Boolean(body.force));
      res.json({ ok: true, ...report });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Erro ao verificar atualizações',
      });
    }
  });

  app.get('/api/android-project/files', (_req, res) => {
    res.json({ ok: true, files: getAndroidProjectFiles() });
  });

  app.get('/api/android-project/single-workflow', (_req, res) => {
    res.type('text/yaml; charset=utf-8').send(buildSingleFileGithubWorkflow());
  });

  app.get('/api/android-project/download', (_req, res) => {
    const zipBuffer = buildAndroidProjectZip();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="TabMirror-Android-APK.zip"');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(zipBuffer);
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`TabMirror server running on port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
