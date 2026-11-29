import { Suspense, lazy, type ComponentProps } from 'react';
import { loadPocketLobbyView } from '../lib/lazyPreload';
import type { PocketLobbyView as PocketLobbyViewType } from './PocketLobbyView';

const InnerPocketLobbyView = lazy(() =>
  loadPocketLobbyView().then((m) => ({ default: m.PocketLobbyView }))
);

export function LazyPocketLobbyView(props: ComponentProps<typeof PocketLobbyViewType>) {
  return (
    <Suspense fallback={null}>
      <InnerPocketLobbyView {...props} />
    </Suspense>
  );
}
