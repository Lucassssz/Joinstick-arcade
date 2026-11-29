import { Component, type ErrorInfo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  BarChart3,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Crown,
  Dices,
  Eye,
  EyeOff,
  Flame,
  Gamepad2,
  History,
  KeyRound,
  Laptop,
  Library,
  Lock,
  LogOut,
  MessageSquareText,
  Monitor,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Square,
  Star,
  Ticket,
  Trash2,
  Unlock,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  changeMasterPin,
  clearHostAuthSession,
  clearOwnerAdminSession,
  closeActiveRoomByOwner,
  createGuestPass,
  fetchOwnerAuditLog,
  fetchOwnerRoomsDashboard,
  fetchOwnerSessions,
  fetchOwnerStats,
  fetchPlatformConfig,
  forceEndMatchByOwner,
  HostAuthApiError,
  listGuestPasses,
  revokeAllOwnerSessions,
  revokeGuestPass,
  revokeOwnerSession,
  setPlatformPublicAccess,
  transferRoomHostByOwner,
  updateOwnerGameLibrary,
  updateOwnerMaintenance,
  updateOwnerPlatformDefaults,
  useOwnerAdminSession,
  usePlatformConfig,
  usePublicAccessOpen,
  type GuestPassMode,
  type GuestPassSummary,
  type OwnerActiveRoomSummary,
  type OwnerAuditEntry,
  type OwnerAuditKind,
  type OwnerAuditResponse,
  type OwnerRoomsDashboard,
  type OwnerSessionSummary,
  type PlatformDefaults,
  type PlatformStatsDashboard,
  type RoomActivityEvent,
} from '../lib/hostAuth';
import { GAME_CATALOG, GAME_PACK_GROUPS, getGameMeta } from '../shared/games';
import { getLocalizedGameMeta, useLanguage } from '../lib/i18n';
import type { GameId, RoomStatus } from '../shared/types';
import { GameThumbnail } from './GameThumbnail';

// =============================================================================
// Error Boundary — Guarantees Owner Settings can NEVER crash the whole app
// =============================================================================
interface OwnerBoundaryProps {
  onClose: () => void;
  lang: 'en' | 'zh';
  children: ReactNode;
}

interface OwnerBoundaryState {
  hasError: boolean;
}

class OwnerSettingsErrorBoundary extends Component<OwnerBoundaryProps, OwnerBoundaryState> {
  state: OwnerBoundaryState = { hasError: false };

  static getDerivedStateFromError(): OwnerBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[OwnerSettings] Caught render error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      const isZh = this.props.lang === 'zh';
      return (
        <div className="p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#FF4D2E]/15 border border-[#FF4D2E]/40 text-[#FF4D2E] flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display text-lg font-extrabold text-white">
              {isZh ? '房主设置遇到了一点小问题' : 'Owner Settings Hit a Snag'}
            </h3>
            <p className="text-xs text-[#9CA3AF]">
              {isZh
                ? '页面已自动拦截异常，点击下方按钮即可重新加载面板。'
                : 'The panel recovered safely. Reload Owner Settings or close and reopen it.'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false })}
              className="h-10 px-4 rounded-xl bg-[#00C2FF] hover:bg-[#38D1FF] text-[#07131D] text-xs font-extrabold cursor-pointer"
            >
              {isZh ? '重新加载面板' : 'Reload Panel'}
            </button>
            <button
              type="button"
              onClick={this.props.onClose}
              className="h-10 px-4 rounded-xl bg-[#1E2636] hover:bg-[#273145] text-white text-xs font-bold cursor-pointer"
            >
              {isZh ? '关闭' : 'Close'}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Safe Formatting & Lookup Helpers
// =============================================================================
interface GuestPassManagerModalProps {
  open: boolean;
  onClose: () => void;
  onRequestReauth?: () => void;
}

type OwnerTab = 'rooms' | 'games' | 'access' | 'security';

function formatRelativeAgo(timestamp: number, now: number, lang: 'en' | 'zh'): string {
  if (!Number.isFinite(timestamp) || !Number.isFinite(now)) {
    return lang === 'zh' ? '刚刚' : 'just now';
  }
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 10) return lang === 'zh' ? '刚刚' : 'just now';
  if (diffSec < 60) return lang === 'zh' ? `${diffSec}秒前` : `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return lang === 'zh' ? `${diffMin}分钟前` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return lang === 'zh' ? `${diffHr}小时前` : `${diffHr}h ago`;
}

function formatElapsedDuration(createdAt: number, now: number, lang: 'en' | 'zh'): string {
  if (!Number.isFinite(createdAt) || !Number.isFinite(now)) {
    return lang === 'zh' ? '0 分钟' : '0m';
  }
  const totalSec = Math.max(0, Math.floor((now - createdAt) / 1000));
  if (totalSec < 60) return lang === 'zh' ? `${totalSec} 秒` : `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  if (mins < 60) return lang === 'zh' ? `${mins} 分钟` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return lang === 'zh' ? `${hrs} 小时 ${remMins} 分` : `${hrs}h ${remMins}m`;
}

