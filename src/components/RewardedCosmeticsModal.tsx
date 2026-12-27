import React, { useState } from 'react';
import { Sparkles, Check, X } from 'lucide-react';
import { UserCosmetics } from '../types';
import { COSMETIC_CATALOG, CosmeticItemDef } from '../utils/adNetwork';

interface RewardedCosmeticsModalProps {
  cosmetics: UserCosmetics;
  onUnlockAndEquip: (item: CosmeticItemDef) => Promise<void>;
  onEquipExisting: (item: CosmeticItemDef) => Promise<void>;
  onClose: () => void;
}

export const RewardedCosmeticsModal: React.FC<RewardedCosmeticsModalProps> = ({
  cosmetics,
  onUnlockAndEquip,
  onEquipExisting,
  onClose,
}) => {
  const [savingId, setSavingId] = useState<string | null>(null);

  const isEquipped = (item: CosmeticItemDef) => {
    if (item.slot === 'frame') return cosmetics.equippedFrame === item.id;
    if (item.slot === 'badge') return cosmetics.equippedBadge === item.id;
    return cosmetics.equippedAura === item.id;
  };

  return (
    <div className="cq-modal-backdrop" onClick={onClose}>
      <div className="cq-modal" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.28rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={19} color="#f5c542" /> Free Cosmetic Vault
            </h2>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 2 }}>
              Customize your profile with animated avatar frames, badges &amp; profile auras — 100% free and ad-free.
            </p>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close cosmetic vault">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))', gap: 10, maxHeight: '60vh', overflowY: 'auto' }}>
          {COSMETIC_CATALOG.map((item) => {
            const unlocked = cosmetics.unlockedItems.includes(item.id);
            const equipped = isEquipped(item);
            return (
              <div
                key={item.id}
                style={{
                  padding: 13,
                  borderRadius: 13,
                  background: equipped ? 'rgba(245, 197, 66, 0.14)' : 'rgba(255,255,255,0.03)',
                  border: equipped
                    ? '1px solid rgba(245, 197, 66, 0.55)'
                    : unlocked
                    ? '1px solid rgba(0, 229, 255, 0.35)'
                    : '1px solid rgba(255,255,255,0.08)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className={`cq-pill ${item.tier}`} style={{ fontSize: '0.66rem' }}>{item.slot.toUpperCase()}</span>
                  <span
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: '50%',
                      background: item.previewColor,
                      boxShadow: `0 0 12px ${item.previewColor}`,
                    }}
                  />
                </div>
                <div style={{ fontWeight: 800, fontSize: '0.92rem' }}>{item.name}</div>
                <p style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', lineHeight: 1.4, flex: 1 }}>
                  {item.description}
                </p>
                <button
                  type="button"
                  className={equipped ? 'btn-gold' : 'btn-glow'}
                  style={{ width: '100%', padding: '7px 10px', fontSize: '0.78rem' }}
                  disabled={savingId === item.id}
                  onClick={async () => {
                    setSavingId(item.id);
                    try {
                      if (unlocked) {
                        await onEquipExisting(item);
                      } else {
                        await onUnlockAndEquip(item);
                      }
                    } finally {
                      setSavingId(null);
                    }
                  }}
                >
                  <Check size={14} />{' '}
                  {savingId === item.id
                    ? 'Saving...'
                    : equipped
                    ? 'Equipped (Tap to Remove)'
                    : 'Equip Free Cosmetic'}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
