import { useEffect, useState } from 'react';
import type { GameId, RoomMode, RoomStatus } from '../shared/types';

export type HostAuthRole = 'master' | 'guest';
export type GuestPassMode = 'single-use' | 'timed';
export type HostSessionScope = 'owner-admin' | 'room-host';

export interface HostAuthSession {
  token: string;
  role: HostAuthRole;
  scope?: HostSessionScope;
  issuedAt: number;
  expiresAt: number;
  passLabel?: string;
  singleUse?: boolean;
}

export interface HostAuthStatus {
  masterConfigured: boolean;
  usingEnvPin: boolean;
  publicAccessOpen: boolean;
  lastLockedAt: number;
}

export interface GuestPassSummary {
  id: string;
  label: string;
  codeHint: string;
  mode: GuestPassMode;
  durationHours: number;
  usesRemaining: number | null;
  createdAt: number;
  expiresAt: number;
  revoked: boolean;
  usedAt: number | null;
}

export interface RoomActivityEvent {
  id: string;
  roomCode: string;
  timestamp: number;
  kind:
    | 'room-created'
    | 'player-joined'
    | 'player-left'
    | 'lobby'
    | 'game-selected'
    | 'match-started'
    | 'match-finished'
    | 'room-closed';
  summaryEn: string;
  summaryZh: string;
}

export interface OwnerRoomPlayerSummary {
  id: string;
  name: string;
  colorHex: string;
  isBot: boolean;
  connected: boolean;
  ready: boolean;
  isHost: boolean;
  score: number;
}

export interface OwnerActiveRoomSummary {
  code: string;
  roomMode: RoomMode;
  status: RoomStatus;
  selectedGameId: GameId;
  createdAt: number;
  lastActivityAt: number;
  matchElapsedSec: number;
  hostConnected: boolean;
  playerCount: number;
  humanCount: number;
  connectedHumanCount: number;
  botCount: number;
  players: OwnerRoomPlayerSummary[];
  activity: RoomActivityEvent[];
}

export interface OwnerRoomsDashboard {
  rooms: OwnerActiveRoomSummary[];
  recentActivity: RoomActivityEvent[];
  serverTime: number;
}

export type PlatformDefaultBotDifficulty = 'chill' | 'spicy';
export type PlatformDefaultRoomMode = 'pocket' | 'tv' | null;

export interface PlatformDefaults {
  botDifficulty: PlatformDefaultBotDifficulty;
  roomMode: PlatformDefaultRoomMode;
  mutatorsAllowed: boolean;
  frenzyAllowed: boolean;
}

export interface MaintenanceConfig {
  enabled: boolean;
  messageEn: string;
  messageZh: string;
}

export interface GameInsightStats {
  started: number;
  finished: number;
}

export interface PlatformStatsTopGame {
  gameId: GameId;
  started: number;
  finished: number;
  completionRate: number;
}

export interface PlatformStatsZeroFinishGame {
  gameId: GameId;
  started: number;
  finished: 0;
}

export interface PlatformStatsDashboard {
  totalToday: number;
  totalLast7Days: number;
  dailyTotals: Record<string, number>;
  byGame: Record<string, GameInsightStats>;
  topGames: PlatformStatsTopGame[];
  zeroFinishGames: PlatformStatsZeroFinishGame[];
}

export interface OwnerSessionSummary {
  jti: string;
  issuedAt: number;
  expiresAt: number;
  scope: 'owner-admin';
  userAgentSummary: string;
  isCurrent: boolean;
}

export interface PlatformConfig {
  disabledGameIds: GameId[];
  featuredGameIds: GameId[];
  defaults: PlatformDefaults;
  maintenance: MaintenanceConfig;
}

export type OwnerAuditKind =
  | 'pin-changed'
  | 'pin-verify-failed'
  | 'platform-locked'
  | 'platform-unlocked'
  | 'pass-minted'
  | 'pass-revoked'
  | 'room-closed'
  | 'game-library-changed'
  | 'defaults-changed'
  | 'force-end-match'
  | 'host-transferred'
  | 'session-revoked'
  | 'sessions-revoked-all'
  | 'maintenance-on'
  | 'maintenance-off';

