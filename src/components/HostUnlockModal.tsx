import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Lock, SlidersHorizontal, Wrench } from 'lucide-react';
import {
  fetchHostAuthStatus,
  fetchPlatformConfig,
  getMaintenanceMessage,
  usePlatformConfig,
  usePublicAccessOpen,
  verifyHostCode,
} from '../lib/hostAuth';
import { useLanguage } from '../lib/i18n';

interface HostUnlockModalProps {
  open: boolean;
  target: 'host' | 'pocket' | 'passes';
  onClose: () => void;
  onUnlocked: () => void;
}

export function HostUnlockModal({ open, target, onClose, onUnlocked }: HostUnlockModalProps) {
  const { lang, t } = useLanguage();
  const publicAccessOpen = usePublicAccessOpen();
  const platformConfig = usePlatformConfig();
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const onUnlockedRef = useRef(onUnlocked);
  onUnlockedRef.current = onUnlocked;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const isOwnerOnly = target === 'passes';
  const maintenanceBlocked = !isOwnerOnly && platformConfig.maintenance.enabled;

  // If the Owner unlocks the platform on another device while this modal is open, unlock immediately
  useEffect(() => {
    if (!open || isOwnerOnly || maintenanceBlocked) return;
    if (publicAccessOpen) {
      onUnlockedRef.current();
    }
  }, [open, isOwnerOnly, maintenanceBlocked, publicAccessOpen]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCodeInput('');
    setShowPin(false);
    setErrorMsg(null);
    setLoadingStatus(true);
    Promise.all([
      fetchHostAuthStatus().catch(() => null),
      fetchPlatformConfig().catch(() => null),
    ])
      .then(([status, cfg]) => {
        if (cancelled) return;
        if (status?.publicAccessOpen && !isOwnerOnly && !cfg?.maintenance?.enabled) {
          onUnlockedRef.current();
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingStatus(false);
      });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, isOwnerOnly]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || maintenanceBlocked) return;
    const trimmed = codeInput.trim();
    if (!trimmed) {
      setErrorMsg(
        isOwnerOnly
          ? t('Enter your Owner Master PIN.', '请输入房主管理密码。')
          : t('Enter your Master PIN or a Friend Guest Pass.', '请输入房主密码或访客临时口令。')
      );
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await verifyHostCode(trimmed, { requireMaster: isOwnerOnly });
      onUnlocked();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isOwnerOnly
          ? t('Invalid Owner Master PIN.', '房主管理密码错误。')
          : t('Invalid Master PIN or Guest Pass.', '密码或访客口令无效。')
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-[#0B0E14]/85 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-md w-full rounded-3xl bg-[#151B26] border-2 border-[#2A354A] shadow-2xl p-6 sm:p-8 text-center"
      >
        <div
          className={`w-14 h-14 rounded-2xl border flex items-center justify-center mx-auto mb-4 ${
            maintenanceBlocked
              ? 'bg-[#FFB800]/15 border-[#FFB800]/45 text-[#FFB800]'
              : isOwnerOnly
              ? 'bg-[#00C2FF]/15 border-[#00C2FF]/40 text-[#00C2FF]'
              : 'bg-[#FF4D2E]/20 border-[#FF4D2E]/40 text-[#FF4D2E]'
          }`}
        >
          {maintenanceBlocked ? (
            <Wrench className="w-7 h-7" />
          ) : isOwnerOnly ? (
            <SlidersHorizontal className="w-7 h-7" />
          ) : (
            <Lock className="w-7 h-7" />
          )}
        </div>

        <h2 id="pin-modal-title" className="font-display text-2xl font-extrabold text-white">
          {maintenanceBlocked
            ? t('Maintenance Mode Active', '平台维护中')
            : isOwnerOnly
            ? t('Owner Settings', '房主设置')
            : target === 'pocket'
            ? t('Unlock Pocket Mode', '解锁掌机开房模式')
            : t('Unlock Host Monitor', '解锁大屏主持端')}
        </h2>

        {maintenanceBlocked ? (
          <div className="mt-4 space-y-5">
            <div className="rounded-2xl bg-[#FFB800]/12 border border-[#FFB800]/40 px-4 py-3.5 text-sm font-semibold text-[#FDE68A] leading-relaxed">
              {getMaintenanceMessage(platformConfig.maintenance, lang)}
            </div>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              {t(
                'New room creation is paused while maintenance is active. You can still join existing rooms with a 4-letter room code.',
                '维护期间暂不开放创建新房间，但你仍可使用 4 位房间码加入已开启的房间。'
              )}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="w-full h-12 rounded-xl bg-[#1E2636] hover:bg-[#273145] text-sm font-bold text-white cursor-pointer transition-colors"
            >
              {t('Got it', '知道了')}
            </button>
          </div>
        ) : (
          <>
            <p className="mt-2 text-sm text-[#9CA3AF] leading-relaxed">
              {isOwnerOnly
                ? t(
                    'Enter your private Master PIN to open Owner Settings, monitor active rooms, share the platform, and manage access.',
                    '请输入你的房主管理密码以进入房主设置、监控活跃房间、分享平台及管理访客权限。'
                  )
                : target === 'pocket'
                ? t(
                    'Enter your private Master PIN or a temporary Friend Guest Pass (e.g. GP-XXXX-XXXX).',
                    '请输入你的房主管理密码，或朋友分享的访客临时口令（如 GP-XXXX-XXXX）。'
                  )
                : t(
                    'Enter your private Master PIN or a temporary Friend Guest Pass to open a room.',
                    '请输入你的房主管理密码，或输入访客临时口令来创建游戏房间。'
                  )}
            </p>

            {loadingStatus ? (
              <div className="py-8 text-xs text-[#9CA3AF]">
                {t('Checking security status...', '正在验证安全配置...')}
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-6 space-y-3.5">
                <div className="relative">
                  <input
                    type={isOwnerOnly && !showPin ? 'password' : 'text'}
                    maxLength={24}
                    value={codeInput}
                    onChange={(e) => {
                      setCodeInput(e.target.value);
                      setErrorMsg(null);
                    }}
                    placeholder={
                      isOwnerOnly
                        ? '••••••••'
                        : t('PIN or GP-XXXX-XXXX', '输入密码或访客口令')
                    }
                    autoFocus
                    autoComplete="off"
                    aria-label={
                      isOwnerOnly
                        ? t('Owner Master PIN', '房主管理密码')
                        : t('Master PIN or Guest Pass', '管理密码或访客口令')
                    }
                    className={`w-full h-14 rounded-xl bg-[#0B0E14] border border-[#2A354A] focus:border-[#00C2FF] focus:outline-none font-mono text-lg sm:text-xl font-bold text-center text-white placeholder:text-[#4B5563] ${
                      isOwnerOnly
                        ? showPin
                          ? 'pl-11 pr-11 tracking-[0.2em]'
                          : 'pl-11 pr-11 tracking-[0.35em]'
                        : 'px-4 tracking-[0.14em] uppercase'
                    }`}
                  />
                  {isOwnerOnly && (
                    <button
                      type="button"
                      onClick={() => setShowPin((prev) => !prev)}
                      aria-label={showPin ? t('Hide PIN', '隐藏密码') : t('Show PIN', '显示密码')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 h-9 w-9 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-[#1E2636] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  )}
                </div>

                {errorMsg && (
                  <div className="rounded-xl bg-[#FF4D2E]/15 border border-[#FF4D2E]/40 px-3 py-2 text-xs font-semibold text-[#FF9B8A]">
                    {errorMsg}
                  </div>
                )}

                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-1 h-12 rounded-xl bg-[#1E2636] hover:bg-[#273145] text-sm font-bold text-white cursor-pointer transition-colors"
                  >
                    {t('Cancel', '取消')}
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="tactile-btn flex-1 h-12 rounded-xl text-sm font-bold cursor-pointer disabled:opacity-60 bg-[#FF4D2E] hover:bg-[#FF6145] text-white shadow-[0_3px_0_#B82E17]"
                  >
                    {submitting ? t('Verifying...', '验证中...') : t('Unlock', '解锁进入')}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
