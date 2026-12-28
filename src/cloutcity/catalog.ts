import {
  AvatarConfig,
  BodyTypeId,
  CityBuildingDef,
  ClothingCatalogItem,
  ClothingModelId,
  ClothingSlot,
  FaceShapeId,
  FeatureOption,
  HairArchetypeId,
  HairCatalogItem,
  HairLengthId,
  HairTextureId,
  ItemRarity,
  PatternStyleId,
} from './types';

// ================== FACIAL, BODY, SKIN & BEAUTY OPTIONS ==================

export const SKIN_TONES: { id: string; name: string; hex: string }[] = [
  { id: 'porcelain', name: 'Porcelain Ivory', hex: '#f8dfd0' },
  { id: 'fair_warm', name: 'Warm Alabaster', hex: '#f2cfb9' },
  { id: 'peach', name: 'Soft Peach', hex: '#e9be9f' },
  { id: 'beige', name: 'Golden Beige', hex: '#dfb08a' },
  { id: 'sand', name: 'Warm Sand', hex: '#d5a176' },
  { id: 'olive', name: 'Mediterranean Olive', hex: '#c89568' },
  { id: 'honey', name: 'Honey Bronze', hex: '#bc8558' },
  { id: 'caramel', name: 'Rich Caramel', hex: '#ad7449' },
  { id: 'amber', name: 'Toasted Amber', hex: '#9e653c' },
  { id: 'chestnut', name: 'Warm Chestnut', hex: '#8d5632' },
  { id: 'cinnamon', name: 'Spiced Cinnamon', hex: '#7c4929' },
  { id: 'mahogany', name: 'Deep Mahogany', hex: '#6c3c22' },
  { id: 'cocoa', name: 'Velvet Cocoa', hex: '#5c311b' },
  { id: 'espresso', name: 'Dark Espresso', hex: '#4c2716' },
  { id: 'ebony', name: 'Rich Ebony', hex: '#3e1f12' },
  { id: 'obsidian_brown', name: 'Midnight Umber', hex: '#31180e' },
];

export const FACE_SHAPES: { id: FaceShapeId; name: string; scaleX: number; scaleY: number; jawTaper: number }[] = [
  { id: 'oval', name: 'Balanced Oval', scaleX: 1.0, scaleY: 1.04, jawTaper: 0.96 },
  { id: 'chiseled', name: 'Chiseled Angular', scaleX: 1.03, scaleY: 1.05, jawTaper: 1.08 },
  { id: 'round', name: 'Soft Round', scaleX: 1.07, scaleY: 0.96, jawTaper: 0.98 },
  { id: 'heart', name: 'Heart Tapered', scaleX: 1.02, scaleY: 1.02, jawTaper: 0.88 },
  { id: 'square', name: 'Strong Square', scaleX: 1.06, scaleY: 1.0, jawTaper: 1.12 },
  { id: 'diamond', name: 'High-Cheek Diamond', scaleX: 0.98, scaleY: 1.06, jawTaper: 0.91 },
];

export const BODY_TYPES: { id: BodyTypeId; name: string; torsoW: number; waistW: number; hipW: number; limbScale: number }[] = [
  { id: 'slim', name: 'Slim', torsoW: 0.9, waistW: 0.86, hipW: 0.92, limbScale: 0.88 },
  { id: 'athletic', name: 'Athletic', torsoW: 1.02, waistW: 0.94, hipW: 0.98, limbScale: 1.0 },
  { id: 'curvy', name: 'Curvy', torsoW: 0.98, waistW: 0.84, hipW: 1.16, limbScale: 1.02 },
  { id: 'muscular', name: 'Muscular', torsoW: 1.16, waistW: 0.96, hipW: 1.02, limbScale: 1.14 },
  { id: 'broad', name: 'Broad / Heavy', torsoW: 1.2, waistW: 1.14, hipW: 1.15, limbScale: 1.14 },
];

export const EYE_COLORS: { id: string; name: string; hex: string }[] = [
  { id: 'dark_brown', name: 'Deep Espresso', hex: '#2c1910' },
  { id: 'warm_brown', name: 'Warm Brown', hex: '#5c341d' },
  { id: 'amber', name: 'Golden Amber', hex: '#b66e22' },
  { id: 'hazel', name: 'Forest Hazel', hex: '#7a7038' },
  { id: 'emerald', name: 'Emerald Green', hex: '#1e8a55' },
  { id: 'ocean_blue', name: 'Ocean Blue', hex: '#1d6ec2' },
  { id: 'ice_blue', name: 'Icy Glacier', hex: '#63d2ff' },
  { id: 'steel_gray', name: 'Steel Gray', hex: '#7c8ea0' },
  { id: 'violet', name: 'Electric Violet', hex: '#8b46e5' },
  { id: 'gold_ring', name: 'Solar Gold', hex: '#e8b630' },
  { id: 'crimson_glow', name: 'Ruby Accent', hex: '#c72c48' },
  { id: 'obsidian', name: 'Jet Black', hex: '#12121a' },
];

export const EYEBROW_STYLES: FeatureOption[] = [
  { id: 'natural', name: 'Natural Full', priceCoins: 0, rarity: 'common', storeId: 'beauty_salon' },
  { id: 'arched', name: 'Sharp High Arch', priceCoins: 0, rarity: 'common', storeId: 'beauty_salon' },
  { id: 'straight', name: 'Clean Straight', priceCoins: 0, rarity: 'common', storeId: 'beauty_salon' },
  { id: 'slit_left', name: 'Single Brow Slit', priceCoins: 0, rarity: 'common', storeId: 'barbershop' },
  { id: 'double_slit', name: 'Double Brow Slit', priceCoins: 60, rarity: 'rare', storeId: 'barbershop' },
  { id: 'sculpted_glam', name: 'Sculpted Glam', priceCoins: 75, rarity: 'rare', storeId: 'beauty_salon' },
  { id: 'feathered', name: 'Feathered Editorial', priceCoins: 90, rarity: 'epic', storeId: 'beauty_salon' },
  { id: 'bold_thick', name: 'Bold Defined', priceCoins: 0, rarity: 'common', storeId: 'barbershop' },
];