export interface OwnerAuditEntry {
  id: string;
  timestamp: number;
  kind: OwnerAuditKind;
  detailEn: string;
  detailZh: string;
}

export interface OwnerAuditResponse {
  entries: OwnerAuditEntry[];
  failedAttempts24h: number;
}

// Held strictly in JS/React memory (never written to localStorage/sessionStorage).
// Separated so opening Owner Settings does not leave a device bypassing a locked platform.
let currentRoomSession: HostAuthSession | null = null;
let currentOwnerAdminSession: HostAuthSession | null = null;
let currentPublicAccessOpen = false;
let currentLastLockedAt = 0;
const DEFAULT_MAINTENANCE: MaintenanceConfig = {
  enabled: false,
  messageEn: 'Back soon — updating the arcade.',
  messageZh: '马上回来 — 正在更新游戏。',
};

let currentPlatformConfig: PlatformConfig = {
  disabledGameIds: [],
  featuredGameIds: [],
  defaults: {
    botDifficulty: 'chill',
    roomMode: null,
    mutatorsAllowed: true,
    frenzyAllowed: true,
  },
  maintenance: { ...DEFAULT_MAINTENANCE },
};
let platformConfigLoaded = false;
const listeners = new Set<() => void>();
const platformConfigListeners = new Set<() => void>();

let statusSubscribersCount = 0;
let statusPollIntervalId: number | null = null;
let statusPollTick = 0;
let inFlightStatusPromise: Promise<HostAuthStatus> | null = null;
let inFlightPlatformConfigPromise: Promise<PlatformConfig> | null = null;

function normalizeMaintenanceConfig(raw?: Partial<MaintenanceConfig> | null): MaintenanceConfig {
  return {
    enabled: Boolean(raw?.enabled),
    messageEn:
      typeof raw?.messageEn === 'string' && raw.messageEn.trim()
        ? raw.messageEn.trim()
        : DEFAULT_MAINTENANCE.messageEn,
    messageZh:
      typeof raw?.messageZh === 'string' && raw.messageZh.trim()
        ? raw.messageZh.trim()
        : DEFAULT_MAINTENANCE.messageZh,
  };
}

function notifyListeners() {
  for (const fn of listeners) fn();
}

function notifyPlatformConfigListeners() {
  for (const fn of platformConfigListeners) fn();
}

export function getPlatformConfig(): PlatformConfig {
  return currentPlatformConfig;
}

export function getMaintenanceMessage(maintenance: MaintenanceConfig, lang: 'en' | 'zh'): string {
  if (lang === 'zh') {
    return maintenance.messageZh || maintenance.messageEn || DEFAULT_MAINTENANCE.messageZh;
  }
  return maintenance.messageEn || maintenance.messageZh || DEFAULT_MAINTENANCE.messageEn;
}

export function setPlatformConfigLocally(next: Partial<PlatformConfig>): void {
  const prev = currentPlatformConfig;
  const normalized: PlatformConfig = {
    disabledGameIds: Array.isArray(next.disabledGameIds)
      ? [...next.disabledGameIds]
      : [...prev.disabledGameIds],
    featuredGameIds: Array.isArray(next.featuredGameIds)
      ? [...next.featuredGameIds]
      : [...prev.featuredGameIds],
    defaults: {
      botDifficulty: next.defaults?.botDifficulty === 'spicy' ? 'spicy' : next.defaults?.botDifficulty === 'chill' ? 'chill' : prev.defaults.botDifficulty,
      roomMode:
        next.defaults !== undefined
          ? next.defaults.roomMode === 'pocket' || next.defaults.roomMode === 'tv'
            ? next.defaults.roomMode
            : null
          : prev.defaults.roomMode,
      mutatorsAllowed:
        typeof next.defaults?.mutatorsAllowed === 'boolean'
          ? next.defaults.mutatorsAllowed
          : prev.defaults.mutatorsAllowed,
      frenzyAllowed:
        typeof next.defaults?.frenzyAllowed === 'boolean'
          ? next.defaults.frenzyAllowed
          : prev.defaults.frenzyAllowed,
    },
    maintenance:
      next.maintenance !== undefined
        ? normalizeMaintenanceConfig(next.maintenance)
        : { ...prev.maintenance },
  };
  platformConfigLoaded = true;
  currentPlatformConfig = normalized;
  notifyPlatformConfigListeners();
}

