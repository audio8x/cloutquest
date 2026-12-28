import React, { useMemo, useState } from 'react';
import {
  X,
  Coins,
  Check,
  Search,
  Sparkles,
  ShoppingBag,
  Save,
  Trash2,
  Shirt,
  Scissors,
  Play,
} from 'lucide-react';
import {
  AvatarConfig,
  CityBuildingDef,
  ClothingCatalogItem,
  ClothingSlot,
  FeatureOption,
  HairCatalogItem,
  ItemRarity,
  SavedOutfit,
} from './types';
import {
  CLOTHING_BY_ID,
  CLOTHING_CATALOG,
  EYE_COLORS,
  EYEBROW_STYLES,
  FACIAL_HAIR_STYLES,
  HAIR_CATALOG,
  MAKEUP_STYLES,
  PIERCING_STYLES,
  TATTOO_STYLES,
} from './catalog';
import { AvatarViewport3D } from './AvatarViewport3D';

interface StoreAndWardrobeModalProps {
  building: CityBuildingDef;
  avatarConfig: AvatarConfig;
  ownedItems: Set<string>;
  savedOutfits: SavedOutfit[];
  cloutCoins: number;
  onClose: () => void;
  onEquipConfig: (next: AvatarConfig) => Promise<void>;
  onPurchaseItem: (itemId: string, priceCoins: number, label: string, applyFn: (c: AvatarConfig) => AvatarConfig) => Promise<void>;
  onRewardedUnlockItem: (itemId: string, label: string, applyFn: (c: AvatarConfig) => AvatarConfig) => Promise<void>;
  onSaveOutfit: (name: string, cfg: AvatarConfig) => Promise<void>;
  onDeleteOutfit: (outfitId: string) => Promise<void>;
  onOpenFullStudio: () => void;
}

const RARITY_COLOR: Record<ItemRarity, string> = {
  common: '#94a3b8',
  rare: '#00e5ff',
  epic: '#c084fc',
  legendary: '#f5c542',
  sponsored: '#f472b6',
};

const CUSTOM_TINTS = ['#16161f', '#eef2f8', '#6d28d9', '#0284c7', '#b91c1c', '#047857', '#d4a017', '#db2777', '#ea580c'];

