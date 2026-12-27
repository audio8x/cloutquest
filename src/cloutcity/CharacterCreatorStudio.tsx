import React, { useMemo, useState } from 'react';
import {
  Sparkles,
  Check,
  Search,
  Shuffle,
  User,
  Scissors,
  Shirt,
  Palette,
  X,
} from 'lucide-react';
import {
  AvatarConfig,
  ClothingSlot,
  HairLengthId,
  HairTextureId,
} from './types';
import {
  BODY_TYPES,
  CATALOG_STATS,
  CLOTHING_CATALOG,
  createDefaultAvatarConfig,
  EYE_COLORS,
  EYEBROW_STYLES,
  FACE_SHAPES,
  FACIAL_HAIR_STYLES,
  HAIR_ARCHETYPES,
  HAIR_CATALOG,
  MAKEUP_STYLES,
  PIERCING_STYLES,
  SKIN_TONES,
  TATTOO_STYLES,
} from './catalog';
import { AvatarViewport3D } from './AvatarViewport3D';

interface CharacterCreatorStudioProps {
  initialConfig: AvatarConfig;
  ownedItems: Set<string>;
  isFirstTime: boolean;
  onSaveAndEnter: (config: AvatarConfig) => Promise<void>;
  onCancel?: () => void;
}

const HAIR_COLOR_SWATCHES = [
  '#131318', '#2a1b14', '#543222', '#8a5230', '#d9a441',
  '#e2e6ef', '#5c1428', '#a4431e', '#a855f7', '#00e5ff',
  '#ec4899', '#10b981', '#f5c542',
];

const CLOTHING_COLOR_SWATCHES = [
  '#16161f', '#eef2f8', '#6d28d9', '#0284c7', '#b91c1c',
  '#047857', '#d4a017', '#db2777', '#ea580c', '#475569',
];