export const FACIAL_HAIR_STYLES: FeatureOption[] = [
  { id: 'none', name: 'Clean Shaven', priceCoins: 0, rarity: 'common', storeId: 'barbershop' },
  { id: 'light_stubble', name: '5 O’Clock Stubble', priceCoins: 0, rarity: 'common', storeId: 'barbershop' },
  { id: 'heavy_stubble', name: 'Designer Heavy Stubble', priceCoins: 0, rarity: 'common', storeId: 'barbershop' },
  { id: 'goatee', name: 'Classic Goatee', priceCoins: 0, rarity: 'common', storeId: 'barbershop' },
  { id: 'chin_strap', name: 'Razor Chin Strap', priceCoins: 0, rarity: 'common', storeId: 'barbershop' },
  { id: 'pencil_stache', name: 'Sharp Mustache', priceCoins: 0, rarity: 'common', storeId: 'barbershop' },
  { id: 'short_boxed', name: 'Short Boxed Beard', priceCoins: 0, rarity: 'common', storeId: 'barbershop' },
  { id: 'full_lined', name: 'Crisp Lined Full Beard', priceCoins: 80, rarity: 'rare', storeId: 'barbershop' },
  { id: 'van_dyke', name: 'Van Dyke Sculpted', priceCoins: 85, rarity: 'rare', storeId: 'barbershop' },
  { id: 'fade_beard', name: 'Taper-Faded Beard', priceCoins: 110, rarity: 'epic', storeId: 'barbershop' },
  { id: 'imperial_full', name: 'Royal Heavy Beard', priceCoins: 140, rarity: 'epic', storeId: 'barbershop' },
  { id: 'soul_patch', name: 'Minimalist Soul Patch', priceCoins: 0, rarity: 'common', storeId: 'barbershop' },
];

export const TATTOO_STYLES: FeatureOption[] = [
  { id: 'none', name: 'No Tattoos', priceCoins: 0, rarity: 'common', storeId: 'tattoo_shop' },
  { id: 'neck_script', name: 'Neck Script Lettering', priceCoins: 0, rarity: 'common', storeId: 'tattoo_shop' },
  { id: 'sleeve_tribal', name: 'Right Arm Tribal Sleeve', priceCoins: 0, rarity: 'common', storeId: 'tattoo_shop' },
  { id: 'sleeve_roses', name: 'Blackwork Rose Sleeve', priceCoins: 0, rarity: 'common', storeId: 'tattoo_shop' },
  { id: 'dual_cyber', name: 'Dual Cyber-Circuit Sleeves', priceCoins: 180, rarity: 'epic', storeId: 'tattoo_shop' },
  { id: 'chest_wings', name: 'Collarbone Wings Crest', priceCoins: 120, rarity: 'rare', storeId: 'tattoo_shop' },
  { id: 'face_star', name: 'Cheek Star Accent', priceCoins: 95, rarity: 'rare', storeId: 'tattoo_shop' },
  { id: 'face_lightning', name: 'Temple Volt Bolt', priceCoins: 110, rarity: 'rare', storeId: 'tattoo_shop' },
  { id: 'neck_crown', name: 'Throat Crown Emblem', priceCoins: 150, rarity: 'epic', storeId: 'tattoo_shop' },
  { id: 'forearm_flames', name: 'Forearm Neon Flames', priceCoins: 130, rarity: 'rare', storeId: 'tattoo_shop' },
  { id: 'sleeve_dragon', name: 'Full Ink Dragon Sleeve', priceCoins: 240, rarity: 'legendary', storeId: 'tattoo_shop' },
  { id: 'gold_circuit', name: 'Metallic Gold Ink Lines', priceCoins: 280, rarity: 'legendary', storeId: 'tattoo_shop' },
  { id: 'hand_stars', name: 'Knuckle & Wrist Stars', priceCoins: 100, rarity: 'rare', storeId: 'tattoo_shop' },
  { id: 'full_street_ink', name: 'Full Clout City Street Ink', priceCoins: 320, rarity: 'legendary', storeId: 'tattoo_shop' },
];

export const MAKEUP_STYLES: FeatureOption[] = [
  { id: 'none', name: 'Natural Bare Face', priceCoins: 0, rarity: 'common', storeId: 'beauty_salon' },
  { id: 'soft_glam', name: 'Soft Everyday Glam', priceCoins: 0, rarity: 'common', storeId: 'beauty_salon' },
  { id: 'winged_liner', name: 'Sharp Winged Eyeliner', priceCoins: 0, rarity: 'common', storeId: 'beauty_salon' },
  { id: 'glossy_nude', name: 'Glossy Nude Contour', priceCoins: 0, rarity: 'common', storeId: 'beauty_salon' },
  { id: 'crimson_lip', name: 'Velvet Red Lip & Liner', priceCoins: 70, rarity: 'rare', storeId: 'beauty_salon' },
  { id: 'berry_matte', name: 'Deep Berry Matte Glam', priceCoins: 75, rarity: 'rare', storeId: 'beauty_salon' },
  { id: 'smoky_purple', name: 'Electric Purple Smoky Eye', priceCoins: 120, rarity: 'epic', storeId: 'beauty_salon' },
  { id: 'cyber_cyan', name: 'Neon Blue Graphic Liner', priceCoins: 130, rarity: 'epic', storeId: 'beauty_salon' },
  { id: 'gold_shimmer', name: '24K Gold Lid Shimmer', priceCoins: 160, rarity: 'epic', storeId: 'beauty_salon' },
  { id: 'peach_blush', name: 'Sun-Kissed Peach Blush', priceCoins: 60, rarity: 'common', storeId: 'beauty_salon' },
  { id: 'editorial_star', name: 'Runway Crystal Accent', priceCoins: 220, rarity: 'legendary', storeId: 'beauty_salon' },
  { id: 'goth_noir', name: 'Noir Matte Lip & Wing', priceCoins: 140, rarity: 'epic', storeId: 'beauty_salon' },
];

export const PIERCING_STYLES: FeatureOption[] = [
  { id: 'none', name: 'No Piercings', priceCoins: 0, rarity: 'common', storeId: 'tattoo_shop' },
  { id: 'diamond_studs', name: 'Double Diamond Ear Studs', priceCoins: 0, rarity: 'common', storeId: 'tattoo_shop' },
  { id: 'gold_hoops', name: 'Oversized Gold Hoops', priceCoins: 0, rarity: 'common', storeId: 'tattoo_shop' },
  { id: 'nose_stud', name: 'Silver Nose Stud', priceCoins: 0, rarity: 'common', storeId: 'tattoo_shop' },
  { id: 'septum_gold', name: 'Gold Septum Ring', priceCoins: 80, rarity: 'rare', storeId: 'tattoo_shop' },
  { id: 'septum_silver', name: 'Chrome Septum Ring', priceCoins: 80, rarity: 'rare', storeId: 'tattoo_shop' },
  { id: 'eyebrow_bar', name: 'Titanium Eyebrow Bar', priceCoins: 90, rarity: 'rare', storeId: 'tattoo_shop' },
  { id: 'lip_ring', name: 'Side Lip Hoop', priceCoins: 95, rarity: 'rare', storeId: 'tattoo_shop' },
  { id: 'nose_and_hoops', name: 'Nose Stud + Gold Hoops', priceCoins: 130, rarity: 'epic', storeId: 'tattoo_shop' },
  { id: 'full_silver_stack', name: 'Full Silver Ear + Septum Stack', priceCoins: 160, rarity: 'epic', storeId: 'tattoo_shop' },
  { id: 'iced_diamond_set', name: 'VVS Iced Ear + Nose Set', priceCoins: 240, rarity: 'legendary', storeId: 'tattoo_shop' },
  { id: 'gold_triple_cuff', name: '24K Triple Ear Cuffs', priceCoins: 190, rarity: 'epic', storeId: 'tattoo_shop' },
];

