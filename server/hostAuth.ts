import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Firestore } from '@google-cloud/firestore';
import type { GameId } from '../src/shared/types.ts';
import { isValidGameId } from '../src/shared/games.ts';

export type HostAuthRole = 'master' | 'guest';
export type GuestPassMode = 'single-use' | 'timed';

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

export interface PlatformStatsRecord {
  byGame: Record<string, GameInsightStats>;
  dailyTotals: Record<string, number>;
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

export interface OwnerAdminSessionRecord {
  jti: string;
  issuedAt: number;
  expiresAt: number;
  scope: 'owner-admin';
  userAgentSummary: string;
}

export interface OwnerSessionSummary extends OwnerAdminSessionRecord {
  isCurrent: boolean;
}

export interface PlatformConfig {
  disabledGameIds: GameId[];
  featuredGameIds: GameId[];
  defaults: PlatformDefaults;
  maintenance: MaintenanceConfig;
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

interface StoredGuestPass extends GuestPassSummary {
  codeHash: string;
  codeSalt?: string;
}

interface MasterPinHashRecord {
  salt: string;
  hashHex: string;
  updatedAt?: number;
  publicAccessOpen?: boolean;
  lastLockedAt?: number;
  disabledGameIds?: GameId[];
  featuredGameIds?: GameId[];
  defaults?: PlatformDefaults;
  auditLog?: OwnerAuditEntry[];
  passes?: StoredGuestPass[];
  stats?: PlatformStatsRecord;
  ownerSessions?: OwnerAdminSessionRecord[];
  revokedTokens?: string[];
  ownerSessionsRevokedBefore?: number;
  maintenance?: MaintenanceConfig;
}

export interface FirestoreDocLike {
  get(): Promise<{ exists: boolean; data(): unknown }>;
  set(data: Record<string, unknown>): Promise<unknown>;
}

export interface HostAuthServiceOptions {
  docRef?: FirestoreDocLike;
  dataFile?: string;
  initTimeoutMs?: number;
  writeTimeoutMs?: number;
  debounceMs?: number;
}

export type HostSessionScope = 'owner-admin' | 'room-host';

export interface HostSessionPayload {
  jti: string;
  role: HostAuthRole;
  scope?: HostSessionScope;
  passId?: string;
  label?: string;
  singleUse?: boolean;
  iat: number;
  exp: number;
}

interface RateBucket {
  failures: number;
  resetAt: number;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SINGLE_USE_PASS_TTL_MS = 2 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 5 * 60 * 1000;
const MAX_FAILURES_PER_WINDOW = 12;
const PASS_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_FEATURED_GAMES = 5;
const MAX_AUDIT_ENTRIES = 300;
const AUDIT_24H_MS = 24 * 60 * 60 * 1000;
const STATS_DAILY_RETENTION_DAYS = 30;
const MAX_PERSISTED_REVOKED_TOKENS = 500;
const MAX_PERSISTED_OWNER_SESSIONS = 50;

const DEFAULT_PLATFORM_DEFAULTS: PlatformDefaults = {
  botDifficulty: 'chill',
  roomMode: null,
  mutatorsAllowed: true,
  frenzyAllowed: true,
};

const DEFAULT_MAINTENANCE_CONFIG: MaintenanceConfig = {
  enabled: false,
  messageEn: 'Back soon — updating the arcade.',
  messageZh: '马上回来 — 正在更新游戏。',
};

const VALID_AUDIT_KINDS = new Set<OwnerAuditKind>([
  'pin-changed',
  'pin-verify-failed',
  'platform-locked',
  'platform-unlocked',
  'pass-minted',
  'pass-revoked',
  'room-closed',
  'game-library-changed',
  'defaults-changed',
  'force-end-match',
  'host-transferred',
  'session-revoked',
  'sessions-revoked-all',
  'maintenance-on',
  'maintenance-off',
]);

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OWNER_AUTH_DATA_DIR = path.resolve(CURRENT_DIR, '..', 'data');
const OWNER_AUTH_FILE = path.join(OWNER_AUTH_DATA_DIR, 'owner-auth.json');

export const FIRESTORE_COLLECTION = 'cloostick_platform';
export const FIRESTORE_DOCUMENT = 'owner-auth';
const FIRESTORE_INIT_TIMEOUT_MS = 5_000;
const FIRESTORE_WRITE_TIMEOUT_MS = 8_000;
const FIRESTORE_DEBOUNCE_MS = 400;

// Pre-computed one-way salted scrypt digest for the fixed Owner Master PIN.
// Never store plaintext PINs in source code or on disk; updates from Owner Settings
// overwrite the persisted hash record in OWNER_AUTH_FILE so all devices stay in sync.
const DEFAULT_MASTER_PIN_HASH: MasterPinHashRecord = {
  salt: '202afdde6be8880d934d3a9d9b660e33',
  hashHex:
    '93f248186452d4b8ccac1cc8a1f6d376414be60152206624083f179ae285cba5d7e88b243f4eaaaa225e89259a82b2450a26da81cd1633f80d0c59ad7906ae68',
};

function isValidHashRecord(value: unknown): value is MasterPinHashRecord {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<MasterPinHashRecord>;
  return (
    typeof candidate.salt === 'string' &&
    /^[a-f0-9]{32,64}$/i.test(candidate.salt) &&
    typeof candidate.hashHex === 'string' &&
    /^[a-f0-9]{128}$/i.test(candidate.hashHex)
  );
}

function sanitizePersistedGameIds(raw: unknown): GameId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<GameId>();
  const out: GameId[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && isValidGameId(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function sanitizePersistedDefaults(raw: unknown): PlatformDefaults {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PLATFORM_DEFAULTS };
  const candidate = raw as Partial<PlatformDefaults>;
  return {
    botDifficulty: candidate.botDifficulty === 'spicy' ? 'spicy' : 'chill',
    roomMode:
      candidate.roomMode === 'pocket' || candidate.roomMode === 'tv'
        ? candidate.roomMode
        : null,
    mutatorsAllowed:
      typeof candidate.mutatorsAllowed === 'boolean'
        ? candidate.mutatorsAllowed
        : DEFAULT_PLATFORM_DEFAULTS.mutatorsAllowed,
    frenzyAllowed:
      typeof candidate.frenzyAllowed === 'boolean'
        ? candidate.frenzyAllowed
        : DEFAULT_PLATFORM_DEFAULTS.frenzyAllowed,
  };
}

function sanitizePersistedAuditLog(raw: unknown): OwnerAuditEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: OwnerAuditEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Partial<OwnerAuditEntry>;
    if (
      typeof e.id === 'string' &&
      e.id.length > 0 &&
      typeof e.timestamp === 'number' &&
      Number.isFinite(e.timestamp) &&
      typeof e.kind === 'string' &&
      VALID_AUDIT_KINDS.has(e.kind as OwnerAuditKind) &&
      typeof e.detailEn === 'string' &&
      typeof e.detailZh === 'string'
    ) {
      out.push({
        id: e.id,
        timestamp: e.timestamp,
        kind: e.kind as OwnerAuditKind,
        detailEn: e.detailEn.slice(0, 300),
        detailZh: e.detailZh.slice(0, 300),
      });
    }
  }
  return out.slice(-MAX_AUDIT_ENTRIES);
}

function sanitizePersistedPasses(raw: unknown): StoredGuestPass[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredGuestPass[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Partial<StoredGuestPass>;
    if (
      typeof p.id !== 'string' ||
      !p.id ||
      seen.has(p.id) ||
      typeof p.label !== 'string' ||
      typeof p.codeHint !== 'string' ||
      (p.mode !== 'single-use' && p.mode !== 'timed') ||
      typeof p.durationHours !== 'number' ||
      !Number.isFinite(p.durationHours) ||
      typeof p.createdAt !== 'number' ||
      !Number.isFinite(p.createdAt) ||
      typeof p.expiresAt !== 'number' ||
      !Number.isFinite(p.expiresAt) ||
      typeof p.revoked !== 'boolean' ||
      typeof p.codeHash !== 'string' ||
      !/^[a-f0-9]{64,128}$/i.test(p.codeHash)
    ) {
      continue;
    }
    const usesRemaining =
      p.usesRemaining === null
        ? null
        : typeof p.usesRemaining === 'number' && Number.isFinite(p.usesRemaining)
        ? p.usesRemaining
        : null;
    const usedAt =
      p.usedAt === null
        ? null
        : typeof p.usedAt === 'number' && Number.isFinite(p.usedAt)
        ? p.usedAt
        : null;
    const pass: StoredGuestPass = {
      id: p.id,
      label: p.label.slice(0, 24),
      codeHint: p.codeHint.slice(0, 32),
      mode: p.mode,
      durationHours: p.durationHours,
      usesRemaining,
      createdAt: p.createdAt,
      expiresAt: p.expiresAt,
      revoked: p.revoked,
      usedAt,
      codeHash: p.codeHash,
    };
    if (typeof p.codeSalt === 'string' && /^[a-f0-9]{16,64}$/i.test(p.codeSalt)) {
      pass.codeSalt = p.codeSalt;
    }
    seen.add(pass.id);
    out.push(pass);
  }
  return out;
}

function formatUtcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function pruneDailyTotalsMap(dailyTotals: Record<string, number>, now = Date.now()): Record<string, number> {
  const cutoffKey = formatUtcDateKey(now - (STATS_DAILY_RETENTION_DAYS - 1) * 86_400_000);
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(dailyTotals)) {
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(key) &&
      key >= cutoffKey &&
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value > 0
    ) {
      out[key] = Math.floor(value);
    }
  }
  return out;
}

