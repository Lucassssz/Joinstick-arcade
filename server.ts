import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { RoomManager } from './server/roomManager.ts';
import { hostAuth, type GuestPassMode } from './server/hostAuth.ts';
import {
  getOrGenerateDemoClipAsync,
  getOrGenerateDemoSnapshotAsync,
  getOrGenerateRuleClipsAsync,
} from './server/demoSnapshot.ts';
import type { GameId } from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  await hostAuth.init();

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.set('trust proxy', 1);
  app.use(express.json());

  const roomManager = new RoomManager();

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, service: 'cloostick-arcade' });
  });

  const extractBearer = (req: express.Request): string | null => {
    const auth = req.headers.authorization;
    if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
      return auth.slice(7).trim();
    }
    return null;
  };

  const getClientKey = (req: express.Request): string => {
    return req.ip || req.socket.remoteAddress || 'unknown';
  };

  app.get('/api/host-auth/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      masterConfigured: hostAuth.isMasterConfigured(),
      usingEnvPin: hostAuth.isUsingEnvPin(),
      publicAccessOpen: hostAuth.isPublicAccessOpen(),
      lastLockedAt: hostAuth.getLastLockedAt(),
    });
  });

  app.post('/api/host-auth/claim-pin', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = hostAuth.claimInitialMasterPin('', getClientKey(req));
    res.status(result.status).json({ error: result.error });
  });

  app.post('/api/host-auth/verify', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const requireMaster = req.body?.requireMaster === true;
    const rawUserAgent = req.headers['user-agent'];
    const userAgent = typeof rawUserAgent === 'string' ? rawUserAgent : undefined;
    const result = hostAuth.verifyCode(code, getClientKey(req), { requireMaster, userAgent });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/host-auth/logout', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    hostAuth.revokeSessionToken(extractBearer(req));
    res.json({ ok: true });
  });

  app.post('/api/host-auth/change-pin', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const newPin = typeof req.body?.pin === 'string' ? req.body.pin : '';
    const result = await hostAuth.changeMasterPin(extractBearer(req), newPin);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/host-auth/passes', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = hostAuth.listGuestPasses(extractBearer(req));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/host-auth/passes', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const mode: GuestPassMode = req.body?.mode === 'timed' ? 'timed' : 'single-use';
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const hours = typeof req.body?.hours === 'number' ? req.body.hours : undefined;
    const result = await hostAuth.createGuestPass(extractBearer(req), { label, mode, hours });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  app.delete('/api/host-auth/passes/:id', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await hostAuth.revokeGuestPass(extractBearer(req), req.params.id);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/host-auth/public-access', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (typeof req.body?.open !== 'boolean') {
      res.status(400).json({ error: 'Invalid open flag. Expected boolean.' });
      return;
    }
    const result = await hostAuth.setPublicAccess(extractBearer(req), req.body.open);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.get('/api/host-auth/platform-config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = hostAuth.getPlatformConfig();
    res.json({
      disabledGameIds: config.disabledGameIds,
      featuredGameIds: config.featuredGameIds,
      defaults: config.defaults,
      maintenance: config.maintenance,
    });
  });

  app.put('/api/host-auth/games', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await hostAuth.updateGameLibrary(extractBearer(req), {
      disabledGameIds: req.body?.disabledGameIds,
      featuredGameIds: req.body?.featuredGameIds,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.config);
  });

  app.put('/api/host-auth/defaults', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await hostAuth.updatePlatformDefaults(extractBearer(req), {
      botDifficulty: req.body?.botDifficulty,
      roomMode: req.body?.roomMode,
      mutatorsAllowed: req.body?.mutatorsAllowed,
      frenzyAllowed: req.body?.frenzyAllowed,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.put('/api/host-auth/maintenance', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await hostAuth.updateMaintenance(extractBearer(req), {
      enabled: req.body?.enabled,
      messageEn: req.body?.messageEn,
      messageZh: req.body?.messageZh,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.get('/api/host-auth/stats', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = hostAuth.getPlatformStats(extractBearer(req));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.stats);
  });

  app.get('/api/host-auth/sessions', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = hostAuth.listOwnerSessions(extractBearer(req));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ sessions: result.sessions });
  });

  app.delete('/api/host-auth/sessions', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await hostAuth.revokeAllOwnerSessions(extractBearer(req));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.delete('/api/host-auth/sessions/:jti', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await hostAuth.revokeOwnerSession(extractBearer(req), req.params.jti);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.get('/api/host-auth/audit', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = hostAuth.getAuditLog(extractBearer(req));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      entries: result.entries,
      failedAttempts24h: result.failedAttempts24h,
    });
  });

  app.get('/api/owner/rooms', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = hostAuth.verifyOwnerAdminToken(extractBearer(req));
    if (!session) {
      res.status(403).json({ error: 'Master authorization required.' });
      return;
    }
    res.json(roomManager.getOwnerDashboardSnapshot());
  });

  app.post('/api/owner/rooms/:code/force-end', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = hostAuth.verifyOwnerAdminToken(extractBearer(req));
    if (!session) {
      res.status(403).json({ error: 'Master authorization required.' });
      return;
    }
    const rawCode = typeof req.params.code === 'string' ? req.params.code.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{4,8}$/.test(rawCode)) {
      res.status(400).json({ error: 'Invalid room code.' });
      return;
    }
    const result = roomManager.forceEndMatchByOwner(rawCode);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    hostAuth.recordOwnerAudit(
      'force-end-match',
      `Force-ended match in room ${result.code} (${result.gameName} → ${result.nextStatus})`,
      `强制结束了房间 ${result.code} 的对局（${result.gameName} → ${result.nextStatus === 'RESULTS' ? '结算' : '大厅'}）`
    );
    res.json(result);
  });

  app.post('/api/owner/rooms/:code/transfer-host', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = hostAuth.verifyOwnerAdminToken(extractBearer(req));
    if (!session) {
      res.status(403).json({ error: 'Master authorization required.' });
      return;
    }
    const rawCode = typeof req.params.code === 'string' ? req.params.code.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{4,8}$/.test(rawCode)) {
      res.status(400).json({ error: 'Invalid room code.' });
      return;
    }
    const playerId = typeof req.body?.playerId === 'string' ? req.body.playerId.trim() : '';
    if (!playerId || playerId.length > 128) {
      res.status(400).json({ error: 'Invalid target player ID.' });
      return;
    }
    const result = roomManager.transferHostByOwner(rawCode, playerId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    hostAuth.recordOwnerAudit(
      'host-transferred',
      `Transferred host in room ${result.code} to ${result.toPlayerName}`,
      `已将房间 ${result.code} 的房主移交给 ${result.toPlayerName}`
    );
    res.json(result);
  });

  app.delete('/api/owner/rooms/:code', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = hostAuth.verifyOwnerAdminToken(extractBearer(req));
    if (!session) {
      res.status(403).json({ error: 'Master authorization required.' });
      return;
    }
    const rawCode = typeof req.params.code === 'string' ? req.params.code.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{4,8}$/.test(rawCode)) {
      res.status(400).json({ error: 'Invalid room code.' });
      return;
    }
    const closed = roomManager.closeRoomByOwner(rawCode);
    if (!closed) {
      res.status(404).json({ error: 'Active room not found.' });
      return;
    }
    hostAuth.recordOwnerAudit(
      'room-closed',
      `Closed room ${rawCode}`,
      `手动关闭了房间 ${rawCode}`
    );
    res.json({ ok: true, code: rawCode });
  });

  app.get('/api/demo-snapshot/:gameId', async (req, res) => {
    const gameId = req.params.gameId as GameId;
    try {
      const snapshot = await getOrGenerateDemoSnapshotAsync(gameId);
      if (!snapshot) {
        res.status(404).json({ error: 'Unknown gameId' });
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      res.json(snapshot);
    } catch (err) {
      console.error(`[demo-snapshot] Failed for ${gameId}:`, err);
      res.status(500).json({ error: 'Failed to generate demo snapshot' });
    }
  });

  app.get('/api/demo-clip/:gameId', async (req, res) => {
    const gameId = req.params.gameId as GameId;
    try {
      const clip = await getOrGenerateDemoClipAsync(gameId);
      if (!clip) {
        res.status(404).json({ error: 'Unknown gameId' });
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      res.json(clip);
    } catch (err) {
      console.error(`[demo-clip] Failed for ${gameId}:`, err);
      res.status(500).json({ error: 'Failed to generate demo clip' });
    }
  });

  app.get('/api/rule-clips/:gameId', async (req, res) => {
    const gameId = req.params.gameId as GameId;
    try {
      const ruleClips = await getOrGenerateRuleClipsAsync(gameId);
      if (!ruleClips) {
        res.status(404).json({ error: 'Unknown gameId' });
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      res.json(ruleClips);
    } catch (err) {
      console.error(`[rule-clips] Failed for ${gameId}:`, err);
      res.status(500).json({ error: 'Failed to generate rule clips' });
    }
  });

  app.get('/api/rooms/:code', (req, res) => {
    const summary = roomManager.getRoomSummary(req.params.code);
    if (!summary) {
      res.status(404).json({ exists: false, message: 'Room not found' });
      return;
    }
    res.json(summary);
  });

  const server = http.createServer(app);
  server.requestTimeout = 0;
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.on('connection', (socket) => {
    socket.setKeepAlive(true, 15_000);
    socket.setNoDelay(true);
  });

  // Attach authoritative WebSocket server on /ws alongside HTTP
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 2 * 1024 * 1024,
  });
  wss.on('error', (err) => {
    console.error('[ws] WebSocketServer error:', err);
  });
  wss.on('connection', (ws) => {
    roomManager.handleConnection(ws);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        maxAge: '365d',
        immutable: true,
        fallthrough: false,
      })
    );
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Cloostick Arcade server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    wss.close();
    void Promise.race([
      hostAuth.flushPendingPersist().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]).finally(() => {
      server.close(() => process.exit(0));
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