function safeFormatClockTime(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '--:--:--';
  try {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

function safeFormatLocaleDateTime(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '--';
  try {
    return new Date(timestamp).toLocaleString([], {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--';
  }
}

function safeFormatExpiry(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '--:--';
  try {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '--:--';
  }
}

function safeResolveGameName(gameId: GameId | string | undefined, lang: 'en' | 'zh'): string {
  try {
    if (gameId) {
      const base = getGameMeta(gameId as GameId);
      if (base) {
        return getLocalizedGameMeta(base, lang).name;
      }
    }
  } catch {
    // Fallback below
  }
  return typeof gameId === 'string' && gameId.trim() ? gameId : lang === 'zh' ? '未知游戏' : 'Unknown Game';
}

const FORCE_ENDABLE_STATUSES = new Set<RoomStatus>([
  'PLAYING',
  'PAUSED',
  'BRIEFING',
  'COUNTDOWN',
  'VOTING',
]);

// =============================================================================
// GuestPassManagerModal (OwnerSettingsModal)
// =============================================================================
export function GuestPassManagerModal({
  open,
  onClose,
  onRequestReauth,
}: GuestPassManagerModalProps) {
  const { lang, t } = useLanguage();
  const session = useOwnerAdminSession();
  const publicAccessOpen = usePublicAccessOpen();
  const platformConfig = usePlatformConfig();

  const [activeTab, setActiveTab] = useState<OwnerTab>('rooms');

  // Active Rooms Dashboard & Room Detail Drawer State (Job 3)
  const [dashboard, setDashboard] = useState<OwnerRoomsDashboard>({
    rooms: [],
    recentActivity: [],
    serverTime: Date.now(),
  });
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [closingRoomCode, setClosingRoomCode] = useState<string | null>(null);
  const [confirmCloseCode, setConfirmCloseCode] = useState<string | null>(null);
  const [expandedActivityRoom, setExpandedActivityRoom] = useState<string | null>(null);
  const [selectedRoomCode, setSelectedRoomCode] = useState<string | null>(null);
  const [confirmForceEndCode, setConfirmForceEndCode] = useState<string | null>(null);
  const [forcingEndCode, setForcingEndCode] = useState<string | null>(null);
  const [transferTargetPlayerId, setTransferTargetPlayerId] = useState<string>('');
  const [confirmTransferCode, setConfirmTransferCode] = useState<string | null>(null);
  const [transferringHostCode, setTransferringHostCode] = useState<string | null>(null);
  const [drawerNotice, setDrawerNotice] = useState<string | null>(null);

  // Game Library Control State (Job 1)
  const [gameSearchQuery, setGameSearchQuery] = useState('');
  const [collapsedPacks, setCollapsedPacks] = useState<Record<string, boolean>>({});
  const [savingGames, setSavingGames] = useState(false);

  // Platform Defaults State (Job 5)
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [defaultsSavedMsg, setDefaultsSavedMsg] = useState<string | null>(null);

  // Insights Stats State (Job A1)
  const [statsData, setStatsData] = useState<PlatformStatsDashboard>({
    totalToday: 0,
    totalLast7Days: 0,
    dailyTotals: {},
    byGame: {},
    topGames: [],
    zeroFinishGames: [],
  });
  const [loadingStats, setLoadingStats] = useState(false);

  // Maintenance Mode State (Job A3)
  const [maintDraftEn, setMaintDraftEn] = useState(platformConfig.maintenance.messageEn);
  const [maintDraftZh, setMaintDraftZh] = useState(platformConfig.maintenance.messageZh);
  const [savingMaintenance, setSavingMaintenance] = useState(false);
  const [maintenanceSavedMsg, setMaintenanceSavedMsg] = useState<string | null>(null);

  // Owner Sessions State (Job A2)
  const [ownerSessions, setOwnerSessions] = useState<OwnerSessionSummary[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [revokingSessionJti, setRevokingSessionJti] = useState<string | null>(null);
  const [confirmSignOutAll, setConfirmSignOutAll] = useState(false);
  const [revokingAllSessions, setRevokingAllSessions] = useState(false);

  // Access, Sharing & Guest Passes State
  const [passes, setPasses] = useState<GuestPassSummary[]>([]);
  const [loadingPasses, setLoadingPasses] = useState(false);
  const [revokingPassId, setRevokingPassId] = useState<string | null>(null);
  const [togglingPublicAccess, setTogglingPublicAccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [platformShareMessage, setPlatformShareMessage] = useState<string | null>(null);
  const [platformShareLang, setPlatformShareLang] = useState<'en' | 'zh'>(lang);

  const [friendLabel, setFriendLabel] = useState('');
  const [passMode, setPassMode] = useState<GuestPassMode>('single-use');
  const [timedHours, setTimedHours] = useState<number>(4);
  const [creating, setCreating] = useState(false);
  const [latestCreated, setLatestCreated] = useState<{
    code: string;
    pass: GuestPassSummary;
    recipientName: string | null;
  } | null>(null);
  const [generatedMessage, setGeneratedMessage] = useState<string | null>(null);
  const [guestInviteLang, setGuestInviteLang] = useState<'en' | 'zh'>(lang);
  const [copiedTarget, setCopiedTarget] = useState<'code' | 'message' | 'platform' | null>(null);

  // Master PIN Security & Audit Log State (Job 4)
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [showNewPin, setShowNewPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  const [pinSavedMsg, setPinSavedMsg] = useState<string | null>(null);
  const [pinErrorMsg, setPinErrorMsg] = useState<string | null>(null);
  const [auditData, setAuditData] = useState<OwnerAuditResponse>({
    entries: [],
    failedAttempts24h: 0,
  });
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Refs to avoid effect dependency loops & prevent unmounted state updates
  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);
  const defaultsSavedTimerRef = useRef<number | null>(null);
  const maintSavedTimerRef = useRef<number | null>(null);
  const langRef = useRef(lang);
  langRef.current = lang;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const selectedRoomCodeRef = useRef(selectedRoomCode);
  selectedRoomCodeRef.current = selectedRoomCode;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      if (defaultsSavedTimerRef.current !== null) {
        window.clearTimeout(defaultsSavedTimerRef.current);
        defaultsSavedTimerRef.current = null;
      }
      if (maintSavedTimerRef.current !== null) {
        window.clearTimeout(maintSavedTimerRef.current);
        maintSavedTimerRef.current = null;
      }
    };
  }, []);

  // Close drawer first, then modal on Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedRoomCodeRef.current) {
          setSelectedRoomCode(null);
          setConfirmForceEndCode(null);
          setConfirmTransferCode(null);
          setDrawerNotice(null);
        } else {
          onCloseRef.current();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const refreshPasses = useCallback(async () => {
    if (!mountedRef.current) return;
    setLoadingPasses(true);
    try {
      const data = await listGuestPasses();
      if (!mountedRef.current) return;
      setPasses(Array.isArray(data.passes) ? data.passes : []);
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof HostAuthApiError && err.isAuthError) {
        setErrorMsg(null);
        return;
      }
      setErrorMsg(
        err instanceof Error
          ? err.message
          : langRef.current === 'zh'
          ? '加载访客口令失败'
          : 'Failed to load guest passes'
      );
    } finally {
      if (mountedRef.current) setLoadingPasses(false);
    }
  }, []);

  const refreshDashboard = useCallback(async (silent = false) => {
    if (!mountedRef.current) return;
    if (!silent) setLoadingDashboard(true);
    try {
      const snap = await fetchOwnerRoomsDashboard();
      if (!mountedRef.current) return;
      setDashboard({
        rooms: Array.isArray(snap.rooms) ? snap.rooms : [],
        recentActivity: Array.isArray(snap.recentActivity) ? snap.recentActivity : [],
        serverTime: typeof snap.serverTime === 'number' && Number.isFinite(snap.serverTime)
          ? snap.serverTime
          : Date.now(),
      });
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof HostAuthApiError && err.isAuthError) {
        setErrorMsg(null);
        return;
      }
      if (!silent) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : langRef.current === 'zh'
            ? '加载活跃房间失败'
            : 'Failed to load active rooms'
        );
      }
    } finally {
      if (mountedRef.current && !silent) setLoadingDashboard(false);
    }
  }, []);

  const refreshStats = useCallback(async (silent = false) => {
    if (!mountedRef.current) return;
    if (!silent) setLoadingStats(true);
    try {
      const res = await fetchOwnerStats();
      if (!mountedRef.current) return;
      setStatsData(res);
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof HostAuthApiError && err.isAuthError) {
        setErrorMsg(null);
        return;
      }
      if (!silent) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : langRef.current === 'zh'
            ? '加载游戏数据统计失败'
            : 'Failed to load match insights'
        );
      }
    } finally {
      if (mountedRef.current && !silent) setLoadingStats(false);
    }
  }, []);

  const refreshSessions = useCallback(async (silent = false) => {
    if (!mountedRef.current) return;
    if (!silent) setLoadingSessions(true);
    try {
      const list = await fetchOwnerSessions();
      if (!mountedRef.current) return;
      setOwnerSessions(list);
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof HostAuthApiError && err.isAuthError) {
        setErrorMsg(null);
        return;
      }
      if (!silent) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : langRef.current === 'zh'
            ? '加载管理员会话列表失败'
            : 'Failed to load owner sessions'
        );
      }
    } finally {
      if (mountedRef.current && !silent) setLoadingSessions(false);
    }
  }, []);

  const refreshAuditLog = useCallback(async (silent = false) => {
    if (!mountedRef.current) return;
    if (!silent) setLoadingAudit(true);
    try {
      const res = await fetchOwnerAuditLog();
      if (!mountedRef.current) return;
      setAuditData({
        entries: Array.isArray(res.entries) ? res.entries : [],
        failedAttempts24h:
          typeof res.failedAttempts24h === 'number' ? res.failedAttempts24h : 0,
      });
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof HostAuthApiError && err.isAuthError) {
        setErrorMsg(null);
        return;
      }
      if (!silent) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : langRef.current === 'zh'
            ? '加载操作记录失败'
            : 'Failed to load activity log'
        );
      }
    } finally {
      if (mountedRef.current && !silent) setLoadingAudit(false);
    }
  }, []);

  const isMasterAuthenticated = session?.role === 'master';

  // Reset transient state & fetch fresh data only when modal opens or master auth transitions
  useEffect(() => {
    if (!open || !isMasterAuthenticated) return;
    setErrorMsg(null);
    setLatestCreated(null);
    setGeneratedMessage(null);
    setPlatformShareMessage(null);
    setPlatformShareLang(langRef.current);
    setGuestInviteLang(langRef.current);
    setCopiedTarget(null);
    setNewPin('');
    setConfirmNewPin('');
    setShowNewPin(false);
    setShowConfirmPin(false);
    setPinSavedMsg(null);
    setPinErrorMsg(null);
    setConfirmCloseCode(null);
    setSelectedRoomCode(null);
    setConfirmForceEndCode(null);
    setConfirmTransferCode(null);
    setDrawerNotice(null);
    setDefaultsSavedMsg(null);
    setMaintenanceSavedMsg(null);
    setConfirmSignOutAll(false);
    setRevokingPassId(null);
    void refreshPasses();
    void refreshDashboard(false);
    void refreshStats(false);
    void refreshSessions(false);
    void refreshAuditLog(false);
    void fetchPlatformConfig()
      .then((cfg) => {
        if (!mountedRef.current) return;
        setMaintDraftEn(cfg.maintenance.messageEn);
        setMaintDraftZh(cfg.maintenance.messageZh);
      })
      .catch(() => {});
  }, [open, isMasterAuthenticated, refreshPasses, refreshDashboard, refreshStats, refreshSessions, refreshAuditLog]);

  // Auto-poll active rooms & live activity every 3 seconds while Owner Settings is open
  useEffect(() => {
    if (!open || !isMasterAuthenticated) return;
    const timer = window.setInterval(() => {
      void refreshDashboard(true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [open, isMasterAuthenticated, refreshDashboard]);

  // Derived sets for Game Library tab (Job 1)
  const disabledGameSet = useMemo(
    () => new Set<GameId>(platformConfig.disabledGameIds),
    [platformConfig.disabledGameIds]
  );
  const featuredGameSet = useMemo(
    () => new Set<GameId>(platformConfig.featuredGameIds),
    [platformConfig.featuredGameIds]
  );

  const filteredPackGroups = useMemo(() => {
    const q = gameSearchQuery.trim().toLowerCase();
    return GAME_PACK_GROUPS.map((pack) => {
      const items = pack.games
        .map((raw) => {
          const en = getLocalizedGameMeta(raw, 'en');
          const zh = getLocalizedGameMeta(raw, 'zh');
          return { raw, en, zh };
        })
        .filter(({ raw, en, zh }) => {
          if (!q) return true;
          return [
            raw.id,
            raw.name,
            raw.category,
            en.name,
            en.category,
            zh.name,
            zh.category,
            pack.nameEn,
            pack.nameZh,
          ]
            .join(' ')
            .toLowerCase()
            .includes(q);
        });
      return { pack, items };
    }).filter((entry) => entry.items.length > 0);
  }, [gameSearchQuery]);

  // Keep selected room synced with live polling; clear drawer if room closed
  const selectedRoom: OwnerActiveRoomSummary | null = useMemo(() => {
    if (!selectedRoomCode) return null;
    const rooms = Array.isArray(dashboard.rooms) ? dashboard.rooms : [];
    return rooms.find((r) => r.code === selectedRoomCode) ?? null;
  }, [selectedRoomCode, dashboard.rooms]);

  useEffect(() => {
    if (!selectedRoom) {
      setTransferTargetPlayerId('');
      setConfirmForceEndCode(null);
      setConfirmTransferCode(null);
      return;
    }
    const eligibleHumans = (Array.isArray(selectedRoom.players) ? selectedRoom.players : []).filter(
      (p) => !p.isBot && p.connected && !p.isHost
    );
    if (eligibleHumans.length === 0) {
      setTransferTargetPlayerId('');
    } else if (!eligibleHumans.some((p) => p.id === transferTargetPlayerId)) {
      setTransferTargetPlayerId(eligibleHumans[0].id);
    }
  }, [selectedRoom, transferTargetPlayerId]);

  if (!open) return null;

  const scheduleCopiedClear = (target: 'code' | 'message' | 'platform') => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setCopiedTarget((prev) => (prev === target ? null : prev));
      }
      copyTimerRef.current = null;
    }, 2000);
  };

  const copyTextToClipboard = async (
    text: string,
    target: 'code' | 'message' | 'platform'
  ) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('Clipboard API unavailable');
      }
      if (!mountedRef.current) return;
      setCopiedTarget(target);
      scheduleCopiedClear(target);
    } catch {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(textarea);
        if (ok && mountedRef.current) {
          setCopiedTarget(target);
          scheduleCopiedClear(target);
        }
      } catch {
        if (mountedRef.current) setCopiedTarget(null);
      }
    }
  };

  const handleTogglePublicAccess = async () => {
    if (togglingPublicAccess) return;
    setTogglingPublicAccess(true);
    setErrorMsg(null);
    try {
      await setPlatformPublicAccess(!publicAccessOpen);
      if (mountedRef.current) void refreshAuditLog(true);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : t('Failed to update platform lock state.', '更新平台开放状态失败。')
        );
      }
    } finally {
      if (mountedRef.current) setTogglingPublicAccess(false);
    }
  };

  const handleCloseActiveRoom = async (code: string) => {
    if (closingRoomCode) return;
    setClosingRoomCode(code);
    setErrorMsg(null);
    try {
      await closeActiveRoomByOwner(code);
      if (!mountedRef.current) return;
      setConfirmCloseCode(null);
      if (selectedRoomCode === code) {
        setSelectedRoomCode(null);
        setDrawerNotice(null);
      }
      await refreshDashboard(false);
      void refreshAuditLog(true);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error ? err.message : t('Failed to close room.', '关闭房间失败。')
        );
      }
    } finally {
      if (mountedRef.current) setClosingRoomCode(null);
    }
  };

  const handleForceEndMatch = async (code: string) => {
    if (forcingEndCode) return;
    setForcingEndCode(code);
    setErrorMsg(null);
    setDrawerNotice(null);
    try {
      const res = await forceEndMatchByOwner(code);
      if (!mountedRef.current) return;
      setConfirmForceEndCode(null);
      setDrawerNotice(
        res.nextStatus === 'RESULTS'
          ? t('Match ended — room moved to Results.', '对局已强制结束，房间已进入结算界面。')
          : t('Match cancelled — room returned to Lobby.', '已取消当前流程，房间已返回大厅。')
      );
      await refreshDashboard(false);
      void refreshAuditLog(true);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error ? err.message : t('Failed to end match.', '强制结束对局失败。')
        );
      }
    } finally {
      if (mountedRef.current) setForcingEndCode(null);
    }
  };

  const handleTransferHost = async (code: string, playerId: string) => {
    if (transferringHostCode || !playerId) return;
    setTransferringHostCode(code);
    setErrorMsg(null);
    setDrawerNotice(null);
    try {
      const res = await transferRoomHostByOwner(code, playerId);
      if (!mountedRef.current) return;
      setConfirmTransferCode(null);
      setDrawerNotice(
        t(
          `Host control transferred to ${res.toPlayerName}.`,
          `已将房主权限移交给 ${res.toPlayerName}。`
        )
      );
      await refreshDashboard(false);
      void refreshAuditLog(true);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error ? err.message : t('Failed to transfer host.', '移交房主失败。')
        );
      }
    } finally {
      if (mountedRef.current) setTransferringHostCode(null);
    }
  };

  const commitGameLibraryUpdate = async (
    nextDisabled: GameId[],
    nextFeatured: GameId[]
  ) => {
    if (savingGames) return;
    setSavingGames(true);
    setErrorMsg(null);
    try {
      await updateOwnerGameLibrary({
        disabledGameIds: nextDisabled,
        featuredGameIds: nextFeatured,
      });
      if (mountedRef.current) void refreshAuditLog(true);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : t('Failed to update game library.', '更新游戏库配置失败。')
        );
      }
    } finally {
      if (mountedRef.current) setSavingGames(false);
    }
  };

  const handleToggleGameDisabled = (gameId: GameId) => {
    const nextDisabled = new Set<GameId>(platformConfig.disabledGameIds);
    let nextFeatured = [...platformConfig.featuredGameIds];
    if (nextDisabled.has(gameId)) {
      nextDisabled.delete(gameId);
    } else {
      nextDisabled.add(gameId);
      nextFeatured = nextFeatured.filter((id) => id !== gameId);
    }
    void commitGameLibraryUpdate(Array.from(nextDisabled), nextFeatured);
  };

  const handleToggleGameFeatured = (gameId: GameId) => {
    if (disabledGameSet.has(gameId)) return;
    const exists = featuredGameSet.has(gameId);
    if (!exists && platformConfig.featuredGameIds.length >= 5) return;
    const nextFeatured = exists
      ? platformConfig.featuredGameIds.filter((id) => id !== gameId)
      : [...platformConfig.featuredGameIds, gameId];
    void commitGameLibraryUpdate(platformConfig.disabledGameIds, nextFeatured);
  };

  const handleTogglePackDisabled = (packGameIds: GameId[], disableAll: boolean) => {
    const nextDisabled = new Set<GameId>(platformConfig.disabledGameIds);
    let nextFeatured = [...platformConfig.featuredGameIds];
    if (disableAll) {
      const packSet = new Set<GameId>(packGameIds);
      for (const id of packGameIds) nextDisabled.add(id);
      nextFeatured = nextFeatured.filter((id) => !packSet.has(id));
    } else {
      for (const id of packGameIds) nextDisabled.delete(id);
    }
    void commitGameLibraryUpdate(Array.from(nextDisabled), nextFeatured);
  };

  const handleResetGameLibrary = () => {
    void commitGameLibraryUpdate([], []);
  };

  const handleUpdateDefaults = async (patch: Partial<PlatformDefaults>) => {
    if (savingDefaults) return;
    setSavingDefaults(true);
    setErrorMsg(null);
    setDefaultsSavedMsg(null);
    try {
      await updateOwnerPlatformDefaults(patch);
      if (!mountedRef.current) return;
      setDefaultsSavedMsg(t('Defaults saved for new rooms.', '已保存，将应用于新创建的房间。'));
      if (defaultsSavedTimerRef.current !== null) {
        window.clearTimeout(defaultsSavedTimerRef.current);
      }
      defaultsSavedTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setDefaultsSavedMsg(null);
        defaultsSavedTimerRef.current = null;
      }, 2400);
      void refreshAuditLog(true);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : t('Failed to update platform defaults.', '保存默认配置失败。')
        );
      }
    } finally {
      if (mountedRef.current) setSavingDefaults(false);
    }
  };

  const handleSaveMaintenance = async (nextEnabled?: boolean) => {
    if (savingMaintenance) return;
    setSavingMaintenance(true);
    setErrorMsg(null);
    setMaintenanceSavedMsg(null);
    try {
      const targetEnabled =
        typeof nextEnabled === 'boolean' ? nextEnabled : platformConfig.maintenance.enabled;
      const updated = await updateOwnerMaintenance({
        enabled: targetEnabled,
        messageEn: maintDraftEn,
        messageZh: maintDraftZh,
      });
      if (!mountedRef.current) return;
      setMaintDraftEn(updated.maintenance.messageEn);
      setMaintDraftZh(updated.maintenance.messageZh);
      setMaintenanceSavedMsg(
        updated.maintenance.enabled
          ? t('Maintenance mode enabled.', '维护模式已开启。')
          : t('Maintenance settings saved.', '维护设置已保存。')
      );
      if (maintSavedTimerRef.current !== null) {
        window.clearTimeout(maintSavedTimerRef.current);
      }
      maintSavedTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setMaintenanceSavedMsg(null);
        maintSavedTimerRef.current = null;
      }, 2400);
      void refreshAuditLog(true);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : t('Failed to update maintenance mode.', '更新维护模式失败。')
        );
      }
    } finally {
      if (mountedRef.current) setSavingMaintenance(false);
    }
  };

  const handleRevokeSession = async (jti: string) => {
    if (revokingSessionJti || revokingAllSessions) return;
    setRevokingSessionJti(jti);
    setErrorMsg(null);
    try {
      const res = await revokeOwnerSession(jti);
      if (!mountedRef.current) return;
      if (!res.revokedCurrent) {
        await refreshSessions(false);
        void refreshAuditLog(true);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error ? err.message : t('Failed to revoke session.', '撤销会话失败。')
        );
      }
    } finally {
      if (mountedRef.current) setRevokingSessionJti(null);
    }
  };

  const handleRevokeAllSessions = async () => {
    if (revokingAllSessions || revokingSessionJti) return;
    setRevokingAllSessions(true);
    setErrorMsg(null);
    try {
      await revokeAllOwnerSessions();
      if (!mountedRef.current) return;
      setConfirmSignOutAll(false);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : t('Failed to sign out all devices.', '全设备注销失败。')
        );
      }
    } finally {
      if (mountedRef.current) setRevokingAllSessions(false);
    }
  };

  const handleGeneratePlatformShareMessage = (targetLang: 'en' | 'zh' = platformShareLang) => {
    const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const totalGames = Math.max(0, GAME_CATALOG.length - platformConfig.disabledGameIds.length);

    const msg =
      targetLang === 'zh'
        ? [
            `快来一起玩 Cloostick Arcade 街机派对！🎮🔥`,
            `内置 ${totalGames} 款多人派对、棋盘与卡牌小游戏，无需下载 App，手机扫码秒变无线手柄！`,
            '',
            ...(appUrl ? [`游戏入口：${appUrl}`] : []),
            publicAccessOpen
              ? '开放状态：当前全员免密开放，直接打开链接即可创建「大屏房间」或「无大屏掌机房」！'
              : '加入方式：打开链接后点击「手机加入游戏」输入 4 位房间码即可开玩；如需自己开房请找我领取访客口令！',
            '',
            '支持电视/电脑大屏 + 手机手柄，也支持随时随地纯手机掌机联机，快拉上朋友开局吧！',
          ].join('\n')
        : [
            `Come play Cloostick Arcade! 🎮🔥`,
            `${totalGames} multiplayer party, arcade, board & card games right in your browser — zero downloads, just use your phone as a wireless controller!`,
            '',
            ...(appUrl ? [`Play here: ${appUrl}`] : []),
            publicAccessOpen
              ? 'Access: Platform is currently open to everyone — jump in and start a Host Monitor or Pocket Mode room anytime!'
              : 'How to join: Open the link and tap "Join with Phone" with a 4-letter room code — or ask me for a Guest Pass if you want to host your own room!',
            '',
            'Host on any TV/laptop or play phone-only in Pocket Mode. Let’s get game night started!',
          ].join('\n');

    setPlatformShareLang(targetLang);
    setPlatformShareMessage(msg);
    setCopiedTarget(null);
  };

  const handleCreatePass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    const recipientName = friendLabel.trim() || null;
    setCreating(true);
    setErrorMsg(null);
    try {
      const created = await createGuestPass({
        label: recipientName || undefined,
        mode: passMode,
        hours: timedHours,
      });
      if (!mountedRef.current) return;
      setLatestCreated({ code: created.code, pass: created.pass, recipientName });
      setGeneratedMessage(null);
      setFriendLabel('');
      setCopiedTarget(null);
      await refreshPasses();
      void refreshAuditLog(true);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error ? err.message : t('Could not create pass', '生成口令失败')
        );
      }
    } finally {
      if (mountedRef.current) setCreating(false);
    }
  };

  const handleCopyCode = () => {
    if (!latestCreated) return;
    void copyTextToClipboard(latestCreated.code, 'code');
  };

  const handleGenerateGuestMessage = (targetLang: 'en' | 'zh' = guestInviteLang) => {
    if (!latestCreated) return;
    const { code, pass, recipientName } = latestCreated;
    const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const expiresLabel = safeFormatExpiry(pass.expiresAt);

    const msg =
      targetLang === 'zh'
        ? [
            recipientName
              ? `嗨 ${recipientName}！这是你的 Cloostick Arcade 访客临时口令，可以用来开房带大家一起玩：`
              : `嗨！这是你的 Cloostick Arcade 访客临时口令，可以用来开房带大家一起玩：`,
            '',
            `访客口令：${code}`,
            pass.mode === 'single-use'
              ? `有效规则：单次开房有效（过期时间 ${expiresLabel}）`
              : `有效规则：${pass.durationHours} 小时内无限开房（过期时间 ${expiresLabel}）`,
            ...(appUrl ? [`游戏入口：${appUrl}`] : []),
            '',
            '使用方法：',
            '1. 打开上方链接，选择「大屏主持端」或「掌机开房模式」。',
            '2. 在解锁弹窗中输入上方访客口令，即可创建房间游玩！',
          ].join('\n')
        : [
            recipientName
              ? `Hey ${recipientName}! Here is your Cloostick Arcade Guest Pass to host a game room:`
              : `Hey! Here is your Cloostick Arcade Guest Pass to host a game room:`,
            '',
            `Guest Pass: ${code}`,
            pass.mode === 'single-use'
              ? `Validity: 1-Time Room Unlock (expires ${expiresLabel})`
              : `Validity: ${pass.durationHours}h Party Pass (expires ${expiresLabel})`,
            ...(appUrl ? [`Play here: ${appUrl}`] : []),
            '',
            'How to use:',
            '1. Open the link above and pick "Host Monitor" or "Pocket Mode".',
            '2. Enter the Guest Pass code when prompted to unlock and create a room.',
          ].join('\n');

    setGuestInviteLang(targetLang);
    setGeneratedMessage(msg);
    setCopiedTarget(null);
  };

  const handleRevoke = async (id: string) => {
    if (revokingPassId) return;
    setRevokingPassId(id);
    setErrorMsg(null);
    try {
      await revokeGuestPass(id);
      if (!mountedRef.current) return;
      await refreshPasses();
      void refreshAuditLog(true);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setErrorMsg(
          err instanceof Error ? err.message : t('Could not revoke pass', '吊销失败')
        );
      }
    } finally {
      if (mountedRef.current) setRevokingPassId(null);
    }
  };

  const trimmedNewPin = newPin.trim();
  const trimmedConfirmPin = confirmNewPin.trim();
  const isPinLengthValid = trimmedNewPin.length >= 4 && trimmedNewPin.length <= 24;
  const isPinMatched = trimmedNewPin.length > 0 && trimmedNewPin === trimmedConfirmPin;
  const canSavePin = isPinLengthValid && isPinMatched && !savingPin;

  const handleRotatePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPin) return;
    if (!isPinLengthValid) {
      setPinErrorMsg(t('New Master PIN must be 4 to 24 characters.', '新主密码长度需为 4–24 位。'));
      setPinSavedMsg(null);
      return;
    }
    if (!isPinMatched) {
      setPinErrorMsg(t('PIN confirmation does not match.', '两次输入的新密码不一致。'));
      setPinSavedMsg(null);
      return;
    }
    setSavingPin(true);
    setPinErrorMsg(null);
    setPinSavedMsg(null);
    try {
      await changeMasterPin(trimmedNewPin);
      if (!mountedRef.current) return;
      setNewPin('');
      setConfirmNewPin('');
      setShowNewPin(false);
      setShowConfirmPin(false);
      setPinSavedMsg(
        t(
          'Master PIN updated! All devices will now use your new PIN.',
          '房主主密码已更新！所有设备现在均需使用新密码。'
        )
      );
      void refreshAuditLog(true);
    } catch (err) {
      if (!mountedRef.current) return;
      if (!(err instanceof HostAuthApiError && err.isAuthError)) {
        setPinErrorMsg(
          err instanceof Error ? err.message : t('Failed to update Master PIN.', '修改主密码失败。')
        );
      }
    } finally {
      if (mountedRef.current) setSavingPin(false);
    }
  };

  const handleSignOut = () => {
    clearOwnerAdminSession();
    clearHostAuthSession();
    onClose();
  };

  const getPassStatus = (p: GuestPassSummary) => {
    if (p.revoked) {
      return {
        text: t('Revoked', '已吊销'),
        cls: 'bg-[#FF4D2E]/15 text-[#FF9B8A] border-[#FF4D2E]/35',
      };
    }
    if (p.mode === 'single-use' && (p.usesRemaining ?? 0) <= 0) {
      return {
        text: t('Used', '已使用'),
        cls: 'bg-[#242A36] text-[#9CA3AF] border-[#343C4D]',
      };
    }
    if (Number.isFinite(p.expiresAt) && Date.now() > p.expiresAt) {
      return {
        text: t('Expired', '已过期'),
        cls: 'bg-[#242A36] text-[#9CA3AF] border-[#343C4D]',
      };
    }
    return {
      text: t('Active', '生效中'),
      cls: 'bg-[#10D98B]/15 text-[#10D98B] border-[#10D98B]/40',
    };
  };

  const getRoomStatusBadge = (status: RoomStatus) => {
    switch (status) {
      case 'PLAYING':
        return {
          text: t('Playing', '对局中'),
          cls: 'bg-[#10D98B]/15 text-[#10D98B] border-[#10D98B]/45',
        };
      case 'COUNTDOWN':
      case 'BRIEFING':
        return {
          text: status === 'BRIEFING' ? t('Briefing', '规则说明') : t('Countdown', '倒计时'),
          cls: 'bg-[#FFB800]/15 text-[#FFB800] border-[#FFB800]/45',
        };
      case 'PAUSED':
        return {
          text: t('Paused', '已暂停'),
          cls: 'bg-[#FFB800]/15 text-[#FFD166] border-[#FFB800]/40',
        };
      case 'RESULTS':
        return {
          text: t('Results', '结算中'),
          cls: 'bg-[#A855F7]/15 text-[#D8B4FE] border-[#A855F7]/45',
        };
      case 'LOBBY':
        return {
          text: t('Lobby', '大厅选游'),
          cls: 'bg-[#00C2FF]/15 text-[#00C2FF] border-[#00C2FF]/45',
        };
      default:
        return {
          text: t('Setup', '准备阶段'),
          cls: 'bg-[#242A36] text-[#D1D5DB] border-[#343C4D]',
        };
    }
  };

  const getActivityDotColor = (kind: RoomActivityEvent['kind']) => {
    switch (kind) {
      case 'room-created':
        return 'bg-[#00C2FF]';
      case 'player-joined':
        return 'bg-[#10D98B]';
      case 'match-started':
        return 'bg-[#FFB800]';
      case 'match-finished':
        return 'bg-[#A855F7]';
      case 'room-closed':
        return 'bg-[#FF4D2E]';
      default:
        return 'bg-[#6B7280]';
    }
  };

  const renderRoomActivityIcon = (kind: RoomActivityEvent['kind']) => {
    switch (kind) {
      case 'room-created':
        return <Plus className="w-3.5 h-3.5 text-[#00C2FF]" />;
      case 'player-joined':
        return <Users className="w-3.5 h-3.5 text-[#10D98B]" />;
      case 'match-started':
        return <Play className="w-3.5 h-3.5 text-[#FFB800]" />;
      case 'match-finished':
        return <Check className="w-3.5 h-3.5 text-[#A855F7]" />;
      case 'room-closed':
        return <Power className="w-3.5 h-3.5 text-[#FF4D2E]" />;
      default:
        return <Activity className="w-3.5 h-3.5 text-[#9CA3AF]" />;
    }
  };

  const renderAuditKindIcon = (kind: OwnerAuditKind) => {
    switch (kind) {
      case 'pin-changed':
        return <KeyRound className="w-3.5 h-3.5 text-[#10D98B]" />;
      case 'pin-verify-failed':
        return <ShieldAlert className="w-3.5 h-3.5 text-[#FF4D2E]" />;
      case 'platform-locked':
        return <Lock className="w-3.5 h-3.5 text-[#FF9B8A]" />;
      case 'platform-unlocked':
        return <Unlock className="w-3.5 h-3.5 text-[#10D98B]" />;
      case 'pass-minted':
        return <Ticket className="w-3.5 h-3.5 text-[#00C2FF]" />;
      case 'pass-revoked':
        return <Trash2 className="w-3.5 h-3.5 text-[#FFB800]" />;
      case 'room-closed':
        return <Power className="w-3.5 h-3.5 text-[#FF4D2E]" />;
      case 'game-library-changed':
        return <Library className="w-3.5 h-3.5 text-[#FFB800]" />;
      case 'defaults-changed':
        return <SlidersHorizontal className="w-3.5 h-3.5 text-[#00C2FF]" />;
      case 'force-end-match':
        return <Square className="w-3.5 h-3.5 text-[#FFB800]" />;
      case 'host-transferred':
        return <ArrowRightLeft className="w-3.5 h-3.5 text-[#A855F7]" />;
      case 'session-revoked':
        return <LogOut className="w-3.5 h-3.5 text-[#FFB800]" />;
      case 'sessions-revoked-all':
        return <ShieldAlert className="w-3.5 h-3.5 text-[#FF4D2E]" />;
      case 'maintenance-on':
        return <Wrench className="w-3.5 h-3.5 text-[#FFB800]" />;
      case 'maintenance-off':
        return <Check className="w-3.5 h-3.5 text-[#10D98B]" />;
      default:
        return <History className="w-3.5 h-3.5 text-[#9CA3AF]" />;
    }
  };

  const safeRooms = Array.isArray(dashboard.rooms) ? dashboard.rooms : [];
  const safeRecentActivity = Array.isArray(dashboard.recentActivity)
    ? dashboard.recentActivity
    : [];
  const safePasses = Array.isArray(passes) ? passes : [];

  const totalOnlineHumans = safeRooms.reduce(
    (sum, r) => sum + (typeof r.connectedHumanCount === 'number' ? r.connectedHumanCount : 0),
    0
  );
  const totalBots = safeRooms.reduce(
    (sum, r) => sum + (typeof r.botCount === 'number' ? r.botCount : 0),
    0
  );
  const liveMatchesCount = safeRooms.filter(
    (r) => r.status === 'PLAYING' || r.status === 'COUNTDOWN' || r.status === 'BRIEFING'
  ).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('Owner Settings', '房主设置')}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-[#0B0E14]/85 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-2xl w-full rounded-3xl bg-[#151B26] border-2 border-[#2A354A] shadow-2xl text-left flex flex-col max-h-[90vh] overflow-hidden"
      >
        <OwnerSettingsErrorBoundary onClose={onClose} lang={lang}>
          {/* Sticky Top Header */}
          <div className="shrink-0 px-4 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-[#222B3B] bg-[#121722] space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#00C2FF]/15 border border-[#00C2FF]/40 text-[#00C2FF] flex items-center justify-center shrink-0">
                  <SlidersHorizontal className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-display text-lg sm:text-xl font-extrabold text-white truncate">
                      {t('Owner Settings', '房主设置')}
                    </h2>
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                        platformConfig.maintenance.enabled
                          ? 'bg-[#FFB800]/15 text-[#FFB800] border-[#FFB800]/45'
                          : publicAccessOpen
                          ? 'bg-[#10D98B]/15 text-[#10D98B] border-[#10D98B]/40'
                          : 'bg-[#FF4D2E]/15 text-[#FF9B8A] border-[#FF4D2E]/35'
                      }`}
                    >
                      {platformConfig.maintenance.enabled
                        ? t('Maintenance', '维护中')
                        : publicAccessOpen
                        ? t('Platform Open', '全员开放中')
                        : t('Invite Only', '邀请码模式')}
                    </span>
                  </div>
                  <p className="text-[11px] sm:text-xs text-[#9CA3AF] mt-0.5 truncate">
                    {t(
                      'Rooms, access controls, sharing, and Master PIN security.',
                      '活跃房间监控、访问权限、平台分享与主密码管理。'
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isMasterAuthenticated && (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    title={t('Sign Out Owner', '退出房主登录')}
                    className="h-9 px-2.5 sm:px-3 rounded-xl bg-[#1E2636] hover:bg-[#2A191B] border border-[#2C374C] hover:border-[#FF4D2E]/50 text-xs font-bold text-[#D1D5DB] hover:text-[#FF9B8A] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t('Sign Out', '退出')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('Close', '关闭')}
                  className="h-9 w-9 rounded-xl bg-[#1E2636] hover:bg-[#273145] border border-[#2C374C] text-[#9CA3AF] hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Always-Visible Global Platform Lock / Unlock Bar (Applies to All Devices) */}
            {isMasterAuthenticated && (
              <div
                className={`rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                  publicAccessOpen
                    ? 'bg-[#10D98B]/12 border-[#10D98B]/45'
                    : 'bg-[#0D1119] border-[#2A354A]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${
                      publicAccessOpen
                        ? 'bg-[#10D98B]/20 border-[#10D98B]/50 text-[#10D98B]'
                        : 'bg-[#FF4D2E]/15 border-[#FF4D2E]/40 text-[#FF4D2E]'
                    }`}
                  >
                    {publicAccessOpen ? (
                      <Unlock className="w-4 h-4" />
                    ) : (
                      <Lock className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-white truncate">
                      {publicAccessOpen
                        ? t('Unlocked on All Devices', '全设备已免密开放')
                        : t('Locked on All Devices (PIN Required)', '全设备已锁定（开房需密码）')}
                    </div>
                    <div className="text-[11px] text-[#9CA3AF] truncate">
                      {publicAccessOpen
                        ? t('Any phone or computer can host rooms freely', '任何手机或电脑均可直接创建房间')
                        : t('Every device must enter Master PIN or Guest Pass', '所有设备创建房间均需输入主密码或访客口令')}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={togglingPublicAccess}
                  onClick={() => void handleTogglePublicAccess()}
                  className={`tactile-btn h-9 px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                    publicAccessOpen
                      ? 'bg-[#FF4D2E] hover:bg-[#FF6145] text-white shadow-[0_2px_0_#B82E17]'
                      : 'bg-[#10D98B] hover:bg-[#22E89B] text-[#071A12] shadow-[0_2px_0_#0A915D]'
                  }`}
                >
                  {publicAccessOpen ? (
                    <Lock className="w-3.5 h-3.5" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {togglingPublicAccess
                      ? t('Syncing...', '同步中...')
                      : publicAccessOpen
                      ? t('Lock Platform', '锁定全平台')
                      : t('Unlock Platform', '解锁全平台')}
                  </span>
                </button>
              </div>
            )}

            {/* 4-Tab Navigation Bar */}
            {isMasterAuthenticated && (
              <div
                role="tablist"
                aria-label={t('Owner settings sections', '房主设置分区')}
                className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-2xl bg-[#0D1119] border border-[#222B3B]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'rooms'}
                  onClick={() => {
                    setActiveTab('rooms');
                    setErrorMsg(null);
                    void refreshStats(true);
                  }}
                  className={`h-10 px-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    activeTab === 'rooms'
                      ? 'bg-[#00C2FF] text-[#07131D] shadow-sm'
                      : 'text-[#9CA3AF] hover:text-white hover:bg-[#161C28]'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('Rooms', '房间')}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-black leading-none ${
                      activeTab === 'rooms'
                        ? 'bg-[#07131D]/20 text-[#07131D]'
                        : 'bg-[#1E2636] text-[#D1D5DB]'
                    }`}
                  >
                    {safeRooms.length}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'games'}
                  onClick={() => {
                    setActiveTab('games');
                    setErrorMsg(null);
                  }}
                  className={`h-10 px-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    activeTab === 'games'
                      ? 'bg-[#FFB800] text-[#14120B] shadow-sm'
                      : 'text-[#9CA3AF] hover:text-white hover:bg-[#161C28]'
                  }`}
                >
                  <Library className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('Games', '游戏库')}</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'access'}
                  onClick={() => {
                    setActiveTab('access');
                    setErrorMsg(null);
                  }}
                  className={`h-10 px-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    activeTab === 'access'
                      ? 'bg-[#FF4D2E] text-white shadow-sm'
                      : 'text-[#9CA3AF] hover:text-white hover:bg-[#161C28]'
                  }`}
                >
                  <Ticket className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('Access & Share', '权限与分享')}</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'security'}
                  onClick={() => {
                    setActiveTab('security');
                    setErrorMsg(null);
                    setPinErrorMsg(null);
                    void refreshSessions(false);
                    void refreshAuditLog(false);
                  }}
                  className={`h-10 px-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    activeTab === 'security'
                      ? 'bg-[#10D98B] text-[#071A12] shadow-sm'
                      : 'text-[#9CA3AF] hover:text-white hover:bg-[#161C28]'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('Master PIN', '主密码')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto arcade-scrollbar p-4 sm:p-6">
            {!isMasterAuthenticated ? (
              <div className="py-8 px-4 text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-[#FFB800]/15 border border-[#FFB800]/40 text-[#FFB800] flex items-center justify-center mx-auto">
                  <Lock className="w-6 h-6" />
                </div>
                <div className="space-y-1 max-w-sm mx-auto">
                  <h3 className="font-display text-lg font-extrabold text-white">
                    {t('Owner Session Locked', '房主会话已锁定或过期')}
                  </h3>
                  <p className="text-xs text-[#9CA3AF] leading-relaxed">
                    {t(
                      'Please unlock with your Owner Master PIN to view active rooms and manage platform settings.',
                      '请重新输入房主主密码以继续管理房间、访客口令与平台权限。'
                    )}
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2.5 pt-1">
                  {onRequestReauth && (
                    <button
                      type="button"
                      onClick={onRequestReauth}
                      className="tactile-btn h-10 px-5 rounded-xl bg-[#00C2FF] hover:bg-[#38D1FF] text-[#07131D] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-[0_3px_0_#0084B0] cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4" />
                      <span>{t('Unlock with Master PIN', '输入主密码解锁')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-10 px-4 rounded-xl bg-[#1E2636] hover:bg-[#273145] text-white text-xs font-bold cursor-pointer"
                  >
                    {t('Close', '关闭')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {errorMsg && (
                  <div className="rounded-xl bg-[#FF4D2E]/15 border border-[#FF4D2E]/40 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[#FF9B8A]">
                    <span>{errorMsg}</span>
                    <button
                      type="button"
                      onClick={() => setErrorMsg(null)}
                      aria-label={t('Dismiss error', '关闭提示')}
                      className="text-[#FF9B8A] hover:text-white shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* ========================================================= */}
                {/* TAB 1: ACTIVE ROOMS DASHBOARD & ROOM ACTIVITY             */}
                {/* ========================================================= */}
                {activeTab === 'rooms' && (
                  <div className="space-y-4">
                    {/* Summary Stats Bar */}
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-3">
                        <div className="text-[11px] font-semibold text-[#9CA3AF]">
                          {t('Active Rooms', '活跃房间')}
                        </div>
                        <div className="font-display text-2xl font-extrabold text-white mt-0.5">
                          {safeRooms.length}
                        </div>
                      </div>
                      <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-3">
                        <div className="text-[11px] font-semibold text-[#9CA3AF]">
                          {t('Online Players', '在线玩家')}
                        </div>
                        <div className="font-display text-2xl font-extrabold text-[#00C2FF] mt-0.5 flex items-baseline gap-1.5 flex-wrap">
                          <span>{totalOnlineHumans}</span>
                          {totalBots > 0 && (
                            <span className="text-xs font-semibold text-[#9CA3AF]">
                              +{totalBots} {t('AI', '机器人')}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-3">
                        <div className="text-[11px] font-semibold text-[#9CA3AF]">
                          {t('Live Matches', '进行中对局')}
                        </div>
                        <div className="font-display text-2xl font-extrabold text-[#10D98B] mt-0.5">
                          {liveMatchesCount}
                        </div>
                      </div>
                    </div>

                    {/* Active Rooms List Header */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-[#10D98B] animate-pulse" />
                        <span className="text-xs font-bold uppercase tracking-wider text-[#D1D5DB]">
                          {t('Live Room Dashboard', '实时活跃房间')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void refreshDashboard(false)}
                        disabled={loadingDashboard}
                        className="h-8 px-3 rounded-lg bg-[#1E2636] hover:bg-[#273145] border border-[#2C374C] text-xs font-bold text-[#00C2FF] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${loadingDashboard ? 'animate-spin' : ''}`}
                        />
                        <span>{t('Refresh', '刷新')}</span>
                      </button>
                    </div>

                    {/* Active Rooms Cards */}
                    {loadingDashboard && safeRooms.length === 0 ? (
                      <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-6 text-center text-xs text-[#9CA3AF]">
                        {t('Loading active rooms...', '正在加载活跃房间...')}
                      </div>
                    ) : safeRooms.length === 0 ? (
                      <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-6 text-center space-y-1.5">
                        <Gamepad2 className="w-7 h-7 text-[#4B5563] mx-auto" />
                        <div className="text-sm font-bold text-white">
                          {t('No Active Rooms Right Now', '当前暂无活跃房间')}
                        </div>
                        <p className="text-xs text-[#9CA3AF] max-w-sm mx-auto">
                          {t(
                            'Rooms created on Host Monitor or Pocket Mode will appear here live with player rosters and activity.',
                            '通过大屏主持端或掌机模式创建的房间将在此实时显示，可随时查看动态或手动关闭。'
                          )}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {safeRooms.map((room: OwnerActiveRoomSummary) => {
                          const badge = getRoomStatusBadge(room.status);
                          const gameName = safeResolveGameName(room.selectedGameId, lang);
                          const roomPlayers = Array.isArray(room.players) ? room.players : [];
                          const roomActivity = Array.isArray(room.activity) ? room.activity : [];
                          const isConfirming = confirmCloseCode === room.code;
                          const isClosing = closingRoomCode === room.code;
                          const isExpanded = expandedActivityRoom === room.code;

                          return (
                            <div
                              key={room.code}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                setSelectedRoomCode(room.code);
                                setDrawerNotice(null);
                                setConfirmForceEndCode(null);
                                setConfirmTransferCode(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedRoomCode(room.code);
                                  setDrawerNotice(null);
                                  setConfirmForceEndCode(null);
                                  setConfirmTransferCode(null);
                                }
                              }}
                              className="rounded-2xl bg-[#10141D] border border-[#263146] hover:border-[#00C2FF]/65 p-4 space-y-3 cursor-pointer transition-colors"
                            >
                              {/* Top Row: Room Code, Mode, Status, Close Action */}
                              <div className="flex flex-wrap items-start justify-between gap-2.5">
                                <div className="min-w-0 space-y-1.5">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-mono text-base font-black tracking-wider text-white bg-[#1B2333] border border-[#2E3B52] px-2.5 py-0.5 rounded-lg">
                                      {room.code}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-md bg-[#1B2333] border border-[#2A354A] text-[10px] font-bold text-[#CBD5E1] inline-flex items-center gap-1">
                                      {room.roomMode === 'pocket' ? (
                                        <Smartphone className="w-3 h-3 text-[#10D98B]" />
                                      ) : (
                                        <Monitor className="w-3 h-3 text-[#00C2FF]" />
                                      )}
                                      {room.roomMode === 'pocket'
                                        ? t('Pocket Mode', '掌机房')
                                        : t('Host Monitor', '大屏房')}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${badge.cls}`}
                                    >
                                      {badge.text}
                                    </span>
                                    {!room.hostConnected && (
                                      <span className="px-2 py-0.5 rounded-md bg-[#FF4D2E]/15 border border-[#FF4D2E]/40 text-[10px] font-bold text-[#FF9B8A]">
                                        {t('Host Offline', '房主离线')}
                                      </span>
                                    )}
                                  </div>

                                  <div className="text-xs text-[#D1D5DB] flex items-center gap-2 flex-wrap">
                                    <span className="font-semibold text-white">{gameName}</span>
                                    <span className="text-[#4B5563]">·</span>
                                    <span className="inline-flex items-center gap-1 text-[#9CA3AF]">
                                      <Users className="w-3.5 h-3.5 text-[#00C2FF]" />
                                      {room.connectedHumanCount ?? 0}/{room.humanCount ?? 0}{' '}
                                      {t('humans', '玩家')}
                                      {(room.botCount ?? 0) > 0 &&
                                        ` · ${room.botCount} ${t('AI', '机器人')}`}
                                    </span>
                                    <span className="text-[#4B5563]">·</span>
                                    <span className="text-[#9CA3AF]">
                                      {t('Active', '活跃')}{' '}
                                      {formatRelativeAgo(
                                        room.lastActivityAt,
                                        dashboard.serverTime,
                                        lang
                                      )}
                                    </span>
                                  </div>
                                </div>

                                {/* Inspect + Close Room Controls */}
                                <div
                                  className="flex items-center gap-1.5 shrink-0"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {isConfirming ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={isClosing}
                                        onClick={() => void handleCloseActiveRoom(room.code)}
                                        className="h-8 px-3 rounded-lg bg-[#FF4D2E] hover:bg-[#FF6145] text-white text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                                      >
                                        <Power className="w-3.5 h-3.5" />
                                        <span>
                                          {isClosing
                                            ? t('Closing...', '关闭中...')
                                            : t('Confirm', '确认关闭')}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isClosing}
                                        onClick={() => setConfirmCloseCode(null)}
                                        className="h-8 px-2.5 rounded-lg bg-[#1E2636] hover:bg-[#273145] text-xs font-bold text-[#D1D5DB] cursor-pointer"
                                      >
                                        {t('Cancel', '取消')}
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedRoomCode(room.code);
                                          setDrawerNotice(null);
                                          setConfirmForceEndCode(null);
                                          setConfirmTransferCode(null);
                                        }}
                                        className="h-8 px-2.5 rounded-lg bg-[#1E2636] hover:bg-[#273145] border border-[#2C374C] text-[#00C2FF] text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                      >
                                        <span>{t('Details', '详情')}</span>
                                        <ChevronRight className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmCloseCode(room.code)}
                                        className="h-8 px-3 rounded-lg bg-[#2A191B] hover:bg-[#FF4D2E] border border-[#FF4D2E]/45 text-[#FF9B8A] hover:text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                      >
                                        <Power className="w-3.5 h-3.5" />
                                        <span>{t('Close Room', '关闭房间')}</span>
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>

                              {/* Players Roster */}
                              {roomPlayers.length > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {roomPlayers.map((p) => (
                                    <span
                                      key={p.id}
                                      className={`px-2 py-1 rounded-lg bg-[#161C28] border text-[11px] font-semibold inline-flex items-center gap-1.5 ${
                                        p.connected || p.isBot
                                          ? 'border-[#2A354A] text-white'
                                          : 'border-[#242A36] text-[#6B7280] opacity-70'
                                      }`}
                                    >
                                      <span
                                        className="w-2 h-2 rounded-full shrink-0"
                                        style={{ backgroundColor: p.colorHex || '#00C2FF' }}
                                      />
                                      <span className="truncate max-w-[110px]">{p.name}</span>
                                      {p.isHost && (
                                        <Crown className="w-3 h-3 text-[#FFB800] shrink-0" />
                                      )}
                                      {p.isBot && (
                                        <Bot className="w-3 h-3 text-[#00C2FF] shrink-0" />
                                      )}
                                      {p.score > 0 && (
                                        <span className="font-mono text-[10px] text-[#10D98B]">
                                          {p.score}
                                        </span>
                                      )}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-[11px] text-[#6B7280]">
                                  {t('Waiting for players to scan QR code...', '等待玩家扫码加入中...')}
                                </div>
                              )}

                              {/* Room Activity Log */}
                              {roomActivity.length > 0 && (
                                <div className="pt-2.5 border-t border-[#1D2535] space-y-1.5">
                                  <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#9CA3AF] inline-flex items-center gap-1">
                                      <Activity className="w-3 h-3 text-[#00C2FF]" />
                                      {t('Room Activity', '房间动态')}
                                    </span>
                                    {roomActivity.length > 2 && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setExpandedActivityRoom(isExpanded ? null : room.code);
                                        }}
                                        className="text-[11px] font-semibold text-[#00C2FF] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                                      >
                                        <span>
                                          {isExpanded
                                            ? t('Show Less', '收起')
                                            : t(
                                                `All (${roomActivity.length})`,
                                                `展开全部 (${roomActivity.length})`
                                              )}
                                        </span>
                                        {isExpanded ? (
                                          <ChevronUp className="w-3 h-3" />
                                        ) : (
                                          <ChevronDown className="w-3 h-3" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                  <div className="space-y-1">
                                    {(isExpanded ? roomActivity : roomActivity.slice(0, 2)).map(
                                      (evt) => (
                                        <div
                                          key={evt.id}
                                          className="flex items-center justify-between gap-2 text-[11px]"
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            <span
                                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${getActivityDotColor(
                                                evt.kind
                                              )}`}
                                            />
                                            <span className="text-[#CBD5E1] truncate">
                                              {lang === 'zh' ? evt.summaryZh : evt.summaryEn}
                                            </span>
                                          </div>
                                          <span className="font-mono text-[10px] text-[#6B7280] shrink-0">
                                            {safeFormatClockTime(evt.timestamp)}
                                          </span>
                                        </div>
                                      )
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Recent Platform-Wide Activity Log */}
                    <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-[#9CA3AF] inline-flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5 text-[#00C2FF]" />
                          {t('Recent Room Activity Feed', '近期全局房间动态')}
                        </span>
                        <span className="text-[10px] text-[#6B7280]">
                          {t('Auto-updates every 3s', '每 3 秒自动刷新')}
                        </span>
                      </div>

                      {safeRecentActivity.length === 0 ? (
                        <div className="text-xs text-[#6B7280] py-2 text-center">
                          {t(
                            'No room activity recorded yet in this session.',
                            '本次启动暂未记录到房间活动。'
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1.5 max-h-44 overflow-y-auto arcade-scrollbar pr-1">
                          {safeRecentActivity.map((evt) => (
                            <div
                              key={evt.id}
                              className="flex items-center justify-between gap-2 text-xs py-1 border-b border-[#19202E] last:border-b-0"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${getActivityDotColor(
                                    evt.kind
                                  )}`}
                                />
                                <span className="font-mono text-[10px] font-bold text-[#9CA3AF] bg-[#182030] px-1.5 py-0.5 rounded shrink-0">
                                  {evt.roomCode}
                                </span>
                                <span className="text-[#D1D5DB] truncate">
                                  {lang === 'zh' ? evt.summaryZh : evt.summaryEn}
                                </span>
                              </div>
                              <span className="font-mono text-[10px] text-[#6B7280] shrink-0">
                                {safeFormatClockTime(evt.timestamp)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Platform Insights Counters (Job A1) */}
                    <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-4 space-y-3.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <BarChart3 className="w-4 h-4 text-[#FFB800]" />
                          <span className="text-xs font-extrabold uppercase tracking-wider text-white">
                            {t('Insights', '游玩统计')}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void refreshStats(false)}
                          disabled={loadingStats}
                          className="h-7 px-2.5 rounded-lg bg-[#1E2636] hover:bg-[#273145] border border-[#2C374C] text-[11px] font-bold text-[#00C2FF] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw className={`w-3 h-3 ${loadingStats ? 'animate-spin' : ''}`} />
                          <span>{t('Refresh', '刷新')}</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="rounded-xl bg-[#151B28] border border-[#242E42] p-3">
                          <div className="text-[11px] font-semibold text-[#9CA3AF]">
                            {t('Matches Today (UTC)', '今日对局（UTC）')}
                          </div>
                          <div className="font-display text-2xl font-extrabold text-[#FFB800] mt-0.5">
                            {statsData.totalToday}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#151B28] border border-[#242E42] p-3">
                          <div className="text-[11px] font-semibold text-[#9CA3AF]">
                            {t('Last 7 Days', '近 7 天对局')}
                          </div>
                          <div className="font-display text-2xl font-extrabold text-[#00C2FF] mt-0.5">
                            {statsData.totalLast7Days}
                          </div>
                        </div>
                      </div>

                      {/* Zero-Finish Early Warning List */}
                      {statsData.zeroFinishGames.length > 0 && (
                        <div className="rounded-xl bg-[#FFB800]/10 border border-[#FFB800]/40 p-3 space-y-1.5">
                          <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#FFD166]">
                            <AlertTriangle className="w-3.5 h-3.5 text-[#FFB800] shrink-0" />
                            <span>
                              {t(
                                'Started with 0 finishes (possible broken games):',
                                '仅开局未完成的游戏（建议检查是否异常）：'
                              )}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {statsData.zeroFinishGames.slice(0, 8).map((item) => (
                              <span
                                key={item.gameId}
                                className="px-2 py-0.5 rounded-md bg-[#161C28] border border-[#FFB800]/35 text-[11px] font-semibold text-[#FDE68A]"
                              >
                                {safeResolveGameName(item.gameId, lang)} · {item.started}{' '}
                                {t('starts', '次开局')}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Top 10 Games by Finished Count */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#9CA3AF]">
                          {t('Top 10 Games by Finishes', '完局数 Top 10 游戏')}
                        </div>
                        {loadingStats && statsData.topGames.length === 0 ? (
                          <div className="text-xs text-[#6B7280] py-3 text-center">
                            {t('Loading insights...', '正在加载统计数据...')}
                          </div>
                        ) : statsData.topGames.length === 0 ? (
                          <div className="rounded-xl bg-[#0D1119] border border-[#1E2636] p-3 text-center text-xs text-[#6B7280]">
                            {t(
                              'No room matches recorded yet. Play a match to populate insights.',
                              '暂未记录到房间对局，完成一场游戏后将在此展示统计。'
                            )}
                          </div>
                        ) : (
                          <div className="rounded-xl bg-[#0D1119] border border-[#1E2636] divide-y divide-[#1A2130]">
                            {statsData.topGames.map((row, idx) => (
                              <div
                                key={row.gameId}
                                className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="font-mono text-[11px] font-black text-[#6B7280] w-5 shrink-0">
                                    #{idx + 1}
                                  </span>
                                  <span className="font-semibold text-white truncate">
                                    {safeResolveGameName(row.gameId, lang)}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2.5 shrink-0 font-mono text-[11px]">
                                  <span className="text-[#9CA3AF]">
                                    {row.started} {t('start', '开')}
                                  </span>
                                  <span className="text-[#10D98B] font-bold">
                                    {row.finished} {t('fin', '完')}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-[#161C28] border border-[#242E42] text-[#00C2FF] font-bold min-w-[42px] text-center">
                                    {row.completionRate}%
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* ========================================================= */}
                {/* TAB 2: GAME LIBRARY CONTROL (JOB 1)                       */}
                {/* ========================================================= */}
                {activeTab === 'games' && (
                  <div className="space-y-4">
                    {/* Summary Header + Reset All */}
                    <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div>
                          <div className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-2">
                            <Library className="w-4 h-4 text-[#FFB800]" />
                            <span>{t('Game Library Control', '游戏库管理')}</span>
                          </div>
                          <div className="text-[11px] text-[#9CA3AF] mt-1 flex items-center gap-2 flex-wrap">
                            <span>
                              {t(
                                `${platformConfig.disabledGameIds.length} disabled · ${platformConfig.featuredGameIds.length} featured`,
                                `已禁用 ${platformConfig.disabledGameIds.length} 款 · 已精选 ${platformConfig.featuredGameIds.length}/5 款`
                              )}
                            </span>
                            <span className="text-[#4B5563]">·</span>
                            <span>
                              {t(
                                `${GAME_CATALOG.length - platformConfig.disabledGameIds.length}/${GAME_CATALOG.length} active`,
                                `${GAME_CATALOG.length - platformConfig.disabledGameIds.length}/${GAME_CATALOG.length} 款开放中`
                              )}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={
                            savingGames ||
                            (platformConfig.disabledGameIds.length === 0 &&
                              platformConfig.featuredGameIds.length === 0)
                          }
                          onClick={handleResetGameLibrary}
                          className="h-9 px-3 rounded-xl bg-[#1E2636] hover:bg-[#273145] border border-[#2C374C] text-xs font-bold text-[#D1D5DB] hover:text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{t('Reset all', '全部重置')}</span>
                        </button>
                      </div>

                      {/* Search Box */}
                      <div className="relative">
                        <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={gameSearchQuery}
                          onChange={(e) => setGameSearchQuery(e.target.value)}
                          placeholder={t(
                            `Search all ${GAME_CATALOG.length} games by English/Chinese name, pack, or category...`,
                            `按中英文名称、扩展包或分类搜索全部 ${GAME_CATALOG.length} 款游戏...`
                          )}
                          aria-label={t('Search game library', '搜索游戏库')}
                          className="w-full h-10 pl-9 pr-9 rounded-xl bg-[#0B0E14] border border-[#2A354A] focus:border-[#FFB800] focus:outline-none text-xs text-white placeholder:text-[#6B7280]"
                        />
                        {gameSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setGameSearchQuery('')}
                            aria-label={t('Clear search', '清除搜索')}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-white cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      <p className="text-[11px] text-[#6B7280] leading-relaxed">
                        {t(
                          'Disabled games are hidden from browse grids, search, 5-Game Cup, and Guide Bot. Feature up to 5 games to pin them first. Rooms already playing a disabled game finish undisturbed.',
                          '已禁用的游戏会从大厅列表、搜索、5 局杯赛和平台助手中隐藏；最多可精选 5 款游戏置顶展示。正在游玩该游戏的房间不会被打断。'
                        )}
                      </p>
                    </div>

                    {/* Grouped Pack List */}
                    {filteredPackGroups.length === 0 ? (
                      <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-8 text-center space-y-2">
                        <Gamepad2 className="w-7 h-7 text-[#4B5563] mx-auto" />
                        <div className="text-sm font-bold text-white">
                          {t('No matching games found', '没有找到匹配的游戏')}
                        </div>
                        <button
                          type="button"
                          onClick={() => setGameSearchQuery('')}
                          className="h-8 px-3 rounded-lg bg-[#1E2636] hover:bg-[#273145] text-xs font-bold text-[#00C2FF] cursor-pointer"
                        >
                          {t('Clear Search', '清除搜索')}
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {filteredPackGroups.map(({ pack, items }) => {
                          const packIds = pack.games.map((g) => g.id);
                          const disabledInPack = packIds.filter((id) =>
                            disabledGameSet.has(id)
                          ).length;
                          const allPackDisabled =
                            packIds.length > 0 && disabledInPack === packIds.length;
                          const isCollapsed =
                            !gameSearchQuery.trim() && Boolean(collapsedPacks[pack.id]);

                          return (
                            <div
                              key={pack.id}
                              className="rounded-2xl bg-[#10141D] border border-[#222B3B] overflow-hidden"
                            >
                              {/* Pack Header + Bulk Disable/Enable Pack */}
                              <div className="px-3.5 py-2.5 bg-[#131926] border-b border-[#1E2636] flex flex-wrap items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCollapsedPacks((prev) => ({
                                      ...prev,
                                      [pack.id]: !prev[pack.id],
                                    }))
                                  }
                                  className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                                >
                                  {isCollapsed ? (
                                    <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-4 h-4 text-[#9CA3AF] shrink-0" />
                                  )}
                                  <span className="text-xs font-extrabold text-white truncate">
                                    {lang === 'zh' ? pack.nameZh : pack.nameEn}
                                  </span>
                                  <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#1B2333] text-[#9CA3AF] shrink-0">
                                    {packIds.length - disabledInPack}/{packIds.length}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={savingGames}
                                  onClick={() =>
                                    handleTogglePackDisabled(packIds, !allPackDisabled)
                                  }
                                  className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer disabled:opacity-50 transition-colors shrink-0 ${
                                    allPackDisabled
                                      ? 'bg-[#10D98B]/15 hover:bg-[#10D98B]/25 border-[#10D98B]/40 text-[#10D98B]'
                                      : 'bg-[#2A191B] hover:bg-[#FF4D2E] border-[#FF4D2E]/40 text-[#FF9B8A] hover:text-white'
                                  }`}
                                >
                                  {allPackDisabled
                                    ? t('Enable pack', '启用整包')
                                    : t('Disable pack', '禁用整包')}
                                </button>
                              </div>

                              {/* Pack Game Rows */}
                              {!isCollapsed && (
                                <div className="divide-y divide-[#1A2130]">
                                  {items.map(({ raw, en, zh }) => {
                                    const isDisabled = disabledGameSet.has(raw.id);
                                    const isFeatured = featuredGameSet.has(raw.id);
                                    const featureIdx = platformConfig.featuredGameIds.indexOf(
                                      raw.id
                                    );
                                    const starDisabled =
                                      savingGames ||
                                      isDisabled ||
                                      (!isFeatured &&
                                        platformConfig.featuredGameIds.length >= 5);

                                    return (
                                      <div
                                        key={raw.id}
                                        className={`px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                                          isDisabled ? 'bg-[#0D1017]/80 opacity-65' : ''
                                        }`}
                                      >
                                        <div className="flex items-center gap-3 min-w-0 flex-1">
                                          <div className="w-14 h-9 rounded-lg overflow-hidden border border-[#263146] shrink-0 bg-[#0B0E14]">
                                            <GameThumbnail
                                              gameId={raw.id}
                                              gameName={en.name}
                                              accentHex={raw.accentHex}
                                              fallbackSrc={raw.coverImage}
                                              className="w-full h-full object-cover"
                                            />
                                          </div>
                                          <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                              <span className="text-xs font-bold text-white truncate">
                                                {lang === 'zh' ? zh.name : en.name}
                                              </span>
                                              <span className="text-[11px] text-[#9CA3AF] truncate">
                                                {lang === 'zh' ? en.name : zh.name}
                                              </span>
                                              {isFeatured && (
                                                <span className="px-1.5 py-0.5 rounded bg-[#FFB800]/20 border border-[#FFB800]/50 font-mono text-[9px] font-black text-[#FFB800] shrink-0">
                                                  ★ #{featureIdx + 1}
                                                </span>
                                              )}
                                            </div>
                                            <div className="text-[10px] text-[#6B7280] truncate mt-0.5">
                                              {lang === 'zh' ? zh.category : en.category} ·{' '}
                                              {raw.playerModeLabel}
                                            </div>
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-2 shrink-0">
                                          {/* Feature Star */}
                                          <button
                                            type="button"
                                            disabled={starDisabled}
                                            onClick={() => handleToggleGameFeatured(raw.id)}
                                            title={
                                              isDisabled
                                                ? t(
                                                    'Enable game before featuring',
                                                    '请先启用游戏再设为精选'
                                                  )
                                                : !isFeatured &&
                                                  platformConfig.featuredGameIds.length >= 5
                                                ? t(
                                                    'Maximum 5 featured games reached',
                                                    '最多仅可精选 5 款游戏'
                                                  )
                                                : isFeatured
                                                ? t('Remove from Featured', '取消精选')
                                                : t('Feature game', '设为精选')
                                            }
                                            aria-label={
                                              isFeatured
                                                ? t(`Unfeature ${en.name}`, `取消精选 ${zh.name}`)
                                                : t(`Feature ${en.name}`, `精选 ${zh.name}`)
                                            }
                                            className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors ${
                                              isFeatured
                                                ? 'bg-[#FFB800]/20 border-[#FFB800]/60 text-[#FFB800] cursor-pointer hover:bg-[#FFB800]/30'
                                                : starDisabled
                                                ? 'bg-[#141925] border-[#202838] text-[#4B5563] opacity-45 cursor-not-allowed'
                                                : 'bg-[#161C28] border-[#2A354A] text-[#9CA3AF] hover:text-[#FFB800] hover:border-[#FFB800]/50 cursor-pointer'
                                            }`}
                                          >
                                            <Star
                                              className={`w-4 h-4 ${
                                                isFeatured ? 'fill-current' : ''
                                              }`}
                                            />
                                          </button>

                                          {/* Disable / Enable Toggle */}
                                          <button
                                            type="button"
                                            role="switch"
                                            aria-checked={!isDisabled}
                                            disabled={savingGames}
                                            onClick={() => handleToggleGameDisabled(raw.id)}
                                            className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold cursor-pointer disabled:opacity-50 transition-colors min-w-[74px] ${
                                              isDisabled
                                                ? 'bg-[#2A191B] border-[#FF4D2E]/45 text-[#FF9B8A] hover:bg-[#3A2023]'
                                                : 'bg-[#10D98B]/15 border-[#10D98B]/40 text-[#10D98B] hover:bg-[#10D98B]/25'
                                            }`}
                                          >
                                            {isDisabled
                                              ? t('Disabled', '已禁用')
                                              : t('Enabled', '已启用')}
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* ========================================================= */}
                {/* TAB 3: ACCESS, DEFAULTS, SHARE PLATFORM & GUEST PASSES    */}
                {/* ========================================================= */}
                {activeTab === 'access' && (
                  <div className="space-y-4">
                    {/* Maintenance Mode Control (Job A3) */}
                    <div
                      className={`rounded-2xl border-2 p-4 space-y-3.5 transition-colors ${
                        platformConfig.maintenance.enabled
                          ? 'bg-[#FFB800]/10 border-[#FFB800]/55'
                          : 'bg-[#10141D] border-[#2A354A]'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${
                              platformConfig.maintenance.enabled
                                ? 'bg-[#FFB800]/20 border-[#FFB800]/55 text-[#FFB800]'
                                : 'bg-[#1E2636] border-[#2C374C] text-[#9CA3AF]'
                            }`}
                          >
                            <Wrench className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-extrabold uppercase tracking-wider text-white">
                                {t('Maintenance Mode', '维护模式')}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                                  platformConfig.maintenance.enabled
                                    ? 'bg-[#FFB800]/20 text-[#FFD166] border-[#FFB800]/45'
                                    : 'bg-[#1E2636] text-[#9CA3AF] border-[#2C374C]'
                                }`}
                              >
                                {platformConfig.maintenance.enabled
                                  ? t('Active · New Rooms Paused', '开启中 · 暂停新建房间')
                                  : t('Off', '未开启')}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#9CA3AF] mt-1 leading-relaxed">
                              {t(
                                'Pauses creating new rooms with your custom notice. Rooms already running stay unaffected.',
                                '开启后将暂停创建新房间并向访客展示下方公告，进行中的房间完全不受影响。'
                              )}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={platformConfig.maintenance.enabled}
                          disabled={savingMaintenance}
                          onClick={() =>
                            void handleSaveMaintenance(!platformConfig.maintenance.enabled)
                          }
                          className={`tactile-btn h-10 px-4 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                            platformConfig.maintenance.enabled
                              ? 'bg-[#10D98B] hover:bg-[#22E89B] text-[#071A12] shadow-[0_3px_0_#0A915D]'
                              : 'bg-[#FFB800] hover:bg-[#FFC933] text-[#14120B] shadow-[0_3px_0_#B37F00]'
                          }`}
                        >
                          <Wrench className="w-3.5 h-3.5" />
                          <span>
                            {savingMaintenance
                              ? t('Saving...', '保存中...')
                              : platformConfig.maintenance.enabled
                              ? t('End Maintenance', '关闭维护模式')
                              : t('Enable Maintenance', '开启维护模式')}
                          </span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        <div className="space-y-1">
                          <label
                            htmlFor="owner-maint-en"
                            className="text-[11px] font-bold text-[#CBD5E1]"
                          >
                            {t('English Notice', '英文公告')}
                          </label>
                          <input
                            id="owner-maint-en"
                            type="text"
                            maxLength={200}
                            value={maintDraftEn}
                            onChange={(e) => {
                              setMaintDraftEn(e.target.value);
                              setMaintenanceSavedMsg(null);
                            }}
                            placeholder="Back soon — updating the arcade."
                            className="w-full h-9 px-3 rounded-xl bg-[#0D1119] border border-[#2A354A] focus:border-[#FFB800] focus:outline-none text-xs text-white placeholder:text-[#6B7280]"
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor="owner-maint-zh"
                            className="text-[11px] font-bold text-[#CBD5E1]"
                          >
                            {t('Chinese Notice', '中文公告')}
                          </label>
                          <input
                            id="owner-maint-zh"
                            type="text"
                            maxLength={200}
                            value={maintDraftZh}
                            onChange={(e) => {
                              setMaintDraftZh(e.target.value);
                              setMaintenanceSavedMsg(null);
                            }}
                            placeholder="马上回来 — 正在更新游戏。"
                            className="w-full h-9 px-3 rounded-xl bg-[#0D1119] border border-[#2A354A] focus:border-[#FFB800] focus:outline-none text-xs text-white placeholder:text-[#6B7280]"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        {maintenanceSavedMsg ? (
                          <span className="text-[11px] font-bold text-[#10D98B] inline-flex items-center gap-1">
                            <Check className="w-3.5 h-3.5" />
                            {maintenanceSavedMsg}
                          </span>
                        ) : (
                          <span className="text-[11px] text-[#6B7280]">
                            {t('Messages are shown on room creation screens.', '公告内容会展示在创建房间入口处。')}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={savingMaintenance}
                          onClick={() => void handleSaveMaintenance()}
                          className="h-8 px-3.5 rounded-lg bg-[#1E2636] hover:bg-[#273145] border border-[#2F3A4F] text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                        >
                          {t('Save Maintenance Messages', '保存维护公告')}
                        </button>
                      </div>
                    </div>

                    {/* Whole-Platform Public Access Toggle */}
                    <div
                      className={`rounded-2xl border-2 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 transition-colors ${
                        publicAccessOpen
                          ? 'bg-[#10D98B]/10 border-[#10D98B]/50'
                          : 'bg-[#10141D] border-[#2A354A]'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${
                            publicAccessOpen
                              ? 'bg-[#10D98B]/20 border-[#10D98B]/50 text-[#10D98B]'
                              : 'bg-[#FF4D2E]/15 border-[#FF4D2E]/40 text-[#FF4D2E]'
                          }`}
                        >
                          {publicAccessOpen ? (
                            <Unlock className="w-5 h-5" />
                          ) : (
                            <Lock className="w-5 h-5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-extrabold uppercase tracking-wider text-white">
                              {publicAccessOpen
                                ? t('Whole Platform Unlocked', '整个平台已免密开放')
                                : t('Platform Locked (Invite Only)', '平台已锁定（需邀请码）')}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                                publicAccessOpen
                                  ? 'bg-[#10D98B]/20 text-[#10D98B] border-[#10D98B]/45'
                                  : 'bg-[#FF4D2E]/15 text-[#FF9B8A] border-[#FF4D2E]/40'
                              }`}
                            >
                              {publicAccessOpen
                                ? t('Open to Anyone', '全员可用')
                                : t('Code Required', '需邀请码')}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#9CA3AF] mt-1 leading-relaxed">
                            {publicAccessOpen
                              ? t(
                                  'Anyone can create rooms and play right now without an invitation code. Lock it anytime to require codes again.',
                                  '当前任何人都可以直接开房游玩，无需邀请码。随时点击按钮即可重新锁定。'
                                )
                              : t(
                                  'Normal mode: hosting a room requires your Master PIN or a Guest Pass. Unlock to let anyone use the platform freely.',
                                  '正常模式：创建房间需要房主密码或访客邀请码。点击解锁后全员均可免密开房。'
                                )}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={togglingPublicAccess}
                        onClick={() => void handleTogglePublicAccess()}
                        className={`tactile-btn h-10 px-4 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                          publicAccessOpen
                            ? 'bg-[#FF4D2E] hover:bg-[#FF6145] text-white shadow-[0_3px_0_#B82E17]'
                            : 'bg-[#10D98B] hover:bg-[#22E89B] text-[#071A12] shadow-[0_3px_0_#0A915D]'
                        }`}
                      >
                        {publicAccessOpen ? (
                          <Lock className="w-4 h-4" />
                        ) : (
                          <Unlock className="w-4 h-4" />
                        )}
                        <span>
                          {togglingPublicAccess
                            ? t('Updating...', '切换中...')
                            : publicAccessOpen
                            ? t('Lock Platform', '锁定平台')
                            : t('Unlock Platform', '解锁整个平台')}
                        </span>
                      </button>
                    </div>

                    {/* Platform Defaults for New Rooms (Job 5) */}
                    <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-4 space-y-3.5">
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                            <SlidersHorizontal className="w-3.5 h-3.5 text-[#00C2FF]" />
                            <span>{t('Defaults for New Rooms', '新房间默认配置')}</span>
                          </div>
                          <p className="text-[11px] text-[#9CA3AF] mt-0.5 leading-relaxed">
                            {t(
                              'Applied when a new room is created. Running rooms are never altered retroactively.',
                              '仅对之后新建的房间生效，不会影响已经在运行中的房间。'
                            )}
                          </p>
                        </div>
                        {defaultsSavedMsg && (
                          <span className="text-[11px] font-bold text-[#10D98B] inline-flex items-center gap-1">
                            <Check className="w-3.5 h-3.5" />
                            {defaultsSavedMsg}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Bot Difficulty Segmented Control */}
                        <div className="rounded-xl bg-[#151B28] border border-[#242E42] p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-white inline-flex items-center gap-1.5">
                              <Bot className="w-3.5 h-3.5 text-[#00C2FF]" />
                              {t('Default Bot Difficulty', '机器人默认难度')}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0D1119] border border-[#222B3B]">
                            <button
                              type="button"
                              disabled={savingDefaults}
                              onClick={() =>
                                void handleUpdateDefaults({ botDifficulty: 'chill' })
                              }
                              className={`h-8 rounded-lg text-xs font-extrabold cursor-pointer transition-colors disabled:opacity-50 ${
                                platformConfig.defaults.botDifficulty === 'chill'
                                  ? 'bg-[#10D98B] text-[#071A12]'
                                  : 'text-[#9CA3AF] hover:text-white'
                              }`}
                            >
                              {t('Chill', '轻松')}
                            </button>
                            <button
                              type="button"
                              disabled={savingDefaults}
                              onClick={() =>
                                void handleUpdateDefaults({ botDifficulty: 'spicy' })
                              }
                              className={`h-8 rounded-lg text-xs font-extrabold cursor-pointer transition-colors disabled:opacity-50 ${
                                platformConfig.defaults.botDifficulty === 'spicy'
                                  ? 'bg-[#FF4D2E] text-white'
                                  : 'text-[#9CA3AF] hover:text-white'
                              }`}
                            >
                              {t('Spicy', '激进')}
                            </button>
                          </div>
                        </div>

                        {/* Preferred Room Mode Select */}
                        <div className="rounded-xl bg-[#151B28] border border-[#242E42] p-3 space-y-2">
                          <label
                            htmlFor="owner-default-room-mode"
                            className="text-xs font-bold text-white inline-flex items-center gap-1.5"
                          >
                            <Monitor className="w-3.5 h-3.5 text-[#FFB800]" />
                            {t('Preferred Room Mode', '默认房间模式')}
                          </label>
                          <select
                            id="owner-default-room-mode"
                            disabled={savingDefaults}
                            value={platformConfig.defaults.roomMode ?? 'none'}
                            onChange={(e) => {
                              const val = e.target.value;
                              void handleUpdateDefaults({
                                roomMode:
                                  val === 'pocket' ? 'pocket' : val === 'tv' ? 'tv' : null,
                              });
                            }}
                            className="w-full h-10 px-3 rounded-xl bg-[#0D1119] border border-[#2A354A] focus:border-[#00C2FF] focus:outline-none text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                          >
                            <option value="none">
                              {t('No preference (Host chooses)', '不预设（由房主自选）')}
                            </option>
                            <option value="pocket">{t('Pocket Mode', '掌机模式')}</option>
                            <option value="tv">{t('TV / Host Monitor', '大屏主机 (TV)')}</option>
                          </select>
                        </div>

                        {/* Mutators Allowed Toggle */}
                        <div className="rounded-xl bg-[#151B28] border border-[#242E42] p-3 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-white inline-flex items-center gap-1.5">
                              <Dices className="w-3.5 h-3.5 text-[#FFB800]" />
                              <span>{t('Mutators Allowed', '允许混沌规则')}</span>
                            </div>
                            <p className="text-[10px] text-[#9CA3AF] mt-0.5">
                              {t(
                                'Allow Chaos Wheel mutators in new rooms',
                                '允许新房间抽取或启用混沌词条'
                              )}
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={platformConfig.defaults.mutatorsAllowed}
                            disabled={savingDefaults}
                            onClick={() =>
                              void handleUpdateDefaults({
                                mutatorsAllowed: !platformConfig.defaults.mutatorsAllowed,
                              })
                            }
                            className={`h-8 px-3 rounded-lg border text-xs font-extrabold shrink-0 cursor-pointer disabled:opacity-50 transition-colors ${
                              platformConfig.defaults.mutatorsAllowed
                                ? 'bg-[#10D98B]/15 border-[#10D98B]/45 text-[#10D98B]'
                                : 'bg-[#2A191B] border-[#FF4D2E]/45 text-[#FF9B8A]'
                            }`}
                          >
                            {platformConfig.defaults.mutatorsAllowed
                              ? t('On', '开启')
                              : t('Off', '关闭')}
                          </button>
                        </div>

                        {/* Frenzy Allowed Toggle */}
                        <div className="rounded-xl bg-[#151B28] border border-[#242E42] p-3 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-white inline-flex items-center gap-1.5">
                              <Flame className="w-3.5 h-3.5 text-[#FF4D2E]" />
                              <span>{t('Frenzy Allowed', '允许狂热时刻')}</span>
                            </div>
                            <p className="text-[10px] text-[#9CA3AF] mt-0.5">
                              {t(
                                'Allow mid-match Frenzy events in new rooms',
                                '允许新房间对局触发狂热加倍事件'
                              )}
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={platformConfig.defaults.frenzyAllowed}
                            disabled={savingDefaults}
                            onClick={() =>
                              void handleUpdateDefaults({
                                frenzyAllowed: !platformConfig.defaults.frenzyAllowed,
                              })
                            }
                            className={`h-8 px-3 rounded-lg border text-xs font-extrabold shrink-0 cursor-pointer disabled:opacity-50 transition-colors ${
                              platformConfig.defaults.frenzyAllowed
                                ? 'bg-[#10D98B]/15 border-[#10D98B]/45 text-[#10D98B]'
                                : 'bg-[#2A191B] border-[#FF4D2E]/45 text-[#FF9B8A]'
                            }`}
                          >
                            {platformConfig.defaults.frenzyAllowed
                              ? t('On', '开启')
                              : t('Off', '关闭')}
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Share Platform Message Generator */}
                    <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[#00C2FF]/15 border border-[#00C2FF]/40 text-[#00C2FF] flex items-center justify-center shrink-0">
                            <Share2 className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold uppercase tracking-wider text-white">
                              {t('Share Platform Invite', '分享游戏平台')}
                            </div>
                            <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                              {t(
                                'Generate a ready-to-send message with your platform link and quick play instructions.',
                                '一键生成包含平台链接与游玩说明的分享文案，直接发给好友或群聊。'
                              )}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleGeneratePlatformShareMessage(platformShareLang)}
                          className="tactile-btn h-10 px-4 rounded-xl bg-[#00C2FF] hover:bg-[#38D1FF] text-[#07131D] font-extrabold text-xs inline-flex items-center justify-center gap-1.5 shadow-[0_3px_0_#0084B0] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <MessageSquareText className="w-4 h-4" />
                          <span>{t('Generate Share Message', '生成分享文案')}</span>
                        </button>
                      </div>

                      {platformShareMessage !== null && (
                        <div className="pt-3 border-t border-[#1D2535] space-y-2.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-[#00C2FF]">
                              {t('Platform Share Message', '平台分享文案')}
                            </span>
                            <div className="flex items-center gap-2">
                              <div
                                role="group"
                                aria-label={t('Message language', '文案语言')}
                                className="inline-flex items-center p-0.5 rounded-lg bg-[#161C28] border border-[#2F3A4F]"
                              >
                                <button
                                  type="button"
                                  onClick={() => handleGeneratePlatformShareMessage('en')}
                                  className={`h-7 px-2.5 rounded-md text-[11px] font-extrabold cursor-pointer transition-colors ${
                                    platformShareLang === 'en'
                                      ? 'bg-[#00C2FF] text-[#07131D]'
                                      : 'text-[#9CA3AF] hover:text-white'
                                  }`}
                                >
                                  EN
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleGeneratePlatformShareMessage('zh')}
                                  className={`h-7 px-2.5 rounded-md text-[11px] font-extrabold cursor-pointer transition-colors ${
                                    platformShareLang === 'zh'
                                      ? 'bg-[#00C2FF] text-[#07131D]'
                                      : 'text-[#9CA3AF] hover:text-white'
                                  }`}
                                >
                                  CN
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  void copyTextToClipboard(platformShareMessage, 'platform')
                                }
                                className="h-8 px-3 rounded-lg bg-[#1E2636] hover:bg-[#273145] border border-[#2F3A4F] text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {copiedTarget === 'platform' ? (
                                  <Check className="w-3.5 h-3.5 text-[#10D98B]" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5 text-[#00C2FF]" />
                                )}
                                <span>
                                  {copiedTarget === 'platform'
                                    ? t('Message Copied!', '文案已复制')
                                    : t('Copy Message', '复制文案')}
                                </span>
                              </button>
                            </div>
                          </div>
                          <textarea
                            rows={6}
                            value={platformShareMessage}
                            onChange={(e) => setPlatformShareMessage(e.target.value)}
                            aria-label={t('Platform share message', '平台分享文案')}
                            className="w-full rounded-xl bg-[#0B0E14] border border-[#2A354A] focus:border-[#00C2FF] focus:outline-none p-3 text-xs leading-relaxed text-[#E5E7EB] resize-y arcade-scrollbar"
                          />
                        </div>
                      )}
                    </div>

                    {/* Mint Guest Pass Form */}
                    <form
                      onSubmit={handleCreatePass}
                      className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-4 space-y-3"
                    >
                      <div className="text-xs font-bold uppercase tracking-wider text-[#00C2FF]">
                        {t('Generate New Guest Pass', '生成新访客口令')}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          maxLength={24}
                          value={friendLabel}
                          onChange={(e) => setFriendLabel(e.target.value)}
                          placeholder={t('Friend name (optional)', '备注好友名称（可选）')}
                          className="h-10 px-3 rounded-xl bg-[#161C28] border border-[#2A354A] focus:border-[#00C2FF] focus:outline-none text-xs text-white placeholder:text-[#6B7280]"
                        />

                        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#161C28] border border-[#2A354A]">
                          <button
                            type="button"
                            onClick={() => setPassMode('single-use')}
                            className={`h-8 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                              passMode === 'single-use'
                                ? 'bg-[#FF4D2E] text-white'
                                : 'text-[#9CA3AF] hover:text-white'
                            }`}
                          >
                            {t('1-Time Use', '单次有效')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPassMode('timed')}
                            className={`h-8 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                              passMode === 'timed'
                                ? 'bg-[#00C2FF] text-[#07131D]'
                                : 'text-[#9CA3AF] hover:text-white'
                            }`}
                          >
                            {t('Timed Pass', '限时有效')}
                          </button>
                        </div>
                      </div>

                      {passMode === 'timed' && (
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs text-[#9CA3AF] inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {t('Expires after:', '有效时长：')}
                          </span>
                          {[1, 4, 12, 24].map((h) => (
                            <button
                              key={h}
                              type="button"
                              onClick={() => setTimedHours(h)}
                              className={`h-7 px-2.5 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                                timedHours === h
                                  ? 'bg-[#00C2FF]/20 border-[#00C2FF] text-[#00C2FF]'
                                  : 'bg-[#161C28] border-[#2A354A] text-[#9CA3AF] hover:text-white'
                              }`}
                            >
                              {h}h
                            </button>
                          ))}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={creating}
                        className="tactile-btn w-full h-10 rounded-xl bg-[#10D98B] hover:bg-[#22E89B] text-[#071A12] font-extrabold text-xs inline-flex items-center justify-center gap-1.5 shadow-[0_3px_0_#0A915D] cursor-pointer disabled:opacity-60"
                      >
                        <Plus className="w-4 h-4" />
                        <span>
                          {creating
                            ? t('Creating...', '生成中...')
                            : passMode === 'single-use'
                            ? t('Generate 1-Time Friend Code', '生成一次性好友口令')
                            : t(
                                `Generate ${timedHours}h Party Code`,
                                `生成 ${timedHours} 小时派对口令`
                              )}
                        </span>
                      </button>
                    </form>

                    {/* One-time reveal banner */}
                    {latestCreated && (
                      <div className="rounded-2xl bg-[#10D98B]/10 border-2 border-[#10D98B]/50 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <div className="text-[11px] font-bold uppercase tracking-wider text-[#10D98B]">
                              {t(
                                'Share This Code With Your Friend (Shown Once)',
                                '请立刻复制发给好友（仅展示一次）'
                              )}
                            </div>
                            <div className="font-mono text-2xl font-black tracking-wider text-white mt-0.5">
                              {latestCreated.code}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={handleCopyCode}
                              className="tactile-btn h-10 px-3.5 rounded-xl bg-[#10D98B] hover:bg-[#22E89B] text-[#071A12] font-extrabold text-xs inline-flex items-center gap-1.5 shadow-[0_3px_0_#0A915D] cursor-pointer"
                            >
                              {copiedTarget === 'code' ? (
                                <Check className="w-4 h-4" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                              <span>
                                {copiedTarget === 'code'
                                  ? t('Copied!', '已复制')
                                  : t('Copy Code', '复制口令')}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleGenerateGuestMessage(guestInviteLang)}
                              className="tactile-btn h-10 px-3.5 rounded-xl bg-[#00C2FF] hover:bg-[#38D1FF] text-[#07131D] font-extrabold text-xs inline-flex items-center gap-1.5 shadow-[0_3px_0_#0084B0] cursor-pointer"
                            >
                              <MessageSquareText className="w-4 h-4" />
                              <span>{t('Generate Message', '生成邀请消息')}</span>
                            </button>
                          </div>
                        </div>

                        {generatedMessage !== null && (
                          <div className="pt-3 border-t border-[#10D98B]/25 space-y-2.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-[11px] font-bold uppercase tracking-wider text-[#00C2FF]">
                                {t('Ready-to-Send Invite Message', '可直接发送的邀请消息')}
                              </span>
                              <div className="flex items-center gap-2">
                                <div
                                  role="group"
                                  aria-label={t('Invite message language', '邀请消息语言')}
                                  className="inline-flex items-center p-0.5 rounded-lg bg-[#161C28] border border-[#2F3A4F]"
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleGenerateGuestMessage('en')}
                                    className={`h-7 px-2.5 rounded-md text-[11px] font-extrabold cursor-pointer transition-colors ${
                                      guestInviteLang === 'en'
                                        ? 'bg-[#00C2FF] text-[#07131D]'
                                        : 'text-[#9CA3AF] hover:text-white'
                                    }`}
                                  >
                                    EN
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleGenerateGuestMessage('zh')}
                                    className={`h-7 px-2.5 rounded-md text-[11px] font-extrabold cursor-pointer transition-colors ${
                                      guestInviteLang === 'zh'
                                        ? 'bg-[#00C2FF] text-[#07131D]'
                                        : 'text-[#9CA3AF] hover:text-white'
                                    }`}
                                  >
                                    CN
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void copyTextToClipboard(generatedMessage, 'message')
                                  }
                                  className="h-8 px-3 rounded-lg bg-[#1E2636] hover:bg-[#273145] border border-[#2F3A4F] text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  {copiedTarget === 'message' ? (
                                    <Check className="w-3.5 h-3.5 text-[#10D98B]" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5 text-[#00C2FF]" />
                                  )}
                                  <span>
                                    {copiedTarget === 'message'
                                      ? t('Message Copied!', '消息已复制')
                                      : t('Copy Message', '复制消息')}
                                  </span>
                                </button>
                              </div>
                            </div>
                            <textarea
                              rows={6}
                              value={generatedMessage}
                              onChange={(e) => setGeneratedMessage(e.target.value)}
                              aria-label={t('Generated guest invite message', '生成的访客邀请消息')}
                              className="w-full rounded-xl bg-[#0B0E14] border border-[#2A354A] focus:border-[#00C2FF] focus:outline-none p-3 text-xs leading-relaxed text-[#E5E7EB] resize-y arcade-scrollbar"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {/* Issued Passes List */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-[#9CA3AF]">
                          {t('Issued Guest Passes', '已发放访客口令')} ({safePasses.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => void refreshPasses()}
                          disabled={loadingPasses}
                          className="h-7 px-2.5 rounded-lg bg-[#1E2636] hover:bg-[#273145] border border-[#2C374C] text-[11px] font-bold text-[#00C2FF] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${loadingPasses ? 'animate-spin' : ''}`}
                          />
                          <span>{t('Refresh', '刷新')}</span>
                        </button>
                      </div>

                      {loadingPasses && safePasses.length === 0 ? (
                        <div className="text-xs text-[#9CA3AF] py-4 text-center">
                          {t('Loading...', '加载中...')}
                        </div>
                      ) : safePasses.length === 0 ? (
                        <div className="rounded-xl bg-[#10141D] border border-[#222B3B] p-4 text-center text-xs text-[#9CA3AF]">
                          {t('No Guest Passes issued yet.', '暂未生成任何访客口令。')}
                        </div>
                      ) : (
                        <div className="space-y-2 max-h-56 overflow-y-auto arcade-scrollbar pr-1">
                          {safePasses.map((p) => {
                            const st = getPassStatus(p);
                            const canRevoke =
                              !p.revoked &&
                              (!Number.isFinite(p.expiresAt) || Date.now() <= p.expiresAt) &&
                              (p.mode === 'timed' || (p.usesRemaining ?? 0) > 0);
                            const isRevoking = revokingPassId === p.id;
                            return (
                              <div
                                key={p.id}
                                className="rounded-xl bg-[#10141D] border border-[#222B3B] px-3.5 py-2.5 flex items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-bold text-white truncate">
                                      {p.label}
                                    </span>
                                    <span className="font-mono text-[11px] text-[#9CA3AF]">
                                      {p.codeHint}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${st.cls}`}
                                    >
                                      {st.text}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-[#6B7280] mt-0.5">
                                    {p.mode === 'single-use'
                                      ? t('Single-use (1 room)', '单次开房有效')
                                      : t(
                                          `Timed (${p.durationHours}h)`,
                                          `限时 (${p.durationHours} 小时)`
                                        )}
                                    {' · '}
                                    {t('Expires', '过期时间')}: {safeFormatExpiry(p.expiresAt)}
                                  </div>
                                </div>

                                {canRevoke && (
                                  <button
                                    type="button"
                                    disabled={Boolean(revokingPassId)}
                                    onClick={() => void handleRevoke(p.id)}
                                    className="h-8 px-2.5 rounded-lg bg-[#2A191B] hover:bg-[#FF4D2E] border border-[#FF4D2E]/40 text-[#FF9B8A] hover:text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>
                                      {isRevoking
                                        ? t('Revoking...', '吊销中...')
                                        : t('Revoke', '吊销')}
                                    </span>
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* ========================================================= */}
                {/* TAB 3: MASTER PIN & OWNER SECURITY                        */}
                {/* ========================================================= */}
                {activeTab === 'security' && (
                  <div className="space-y-4">
                    {/* Dedicated Change Master PIN Card */}
                    <form
                      onSubmit={handleRotatePin}
                      className="rounded-2xl bg-[#10141D] border border-[#263146] p-4 sm:p-5 space-y-4"
                    >
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-[#10D98B]/15 border border-[#10D98B]/40 text-[#10D98B] flex items-center justify-center shrink-0">
                          <KeyRound className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-display text-base font-extrabold text-white">
                            {t('Change Owner Master PIN', '修改房主主密码')}
                          </h3>
                          <p className="text-xs text-[#9CA3AF] mt-0.5 leading-relaxed">
                            {t(
                              'Your Master PIN is shared across all devices and can only be updated from here.',
                              '房主主密码在所有设备间通用，且仅可在此处修改。保存后所有设备立即生效。'
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-3">
                        {/* New Master PIN */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <label
                              htmlFor="owner-new-pin"
                              className="text-xs font-bold text-[#D1D5DB]"
                            >
                              {t('New Master PIN', '新主密码')}
                            </label>
                            <span
                              className={`text-[11px] font-mono font-semibold ${
                                trimmedNewPin.length === 0
                                  ? 'text-[#6B7280]'
                                  : isPinLengthValid
                                  ? 'text-[#10D98B]'
                                  : 'text-[#FFB800]'
                              }`}
                            >
                              {trimmedNewPin.length} / 24
                            </span>
                          </div>
                          <div className="relative">
                            <input
                              id="owner-new-pin"
                              type={showNewPin ? 'text' : 'password'}
                              maxLength={24}
                              autoComplete="new-password"
                              value={newPin}
                              onChange={(e) => {
                                setNewPin(e.target.value);
                                setPinSavedMsg(null);
                                setPinErrorMsg(null);
                              }}
                              placeholder={t('Enter 4–24 character PIN', '输入 4–24 位新主密码')}
                              className="w-full h-11 pl-3.5 pr-11 rounded-xl bg-[#161C28] border border-[#2A354A] focus:border-[#00C2FF] focus:outline-none font-mono text-sm text-white placeholder:text-[#6B7280]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowNewPin((prev) => !prev)}
                              aria-label={
                                showNewPin
                                  ? t('Hide new PIN', '隐藏新密码')
                                  : t('Show new PIN', '显示新密码')
                              }
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 w-8 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-[#242D40] flex items-center justify-center cursor-pointer transition-colors"
                            >
                              {showNewPin ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        {/* Confirm New Master PIN */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <label
                              htmlFor="owner-confirm-pin"
                              className="text-xs font-bold text-[#D1D5DB]"
                            >
                              {t('Confirm New Master PIN', '确认新主密码')}
                            </label>
                            {trimmedConfirmPin.length > 0 && (
                              <span
                                className={`text-[11px] font-semibold ${
                                  isPinMatched ? 'text-[#10D98B]' : 'text-[#FF9B8A]'
                                }`}
                              >
                                {isPinMatched
                                  ? t('PINs match', '两次输入一致')
                                  : t('Does not match', '两次输入不一致')}
                              </span>
                            )}
                          </div>
                          <div className="relative">
                            <input
                              id="owner-confirm-pin"
                              type={showConfirmPin ? 'text' : 'password'}
                              maxLength={24}
                              autoComplete="new-password"
                              value={confirmNewPin}
                              onChange={(e) => {
                                setConfirmNewPin(e.target.value);
                                setPinSavedMsg(null);
                                setPinErrorMsg(null);
                              }}
                              placeholder={t('Re-enter new Master PIN', '再次输入新主密码')}
                              className="w-full h-11 pl-3.5 pr-11 rounded-xl bg-[#161C28] border border-[#2A354A] focus:border-[#00C2FF] focus:outline-none font-mono text-sm text-white placeholder:text-[#6B7280]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirmPin((prev) => !prev)}
                              aria-label={
                                showConfirmPin
                                  ? t('Hide confirm PIN', '隐藏确认密码')
                                  : t('Show confirm PIN', '显示确认密码')
                              }
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 w-8 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-[#242D40] flex items-center justify-center cursor-pointer transition-colors"
                            >
                              {showConfirmPin ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        {/* Live Validation Checklist */}
                        <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1.5 font-semibold ${
                              isPinLengthValid ? 'text-[#10D98B]' : 'text-[#6B7280]'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            {t('4–24 characters', '长度 4–24 位')}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1.5 font-semibold ${
                              isPinMatched ? 'text-[#10D98B]' : 'text-[#6B7280]'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            {t('Both fields match', '两次密码一致')}
                          </span>
                        </div>
                      </div>

                      {pinErrorMsg && (
                        <div className="rounded-xl bg-[#FF4D2E]/15 border border-[#FF4D2E]/40 px-3.5 py-2.5 text-xs font-semibold text-[#FF9B8A]">
                          {pinErrorMsg}
                        </div>
                      )}

                      {pinSavedMsg && (
                        <div className="rounded-xl bg-[#10D98B]/15 border border-[#10D98B]/45 px-3.5 py-2.5 text-xs font-semibold text-[#10D98B] flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 shrink-0" />
                          <span>{pinSavedMsg}</span>
                        </div>
                      )}

                      <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-1">
                        <button
                          type="button"
                          disabled={savingPin || (!newPin && !confirmNewPin)}
                          onClick={() => {
                            setNewPin('');
                            setConfirmNewPin('');
                            setPinErrorMsg(null);
                            setPinSavedMsg(null);
                          }}
                          className="h-10 px-4 rounded-xl bg-[#1E2636] hover:bg-[#273145] border border-[#2C374C] text-xs font-bold text-[#D1D5DB] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          {t('Clear', '清空')}
                        </button>
                        <button
                          type="submit"
                          disabled={!canSavePin}
                          className="tactile-btn h-10 px-5 rounded-xl bg-[#10D98B] hover:bg-[#22E89B] text-[#071A12] font-extrabold text-xs inline-flex items-center justify-center gap-1.5 shadow-[0_3px_0_#0A915D] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>
                            {savingPin
                              ? t('Saving Master PIN...', '正在保存...')
                              : t('Save New Master PIN', '保存新主密码')}
                          </span>
                        </button>
                      </div>
                    </form>

                    {/* Owner Audit Activity Log (Job 4 — Strictly Read-Only) */}
                    <div className="rounded-2xl bg-[#10141D] border border-[#263146] p-4 sm:p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <History className="w-4 h-4 text-[#00C2FF]" />
                          <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                            {t('Activity Log', '操作记录')}
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => void refreshAuditLog(false)}
                          disabled={loadingAudit}
                          className="h-8 px-3 rounded-lg bg-[#1E2636] hover:bg-[#273145] border border-[#2C374C] text-xs font-bold text-[#00C2FF] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${loadingAudit ? 'animate-spin' : ''}`}
                          />
                          <span>{t('Refresh', '刷新')}</span>
                        </button>
                      </div>

                      {/* 24h Failed PIN Attempts Badge */}
                      <div
                        className={`rounded-xl border px-3 py-2 flex items-center gap-2 text-xs font-bold ${
                          auditData.failedAttempts24h > 0
                            ? 'bg-[#FFB800]/12 border-[#FFB800]/45 text-[#FFD166]'
                            : 'bg-[#151B28] border-[#242E42] text-[#9CA3AF]'
                        }`}
                      >
                        <ShieldAlert
                          className={`w-4 h-4 shrink-0 ${
                            auditData.failedAttempts24h > 0
                              ? 'text-[#FFB800]'
                              : 'text-[#6B7280]'
                          }`}
                        />
                        <span>
                          {auditData.failedAttempts24h === 1
                            ? t(
                                '1 failed PIN attempt in the last 24 hours',
                                '过去 24 小时有 1 次密码验证失败'
                              )
                            : t(
                                `${auditData.failedAttempts24h} failed PIN attempts in the last 24 hours`,
                                `过去 24 小时有 ${auditData.failedAttempts24h} 次密码验证失败`
                              )}
                        </span>
                      </div>

                      {/* Scrollable Read-Only Audit Entries */}
                      {loadingAudit && auditData.entries.length === 0 ? (
                        <div className="py-5 text-center text-xs text-[#9CA3AF]">
                          {t('Loading activity log...', '正在加载操作记录...')}
                        </div>
                      ) : auditData.entries.length === 0 ? (
                        <div className="rounded-xl bg-[#0D1119] border border-[#1E2636] p-4 text-center text-xs text-[#6B7280]">
                          {t(
                            'No owner actions recorded yet.',
                            '暂无房主操作记录。'
                          )}
                        </div>
                      ) : (
                        <div className="max-h-72 overflow-y-auto arcade-scrollbar divide-y divide-[#1A2130] rounded-xl bg-[#0D1119] border border-[#1E2636]">
                          {auditData.entries.map((entry: OwnerAuditEntry) => (
                            <div
                              key={entry.id}
                              className="px-3 py-2.5 flex items-start justify-between gap-3"
                            >
                              <div className="flex items-start gap-2.5 min-w-0">
                                <span className="mt-0.5 shrink-0">
                                  {renderAuditKindIcon(entry.kind)}
                                </span>
                                <span
                                  className={`text-xs leading-snug break-words ${
                                    entry.kind === 'pin-verify-failed'
                                      ? 'text-[#FFB4A8] font-semibold'
                                      : 'text-[#E5E7EB]'
                                  }`}
                                >
                                  {lang === 'zh' ? entry.detailZh : entry.detailEn}
                                </span>
                              </div>
                              <span className="font-mono text-[10px] text-[#6B7280] whitespace-nowrap shrink-0 mt-0.5">
                                {safeFormatLocaleDateTime(entry.timestamp)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Active Owner Sessions List (Job A2) */}
                    <div className="rounded-2xl bg-[#10141D] border border-[#263146] p-4 sm:p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <Laptop className="w-4 h-4 text-[#00C2FF]" />
                          <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                            {t('Sessions', '活跃管理员会话')}
                          </h3>
                          <span className="px-1.5 py-0.5 rounded-md bg-[#1E2636] text-[10px] font-bold text-[#D1D5DB]">
                            {ownerSessions.length}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void refreshSessions(false)}
                          disabled={loadingSessions}
                          className="h-8 px-3 rounded-lg bg-[#1E2636] hover:bg-[#273145] border border-[#2C374C] text-xs font-bold text-[#00C2FF] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${loadingSessions ? 'animate-spin' : ''}`}
                          />
                          <span>{t('Refresh', '刷新')}</span>
                        </button>
                      </div>

                      {loadingSessions && ownerSessions.length === 0 ? (
                        <div className="py-4 text-center text-xs text-[#9CA3AF]">
                          {t('Loading sessions...', '正在加载会话...')}
                        </div>
                      ) : ownerSessions.length === 0 ? (
                        <div className="rounded-xl bg-[#0D1119] border border-[#1E2636] p-3.5 text-center text-xs text-[#6B7280]">
                          {t('No active owner sessions tracked.', '暂无活跃管理员会话。')}
                        </div>
                      ) : (
                        <div className="space-y-2 max-h-60 overflow-y-auto arcade-scrollbar pr-1">
                          {ownerSessions.map((s) => {
                            const isRevoking = revokingSessionJti === s.jti;
                            return (
                              <div
                                key={s.jti}
                                className="rounded-xl bg-[#0D1119] border border-[#1E2636] px-3.5 py-2.5 flex items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-bold text-white truncate">
                                      {s.userAgentSummary}
                                    </span>
                                    {s.isCurrent && (
                                      <span className="px-2 py-0.5 rounded-md bg-[#10D98B]/15 border border-[#10D98B]/40 text-[10px] font-bold text-[#10D98B]">
                                        {t('This device', '当前设备')}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[#6B7280] flex flex-wrap items-center gap-x-2">
                                    <span>
                                      {t('Issued', '签发')}: {safeFormatLocaleDateTime(s.issuedAt)}
                                    </span>
                                    <span>·</span>
                                    <span>
                                      {t('Expires', '过期')}: {safeFormatLocaleDateTime(s.expiresAt)}
                                    </span>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  disabled={Boolean(revokingSessionJti) || revokingAllSessions}
                                  onClick={() => void handleRevokeSession(s.jti)}
                                  className="h-8 px-2.5 rounded-lg bg-[#2A191B] hover:bg-[#FF4D2E] border border-[#FF4D2E]/40 text-[#FF9B8A] hover:text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                                >
                                  <LogOut className="w-3.5 h-3.5" />
                                  <span>
                                    {isRevoking
                                      ? t('Revoking...', '注销中...')
                                      : t('Revoke', '注销')}
                                  </span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Sign Out Everywhere */}
                      <div className="pt-2 border-t border-[#1D2535] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <span className="text-[11px] text-[#9CA3AF]">
                          {t(
                            'Revoke every active Owner Settings session across all devices, including this one.',
                            '强制注销包括本设备在内的全部管理员会话。'
                          )}
                        </span>
                        {confirmSignOutAll ? (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={revokingAllSessions}
                              onClick={() => void handleRevokeAllSessions()}
                              className="h-9 px-3.5 rounded-xl bg-[#FF4D2E] hover:bg-[#FF6145] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                            >
                              {revokingAllSessions
                                ? t('Signing out...', '正在注销...')
                                : t('Confirm Sign Out All', '确认全部注销')}
                            </button>
                            <button
                              type="button"
                              disabled={revokingAllSessions}
                              onClick={() => setConfirmSignOutAll(false)}
                              className="h-9 px-3 rounded-xl bg-[#1E2636] hover:bg-[#273145] text-xs font-bold text-[#D1D5DB] cursor-pointer"
                            >
                              {t('Cancel', '取消')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={revokingAllSessions || Boolean(revokingSessionJti)}
                            onClick={() => setConfirmSignOutAll(true)}
                            className="h-9 px-3.5 rounded-xl bg-[#2A191B] hover:bg-[#FF4D2E] border border-[#FF4D2E]/45 text-[#FF9B8A] hover:text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>{t('Sign out everywhere', '在所有设备退出登录')}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Owner Session Sign Out Card */}
                    <div className="rounded-2xl bg-[#10141D] border border-[#222B3B] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-xs font-extrabold uppercase tracking-wider text-white">
                          {t('Owner Session on This Browser', '当前浏览器房主会话')}
                        </div>
                        <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
                          {t(
                            'Sign out to lock Owner Settings on this device until the Master PIN is entered again.',
                            '退出登录后，本设备再次打开房主设置时需要重新输入主密码。'
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleSignOut}
                        className="h-10 px-4 rounded-xl bg-[#2A191B] hover:bg-[#FF4D2E] border border-[#FF4D2E]/45 text-[#FF9B8A] hover:text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>{t('Sign Out Owner', '退出房主登录')}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </OwnerSettingsErrorBoundary>
      </div>

      {/* ================================================================= */}
      {/* JOB 3: ROOM DETAIL DRAWER (Right-side sheet desktop, full mobile) */}
      {/* ================================================================= */}
      <AnimatePresence>
        {isMasterAuthenticated && selectedRoom && (
          <motion.div
            key="owner-room-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedRoomCode(null);
              setConfirmForceEndCode(null);
              setConfirmTransferCode(null);
              setDrawerNotice(null);
            }}
            className="fixed inset-0 z-[60] bg-[#07090E]/75 backdrop-blur-xs flex justify-end"
          >
            <motion.aside
              key={`owner-room-drawer-${selectedRoom.code}`}
              role="dialog"
              aria-modal="true"
              aria-label={t(`Room ${selectedRoom.code} Details`, `房间 ${selectedRoom.code} 详情`)}
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 34 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-lg h-full bg-[#131823] border-l border-[#2A354A] shadow-2xl flex flex-col overflow-hidden text-left"
            >
              {(() => {
                const badge = getRoomStatusBadge(selectedRoom.status);
                const gameName = safeResolveGameName(selectedRoom.selectedGameId, lang);
                const drawerPlayers = Array.isArray(selectedRoom.players)
                  ? selectedRoom.players
                  : [];
                const drawerActivity = (
                  Array.isArray(selectedRoom.activity) ? [...selectedRoom.activity] : []
                ).sort((a, b) => b.timestamp - a.timestamp);
                const canForceEnd = FORCE_ENDABLE_STATUSES.has(selectedRoom.status);
                const eligibleHumans = drawerPlayers.filter(
                  (p) => !p.isBot && p.connected && !p.isHost
                );
                const isConfirmForceEnd = confirmForceEndCode === selectedRoom.code;
                const isForcingEnd = forcingEndCode === selectedRoom.code;
                const isConfirmTransfer = confirmTransferCode === selectedRoom.code;
                const isTransferring = transferringHostCode === selectedRoom.code;
                const isConfirmDrawerClose = confirmCloseCode === selectedRoom.code;
                const isClosingDrawerRoom = closingRoomCode === selectedRoom.code;

                return (
                  <>
                    {/* Drawer Header */}
                    <div className="shrink-0 px-5 py-4 bg-[#10141D] border-b border-[#222B3B] flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-lg font-black tracking-wider text-white bg-[#1B2333] border border-[#2E3B52] px-2.5 py-0.5 rounded-lg">
                            {selectedRoom.code}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#1B2333] border border-[#2A354A] text-[10px] font-bold text-[#CBD5E1] inline-flex items-center gap-1">
                            {selectedRoom.roomMode === 'pocket' ? (
                              <Smartphone className="w-3 h-3 text-[#10D98B]" />
                            ) : (
                              <Monitor className="w-3 h-3 text-[#00C2FF]" />
                            )}
                            {selectedRoom.roomMode === 'pocket'
                              ? t('Pocket Mode', '掌机房')
                              : t('Host Monitor', '大屏房')}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${badge.cls}`}
                          >
                            {badge.text}
                          </span>
                        </div>
                        <div className="text-xs text-[#9CA3AF] mt-1 truncate">
                          {gameName}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRoomCode(null);
                          setConfirmForceEndCode(null);
                          setConfirmTransferCode(null);
                          setDrawerNotice(null);
                        }}
                        aria-label={t('Close room details', '关闭房间详情')}
                        className="h-9 w-9 rounded-xl bg-[#1E2636] hover:bg-[#273145] border border-[#2C374C] text-[#9CA3AF] hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Drawer Scrollable Content */}
                    <div className="flex-1 overflow-y-auto arcade-scrollbar p-5 space-y-5">
                      {drawerNotice && (
                        <div className="rounded-xl bg-[#10D98B]/15 border border-[#10D98B]/45 px-3.5 py-2.5 text-xs font-semibold text-[#10D98B] flex items-center justify-between gap-2">
                          <span>{drawerNotice}</span>
                          <button
                            type="button"
                            onClick={() => setDrawerNotice(null)}
                            className="text-[#10D98B] hover:text-white cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {/* Room Overview Metadata Grid */}
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="rounded-xl bg-[#0D1119] border border-[#222B3B] p-3">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                            {t('Current Game', '当前游戏')}
                          </div>
                          <div className="text-xs font-bold text-white mt-1 truncate">
                            {gameName}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#0D1119] border border-[#222B3B] p-3">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                            {t('Host Connection', '房主连接状态')}
                          </div>
                          <div
                            className={`text-xs font-bold mt-1 ${
                              selectedRoom.hostConnected ? 'text-[#10D98B]' : 'text-[#FF9B8A]'
                            }`}
                          >
                            {selectedRoom.hostConnected
                              ? t('Connected', '在线')
                              : t('Offline', '离线')}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#0D1119] border border-[#222B3B] p-3">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                            {t('Created At', '创建时间')}
                          </div>
                          <div className="font-mono text-xs font-bold text-[#E5E7EB] mt-1">
                            {safeFormatClockTime(selectedRoom.createdAt)}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#0D1119] border border-[#222B3B] p-3">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                            {t('Elapsed', '已运行')}
                          </div>
                          <div className="text-xs font-bold text-[#00C2FF] mt-1">
                            {formatElapsedDuration(
                              selectedRoom.createdAt,
                              dashboard.serverTime,
                              lang
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Players Table */}
                      <div className="space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-[#9CA3AF] flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-[#00C2FF]" />
                          <span>
                            {t('Players', '房间玩家')} ({drawerPlayers.length})
                          </span>
                        </div>
                        {drawerPlayers.length === 0 ? (
                          <div className="rounded-xl bg-[#0D1119] border border-[#222B3B] p-4 text-center text-xs text-[#6B7280]">
                            {t('No players in this room yet.', '房间内暂无玩家。')}
                          </div>
                        ) : (
                          <div className="rounded-xl bg-[#0D1119] border border-[#222B3B] overflow-hidden">
                            <table className="w-full text-left border-collapse">
                              <thead>
                                <tr className="border-b border-[#1E2636] text-[10px] font-bold uppercase tracking-wider text-[#6B7280] bg-[#10141D]">
                                  <th className="py-2 px-3">{t('Player', '玩家')}</th>
                                  <th className="py-2 px-2">{t('Type', '类型')}</th>
                                  <th className="py-2 px-2">{t('State', '状态')}</th>
                                  <th className="py-2 px-3 text-right">{t('Score', '得分')}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#1A2130] text-xs">
                                {drawerPlayers.map((p) => (
                                  <tr key={p.id}>
                                    <td className="py-2 px-3">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span
                                          className="w-2.5 h-2.5 rounded-full shrink-0"
                                          style={{
                                            backgroundColor: p.colorHex || '#00C2FF',
                                          }}
                                        />
                                        <span className="font-semibold text-white truncate max-w-[130px]">
                                          {p.name}
                                        </span>
                                        {p.isHost && (
                                          <span
                                            title={t('Room Host', '房主')}
                                            className="inline-flex items-center text-[#FFB800] shrink-0"
                                          >
                                            <Crown className="w-3.5 h-3.5" />
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-2 px-2">
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                          p.isBot
                                            ? 'bg-[#00C2FF]/15 text-[#00C2FF]'
                                            : 'bg-[#1E2636] text-[#D1D5DB]'
                                        }`}
                                      >
                                        {p.isBot ? t('AI', '机器人') : t('Human', '玩家')}
                                      </span>
                                    </td>
                                    <td className="py-2 px-2">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span
                                          className={`text-[10px] font-bold ${
                                            p.connected || p.isBot
                                              ? 'text-[#10D98B]'
                                              : 'text-[#6B7280]'
                                          }`}
                                        >
                                          {p.connected || p.isBot
                                            ? t('Online', '在线')
                                            : t('Offline', '离线')}
                                        </span>
                                        {p.ready && (
                                          <span className="px-1.5 py-0.5 rounded bg-[#10D98B]/15 text-[#10D98B] text-[9px] font-extrabold">
                                            {t('Ready', '已准备')}
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono font-bold text-[#10D98B]">
                                      {p.score}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Room Activity Timeline (Newest First) */}
                      <div className="space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-[#9CA3AF] flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5 text-[#00C2FF]" />
                          <span>
                            {t('Activity Timeline', '房间活动时间线')} ({drawerActivity.length})
                          </span>
                        </div>
                        {drawerActivity.length === 0 ? (
                          <div className="rounded-xl bg-[#0D1119] border border-[#222B3B] p-4 text-center text-xs text-[#6B7280]">
                            {t('No events recorded yet.', '暂无活动记录。')}
                          </div>
                        ) : (
                          <div className="rounded-xl bg-[#0D1119] border border-[#222B3B] divide-y divide-[#1A2130] max-h-60 overflow-y-auto arcade-scrollbar">
                            {drawerActivity.map((evt) => (
                              <div
                                key={evt.id}
                                className="px-3 py-2.5 flex items-start justify-between gap-2.5 text-xs"
                              >
                                <div className="flex items-start gap-2 min-w-0">
                                  <span className="mt-0.5 shrink-0">
                                    {renderRoomActivityIcon(evt.kind)}
                                  </span>
                                  <span className="text-[#E5E7EB] leading-snug break-words">
                                    {lang === 'zh' ? evt.summaryZh : evt.summaryEn}
                                  </span>
                                </div>
                                <span className="font-mono text-[10px] text-[#6B7280] shrink-0 mt-0.5">
                                  {safeFormatClockTime(evt.timestamp)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Drawer Owner Actions Footer */}
                    <div className="shrink-0 p-4 bg-[#10141D] border-t border-[#222B3B] space-y-3">
                      {/* Transfer Host Picker & Confirm */}
                      <div className="rounded-xl bg-[#151B28] border border-[#242E42] p-3 space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#D1D5DB] flex items-center gap-1.5">
                          <ArrowRightLeft className="w-3.5 h-3.5 text-[#A855F7]" />
                          <span>{t('Transfer Host', '移交房主权限')}</span>
                        </div>
                        {eligibleHumans.length === 0 ? (
                          <p className="text-[11px] text-[#6B7280]">
                            {t(
                              'No other connected human player available to receive host control.',
                              '当前没有其他在线真人玩家可接管房主权限。'
                            )}
                          </p>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={transferTargetPlayerId}
                              onChange={(e) => {
                                setTransferTargetPlayerId(e.target.value);
                                setConfirmTransferCode(null);
                              }}
                              aria-label={t('Select new host player', '选择新房主玩家')}
                              className="flex-1 min-w-[140px] h-9 px-2.5 rounded-lg bg-[#0D1119] border border-[#2A354A] text-xs font-bold text-white focus:border-[#A855F7] focus:outline-none"
                            >
                              {eligibleHumans.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>

                            {isConfirmTransfer ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isTransferring || !transferTargetPlayerId}
                                  onClick={() =>
                                    void handleTransferHost(
                                      selectedRoom.code,
                                      transferTargetPlayerId
                                    )
                                  }
                                  className="h-9 px-3 rounded-lg bg-[#A855F7] hover:bg-[#B86BFF] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                                >
                                  {isTransferring
                                    ? t('Transferring...', '移交中...')
                                    : t('Confirm', '确认移交')}
                                </button>
                                <button
                                  type="button"
                                  disabled={isTransferring}
                                  onClick={() => setConfirmTransferCode(null)}
                                  className="h-9 px-2.5 rounded-lg bg-[#1E2636] hover:bg-[#273145] text-xs font-bold text-[#D1D5DB] cursor-pointer"
                                >
                                  {t('Cancel', '取消')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={!transferTargetPlayerId}
                                onClick={() => setConfirmTransferCode(selectedRoom.code)}
                                className="h-9 px-3 rounded-lg bg-[#A855F7]/20 hover:bg-[#A855F7] border border-[#A855F7]/50 text-[#D8B4FE] hover:text-white text-xs font-bold cursor-pointer transition-colors"
                              >
                                {t('Transfer Host', '移交房主')}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Force End Match + Close Room Row */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {/* Force End Match */}
                        <div className="flex items-center gap-1.5">
                          {isConfirmForceEnd ? (
                            <>
                              <button
                                type="button"
                                disabled={isForcingEnd}
                                onClick={() => void handleForceEndMatch(selectedRoom.code)}
                                className="h-9 px-3 rounded-lg bg-[#FFB800] hover:bg-[#FFC933] text-[#14120B] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                              >
                                <Square className="w-3.5 h-3.5" />
                                <span>
                                  {isForcingEnd
                                    ? t('Ending...', '结束中...')
                                    : t('Confirm End Match', '确认结束对局')}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={isForcingEnd}
                                onClick={() => setConfirmForceEndCode(null)}
                                className="h-9 px-2.5 rounded-lg bg-[#1E2636] hover:bg-[#273145] text-xs font-bold text-[#D1D5DB] cursor-pointer"
                              >
                                {t('Cancel', '取消')}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={!canForceEnd}
                              title={
                                canForceEnd
                                  ? t(
                                      'End the running match and move room to Results or Lobby',
                                      '强制结束当前对局并返回结算或大厅'
                                    )
                                  : t(
                                      'Room is already in Lobby or Results',
                                      '房间当前已在大厅或结算界面'
                                    )
                              }
                              onClick={() => setConfirmForceEndCode(selectedRoom.code)}
                              className={`h-9 px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                                canForceEnd
                                  ? 'bg-[#FFB800]/15 hover:bg-[#FFB800] border-[#FFB800]/50 text-[#FFD166] hover:text-[#14120B] cursor-pointer'
                                  : 'bg-[#171C27] border-[#242B3A] text-[#6B7280] opacity-55 cursor-not-allowed'
                              }`}
                            >
                              <Square className="w-3.5 h-3.5" />
                              <span>{t('Force End Match', '强制结束对局')}</span>
                            </button>
                          )}
                        </div>

                        {/* Close Room */}
                        <div className="flex items-center gap-1.5">
                          {isConfirmDrawerClose ? (
                            <>
                              <button
                                type="button"
                                disabled={isClosingDrawerRoom}
                                onClick={() => void handleCloseActiveRoom(selectedRoom.code)}
                                className="h-9 px-3 rounded-lg bg-[#FF4D2E] hover:bg-[#FF6145] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                              >
                                <Power className="w-3.5 h-3.5" />
                                <span>
                                  {isClosingDrawerRoom
                                    ? t('Closing...', '关闭中...')
                                    : t('Confirm Close', '确认关闭')}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={isClosingDrawerRoom}
                                onClick={() => setConfirmCloseCode(null)}
                                className="h-9 px-2.5 rounded-lg bg-[#1E2636] hover:bg-[#273145] text-xs font-bold text-[#D1D5DB] cursor-pointer"
                              >
                                {t('Cancel', '取消')}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmCloseCode(selectedRoom.code)}
                              className="h-9 px-3 rounded-lg bg-[#2A191B] hover:bg-[#FF4D2E] border border-[#FF4D2E]/45 text-[#FF9B8A] hover:text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <Power className="w-3.5 h-3.5" />
                              <span>{t('Close Room', '关闭房间')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </>
                );
              })()}
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export const OwnerSettingsModal = GuestPassManagerModal;
