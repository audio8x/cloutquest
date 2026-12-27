import { auth } from '../firebase';
import { getSupabaseAuthHeaders, SUPABASE_URL } from '../supabase';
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
    updatedAt: new Date().toISOString(),
  };
}

function readLocalProfile(uid: string): CloutCityPlayerProfile | null {
  try {
    const raw = localStorage.getItem(`${LOCAL_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloutCityPlayerProfile>;
    const def = makeDefaultProfile(uid);
    return {
      ...def,
      ...parsed,
      uid,
      avatarConfig: {
        ...def.avatarConfig,
        ...(parsed.avatarConfig || {}),
        equipped: {
          ...def.avatarConfig.equipped,
          ...(parsed.avatarConfig?.equipped || {}),
        },
        customColors: {
          ...(parsed.avatarConfig?.customColors || {}),
        },
      },
      ownedItems: Array.from(new Set([...FREE_STARTER_ITEM_IDS, ...(parsed.ownedItems || [])])),
      savedOutfits: Array.isArray(parsed.savedOutfits) ? parsed.savedOutfits : [],
      blockedUids: Array.isArray(parsed.blockedUids) ? parsed.blockedUids : [],
    };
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
        const def = makeDefaultProfile(uid);
        const merged: CloutCityPlayerProfile = {
          uid,
          hasCreatedCharacter: Boolean(r.has_created_character),
          avatarConfig: {
            ...def.avatarConfig,
            ...(r.avatar_config || {}),
            equipped: {
              ...def.avatarConfig.equipped,
              ...(r.avatar_config?.equipped || {}),
            },
            customColors: { ...(r.avatar_config?.customColors || {}) },
          },
          ownedItems: Array.from(new Set([...FREE_STARTER_ITEM_IDS, ...(Array.isArray(r.owned_items) ? r.owned_items : [])])),
          savedOutfits: Array.isArray(r.saved_outfits) ? r.saved_outfits : [],
          cloutCoins: Number.isFinite(Number(r.clout_coins)) ? Number(r.clout_coins) : 500,
          voiceOptIn: Boolean(r.voice_opt_in),
          ageConfirmed: Boolean(r.age_confirmed),
          blockedUids: Array.isArray(r.blocked_uids) ? r.blocked_uids : [],
          updatedAt: r.updated_at || new Date().toISOString(),
        };
        writeLocalProfile(merged);
        return merged;
      }
    }
  } catch {
    // Graceful local fallback before SQL migration runs
  }
  return local || makeDefaultProfile(uid);
}

export async function saveCloutCityProfile(profile: CloutCityPlayerProfile): Promise<CloutCityPlayerProfile> {
  const next: CloutCityPlayerProfile = {
    ...profile,
    ownedItems: Array.from(new Set([...FREE_STARTER_ITEM_IDS, ...(profile.ownedItems || [])])),
    updatedAt: new Date().toISOString(),
  };
  writeLocalProfile(next);

  if (auth.currentUser && auth.currentUser.uid === profile.uid) {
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
      // Kept safely in localStorage if Supabase migration hasn't run yet
    }
  }
  return next;
}
