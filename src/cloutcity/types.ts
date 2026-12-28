export type GenderPreset = 'male' | 'female';

export type FaceShapeId = 'oval' | 'chiseled' | 'round' | 'heart' | 'square' | 'diamond';

export type BodyTypeId = 'slim' | 'athletic' | 'curvy' | 'muscular' | 'broad';

export type HairArchetypeId =
  | 'freeform_dreads'
  | 'two_strand_twists'
  | 'short_locs'
  | 'long_locs'
  | 'cornrows'
  | 'box_braids_masc'
  | 'afro_classic'
  | 'taper_fade'
  | 'waves_360'
  | 'curly_sponge_top'
  | 'buzz_cut'
  | 'straight_slick_flow'
  | 'box_braids_long'
  | 'goddess_locs'
  | 'short_butterfly_locs'
  | 'lace_front_sleek'
  | 'lace_front_body_wave'
  | 'high_sleek_ponytail'
  | 'curly_volume_crown'
  | 'straight_silk_press'
  | 'chin_length_bob'
  | 'bantu_knots'
  | 'afro_puff_crown'
  | 'braided_high_bun';

export type HairTextureId = 'coily' | 'kinky' | 'curly' | 'wavy' | 'silky' | 'matte';
export type HairLengthId = 'short' | 'medium' | 'long' | 'xl';

export type ClothingSlot =
  | 'top'
  | 'outerwear'
  | 'bottom'
  | 'full_outfit'
  | 'footwear'
  | 'chain'
  | 'watch'
  | 'rings'
  | 'bracelet'
  | 'eyewear'
  | 'hat'
  | 'bag';

export type ClothingModelId =
  | 'graphic_tee'
  | 'oversized_hoodie'
  | 'crewneck_sweatshirt'
  | 'crop_top'
  | 'fitted_tank'
  | 'silk_shirt'
  | 'luxury_blazer'
  | 'corset_top'
  | 'denim_jacket'
  | 'puffer_jacket'
  | 'track_jacket'
  | 'varsity_jacket'
  | 'ripped_jeans'
  | 'cargo_pants'
  | 'sweatpants'
  | 'suit_trousers'
  | 'leggings'
  | 'pleated_skirt'
  | 'bodycon_dress'
  | 'tracksuit_set'
  | 'luxury_suit_set'
  | 'high_top_sneakers'
  | 'chunky_runners'
  | 'combat_boots'
  | 'luxury_loafers'
  | 'cuban_chain'
  | 'iced_pendant_chain'
  | 'chrono_watch'
  | 'signet_rings'
  | 'tennis_bracelet'
  | 'designer_shades'
  | 'snapback_cap'
  | 'beanie_hat'
  | 'designer_handbag';

export type PatternStyleId =
  | 'solid'
  | 'graphic_crest'
  | 'street_graffiti'
  | 'denim_ripped'
  | 'quilted_puffer'
  | 'track_stripe'
  | 'luxury_pinstripe'
  | 'monogram_grid'
  | 'camo_urban'
  | 'cyber_gradient'
  | 'metallic_gold'
  | 'iced_diamond';

export type ItemRarity = 'common' | 'rare' | 'epic' | 'legendary' | 'sponsored';

export type StoreId =
  | 'barbershop'
  | 'hair_salon'
  | 'streetwear_store'
  | 'luxury_boutique'
  | 'sneaker_store'
  | 'jewelry_store'
  | 'tattoo_shop'
  | 'beauty_salon'
  | 'apartment'
  | 'clout_records';

export interface HairCatalogItem {
  id: string;
  name: string;
  archetype: HairArchetypeId;
  category: 'male' | 'female'; // Origin catalog tab; selectable by ANY gender!
  styleFamily: string;
  baseColor: string;
  highlightColor: string;
  length: HairLengthId;
  texture: HairTextureId;
  priceCoins: number; // 0 = free starter item
  rarity: ItemRarity;
  storeId: 'barbershop' | 'hair_salon';
  rewardedUnlockable?: boolean;
}

export interface ClothingCatalogItem {
  id: string;
  name: string;
  brand: string;
  slot: ClothingSlot;
  modelId: ClothingModelId;
  categoryLabel: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  pattern: PatternStyleId;
  priceCoins: number; // 0 = free starter item
  rarity: ItemRarity;
  storeId: 'streetwear_store' | 'luxury_boutique' | 'sneaker_store' | 'jewelry_store';
  rewardedUnlockable?: boolean;
}

export interface FeatureOption {
  id: string;
  name: string;
  previewColor?: string;
  priceCoins: number;
  rarity: ItemRarity;
  storeId?: 'barbershop' | 'tattoo_shop' | 'beauty_salon';
}

export interface AvatarConfig {
  gender: GenderPreset;
  skinTone: string;
  faceShape: FaceShapeId;
  jawWidth: number; // 0.85 - 1.15
  cheekbone: number; // 0.85 - 1.15
  noseWidth: number; // 0.85 - 1.15
  lipFullness: number; // 0.85 - 1.2
  eyeColor: string;
  eyebrowStyle: string;
  facialHair: string;
  bodyType: BodyTypeId;
  heightScale: number; // 0.88 - 1.14
  tattooId: string;
  makeupId: string;
  piercingId: string;
  hairId: string;
  hairColorOverride: string;
  hairHighlightOverride: string;
  hairLengthOverride: HairLengthId;
  hairTextureOverride: HairTextureId;
  equipped: {
    top: string;
    outerwear: string;
    bottom: string;
    full_outfit: string;
    footwear: string;
    chain: string;
    watch: string;
    rings: string;
    bracelet: string;
    eyewear: string;
    hat: string;
    bag: string;
  };
  customColors: Partial<Record<ClothingSlot, string>>;
}

export interface SavedOutfit {
  id: string;
  name: string;
  equipped: AvatarConfig['equipped'];
  customColors: AvatarConfig['customColors'];
  hairId: string;
  createdAt: string;
}

export interface CloutCityPlayerProfile {
  uid: string;
  hasCreatedCharacter: boolean;
  avatarConfig: AvatarConfig;
  ownedItems: string[];
  savedOutfits: SavedOutfit[];
  cloutCoins: number;
  voiceOptIn: boolean;
  ageConfirmed: boolean;
  blockedUids: string[];
  lastSafePos?: { x: number; z: number; rotY: number };
  graphicsQuality?: 'auto' | 'low' | 'medium' | 'high' | 'ultra';
  updatedAt: string;
}

export interface RemotePlayerState {
  uid: string;
  displayName: string;
  handle: string;
  level: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
  moving: boolean;
  running?: boolean;
  jumping?: boolean;
  emote: '' | 'wave' | 'hype';
  speaking: boolean;
  crewChannel: string;
  avatarConfig: AvatarConfig;
  lastSeenMs: number;
}

export interface CityBuildingDef {
  id: StoreId;
  name: string;
  subtitle: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  doorX: number;
  doorZ: number;
  accentHex: string;
  icon: string;
}

export type VoiceMode = 'off' | 'push_to_talk' | 'open_mic';
export type VoiceScope = 'proximity' | 'crew' | 'private_call';

export interface VoicePeerState {
  uid: string;
  displayName: string;
  handle: string;
  connectionState: string;
  speaking: boolean;
  distance: number;
  volume: number; // 0..1.5
  mutedByMe: boolean;
  audioLevel: number;
}