export async function fetchPlatformConfig(): Promise<PlatformConfig> {
  if (inFlightPlatformConfigPromise) {
    return inFlightPlatformConfigPromise;
  }
  inFlightPlatformConfigPromise = (async () => {
    const res = await fetch('/api/host-auth/platform-config', { cache: 'no-store' });
    if (!res.ok) {
      throw new HostAuthApiError('Failed to load platform config', res.status);
    }
    const data = await parseJsonSafe<PlatformConfig>(res);
    const config: PlatformConfig = {
      disabledGameIds: Array.isArray(data.disabledGameIds) ? data.disabledGameIds : [],
      featuredGameIds: Array.isArray(data.featuredGameIds) ? data.featuredGameIds : [],
      defaults: {
        botDifficulty: data.defaults?.botDifficulty === 'spicy' ? 'spicy' : 'chill',
        roomMode:
          data.defaults?.roomMode === 'pocket' || data.defaults?.roomMode === 'tv'
            ? data.defaults.roomMode
            : null,
        mutatorsAllowed:
          typeof data.defaults?.mutatorsAllowed === 'boolean' ? data.defaults.mutatorsAllowed : true,
        frenzyAllowed:
          typeof data.defaults?.frenzyAllowed === 'boolean' ? data.defaults.frenzyAllowed : true,
      },
      maintenance: normalizeMaintenanceConfig(data.maintenance),
    };
    setPlatformConfigLocally(config);
    return config;
  })().finally(() => {
    inFlightPlatformConfigPromise = null;
  });
  return inFlightPlatformConfigPromise;
}

export function usePlatformConfig(): PlatformConfig {
  const [config, setConfig] = useState<PlatformConfig>(() => getPlatformConfig());
  useEffect(() => {
    const sync = () => setConfig(getPlatformConfig());
    platformConfigListeners.add(sync);
    if (!platformConfigLoaded) {
      void fetchPlatformConfig().catch(() => {});
    }
    return () => {
      platformConfigListeners.delete(sync);
    };
  }, []);
  return config;
}

export function getPublicAccessOpen(): boolean {
  return currentPublicAccessOpen;
}

export function setPublicAccessOpenLocally(open: boolean, lastLockedAt?: number): void {
  const next = Boolean(open);
  let changed = false;

  if (typeof lastLockedAt === 'number' && Number.isFinite(lastLockedAt) && lastLockedAt > currentLastLockedAt) {
    currentLastLockedAt = lastLockedAt;
  }

  if (!next) {
    // When platform is locked, invalidate any room session issued prior to the latest lock timestamp
    if (
      currentRoomSession &&
      (currentPublicAccessOpen === true ||
        (currentLastLockedAt > 0 && currentRoomSession.issuedAt < currentLastLockedAt))
    ) {
      currentRoomSession = null;
      changed = true;
    }
  }

  if (currentPublicAccessOpen !== next) {
    currentPublicAccessOpen = next;
    changed = true;
  }

  if (changed) {
    notifyListeners();
  }
}

export function getHostAuthSession(): HostAuthSession | null {
  if (currentRoomSession && Date.now() > currentRoomSession.expiresAt) {
    currentRoomSession = null;
  }
  if (
    currentRoomSession &&
    !currentPublicAccessOpen &&
    currentLastLockedAt > 0 &&
    currentRoomSession.issuedAt < currentLastLockedAt
  ) {
    currentRoomSession = null;
  }
  return currentRoomSession;
}

export function getHostAuthToken(): string | null {
  return getHostAuthSession()?.token ?? null;
}

export function setHostAuthSession(session: HostAuthSession | null): void {
  currentRoomSession = session;
  notifyListeners();
}

export function getOwnerAdminSession(): HostAuthSession | null {
  if (currentOwnerAdminSession && Date.now() > currentOwnerAdminSession.expiresAt) {
    currentOwnerAdminSession = null;
  }
  return currentOwnerAdminSession;
}

export function getOwnerAdminToken(): string | null {
  return getOwnerAdminSession()?.token ?? null;
}

export function setOwnerAdminSession(session: HostAuthSession | null): void {
  currentOwnerAdminSession = session;
  notifyListeners();
}