function sanitizePersistedStats(raw: unknown): PlatformStatsRecord {
  const byGame: Record<string, GameInsightStats> = {};
  let dailyTotals: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') {
    return { byGame, dailyTotals };
  }
  const candidate = raw as Partial<PlatformStatsRecord>;
  if (candidate.byGame && typeof candidate.byGame === 'object') {
    for (const [gameId, counts] of Object.entries(candidate.byGame)) {
      if (!isValidGameId(gameId) || !counts || typeof counts !== 'object') continue;
      const c = counts as Partial<GameInsightStats>;
      const started =
        typeof c.started === 'number' && Number.isFinite(c.started) && c.started > 0
          ? Math.floor(c.started)
          : 0;
      const finished =
        typeof c.finished === 'number' && Number.isFinite(c.finished) && c.finished > 0
          ? Math.floor(c.finished)
          : 0;
      if (started > 0 || finished > 0) {
        byGame[gameId] = { started, finished };
      }
    }
  }
  if (candidate.dailyTotals && typeof candidate.dailyTotals === 'object') {
    dailyTotals = pruneDailyTotalsMap(candidate.dailyTotals as Record<string, number>);
  }
  return { byGame, dailyTotals };
}

function sanitizePersistedMaintenance(raw: unknown): MaintenanceConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_MAINTENANCE_CONFIG };
  const c = raw as Partial<MaintenanceConfig>;
  const messageEn =
    typeof c.messageEn === 'string' && c.messageEn.trim()
      ? c.messageEn.trim().slice(0, 200)
      : DEFAULT_MAINTENANCE_CONFIG.messageEn;
  const messageZh =
    typeof c.messageZh === 'string' && c.messageZh.trim()
      ? c.messageZh.trim().slice(0, 200)
      : DEFAULT_MAINTENANCE_CONFIG.messageZh;
  return {
    enabled: Boolean(c.enabled),
    messageEn,
    messageZh,
  };
}

function sanitizePersistedOwnerSessions(
  raw: unknown,
  revokedSet: Set<string>,
  revokedBefore: number
): OwnerAdminSessionRecord[] {
  if (!Array.isArray(raw)) return [];
  const now = Date.now();
  const out: OwnerAdminSessionRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Partial<OwnerAdminSessionRecord>;
    if (
      typeof s.jti !== 'string' ||
      !s.jti ||
      seen.has(s.jti) ||
      revokedSet.has(s.jti) ||
      typeof s.issuedAt !== 'number' ||
      !Number.isFinite(s.issuedAt) ||
      typeof s.expiresAt !== 'number' ||
      !Number.isFinite(s.expiresAt) ||
      s.expiresAt <= now ||
      (revokedBefore > 0 && s.issuedAt < revokedBefore)
    ) {
      continue;
    }
    seen.add(s.jti);
    out.push({
      jti: s.jti,
      issuedAt: s.issuedAt,
      expiresAt: s.expiresAt,
      scope: 'owner-admin',
      userAgentSummary:
        typeof s.userAgentSummary === 'string' && s.userAgentSummary.trim()
          ? s.userAgentSummary.trim().slice(0, 80)
          : 'Unknown device',
    });
  }
  return out.slice(-MAX_PERSISTED_OWNER_SESSIONS);
}

function sanitizePersistedRevokedTokens(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.length > 0 && item.length <= 128 && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out.slice(-MAX_PERSISTED_REVOKED_TOKENS);
}