// ================== 360 HAIRSTYLES CATALOG (24 UNIQUE 3D ARCHETYPES × 15 VARIATIONS) ==================

interface HairArchetypeSpec {
  archetype: HairArchetypeId;
  category: 'male' | 'female';
  styleFamily: string;
  baseLabel: string;
  defaultLength: HairLengthId;
  defaultTexture: HairTextureId;
  storeId: 'barbershop' | 'hair_salon';
}

export const HAIR_ARCHETYPES: HairArchetypeSpec[] = [
  // Male-origin styles (all 10+ requested categories, gender-unlocked)
  { archetype: 'freeform_dreads', category: 'male', styleFamily: 'Freeform Dreads', baseLabel: 'Freeform Dreads', defaultLength: 'medium', defaultTexture: 'kinky', storeId: 'barbershop' },
  { archetype: 'two_strand_twists', category: 'male', styleFamily: 'Two-Strand Twists', baseLabel: 'Two-Strand Twists', defaultLength: 'medium', defaultTexture: 'coily', storeId: 'barbershop' },
  { archetype: 'short_locs', category: 'male', styleFamily: 'Short Locs', baseLabel: 'Short Taper Locs', defaultLength: 'short', defaultTexture: 'coily', storeId: 'barbershop' },
  { archetype: 'long_locs', category: 'male', styleFamily: 'Long Locs', baseLabel: 'Shoulder-Length Locs', defaultLength: 'long', defaultTexture: 'coily', storeId: 'barbershop' },
  { archetype: 'cornrows', category: 'male', styleFamily: 'Cornrows & Braids', baseLabel: 'Stitch Cornrows', defaultLength: 'short', defaultTexture: 'coily', storeId: 'barbershop' },
  { archetype: 'box_braids_masc', category: 'male', styleFamily: 'Cornrows & Braids', baseLabel: 'Hangtime Box Braids', defaultLength: 'medium', defaultTexture: 'coily', storeId: 'barbershop' },
  { archetype: 'afro_classic', category: 'male', styleFamily: 'Afro', baseLabel: 'Sculpted Crown Afro', defaultLength: 'medium', defaultTexture: 'kinky', storeId: 'barbershop' },
  { archetype: 'taper_fade', category: 'male', styleFamily: 'Taper Fade', baseLabel: 'Crisp High Taper Fade', defaultLength: 'short', defaultTexture: 'coily', storeId: 'barbershop' },
  { archetype: 'waves_360', category: 'male', styleFamily: 'Waves', baseLabel: '360 Deep Waves', defaultLength: 'short', defaultTexture: 'wavy', storeId: 'barbershop' },
  { archetype: 'curly_sponge_top', category: 'male', styleFamily: 'Curly Hair', baseLabel: 'Curly Drop Fade', defaultLength: 'short', defaultTexture: 'curly', storeId: 'barbershop' },
  { archetype: 'buzz_cut', category: 'male', styleFamily: 'Buzz Cut', baseLabel: 'Sharp Line-Up Buzz', defaultLength: 'short', defaultTexture: 'matte', storeId: 'barbershop' },
  { archetype: 'straight_slick_flow', category: 'male', styleFamily: 'Straight Hair', baseLabel: 'Slick Flow Layered', defaultLength: 'medium', defaultTexture: 'silky', storeId: 'barbershop' },

  // Female-origin styles (all 10+ requested categories, gender-unlocked)
  { archetype: 'box_braids_long', category: 'female', styleFamily: 'Box Braids', baseLabel: 'Waist-Length Box Braids', defaultLength: 'xl', defaultTexture: 'coily', storeId: 'hair_salon' },
  { archetype: 'goddess_locs', category: 'female', styleFamily: 'Long Locs', baseLabel: 'Long Goddess Locs', defaultLength: 'xl', defaultTexture: 'coily', storeId: 'hair_salon' },
  { archetype: 'short_butterfly_locs', category: 'female', styleFamily: 'Short Locs', baseLabel: 'Short Butterfly Locs', defaultLength: 'medium', defaultTexture: 'coily', storeId: 'hair_salon' },
  { archetype: 'lace_front_sleek', category: 'female', styleFamily: 'Lace-Front Inspired', baseLabel: 'HD Lace-Front Bone Straight', defaultLength: 'xl', defaultTexture: 'silky', storeId: 'hair_salon' },
  { archetype: 'lace_front_body_wave', category: 'female', styleFamily: 'Lace-Front Inspired', baseLabel: 'Lace-Front Body Wave', defaultLength: 'long', defaultTexture: 'wavy', storeId: 'hair_salon' },
  { archetype: 'high_sleek_ponytail', category: 'female', styleFamily: 'Ponytails', baseLabel: 'Sleek High Ponytail', defaultLength: 'long', defaultTexture: 'silky', storeId: 'hair_salon' },
  { archetype: 'curly_volume_crown', category: 'female', styleFamily: 'Curly Hair', baseLabel: 'Voluminous Curls', defaultLength: 'long', defaultTexture: 'curly', storeId: 'hair_salon' },
  { archetype: 'straight_silk_press', category: 'female', styleFamily: 'Straight Hair', baseLabel: 'Middle-Part Silk Press', defaultLength: 'long', defaultTexture: 'silky', storeId: 'hair_salon' },
  { archetype: 'chin_length_bob', category: 'female', styleFamily: 'Bobs', baseLabel: 'Blunt Chin-Length Bob', defaultLength: 'short', defaultTexture: 'silky', storeId: 'hair_salon' },
  { archetype: 'bantu_knots', category: 'female', styleFamily: 'Bantu Knots', baseLabel: 'Sculpted Bantu Knots', defaultLength: 'short', defaultTexture: 'coily', storeId: 'hair_salon' },
  { archetype: 'afro_puff_crown', category: 'female', styleFamily: 'Afro', baseLabel: 'Full Natural Halo Afro', defaultLength: 'medium', defaultTexture: 'kinky', storeId: 'hair_salon' },
  { archetype: 'braided_high_bun', category: 'female', styleFamily: 'Braided Buns', baseLabel: 'Top Knot Braided Bun', defaultLength: 'medium', defaultTexture: 'coily', storeId: 'hair_salon' },
];