export class HostAuthApiError extends Error {
  public readonly status: number;
  public readonly isAuthError: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'HostAuthApiError';
    this.status = status;
    this.isAuthError = status === 401 || status === 403;
  }
}

async function parseJsonSafe<T>(res: Response): Promise<Partial<T>> {
  try {
    const parsed = (await res.json()) as unknown;
    if (parsed && typeof parsed === 'object') {
      return parsed as Partial<T>;
    }
    return {};
  } catch {
    return {};
  }
}

export function clearHostAuthSessionLocally(): void {
  if (currentRoomSession !== null) {
    currentRoomSession = null;
    notifyListeners();
  }
}

export function clearOwnerAdminSessionLocally(): void {
  if (currentOwnerAdminSession !== null) {
    currentOwnerAdminSession = null;
    notifyListeners();
  }
}

function handleOwnerAuthFailure(res: Response, fallbackMsg: string, serverError?: string): never {
  if (res.status === 401 || res.status === 403) {
    clearOwnerAdminSessionLocally();
    throw new HostAuthApiError(
      serverError || 'Owner session expired. Please unlock with your Master PIN again.',
      res.status
    );
  }
  throw new HostAuthApiError(serverError || fallbackMsg, res.status);
}

export function clearHostAuthSession(): void {
  const token = currentRoomSession?.token;
  currentRoomSession = null;
  notifyListeners();
  if (token) {
    void fetch('/api/host-auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }
}

export function clearOwnerAdminSession(): void {
  const token = currentOwnerAdminSession?.token;
  currentOwnerAdminSession = null;
  notifyListeners();
  if (token) {
    void fetch('/api/host-auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }
}

export function consumeGuestSingleUseTokenLocally(): void {
  if (currentRoomSession?.singleUse) {
    currentRoomSession = null;
    notifyListeners();
  }
}

export function useHostAuthSession(): HostAuthSession | null {
  const [session, setSession] = useState<HostAuthSession | null>(() => getHostAuthSession());
  useEffect(() => {
    const sync = () => setSession(getHostAuthSession());
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);
  return session;
}

export function useOwnerAdminSession(): HostAuthSession | null {
  const [session, setSession] = useState<HostAuthSession | null>(() => getOwnerAdminSession());
  useEffect(() => {
    const sync = () => setSession(getOwnerAdminSession());
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);
  return session;
}

function handleGlobalWindowFocusOrVisibility() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  void fetchHostAuthStatus().catch(() => {});
  void fetchPlatformConfig().catch(() => {});
}

function startGlobalStatusPolling() {
  if (typeof window === 'undefined') return;
  void fetchHostAuthStatus().catch(() => {});
  void fetchPlatformConfig().catch(() => {});
  if (statusPollIntervalId === null) {
    statusPollTick = 0;
    statusPollIntervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      statusPollTick += 1;
      void fetchHostAuthStatus().catch(() => {});
      if (statusPollTick % 4 === 0) {
        void fetchPlatformConfig().catch(() => {});
      }
    }, 2500);
  }
  window.addEventListener('focus', handleGlobalWindowFocusOrVisibility);
  window.addEventListener('pageshow', handleGlobalWindowFocusOrVisibility);
  document.addEventListener('visibilitychange', handleGlobalWindowFocusOrVisibility);
}

function stopGlobalStatusPolling() {
  if (typeof window === 'undefined') return;
  if (statusPollIntervalId !== null) {
    window.clearInterval(statusPollIntervalId);
    statusPollIntervalId = null;
  }
  window.removeEventListener('focus', handleGlobalWindowFocusOrVisibility);
  window.removeEventListener('pageshow', handleGlobalWindowFocusOrVisibility);
  document.removeEventListener('visibilitychange', handleGlobalWindowFocusOrVisibility);
}

export function usePublicAccessOpen(): boolean {
  const [open, setOpen] = useState<boolean>(() => getPublicAccessOpen());
  useEffect(() => {
    const sync = () => setOpen(getPublicAccessOpen());
    listeners.add(sync);
    statusSubscribersCount += 1;
    if (statusSubscribersCount === 1) {
      startGlobalStatusPolling();
    } else {
      void fetchHostAuthStatus().catch(() => {});
    }
    return () => {
      listeners.delete(sync);
      statusSubscribersCount = Math.max(0, statusSubscribersCount - 1);
      if (statusSubscribersCount === 0) {
        stopGlobalStatusPolling();
      }
    };
  }, []);
  return open;
}

export async function fetchHostAuthStatus(): Promise<HostAuthStatus> {
  if (inFlightStatusPromise) {
    return inFlightStatusPromise;
  }
  inFlightStatusPromise = (async () => {
    const res = await fetch('/api/host-auth/status', { cache: 'no-store' });
    if (!res.ok) {
      throw new HostAuthApiError('Failed to check host auth status', res.status);
    }
    const data = await parseJsonSafe<HostAuthStatus>(res);
    const status: HostAuthStatus = {
      masterConfigured: Boolean(data.masterConfigured),
      usingEnvPin: Boolean(data.usingEnvPin),
      publicAccessOpen: Boolean(data.publicAccessOpen),
      lastLockedAt:
        typeof data.lastLockedAt === 'number' && Number.isFinite(data.lastLockedAt)
          ? data.lastLockedAt
          : currentLastLockedAt,
    };
    setPublicAccessOpenLocally(status.publicAccessOpen, status.lastLockedAt);
    return status;
  })().finally(() => {
    inFlightStatusPromise = null;
  });
  return inFlightStatusPromise;
}

export async function verifyHostCode(
  code: string,
  opts?: { requireMaster?: boolean }
): Promise<HostAuthSession> {
  const requireMaster = Boolean(opts?.requireMaster);
  const res = await fetch('/api/host-auth/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, requireMaster }),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    token?: string;
    role?: HostAuthRole;
    scope?: HostSessionScope;
    issuedAt?: number;
    expiresAt?: number;
    passLabel?: string;
    singleUse?: boolean;
    error?: string;
  }>(res);
  if (!res.ok || !data.token || !data.role || typeof data.expiresAt !== 'number') {
    throw new HostAuthApiError(data.error || 'Invalid PIN or Guest Pass', res.status);
  }
  const session: HostAuthSession = {
    token: data.token,
    role: data.role,
    scope: data.scope ?? (requireMaster ? 'owner-admin' : 'room-host'),
    issuedAt:
      typeof data.issuedAt === 'number' && Number.isFinite(data.issuedAt)
        ? data.issuedAt
        : Date.now(),
    expiresAt: data.expiresAt,
    passLabel: data.passLabel,
    singleUse: data.singleUse,
  };
  if (requireMaster) {
    setOwnerAdminSession(session);
  } else {
    setHostAuthSession(session);
  }
  return session;
}

export async function listGuestPasses(): Promise<{
  passes: GuestPassSummary[];
  usingEnvPin: boolean;
  publicAccessOpen: boolean;
}> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/passes', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const data = await parseJsonSafe<{
    passes?: GuestPassSummary[];
    usingEnvPin?: boolean;
    publicAccessOpen?: boolean;
    lastLockedAt?: number;
    error?: string;
  }>(res);
  if (!res.ok || !Array.isArray(data.passes)) {
    handleOwnerAuthFailure(res, 'Failed to load guest passes', data.error);
  }
  const publicAccessOpen = Boolean(data.publicAccessOpen);
  setPublicAccessOpenLocally(publicAccessOpen, data.lastLockedAt);
  return { passes: data.passes, usingEnvPin: Boolean(data.usingEnvPin), publicAccessOpen };
}

export async function setPlatformPublicAccess(open: boolean): Promise<boolean> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/public-access', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ open: Boolean(open) }),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    publicAccessOpen?: boolean;
    lastLockedAt?: number;
    error?: string;
  }>(res);
  if (!res.ok || typeof data.publicAccessOpen !== 'boolean') {
    handleOwnerAuthFailure(res, 'Failed to update platform access', data.error);
  }
  if (!data.publicAccessOpen) {
    // Immediately clear any local room-creation unlock session so this device locks too
    currentRoomSession = null;
  }
  setPublicAccessOpenLocally(data.publicAccessOpen, data.lastLockedAt);
  return data.publicAccessOpen;
}

