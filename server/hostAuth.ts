import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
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
  | 'host-transferred';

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

export interface PlatformConfig {
  disabledGameIds: GameId[];
  featuredGameIds: GameId[];
  defaults: PlatformDefaults;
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

const DEFAULT_PLATFORM_DEFAULTS: PlatformDefaults = {
  botDifficulty: 'chill',
  roomMode: null,
  mutatorsAllowed: true,
  frenzyAllowed: true,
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
]);

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OWNER_AUTH_DATA_DIR = path.resolve(CURRENT_DIR, '..', 'data');
const OWNER_AUTH_FILE = path.join(OWNER_AUTH_DATA_DIR, 'owner-auth.json');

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

class HostAuthService {
  private readonly signingSecret: string;
  private activeMasterHash: MasterPinHashRecord;
  private readonly guestPasses = new Map<string, StoredGuestPass>();
  private readonly consumedSingleUseTokens = new Set<string>();
  private readonly revokedTokens = new Set<string>();
  private readonly revokedPassIds = new Set<string>();
  private readonly rateLimits = new Map<string, RateBucket>();
  private publicAccessOpen = false;
  private lastLockedAt = Date.now();
  private disabledGameIds: GameId[] = [];
  private disabledGameIdSet = new Set<GameId>();
  private featuredGameIds: GameId[] = [];
  private platformDefaults: PlatformDefaults = { ...DEFAULT_PLATFORM_DEFAULTS };
  private auditLog: OwnerAuditEntry[] = [];