const HAIR_VARIANT_PRESETS: {
  suffix: string;
  label: string;
  baseColor: string;
  highlightColor: string;
  lengthDelta?: HairLengthId;
  textureOverride?: HairTextureId;
  priceCoins: number;
  rarity: ItemRarity;
  rewardedUnlockable?: boolean;
}[] = [
  { suffix: 'jet', label: 'Jet Black', baseColor: '#131318', highlightColor: '#1f1f28', priceCoins: 0, rarity: 'common' },
  { suffix: 'espresso', label: 'Natural Espresso', baseColor: '#2a1b14', highlightColor: '#3d281e', priceCoins: 0, rarity: 'common' },
  { suffix: 'chestnut', label: 'Warm Chestnut', baseColor: '#543222', highlightColor: '#7a4b32', priceCoins: 0, rarity: 'common' },
  { suffix: 'honey_tips', label: 'Honey Blonde Tips', baseColor: '#181416', highlightColor: '#d9a441', priceCoins: 0, rarity: 'common' },
  { suffix: 'caramel_balayage', label: 'Caramel Balayage', baseColor: '#362119', highlightColor: '#c48344', priceCoins: 0, rarity: 'common' },
  { suffix: 'platinum', label: 'Icy Platinum', baseColor: '#e2e6ef', highlightColor: '#ffffff', priceCoins: 90, rarity: 'rare' },
  { suffix: 'burgundy', label: 'Velvet Burgundy', baseColor: '#5c1428', highlightColor: '#a6264a', priceCoins: 95, rarity: 'rare' },
  { suffix: 'copper', label: 'Ginger Copper', baseColor: '#a4431e', highlightColor: '#d96b34', priceCoins: 90, rarity: 'rare' },
  { suffix: 'ash_blonde', label: 'Ash Blonde', baseColor: '#c8b38a', highlightColor: '#ebe0c5', priceCoins: 110, rarity: 'rare' },
  { suffix: 'purple_ombre', label: 'Electric Purple Ombre', baseColor: '#171324', highlightColor: '#a855f7', priceCoins: 150, rarity: 'epic', rewardedUnlockable: true },
  { suffix: 'neon_blue', label: 'Cyber Cyan Highlights', baseColor: '#121824', highlightColor: '#00e5ff', priceCoins: 160, rarity: 'epic', rewardedUnlockable: true },
  { suffix: 'rose_gold', label: 'Rose Gold Silk', baseColor: '#c97b84', highlightColor: '#f5c2c7', priceCoins: 170, rarity: 'epic' },
  { suffix: 'emerald_frost', label: 'Emerald Frost Tips', baseColor: '#141e1b', highlightColor: '#10b981', priceCoins: 165, rarity: 'epic' },
  { suffix: 'solar_gold', label: '24K Solar Gold Fade', baseColor: '#241b12', highlightColor: '#f5c542', lengthDelta: 'long', priceCoins: 240, rarity: 'legendary', rewardedUnlockable: true },
  { suffix: 'split_dye', label: 'Obsidian & Violet Split', baseColor: '#101016', highlightColor: '#c084fc', lengthDelta: 'xl', priceCoins: 260, rarity: 'legendary' },
];

export const HAIR_CATALOG: HairCatalogItem[] = (() => {
  const list: HairCatalogItem[] = [];
  for (const spec of HAIR_ARCHETYPES) {
    for (const v of HAIR_VARIANT_PRESETS) {
      list.push({
        id: `hair_${spec.archetype}_${v.suffix}`,
        name: `${spec.baseLabel} — ${v.label}`,
        archetype: spec.archetype,
        category: spec.category,
        styleFamily: spec.styleFamily,
        baseColor: v.baseColor,
        highlightColor: v.highlightColor,
        length: v.lengthDelta || spec.defaultLength,
        texture: v.textureOverride || spec.defaultTexture,
        priceCoins: v.priceCoins,
        rarity: v.rarity,
        storeId: spec.storeId,
        rewardedUnlockable: v.rewardedUnlockable,
      });
    }
  }
  return list;
})();

// ================== 1,190+ CLOTHING & ACCESSORY CATALOG (34 UNIQUE 3D MODELS × 35 BRANDED COLOR/PATTERN VARIATIONS) ==================

export const CLOUT_CITY_BRANDS = [
  { name: 'KRONIX', tagline: 'Cyber-Streetwear Collective' },
  { name: 'VELOURA', tagline: 'High-Fashion Luxury Couture' },
  { name: 'APEX KICKS', tagline: 'Engineered Street Footwear' },
  { name: 'NOIR DISTRICT', tagline: 'Underground Denim & Outerwear' },
  { name: 'SOLARIS GOLD', tagline: 'Fine Iced Jewelry & Timepieces' },
  { name: 'PULSE ATHLETIX', tagline: 'Performance Tracksuits & Fits' },
  { name: 'CYBER VOGUE', tagline: 'Avant-Garde Editorial Studio' },
] as const;

interface ClothingModelSpec {
  modelId: ClothingModelId;
  slot: ClothingSlot;
  categoryLabel: string;
  baseName: string;
  defaultBrand: string;
  storeId: 'streetwear_store' | 'luxury_boutique' | 'sneaker_store' | 'jewelry_store';
  basePrice: number;
  patterns: PatternStyleId[];
}