export async function createGuestPass(opts: {
  label?: string;
  mode: GuestPassMode;
  hours?: number;
}): Promise<{ pass: GuestPassSummary; code: string }> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/passes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(opts),
  });
  const data = await parseJsonSafe<{
    pass?: GuestPassSummary;
    code?: string;
    error?: string;
  }>(res);
  if (!res.ok || !data.pass || !data.code) {
    handleOwnerAuthFailure(res, 'Failed to create guest pass', data.error);
  }
  return { pass: data.pass, code: data.code };
}

export async function revokeGuestPass(id: string): Promise<void> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch(`/api/host-auth/passes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await parseJsonSafe<{ error?: string }>(res);
    handleOwnerAuthFailure(res, 'Failed to revoke pass', data.error);
  }
}

export async function changeMasterPin(newPin: string): Promise<void> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/change-pin', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ pin: newPin }),
  });
  if (!res.ok) {
    const data = await parseJsonSafe<{ error?: string }>(res);
    handleOwnerAuthFailure(res, 'Failed to update PIN', data.error);
  }
}

export async function fetchOwnerRoomsDashboard(): Promise<OwnerRoomsDashboard> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/owner/rooms', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const data = await parseJsonSafe<Partial<OwnerRoomsDashboard> & { error?: string }>(res);
  if (!res.ok || !Array.isArray(data.rooms)) {
    handleOwnerAuthFailure(res, 'Failed to load active rooms', data.error);
  }
  return {
    rooms: data.rooms,
    recentActivity: Array.isArray(data.recentActivity) ? data.recentActivity : [],
    serverTime: typeof data.serverTime === 'number' && Number.isFinite(data.serverTime)
      ? data.serverTime
      : Date.now(),
  };
}

export async function closeActiveRoomByOwner(code: string): Promise<void> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch(`/api/owner/rooms/${encodeURIComponent(code.trim().toUpperCase())}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await parseJsonSafe<{ error?: string }>(res);
    handleOwnerAuthFailure(res, 'Failed to close room', data.error);
  }
}

