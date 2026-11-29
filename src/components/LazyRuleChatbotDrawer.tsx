import { Suspense, lazy, useEffect, useState } from 'react';
import type { GameId } from '../shared/types';
import { loadRuleChatbotDrawer } from '../lib/lazyPreload';

const InnerRuleChatbotDrawer = lazy(() =>
  loadRuleChatbotDrawer().then((m) => ({ default: m.RuleChatbotDrawer }))
);

interface LazyRuleChatbotDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeGameId?: GameId | null;
  roomPlayerCount?: number;
  onSelectGame?: (gameId: GameId) => void;
}

export function LazyRuleChatbotDrawer(props: LazyRuleChatbotDrawerProps) {
  const [hasOpened, setHasOpened] = useState(props.isOpen);

  useEffect(() => {
    if (props.isOpen) setHasOpened(true);
  }, [props.isOpen]);

  if (!hasOpened) return null;

  return (
    <Suspense fallback={null}>
      <InnerRuleChatbotDrawer {...props} />
    </Suspense>
  );
}