export const CLOTHING_MODELS: ClothingModelSpec[] = [
  // Tops (8 unique 3D models)
  { modelId: 'graphic_tee', slot: 'top', categoryLabel: 'Graphic T-Shirts', baseName: 'Graphic Tee', defaultBrand: 'KRONIX', storeId: 'streetwear_store', basePrice: 60, patterns: ['graphic_crest', 'street_graffiti', 'cyber_gradient', 'solid', 'monogram_grid'] },
  { modelId: 'oversized_hoodie', slot: 'top', categoryLabel: 'Hoodies & Sweatshirts', baseName: 'Heavyweight Hoodie', defaultBrand: 'NOIR DISTRICT', storeId: 'streetwear_store', basePrice: 95, patterns: ['graphic_crest', 'street_graffiti', 'solid', 'camo_urban', 'cyber_gradient'] },
  { modelId: 'crewneck_sweatshirt', slot: 'top', categoryLabel: 'Hoodies & Sweatshirts', baseName: 'Boxy Crewneck', defaultBrand: 'PULSE ATHLETIX', storeId: 'streetwear_store', basePrice: 80, patterns: ['solid', 'track_stripe', 'graphic_crest', 'monogram_grid', 'cyber_gradient'] },
  { modelId: 'crop_top', slot: 'top', categoryLabel: 'Crop Tops', baseName: 'Sculpted Crop Top', defaultBrand: 'CYBER VOGUE', storeId: 'streetwear_store', basePrice: 65, patterns: ['solid', 'cyber_gradient', 'graphic_crest', 'track_stripe', 'monogram_grid'] },
  { modelId: 'fitted_tank', slot: 'top', categoryLabel: 'Graphic T-Shirts', baseName: 'Ribbed Studio Tank', defaultBrand: 'PULSE ATHLETIX', storeId: 'streetwear_store', basePrice: 50, patterns: ['solid', 'track_stripe', 'graphic_crest', 'cyber_gradient', 'camo_urban'] },
  { modelId: 'silk_shirt', slot: 'top', categoryLabel: 'Luxury Suits', baseName: 'Silk Button-Up', defaultBrand: 'VELOURA', storeId: 'luxury_boutique', basePrice: 130, patterns: ['solid', 'monogram_grid', 'luxury_pinstripe', 'cyber_gradient', 'metallic_gold'] },
  { modelId: 'luxury_blazer', slot: 'top', categoryLabel: 'Luxury Suits', baseName: 'Tailored Peak Blazer', defaultBrand: 'VELOURA', storeId: 'luxury_boutique', basePrice: 180, patterns: ['luxury_pinstripe', 'solid', 'monogram_grid', 'metallic_gold', 'cyber_gradient'] },
  { modelId: 'corset_top', slot: 'top', categoryLabel: 'Crop Tops', baseName: 'Couture Corset Top', defaultBrand: 'CYBER VOGUE', storeId: 'luxury_boutique', basePrice: 140, patterns: ['solid', 'monogram_grid', 'metallic_gold', 'cyber_gradient', 'luxury_pinstripe'] },

  // Outerwear (4 unique 3D models)
  { modelId: 'denim_jacket', slot: 'outerwear', categoryLabel: 'Denim Jackets', baseName: 'Distressed Denim Jacket', defaultBrand: 'NOIR DISTRICT', storeId: 'streetwear_store', basePrice: 145, patterns: ['denim_ripped', 'street_graffiti', 'solid', 'camo_urban', 'graphic_crest'] },
  { modelId: 'puffer_jacket', slot: 'outerwear', categoryLabel: 'Puffer Jackets', baseName: 'Baffle Puffer Jacket', defaultBrand: 'NOIR DISTRICT', storeId: 'streetwear_store', basePrice: 170, patterns: ['quilted_puffer', 'solid', 'cyber_gradient', 'metallic_gold', 'camo_urban'] },
  { modelId: 'track_jacket', slot: 'outerwear', categoryLabel: 'Tracksuits', baseName: 'Zip Track Jacket', defaultBrand: 'PULSE ATHLETIX', storeId: 'streetwear_store', basePrice: 115, patterns: ['track_stripe', 'solid', 'cyber_gradient', 'graphic_crest', 'monogram_grid'] },
  { modelId: 'varsity_jacket', slot: 'outerwear', categoryLabel: 'Designer Streetwear', baseName: 'Championship Varsity Jacket', defaultBrand: 'KRONIX', storeId: 'luxury_boutique', basePrice: 210, patterns: ['graphic_crest', 'solid', 'street_graffiti', 'monogram_grid', 'metallic_gold'] },

  // Bottoms (6 unique 3D models)
  { modelId: 'ripped_jeans', slot: 'bottom', categoryLabel: 'Ripped Jeans', baseName: 'Stacked Ripped Jeans', defaultBrand: 'NOIR DISTRICT', storeId: 'streetwear_store', basePrice: 90, patterns: ['denim_ripped', 'solid', 'street_graffiti', 'camo_urban', 'cyber_gradient'] },
  { modelId: 'cargo_pants', slot: 'bottom', categoryLabel: 'Cargo Pants', baseName: 'Multi-Pocket Cargo Pants', defaultBrand: 'KRONIX', storeId: 'streetwear_store', basePrice: 100, patterns: ['solid', 'camo_urban', 'track_stripe', 'denim_ripped', 'cyber_gradient'] },
  { modelId: 'sweatpants', slot: 'bottom', categoryLabel: 'Sweatpants', baseName: 'Heavy Stacked Sweatpants', defaultBrand: 'PULSE ATHLETIX', storeId: 'streetwear_store', basePrice: 75, patterns: ['solid', 'track_stripe', 'graphic_crest', 'camo_urban', 'cyber_gradient'] },
  { modelId: 'suit_trousers', slot: 'bottom', categoryLabel: 'Luxury Suits', baseName: 'Tailored Wool Trousers', defaultBrand: 'VELOURA', storeId: 'luxury_boutique', basePrice: 135, patterns: ['luxury_pinstripe', 'solid', 'monogram_grid', 'metallic_gold', 'cyber_gradient'] },
  { modelId: 'leggings', slot: 'bottom', categoryLabel: 'Leggings', baseName: 'Sculpt Flex Leggings', defaultBrand: 'PULSE ATHLETIX', storeId: 'streetwear_store', basePrice: 70, patterns: ['solid', 'track_stripe', 'cyber_gradient', 'monogram_grid', 'camo_urban'] },
  { modelId: 'pleated_skirt', slot: 'bottom', categoryLabel: 'Dresses & Skirts', baseName: 'Pleated Street Skirt', defaultBrand: 'CYBER VOGUE', storeId: 'luxury_boutique', basePrice: 95, patterns: ['solid', 'monogram_grid', 'luxury_pinstripe', 'cyber_gradient', 'denim_ripped'] },

  // Full Outfits (3 unique 3D models)
  { modelId: 'bodycon_dress', slot: 'full_outfit', categoryLabel: 'Dresses & Skirts', baseName: 'Runway Bodycon Dress', defaultBrand: 'VELOURA', storeId: 'luxury_boutique', basePrice: 195, patterns: ['solid', 'cyber_gradient', 'metallic_gold', 'monogram_grid', 'luxury_pinstripe'] },
  { modelId: 'tracksuit_set', slot: 'full_outfit', categoryLabel: 'Tracksuits', baseName: 'Full Velocity Tracksuit', defaultBrand: 'PULSE ATHLETIX', storeId: 'streetwear_store', basePrice: 165, patterns: ['track_stripe', 'solid', 'cyber_gradient', 'camo_urban', 'monogram_grid'] },
  { modelId: 'luxury_suit_set', slot: 'full_outfit', categoryLabel: 'Luxury Suits', baseName: '3-Piece Gala Suit', defaultBrand: 'VELOURA', storeId: 'luxury_boutique', basePrice: 280, patterns: ['luxury_pinstripe', 'solid', 'monogram_grid', 'metallic_gold', 'cyber_gradient'] },

  // Footwear (4 unique 3D models)
  { modelId: 'high_top_sneakers', slot: 'footwear', categoryLabel: 'Sneakers & Boots', baseName: 'Court High-Tops', defaultBrand: 'APEX KICKS', storeId: 'sneaker_store', basePrice: 110, patterns: ['solid', 'track_stripe', 'cyber_gradient', 'street_graffiti', 'metallic_gold'] },
  { modelId: 'chunky_runners', slot: 'footwear', categoryLabel: 'Sneakers & Boots', baseName: 'Aero Chunky Runners', defaultBrand: 'APEX KICKS', storeId: 'sneaker_store', basePrice: 125, patterns: ['cyber_gradient', 'solid', 'track_stripe', 'camo_urban', 'metallic_gold'] },
  { modelId: 'combat_boots', slot: 'footwear', categoryLabel: 'Sneakers & Boots', baseName: 'Platform Combat Boots', defaultBrand: 'NOIR DISTRICT', storeId: 'sneaker_store', basePrice: 140, patterns: ['solid', 'denim_ripped', 'metallic_gold', 'camo_urban', 'monogram_grid'] },
  { modelId: 'luxury_loafers', slot: 'footwear', categoryLabel: 'Sneakers & Boots', baseName: 'Veloura Dress Loafers', defaultBrand: 'VELOURA', storeId: 'sneaker_store', basePrice: 165, patterns: ['solid', 'monogram_grid', 'metallic_gold', 'luxury_pinstripe', 'iced_diamond'] },

  // Jewelry & Accessories (9 unique 3D models)
  { modelId: 'cuban_chain', slot: 'chain', categoryLabel: 'Chains & Jewelry', baseName: 'Heavy Cuban Link Chain', defaultBrand: 'SOLARIS GOLD', storeId: 'jewelry_store', basePrice: 180, patterns: ['metallic_gold', 'iced_diamond', 'solid', 'cyber_gradient', 'monogram_grid'] },
  { modelId: 'iced_pendant_chain', slot: 'chain', categoryLabel: 'Chains & Jewelry', baseName: 'VVS Iced Clout Pendant', defaultBrand: 'SOLARIS GOLD', storeId: 'jewelry_store', basePrice: 240, patterns: ['iced_diamond', 'metallic_gold', 'cyber_gradient', 'solid', 'monogram_grid'] },
  { modelId: 'chrono_watch', slot: 'watch', categoryLabel: 'Watches & Bracelets', baseName: 'Chrono Bustdown Watch', defaultBrand: 'SOLARIS GOLD', storeId: 'jewelry_store', basePrice: 210, patterns: ['metallic_gold', 'iced_diamond', 'solid', 'cyber_gradient', 'monogram_grid'] },
  { modelId: 'signet_rings', slot: 'rings', categoryLabel: 'Rings', baseName: 'Stacked Signet Rings', defaultBrand: 'SOLARIS GOLD', storeId: 'jewelry_store', basePrice: 95, patterns: ['metallic_gold', 'iced_diamond', 'solid', 'cyber_gradient', 'monogram_grid'] },
  { modelId: 'tennis_bracelet', slot: 'bracelet', categoryLabel: 'Watches & Bracelets', baseName: 'Iced Tennis Bracelet', defaultBrand: 'SOLARIS GOLD', storeId: 'jewelry_store', basePrice: 120, patterns: ['iced_diamond', 'metallic_gold', 'solid', 'cyber_gradient', 'monogram_grid'] },
  { modelId: 'designer_shades', slot: 'eyewear', categoryLabel: 'Sunglasses', baseName: 'Shield Designer Shades', defaultBrand: 'CYBER VOGUE', storeId: 'luxury_boutique', basePrice: 95, patterns: ['solid', 'metallic_gold', 'cyber_gradient', 'iced_diamond', 'monogram_grid'] },
  { modelId: 'snapback_cap', slot: 'hat', categoryLabel: 'Hats & Headwear', baseName: 'Embroidered Fitted Cap', defaultBrand: 'KRONIX', storeId: 'streetwear_store', basePrice: 65, patterns: ['graphic_crest', 'solid', 'street_graffiti', 'camo_urban', 'monogram_grid'] },
  { modelId: 'beanie_hat', slot: 'hat', categoryLabel: 'Hats & Headwear', baseName: 'Knit Cuff Beanie', defaultBrand: 'NOIR DISTRICT', storeId: 'streetwear_store', basePrice: 55, patterns: ['solid', 'track_stripe', 'cyber_gradient', 'camo_urban', 'graphic_crest'] },
  { modelId: 'designer_handbag', slot: 'bag', categoryLabel: 'Handbags', baseName: 'Monogram Luxury Handbag', defaultBrand: 'VELOURA', storeId: 'luxury_boutique', basePrice: 220, patterns: ['monogram_grid', 'solid', 'metallic_gold', 'cyber_gradient', 'iced_diamond'] },
];