export async function forceEndMatchByOwner(
  code: string
): Promise<{ ok: true; code: string; nextStatus: 'RESULTS' | 'LOBBY'; gameName: string }> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch(
    `/api/owner/rooms/${encodeURIComponent(code.trim().toUpperCase())}/force-end`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  const data = await parseJsonSafe<{
    ok?: boolean;
    code?: string;
    nextStatus?: 'RESULTS' | 'LOBBY';
    gameName?: string;
    error?: string;
  }>(res);
  if (!res.ok || !data.nextStatus) {
    handleOwnerAuthFailure(res, 'Failed to force-end match', data.error);
  }
  return {
    ok: true,
    code: data.code ?? code.trim().toUpperCase(),
    nextStatus: data.nextStatus,
    gameName: data.gameName ?? '',
  };
}

export async function transferRoomHostByOwner(
  code: string,
  playerId: string
): Promise<{ ok: true; code: string; toPlayerId: string; toPlayerName: string }> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch(
    `/api/owner/rooms/${encodeURIComponent(code.trim().toUpperCase())}/transfer-host`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ playerId }),
    }
  );
  const data = await parseJsonSafe<{
    ok?: boolean;
    code?: string;
    toPlayerId?: string;
    toPlayerName?: string;
    error?: string;
  }>(res);
  if (!res.ok || !data.toPlayerId) {
    handleOwnerAuthFailure(res, 'Failed to transfer host', data.error);
  }
  return {
    ok: true,
    code: data.code ?? code.trim().toUpperCase(),
    toPlayerId: data.toPlayerId,
    toPlayerName: data.toPlayerName ?? '',
  };
}

export async function updateOwnerGameLibrary(payload: {
  disabledGameIds?: GameId[];
  featuredGameIds?: GameId[];
}): Promise<PlatformConfig> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/games', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<PlatformConfig & { error?: string }>(res);
  if (!res.ok || !Array.isArray(data.disabledGameIds) || !Array.isArray(data.featuredGameIds)) {
    handleOwnerAuthFailure(res, 'Failed to update game library', data.error);
  }
  const config: PlatformConfig = {
    disabledGameIds: data.disabledGameIds,
    featuredGameIds: data.featuredGameIds,
    defaults: data.defaults ?? getPlatformConfig().defaults,
    maintenance: normalizeMaintenanceConfig(data.maintenance ?? getPlatformConfig().maintenance),
  };
  setPlatformConfigLocally(config);
  return config;
}

