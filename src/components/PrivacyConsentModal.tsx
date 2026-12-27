import React from 'react';
import { ShieldCheck, Lock, X, Check } from 'lucide-react';
import { ConsentChoice } from '../utils/adNetwork';

interface PrivacyBannerProps {
  consent: ConsentChoice;
  onChoose: (choice: 'personalized' | 'non_personalized') => void;
  onOpenPolicy: () => void;
}

export const PrivacyConsentBanner: React.FC<PrivacyBannerProps> = ({
  consent,
  onChoose,
  onOpenPolicy,
}) => {
  if (consent !== 'unset') return null;

  return (
    <div
      role="dialog"
      aria-label="Privacy and Advertising Consent"
      style={{
        position: 'fixed',
        left: 16,
        right: 16,
        bottom: 78,
        zIndex: 90,
        maxWidth: 740,
        margin: '0 auto',
        padding: '16px 18px',
        borderRadius: 16,
        background: 'rgba(11, 11, 24, 0.97)',
        border: '1px solid rgba(168, 85, 247, 0.5)',
        boxShadow: '0 14px 40px rgba(0, 0, 0, 0.75)',
        backdropFilter: 'blur(14px)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 800, fontSize: '0.94rem', marginBottom: 4 }}>
            <ShieldCheck size={17} color="#00e5ff" /> CloutQuest is 100% Free — Privacy &amp; Ad Choices
          </div>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            CloutQuest uses clearly labeled ads (Google AdSense, AdMob, and verified business sponsors) to keep video uploads, messaging, challenges, and profiles completely free with zero subscriptions. Choose whether ad networks may show personalized ads or non-personalized ads only.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn-glow" style={{ padding: '8px 14px', fontSize: '0.8rem' }} onClick={() => onChoose('personalized')}>
            <Check size={14} /> Accept Personalized Ads
          </button>
          <button type="button" className="btn-ghost" style={{ padding: '8px 12px', fontSize: '0.8rem' }} onClick={() => onChoose('non_personalized')}>
            Non-Personalized Only
          </button>
          <button type="button" style={{ fontSize: '0.78rem', color: 'var(--blue-400)', fontWeight: 700 }} onClick={onOpenPolicy}>
            Privacy &amp; Ad Safety
          </button>
        </div>
      </div>
    </div>
  );
};

interface PrivacyPolicyModalProps {
  consent: ConsentChoice;
  onChoose: (choice: 'personalized' | 'non_personalized') => void;
  onClose: () => void;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  consent,
  onChoose,
  onClose,
}) => {
  return (
    <div className="cq-modal-backdrop" onClick={onClose}>
      <div className="cq-modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Lock size={18} color="#00e5ff" /> Privacy Policy, Ad Consent &amp; Safety
          </h2>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close privacy modal">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxHeight: '68vh', overflowY: 'auto', fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.58 }}>
          <div style={{ padding: 14, borderRadius: 12, background: 'rgba(0,229,255,0.08)', border: '1px solid rgba(0,229,255,0.3)' }}>
            <div style={{ fontWeight: 800, color: '#fff', marginBottom: 6 }}>
              Your Current Ad Preference:{' '}
              <span style={{ color: 'var(--gold-400)' }}>
                {consent === 'personalized'
                  ? 'Personalized Ads Enabled'
                  : consent === 'non_personalized'
                  ? 'Non-Personalized Ads Only (NPA)'
                  : 'Not Selected Yet'}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              <button
                type="button"
                className={consent === 'personalized' ? 'btn-glow' : 'btn-ghost'}
                style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                onClick={() => onChoose('personalized')}
              >
                Allow Personalized Ads
              </button>
              <button
                type="button"
                className={consent === 'non_personalized' ? 'btn-glow' : 'btn-ghost'}
                style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                onClick={() => onChoose('non_personalized')}
              >
                Use Non-Personalized Ads Only
              </button>
            </div>
          </div>

          <div>
            <h3 style={{ color: '#fff', fontSize: '0.96rem', marginBottom: 4 }}>1. 100% Free User Access &amp; No Cash Value</h3>
            <p>
              All core CloutQuest features — video and photo uploads, challenges, 1v1 battles, squads, direct messaging, following, and profile customization — are free. CloutQuest has no subscriptions, no paywalls, and no paid virtual currencies. XP, badges, and cosmetic profile decorations have zero cash value.
            </p>
          </div>

          <div>
            <h3 style={{ color: '#fff', fontSize: '0.96rem', marginBottom: 4 }}>2. Advertising Networks &amp; Transparency</h3>
            <p>
              CloutQuest partners with Google AdSense (web), Google AdMob (native iOS/Android), and direct business sponsors reviewed by our administrator. Every advertisement is clearly labeled <strong>Sponsored</strong> and spaced between organic posts (every 6–10 items) so ads never disrupt uploads or playback.
            </p>
          </div>

          <div>
            <h3 style={{ color: '#fff', fontSize: '0.96rem', marginBottom: 4 }}>3. Voluntary Rewarded Advertisements</h3>
            <p>
              Users may voluntarily opt in to watch rewarded advertisements to unlock cosmetic profile frames, animated badges, and auras. Watching ads is never required to use any social or game feature, and CloutQuest never incentivizes ad clicks or offers monetary rewards.
            </p>
          </div>

          <div>
            <h3 style={{ color: '#fff', fontSize: '0.96rem', marginBottom: 4 }}>4. Ad Safety &amp; Content Controls</h3>
            <p>
              You can hide or report any sponsored card directly from the ad header. Business campaigns undergo owner review against brand-safety standards prohibiting scams, adult content, hate speech, illegal goods, or misleading claims.
            </p>
          </div>

          <div>
            <h3 style={{ color: '#fff', fontSize: '0.96rem', marginBottom: 4 }}>5. Data We Store &amp; Deletion</h3>
            <p>
              When you sign in with Google, we store your display name, handle, avatar, uploaded media, social connections, and direct messages securely in Google Firebase Auth &amp; Supabase PostgreSQL with Row-Level Security. You may permanently delete any of your uploaded photos or videos at any time via the post three-dot menu.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