const COLORWAYS: {
  key: string;
  label: string;
  primary: string;
  secondary: string;
  accent: string;
  rarity: ItemRarity;
  priceMult: number;
  freeStarter?: boolean;
  rewardedUnlockable?: boolean;
  sponsoredBrand?: string;
}[] = [
  { key: 'obsidian', label: 'Obsidian Black', primary: '#16161f', secondary: '#2c2c3c', accent: '#a855f7', rarity: 'common', priceMult: 0, freeStarter: true },
  { key: 'chalk', label: 'Chalk White', primary: '#eef2f8', secondary: '#cbd5e1', accent: '#00e5ff', rarity: 'common', priceMult: 0, freeStarter: true },
  { key: 'purple', label: 'Electric Purple', primary: '#6d28d9', secondary: '#1c1530', accent: '#c084fc', rarity: 'common', priceMult: 0, freeStarter: true },
  { key: 'cobalt', label: 'Neon Cobalt', primary: '#0284c7', secondary: '#0c1f38', accent: '#00e5ff', rarity: 'common', priceMult: 0, freeStarter: true },
  { key: 'crimson', label: 'Arena Crimson', primary: '#b91c1c', secondary: '#1c1014', accent: '#f5c542', rarity: 'common', priceMult: 0.9 },
  { key: 'emerald', label: 'Emerald Rush', primary: '#047857', secondary: '#0d261e', accent: '#34d399', rarity: 'common', priceMult: 0.9 },
  { key: 'sand', label: 'Desert Sand', primary: '#c8b092', secondary: '#524333', accent: '#f5c542', rarity: 'common', priceMult: 0.95 },
  { key: 'slate', label: 'Graphite Slate', primary: '#475569', secondary: '#1e293b', accent: '#94a3b8', rarity: 'common', priceMult: 0.85 },
  { key: 'denim_ice', label: 'Ice Wash Indigo', primary: '#4a7bb5', secondary: '#dbeafe', accent: '#93c5fd', rarity: 'rare', priceMult: 1.1 },
  { key: 'royal_gold', label: '24K Championship Gold', primary: '#d4a017', secondary: '#1a1409', accent: '#fef08a', rarity: 'epic', priceMult: 1.45, rewardedUnlockable: true },
  { key: 'rose_blush', label: 'Rose Quartz', primary: '#db2777', secondary: '#3b0d24', accent: '#f9a8d4', rarity: 'rare', priceMult: 1.15 },
  { key: 'sunset', label: 'Solar Tangerine', primary: '#ea580c', secondary: '#2b1206', accent: '#facc15', rarity: 'rare', priceMult: 1.15 },
  { key: 'olive_tac', label: 'Tactical Olive', primary: '#4d5d38', secondary: '#202619', accent: '#a3b18a', rarity: 'rare', priceMult: 1.1 },
  { key: 'burgundy_lux', label: 'Bordeaux Velvet', primary: '#701a32', secondary: '#240912', accent: '#f5c542', rarity: 'epic', priceMult: 1.35 },
  { key: 'mint_cyber', label: 'Cyber Mint', primary: '#14b8a6', secondary: '#0d2624', accent: '#5eead4', rarity: 'rare', priceMult: 1.2 },
  { key: 'chrome_silver', label: 'Liquid Platinum', primary: '#cbd5e1', secondary: '#334155', accent: '#ffffff', rarity: 'epic', priceMult: 1.5, rewardedUnlockable: true },
  { key: 'violet_storm', label: 'Ultraviolet Glow', primary: '#9333ea', secondary: '#090915', accent: '#00e5ff', rarity: 'epic', priceMult: 1.5, rewardedUnlockable: true },
  { key: 'mocha', label: 'Espresso Mocha', primary: '#5c3d2e', secondary: '#261812', accent: '#d4a373', rarity: 'common', priceMult: 1.0 },
  { key: 'navy_gold', label: 'Midnight Navy & Gold', primary: '#172554', secondary: '#090f26', accent: '#f5c542', rarity: 'rare', priceMult: 1.25 },
  { key: 'acid_lime', label: 'Volt Acid Lime', primary: '#84cc16', secondary: '#141f08', accent: '#ecfccb', rarity: 'rare', priceMult: 1.2 },
  { key: 'iced_crystal', label: 'Iced VVS Crystal', primary: '#e0f2fe', secondary: '#1e293b', accent: '#38bdf8', rarity: 'legendary', priceMult: 1.85 },
  { key: 'phantom_gold', label: 'Phantom Noir & Gold', primary: '#0f0f16', secondary: '#1f1b10', accent: '#f5c542', rarity: 'legendary', priceMult: 1.9, rewardedUnlockable: true },
  { key: 'collab_kronix', label: 'KRONIX × CloutFest Limited', primary: '#1e1038', secondary: '#00e5ff', accent: '#f5c542', rarity: 'sponsored', priceMult: 2.0, sponsoredBrand: 'KRONIX × CLOUT CITY' },
  { key: 'collab_veloura', label: 'VELOURA Gala Edition', primary: '#221426', secondary: '#f5c542', accent: '#f8fafc', rarity: 'sponsored', priceMult: 2.1, sponsoredBrand: 'VELOURA × CLOUT CITY' },
  { key: 'cherry_glaze', label: 'Cherry Lacquer', primary: '#9f1239', secondary: '#2a0812', accent: '#fda4af', rarity: 'rare', priceMult: 1.15 },
  { key: 'arctic_camo', label: 'Arctic Frost', primary: '#94a3b8', secondary: '#e2e8f0', accent: '#38bdf8', rarity: 'rare', priceMult: 1.2 },
  { key: 'champagne', label: 'Champagne Silk', primary: '#e7d4b5', secondary: '#6b573c', accent: '#fef3c7', rarity: 'epic', priceMult: 1.4 },
  { key: 'indigo_neon', label: 'Indigo Pulse', primary: '#3730a3', secondary: '#111033', accent: '#38bdf8', rarity: 'rare', priceMult: 1.15 },
  { key: 'copper_rush', label: 'Burnished Copper', primary: '#9a3412', secondary: '#29120a', accent: '#fdba74', rarity: 'epic', priceMult: 1.35 },
  { key: 'forest_lux', label: 'Hunter Forest', primary: '#14532d', secondary: '#091f12', accent: '#f5c542', rarity: 'rare', priceMult: 1.15 },
  { key: 'lilac_haze', label: 'Lilac Haze', primary: '#a78bfa', secondary: '#2e1065', accent: '#f5f3ff', rarity: 'rare', priceMult: 1.1 },
  { key: 'cyber_magenta', label: 'Hyper Magenta', primary: '#c026d3', secondary: '#210726', accent: '#00e5ff', rarity: 'epic', priceMult: 1.45 },
  { key: 'stealth_carbon', label: 'Stealth Carbon', primary: '#27272a', secondary: '#09090b', accent: '#52525b', rarity: 'rare', priceMult: 1.1 },
  { key: 'gold_rose', label: 'Rose Gold Metallic', primary: '#e19b9b', secondary: '#3b1e24', accent: '#fde68a', rarity: 'legendary', priceMult: 1.8 },
  { key: 'obsidian_prism', label: 'Holographic Prism', primary: '#1e1b4b', secondary: '#7c3aed', accent: '#00e5ff', rarity: 'legendary', priceMult: 2.0 },
];