export const CharacterCreatorStudio: React.FC<CharacterCreatorStudioProps> = ({
  initialConfig,
  ownedItems,
  isFirstTime,
  onSaveAndEnter,
  onCancel,
}) => {
  const [cfg, setCfg] = useState<AvatarConfig>(initialConfig);
  const [studioTab, setStudioTab] = useState<'body' | 'hair' | 'glam' | 'outfit'>('body');
  const [hairFilterGender, setHairFilterGender] = useState<'all' | 'male' | 'female'>('all');
  const [hairFamilyFilter, setHairFamilyFilter] = useState<string>('All');
  const [hairSearch, setHairSearch] = useState('');
  const [outfitSlot, setOutfitSlot] = useState<ClothingSlot>('top');
  const [outfitSearch, setOutfitSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const hairFamilies = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const a of HAIR_ARCHETYPES) {
      if (hairFilterGender === 'all' || a.category === hairFilterGender) {
        set.add(a.styleFamily);
      }
    }
    return Array.from(set);
  }, [hairFilterGender]);

  // All free starter + owned hairstyles selectable regardless of character gender!
  const visibleHair = useMemo(() => {
    const q = hairSearch.trim().toLowerCase();
    return HAIR_CATALOG.filter((h) => {
      const unlocked = h.priceCoins === 0 || ownedItems.has(h.id);
      if (!unlocked) return false;
      if (hairFilterGender !== 'all' && h.category !== hairFilterGender) return false;
      if (hairFamilyFilter !== 'All' && h.styleFamily !== hairFamilyFilter) return false;
      if (q && !h.name.toLowerCase().includes(q) && !h.styleFamily.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [hairFilterGender, hairFamilyFilter, hairSearch, ownedItems]);

  const visibleClothing = useMemo(() => {
    const q = outfitSearch.trim().toLowerCase();
    return CLOTHING_CATALOG.filter((c) => {
      const unlocked = c.priceCoins === 0 || ownedItems.has(c.id);
      if (!unlocked) return false;
      if (c.slot !== outfitSlot) return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.brand.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [outfitSlot, outfitSearch, ownedItems]);

  const handleRandomize = () => {
    const freeHair = HAIR_CATALOG.filter((h) => h.priceCoins === 0 || ownedItems.has(h.id));
    const freeTops = CLOTHING_CATALOG.filter((c) => c.slot === 'top' && (c.priceCoins === 0 || ownedItems.has(c.id)));
    const freeBottoms = CLOTHING_CATALOG.filter((c) => c.slot === 'bottom' && (c.priceCoins === 0 || ownedItems.has(c.id)));
    const freeShoes = CLOTHING_CATALOG.filter((c) => c.slot === 'footwear' && (c.priceCoins === 0 || ownedItems.has(c.id)));
    const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];
    const hair = pick(freeHair);
    setCfg((prev) => ({
      ...prev,
      skinTone: pick(SKIN_TONES).hex,
      faceShape: pick(FACE_SHAPES).id,
      eyeColor: pick(EYE_COLORS).hex,
      bodyType: pick(BODY_TYPES).id,
      hairId: hair.id,
      hairColorOverride: hair.baseColor,
      hairHighlightOverride: hair.highlightColor,
      hairLengthOverride: hair.length,
      hairTextureOverride: hair.texture,
      equipped: {
        ...prev.equipped,
        full_outfit: '',
        top: pick(freeTops)?.id || prev.equipped.top,
        bottom: pick(freeBottoms)?.id || prev.equipped.bottom,
        footwear: pick(freeShoes)?.id || prev.equipped.footwear,
      },
    }));
  };

  const handleConfirm = async () => {
    setSaving(true);
    try {
      await onSaveAndEnter(cfg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Clout City Character Creation Studio"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 120,
        background: 'radial-gradient(circle at top left, #17102c, #06060d 62%)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Top Studio Header */}
      <header
        style={{
          padding: '12px 18px',
          borderBottom: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          background: 'rgba(8, 8, 18, 0.92)',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h1 className="cq-h1" style={{ fontSize: '1.35rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={19} color="#f5c542" /> Clout City Character Studio
            </h1>
            <span className="cq-pill blue">100% Free Character Creation</span>
          </div>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
            {CATALOG_STATS.totalHairVariations} Hairstyles ({CATALOG_STATS.uniqueHairModels} 3D models) •{' '}
            {CATALOG_STATS.totalClothingVariations.toLocaleString()} Clothing &amp; Accessories ({CATALOG_STATS.uniqueClothingModels} 3D models) • Visit Clout City stores to unlock more!
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn-ghost" onClick={handleRandomize}>
            <Shuffle size={14} /> Randomize
          </button>
          {!isFirstTime && onCancel && (
            <button type="button" className="btn-ghost" onClick={onCancel}>
              <X size={15} /> Back to City
            </button>
          )}
          <button
            type="button"
            id="studio-enter-city-btn"
            className="btn-gold"
            disabled={saving}
            onClick={handleConfirm}
          >
            <Check size={15} /> {saving ? 'Saving Character...' : isFirstTime ? 'Enter Clout City' : 'Save Look'}
          </button>
        </div>
      </header>

      {/* Main Split Body: 360° 3D Viewport + Customization Controls */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: 16,
          padding: 16,
          overflowY: 'auto',
        }}
      >
        {/* Left: Live 360° Rotating & Zooming Character Stage */}
        <div style={{ minHeight: 360, height: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <AvatarViewport3D
            config={cfg}
            height="100%"
            initialFocus={studioTab === 'hair' || studioTab === 'glam' ? 'face' : 'full'}
          />
        </div>

        {/* Right: Tabbed Studio Controls */}
        <div
          className="cq-card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            maxHeight: '100%',
            overflow: 'hidden',
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 14 }}>
            <button
              type="button"
              className={studioTab === 'body' ? 'btn-glow' : 'btn-ghost'}
              style={{ padding: '8px 6px', fontSize: '0.78rem' }}
              onClick={() => setStudioTab('body')}
            >
              <User size={14} /> Body &amp; Face
            </button>
            <button
              type="button"
              className={studioTab === 'hair' ? 'btn-glow' : 'btn-ghost'}
              style={{ padding: '8px 6px', fontSize: '0.78rem' }}
              onClick={() => setStudioTab('hair')}
            >
              <Scissors size={14} /> Hair ({visibleHair.length})
            </button>
            <button
              type="button"
              className={studioTab === 'glam' ? 'btn-glow' : 'btn-ghost'}
              style={{ padding: '8px 6px', fontSize: '0.78rem' }}
              onClick={() => setStudioTab('glam')}
            >
              <Palette size={14} /> Ink &amp; Glam
            </button>
            <button
              type="button"
              className={studioTab === 'outfit' ? 'btn-glow' : 'btn-ghost'}
              style={{ padding: '8px 6px', fontSize: '0.78rem' }}
              onClick={() => setStudioTab('outfit')}
            >
              <Shirt size={14} /> Starter Fit
            </button>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4, display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* TAB 1: BODY & FACE */}
            {studioTab === 'body' && (
              <>
                <div>
                  <label className="cq-label">Character Frame (All Hair &amp; Clothes Work on Both)</label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    {(['male', 'female'] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        className={cfg.gender === g ? 'btn-gold' : 'btn-ghost'}
                        onClick={() => {
                          const fresh = createDefaultAvatarConfig(g);
                          setCfg((prev) => ({
                            ...prev,
                            gender: g,
                            bodyType: fresh.bodyType,
                            faceShape: fresh.faceShape,
                            facialHair: g === 'male' ? prev.facialHair : 'none',
                          }));
                        }}
                      >
                        {g === 'male' ? 'Male Model' : 'Female Model'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="cq-label">Skin Tone ({SKIN_TONES.length} Realistic Shades)</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {SKIN_TONES.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        title={s.name}
                        onClick={() => setCfg((p) => ({ ...p, skinTone: s.hex }))}
                        style={{
                          width: 32,
                          height: 32,
                          borderRadius: '50%',
                          background: s.hex,
                          border: cfg.skinTone === s.hex ? '3px solid #00e5ff' : '2px solid rgba(255,255,255,0.2)',
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div className="cq-grid-2" style={{ gap: 10 }}>
                  <div>
                    <label className="cq-label">Body Type</label>
                    <select
                      className="cq-select"
                      value={cfg.bodyType}
                      onChange={(e) => setCfg((p) => ({ ...p, bodyType: e.target.value as AvatarConfig['bodyType'] }))}
                    >
                      {BODY_TYPES.map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="cq-label">Face Shape</label>
                    <select
                      className="cq-select"
                      value={cfg.faceShape}
                      onChange={(e) => setCfg((p) => ({ ...p, faceShape: e.target.value as AvatarConfig['faceShape'] }))}
                    >
                      {FACE_SHAPES.map((f) => (
                        <option key={f.id} value={f.id}>{f.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="cq-label">Height: {Math.round(cfg.heightScale * 175)} cm ({cfg.heightScale.toFixed(2)}×)</label>
                  <input
                    type="range"
                    min={0.88}
                    max={1.14}
                    step={0.01}
                    value={cfg.heightScale}
                    onChange={(e) => setCfg((p) => ({ ...p, heightScale: Number(e.target.value) }))}
                    style={{ width: '100%', accentColor: '#a855f7' }}
                  />
                </div>

                <div className="cq-grid-2" style={{ gap: 10 }}>
                  <div>
                    <label className="cq-label">Jaw Width</label>
                    <input type="range" min={0.85} max={1.15} step={0.02} value={cfg.jawWidth} onChange={(e) => setCfg((p) => ({ ...p, jawWidth: Number(e.target.value) }))} style={{ width: '100%', accentColor: '#00e5ff' }} />
                  </div>
                  <div>
                    <label className="cq-label">Nose Width</label>
                    <input type="range" min={0.85} max={1.15} step={0.02} value={cfg.noseWidth} onChange={(e) => setCfg((p) => ({ ...p, noseWidth: Number(e.target.value) }))} style={{ width: '100%', accentColor: '#00e5ff' }} />
                  </div>
                  <div>
                    <label className="cq-label">Lip Fullness</label>
                    <input type="range" min={0.85} max={1.2} step={0.02} value={cfg.lipFullness} onChange={(e) => setCfg((p) => ({ ...p, lipFullness: Number(e.target.value) }))} style={{ width: '100%', accentColor: '#00e5ff' }} />
                  </div>
                  <div>
                    <label className="cq-label">Cheekbones</label>
                    <input type="range" min={0.85} max={1.15} step={0.02} value={cfg.cheekbone} onChange={(e) => setCfg((p) => ({ ...p, cheekbone: Number(e.target.value) }))} style={{ width: '100%', accentColor: '#00e5ff' }} />
                  </div>
                </div>

                <div>
                  <label className="cq-label">Eye Color ({EYE_COLORS.length} Options)</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {EYE_COLORS.map((ec) => (
                      <button
                        key={ec.id}
                        type="button"
                        title={ec.name}
                        onClick={() => setCfg((p) => ({ ...p, eyeColor: ec.hex }))}
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: '50%',
                          background: ec.hex,
                          border: cfg.eyeColor === ec.hex ? '3px solid #f5c542' : '2px solid rgba(255,255,255,0.22)',
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div className="cq-grid-2" style={{ gap: 10 }}>
                  <div>
                    <label className="cq-label">Eyebrows</label>
                    <select
                      className="cq-select"
                      value={cfg.eyebrowStyle}
                      onChange={(e) => setCfg((p) => ({ ...p, eyebrowStyle: e.target.value }))}
                    >
                      {EYEBROW_STYLES.filter((b) => b.priceCoins === 0 || ownedItems.has(`brow_${b.id}`)).map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="cq-label">Facial Hair</label>
                    <select
                      className="cq-select"
                      value={cfg.facialHair}
                      onChange={(e) => setCfg((p) => ({ ...p, facialHair: e.target.value }))}
                    >
                      {FACIAL_HAIR_STYLES.filter((f) => f.priceCoins === 0 || ownedItems.has(`facial_${f.id}`)).map((f) => (
                        <option key={f.id} value={f.id}>{f.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: 360 HAIRSTYLES (ALL GENDER-UNLOCKED + CUSTOM COLOR/HIGHLIGHTS/LENGTH/TEXTURE) */}
            {studioTab === 'hair' && (
              <>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(['all', 'male', 'female'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={`cq-chip ${hairFilterGender === g ? 'active' : ''}`}
                      onClick={() => {
                        setHairFilterGender(g);
                        setHairFamilyFilter('All');
                      }}
                    >
                      {g === 'all' ? 'All Styles (Unisex)' : g === 'male' ? 'Barbershop Cuts' : 'Salon Styles'}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  <div style={{ position: 'relative', flex: 1 }}>
                    <input
                      className="cq-input"
                      placeholder="Search dreads, twists, box braids, lace-front, afro..."
                      value={hairSearch}
                      onChange={(e) => setHairSearch(e.target.value)}
                      style={{ paddingLeft: 32 }}
                    />
                    <Search size={14} color="#94a3b8" style={{ position: 'absolute', left: 10, top: 13 }} />
                  </div>
                  <select className="cq-select" style={{ width: 155 }} value={hairFamilyFilter} onChange={(e) => setHairFamilyFilter(e.target.value)}>
                    {hairFamilies.map((fam) => (
                      <option key={fam} value={fam}>{fam}</option>
                    ))}
                  </select>
                </div>

                {/* Live Hair Color, Highlights, Length & Texture Controls */}
                <div style={{ padding: 10, borderRadius: 12, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <span style={{ fontSize: '0.75rem', fontWeight: 700 }}>Base Color</span>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      {HAIR_COLOR_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setCfg((p) => ({ ...p, hairColorOverride: hex }))}
                          style={{
                            width: 20,
                            height: 20,
                            borderRadius: '50%',
                            background: hex,
                            border: cfg.hairColorOverride === hex ? '2px solid #00e5ff' : '1px solid rgba(255,255,255,0.25)',
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <span style={{ fontSize: '0.75rem', fontWeight: 700 }}>Highlights</span>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      {HAIR_COLOR_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setCfg((p) => ({ ...p, hairHighlightOverride: hex }))}
                          style={{
                            width: 20,
                            height: 20,
                            borderRadius: '50%',
                            background: hex,
                            border: cfg.hairHighlightOverride === hex ? '2px solid #f5c542' : '1px solid rgba(255,255,255,0.25)',
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="cq-grid-2" style={{ gap: 8 }}>
                    <select
                      className="cq-select"
                      value={cfg.hairLengthOverride}
                      onChange={(e) => setCfg((p) => ({ ...p, hairLengthOverride: e.target.value as HairLengthId }))}
                    >
                      <option value="short">Length: Short</option>
                      <option value="medium">Length: Medium</option>
                      <option value="long">Length: Long</option>
                      <option value="xl">Length: Extra Long</option>
                    </select>
                    <select
                      className="cq-select"
                      value={cfg.hairTextureOverride}
                      onChange={(e) => setCfg((p) => ({ ...p, hairTextureOverride: e.target.value as HairTextureId }))}
                    >
                      <option value="coily">Texture: Coily</option>
                      <option value="kinky">Texture: Kinky</option>
                      <option value="curly">Texture: Curly</option>
                      <option value="wavy">Texture: Wavy</option>
                      <option value="silky">Texture: Silky Gloss</option>
                      <option value="matte">Texture: Natural Matte</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
                  {visibleHair.map((h) => {
                    const active = cfg.hairId === h.id;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() =>
                          setCfg((p) => ({
                            ...p,
                            hairId: h.id,
                            hairColorOverride: h.baseColor,
                            hairHighlightOverride: h.highlightColor,
                            hairLengthOverride: h.length,
                            hairTextureOverride: h.texture,
                          }))
                        }
                        style={{
                          padding: 10,
                          borderRadius: 11,
                          textAlign: 'left',
                          background: active ? 'rgba(168,85,247,0.25)' : 'rgba(255,255,255,0.03)',
                          border: active ? '1px solid #a855f7' : '1px solid rgba(255,255,255,0.08)',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                          <span style={{ fontSize: '0.68rem', color: 'var(--blue-400)', fontWeight: 700 }}>{h.styleFamily}</span>
                          <span style={{ width: 14, height: 14, borderRadius: '50%', background: `linear-gradient(135deg, ${h.baseColor} 50%, ${h.highlightColor} 50%)` }} />
                        </div>
                        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#fff' }}>{h.name}</div>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* TAB 3: TATTOOS, MAKEUP & PIERCINGS */}
            {studioTab === 'glam' && (
              <>
                <div>
                  <label className="cq-label">Tattoos (More Available at Ink &amp; Steel Tattoo Shop)</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(148px, 1fr))', gap: 8 }}>
                    {TATTOO_STYLES.filter((t) => t.priceCoins === 0 || ownedItems.has(`tattoo_${t.id}`)).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={cfg.tattooId === t.id ? 'btn-glow' : 'btn-ghost'}
                        style={{ padding: '8px 10px', fontSize: '0.78rem', justifyContent: 'flex-start' }}
                        onClick={() => setCfg((p) => ({ ...p, tattooId: t.id }))}
                      >
                        {t.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="cq-label">Makeup (More Available at Glow Beauty Studio)</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(148px, 1fr))', gap: 8 }}>
                    {MAKEUP_STYLES.filter((m) => m.priceCoins === 0 || ownedItems.has(`makeup_${m.id}`)).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={cfg.makeupId === m.id ? 'btn-glow' : 'btn-ghost'}
                        style={{ padding: '8px 10px', fontSize: '0.78rem', justifyContent: 'flex-start' }}
                        onClick={() => setCfg((p) => ({ ...p, makeupId: m.id }))}
                      >
                        {m.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="cq-label">3D Piercings</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(148px, 1fr))', gap: 8 }}>
                    {PIERCING_STYLES.filter((pr) => pr.priceCoins === 0 || ownedItems.has(`piercing_${pr.id}`)).map((pr) => (
                      <button
                        key={pr.id}
                        type="button"
                        className={cfg.piercingId === pr.id ? 'btn-glow' : 'btn-ghost'}
                        style={{ padding: '8px 10px', fontSize: '0.78rem', justifyContent: 'flex-start' }}
                        onClick={() => setCfg((p) => ({ ...p, piercingId: pr.id }))}
                      >
                        {pr.name}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* TAB 4: STARTER WARDROBE + CUSTOM COLORS */}
            {studioTab === 'outfit' && (
              <>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(
                    [
                      ['top', 'Tops'],
                      ['outerwear', 'Jackets'],
                      ['bottom', 'Bottoms'],
                      ['full_outfit', 'Full Fits'],
                      ['footwear', 'Shoes'],
                      ['chain', 'Chains'],
                      ['watch', 'Watches'],
                      ['eyewear', 'Shades'],
                      ['hat', 'Hats'],
                      ['bag', 'Bags'],
                    ] as [ClothingSlot, string][]
                  ).map(([slot, label]) => (
                    <button
                      key={slot}
                      type="button"
                      className={`cq-chip ${outfitSlot === slot ? 'active' : ''}`}
                      onClick={() => setOutfitSlot(slot)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    className="cq-input"
                    style={{ flex: 1, minWidth: 160 }}
                    placeholder="Search free starter clothes & brands..."
                    value={outfitSearch}
                    onChange={(e) => setOutfitSearch(e.target.value)}
                  />
                  {outfitSlot !== 'top' && outfitSlot !== 'bottom' && outfitSlot !== 'footwear' && (
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ fontSize: '0.76rem', padding: '7px 10px' }}
                      onClick={() =>
                        setCfg((p) => ({
                          ...p,
                          equipped: { ...p.equipped, [outfitSlot]: '' },
                        }))
                      }
                    >
                      Unequip Slot
                    </button>
                  )}
                </div>

                {/* Custom Color Tint for Selected Slot */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', fontWeight: 700 }}>Custom Color:</span>
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ padding: '2px 7px', fontSize: '0.7rem' }}
                    onClick={() =>
                      setCfg((p) => {
                        const next = { ...p.customColors };
                        delete next[outfitSlot];
                        return { ...p, customColors: next };
                      })
                    }
                  >
                    Original
                  </button>
                  {CLOTHING_COLOR_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() =>
                        setCfg((p) => ({
                          ...p,
                          customColors: { ...p.customColors, [outfitSlot]: hex },
                        }))
                      }
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        background: hex,
                        border: cfg.customColors[outfitSlot] === hex ? '2px solid #00e5ff' : '1px solid rgba(255,255,255,0.25)',
                      }}
                    />
                  ))}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(156px, 1fr))', gap: 8 }}>
                  {visibleClothing.map((item) => {
                    const equipped = cfg.equipped[outfitSlot] === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          setCfg((p) => ({
                            ...p,
                            equipped: {
                              ...p.equipped,
                              ...(outfitSlot === 'full_outfit' ? {} : { full_outfit: '' }),
                              [outfitSlot]: item.id,
                            },
                          }))
                        }
                        style={{
                          padding: 10,
                          borderRadius: 11,
                          textAlign: 'left',
                          background: equipped ? 'rgba(0,229,255,0.16)' : 'rgba(255,255,255,0.03)',
                          border: equipped ? '1px solid #00e5ff' : '1px solid rgba(255,255,255,0.08)',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                          <span style={{ fontSize: '0.66rem', color: 'var(--gold-400)', fontWeight: 800 }}>{item.brand}</span>
                          <span style={{ width: 14, height: 14, borderRadius: 4, background: item.primaryColor, border: `2px solid ${item.accentColor}` }} />
                        </div>
                        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#fff' }}>{item.name}</div>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
