import React, { useEffect, useState } from 'react';
import { Sparkles, Play, Check, X, ShieldCheck, Award } from 'lucide-react';
import { AdSettings, UserCosmetics } from '../types';
import { recordAdTelemetry } from '../supabase';
import {
  ConsentChoice,
  COSMETIC_CATALOG,
  CosmeticItemDef,
  getAdMobPlatform,
  triggerNativeRewardedAd,
} from '../utils/adNetwork';

interface RewardedCosmeticsModalProps {
  adSettings: AdSettings;
  consent: ConsentChoice;
  cosmetics: UserCosmetics;
  onUnlockAndEquip: (item: CosmeticItemDef) => Promise<void>;
  onEquipExisting: (item: CosmeticItemDef) => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const RewardedCosmeticsModal: React.FC<RewardedCosmeticsModalProps> = ({
  adSettings,
  consent,
  cosmetics,
  onUnlockAndEquip,
  onEquipExisting,
  onClose,
  onNotify,
}) => {
  const [watchingItem, setWatchingItem] = useState<CosmeticItemDef | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [savingId, setSavingId] = useState<string | null>(null);

  const platform = getAdMobPlatform();

  useEffect(() => {
    if (!watchingItem || countdown <= 0) return;
    const timer = window.setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [watchingItem, countdown]);

  const startVoluntaryRewardedAd = async (item: CosmeticItemDef) => {
    if (!adSettings.enableRewardedAds) {
      onNotify('Rewarded cosmetic previews are currently paused by the owner.', true);
      return;
    }

    void recordAdTelemetry(platform === 'web' ? (adSettings.testMode ? 'test' : 'rewarded') : 'admob', 'rewarded', 'request');

    try {
      const nativeRes = await triggerNativeRewardedAd(adSettings, consent);
      if (nativeRes.mode === 'native_admob' && nativeRes.rewarded) {
        void recordAdTelemetry('admob', 'rewarded', 'impression');
        setSavingId(item.id);
        await onUnlockAndEquip(item);
        setSavingId(null);
        return;
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Native AdMob rewarded ad could not load right now.', true);
      return;
    }

    // Compliant Web Test Rewarded Preview (5s non-clickable timer — zero click incentives, zero cash value!)
    setWatchingItem(item);
    setCountdown(5);
  };

  const handleClaimCompletedPreview = async () => {
    if (!watchingItem || countdown > 0) return;
    const target = watchingItem;
    setSavingId(target.id);
    try {
      void recordAdTelemetry(adSettings.testMode ? 'test' : 'rewarded', 'rewarded', 'impression');
      await onUnlockAndEquip(target);
      setWatchingItem(null);
    } finally {
      setSavingId(null);
    }
  };

  const isEquipped = (item: CosmeticItemDef) => {
    if (item.slot === 'frame') return cosmetics.equippedFrame === item.id;
    if (item.slot === 'badge') return cosmetics.equippedBadge === item.id;
    return cosmetics.equippedAura === item.id;
  };

  return (
    <div className="cq-modal-backdrop" onClick={onClose}>
      <div className="cq-modal" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.28rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={19} color="#f5c542" /> Voluntary Cosmetic Vault
            </h2>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 2 }}>
              100% optional rewarded ads unlock animated profile frames, badges &amp; auras. Zero paywalls, zero cash value.
            </p>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close cosmetic vault">
            <X size={16} />
          </button>
        </div>

        <div
          style={{
            padding: '10px 12px',
            borderRadius: 11,
            background: 'rgba(0, 229, 255, 0.08)',
            border: '1px solid rgba(0, 229, 255, 0.25)',
            fontSize: '0.78rem',
            color: 'var(--text-secondary)',
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            marginBottom: 14,
          }}
        >
          <ShieldCheck size={16} color="#00e5ff" style={{ flexShrink: 0 }} />
          <span>
            <strong>Policy Compliant:</strong> Watching rewarded ads is always 100% voluntary, never required for any app feature, and never asks you to click an ad.
            {platform === 'web'
              ? adSettings.testMode
                ? ' (Web Test Ad Preview active until Google AdMob/AdSense approval)'
                : ' (Web Rewarded Mode)'
              : ` (Native Google AdMob ${platform.toUpperCase()} Bridge Ready)`}
          </span>
        </div>

        {/* Voluntary Rewarded Preview Player */}
        {watchingItem && (
          <div
            style={{
              padding: 18,
              borderRadius: 14,
              marginBottom: 16,
              background: 'linear-gradient(135deg, rgba(168,85,247,0.22), rgba(10,10,22,0.96))',
              border: '1px solid rgba(245, 197, 66, 0.5)',
              textAlign: 'center',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginBottom: 8 }}>
              <span className="cq-pill gold">Sponsored</span>
              <span className="cq-pill muted">Test Rewarded Ad Preview</span>
            </div>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', marginBottom: 6 }}>
              Unlocking: {watchingItem.name}
            </h3>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: 14 }}>
              Thank you for supporting free CloutQuest servers! No clicks required — simply wait for the preview timer to complete.
            </p>
            {countdown > 0 ? (
              <div className="cq-pill blue" style={{ fontSize: '0.86rem', padding: '7px 14px' }}>
                Reward ready in {countdown}s...
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn-gold"
                  disabled={savingId === watchingItem.id}
                  onClick={handleClaimCompletedPreview}
                >
                  <Award size={15} /> {savingId === watchingItem.id ? 'Unlocking...' : `Claim ${watchingItem.name}`}
                </button>
                <button type="button" className="btn-ghost" onClick={() => setWatchingItem(null)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))', gap: 10, maxHeight: '54vh', overflowY: 'auto' }}>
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
                {unlocked ? (
                  <button
                    type="button"
                    className={equipped ? 'btn-gold' : 'btn-ghost'}
                    style={{ width: '100%', padding: '7px 10px', fontSize: '0.78rem' }}
                    disabled={savingId === item.id}
                    onClick={async () => {
                      setSavingId(item.id);
                      try {
                        await onEquipExisting(item);
                      } finally {
                        setSavingId(null);
                      }
                    }}
                  >
                    <Check size={14} /> {equipped ? 'Equipped (Tap to Remove)' : 'Equip Cosmetic'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-glow"
                    style={{ width: '100%', padding: '7px 10px', fontSize: '0.78rem' }}
                    disabled={Boolean(watchingItem) || !adSettings.enableRewardedAds}
                    onClick={() => startVoluntaryRewardedAd(item)}
                  >
                    <Play size={13} /> Watch Voluntary Ad
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