export const CLOTHING_CATALOG: ClothingCatalogItem[] = (() => {
  const list: ClothingCatalogItem[] = [];
  for (const spec of CLOTHING_MODELS) {
    COLORWAYS.forEach((cw, idx) => {
      const pattern = spec.patterns[idx % spec.patterns.length];
      const priceCoins = cw.freeStarter ? 0 : Math.max(25, Math.round((spec.basePrice * cw.priceMult) / 5) * 5);
      const brand = cw.sponsoredBrand || spec.defaultBrand;
      list.push({
        id: `cloth_${spec.modelId}_${cw.key}`,
        name: `${brand} ${spec.baseName} (${cw.label})`,
        brand,
        slot: spec.slot,
        modelId: spec.modelId,
        categoryLabel: spec.categoryLabel,
        primaryColor: cw.primary,
        secondaryColor: cw.secondary,
        accentColor: cw.accent,
        pattern,
        priceCoins,
        rarity: cw.rarity,
        storeId: spec.storeId,
        rewardedUnlockable: cw.rewardedUnlockable,
      });
    });
  }
  return list;
})();

export const HAIR_BY_ID: Record<string, HairCatalogItem> = Object.fromEntries(
  HAIR_CATALOG.map((h) => [h.id, h])
);

export const CLOTHING_BY_ID: Record<string, ClothingCatalogItem> = Object.fromEntries(
  CLOTHING_CATALOG.map((c) => [c.id, c])
);

export const FREE_STARTER_ITEM_IDS: string[] = [
  ...HAIR_CATALOG.filter((h) => h.priceCoins === 0).map((h) => h.id),
  ...CLOTHING_CATALOG.filter((c) => c.priceCoins === 0).map((c) => c.id),
  ...EYEBROW_STYLES.filter((f) => f.priceCoins === 0).map((f) => `brow_${f.id}`),
  ...FACIAL_HAIR_STYLES.filter((f) => f.priceCoins === 0).map((f) => `facial_${f.id}`),
  ...TATTOO_STYLES.filter((f) => f.priceCoins === 0).map((f) => `tattoo_${f.id}`),
  ...MAKEUP_STYLES.filter((f) => f.priceCoins === 0).map((f) => `makeup_${f.id}`),
  ...PIERCING_STYLES.filter((f) => f.priceCoins === 0).map((f) => `piercing_${f.id}`),
];

