import React, { useEffect, useMemo, useState } from 'react';
import {
  Megaphone,
  Upload,
  CreditCard,
  CheckCircle2,
  Clock,
  ShieldCheck,
  Film,
  Camera,
  ExternalLink,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import { AdSettings, BusinessCampaign } from '../types';
import {
  deleteBusinessCampaign,
  fetchAllBusinessCampaigns,
  submitBusinessCampaign,
  uploadBusinessCampaignMedia,
} from '../supabase';
import { apiRequest } from '../utils/api';
import { formatUsdFromCents } from '../utils/adNetwork';

interface BusinessAdPortalViewProps {
  currentUserId?: string;
  currentEmail?: string;
  adSettings: AdSettings;
  onSignIn: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
  onCampaignsChanged: () => void;
}

export const BusinessAdPortalView: React.FC<BusinessAdPortalViewProps> = ({
  currentUserId,
  currentEmail,
  adSettings,
  onSignIn,
  onNotify,
  onCampaignsChanged,
}) => {
  const [stripeConfigured, setStripeConfigured] = useState(false);
  const [myCampaigns, setMyCampaigns] = useState<BusinessCampaign[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  const [businessName, setBusinessName] = useState('');
  const [contactEmail, setContactEmail] = useState(currentEmail || '');
  const [headline, setHeadline] = useState('');
  const [body, setBody] = useState('');
  const [ctaText, setCtaText] = useState('Visit Website');
  const [targetUrl, setTargetUrl] = useState('https://');
  const [placement, setPlacement] = useState<'feed' | 'video_interstitial' | 'sidebar'>('feed');
  const [mediaType, setMediaType] = useState<'photo' | 'video'>('photo');
  const [durationDays, setDurationDays] = useState<number>(
    Math.max(adSettings.campaignMinDays, Math.min(7, adSettings.campaignMaxDays))
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [brandSafetyAgreed, setBrandSafetyAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (currentEmail && !contactEmail) setContactEmail(currentEmail);
  }, [currentEmail]);

  useEffect(() => {
    setDurationDays((prev) =>
      Math.min(adSettings.campaignMaxDays, Math.max(adSettings.campaignMinDays, prev))
    );
  }, [adSettings.campaignMinDays, adSettings.campaignMaxDays]);

  useEffect(() => {
    fetch('/api/business-ads/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.stripeConfigured === 'boolean') {
          setStripeConfigured(d.stripeConfigured);
        }
      })
      .catch(() => {});
  }, []);

  const loadMine = async () => {
    if (!currentUserId) return;
    setLoadingList(true);
    try {
      const list = await fetchAllBusinessCampaigns(currentUserId, false);
      setMyCampaigns(list);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    void loadMine();
  }, [currentUserId]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const placementMultiplier = placement === 'video_interstitial' ? 1.25 : placement === 'sidebar' ? 0.75 : 1;
  const totalPriceCents = useMemo(() => {
    return Math.round(adSettings.campaignDailyPriceCents * durationDays * placementMultiplier);
  }, [adSettings.campaignDailyPriceCents, durationDays, placementMultiplier]);

  const handleFileChange = (file?: File) => {
    if (!file) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const isVid = file.type.startsWith('video/') || /\.(mp4|mov)$/i.test(file.name);
    setMediaType(isVid ? 'video' : 'photo');
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleSubmitCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId) {
      onSignIn();
      return;
    }
    if (!selectedFile) {
      onNotify('Please upload a sponsored photo or short video creative first.', true);
      return;
    }
    if (!/^https?:\/\//i.test(targetUrl.trim())) {
      onNotify('Destination URL must start with https:// or http://', true);
      return;
    }
    if (!brandSafetyAgreed) {
      onNotify('Please confirm your ad complies with CloutQuest brand-safety rules.', true);
      return;
    }

    setSubmitting(true);
    try {
      // 1. Upload creative directly to Supabase Storage
      const { mediaUrl, storagePath } = await uploadBusinessCampaignMedia(selectedFile, mediaType);

      // 2. Save campaign record in Supabase (pending owner review)
      const created = await submitBusinessCampaign({
        businessName,
        contactEmail,
        headline,
        body,
        ctaText,
        targetUrl,
        mediaType,
        mediaUrl,
        storagePath,
        placement,
        durationDays,
        priceCents: totalPriceCents,
        paymentStatus: stripeConfigured ? 'unpaid' : 'test_checkout',
      });

      // 3. If Stripe is live on backend, create a real Stripe Checkout Session and redirect!
      if (stripeConfigured) {
        const checkout = await apiRequest<{ checkoutUrl?: string; testMode?: boolean; message?: string }>(
          '/api/business-ads/checkout',
          {
            method: 'POST',
            body: {
              campaignId: created.id,
              businessName: created.businessName,
              headline: created.headline,
              placement: created.placement,
              durationDays: created.durationDays,
              priceCents: created.priceCents,
              contactEmail: created.contactEmail,
            },
          }
        );
        if (checkout.checkoutUrl) {
          window.location.href = checkout.checkoutUrl;
          return;
        }
      }

      onNotify(
        'Campaign submitted to the Owner Review Queue (Test Checkout Mode — $0.00 billed until Stripe is connected).'
      );
      setBusinessName('');
      setHeadline('');
      setBody('');
      setTargetUrl('https://');
      setSelectedFile(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl('');
      setBrandSafetyAgreed(false);
      await loadMine();
      onCampaignsChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to submit business campaign.', true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section aria-label="Business Advertising Portal">
      <div className="cq-page-header">
        <div>
          <span className="cq-pill gold" style={{ marginBottom: 8 }}>
            <Megaphone size={12} /> Self-Serve Sponsor Portal
          </span>
          <h1 className="cq-h1">Advertise on CloutQuest</h1>
          <p className="cq-subtitle">
            Promote your brand with native sponsored photos and short videos. Every campaign is reviewed by the CloutQuest owner for brand safety before going live.
          </p>
        </div>
        <div className="cq-pill blue">
          <CreditCard size={13} />
          {stripeConfigured ? 'Stripe Checkout Live' : 'Stripe Checkout Ready (Test Mode)'}
        </div>
      </div>

      <div className="cq-grid-2" style={{ alignItems: 'start' }}>
        {/* Left: Campaign Submission Form */}
        <form onSubmit={handleSubmitCampaign} className="cq-card">
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.18rem', marginBottom: 14 }}>
            Create Sponsored Campaign
          </h2>

          {!stripeConfigured && (
            <div
              style={{
                padding: 12,
                borderRadius: 12,
                background: 'rgba(245, 197, 66, 0.1)',
                border: '1px solid rgba(245, 197, 66, 0.35)',
                fontSize: '0.8rem',
                color: '#fef3c7',
                marginBottom: 14,
                display: 'flex',
                gap: 8,
                alignItems: 'flex-start',
              }}
            >
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                <strong>Test Mode Active:</strong> Stripe live payment keys are not connected yet. You can submit sponsored creatives for owner review at $0.00 test checkout; live Stripe Checkout activates automatically once keys are configured.
              </span>
            </div>
          )}

          <div className="cq-grid-2" style={{ gap: 12 }}>
            <div className="cq-field">
              <label className="cq-label">Business / Brand Name</label>
              <input
                className="cq-input"
                required
                minLength={2}
                maxLength={80}
                placeholder="e.g. Neon Beats Studio"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
              />
            </div>
            <div className="cq-field">
              <label className="cq-label">Business Contact Email</label>
              <input
                className="cq-input"
                type="email"
                required
                maxLength={120}
                placeholder="marketing@brand.com"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
              />
            </div>
          </div>

          <div className="cq-field">
            <label className="cq-label">Sponsored Headline</label>
            <input
              className="cq-input"
              required
              minLength={3}
              maxLength={90}
              placeholder="Headline shown on your sponsored card"
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
            />
          </div>

          <div className="cq-field">
            <label className="cq-label">Ad Copy</label>
            <textarea
              className="cq-textarea"
              rows={2}
              required
              minLength={6}
              maxLength={220}
              placeholder="Clear, honest offer for CloutQuest creators..."
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>

          <div className="cq-grid-2" style={{ gap: 12 }}>
            <div className="cq-field">
              <label className="cq-label">Call-to-Action Button</label>
              <input
                className="cq-input"
                required
                minLength={2}
                maxLength={30}
                value={ctaText}
                onChange={(e) => setCtaText(e.target.value)}
              />
            </div>
            <div className="cq-field">
              <label className="cq-label">Landing Page URL</label>
              <input
                className="cq-input"
                type="url"
                required
                placeholder="https://yourbrand.com"
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
              />
            </div>
          </div>

          <div className="cq-grid-2" style={{ gap: 12 }}>
            <div className="cq-field">
              <label className="cq-label">Ad Placement</label>
              <select
                className="cq-select"
                value={placement}
                onChange={(e) => setPlacement(e.target.value as 'feed' | 'video_interstitial' | 'sidebar')}
              >
                <option value="feed">In-Feed Native Card (1.0× base rate)</option>
                <option value="video_interstitial">Between Short Videos (1.25× rate)</option>
                <option value="sidebar">Companion Sidebar Card (0.75× rate)</option>
              </select>
            </div>
            <div className="cq-field">
              <label className="cq-label">
                Campaign Duration ({durationDays} days • min {adSettings.campaignMinDays}d / max {adSettings.campaignMaxDays}d)
              </label>
              <input
                type="range"
                min={adSettings.campaignMinDays}
                max={adSettings.campaignMaxDays}
                value={durationDays}
                onChange={(e) => setDurationDays(Number(e.target.value))}
                style={{ width: '100%', accentColor: '#f5c542', marginTop: 8 }}
              />
            </div>
          </div>

          <div className="cq-field">
            <label className="cq-label">Upload Sponsored Photo or Short Video (JPG/PNG/WebP/MP4/MOV, max 49 MB)</label>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <label className="btn-ghost" style={{ cursor: 'pointer' }}>
                <Upload size={15} /> Choose Photo or Video
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
                  style={{ display: 'none' }}
                  onChange={(e) => handleFileChange(e.target.files?.[0])}
                />
              </label>
              {selectedFile && (
                <span className="cq-pill blue">
                  {mediaType === 'video' ? <Film size={12} /> : <Camera size={12} />}
                  {selectedFile.name}
                </span>
              )}
            </div>
          </div>

          {previewUrl && (
            <div style={{ marginBottom: 14, borderRadius: 14, overflow: 'hidden', border: '1px solid rgba(245,197,66,0.4)', background: '#05050b' }}>
              <div style={{ padding: '6px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(245,197,66,0.12)' }}>
                <span className="cq-pill gold">Sponsored Preview</span>
                <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{businessName || 'Your Brand'}</span>
              </div>
              {mediaType === 'video' ? (
                <video src={previewUrl} controls playsInline muted style={{ width: '100%', maxHeight: 260, objectFit: 'cover', display: 'block' }} />
              ) : (
                <img src={previewUrl} alt="Campaign preview" style={{ width: '100%', maxHeight: 260, objectFit: 'cover', display: 'block' }} />
              )}
            </div>
          )}

          {/* Transparent Pricing Box */}
          <div
            style={{
              padding: 14,
              borderRadius: 12,
              background: 'rgba(168,85,247,0.12)',
              border: '1px solid rgba(168,85,247,0.35)',
              marginBottom: 14,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', marginBottom: 4 }}>
              <span style={{ color: 'var(--text-secondary)' }}>Admin Base Daily Rate</span>
              <strong>{formatUsdFromCents(adSettings.campaignDailyPriceCents)} / day</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', marginBottom: 6 }}>
              <span style={{ color: 'var(--text-secondary)' }}>Placement &amp; Duration</span>
              <span>{durationDays} days × {placementMultiplier}×</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.05rem', borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 8 }}>
              <span style={{ fontWeight: 700 }}>Estimated Campaign Total</span>
              <span style={{ color: 'var(--gold-400)', fontWeight: 800 }}>{formatUsdFromCents(totalPriceCents)}</span>
            </div>
          </div>

          <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: 14, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={brandSafetyAgreed}
              onChange={(e) => setBrandSafetyAgreed(e.target.checked)}
              style={{ marginTop: 3 }}
            />
            <span>
              I confirm this advertisement contains no scams, explicit content, hate speech, or misleading claims, and will be clearly labeled <strong>Sponsored</strong> subject to administrator approval.
            </span>
          </label>

          {!currentUserId ? (
            <button type="button" className="btn-glow" style={{ width: '100%' }} onClick={onSignIn}>
              Sign in with Google to Submit Campaign
            </button>
          ) : (
            <button type="submit" className="btn-gold" style={{ width: '100%' }} disabled={submitting}>
              <CreditCard size={16} />
              {submitting
                ? 'Uploading & Submitting...'
                : stripeConfigured
                ? `Continue to Stripe Checkout (${formatUsdFromCents(totalPriceCents)})`
                : `Submit Test Campaign for Owner Review`}
            </button>
          )}
        </form>

        {/* Right: Advertiser Guidelines & My Submitted Campaigns */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="cq-card">
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <ShieldCheck size={18} color="#00e5ff" /> Ad Compliance &amp; Placement Guarantee
            </h2>
            <ul style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', paddingLeft: 18, lineHeight: 1.65 }}>
              <li>All campaigns carry a clear <strong>Sponsored</strong> label matching platform policy.</li>
              <li>Ads appear cleanly between every {adSettings.feedAdInterval} organic posts — never spamming users.</li>
              <li>Owner approves every creative before delivery begins and sets live start/end timestamps.</li>
              <li>Live impression and click counts update automatically as users view your campaign.</li>
            </ul>
          </div>

          <div className="cq-card">
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', marginBottom: 10 }}>
              Your Submitted Campaigns ({myCampaigns.length})
            </h2>
            {!currentUserId ? (
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Sign in with Google to track your submitted business campaigns and real-time impressions.
              </p>
            ) : loadingList ? (
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Loading campaigns...</p>
            ) : myCampaigns.length === 0 ? (
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                You haven&apos;t submitted a business campaign yet.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {myCampaigns.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      background: 'rgba(255,255,255,0.03)',
                      border: '1px solid rgba(255,255,255,0.09)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                      <strong>{c.headline}</strong>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <span className={`cq-pill ${c.approvalStatus === 'approved' ? 'blue' : c.approvalStatus === 'rejected' ? 'muted' : 'gold'}`}>
                          {c.approvalStatus === 'approved' ? <CheckCircle2 size={11} /> : <Clock size={11} />}
                          {c.approvalStatus.replace('_', ' ')}
                        </span>
                        <span className={`cq-pill ${c.paymentStatus === 'paid' ? 'gold' : 'muted'}`}>
                          {c.paymentStatus === 'paid' ? 'Paid (Stripe)' : c.paymentStatus.replace('_', ' ')}
                        </span>
                      </div>
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: 8 }}>
                      {c.businessName} • {c.placement} • {c.durationDays}d • {formatUsdFromCents(c.priceCents)}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem' }}>
                      <span style={{ color: 'var(--blue-400)', fontWeight: 700 }}>
                        {c.impressions.toLocaleString()} impressions • {c.clicks.toLocaleString()} clicks
                      </span>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <a href={c.targetUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          Link <ExternalLink size={11} />
                        </a>
                        {c.approvalStatus !== 'approved' && (
                          <button
                            type="button"
                            className="btn-danger"
                            style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                            onClick={async () => {
                              try {
                                await deleteBusinessCampaign(c);
                                onNotify('Campaign removed.');
                                await loadMine();
                                onCampaignsChanged();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Could not delete campaign.', true);
                              }
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
