import { Suspense, lazy, type ComponentProps } from 'react';
import type { RuleAnimationCard as RuleAnimationCardType } from './RuleAnimationCard';

let ruleAnimPromise: Promise<typeof import('./RuleAnimationCard')> | null = null;
export function preloadRuleAnimationCard(): void {
  if (!ruleAnimPromise) {
    ruleAnimPromise = import('./RuleAnimationCard');
  }
}

const InnerRuleAnimationCard = lazy(() => {
  preloadRuleAnimationCard();
  return ruleAnimPromise!.then((m) => ({ default: m.RuleAnimationCard }));
});

export function LazyRuleAnimationCard(props: ComponentProps<typeof RuleAnimationCardType>) {
  return (
    <Suspense fallback={null}>
      <InnerRuleAnimationCard {...props} />
    </Suspense>
  );
}
