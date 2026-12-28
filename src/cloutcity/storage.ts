import { auth } from '../firebase';
import { getSupabaseAuthHeaders, SUPABASE_URL } from '../supabase';
import { apiRequest } from '../utils/api';
import { AvatarConfig, CloutCityPlayerProfile, SavedOutfit } from './types';
import { createDefaultAvatarConfig, FREE_STARTER_ITEM_IDS } from './catalog';

const LOCAL_KEY_PREFIX = 'cq_clout_city_profile_v1_';

function makeDefaultProfile(uid: string): CloutCityPlayerProfile {
  return {
    uid,
    hasCreatedCharacter: false,
    avatarConfig: createDefaultAvatarConfig('male'),
    ownedItems: [...FREE_STARTER_ITEM_IDS],
    savedOutfits: [],
    cloutCoins: 500, // 500 free starter CloutCoins
    voiceOptIn: false,
    ageConfirmed: false,
    blockedUids: [],
    lastSafePos: { x: 0, z: 9.2, rotY: Math.PI },
    graphicsQuality: 'auto',
    updatedAt: new Date(0).toISOString(),
  };
}

function normalizeProfile(uid: string, raw: Partial<CloutCityPlayerProfile> | null | undefined): CloutCityPlayerProfile {
  const def = makeDefaultProfile(uid);
  const src = raw || {};
  return {
    ...def,
    ...src,
    uid,
    hasCreatedCharacter: Boolean(src.hasCreatedCharacter),
    avatarConfig: {
      ...def.avatarConfig,
      ...(src.avatarConfig || {}),
      equipped: {
        ...def.avatarConfig.equipped,
        ...(src.avatarConfig?.equipped || {}),
      },
      customColors: {
        ...(src.avatarConfig?.customColors || {}),
      },
    },
    ownedItems: Array.from(new Set([...FREE_STARTER_ITEM_IDS, ...(Array.isArray(src.ownedItems) ? src.ownedItems : [])])),
    savedOutfits: Array.isArray(src.savedOutfits) ? src.savedOutfits : [],
    cloutCoins: Number.isFinite(Number(src.cloutCoins)) ? Math.max(0, Math.round(Number(src.cloutCoins))) : 500,
    voiceOptIn: Boolean(src.voiceOptIn),
    ageConfirmed: Boolean(src.ageConfirmed),
    blockedUids: Array.isArray(src.blockedUids) ? src.blockedUids : [],
    lastSafePos:
      src.lastSafePos && Number.isFinite(src.lastSafePos.x) && Number.isFinite(src.lastSafePos.z)
        ? {
            x: src.lastSafePos.x,
            z: src.lastSafePos.z,
            rotY: Number.isFinite(src.lastSafePos.rotY) ? src.lastSafePos.rotY : Math.PI,
          }
        : def.lastSafePos,
    graphicsQuality: src.graphicsQuality || 'auto',
    updatedAt: src.updatedAt || new Date().toISOString(),
  };
}