export function summarizeUserAgent(rawUa?: string | null): string {
  if (!rawUa || typeof rawUa !== 'string') return 'Unknown device';
  const ua = rawUa.trim();
  if (!ua) return 'Unknown device';

  let browser = 'Browser';
  if (/EdgA?|Edge\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\/|FxiOS/i.test(ua)) browser = 'Firefox';
  else if (/CriOS|Chrome\//i.test(ua) && !/Edg/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome|Chromium|CriOS/i.test(ua)) browser = 'Safari';
  else if (/curl\//i.test(ua)) browser = 'curl';
  else if (/node|undici/i.test(ua)) browser = 'API Client';

  let os = '';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  if (os) return `${browser} on ${os}`;
  return browser;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

interface StateSnapshot {
  activeMasterHash: MasterPinHashRecord;
  publicAccessOpen: boolean;
  lastLockedAt: number;
  disabledGameIds: GameId[];
  featuredGameIds: GameId[];
  platformDefaults: PlatformDefaults;
  auditLog: OwnerAuditEntry[];
  guestPasses: StoredGuestPass[];
  revokedPassIds: string[];
  stats: PlatformStatsRecord;
  ownerSessions: OwnerAdminSessionRecord[];
  revokedTokens: string[];
  ownerSessionsRevokedBefore: number;
  maintenance: MaintenanceConfig;
}

export class HostAuthService {
  private readonly signingSecret: string;
  private readonly dataFile: string;
  private readonly initTimeoutMs: number;
  private readonly writeTimeoutMs: number;
  private readonly debounceMs: number;
  private readonly injectedDocRef: FirestoreDocLike | null;
  private firestoreClient: Firestore | null = null;
  private firestoreDoc: FirestoreDocLike | null = null;
  private firestoreEnabled = false;
  private initPromise: Promise<void> | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  private activeMasterHash: MasterPinHashRecord;
  private readonly guestPasses = new Map<string, StoredGuestPass>();
  private readonly ownerSessions = new Map<string, OwnerAdminSessionRecord>();
  private readonly consumedSingleUseTokens = new Set<string>();
  private readonly revokedTokens = new Set<string>();
  private ownerSessionsRevokedBefore = 0;
  private readonly revokedPassIds = new Set<string>();
  private readonly rateLimits = new Map<string, RateBucket>();
  private publicAccessOpen = false;
  private lastLockedAt = Date.now();
  private disabledGameIds: GameId[] = [];
  private disabledGameIdSet = new Set<GameId>();
  private featuredGameIds: GameId[] = [];
  private platformDefaults: PlatformDefaults = { ...DEFAULT_PLATFORM_DEFAULTS };
  private auditLog: OwnerAuditEntry[] = [];
  private stats: PlatformStatsRecord = { byGame: {}, dailyTotals: {} };
  private maintenance: MaintenanceConfig = { ...DEFAULT_MAINTENANCE_CONFIG };

  constructor(options?: HostAuthServiceOptions) {
    this.signingSecret =
      (process.env.HOST_AUTH_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
    this.dataFile = options?.dataFile ?? OWNER_AUTH_FILE;
    this.initTimeoutMs = options?.initTimeoutMs ?? FIRESTORE_INIT_TIMEOUT_MS;
    this.writeTimeoutMs = options?.writeTimeoutMs ?? FIRESTORE_WRITE_TIMEOUT_MS;
    this.debounceMs = options?.debounceMs ?? FIRESTORE_DEBOUNCE_MS;
    this.injectedDocRef = options?.docRef ?? null;

    const persisted = this.loadPersistedMasterHash();
    this.activeMasterHash = DEFAULT_MASTER_PIN_HASH;
    if (persisted) {
      this.hydrateFromRecord(persisted);
    }
  }

  private hydrateFromRecord(record: Partial<MasterPinHashRecord>): void {
    if (isValidHashRecord(record)) {
      this.activeMasterHash = {
        salt: record.salt,
        hashHex: record.hashHex,
        updatedAt:
          typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
            ? record.updatedAt
            : Date.now(),
      };
    } else {
      this.activeMasterHash = { ...DEFAULT_MASTER_PIN_HASH };
    }
    this.publicAccessOpen = Boolean(record.publicAccessOpen);
    this.lastLockedAt =
      typeof record.lastLockedAt === 'number' && Number.isFinite(record.lastLockedAt)
        ? record.lastLockedAt
        : Date.now();
    this.disabledGameIds = sanitizePersistedGameIds(record.disabledGameIds);
    this.disabledGameIdSet = new Set<GameId>(this.disabledGameIds);
    this.featuredGameIds = sanitizePersistedGameIds(record.featuredGameIds)
      .filter((id) => !this.disabledGameIdSet.has(id))
      .slice(0, MAX_FEATURED_GAMES);
    this.platformDefaults = sanitizePersistedDefaults(record.defaults);
    this.auditLog = sanitizePersistedAuditLog(record.auditLog);
    this.stats = sanitizePersistedStats(record.stats);
    this.maintenance = sanitizePersistedMaintenance(record.maintenance);

    this.revokedTokens.clear();
    for (const jti of sanitizePersistedRevokedTokens(record.revokedTokens)) {
      this.revokedTokens.add(jti);
    }
    this.ownerSessionsRevokedBefore =
      typeof record.ownerSessionsRevokedBefore === 'number' &&
      Number.isFinite(record.ownerSessionsRevokedBefore) &&
      record.ownerSessionsRevokedBefore > 0
        ? record.ownerSessionsRevokedBefore
        : 0;

    this.ownerSessions.clear();
    for (const s of sanitizePersistedOwnerSessions(
      record.ownerSessions,
      this.revokedTokens,
      this.ownerSessionsRevokedBefore
    )) {
      this.ownerSessions.set(s.jti, s);
    }

    this.guestPasses.clear();
    this.revokedPassIds.clear();
    for (const pass of sanitizePersistedPasses(record.passes)) {
      this.guestPasses.set(pass.id, pass);
      if (pass.revoked) {
        this.revokedPassIds.add(pass.id);
      }
    }
    this.pruneOldPasses();
  }

  public isFirestoreEnabled(): boolean {
    return this.firestoreEnabled;
  }

  public async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.runInit();
    return this.initPromise;
  }

  private async runInit(): Promise<void> {
    let localDb: Firestore | null = null;
    try {
      let docRef = this.injectedDocRef;
      if (!docRef) {
        localDb = new Firestore({ ignoreUndefinedProperties: true });
        docRef = localDb.collection(FIRESTORE_COLLECTION).doc(FIRESTORE_DOCUMENT);
      }

      const snapshot = await withTimeout(
        docRef.get(),
        this.initTimeoutMs,
        'Firestore owner-auth init read'
      );

      this.firestoreClient = localDb;
      this.firestoreDoc = docRef;
      this.firestoreEnabled = true;

      if (snapshot.exists) {
        const data = snapshot.data();
        if (data && typeof data === 'object') {
          this.hydrateFromRecord(data as Partial<MasterPinHashRecord>);
          this.writeLocalBackupFile(this.buildStateRecord());
          console.log(
            `[HostAuth] Hydrated owner state from Firestore (${FIRESTORE_COLLECTION}/${FIRESTORE_DOCUMENT}).`
          );
          return;
        }
      }

      // Firestore document does not exist yet: seed from local file (if loaded in constructor) or defaults
      const seedRecord = this.buildStateRecord();
      await withTimeout(
        docRef.set(seedRecord as unknown as Record<string, unknown>),
        this.initTimeoutMs,
        'Firestore owner-auth initial seed write'
      );
      this.writeLocalBackupFile(seedRecord);
      console.log(
        `[HostAuth] Seeded Firestore owner state (${FIRESTORE_COLLECTION}/${FIRESTORE_DOCUMENT}).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(
        `[HostAuth] Firestore unavailable during init (${msg}). Falling back to local file/defaults with degraded durability.`
      );
      this.firestoreEnabled = false;
      this.firestoreDoc = null;
      this.firestoreClient = null;
      if (localDb) {
        void localDb.terminate().catch(() => {});
      }
    }
  }

  private loadPersistedMasterHash(): MasterPinHashRecord | null {
    try {
      if (!fs.existsSync(this.dataFile)) return null;
      const raw = fs.readFileSync(this.dataFile, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      const parsedRec = parsed as Partial<MasterPinHashRecord>;
      if (isValidHashRecord(parsedRec)) {
        const revokedTokens = sanitizePersistedRevokedTokens(parsedRec.revokedTokens);
        const revokedBefore =
          typeof parsedRec.ownerSessionsRevokedBefore === 'number'
            ? parsedRec.ownerSessionsRevokedBefore
            : 0;
        return {
          salt: parsedRec.salt,
          hashHex: parsedRec.hashHex,
          updatedAt: typeof parsedRec.updatedAt === 'number' ? parsedRec.updatedAt : undefined,
          publicAccessOpen:
            typeof parsedRec.publicAccessOpen === 'boolean' ? parsedRec.publicAccessOpen : false,
          lastLockedAt:
            typeof parsedRec.lastLockedAt === 'number' ? parsedRec.lastLockedAt : undefined,
          disabledGameIds: sanitizePersistedGameIds(parsedRec.disabledGameIds),
          featuredGameIds: sanitizePersistedGameIds(parsedRec.featuredGameIds),
          defaults: sanitizePersistedDefaults(parsedRec.defaults),
          auditLog: sanitizePersistedAuditLog(parsedRec.auditLog),
          passes: sanitizePersistedPasses(parsedRec.passes),
          stats: sanitizePersistedStats(parsedRec.stats),
          revokedTokens,
          ownerSessionsRevokedBefore: revokedBefore,
          ownerSessions: sanitizePersistedOwnerSessions(
            parsedRec.ownerSessions,
            new Set(revokedTokens),
            revokedBefore
          ),
          maintenance: sanitizePersistedMaintenance(parsedRec.maintenance),
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  private pruneExpiredOwnerSessions(): void {
    const now = Date.now();
    for (const [jti, s] of this.ownerSessions.entries()) {
      if (
        s.expiresAt <= now ||
        this.revokedTokens.has(jti) ||
        (this.ownerSessionsRevokedBefore > 0 && s.issuedAt < this.ownerSessionsRevokedBefore)
      ) {
        this.ownerSessions.delete(jti);
      }
    }
  }

  private buildStateRecord(record?: MasterPinHashRecord): MasterPinHashRecord {
    const base = record ?? this.activeMasterHash;
    this.pruneOldPasses();
    this.pruneExpiredOwnerSessions();
    this.stats.dailyTotals = pruneDailyTotalsMap(this.stats.dailyTotals);

    const passes: StoredGuestPass[] = [];
    for (const p of this.guestPasses.values()) {
      const entry: StoredGuestPass = {
        id: p.id,
        label: p.label,
        codeHint: p.codeHint,
        mode: p.mode,
        durationHours: p.durationHours,
        usesRemaining: p.usesRemaining,
        createdAt: p.createdAt,
        expiresAt: p.expiresAt,
        revoked: p.revoked,
        usedAt: p.usedAt,
        codeHash: p.codeHash,
      };
      if (p.codeSalt) {
        entry.codeSalt = p.codeSalt;
      }
      passes.push(entry);
    }

    const byGameCopy: Record<string, GameInsightStats> = {};
    for (const [gameId, counts] of Object.entries(this.stats.byGame)) {
      byGameCopy[gameId] = { started: counts.started, finished: counts.finished };
    }

    return {
      salt: base.salt,
      hashHex: base.hashHex,
      updatedAt: base.updatedAt ?? Date.now(),
      publicAccessOpen: this.publicAccessOpen,
      lastLockedAt: this.lastLockedAt,
      disabledGameIds: [...this.disabledGameIds],
      featuredGameIds: [...this.featuredGameIds],
      defaults: { ...this.platformDefaults },
      auditLog: this.auditLog.slice(-MAX_AUDIT_ENTRIES).map((entry) => ({ ...entry })),
      passes,
      stats: {
        byGame: byGameCopy,
        dailyTotals: { ...this.stats.dailyTotals },
      },
      ownerSessions: Array.from(this.ownerSessions.values())
        .slice(-MAX_PERSISTED_OWNER_SESSIONS)
        .map((s) => ({ ...s })),
      revokedTokens: Array.from(this.revokedTokens).slice(-MAX_PERSISTED_REVOKED_TOKENS),
      ownerSessionsRevokedBefore: this.ownerSessionsRevokedBefore,
      maintenance: { ...this.maintenance },
    };
  }

  private writeLocalBackupFile(toSave: MasterPinHashRecord): void {
    try {
      const dir = path.dirname(this.dataFile);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmpFile = path.join(dir, `.owner-auth-${crypto.randomBytes(6).toString('hex')}.tmp`);
      fs.writeFileSync(tmpFile, JSON.stringify(toSave, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpFile, this.dataFile);
    } catch (err) {
      console.warn('[HostAuth] Could not persist backup Owner Auth state to disk:', err);
    }
  }

  private captureStateSnapshot(): StateSnapshot {
    const byGameCopy: Record<string, GameInsightStats> = {};
    for (const [gameId, counts] of Object.entries(this.stats.byGame)) {
      byGameCopy[gameId] = { ...counts };
    }
    return {
      activeMasterHash: { ...this.activeMasterHash },
      publicAccessOpen: this.publicAccessOpen,
      lastLockedAt: this.lastLockedAt,
      disabledGameIds: [...this.disabledGameIds],
      featuredGameIds: [...this.featuredGameIds],
      platformDefaults: { ...this.platformDefaults },
      auditLog: this.auditLog.map((e) => ({ ...e })),
      guestPasses: Array.from(this.guestPasses.values()).map((p) => ({ ...p })),
      revokedPassIds: Array.from(this.revokedPassIds),
      stats: {
        byGame: byGameCopy,
        dailyTotals: { ...this.stats.dailyTotals },
      },
      ownerSessions: Array.from(this.ownerSessions.values()).map((s) => ({ ...s })),
      revokedTokens: Array.from(this.revokedTokens),
      ownerSessionsRevokedBefore: this.ownerSessionsRevokedBefore,
      maintenance: { ...this.maintenance },
    };
  }

  private restoreStateSnapshot(snap: StateSnapshot): void {
    this.activeMasterHash = { ...snap.activeMasterHash };
    this.publicAccessOpen = snap.publicAccessOpen;
    this.lastLockedAt = snap.lastLockedAt;
    this.disabledGameIds = [...snap.disabledGameIds];
    this.disabledGameIdSet = new Set<GameId>(snap.disabledGameIds);
    this.featuredGameIds = [...snap.featuredGameIds];
    this.platformDefaults = { ...snap.platformDefaults };
    this.auditLog = snap.auditLog.map((e) => ({ ...e }));
    this.guestPasses.clear();
    for (const p of snap.guestPasses) {
      this.guestPasses.set(p.id, { ...p });
    }
    this.revokedPassIds.clear();
    for (const id of snap.revokedPassIds) {
      this.revokedPassIds.add(id);
    }
    const restoredByGame: Record<string, GameInsightStats> = {};
    for (const [gameId, counts] of Object.entries(snap.stats.byGame)) {
      restoredByGame[gameId] = { ...counts };
    }
    this.stats = {
      byGame: restoredByGame,
      dailyTotals: { ...snap.stats.dailyTotals },
    };
    this.ownerSessions.clear();
    for (const s of snap.ownerSessions) {
      this.ownerSessions.set(s.jti, { ...s });
    }
    this.revokedTokens.clear();
    for (const jti of snap.revokedTokens) {
      this.revokedTokens.add(jti);
    }
    this.ownerSessionsRevokedBefore = snap.ownerSessionsRevokedBefore;
    this.maintenance = { ...snap.maintenance };
  }

  private enqueueFirestoreWrite(toSave: MasterPinHashRecord): Promise<void> {
    if (!this.firestoreEnabled || !this.firestoreDoc) {
      return Promise.resolve();
    }
    const docRef = this.firestoreDoc;
    const nextWrite = this.writeChain
      .catch(() => undefined)
      .then(async () => {
        await withTimeout(
          docRef.set(toSave as unknown as Record<string, unknown>),
          this.writeTimeoutMs,
          'Firestore owner-auth write'
        );
      });
    this.writeChain = nextWrite.catch(() => undefined);
    return nextWrite;
  }

  private async persistStateNow(record?: MasterPinHashRecord): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    const toSave = this.buildStateRecord(record);
    this.activeMasterHash = {
      salt: toSave.salt,
      hashHex: toSave.hashHex,
      updatedAt: toSave.updatedAt,
    };
    this.writeLocalBackupFile(toSave);
    await this.enqueueFirestoreWrite(toSave);
  }

  private schedulePersist(): void {
    const toSave = this.buildStateRecord();
    this.activeMasterHash = {
      salt: toSave.salt,
      hashHex: toSave.hashHex,
      updatedAt: toSave.updatedAt,
    };
    this.writeLocalBackupFile(toSave);

    if (!this.firestoreEnabled || !this.firestoreDoc) {
      return;
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      const latest = this.buildStateRecord();
      this.enqueueFirestoreWrite(latest).catch((err) => {
        console.warn('[HostAuth] Background Firestore persist failed:', err);
      });
    }, this.debounceMs);
  }

  public async flushPendingPersist(): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
      const latest = this.buildStateRecord();
      await this.enqueueFirestoreWrite(latest).catch((err) => {
        console.warn('[HostAuth] Flush Firestore persist failed:', err);
      });
      return;
    }
    await this.writeChain;
  }

  private appendAudit(
    kind: OwnerAuditKind,
    detailEn: string,
    detailZh: string,
    persistMode: 'none' | 'debounced' = 'debounced'
  ): void {
    const entry: OwnerAuditEntry = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      kind,
      detailEn: detailEn.slice(0, 300),
      detailZh: detailZh.slice(0, 300),
    };
    this.auditLog.push(entry);
    if (this.auditLog.length > MAX_AUDIT_ENTRIES) {
      this.auditLog = this.auditLog.slice(-MAX_AUDIT_ENTRIES);
    }
    if (persistMode === 'debounced') {
      this.schedulePersist();
    }
  }

  public recordOwnerAudit(kind: OwnerAuditKind, detailEn: string, detailZh: string): void {
    this.appendAudit(kind, detailEn, detailZh, 'debounced');
  }

  public verifyOwnerAdminToken(token?: string | null): HostSessionPayload | null {
    const session = this.verifyToken(token);
    if (!session || session.role !== 'master' || session.scope !== 'owner-admin') {
      return null;
    }
    return session;
  }

  public isMasterConfigured(): boolean {
    return true;
  }

  public isUsingEnvPin(): boolean {
    return false;
  }

  public isPublicAccessOpen(): boolean {
    return this.publicAccessOpen;
  }

  public getLastLockedAt(): number {
    return this.lastLockedAt;
  }

  public isGameDisabled(gameId: GameId): boolean {
    return this.disabledGameIdSet.has(gameId);
  }

  public getDisabledGameIdSet(): ReadonlySet<GameId> {
    return this.disabledGameIdSet;
  }

  public getFeaturedGameIds(): readonly GameId[] {
    return this.featuredGameIds;
  }

  public getPlatformDefaults(): PlatformDefaults {
    return { ...this.platformDefaults };
  }

  public getMaintenance(): MaintenanceConfig {
    return { ...this.maintenance };
  }

  public getPlatformConfig(): PlatformConfig {
    return {
      disabledGameIds: [...this.disabledGameIds],
      featuredGameIds: [...this.featuredGameIds],
      defaults: { ...this.platformDefaults },
      maintenance: { ...this.maintenance },
    };
  }

  public recordMatchStarted(gameId: GameId): void {
    if (!isValidGameId(gameId)) return;
    const now = Date.now();
    const prev = this.stats.byGame[gameId] ?? { started: 0, finished: 0 };
    this.stats.byGame[gameId] = {
      started: prev.started + 1,
      finished: prev.finished,
    };
    const dayKey = formatUtcDateKey(now);
    this.stats.dailyTotals = pruneDailyTotalsMap(this.stats.dailyTotals, now);
    this.stats.dailyTotals[dayKey] = (this.stats.dailyTotals[dayKey] ?? 0) + 1;
    this.schedulePersist();
  }

  public recordMatchFinished(gameId: GameId): void {
    if (!isValidGameId(gameId)) return;
    const prev = this.stats.byGame[gameId] ?? { started: 0, finished: 0 };
    this.stats.byGame[gameId] = {
      started: prev.started,
      finished: prev.finished + 1,
    };
    this.schedulePersist();
  }

  public getPlatformStats(
    token: string | null | undefined
  ):
    | { ok: true; stats: PlatformStatsDashboard }
    | { ok: false; status: number; error: string } {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    const now = Date.now();
    this.stats.dailyTotals = pruneDailyTotalsMap(this.stats.dailyTotals, now);
    const todayKey = formatUtcDateKey(now);
    const totalToday = this.stats.dailyTotals[todayKey] ?? 0;

    let totalLast7Days = 0;
    for (let i = 0; i < 7; i++) {
      const k = formatUtcDateKey(now - i * 86_400_000);
      totalLast7Days += this.stats.dailyTotals[k] ?? 0;
    }

    const byGameCopy: Record<string, GameInsightStats> = {};
    const allEntries: PlatformStatsTopGame[] = [];
    const zeroFinishGames: PlatformStatsZeroFinishGame[] = [];

    for (const [rawId, counts] of Object.entries(this.stats.byGame)) {
      if (!isValidGameId(rawId)) continue;
      const started = counts.started ?? 0;
      const finished = counts.finished ?? 0;
      byGameCopy[rawId] = { started, finished };
      if (started > 0 || finished > 0) {
        const completionRate = started > 0 ? Math.min(100, Math.round((finished / started) * 100)) : 0;
        allEntries.push({ gameId: rawId, started, finished, completionRate });
      }
      if (started > 0 && finished === 0) {
        zeroFinishGames.push({ gameId: rawId, started, finished: 0 });
      }
    }

    allEntries.sort((a, b) => {
      if (b.finished !== a.finished) return b.finished - a.finished;
      if (b.started !== a.started) return b.started - a.started;
      return a.gameId.localeCompare(b.gameId);
    });
    zeroFinishGames.sort((a, b) => b.started - a.started || a.gameId.localeCompare(b.gameId));

    return {
      ok: true,
      stats: {
        totalToday,
        totalLast7Days,
        dailyTotals: { ...this.stats.dailyTotals },
        byGame: byGameCopy,
        topGames: allEntries.slice(0, 10),
        zeroFinishGames,
      },
    };
  }

  public async updateMaintenance(
    token: string | null | undefined,
    payload: { enabled?: unknown; messageEn?: unknown; messageZh?: unknown }
  ): Promise<
    | { ok: true; maintenance: MaintenanceConfig; config: PlatformConfig }
    | { ok: false; status: number; error: string }
  > {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    if (payload.enabled !== undefined && typeof payload.enabled !== 'boolean') {
      return { ok: false, status: 400, error: 'enabled must be a boolean.' };
    }
    if (payload.messageEn !== undefined && typeof payload.messageEn !== 'string') {
      return { ok: false, status: 400, error: 'messageEn must be a string.' };
    }
    if (payload.messageZh !== undefined && typeof payload.messageZh !== 'string') {
      return { ok: false, status: 400, error: 'messageZh must be a string.' };
    }

    const nextEnabled =
      typeof payload.enabled === 'boolean' ? payload.enabled : this.maintenance.enabled;
    const nextEn =
      typeof payload.messageEn === 'string'
        ? payload.messageEn.trim().slice(0, 200) || DEFAULT_MAINTENANCE_CONFIG.messageEn
        : this.maintenance.messageEn;
    const nextZh =
      typeof payload.messageZh === 'string'
        ? payload.messageZh.trim().slice(0, 200) || DEFAULT_MAINTENANCE_CONFIG.messageZh
        : this.maintenance.messageZh;

    const prevSnapshot = this.captureStateSnapshot();
    const prevEnabled = this.maintenance.enabled;
    this.maintenance = {
      enabled: nextEnabled,
      messageEn: nextEn,
      messageZh: nextZh,
    };

    const auditKind: OwnerAuditKind = nextEnabled ? 'maintenance-on' : 'maintenance-off';
    const detailEn = nextEnabled
      ? prevEnabled
        ? `Updated maintenance message: "${nextEn}"`
        : `Enabled maintenance mode: "${nextEn}"`
      : prevEnabled
      ? 'Disabled maintenance mode — room creation resumed'
      : 'Updated maintenance message while maintenance mode is off';
    const detailZh = nextEnabled
      ? prevEnabled
        ? `更新了维护提示语：「${nextZh}」`
        : `开启了维护模式：「${nextZh}」`
      : prevEnabled
      ? '关闭了维护模式——恢复正常开房'
      : '更新了维护提示语（当前未开启维护模式）';

    this.appendAudit(auditKind, detailEn, detailZh, 'none');

    try {
      await this.persistStateNow();
    } catch (err) {
      console.error('[HostAuth] Failed to persist maintenance update to Firestore:', err);
      this.restoreStateSnapshot(prevSnapshot);
      this.writeLocalBackupFile(this.buildStateRecord());
      return {
        ok: false,
        status: 503,
        error: 'Could not save maintenance setting to cloud storage. Please retry.',
      };
    }

    return {
      ok: true,
      maintenance: this.getMaintenance(),
      config: this.getPlatformConfig(),
    };
  }

  public async updateGameLibrary(
    token: string | null | undefined,
    payload: { disabledGameIds?: unknown; featuredGameIds?: unknown }
  ): Promise<
    | { ok: true; config: PlatformConfig }
    | { ok: false; status: number; error: string }
  > {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }

    let nextDisabled = [...this.disabledGameIds];
    let nextFeatured = [...this.featuredGameIds];

    if (payload.disabledGameIds !== undefined) {
      if (!Array.isArray(payload.disabledGameIds)) {
        return { ok: false, status: 400, error: 'disabledGameIds must be an array.' };
      }
      const seen = new Set<GameId>();
      const parsed: GameId[] = [];
      for (const item of payload.disabledGameIds) {
        if (typeof item !== 'string' || !isValidGameId(item)) {
          return { ok: false, status: 400, error: `Unknown game ID in disabledGameIds.` };
        }
        if (!seen.has(item)) {
          seen.add(item);
          parsed.push(item);
        }
      }
      nextDisabled = parsed;
    }

    const nextDisabledSet = new Set<GameId>(nextDisabled);

    if (payload.featuredGameIds !== undefined) {
      if (!Array.isArray(payload.featuredGameIds)) {
        return { ok: false, status: 400, error: 'featuredGameIds must be an array.' };
      }
      const seen = new Set<GameId>();
      const parsed: GameId[] = [];
      for (const item of payload.featuredGameIds) {
        if (typeof item !== 'string' || !isValidGameId(item)) {
          return { ok: false, status: 400, error: `Unknown game ID in featuredGameIds.` };
        }
        if (!seen.has(item) && !nextDisabledSet.has(item)) {
          seen.add(item);
          parsed.push(item);
        }
      }
      if (parsed.length > MAX_FEATURED_GAMES) {
        return {
          ok: false,
          status: 400,
          error: `At most ${MAX_FEATURED_GAMES} games can be featured.`,
        };
      }
      nextFeatured = parsed;
    } else {
      // Disabling a featured game automatically un-features it
      nextFeatured = nextFeatured.filter((id) => !nextDisabledSet.has(id));
    }

    const prevSnapshot = this.captureStateSnapshot();
    this.disabledGameIds = nextDisabled;
    this.disabledGameIdSet = nextDisabledSet;
    this.featuredGameIds = nextFeatured;

    this.appendAudit(
      'game-library-changed',
      `Updated game library (${nextDisabled.length} disabled, ${nextFeatured.length} featured)`,
      `更新了游戏库（已禁用 ${nextDisabled.length} 款，精选 ${nextFeatured.length} 款）`,
      'none'
    );

    try {
      await this.persistStateNow();
    } catch (err) {
      console.error('[HostAuth] Failed to persist game library update to Firestore:', err);
      this.restoreStateSnapshot(prevSnapshot);
      this.writeLocalBackupFile(this.buildStateRecord());
      return {
        ok: false,
        status: 503,
        error: 'Could not save game library change to cloud storage. Please retry.',
      };
    }

    return {
      ok: true,
      config: this.getPlatformConfig(),
    };
  }

  public async updatePlatformDefaults(
    token: string | null | undefined,
    payload: {
      botDifficulty?: unknown;
      roomMode?: unknown;
      mutatorsAllowed?: unknown;
      frenzyAllowed?: unknown;
    }
  ): Promise<
    | { ok: true; defaults: PlatformDefaults; config: PlatformConfig }
    | { ok: false; status: number; error: string }
  > {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }

    const next: PlatformDefaults = { ...this.platformDefaults };

    if (payload.botDifficulty !== undefined) {
      if (payload.botDifficulty !== 'chill' && payload.botDifficulty !== 'spicy') {
        return { ok: false, status: 400, error: "botDifficulty must be 'chill' or 'spicy'." };
      }
      next.botDifficulty = payload.botDifficulty;
    }

    if (payload.roomMode !== undefined) {
      if (payload.roomMode !== 'pocket' && payload.roomMode !== 'tv' && payload.roomMode !== null) {
        return { ok: false, status: 400, error: "roomMode must be 'pocket', 'tv', or null." };
      }
      next.roomMode = payload.roomMode;
    }

    if (payload.mutatorsAllowed !== undefined) {
      if (typeof payload.mutatorsAllowed !== 'boolean') {
        return { ok: false, status: 400, error: 'mutatorsAllowed must be a boolean.' };
      }
      next.mutatorsAllowed = payload.mutatorsAllowed;
    }

    if (payload.frenzyAllowed !== undefined) {
      if (typeof payload.frenzyAllowed !== 'boolean') {
        return { ok: false, status: 400, error: 'frenzyAllowed must be a boolean.' };
      }
      next.frenzyAllowed = payload.frenzyAllowed;
    }

    const prevSnapshot = this.captureStateSnapshot();
    this.platformDefaults = next;

    const modeEn =
      next.roomMode === 'pocket' ? 'Pocket' : next.roomMode === 'tv' ? 'TV' : 'No preference';
    const modeZh =
      next.roomMode === 'pocket' ? '口袋模式' : next.roomMode === 'tv' ? 'TV 大屏' : '不指定';
    const botEn = next.botDifficulty === 'spicy' ? 'Spicy' : 'Chill';
    const botZh = next.botDifficulty === 'spicy' ? '高燃' : '轻松';

    this.appendAudit(
      'defaults-changed',
      `Updated room defaults: Bots ${botEn}, Mode ${modeEn}, Mutators ${next.mutatorsAllowed ? 'On' : 'Off'}, Frenzy ${next.frenzyAllowed ? 'On' : 'Off'}`,
      `更新了默认房间配置：AI ${botZh}、模式 ${modeZh}、混沌词条${next.mutatorsAllowed ? '开启' : '关闭'}、狂热模式${next.frenzyAllowed ? '开启' : '关闭'}`,
      'none'
    );

    try {
      await this.persistStateNow();
    } catch (err) {
      console.error('[HostAuth] Failed to persist defaults update to Firestore:', err);
      this.restoreStateSnapshot(prevSnapshot);
      this.writeLocalBackupFile(this.buildStateRecord());
      return {
        ok: false,
        status: 503,
        error: 'Could not save default settings to cloud storage. Please retry.',
      };
    }

    return {
      ok: true,
      defaults: this.getPlatformDefaults(),
      config: this.getPlatformConfig(),
    };
  }

  public getAuditLog(
    token: string | null | undefined
  ):
    | { ok: true; entries: OwnerAuditEntry[]; failedAttempts24h: number }
    | { ok: false; status: number; error: string } {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    const cutoff = Date.now() - AUDIT_24H_MS;
    const failedAttempts24h = this.auditLog.filter(
      (entry) => entry.kind === 'pin-verify-failed' && entry.timestamp >= cutoff
    ).length;
    const entries = [...this.auditLog].reverse();
    return {
      ok: true,
      entries,
      failedAttempts24h,
    };
  }

  public async setPublicAccess(
    token: string | null | undefined,
    open: boolean
  ): Promise<
    | { ok: true; publicAccessOpen: boolean; lastLockedAt: number }
    | { ok: false; status: number; error: string }
  > {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    if (typeof open !== 'boolean') {
      return { ok: false, status: 400, error: 'Invalid public access state.' };
    }

    const prevSnapshot = this.captureStateSnapshot();
    this.publicAccessOpen = open;
    if (!open) {
      this.lastLockedAt = Date.now();
    }
    this.appendAudit(
      open ? 'platform-unlocked' : 'platform-locked',
      open
        ? 'Unlocked platform — anyone can host rooms without a pass'
        : 'Locked platform — Master PIN or Guest Pass required to host',
      open
        ? '已开放平台——所有人可直接开房，无需通行证'
        : '已锁定平台——开房需要主密码或访客通行证',
      'none'
    );

    try {
      await this.persistStateNow();
    } catch (err) {
      console.error('[HostAuth] Failed to persist public access toggle to Firestore:', err);
      this.restoreStateSnapshot(prevSnapshot);
      this.writeLocalBackupFile(this.buildStateRecord());
      return {
        ok: false,
        status: 503,
        error: 'Could not save platform access toggle to cloud storage. Please retry.',
      };
    }

    return {
      ok: true,
      publicAccessOpen: this.publicAccessOpen,
      lastLockedAt: this.lastLockedAt,
    };
  }

  private normalizeCode(raw: string): string {
    return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private hashGuestCode(normalizedCode: string): string {
    return crypto
      .createHmac('sha256', this.signingSecret)
      .update(`guest-pass:${normalizedCode}`)
      .digest('hex');
  }

  private hashGuestCodeScrypt(normalizedCode: string, salt: string): string {
    return crypto
      .scryptSync(`guest-pass:${normalizedCode}`, salt, 32, { N: 4096, r: 8, p: 1 })
      .toString('hex');
  }

  private matchesGuestPassCode(normalizedCode: string, pass: StoredGuestPass): boolean {
    if (pass.codeSalt) {
      const candidateHash = this.hashGuestCodeScrypt(normalizedCode, pass.codeSalt);
      return this.timingSafeEqualStr(candidateHash, pass.codeHash);
    }
    const legacyHash = this.hashGuestCode(normalizedCode);
    return this.timingSafeEqualStr(legacyHash, pass.codeHash);
  }

  private timingSafeEqualStr(a: string, b: string): boolean {
    const da = crypto.createHash('sha256').update(a).digest();
    const db = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(da, db);
  }

  private verifyScryptHash(pin: string, record: MasterPinHashRecord): boolean {
    try {
      const derived = crypto.scryptSync(pin, record.salt, 64);
      const expected = Buffer.from(record.hashHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  private verifyMasterPin(rawPin: string): boolean {
    const trimmed = rawPin.trim();
    if (!trimmed) return false;
    return this.verifyScryptHash(trimmed, this.activeMasterHash);
  }

  private checkRateLimit(clientKey: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    if (this.rateLimits.size > 500) {
      for (const [k, b] of this.rateLimits.entries()) {
        if (b.resetAt <= now) this.rateLimits.delete(k);
      }
    }
    const bucket = this.rateLimits.get(clientKey);
    if (!bucket || bucket.resetAt <= now) {
      return { allowed: true, retryAfterSec: 0 };
    }
    if (bucket.failures >= MAX_FAILURES_PER_WINDOW) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  private recordFailure(clientKey: string): void {
    const now = Date.now();
    const existing = this.rateLimits.get(clientKey);
    if (!existing || existing.resetAt <= now) {
      this.rateLimits.set(clientKey, { failures: 1, resetAt: now + RATE_WINDOW_MS });
      return;
    }
    existing.failures += 1;
  }

  private clearFailures(clientKey: string): void {
    this.rateLimits.delete(clientKey);
  }

  private signToken(payload: HostSessionPayload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(body)
      .digest('base64url');
    return `${body}.${sig}`;
  }

  public verifyToken(token?: string | null): HostSessionPayload | null {
    if (!token || typeof token !== 'string') return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const body = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    if (!body || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(body)
      .digest('base64url');
    if (!this.timingSafeEqualStr(sig, expectedSig)) return null;

    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as HostSessionPayload;
      if (!parsed || !parsed.jti || !parsed.role || typeof parsed.exp !== 'number') return null;
      if (Date.now() > parsed.exp) return null;
      if (this.revokedTokens.has(parsed.jti)) return null;
      if (
        parsed.scope === 'owner-admin' &&
        this.ownerSessionsRevokedBefore > 0 &&
        parsed.iat < this.ownerSessionsRevokedBefore
      ) {
        return null;
      }
      if (parsed.passId) {
        if (this.revokedPassIds.has(parsed.passId)) return null;
        const pass = this.guestPasses.get(parsed.passId);
        if (!pass || pass.revoked || Date.now() > pass.expiresAt) return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  public claimInitialMasterPin(
    _rawPin: string,
    _clientKey: string
  ): { ok: false; status: number; error: string } {
    return {
      ok: false,
      status: 403,
      error: 'Master PIN is fixed across all devices and can only be changed in Owner Settings.',
    };
  }

  public async changeMasterPin(
    token: string | null | undefined,
    newRawPin: string
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    const pin = typeof newRawPin === 'string' ? newRawPin.trim() : '';
    if (pin.length < 4 || pin.length > 24) {
      return { ok: false, status: 400, error: 'New PIN must be 4 to 24 characters.' };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hashHex = crypto.scryptSync(pin, salt, 64).toString('hex');
    const nextRecord: MasterPinHashRecord = { salt, hashHex, updatedAt: Date.now() };

    const prevSnapshot = this.captureStateSnapshot();
    this.activeMasterHash = nextRecord;
    this.appendAudit(
      'pin-changed',
      'Owner Master PIN was changed',
      '管理员主密码已更新',
      'none'
    );

    try {
      await this.persistStateNow(nextRecord);
    } catch (err) {
      console.error('[HostAuth] Failed to persist Master PIN change to Firestore:', err);
      this.restoreStateSnapshot(prevSnapshot);
      this.writeLocalBackupFile(this.buildStateRecord());
      return {
        ok: false,
        status: 503,
        error: 'Could not save Master PIN change to cloud storage. Please retry.',
      };
    }

    return { ok: true };
  }

  private recordFailedPinAttemptAudit(scope: HostSessionScope): void {
    // CRITICAL: Never log the attempted PIN or code itself — only the scope attempted.
    const scopeEn = scope === 'owner-admin' ? 'Owner Settings' : 'Room Host Unlock';
    const scopeZh = scope === 'owner-admin' ? '管理员设置' : '开房解锁';
    this.appendAudit(
      'pin-verify-failed',
      `Failed PIN verification attempt (scope: ${scopeEn})`,
      `密码验证失败（范围：${scopeZh}）`,
      'debounced'
    );
  }

  public verifyCode(
    rawCode: string,
    clientKey: string,
    opts?: { requireMaster?: boolean; userAgent?: string | null }
  ):
    | {
        ok: true;
        token: string;
        role: HostAuthRole;
        scope: HostSessionScope;
        issuedAt: number;
        expiresAt: number;
        passLabel?: string;
        singleUse?: boolean;
      }
    | { ok: false; status: number; error: string } {
    const requireMaster = Boolean(opts?.requireMaster);
    const scope: HostSessionScope = requireMaster ? 'owner-admin' : 'room-host';
    const rate = this.checkRateLimit(clientKey);
    if (!rate.allowed) {
      return {
        ok: false,
        status: 429,
        error: `Too many attempts. Try again in ${rate.retryAfterSec}s.`,
      };
    }

    if (!this.isMasterConfigured()) {
      return {
        ok: false,
        status: 409,
        error: 'Master PIN has not been set up yet.',
      };
    }

    const input = typeof rawCode === 'string' ? rawCode.trim() : '';
    if (!input) {
      return {
        ok: false,
        status: 400,
        error: requireMaster
          ? 'Enter your Owner Master PIN.'
          : 'Enter your Master PIN or Guest Pass.',
      };
    }

    // 1. Check Master PIN first
    if (this.verifyMasterPin(input)) {
      this.clearFailures(clientKey);
      const now = Date.now();
      const exp = now + SESSION_TTL_MS;
      const jti = crypto.randomUUID();
      const token = this.signToken({
        jti,
        role: 'master',
        scope,
        iat: now,
        exp,
      });
      if (scope === 'owner-admin') {
        this.pruneExpiredOwnerSessions();
        this.ownerSessions.set(jti, {
          jti,
          issuedAt: now,
          expiresAt: exp,
          scope: 'owner-admin',
          userAgentSummary: summarizeUserAgent(opts?.userAgent),
        });
        this.schedulePersist();
      }
      return { ok: true, token, role: 'master', scope, issuedAt: now, expiresAt: exp };
    }

    if (requireMaster) {
      this.recordFailure(clientKey);
      this.recordFailedPinAttemptAudit(scope);
      return {
        ok: false,
        status: 401,
        error: 'Invalid Owner Master PIN.',
      };
    }

    // 2. Check disposable Guest Pass codes
    const normalized = this.normalizeCode(input);
    if (normalized.length >= 6) {
      const now = Date.now();
      for (const pass of this.guestPasses.values()) {
        if (!this.matchesGuestPassCode(normalized, pass)) continue;
        if (pass.revoked) {
          this.recordFailure(clientKey);
          this.recordFailedPinAttemptAudit(scope);
          return { ok: false, status: 401, error: 'This Guest Pass has been revoked.' };
        }
        if (now > pass.expiresAt) {
          this.recordFailure(clientKey);
          this.recordFailedPinAttemptAudit(scope);
          return { ok: false, status: 401, error: 'This Guest Pass has expired.' };
        }
        if (pass.mode === 'single-use' && (pass.usesRemaining ?? 0) <= 0) {
          this.recordFailure(clientKey);
          this.recordFailedPinAttemptAudit(scope);
          return { ok: false, status: 401, error: 'This 1-time Guest Pass has already been used.' };
        }

        if (pass.mode === 'single-use') {
          pass.usesRemaining = 0;
          pass.usedAt = now;
          this.schedulePersist();
        }

        this.clearFailures(clientKey);
        const exp = Math.min(pass.expiresAt, now + SESSION_TTL_MS);
        const token = this.signToken({
          jti: crypto.randomUUID(),
          role: 'guest',
          scope: 'room-host',
          passId: pass.id,
          label: pass.label,
          singleUse: pass.mode === 'single-use',
          iat: now,
          exp,
        });
        return {
          ok: true,
          token,
          role: 'guest',
          scope: 'room-host',
          issuedAt: now,
          expiresAt: exp,
          passLabel: pass.label,
          singleUse: pass.mode === 'single-use',
        };
      }
    }

    this.recordFailure(clientKey);
    this.recordFailedPinAttemptAudit(scope);
    return {
      ok: false,
      status: 401,
      error: 'Invalid PIN or Guest Pass.',
    };
  }

  public consumeRoomCreation(
    token?: string | null
  ):
    | { ok: true; session: HostSessionPayload }
    | { ok: false; code: 'MAINTENANCE_MODE' | 'HOST_AUTH_REQUIRED'; error: string } {
    if (this.maintenance.enabled) {
      return {
        ok: false,
        code: 'MAINTENANCE_MODE',
        error: this.maintenance.messageEn || DEFAULT_MAINTENANCE_CONFIG.messageEn,
      };
    }
    if (this.publicAccessOpen) {
      const existingSession = this.verifyToken(token);
      const now = Date.now();
      return {
        ok: true,
        session: existingSession ?? {
          jti: 'public-open',
          role: 'guest',
          scope: 'room-host',
          iat: now,
          exp: now + SESSION_TTL_MS,
        },
      };
    }

    const session = this.verifyToken(token);
    if (!session || session.scope === 'owner-admin' || session.iat < this.lastLockedAt) {
      return {
        ok: false,
        code: 'HOST_AUTH_REQUIRED',
        error: 'Host unlock required. Enter Master PIN or a Guest Pass.',
      };
    }
    if (session.singleUse) {
      if (this.consumedSingleUseTokens.has(session.jti)) {
        return {
          ok: false,
          code: 'HOST_AUTH_REQUIRED',
          error: 'Your 1-time Guest Pass already created a room. Ask the owner for a new pass.',
        };
      }
      this.consumedSingleUseTokens.add(session.jti);
    }
    return { ok: true, session };
  }

  public revokeSessionToken(token?: string | null): void {
    const session = this.verifyToken(token);
    if (session) {
      this.revokedTokens.add(session.jti);
      if (this.ownerSessions.delete(session.jti) || session.scope === 'owner-admin') {
        this.schedulePersist();
      }
    }
  }

  public listOwnerSessions(
    token: string | null | undefined
  ):
    | { ok: true; sessions: OwnerSessionSummary[] }
    | { ok: false; status: number; error: string } {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    this.pruneExpiredOwnerSessions();
    if (!this.ownerSessions.has(session.jti)) {
      this.ownerSessions.set(session.jti, {
        jti: session.jti,
        issuedAt: session.iat,
        expiresAt: session.exp,
        scope: 'owner-admin',
        userAgentSummary: 'Current session',
      });
    }
    const sessions: OwnerSessionSummary[] = Array.from(this.ownerSessions.values())
      .sort((a, b) => b.issuedAt - a.issuedAt)
      .map((s) => ({
        ...s,
        isCurrent: s.jti === session.jti,
      }));
    return { ok: true, sessions };
  }

  public async revokeOwnerSession(
    token: string | null | undefined,
    targetJti: string
  ): Promise<
    { ok: true; revokedCurrent: boolean } | { ok: false; status: number; error: string }
  > {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    const cleanJti = typeof targetJti === 'string' ? targetJti.trim() : '';
    if (!cleanJti || cleanJti.length > 128) {
      return { ok: false, status: 400, error: 'Invalid session ID.' };
    }
    this.pruneExpiredOwnerSessions();
    const target = this.ownerSessions.get(cleanJti);
    if (!target) {
      return { ok: false, status: 404, error: 'Owner session not found.' };
    }

    const prevSnapshot = this.captureStateSnapshot();
    this.ownerSessions.delete(cleanJti);
    this.revokedTokens.add(cleanJti);
    const revokedCurrent = cleanJti === session.jti;
    this.appendAudit(
      'session-revoked',
      `Revoked owner session (${target.userAgentSummary})`,
      `撤销了管理员会话（${target.userAgentSummary}）`,
      'none'
    );

    try {
      await this.persistStateNow();
    } catch (err) {
      console.error('[HostAuth] Failed to persist owner session revocation to Firestore:', err);
      this.restoreStateSnapshot(prevSnapshot);
      this.writeLocalBackupFile(this.buildStateRecord());
      return {
        ok: false,
        status: 503,
        error: 'Could not save session revocation to cloud storage. Please retry.',
      };
    }

    return { ok: true, revokedCurrent };
  }

  public async revokeAllOwnerSessions(
    token: string | null | undefined
  ): Promise<
    { ok: true; revokedCount: number } | { ok: false; status: number; error: string }
  > {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }

    this.pruneExpiredOwnerSessions();
    const prevSnapshot = this.captureStateSnapshot();
    const allJtis = new Set<string>(this.ownerSessions.keys());
    allJtis.add(session.jti);
    for (const jti of allJtis) {
      this.revokedTokens.add(jti);
    }
    this.ownerSessions.clear();
    this.ownerSessionsRevokedBefore = Math.max(this.ownerSessionsRevokedBefore, Date.now());

    const revokedCount = allJtis.size;
    this.appendAudit(
      'sessions-revoked-all',
      `Signed out all owner sessions (${revokedCount} revoked)`,
      `已从所有设备注销管理员会话（共撤销 ${revokedCount} 个）`,
      'none'
    );

    try {
      await this.persistStateNow();
    } catch (err) {
      console.error('[HostAuth] Failed to persist sign-out-everywhere to Firestore:', err);
      this.restoreStateSnapshot(prevSnapshot);
      this.writeLocalBackupFile(this.buildStateRecord());
      return {
        ok: false,
        status: 503,
        error: 'Could not save session revocation to cloud storage. Please retry.',
      };
    }

    return { ok: true, revokedCount };
  }

  private generatePassCode(): string {
    const bytes = crypto.randomBytes(8);
    let chars = '';
    for (let i = 0; i < 8; i++) {
      chars += PASS_ALPHABET[bytes[i] % PASS_ALPHABET.length];
    }
    return `GP-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
  }

  public async createGuestPass(
    token: string | null | undefined,
    opts: { label?: string; mode?: GuestPassMode; hours?: number }
  ): Promise<
    { ok: true; pass: GuestPassSummary; code: string } | { ok: false; status: number; error: string }
  > {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master PIN sign-in required to create Guest Passes.' };
    }

    this.pruneOldPasses();
    const mode: GuestPassMode = opts.mode === 'timed' ? 'timed' : 'single-use';
    const rawHours = Number(opts.hours);
    const allowedHours = mode === 'single-use' ? 2 : [1, 4, 12, 24].includes(rawHours) ? rawHours : 4;

    const cleanLabel =
      typeof opts.label === 'string' && opts.label.trim()
        ? opts.label.trim().slice(0, 24)
        : mode === 'single-use'
        ? '1-Time Friend'
        : `${allowedHours}h Party Pass`;

    const code = this.generatePassCode();
    const normalized = this.normalizeCode(code);
    const codeSalt = crypto.randomBytes(16).toString('hex');
    const codeHash = this.hashGuestCodeScrypt(normalized, codeSalt);
    const now = Date.now();
    const expiresAt =
      mode === 'single-use' ? now + SINGLE_USE_PASS_TTL_MS : now + allowedHours * 60 * 60 * 1000;

    const id = crypto.randomUUID();
    const stored: StoredGuestPass = {
      id,
      label: cleanLabel,
      codeHint: `GP-••••-${code.slice(-4)}`,
      mode,
      durationHours: allowedHours,
      usesRemaining: mode === 'single-use' ? 1 : null,
      createdAt: now,
      expiresAt,
      revoked: false,
      usedAt: null,
      codeHash,
      codeSalt,
    };

    const prevSnapshot = this.captureStateSnapshot();
    this.guestPasses.set(id, stored);
    this.appendAudit(
      'pass-minted',
      `Created Guest Pass "${cleanLabel}" (${mode === 'single-use' ? '1-time' : `${allowedHours}h`})`,
      `生成了访客通行证「${cleanLabel}」（${mode === 'single-use' ? '单次' : `${allowedHours}小时`}）`,
      'none'
    );

    try {
      await this.persistStateNow();
    } catch (err) {
      console.error('[HostAuth] Failed to persist newly minted Guest Pass to Firestore:', err);
      this.restoreStateSnapshot(prevSnapshot);
      this.writeLocalBackupFile(this.buildStateRecord());
      return {
        ok: false,
        status: 503,
        error: 'Could not save Guest Pass to cloud storage. Please retry.',
      };
    }

    const { codeHash: _ignoredHash, codeSalt: _ignoredSalt, ...summary } = stored;
    return { ok: true, pass: summary, code };
  }

  public listGuestPasses(
    token: string | null | undefined
  ):
    | {
        ok: true;
        passes: GuestPassSummary[];
        usingEnvPin: boolean;
        publicAccessOpen: boolean;
        lastLockedAt: number;
      }
    | { ok: false; status: number; error: string } {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    this.pruneOldPasses();
    const passes = Array.from(this.guestPasses.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(({ codeHash: _ignoredHash, codeSalt: _ignoredSalt, ...summary }) => summary);
    return {
      ok: true,
      passes,
      usingEnvPin: this.isUsingEnvPin(),
      publicAccessOpen: this.publicAccessOpen,
      lastLockedAt: this.lastLockedAt,
    };
  }

  public async revokeGuestPass(
    token: string | null | undefined,
    passId: string
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    const pass = this.guestPasses.get(passId);
    if (!pass) {
      return { ok: false, status: 404, error: 'Guest Pass not found.' };
    }

    const prevSnapshot = this.captureStateSnapshot();
    pass.revoked = true;
    this.revokedPassIds.add(passId);
    this.appendAudit(
      'pass-revoked',
      `Revoked Guest Pass "${pass.label}"`,
      `撤销了访客通行证「${pass.label}」`,
      'none'
    );

    try {
      await this.persistStateNow();
    } catch (err) {
      console.error('[HostAuth] Failed to persist Guest Pass revocation to Firestore:', err);
      this.restoreStateSnapshot(prevSnapshot);
      this.writeLocalBackupFile(this.buildStateRecord());
      return {
        ok: false,
        status: 503,
        error: 'Could not save Guest Pass revocation to cloud storage. Please retry.',
      };
    }

    return { ok: true };
  }

  private pruneOldPasses(): void {
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    for (const [id, pass] of this.guestPasses.entries()) {
      if (pass.createdAt < cutoff && (pass.revoked || Date.now() > pass.expiresAt)) {
        this.guestPasses.delete(id);
        this.revokedPassIds.delete(id);
      }
    }
    if (this.consumedSingleUseTokens.size > 2000) {
      this.consumedSingleUseTokens.clear();
    }
    if (this.revokedTokens.size > MAX_PERSISTED_REVOKED_TOKENS * 2) {
      const recent = Array.from(this.revokedTokens).slice(-MAX_PERSISTED_REVOKED_TOKENS);
      this.revokedTokens.clear();
      for (const jti of recent) {
        this.revokedTokens.add(jti);
      }
    }
  }
}

export const hostAuth = new HostAuthService();