  constructor() {
    this.signingSecret =
      (process.env.HOST_AUTH_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
    const persisted = this.loadPersistedMasterHash();
    this.activeMasterHash = persisted ?? DEFAULT_MASTER_PIN_HASH;
    this.publicAccessOpen = Boolean(persisted?.publicAccessOpen);
    this.lastLockedAt =
      typeof persisted?.lastLockedAt === 'number' && Number.isFinite(persisted.lastLockedAt)
        ? persisted.lastLockedAt
        : Date.now();
    this.disabledGameIds = sanitizePersistedGameIds(persisted?.disabledGameIds);
    this.disabledGameIdSet = new Set<GameId>(this.disabledGameIds);
    this.featuredGameIds = sanitizePersistedGameIds(persisted?.featuredGameIds)
      .filter((id) => !this.disabledGameIdSet.has(id))
      .slice(0, MAX_FEATURED_GAMES);
    this.platformDefaults = sanitizePersistedDefaults(persisted?.defaults);
    this.auditLog = sanitizePersistedAuditLog(persisted?.auditLog);
  }

  private loadPersistedMasterHash(): MasterPinHashRecord | null {
    try {
      if (!fs.existsSync(OWNER_AUTH_FILE)) return null;
      const raw = fs.readFileSync(OWNER_AUTH_FILE, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (isValidHashRecord(parsed)) {
        return {
          salt: parsed.salt,
          hashHex: parsed.hashHex,
          updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : undefined,
          publicAccessOpen:
            typeof parsed.publicAccessOpen === 'boolean' ? parsed.publicAccessOpen : false,
          lastLockedAt:
            typeof parsed.lastLockedAt === 'number' ? parsed.lastLockedAt : undefined,
          disabledGameIds: sanitizePersistedGameIds(parsed.disabledGameIds),
          featuredGameIds: sanitizePersistedGameIds(parsed.featuredGameIds),
          defaults: sanitizePersistedDefaults(parsed.defaults),
          auditLog: sanitizePersistedAuditLog(parsed.auditLog),
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  private persistMasterHash(record?: MasterPinHashRecord): void {
    try {
      const base = record ?? this.activeMasterHash;
      const toSave: MasterPinHashRecord = {
        salt: base.salt,
        hashHex: base.hashHex,
        updatedAt: base.updatedAt ?? Date.now(),
        publicAccessOpen: this.publicAccessOpen,
        lastLockedAt: this.lastLockedAt,
        disabledGameIds: [...this.disabledGameIds],
        featuredGameIds: [...this.featuredGameIds],
        defaults: { ...this.platformDefaults },
        auditLog: this.auditLog.slice(-MAX_AUDIT_ENTRIES),
      };
      this.activeMasterHash = toSave;
      fs.mkdirSync(OWNER_AUTH_DATA_DIR, { recursive: true, mode: 0o700 });
      const tmpFile = path.join(
        OWNER_AUTH_DATA_DIR,
        `.owner-auth-${crypto.randomBytes(6).toString('hex')}.tmp`
      );
      fs.writeFileSync(tmpFile, JSON.stringify(toSave, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpFile, OWNER_AUTH_FILE);
    } catch (err) {
      console.warn('[HostAuth] Could not persist updated Owner Auth state to disk:', err);
    }
  }

  private appendAudit(kind: OwnerAuditKind, detailEn: string, detailZh: string, persist = true): void {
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
    if (persist) {
      this.persistMasterHash();
    }
  }

  public recordOwnerAudit(kind: OwnerAuditKind, detailEn: string, detailZh: string): void {
    this.appendAudit(kind, detailEn, detailZh, true);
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

  public getPlatformConfig(): PlatformConfig {
    return {
      disabledGameIds: [...this.disabledGameIds],
      featuredGameIds: [...this.featuredGameIds],
      defaults: { ...this.platformDefaults },
    };
  }

  public updateGameLibrary(
    token: string | null | undefined,
    payload: { disabledGameIds?: unknown; featuredGameIds?: unknown }
  ):
    | { ok: true; config: PlatformConfig }
    | { ok: false; status: number; error: string } {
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

    this.disabledGameIds = nextDisabled;
    this.disabledGameIdSet = nextDisabledSet;
    this.featuredGameIds = nextFeatured;

    this.appendAudit(
      'game-library-changed',
      `Updated game library (${nextDisabled.length} disabled, ${nextFeatured.length} featured)`,
      `更新了游戏库（已禁用 ${nextDisabled.length} 款，精选 ${nextFeatured.length} 款）`,
      true
    );

    return {
      ok: true,
      config: this.getPlatformConfig(),
    };
  }

  public updatePlatformDefaults(
    token: string | null | undefined,
    payload: {
      botDifficulty?: unknown;
      roomMode?: unknown;
      mutatorsAllowed?: unknown;
      frenzyAllowed?: unknown;
    }
  ):
    | { ok: true; defaults: PlatformDefaults; config: PlatformConfig }
    | { ok: false; status: number; error: string } {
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
      true
    );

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

  public setPublicAccess(
    token: string | null | undefined,
    open: boolean
  ):
    | { ok: true; publicAccessOpen: boolean; lastLockedAt: number }
    | { ok: false; status: number; error: string } {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    if (typeof open !== 'boolean') {
      return { ok: false, status: 400, error: 'Invalid public access state.' };
    }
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
      true
    );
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

  public changeMasterPin(
    token: string | null | undefined,
    newRawPin: string
  ): { ok: true } | { ok: false; status: number; error: string } {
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
    this.activeMasterHash = nextRecord;
    this.appendAudit(
      'pin-changed',
      'Owner Master PIN was changed',
      '管理员主密码已更新',
      false
    );
    this.persistMasterHash(nextRecord);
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
      true
    );
  }

  public verifyCode(
    rawCode: string,
    clientKey: string,
    opts?: { requireMaster?: boolean }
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
      const token = this.signToken({
        jti: crypto.randomUUID(),
        role: 'master',
        scope,
        iat: now,
        exp,
      });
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
      const candidateHash = this.hashGuestCode(normalized);
      const now = Date.now();
      for (const pass of this.guestPasses.values()) {
        if (!this.timingSafeEqualStr(candidateHash, pass.codeHash)) continue;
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

  public consumeRoomCreation(token?: string | null): { ok: true; session: HostSessionPayload } | { ok: false; error: string } {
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
      return { ok: false, error: 'Host unlock required. Enter Master PIN or a Guest Pass.' };
    }
    if (session.singleUse) {
      if (this.consumedSingleUseTokens.has(session.jti)) {
        return {
          ok: false,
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
    }
  }

  private generatePassCode(): string {
    const bytes = crypto.randomBytes(8);
    let chars = '';
    for (let i = 0; i < 8; i++) {
      chars += PASS_ALPHABET[bytes[i] % PASS_ALPHABET.length];
    }
    return `GP-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
  }

  public createGuestPass(
    token: string | null | undefined,
    opts: { label?: string; mode?: GuestPassMode; hours?: number }
  ): { ok: true; pass: GuestPassSummary; code: string } | { ok: false; status: number; error: string } {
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
      codeHash: this.hashGuestCode(normalized),
    };

    this.guestPasses.set(id, stored);
    this.appendAudit(
      'pass-minted',
      `Created Guest Pass "${cleanLabel}" (${mode === 'single-use' ? '1-time' : `${allowedHours}h`})`,
      `生成了访客通行证「${cleanLabel}」（${mode === 'single-use' ? '单次' : `${allowedHours}小时`}）`,
      true
    );
    const { codeHash: _ignored, ...summary } = stored;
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
      .map(({ codeHash: _ignored, ...summary }) => summary);
    return {
      ok: true,
      passes,
      usingEnvPin: this.isUsingEnvPin(),
      publicAccessOpen: this.publicAccessOpen,
      lastLockedAt: this.lastLockedAt,
    };
  }

  public revokeGuestPass(
    token: string | null | undefined,
    passId: string
  ): { ok: true } | { ok: false; status: number; error: string } {
    const session = this.verifyOwnerAdminToken(token);
    if (!session) {
      return { ok: false, status: 403, error: 'Master authorization required.' };
    }
    const pass = this.guestPasses.get(passId);
    if (!pass) {
      return { ok: false, status: 404, error: 'Guest Pass not found.' };
    }
    pass.revoked = true;
    this.revokedPassIds.add(passId);
    this.appendAudit(
      'pass-revoked',
      `Revoked Guest Pass "${pass.label}"`,
      `撤销了访客通行证「${pass.label}」`,
      true
    );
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
    if (this.revokedTokens.size > 2000) {
      this.revokedTokens.clear();
    }
  }
}

export const hostAuth = new HostAuthService();
