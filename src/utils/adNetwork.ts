import { AdSettings } from '../types';

export type ConsentChoice = 'unset' | 'personalized' | 'non_personalized';

const CONSENT_KEY = 'cq_ad_consent_v1';
const HIDDEN_ADS_KEY = 'cq_hidden_ads_v1';

// Official Google AdMob public test unit IDs (safe for development & pre-approval builds)
export const GOOGLE_ADMOB_TEST_UNITS = {
  ios: {
    appId: 'ca-app-pub-3940256099942544~1458002511',
    nativeUnit: 'ca-app-pub-3940256099942544/3986624511',
    interstitialUnit: 'ca-app-pub-3940256099942544/4411468910',
    rewardedUnit: 'ca-app-pub-3940256099942544/1712485313',
  },
  android: {
    appId: 'ca-app-pub-3940256099942544~3347511713',
    nativeUnit: 'ca-app-pub-3940256099942544/2247696110',
    interstitialUnit: 'ca-app-pub-3940256099942544/1033173712',
    rewardedUnit: 'ca-app-pub-3940256099942544/5224354917',
  },
} as const;

export interface CosmeticItemDef {
  id: string;
  slot: 'frame' | 'badge' | 'aura';
  name: string;
  description: string;
  cssClass: string;
  previewColor: string;
  tier: 'purple' | 'blue' | 'gold';
}

// 100% cosmetic items — zero gameplay advantage, zero cash value, unlocked purely via voluntary rewarded ads
export const COSMETIC_CATALOG: CosmeticItemDef[] = [
  {
    id: 'frame-neon-pulse',
    slot: 'frame',
    name: 'Neon Pulse Ring',
    description: 'Animated electric purple & cyan avatar border',
    cssClass: 'cq-cosmetic-frame-neon',
    previewColor: '#a855f7',
    tier: 'purple',
  },
  {
    id: 'frame-solar-gold',
    slot: 'frame',
    name: 'Solar Crown Frame',
    description: 'Radiant championship gold shimmer ring around your avatar',
    cssClass: 'cq-cosmetic-frame-gold',
    previewColor: '#f5c542',
    tier: 'gold',
  },
  {
    id: 'frame-cyber-prism',
    slot: 'frame',
    name: 'Cyber Prism Halo',
    description: 'Conic holographic prism ring for standout creators',
    cssClass: 'cq-cosmetic-frame-prism',
    previewColor: '#00e5ff',
    tier: 'blue',
  },
  {
    id: 'badge-star-supporter',
    slot: 'badge',
    name: 'Arena Supporter',
    description: 'Animated star badge shown beside your display name',
    cssClass: 'cq-cosmetic-badge-star',
    previewColor: '#f5c542',
    tier: 'gold',
  },
  {
    id: 'badge-neon-spark',
    slot: 'badge',
    name: 'Volt Spark',
    description: 'Electric animated lightning emblem on your profile',
    cssClass: 'cq-cosmetic-badge-volt',
    previewColor: '#00e5ff',
    tier: 'blue',
  },
  {
    id: 'badge-cosmic-crown',
    slot: 'badge',
    name: 'Cosmic Crest',
    description: 'Iridescent animated crest for dedicated challengers',
    cssClass: 'cq-cosmetic-badge-cosmic',
    previewColor: '#c084fc',
    tier: 'purple',
  },
  {
    id: 'aura-aurora-wave',
    slot: 'aura',
    name: 'Aurora Wave Aura',
    description: 'Animated glowing ambient shimmer across your profile banner',
    cssClass: 'cq-cosmetic-aura-aurora',
    previewColor: '#00e5ff',
    tier: 'blue',
  },
  {
    id: 'aura-royal-gold',
    slot: 'aura',
    name: 'Championship Gold Aura',
    description: 'Animated golden spotlight glow around your profile card',
    cssClass: 'cq-cosmetic-aura-gold',
    previewColor: '#f5c542',
    tier: 'gold',
  },
];

export function getCosmeticById(id?: string): CosmeticItemDef | undefined {
  if (!id) return undefined;
  return COSMETIC_CATALOG.find((c) => c.id === id);
}

export function getStoredConsent(): ConsentChoice {
  try {
    const val = localStorage.getItem(CONSENT_KEY);
    if (val === 'personalized' || val === 'non_personalized') return val;
  } catch {
    // ignore
  }
  return 'unset';
}

export function saveConsentChoice(choice: 'personalized' | 'non_personalized'): void {
  try {
    localStorage.setItem(CONSENT_KEY, choice);
  } catch {
    // ignore
  }
  const win = window as unknown as {
    adsbygoogle?: { requestNonPersonalizedAds?: number } & unknown[];
  };
  win.adsbygoogle = win.adsbygoogle || [];
  win.adsbygoogle.requestNonPersonalizedAds = choice === 'non_personalized' ? 1 : 0;
}