export const CATALOG_STATS = {
  uniqueHairModels: HAIR_ARCHETYPES.length,
  totalHairVariations: HAIR_CATALOG.length,
  freeHairVariations: HAIR_CATALOG.filter((h) => h.priceCoins === 0).length,
  uniqueClothingModels: CLOTHING_MODELS.length,
  totalClothingVariations: CLOTHING_CATALOG.length,
  freeClothingVariations: CLOTHING_CATALOG.filter((c) => c.priceCoins === 0).length,
  totalBrands: CLOUT_CITY_BRANDS.length,
  skinTones: SKIN_TONES.length,
  faceShapes: FACE_SHAPES.length,
  eyeColors: EYE_COLORS.length,
  bodyTypes: BODY_TYPES.length,
  eyebrows: EYEBROW_STYLES.length,
  facialHair: FACIAL_HAIR_STYLES.length,
  tattoos: TATTOO_STYLES.length,
  makeup: MAKEUP_STYLES.length,
  piercings: PIERCING_STYLES.length,
};

export function createDefaultAvatarConfig(gender: 'male' | 'female' = 'male'): AvatarConfig {
  const isMale = gender === 'male';
  const defaultHairId = isMale ? 'hair_taper_fade_jet' : 'hair_box_braids_long_jet';
  const hair = HAIR_BY_ID[defaultHairId];
  return {
    gender,
    skinTone: '#ad7449',
    faceShape: isMale ? 'chiseled' : 'heart',
    jawWidth: isMale ? 1.04 : 0.94,
    cheekbone: isMale ? 1.0 : 1.06,
    noseWidth: 1.0,
    lipFullness: isMale ? 1.0 : 1.08,
    eyeColor: '#5c341d',
    eyebrowStyle: isMale ? 'natural' : 'arched',
    facialHair: isMale ? 'light_stubble' : 'none',
    bodyType: isMale ? 'athletic' : 'curvy',
    heightScale: isMale ? 1.02 : 0.97,
    tattooId: 'none',
    makeupId: isMale ? 'none' : 'soft_glam',
    piercingId: isMale ? 'diamond_studs' : 'gold_hoops',
    hairId: defaultHairId,
    hairColorOverride: hair?.baseColor || '#131318',
    hairHighlightOverride: hair?.highlightColor || '#1f1f28',
    hairLengthOverride: hair?.length || 'medium',
    hairTextureOverride: hair?.texture || 'coily',
    equipped: {
      top: isMale ? 'cloth_oversized_hoodie_obsidian' : 'cloth_crop_top_purple',
      outerwear: '',
      bottom: isMale ? 'cloth_cargo_pants_obsidian' : 'cloth_ripped_jeans_obsidian',
      full_outfit: '',
      footwear: 'cloth_high_top_sneakers_chalk',
      chain: 'cloth_cuban_chain_obsidian',
      watch: '',
      rings: '',
      bracelet: '',
      eyewear: '',
      hat: '',
      bag: '',
    },
    customColors: {},
  };
}

// ================== CLOUT CITY 3D WORLD LOCATIONS (8 INTERACTIVE BUSINESSES + APARTMENT) ==================

export const CLOUT_CITY_BUILDINGS: CityBuildingDef[] = [
  {
    id: 'barbershop',
    name: 'Fresh Cuts Barbershop',
    subtitle: 'Fades, Locs, Dreads, Twists, Waves & Beards',
    x: -24,
    z: -16,
    width: 11,
    depth: 9,
    height: 7.5,
    doorX: -24,
    doorZ: -11.3,
    accentHex: '#00e5ff',
    icon: 'scissors',
  },
  {
    id: 'hair_salon',
    name: 'Crown & Silk Hair Salon',
    subtitle: 'Box Braids, Lace-Fronts, Bobs, Bantu Knots & Color',
    x: -8,
    z: -18,
    width: 11,
    depth: 9,
    height: 8.2,
    doorX: -8,
    doorZ: -13.3,
    accentHex: '#c084fc',
    icon: 'sparkles',
  },
  {
    id: 'streetwear_store',
    name: 'Noir Streetwear Store',
    subtitle: 'KRONIX, NOIR DISTRICT & PULSE ATHLETIX Drops',
    x: 8,
    z: -18,
    width: 12,
    depth: 9,
    height: 8.8,
    doorX: 8,
    doorZ: -13.3,
    accentHex: '#a855f7',
    icon: 'shirt',
  },
  {
    id: 'luxury_boutique',
    name: 'Veloura Luxury Boutique',
    subtitle: 'Designer Suits, Dresses, Handbags & Shades',
    x: 24,
    z: -16,
    width: 11,
    depth: 9,
    height: 9.5,
    doorX: 24,
    doorZ: -11.3,
    accentHex: '#f5c542',
    icon: 'crown',
  },
  {
    id: 'sneaker_store',
    name: 'Apex Kicks Sneaker Lab',
    subtitle: 'High-Tops, Chunky Runners, Boots & Loafers',
    x: -24,
    z: 14,
    width: 11,
    depth: 9,
    height: 7.8,
    doorX: -24,
    doorZ: 9.3,
    accentHex: '#38bdf8',
    icon: 'footprints',
  },
  {
    id: 'jewelry_store',
    name: 'Solaris Jewelry Vault',
    subtitle: 'Cuban Chains, VVS Pendants, Watches & Rings',
    x: -8,
    z: 16,
    width: 11,
    depth: 9,
    height: 8.4,
    doorX: -8,
    doorZ: 11.3,
    accentHex: '#facc15',
    icon: 'gem',
  },
  {
    id: 'tattoo_shop',
    name: 'Ink & Steel Tattoo Parlor',
    subtitle: 'Sleeves, Neck Scripts, Chest Ink & Piercings',
    x: 8,
    z: 16,
    width: 11,
    depth: 9,
    height: 7.6,
    doorX: 8,
    doorZ: 11.3,
    accentHex: '#f43f5e',
    icon: 'pen',
  },
  {
    id: 'beauty_salon',
    name: 'Glow Beauty Studio',
    subtitle: 'Glam Makeup, Eye Contacts & Brow Sculpting',
    x: 24,
    z: 14,
    width: 11,
    depth: 9,
    height: 8.0,
    doorX: 24,
    doorZ: 9.3,
    accentHex: '#ec4899',
    icon: 'palette',
  },
  {
    id: 'apartment',
    name: 'Your Clout Loft Apartment',
    subtitle: 'Personal Wardrobe, Saved Outfits & Mirror Studio',
    x: 0,
    z: 28,
    width: 15,
    depth: 11,
    height: 12.5,
    doorX: 0,
    doorZ: 22.2,
    accentHex: '#a855f7',
    icon: 'home',
  },
  {
    id: 'clout_records',
    name: 'Clout Records AI Studio',
    subtitle: 'Walk-In Booths, Mixing Console, Listening Room & Live Stage',
    x: 0,
    z: -31,
    width: 17,
    depth: 11,
    height: 14,
    doorX: 0,
    doorZ: -25.2,
    accentHex: '#f5c542',
    icon: 'disc',
  },
];
