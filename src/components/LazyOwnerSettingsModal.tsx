import { Suspense, lazy, useEffect, useState } from 'react';
import { loadOwnerSettingsModal } from '../lib/lazyPreload';

const LazyGuestPassManager = lazy(() =>
  loadOwnerSettingsModal().then((m) => ({ default: m.GuestPassManagerModal }))
);

interface LazyOwnerSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onRequestReauth?: () => void;
}

export function LazyOwnerSettingsModal(props: LazyOwnerSettingsModalProps) {
  const [hasOpened, setHasOpened] = useState(props.open);

  useEffect(() => {
    if (props.open) setHasOpened(true);
  }, [props.open]);

  if (!hasOpened) return null;

  return (
    <Suspense
      fallback={
        props.open ? (
          <div
            onClick={props.onClose}
            className="fixed inset-0 z-50 bg-[#0B0E14]/85 backdrop-blur-md flex items-center justify-center p-4"
          >
            <div className="w-11 h-11 rounded-full border-4 border-[#262C38] border-t-[#00C2FF] animate-spin" />
          </div>
        ) : null
      }
    >
      <LazyGuestPassManager {...props} />
    </Suspense>
  );
}
