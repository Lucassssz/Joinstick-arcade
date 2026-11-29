import { Suspense, lazy, useEffect, useState } from 'react';
import type { MutatorId } from '../shared/modifiers';
import { loadChaosWheelModal } from '../lib/lazyPreload';

const InnerChaosWheelModal = lazy(() =>
  loadChaosWheelModal().then((m) => ({ default: m.ChaosWheelModal }))
);

interface LazyChaosWheelModalProps {
  open: boolean;
  activeMutator: MutatorId;
  spinSeq: number;
  remoteLocked: boolean;
  hostName?: string | null;
  mutatorsAllowed?: boolean;
  onSpin: () => void;
  onSelectMutator: (mutatorId: MutatorId) => void;
  onClose: () => void;
}

export function LazyChaosWheelModal(props: LazyChaosWheelModalProps) {
  const [hasOpened, setHasOpened] = useState(props.open);

  useEffect(() => {
    if (props.open) setHasOpened(true);
  }, [props.open]);

  if (!hasOpened) return null;

  return (
    <Suspense fallback={null}>
      <InnerChaosWheelModal {...props} hostName={props.hostName ?? undefined} />
    </Suspense>
  );
}