export function getHiddenAdIds(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(HIDDEN_ADS_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

export function hideAdIdLocally(adId: string): Set<string> {
  const next = getHiddenAdIds();
  next.add(adId);
  try {
    localStorage.setItem(HIDDEN_ADS_KEY, JSON.stringify(Array.from(next).slice(-100)));
  } catch {
    // ignore
  }
  return next;
}

let adsenseScriptRequestedFor = '';

/**
 * Loads Google AdSense lazily on browser idle so it NEVER delays initial render,
 * video preloading, or media uploads. Respects GDPR/CCPA non-personalized preference.
 */
export function ensureAdSenseLoaded(settings: AdSettings, consent: ConsentChoice): boolean {
  const pubId = (settings.adsensePublisherId || '').trim();
  if (!pubId || !/^ca-pub-\d{10,20}$/i.test(pubId)) return false;
  if (consent === 'unset') return false;

  const win = window as unknown as {
    adsbygoogle?: { requestNonPersonalizedAds?: number } & unknown[];
  };
  win.adsbygoogle = win.adsbygoogle || [];
  win.adsbygoogle.requestNonPersonalizedAds = consent === 'non_personalized' ? 1 : 0;

  if (adsenseScriptRequestedFor === pubId) return true;
  if (document.querySelector(`script[data-cq-adsense="${pubId}"]`)) {
    adsenseScriptRequestedFor = pubId;
    return true;
  }

  adsenseScriptRequestedFor = pubId;
  const inject = () => {
    const s = document.createElement('script');
    s.async = true;
    s.defer = true;
    s.crossOrigin = 'anonymous';
    s.dataset.cqAdsense = pubId;
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(pubId)}`;
    document.head.appendChild(s);
  };

  const idleWin = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void;
  };
  if (typeof idleWin.requestIdleCallback === 'function') {
    idleWin.requestIdleCallback(inject, { timeout: 3500 });
  } else {
    globalThis.setTimeout(inject, 2000);
  }
  return true;
}

/**
 * Native Google AdMob Bridge (Capacitor / iOS / Android WebView ready).
 * Detects native AdMob plugin when wrapped for iOS/Android App Stores and
 * cleanly falls back to compliant Test Mode on standard web browsers.
 */
interface CapacitorAdMobPlugin {
  initialize?: (opts: { requestTrackingAuthorization?: boolean; initializeForTesting?: boolean }) => Promise<void>;
  prepareRewardVideoAd?: (opts: { adId: string; npa?: boolean; isTesting?: boolean }) => Promise<void>;
  showRewardVideoAd?: () => Promise<{ type?: string; amount?: number }>;
}

function getNativeAdMobPlugin(): CapacitorAdMobPlugin | null {
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string; Plugins?: { AdMob?: CapacitorAdMobPlugin } };
  };
  if (win.Capacitor?.isNativePlatform?.() && win.Capacitor.Plugins?.AdMob) {
    return win.Capacitor.Plugins.AdMob;
  }
  return null;
}

export function getAdMobPlatform(): 'ios' | 'android' | 'web' {
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  };
  if (win.Capacitor?.isNativePlatform?.()) {
    const p = win.Capacitor.getPlatform?.();
    if (p === 'ios' || p === 'android') return p;
  }
  return 'web';
}

export function resolveAdMobRewardedUnit(settings: AdSettings, platform: 'ios' | 'android'): string {
  if (settings.testMode) {
    return GOOGLE_ADMOB_TEST_UNITS[platform].rewardedUnit;
  }
  const configured = platform === 'ios' ? settings.admobIosRewardedUnit : settings.admobAndroidRewardedUnit;
  return configured.trim() || GOOGLE_ADMOB_TEST_UNITS[platform].rewardedUnit;
}

export async function triggerNativeRewardedAd(
  settings: AdSettings,
  consent: ConsentChoice
): Promise<{ mode: 'native_admob' | 'web_test_preview'; rewarded: boolean }> {
  const plugin = getNativeAdMobPlugin();
  const platform = getAdMobPlatform();
  if (plugin && (platform === 'ios' || platform === 'android') && plugin.prepareRewardVideoAd && plugin.showRewardVideoAd) {
    const adId = resolveAdMobRewardedUnit(settings, platform);
    await plugin.initialize?.({
      requestTrackingAuthorization: consent === 'personalized',
      initializeForTesting: settings.testMode,
    });
    await plugin.prepareRewardVideoAd({
      adId,
      npa: consent === 'non_personalized',
      isTesting: settings.testMode,
    });
    await plugin.showRewardVideoAd();
    return { mode: 'native_admob', rewarded: true };
  }
  return { mode: 'web_test_preview', rewarded: false };
}

export function formatUsdFromCents(cents: number): string {
  const safe = Number(cents) || 0;
  return `$${(safe / 100).toFixed(2)}`;
}
