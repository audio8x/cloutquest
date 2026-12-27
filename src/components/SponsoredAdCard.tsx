import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, EyeOff, Flag, Megaphone, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
import { AdSettings, BusinessCampaign } from '../types';
import { recordAdTelemetry, recordCampaignMetric } from '../supabase';
import { ConsentChoice, ensureAdSenseLoaded } from '../utils/adNetwork';

interface SponsoredAdCardProps {
  variant: 'feed_reel' | 'video_interstitial' | 'sidebar';
  adSettings: AdSettings;
  consent: ConsentChoice;
  campaign?: BusinessCampaign | null;
  slotKey: string;
  onHideAd: (adKey: string) => void;
  onReportAd: (adKey: string, label: string) => void;
  onOpenPrivacy: () => void;
  onOpenBusinessPortal: () => void;
}

export const SponsoredAdCard: React.FC<SponsoredAdCardProps> = ({
  variant,
  adSettings,
  consent,
  campaign,
  slotKey,
  onHideAd,
  onReportAd,
  onOpenPrivacy,
  onOpenBusinessPortal,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const insRef = useRef<HTMLModElement | null>(null);
  const impressionLoggedRef = useRef(false);
  const adsensePushedRef = useRef(false);

  const [inView, setInView] = useState(false);
  const [adMuted, setAdMuted] = useState(true);
  const [adsenseFilled, setAdsenseFilled] = useState<'pending' | 'filled' | 'unfilled'>('pending');

  const placement: 'feed' | 'video_interstitial' | 'sidebar' =
    variant === 'video_interstitial' ? 'video_interstitial' : variant === 'sidebar' ? 'sidebar' : 'feed';

  const adsenseSlotId =
    placement === 'video_interstitial'
      ? adSettings.adsenseVideoSlot
      : placement === 'sidebar'
      ? adSettings.adsenseSidebarSlot
      : adSettings.adsenseFeedSlot;

  const hasLiveAdSense =
    !campaign &&
    Boolean(adSettings.adsensePublisherId && /^ca-pub-\d{10,20}$/i.test(adSettings.adsensePublisherId)) &&
    Boolean(adsenseSlotId);

  // Track >=50% visibility lazily so ads never compete with active video preloading
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
            setInView(true);
          }
        }
      },
      { threshold: [0.5] }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Log real request + impression telemetry once when visible
  useEffect(() => {
    if (!inView || impressionLoggedRef.current) return;
    impressionLoggedRef.current = true;

    if (campaign) {
      void recordAdTelemetry('business_sponsored', placement, 'request');
      void recordAdTelemetry('business_sponsored', placement, 'impression');
      void recordCampaignMetric(campaign.id, 'impression');
      return;
    }

    if (hasLiveAdSense) {
      const ready = ensureAdSenseLoaded(adSettings, consent);
      void recordAdTelemetry('adsense', placement, 'request');
      if (ready && !adsensePushedRef.current && insRef.current) {
        adsensePushedRef.current = true;
        try {
          const win = window as unknown as { adsbygoogle?: unknown[] };
          win.adsbygoogle = win.adsbygoogle || [];
          win.adsbygoogle.push({});
          // Observe Google's data-ad-status attribute to compute genuine fill rate!
          window.setTimeout(() => {
            const status = insRef.current?.getAttribute('data-ad-status');
            if (status === 'unfilled') {
              setAdsenseFilled('unfilled');
            } else {
              setAdsenseFilled('filled');
              void recordAdTelemetry('adsense', placement, 'impression');
            }
          }, 2200);
        } catch {
          setAdsenseFilled('unfilled');
        }
      }
      return;
    }

    // Test Mode placeholder (never counted as paid revenue)
    void recordAdTelemetry('test', placement, 'request');
    void recordAdTelemetry('test', placement, 'impression');
  }, [inView, campaign, hasLiveAdSense, adSettings, consent, placement]);

  const handleCampaignClick = () => {
    if (!campaign) return;
    void recordCampaignMetric(campaign.id, 'click');
    void recordAdTelemetry('business_sponsored', placement, 'click');
  };

  // Sidebar compact layout
  if (variant === 'sidebar') {
    return (
      <div
        ref={cardRef}
        className="cq-card"
        data-ad-slot={slotKey}
        style={{
          borderColor: 'rgba(245, 197, 66, 0.38)',
          background: 'linear-gradient(155deg, rgba(24, 18, 42, 0.94), rgba(10, 10, 18, 0.96))',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="cq-pill gold">Sponsored</span>
            {adSettings.testMode && !campaign && (
              <span className="cq-pill muted" style={{ fontSize: '0.64rem' }}>Test Ad</span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: '4px 6px' }}
              title="Ad privacy choices"
              aria-label="Ad privacy choices"
              onClick={onOpenPrivacy}
            >
              <ShieldCheck size={12} />
            </button>
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: '4px 6px' }}
              title="Hide this ad"
              aria-label="Hide this ad"
              onClick={() => onHideAd(campaign?.id || slotKey)}
            >
              <EyeOff size={12} />
            </button>
          </div>
        </div>

        {campaign ? (
          <>
            {campaign.mediaType === 'video' ? (
              <video
                src={campaign.mediaUrl}
                muted
                loop
                playsInline
                autoPlay={inView}
                preload="none"
                style={{ width: '100%', maxHeight: 190, borderRadius: 10, objectFit: 'cover', marginBottom: 10, background: '#05050b' }}
              />
            ) : (
              <img
                src={campaign.mediaUrl}
                alt={campaign.headline}
                loading="lazy"
                style={{ width: '100%', maxHeight: 190, borderRadius: 10, objectFit: 'cover', marginBottom: 10 }}
              />
            )}
            <div style={{ fontSize: '0.74rem', color: 'var(--gold-400)', fontWeight: 700, marginBottom: 3 }}>
              {campaign.businessName}
            </div>
            <h4 style={{ fontFamily: 'var(--font-display)', fontSize: '1rem', marginBottom: 5 }}>{campaign.headline}</h4>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: 10 }}>{campaign.body}</p>
            <a
              href={campaign.targetUrl}
              target="_blank"
              rel="noopener noreferrer sponsored"
              className="btn-gold"
              style={{ width: '100%' }}
              onClick={handleCampaignClick}
            >
              {campaign.ctaText} <ExternalLink size={14} />
            </a>
          </>
        ) : hasLiveAdSense ? (
          <div style={{ minHeight: 160 }}>
            <ins
              ref={insRef}
              className="adsbygoogle"
              style={{ display: 'block', minHeight: 150 }}
              data-ad-client={adSettings.adsensePublisherId}
              data-ad-slot={adsenseSlotId}
              data-ad-format="auto"
              data-full-width-responsive="true"
              data-adtest={adSettings.testMode ? 'on' : undefined}
            />
            {adsenseFilled === 'unfilled' && (
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', paddingTop: 6 }}>
                AdSense slot ready — awaiting Google ad fill.
              </div>
            )}
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <Megaphone size={16} color="#f5c542" />
              <strong style={{ fontSize: '0.92rem' }}>Promote Your Brand on CloutQuest</strong>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.48, marginBottom: 10 }}>
              Test Ad placement keeping CloutQuest 100% free for every creator. Launch a photo or short-video campaign with transparent daily pricing.
            </p>
            <button type="button" className="btn-gold" style={{ width: '100%' }} onClick={onOpenBusinessPortal}>
              Launch Business Campaign
            </button>
          </div>
        )}
      </div>
    );
  }

  // Full native-style vertical feed / short-video interstitial card
  return (
    <article
      ref={cardRef}
      data-ad-slot={slotKey}
      className="cq-reel-card cq-sponsored-reel"
      aria-label="Sponsored Advertisement"
    >
      {/* Background media for Business Sponsored Campaign */}
      {campaign ? (
        campaign.mediaType === 'video' ? (
          <div style={{ position: 'relative', width: '100%', height: '100%', background: '#05050b' }}>
            <video
              src={campaign.mediaUrl}
              muted={adMuted}
              loop
              playsInline
              autoPlay={inView}
              preload="none"
              className="cq-reel-img"
            />
            <button
              type="button"
              onClick={() => setAdMuted((m) => !m)}
              aria-label={adMuted ? 'Unmute sponsored video' : 'Mute sponsored video'}
              style={{
                position: 'absolute',
                bottom: 20,
                right: 16,
                zIndex: 8,
                width: 40,
                height: 40,
                borderRadius: '50%',
                background: 'rgba(6,6,14,0.78)',
                border: '1px solid rgba(255,255,255,0.2)',
                display: 'grid',
                placeItems: 'center',
                color: '#fff',
              }}
            >
              {adMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
          </div>
        ) : (
          <img
            src={campaign.mediaUrl}
            alt={campaign.headline}
            loading="lazy"
            decoding="async"
            className="cq-reel-img"
          />
        )
      ) : (
        <div
          style={{
            width: '100%',
            height: '100%',
            background:
              'radial-gradient(circle at 20% 20%, rgba(168,85,247,0.28), transparent 48%), radial-gradient(circle at 80% 78%, rgba(0,229,255,0.22), transparent 50%), linear-gradient(160deg, #0b0b18, #07070f)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '74px 22px 110px',
            textAlign: 'center',
          }}
        >
          {hasLiveAdSense ? (
            <div style={{ width: '100%', maxWidth: 380, minHeight: 280, borderRadius: 16, padding: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(245,197,66,0.35)' }}>
              <ins
                ref={insRef}
                className="adsbygoogle"
                style={{ display: 'block', minHeight: 250 }}
                data-ad-client={adSettings.adsensePublisherId}
                data-ad-slot={adsenseSlotId}
                data-ad-format="fluid"
                data-full-width-responsive="true"
                data-adtest={adSettings.testMode ? 'on' : undefined}
              />
              {adsenseFilled === 'unfilled' && (
                <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: 10 }}>
                  Google AdSense unit connected — showing fallback while Google evaluates ad fill.
                </p>
              )}
            </div>
          ) : (
            <div
              style={{
                maxWidth: 380,
                padding: 24,
                borderRadius: 18,
                background: 'rgba(13, 13, 28, 0.88)',
                border: '1px solid rgba(245, 197, 66, 0.45)',
                boxShadow: '0 0 32px rgba(168, 85, 247, 0.25)',
              }}
            >
              <div style={{ display: 'inline-flex', padding: 12, borderRadius: 14, background: 'rgba(245,197,66,0.14)', marginBottom: 12 }}>
                <Megaphone size={26} color="#f5c542" />
              </div>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem', marginBottom: 8 }}>
                {variant === 'video_interstitial' ? 'Sponsored Short-Video Slot' : 'Native Sponsored Placement'}
              </h3>
              <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.55, marginBottom: 16 }}>
                Test Ad Mode is active until Google AdSense / AdMob accounts are approved. Ads keep CloutQuest 100% free — unlimited uploads, free messaging, and zero paywalls.
              </p>
              <button type="button" className="btn-gold" style={{ width: '100%' }} onClick={onOpenBusinessPortal}>
                Advertise Your Business Here
              </button>
            </div>
          )}
        </div>
      )}

      <div className="cq-reel-gradient" />

      {/* Top Sponsored Label + Ad Safety Controls */}
      <div className="cq-reel-top" style={{ zIndex: 12 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="cq-pill gold">Sponsored</span>
          {adSettings.testMode && !campaign && (
            <span className="cq-pill muted" style={{ background: 'rgba(6,6,14,0.82)' }}>
              Test Ad
            </span>
          )}
          <span className="cq-pill blue" style={{ background: 'rgba(6,6,14,0.78)' }}>
            {campaign ? campaign.businessName : hasLiveAdSense ? 'Google AdSense' : 'CloutQuest Ads'}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '6px 9px', fontSize: '0.72rem', background: 'rgba(6,6,14,0.78)' }}
            onClick={onOpenPrivacy}
            title="Ad privacy choices"
          >
            <ShieldCheck size={13} /> Privacy
          </button>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '6px 9px', fontSize: '0.72rem', background: 'rgba(6,6,14,0.78)' }}
            onClick={() => onHideAd(campaign?.id || slotKey)}
            title="Hide this ad"
          >
            <EyeOff size={13} /> Hide
          </button>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '6px 9px', fontSize: '0.72rem', background: 'rgba(6,6,14,0.78)' }}
            onClick={() => onReportAd(campaign?.id || slotKey, campaign?.businessName || 'Sponsored Ad')}
            title="Report ad"
          >
            <Flag size={13} />
          </button>
        </div>
      </div>

      {/* Bottom Copy & CTA for Business Campaign (or swipe hint for AdSense/Test) */}
      <div className="cq-reel-bottom" style={{ zIndex: 6, right: 16 }}>
        {campaign ? (
          <>
            <div style={{ fontWeight: 800, fontSize: '1.05rem', color: '#fff' }}>{campaign.headline}</div>
            <p style={{ fontSize: '0.88rem', lineHeight: 1.45, color: '#eef2ff' }}>{campaign.body}</p>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 4 }}>
              <a
                href={campaign.targetUrl}
                target="_blank"
                rel="noopener noreferrer sponsored"
                className="btn-gold"
                style={{ flex: 1 }}
                onClick={handleCampaignClick}
              >
                {campaign.ctaText} <ExternalLink size={15} />
              </a>
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            <span>Swipe up anytime to continue watching creator drops</span>
            <button type="button" style={{ color: 'var(--gold-400)', fontWeight: 700 }} onClick={onOpenBusinessPortal}>
              Sponsor a Slot →
            </button>
          </div>
        )}
      </div>
    </article>
  );
};