function readLocalProfile(uid: string): CloutCityPlayerProfile | null {
  try {
    const raw = localStorage.getItem(`${LOCAL_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloutCityPlayerProfile>;
    return normalizeProfile(uid, parsed);
  } catch {
    return null;
  }
}

function writeLocalProfile(profile: CloutCityPlayerProfile) {
  try {
    localStorage.setItem(`${LOCAL_KEY_PREFIX}${profile.uid}`, JSON.stringify(profile));
  } catch {
    // ignore quota errors
  }
}

function pickFresherProfile(
  a: CloutCityPlayerProfile | null,
  b: CloutCityPlayerProfile | null
): CloutCityPlayerProfile | null {
  if (!a) return b;
  if (!b) return a;
  const tA = Date.parse(a.updatedAt || '') || 0;
  const tB = Date.parse(b.updatedAt || '') || 0;
  const primary = tB > tA ? b : a;
  const secondary = tB > tA ? a : b;
  // Never lose purchased ownedItems across sync sources!
  return {
    ...primary,
    ownedItems: Array.from(new Set([...FREE_STARTER_ITEM_IDS, ...primary.ownedItems, ...secondary.ownedItems])),
  };
}

interface CloutCityRow {
  uid: string;
  has_created_character: boolean;
  avatar_config: AvatarConfig;
  owned_items: string[];
  saved_outfits: SavedOutfit[];
  clout_coins: number;
  voice_opt_in: boolean;
  age_confirmed: boolean;
  blocked_uids: string[];
  updated_at: string;
}

export async function loadCloutCityProfile(uid: string): Promise<CloutCityPlayerProfile> {
  const local = readLocalProfile(uid);
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    return local || makeDefaultProfile(uid);
  }

  let best: CloutCityPlayerProfile | null = local;

  // 1. Load from authoritative CloutQuest server endpoint (guaranteed persistence even if Supabase migration hasn't run!)
  try {
    const srv = await apiRequest<{ profile?: Partial<CloutCityPlayerProfile> | null }>('/api/clout-city/profile');
    if (srv?.profile) {
      best = pickFresherProfile(best, normalizeProfile(uid, srv.profile));
    }
  } catch {
    // ignore transient offline error
  }

  // 2. Also check Supabase table and merge if fresher (preserving all owned items!)
  try {
    const headers = await getSupabaseAuthHeaders(true);
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/clout_city_profiles?uid=eq.${encodeURIComponent(uid)}&limit=1`,
      { headers }
    );
    if (res.ok) {
      const rows = (await res.json()) as CloutCityRow[];
      if (Array.isArray(rows) && rows.length > 0) {
        const r = rows[0];
        const sbProfile = normalizeProfile(uid, {
          uid,
          hasCreatedCharacter: Boolean(r.has_created_character),
          avatarConfig: r.avatar_config,
          ownedItems: r.owned_items,
          savedOutfits: r.saved_outfits,
          cloutCoins: r.clout_coins,
          voiceOptIn: Boolean(r.voice_opt_in),
          ageConfirmed: Boolean(r.age_confirmed),
          blockedUids: r.blocked_uids,
          updatedAt: r.updated_at,
        });
        best = pickFresherProfile(best, sbProfile);
      }
    }
  } catch {
    // Graceful fallback
  }

  const resolved = best || makeDefaultProfile(uid);
  writeLocalProfile(resolved);
  return resolved;
}

export async function saveCloutCityProfile(profile: CloutCityPlayerProfile): Promise<CloutCityPlayerProfile> {
  const next = normalizeProfile(profile.uid, {
    ...profile,
    updatedAt: new Date().toISOString(),
  });
  writeLocalProfile(next);

  if (auth.currentUser && auth.currentUser.uid === profile.uid) {
    // 1. Persist to CloutQuest backend (authoritative JSON + Firestore backup)
    void apiRequest('/api/clout-city/profile', {
      method: 'PUT',
      body: { profile: next },
    }).catch(() => {});

    // 2. Also mirror to Supabase table when available
    void (async () => {
      try {
        const headers = await getSupabaseAuthHeaders(true);
        await fetch(`${SUPABASE_URL}/rest/v1/clout_city_profiles?on_conflict=uid`, {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates',
          },
          body: JSON.stringify({
            uid: next.uid,
            has_created_character: next.hasCreatedCharacter,
            avatar_config: next.avatarConfig,
            owned_items: next.ownedItems,
            saved_outfits: next.savedOutfits,
            clout_coins: next.cloutCoins,
            voice_opt_in: next.voiceOptIn,
            age_confirmed: next.ageConfirmed,
            blocked_uids: next.blockedUids,
            updated_at: next.updatedAt,
          }),
        });
      } catch {
        // Safely stored locally + on backend
      }
    })();
  }
  return next;
}