export const StoreAndWardrobeModal: React.FC<StoreAndWardrobeModalProps> = ({
  building,
  avatarConfig,
  ownedItems,
  savedOutfits,
  cloutCoins,
  onClose,
  onEquipConfig,
  onPurchaseItem,
  onRewardedUnlockItem,
  onSaveOutfit,
  onDeleteOutfit,
  onOpenFullStudio,
}) => {
  const [previewCfg, setPreviewCfg] = useState<AvatarConfig>(avatarConfig);

  // Sync live 3D try-on preview whenever owned avatarConfig updates after a purchase or equip!
  React.useEffect(() => {
    setPreviewCfg(avatarConfig);
  }, [avatarConfig]);

  const [search, setSearch] = useState('');
  const [rarityFilter, setRarityFilter] = useState<'all' | ItemRarity>('all');
  const [wardrobeTab, setWardrobeTab] = useState<'outfits' | 'clothes' | 'hair' | 'accessories'>('outfits');
  const [slotFilter, setSlotFilter] = useState<'all' | ClothingSlot>('all');
  const [newOutfitName, setNewOutfitName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rewardedItem, setRewardedItem] = useState<{
    id: string;
    label: string;
    apply: (c: AvatarConfig) => AvatarConfig;
    secondsLeft: number;
  } | null>(null);

  React.useEffect(() => {
    if (!rewardedItem || rewardedItem.secondsLeft <= 0) return;
    const t = window.setTimeout(() => {
      setRewardedItem((prev) => (prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [rewardedItem]);

  const isApartment = building.id === 'apartment';
  const isHairStore = building.id === 'barbershop' || building.id === 'hair_salon';
  const isClothingStore =
    building.id === 'streetwear_store' ||
    building.id === 'luxury_boutique' ||
    building.id === 'sneaker_store' ||
    building.id === 'jewelry_store';
  const isTattooShop = building.id === 'tattoo_shop';
  const isBeautySalon = building.id === 'beauty_salon';

  const storeHairItems = useMemo(() => {
    if (!isHairStore && !isApartment) return [];
    const q = search.trim().toLowerCase();
    return HAIR_CATALOG.filter((h) => {
      if (isApartment && h.priceCoins > 0 && !ownedItems.has(h.id)) return false;
      if (isHairStore && h.storeId !== building.id) return false;
      if (rarityFilter !== 'all' && h.rarity !== rarityFilter) return false;
      if (q && !h.name.toLowerCase().includes(q) && !h.styleFamily.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [building.id, isHairStore, isApartment, ownedItems, search, rarityFilter]);

  const storeClothingItems = useMemo(() => {
    if (!isClothingStore && !isApartment) return [];
    const q = search.trim().toLowerCase();
    return CLOTHING_CATALOG.filter((c) => {
      if (isApartment) {
        if (c.priceCoins > 0 && !ownedItems.has(c.id)) return false;
        const isAcc = ['chain', 'watch', 'rings', 'bracelet', 'eyewear', 'hat', 'bag'].includes(c.slot);
        if (wardrobeTab === 'accessories' && !isAcc) return false;
        if (wardrobeTab === 'clothes' && isAcc) return false;
      } else if (c.storeId !== building.id) {
        return false;
      }
      if (slotFilter !== 'all' && c.slot !== slotFilter) return false;
      if (rarityFilter !== 'all' && c.rarity !== rarityFilter) return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.brand.toLowerCase().includes(q) && !c.categoryLabel.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [building.id, isClothingStore, isApartment, ownedItems, search, rarityFilter, slotFilter, wardrobeTab]);

  const applyHair = (h: HairCatalogItem) => (c: AvatarConfig): AvatarConfig => ({
    ...c,
    hairId: h.id,
    hairColorOverride: h.baseColor,
    hairHighlightOverride: h.highlightColor,
    hairLengthOverride: h.length,
    hairTextureOverride: h.texture,
  });

  const applyClothing = (item: ClothingCatalogItem) => (c: AvatarConfig): AvatarConfig => ({
    ...c,
    equipped: {
      ...c.equipped,
      ...(item.slot === 'full_outfit' ? {} : ['top', 'bottom'].includes(item.slot) ? { full_outfit: '' } : {}),
      [item.slot]: item.id,
    },
  });

  const renderFeatureStoreList = (
    title: string,
    prefix: 'facial' | 'brow' | 'tattoo' | 'makeup' | 'piercing',
    field: 'facialHair' | 'eyebrowStyle' | 'tattooId' | 'makeupId' | 'piercingId',
    options: FeatureOption[]
  ) => (
    <div style={{ marginBottom: 14 }}>
      <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1rem', marginBottom: 8 }}>{title}</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: 8 }}>
        {options.map((opt) => {
          const itemKey = `${prefix}_${opt.id}`;
          const owned = opt.priceCoins === 0 || ownedItems.has(itemKey);
          const equipped = avatarConfig[field] === opt.id;
          const applyFn = (c: AvatarConfig) => ({ ...c, [field]: opt.id });
          return (
            <div
              key={opt.id}
              style={{
                padding: 10,
                borderRadius: 12,
                background: equipped ? 'rgba(0,229,255,0.12)' : 'rgba(255,255,255,0.03)',
                border: `1px solid ${equipped ? '#00e5ff' : 'rgba(255,255,255,0.09)'}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.66rem', fontWeight: 800, color: RARITY_COLOR[opt.rarity], textTransform: 'uppercase' }}>
                  {opt.rarity}
                </span>
                <span style={{ fontSize: '0.72rem', color: 'var(--gold-400)', fontWeight: 700 }}>
                  {owned ? 'Owned' : `${opt.priceCoins} CC`}
                </span>
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.82rem' }}>{opt.name}</div>
              <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ flex: 1, padding: '5px 8px', fontSize: '0.72rem' }}
                  onClick={() => setPreviewCfg((p) => applyFn(p))}
                >
                  Preview
                </button>
                {owned ? (
                  <button
                    type="button"
                    className={equipped ? 'btn-gold' : 'btn-glow'}
                    style={{ flex: 1, padding: '5px 8px', fontSize: '0.72rem' }}
                    disabled={busyId === itemKey}
                    onClick={async () => {
                      setBusyId(itemKey);
                      try {
                        const next = applyFn(avatarConfig);
                        setPreviewCfg(next);
                        await onEquipConfig(next);
                      } finally {
                        setBusyId(null);
                      }
                    }}
                  >
                    {equipped ? 'Equipped' : 'Wear'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-gold"
                    style={{ flex: 1, padding: '5px 8px', fontSize: '0.72rem' }}
                    disabled={busyId === itemKey || cloutCoins < opt.priceCoins}
                    onClick={async () => {
                      setBusyId(itemKey);
                      try {
                        await onPurchaseItem(itemKey, opt.priceCoins, opt.name, applyFn);
                      } finally {
                        setBusyId(null);
                      }
                    }}
                  >
                    Buy
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="cq-modal-backdrop" onClick={onClose}>
      <div
        className="cq-modal"
        style={{
          maxWidth: 1040,
          width: '96vw',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          padding: 18,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem', color: building.accentHex }}>
                {building.name}
              </h2>
              <span className="cq-pill gold">
                <Coins size={12} /> {cloutCoins.toLocaleString()} CloutCoins
              </span>
            </div>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{building.subtitle}</p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {isApartment && (
              <button
                type="button"
                className="btn-glow"
                style={{ fontSize: '0.78rem', padding: '7px 12px' }}
                onClick={() => {
                  onClose();
                  onOpenFullStudio();
                }}
              >
                <Sparkles size={14} /> Mirror Studio
              </button>
            )}
            <button type="button" className="btn-ghost" onClick={onClose} aria-label="Exit building">
              <X size={16} /> Exit
            </button>
          </div>
        </div>

        {/* Optional Rewarded Cosmetic Preview Box */}
        {rewardedItem && (
          <div
            style={{
              padding: 12,
              borderRadius: 12,
              marginBottom: 12,
              background: 'rgba(168, 85, 247, 0.2)',
              border: '1px solid rgba(245, 197, 66, 0.5)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <strong style={{ fontSize: '0.88rem' }}>Voluntary Rewarded Unlock: {rewardedItem.label}</strong>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                Optional sponsored preview (zero pay-to-win, no clicks required).
              </div>
            </div>
            {rewardedItem.secondsLeft > 0 ? (
              <span className="cq-pill blue">Unlocking in {rewardedItem.secondsLeft}s...</span>
            ) : (
              <button
                type="button"
                className="btn-gold"
                onClick={async () => {
                  const target = rewardedItem;
                  setRewardedItem(null);
                  await onRewardedUnlockItem(target.id, target.label, target.apply);
                }}
              >
                <Check size={14} /> Claim Free Cosmetic
              </button>
            )}
          </div>
        )}

        {/* Split Content: Live 360° Try-On Preview + Store / Wardrobe Shelf */}
        <div className="cq-store-split">
          {/* Left/Top: Live Try-On 3D Stage */}
          <div className="cq-store-stage">
            <AvatarViewport3D
              config={previewCfg}
              height="100%"
              initialFocus={isHairStore || isBeautySalon || isTattooShop ? 'face' : 'full'}
            />
          </div>

          {/* Right: Browsable Catalog / Apartment Wardrobe */}
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
            {/* Apartment Wardrobe Tabs */}
            {isApartment && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                <button type="button" className={`cq-chip ${wardrobeTab === 'outfits' ? 'active' : ''}`} onClick={() => setWardrobeTab('outfits')}>
                  Saved Outfits ({savedOutfits.length})
                </button>
                <button type="button" className={`cq-chip ${wardrobeTab === 'clothes' ? 'active' : ''}`} onClick={() => setWardrobeTab('clothes')}>
                  <Shirt size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} /> Owned Clothes
                </button>
                <button type="button" className={`cq-chip ${wardrobeTab === 'accessories' ? 'active' : ''}`} onClick={() => setWardrobeTab('accessories')}>
                  Accessories
                </button>
                <button type="button" className={`cq-chip ${wardrobeTab === 'hair' ? 'active' : ''}`} onClick={() => setWardrobeTab('hair')}>
                  <Scissors size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} /> Owned Hair
                </button>
              </div>
            )}

            {/* Search & Filters for Stores / Wardrobe Inventory */}
            {(isHairStore || isClothingStore || (isApartment && wardrobeTab !== 'outfits')) && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                <div style={{ position: 'relative', flex: 1, minWidth: 160 }}>
                  <input
                    className="cq-input"
                    placeholder="Search brand, style, color..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    style={{ paddingLeft: 32 }}
                  />
                  <Search size={14} color="#94a3b8" style={{ position: 'absolute', left: 10, top: 13 }} />
                </div>
                <select className="cq-select" style={{ width: 130 }} value={rarityFilter} onChange={(e) => setRarityFilter(e.target.value as 'all' | ItemRarity)}>
                  <option value="all">All Rarities</option>
                  <option value="common">Common</option>
                  <option value="rare">Rare</option>
                  <option value="epic">Epic</option>
                  <option value="legendary">Legendary</option>
                  <option value="sponsored">Collab</option>
                </select>
                {(isClothingStore || (isApartment && (wardrobeTab === 'clothes' || wardrobeTab === 'accessories'))) && (
                  <select className="cq-select" style={{ width: 135 }} value={slotFilter} onChange={(e) => setSlotFilter(e.target.value as 'all' | ClothingSlot)}>
                    <option value="all">All Slots</option>
                    <option value="top">Tops</option>
                    <option value="outerwear">Jackets</option>
                    <option value="bottom">Bottoms</option>
                    <option value="full_outfit">Full Fits</option>
                    <option value="footwear">Footwear</option>
                    <option value="chain">Chains</option>
                    <option value="watch">Watches</option>
                    <option value="rings">Rings</option>
                    <option value="bracelet">Bracelets</option>
                    <option value="eyewear">Shades</option>
                    <option value="hat">Hats</option>
                    <option value="bag">Handbags</option>
                  </select>
                )}
              </div>
            )}

            {/* Scrollable Body */}
            <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4 }}>
              {/* APARTMENT SAVED OUTFITS TAB */}
              {isApartment && wardrobeTab === 'outfits' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!newOutfitName.trim()) return;
                      await onSaveOutfit(newOutfitName.trim(), previewCfg);
                      setNewOutfitName('');
                    }}
                    style={{ display: 'flex', gap: 8 }}
                  >
                    <input
                      className="cq-input"
                      maxLength={40}
                      placeholder="Name your current outfit (e.g. Night Gala Fit)..."
                      value={newOutfitName}
                      onChange={(e) => setNewOutfitName(e.target.value)}
                    />
                    <button type="submit" className="btn-gold" disabled={!newOutfitName.trim()}>
                      <Save size={14} /> Save Outfit
                    </button>
                  </form>

                  {/* Quick Unequip Accessories Row */}
                  <div style={{ padding: 12, borderRadius: 12, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                    <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: 8 }}>
                      Equipped Accessories (Tap to Unequip)
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {(['outerwear', 'chain', 'watch', 'rings', 'bracelet', 'eyewear', 'hat', 'bag'] as ClothingSlot[]).map((slot) => {
                        const id = avatarConfig.equipped[slot];
                        if (!id) return null;
                        const item = CLOTHING_BY_ID[id];
                        return (
                          <button
                            key={slot}
                            type="button"
                            className="btn-ghost"
                            style={{ padding: '5px 9px', fontSize: '0.74rem' }}
                            onClick={async () => {
                              const next = { ...avatarConfig, equipped: { ...avatarConfig.equipped, [slot]: '' } };
                              setPreviewCfg(next);
                              await onEquipConfig(next);
                            }}
                          >
                            {item?.brand || slot}: Remove ×
                          </button>
                        );
                      })}
                      {!(['outerwear', 'chain', 'watch', 'rings', 'bracelet', 'eyewear', 'hat', 'bag'] as ClothingSlot[]).some((s) => avatarConfig.equipped[s]) && (
                        <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>No optional accessories equipped.</span>
                      )}
                    </div>
                  </div>

                  {savedOutfits.length === 0 ? (
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
                      Save your favorite outfit combinations above to swap looks instantly anytime!
                    </p>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 10 }}>
                      {savedOutfits.map((o) => (
                        <div key={o.id} style={{ padding: 12, borderRadius: 12, background: 'rgba(168,85,247,0.1)', border: '1px solid rgba(168,85,247,0.35)' }}>
                          <div style={{ fontWeight: 800, fontSize: '0.92rem', marginBottom: 4 }}>{o.name}</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: 10 }}>
                            Saved {new Date(o.createdAt).toLocaleDateString()}
                          </div>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="btn-glow"
                              style={{ flex: 1, padding: '6px 10px', fontSize: '0.76rem' }}
                              onClick={async () => {
                                const next: AvatarConfig = {
                                  ...avatarConfig,
                                  equipped: o.equipped,
                                  customColors: o.customColors || {},
                                  hairId: o.hairId || avatarConfig.hairId,
                                };
                                setPreviewCfg(next);
                                await onEquipConfig(next);
                              }}
                            >
                              Wear Fit
                            </button>
                            <button
                              type="button"
                              className="btn-danger"
                              style={{ padding: '6px 9px' }}
                              aria-label="Delete saved outfit"
                              onClick={() => onDeleteOutfit(o.id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* BARBERSHOP / HAIR SALON / APARTMENT HAIR */}
              {(isHairStore || (isApartment && wardrobeTab === 'hair')) && (
                <>
                  {building.id === 'barbershop' && renderFeatureStoreList('Beard & Facial Hair Trim', 'facial', 'facialHair', FACIAL_HAIR_STYLES)}
                  <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1rem', marginBottom: 8 }}>
                    Hairstyles ({storeHairItems.length} styles • Unisex)
                  </h3>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: 8 }}>
                    {storeHairItems.slice(0, 120).map((h) => {
                      const owned = h.priceCoins === 0 || ownedItems.has(h.id);
                      const equipped = avatarConfig.hairId === h.id;
                      return (
                        <div
                          key={h.id}
                          style={{
                            padding: 10,
                            borderRadius: 12,
                            background: equipped ? 'rgba(0,229,255,0.14)' : 'rgba(255,255,255,0.03)',
                            border: `1px solid ${equipped ? '#00e5ff' : 'rgba(255,255,255,0.09)'}`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: '0.66rem', fontWeight: 800, color: RARITY_COLOR[h.rarity], textTransform: 'uppercase' }}>
                              {h.rarity}
                            </span>
                            <span style={{ fontSize: '0.72rem', color: 'var(--gold-400)', fontWeight: 700 }}>
                              {owned ? 'Owned' : `${h.priceCoins} CC`}
                            </span>
                          </div>
                          <div style={{ fontWeight: 700, fontSize: '0.8rem' }}>{h.name}</div>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                            {h.styleFamily} • {h.length} • {h.texture}
                          </div>
                          <div style={{ display: 'flex', gap: 5, marginTop: 'auto', flexWrap: 'wrap' }}>
                            <button type="button" className="btn-ghost" style={{ flex: 1, padding: '5px 7px', fontSize: '0.72rem' }} onClick={() => setPreviewCfg((p) => applyHair(h)(p))}>
                              Try On
                            </button>
                            {owned ? (
                              <button
                                type="button"
                                className={equipped ? 'btn-gold' : 'btn-glow'}
                                style={{ flex: 1, padding: '5px 7px', fontSize: '0.72rem' }}
                                disabled={busyId === h.id}
                                onClick={async () => {
                                  setBusyId(h.id);
                                  try {
                                    const next = applyHair(h)(avatarConfig);
                                    setPreviewCfg(next);
                                    await onEquipConfig(next);
                                  } finally {
                                    setBusyId(null);
                                  }
                                }}
                              >
                                {equipped ? 'Active' : 'Wear'}
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="btn-gold"
                                  style={{ flex: 1, padding: '5px 7px', fontSize: '0.72rem' }}
                                  disabled={busyId === h.id || cloutCoins < h.priceCoins}
                                  onClick={async () => {
                                    setBusyId(h.id);
                                    try {
                                      await onPurchaseItem(h.id, h.priceCoins, h.name, applyHair(h));
                                    } finally {
                                      setBusyId(null);
                                    }
                                  }}
                                >
                                  <ShoppingBag size={11} /> Buy
                                </button>
                                {h.rewardedUnlockable && (
                                  <button
                                    type="button"
                                    className="btn-ghost"
                                    style={{ width: '100%', padding: '4px 6px', fontSize: '0.68rem', color: 'var(--blue-400)' }}
                                    onClick={() => setRewardedItem({ id: h.id, label: h.name, apply: applyHair(h), secondsLeft: 5 })}
                                  >
                                    <Play size={10} /> Free Rewarded Unlock
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {/* CLOTHING, LUXURY, SNEAKERS, JEWELRY STORES OR APARTMENT CLOTHES */}
              {(isClothingStore || (isApartment && (wardrobeTab === 'clothes' || wardrobeTab === 'accessories'))) && (
                <>
                  {/* Custom Color Swatch for Currently Equipped Slot */}
                  {slotFilter !== 'all' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', fontWeight: 700 }}>
                        Custom {slotFilter} Color:
                      </span>
                      {CUSTOM_TINTS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`Tint ${slotFilter} ${hex}`}
                          onClick={async () => {
                            const next: AvatarConfig = {
                              ...avatarConfig,
                              customColors: { ...avatarConfig.customColors, [slotFilter]: hex },
                            };
                            setPreviewCfg(next);
                            await onEquipConfig(next);
                          }}
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: '50%',
                            background: hex,
                            border: avatarConfig.customColors?.[slotFilter] === hex
                              ? '2px solid #00e5ff'
                              : '1px solid rgba(255,255,255,0.35)',
                          }}
                        />
                      ))}
                      {avatarConfig.customColors?.[slotFilter] && (
                        <button
                          type="button"
                          className="btn-ghost"
                          style={{ padding: '3px 8px', fontSize: '0.7rem' }}
                          onClick={async () => {
                            const nextColors = { ...avatarConfig.customColors };
                            delete nextColors[slotFilter];
                            const next: AvatarConfig = { ...avatarConfig, customColors: nextColors };
                            setPreviewCfg(next);
                            await onEquipConfig(next);
                          }}
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  )}

                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: 8 }}>
                    Showing {Math.min(storeClothingItems.length, 140)} of {storeClothingItems.length} items (use search or slot filter to narrow)
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(182px, 1fr))', gap: 8 }}>
                    {storeClothingItems.slice(0, 140).map((item) => {
                      const owned = item.priceCoins === 0 || ownedItems.has(item.id);
                      const equipped = avatarConfig.equipped[item.slot] === item.id;
                      return (
                        <div
                          key={item.id}
                          style={{
                            padding: 10,
                            borderRadius: 12,
                            background: equipped ? 'rgba(0,229,255,0.14)' : 'rgba(255,255,255,0.03)',
                            border: `1px solid ${equipped ? '#00e5ff' : 'rgba(255,255,255,0.09)'}`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                            <span style={{ fontSize: '0.65rem', fontWeight: 800, color: RARITY_COLOR[item.rarity], textTransform: 'uppercase' }}>
                              {item.rarity}
                            </span>
                            <span style={{ fontSize: '0.72rem', color: 'var(--gold-400)', fontWeight: 700 }}>
                              {owned ? 'Owned' : `${item.priceCoins} CC`}
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ width: 16, height: 16, borderRadius: 4, background: item.primaryColor, border: `2px solid ${item.accentColor}`, flexShrink: 0 }} />
                            <span style={{ fontSize: '0.68rem', color: 'var(--blue-400)', fontWeight: 800 }}>{item.brand}</span>
                          </div>
                          <div style={{ fontWeight: 700, fontSize: '0.79rem' }}>{item.name}</div>
                          <div style={{ display: 'flex', gap: 5, marginTop: 'auto', flexWrap: 'wrap' }}>
                            <button type="button" className="btn-ghost" style={{ flex: 1, padding: '5px 7px', fontSize: '0.72rem' }} onClick={() => setPreviewCfg((p) => applyClothing(item)(p))}>
                              Preview
                            </button>
                            {owned ? (
                              <button
                                type="button"
                                className={equipped ? 'btn-gold' : 'btn-glow'}
                                style={{ flex: 1, padding: '5px 7px', fontSize: '0.72rem' }}
                                disabled={busyId === item.id}
                                onClick={async () => {
                                  setBusyId(item.id);
                                  try {
                                    const next = applyClothing(item)(avatarConfig);
                                    setPreviewCfg(next);
                                    await onEquipConfig(next);
                                  } finally {
                                    setBusyId(null);
                                  }
                                }}
                              >
                                {equipped ? 'Equipped' : 'Wear'}
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="btn-gold"
                                  style={{ flex: 1, padding: '5px 7px', fontSize: '0.72rem' }}
                                  disabled={busyId === item.id || cloutCoins < item.priceCoins}
                                  onClick={async () => {
                                    setBusyId(item.id);
                                    try {
                                      await onPurchaseItem(item.id, item.priceCoins, item.name, applyClothing(item));
                                    } finally {
                                      setBusyId(null);
                                    }
                                  }}
                                >
                                  <ShoppingBag size={11} /> Buy
                                </button>
                                {item.rewardedUnlockable && (
                                  <button
                                    type="button"
                                    className="btn-ghost"
                                    style={{ width: '100%', padding: '4px 6px', fontSize: '0.68rem', color: 'var(--blue-400)' }}
                                    onClick={() => setRewardedItem({ id: item.id, label: item.name, apply: applyClothing(item), secondsLeft: 5 })}
                                  >
                                    <Play size={10} /> Free Rewarded Unlock
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {/* TATTOO SHOP */}
              {isTattooShop && (
                <>
                  {renderFeatureStoreList('Custom Body & Face Tattoos', 'tattoo', 'tattooId', TATTOO_STYLES)}
                  {renderFeatureStoreList('3D Piercings & Ear Stacks', 'piercing', 'piercingId', PIERCING_STYLES)}
                </>
              )}

              {/* BEAUTY SALON */}
              {isBeautySalon && (
                <>
                  {renderFeatureStoreList('Makeup Looks & Glam', 'makeup', 'makeupId', MAKEUP_STYLES)}
                  {renderFeatureStoreList('Eyebrow Sculpting', 'brow', 'eyebrowStyle', EYEBROW_STYLES)}
                  <div style={{ marginTop: 10 }}>
                    <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1rem', marginBottom: 8 }}>Free Eye Contact Lenses</h3>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {EYE_COLORS.map((ec) => (
                        <button
                          key={ec.id}
                          type="button"
                          className="btn-ghost"
                          style={{ padding: '6px 10px', fontSize: '0.76rem' }}
                          onClick={async () => {
                            const next = { ...avatarConfig, eyeColor: ec.hex };
                            setPreviewCfg(next);
                            await onEquipConfig(next);
                          }}
                        >
                          <span style={{ width: 12, height: 12, borderRadius: '50%', background: ec.hex, display: 'inline-block' }} />
                          {ec.name}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
