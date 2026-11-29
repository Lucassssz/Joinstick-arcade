// Cached dynamic import loaders & prewarm helpers for route-level and modal code-splitting.
// Calling load* or preload* multiple times reuses the exact same in-flight/resolved Promise.

export type HostMonitorModule = typeof import('../components/HostMonitor');
export type TutorialViewModule = typeof import('../components/TutorialView');
export type HostAccessModalModule = typeof import('../components/HostAccessModal');
export type RuleChatbotDrawerModule = typeof import('../components/RuleChatbotDrawer');
export type ChaosWheelModalModule = typeof import('../components/ChaosWheelModal');
export type PocketLobbyViewModule = typeof import('../components/PocketLobbyView');
export type PocketArenaCanvasModule = typeof import('../components/PocketArenaCanvas');
export type CardControllerDeckModule = typeof import('../components/CardControllerDeck');

let hostMonitorPromise: Promise<HostMonitorModule> | null = null;
let tutorialViewPromise: Promise<TutorialViewModule> | null = null;
let ownerSettingsPromise: Promise<HostAccessModalModule> | null = null;
let ruleChatbotPromise: Promise<RuleChatbotDrawerModule> | null = null;
let chaosWheelPromise: Promise<ChaosWheelModalModule> | null = null;
let pocketLobbyPromise: Promise<PocketLobbyViewModule> | null = null;
let pocketArenaPromise: Promise<PocketArenaCanvasModule> | null = null;
let cardControllerDeckPromise: Promise<CardControllerDeckModule> | null = null;

export function loadHostMonitor(): Promise<HostMonitorModule> {
  if (!hostMonitorPromise) {
    hostMonitorPromise = import('../components/HostMonitor');
  }
  return hostMonitorPromise;
}

export function preloadHostMonitor(): void {
  void loadHostMonitor().catch(() => {});
}

export function loadTutorialView(): Promise<TutorialViewModule> {
  if (!tutorialViewPromise) {
    tutorialViewPromise = import('../components/TutorialView');
  }
  return tutorialViewPromise;
}

export function preloadTutorialView(): void {
  void loadTutorialView().catch(() => {});
}

export function loadOwnerSettingsModal(): Promise<HostAccessModalModule> {
  if (!ownerSettingsPromise) {
    ownerSettingsPromise = import('../components/HostAccessModal');
  }
  return ownerSettingsPromise;
}

export function preloadOwnerSettingsModal(): void {
  void loadOwnerSettingsModal().catch(() => {});
}

export function loadRuleChatbotDrawer(): Promise<RuleChatbotDrawerModule> {
  if (!ruleChatbotPromise) {
    ruleChatbotPromise = import('../components/RuleChatbotDrawer');
  }
  return ruleChatbotPromise;
}

export function preloadRuleChatbotDrawer(): void {
  void loadRuleChatbotDrawer().catch(() => {});
}

export function loadChaosWheelModal(): Promise<ChaosWheelModalModule> {
  if (!chaosWheelPromise) {
    chaosWheelPromise = import('../components/ChaosWheelModal');
  }
  return chaosWheelPromise;
}

export function preloadChaosWheelModal(): void {
  void loadChaosWheelModal().catch(() => {});
}

export function loadPocketLobbyView(): Promise<PocketLobbyViewModule> {
  if (!pocketLobbyPromise) {
    pocketLobbyPromise = import('../components/PocketLobbyView');
  }
  return pocketLobbyPromise;
}

export function preloadPocketLobbyView(): void {
  void loadPocketLobbyView().catch(() => {});
}

export function loadPocketArenaCanvas(): Promise<PocketArenaCanvasModule> {
  if (!pocketArenaPromise) {
    pocketArenaPromise = import('../components/PocketArenaCanvas');
  }
  return pocketArenaPromise;
}

export function preloadPocketArenaCanvas(): void {
  void loadPocketArenaCanvas().catch(() => {});
}

export function loadCardControllerDeck(): Promise<CardControllerDeckModule> {
  if (!cardControllerDeckPromise) {
    cardControllerDeckPromise = import('../components/CardControllerDeck');
  }
  return cardControllerDeckPromise;
}

export function preloadCardControllerDeck(): void {
  void loadCardControllerDeck().catch(() => {});
}