export async function updateOwnerPlatformDefaults(
  defaults: Partial<PlatformDefaults>
): Promise<PlatformConfig> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/defaults', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(defaults),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    defaults?: PlatformDefaults;
    config?: PlatformConfig;
    error?: string;
  }>(res);
  if (!res.ok || !data.config) {
    handleOwnerAuthFailure(res, 'Failed to update platform defaults', data.error);
  }
  setPlatformConfigLocally(data.config);
  return getPlatformConfig();
}

export async function updateOwnerMaintenance(payload: {
  enabled?: boolean;
  messageEn?: string;
  messageZh?: string;
}): Promise<PlatformConfig> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/maintenance', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    maintenance?: MaintenanceConfig;
    config?: PlatformConfig;
    error?: string;
  }>(res);
  if (!res.ok || !data.config) {
    handleOwnerAuthFailure(res, 'Failed to update maintenance setting', data.error);
  }
  setPlatformConfigLocally(data.config);
  return getPlatformConfig();
}

export async function fetchOwnerStats(): Promise<PlatformStatsDashboard> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/stats', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const data = await parseJsonSafe<Partial<PlatformStatsDashboard> & { error?: string }>(res);
  if (!res.ok || typeof data.totalToday !== 'number') {
    handleOwnerAuthFailure(res, 'Failed to load match insights', data.error);
  }
  return {
    totalToday: data.totalToday,
    totalLast7Days: typeof data.totalLast7Days === 'number' ? data.totalLast7Days : 0,
    dailyTotals: data.dailyTotals ?? {},
    byGame: data.byGame ?? {},
    topGames: Array.isArray(data.topGames) ? data.topGames : [],
    zeroFinishGames: Array.isArray(data.zeroFinishGames) ? data.zeroFinishGames : [],
  };
}

export async function fetchOwnerSessions(): Promise<OwnerSessionSummary[]> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/sessions', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const data = await parseJsonSafe<{ sessions?: OwnerSessionSummary[]; error?: string }>(res);
  if (!res.ok || !Array.isArray(data.sessions)) {
    handleOwnerAuthFailure(res, 'Failed to load owner sessions', data.error);
  }
  return data.sessions;
}

export async function revokeOwnerSession(jti: string): Promise<{ revokedCurrent: boolean }> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch(`/api/host-auth/sessions/${encodeURIComponent(jti)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await parseJsonSafe<{ ok?: boolean; revokedCurrent?: boolean; error?: string }>(res);
  if (!res.ok) {
    handleOwnerAuthFailure(res, 'Failed to revoke session', data.error);
  }
  if (data.revokedCurrent) {
    clearOwnerAdminSessionLocally();
  }
  return { revokedCurrent: Boolean(data.revokedCurrent) };
}

export async function revokeAllOwnerSessions(): Promise<{ revokedCount: number }> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/sessions', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await parseJsonSafe<{ ok?: boolean; revokedCount?: number; error?: string }>(res);
  if (!res.ok) {
    handleOwnerAuthFailure(res, 'Failed to sign out everywhere', data.error);
  }
  clearOwnerAdminSessionLocally();
  return { revokedCount: typeof data.revokedCount === 'number' ? data.revokedCount : 0 };
}

export async function fetchOwnerAuditLog(): Promise<OwnerAuditResponse> {
  const token = getOwnerAdminToken();
  if (!token) throw new HostAuthApiError('Master session required', 401);
  const res = await fetch('/api/host-auth/audit', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const data = await parseJsonSafe<Partial<OwnerAuditResponse> & { error?: string }>(res);
  if (!res.ok || !Array.isArray(data.entries)) {
    handleOwnerAuthFailure(res, 'Failed to load activity log', data.error);
  }
  return {
    entries: data.entries,
    failedAttempts24h:
      typeof data.failedAttempts24h === 'number' && Number.isFinite(data.failedAttempts24h)
        ? data.failedAttempts24h
        : 0,
  };
}
