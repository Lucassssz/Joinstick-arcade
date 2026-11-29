import { Suspense, lazy, type ComponentProps } from 'react';
import { loadCardControllerDeck } from '../lib/lazyPreload';
import type { CardControllerDeck as CardControllerDeckType } from './CardControllerDeck';

const InnerCardControllerDeck = lazy(() =>
  loadCardControllerDeck().then((m) => ({ default: m.CardControllerDeck }))
);

export function LazyCardControllerDeck(props: ComponentProps<typeof CardControllerDeckType>) {
  return (
    <Suspense fallback={null}>
      <InnerCardControllerDeck {...props} />
    </Suspense>
  );
}
