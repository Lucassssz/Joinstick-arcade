import { useState } from 'react';
import { motion } from 'motion/react';
import { Bot } from 'lucide-react';
import type { GameId } from '../shared/types';
import { useLanguage } from '../lib/i18n';
import { preloadRuleChatbotDrawer } from '../lib/lazyPreload';
import { LazyRuleChatbotDrawer } from './LazyRuleChatbotDrawer';

export function RuleChatbotFloatingButton({
  activeGameId = null,
  isOpen: controlledOpen,
  onOpen,
  onClose,
}: {
  activeGameId?: GameId | null;
  isOpen?: boolean;
  onOpen?: () => void;
  onClose?: () => void;
}) {
  const { t } = useLanguage();
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;

  const handleOpen = () => {
    preloadRuleChatbotDrawer();
    if (onOpen) onOpen();
    if (!isControlled) setInternalOpen(true);
  };

  const handleClose = () => {
    if (onClose) onClose();
    if (!isControlled) setInternalOpen(false);
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0, scale: 0.72, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 360, damping: 22, delay: 0.42 }}
        className="fixed bottom-4 right-4 z-50"
      >
        <button
          type="button"
          onClick={handleOpen}
          onMouseEnter={preloadRuleChatbotDrawer}
          onPointerDown={preloadRuleChatbotDrawer}
          onFocus={preloadRuleChatbotDrawer}
          aria-label={t('Open Guide Bot', '打开平台助手')}
          title={t('Guide Bot', '平台助手')}
          className="w-12 h-12 rounded-full bg-[#0E1624]/95 hover:bg-[#142238] border border-[#00C2FF]/60 text-white shadow-[0_8px_24px_rgba(0,194,255,0.28)] backdrop-blur-md inline-flex items-center justify-center cursor-pointer hover:scale-105 hover:brightness-110 active:scale-95 transition-all"
        >
          <Bot className="w-5 h-5 text-[#00C2FF]" />
        </button>
      </motion.div>

      <LazyRuleChatbotDrawer
        isOpen={open}
        onClose={handleClose}
        activeGameId={activeGameId}
      />
    </>
  );
}
