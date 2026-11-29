import { Suspense, lazy, type ComponentProps } from 'react';
import { loadPocketArenaCanvas } from '../lib/lazyPreload';
import type { PocketArenaCanvas as PocketArenaCanvasType } from './PocketArenaCanvas';

const InnerPocketArenaCanvas = lazy(() =>
  loadPocketArenaCanvas().then((m) => ({ default: m.PocketArenaCanvas }))
);

export function LazyPocketArenaCanvas(props: ComponentProps<typeof PocketArenaCanvasType>) {
  return (
    <Suspense fallback={null}>
      <InnerPocketArenaCanvas {...props} />
    </Suspense>
  );
}
