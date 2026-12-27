import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldAlert,
  Sparkles,
  Check,
  Trash2,
  Ban,
  UserCheck,
  Megaphone,
  RefreshCw,
  DollarSign,
  Sliders,
  BarChart3,
  Eye,
  Users,
  CheckCircle2,
  PauseCircle,
  XCircle,
  Save,
  Smartphone,
  Globe,
} from 'lucide-react';
import {
  AdPlacement,
  AdSettings,
  AdTelemetryDailyRow,
  BusinessCampaign,
  Challenge,
  DEFAULT_AD_SETTINGS,
  ReportItem,
} from '../types';
import {
  deleteBusinessCampaign,
  fetchAdSettings,
  fetchAdTelemetryDaily,
  fetchAllBusinessCampaigns,
  fetchMonthlyActiveUserCount,
  saveAdSettings,
  updateBusinessCampaignAdmin,
  upsertVerifiedNetworkRevenue,
} from '../supabase';
import { apiRequest } from '../utils/api';
import { formatUsdFromCents, GOOGLE_ADMOB_TEST_UNITS } from '../utils/adNetwork';

interface AdminUserRow {
  uid: string;
  email: string;
  role: 'user' | 'admin' | 'owner';
  suspended: boolean;
  displayName: string;
  handle: string;
  xp: number;
  level: number;
  entriesCount: number;
  createdAt: string;
}

interface AdminOverview {
  stats: {
    totalUsers: number;
    activeChallenges: number;
    pendingSponsored: number;
    totalSubmissions: number;
    totalVotes: number;
    totalBattles: number;
    totalTeams: number;
    openReports: number;
    totalAdClicks: number;
    revenueUsd: number;
    paymentsConfigured: boolean;
  };
  users: AdminUserRow[];
  reports: ReportItem[];
  pendingSponsored: Challenge[];
  ads: AdPlacement[];
}

interface AdminDashboardViewProps {
  onNotify: (msg: string, isError?: boolean) => void;
  onAdConfigUpdated?: (next: AdSettings) => void;
  onCampaignsUpdated?: () => void;
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  onNotify,
  onAdConfigUpdated,
  onCampaignsUpdated,
}) => {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [adSettings, setAdSettings] = useState<AdSettings>(DEFAULT_AD_SETTINGS);
  const [campaigns, setCampaigns] = useState<BusinessCampaign[]>([]);
  const [telemetry, setTelemetry] = useState<AdTelemetryDailyRow[]>([]);
  const [mauCount, setMauCount] = useState<number>(0);
  const [stripeStatus, setStripeStatus] = useState<{ stripeConfigured: boolean; webhookConfigured: boolean }>({
    stripeConfigured: false,
    webhookConfigured: false,
  });

  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [activeSection, setActiveSection] = useState<'revenue' | 'placements' | 'campaigns' | 'moderation'>('revenue');

  // Verified network reporting sync form (never generates fake revenue!)
  const [syncDay, setSyncDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [syncNetwork, setSyncNetwork] = useState<'adsense' | 'admob'>('adsense');
  const [syncPlacement, setSyncPlacement] = useState<'feed' | 'video_interstitial' | 'sidebar' | 'rewarded'>('feed');
  const [syncRevenueUsd, setSyncRevenueUsd] = useState('');
  const [syncSource, setSyncSource] = useState('Google AdSense Console Report');
  const [savingSync, setSavingSync] = useState(false);

  // Legacy quick sponsor card form
  const [adTitle, setAdTitle] = useState('');
  const [adBody, setAdBody] = useState('');
  const [adSponsor, setAdSponsor] = useState('');
  const [adCta, setAdCta] = useState('Visit Partner');
  const [adUrl, setAdUrl] = useState('');
  const [adPlacement, setAdPlacement] = useState<'feed' | 'challenges' | 'sidebar'>('feed');

  const loadOverview = async () => {
    setLoading(true);
    try {
      const [overviewRes, settingsRes, campsRes, telemetryRes, mauRes, stripeRes] = await Promise.all([
        apiRequest<AdminOverview>('/api/admin/overview').catch(() => null),
        fetchAdSettings(),
        fetchAllBusinessCampaigns(undefined, true),
        fetchAdTelemetryDaily(),
        fetchMonthlyActiveUserCount(),
        fetch('/api/business-ads/status')
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);
      if (overviewRes) setData(overviewRes);
      setAdSettings(settingsRes);
      setCampaigns(campsRes);
      setTelemetry(telemetryRes);
      setMauCount(mauRes);
      if (stripeRes) setStripeStatus(stripeRes);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load owner dashboard.', true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  // Compute strictly real, verified revenue & delivery metrics (ZERO fake numbers!)
  const metrics = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const weekAgoMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    const monthAgoMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;

    let dailyNetCents = 0;
    let weeklyNetCents = 0;
    let monthlyNetCents = 0;
    let totalRequests = 0;
    let totalImpressions = 0;
    let totalClicks = 0;

    for (const row of telemetry) {
      totalRequests += row.requests;
      totalImpressions += row.impressions;
      totalClicks += row.clicks;
      const rowMs = new Date(`${row.day}T00:00:00Z`).getTime();
      if (row.day === todayStr) dailyNetCents += row.verifiedRevenueCents;
      if (rowMs >= weekAgoMs) weeklyNetCents += row.verifiedRevenueCents;
      if (rowMs >= monthAgoMs) monthlyNetCents += row.verifiedRevenueCents;
    }

    // Only count campaigns with verified Stripe payment_status === 'paid' as sponsored revenue!
    let paidSponsorTotalCents = 0;
    let paidSponsorDailyCents = 0;
    let paidSponsorWeeklyCents = 0;
    let paidSponsorMonthlyCents = 0;
    let campaignImpressions = 0;
    let pendingCampaigns = 0;

    for (const c of campaigns) {
      campaignImpressions += c.impressions;
      if (c.approvalStatus === 'pending_review') pendingCampaigns += 1;
      if (c.paymentStatus === 'paid') {
        paidSponsorTotalCents += c.priceCents;
        const createdMs = new Date(c.createdAt).getTime();
        if (c.createdAt.slice(0, 10) === todayStr) paidSponsorDailyCents += c.priceCents;
        if (createdMs >= weekAgoMs) paidSponsorWeeklyCents += c.priceCents;
        if (createdMs >= monthAgoMs) paidSponsorMonthlyCents += c.priceCents;
      }
    }

    const fillRatePct = totalRequests > 0 ? Math.min(100, (totalImpressions / totalRequests) * 100) : 0;

    return {
      dailyRevenueCents: dailyNetCents + paidSponsorDailyCents,
      weeklyRevenueCents: weeklyNetCents + paidSponsorWeeklyCents,
      monthlyRevenueCents: monthlyNetCents + paidSponsorMonthlyCents,
      sponsoredRevenueCents: paidSponsorTotalCents,
      totalImpressions: Math.max(totalImpressions, campaignImpressions),
      totalRequests,
      totalClicks,
      fillRatePct,
      pendingCampaigns,
    };
  }, [telemetry, campaigns]);

  const handleSaveAdSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const saved = await saveAdSettings(adSettings);
      setAdSettings(saved);
      onAdConfigUpdated?.(saved);
      onNotify('Ad network settings & placement controls saved!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save ad settings. Run the Supabase SQL setup first.', true);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSyncVerifiedReport = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedUsd = Number(syncRevenueUsd);
    if (!Number.isFinite(parsedUsd) || parsedUsd < 0) {
      onNotify('Enter a valid non-negative USD amount from your verified Google console report.', true);
      return;
    }
    setSavingSync(true);
    try {
      await upsertVerifiedNetworkRevenue({
        day: syncDay,
        network: syncNetwork,
        placement: syncPlacement,
        verifiedRevenueCents: Math.round(parsedUsd * 100),
        reportSource: syncSource || 'Verified Network Console',
      });
      setSyncRevenueUsd('');
      onNotify('Verified advertising network report saved to revenue history.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save verified report.', true);
    } finally {
      setSavingSync(false);
    }
  };

  const handleCampaignDecision = async (c: BusinessCampaign, status: BusinessCampaign['approvalStatus']) => {
    try {
      const now = new Date();
      const ends = new Date(now.getTime() + c.durationDays * 24 * 60 * 60 * 1000);
      await updateBusinessCampaignAdmin(c.id, {
        approvalStatus: status,
        startsAt: status === 'approved' ? now.toISOString() : c.startsAt,
        endsAt: status === 'approved' ? ends.toISOString() : c.endsAt,
      });
      onNotify(`Campaign "${c.headline}" marked as ${status}.`);
      await loadOverview();
      onCampaignsUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update campaign status.', true);
    }
  };

  const handleDeleteCampaign = async (c: BusinessCampaign) => {
    try {
      await deleteBusinessCampaign(c);
      onNotify(`Campaign "${c.headline}" permanently deleted.`);
      await loadOverview();
      onCampaignsUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete campaign.', true);
    }
  };

  const handlePublishLaunchPack = async () => {
    try {
      const res = await apiRequest<{ createdCount: number }>('/api/admin/launch-pack', { method: 'POST' });
      onNotify(
        res.createdCount > 0
          ? `Published ${res.createdCount} official challenges across all 9 categories!`
          : 'Official launch challenges are already live.'
      );
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to publish launch pack.', true);
    }
  };

  const handleModerateReport = async (id: string, action: 'dismiss' | 'remove_content') => {
    try {
      await apiRequest(`/api/admin/reports/${id}`, { method: 'PATCH', body: { action } });
      onNotify(action === 'remove_content' ? 'Content hidden and report resolved.' : 'Report dismissed.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Moderation failed.', true);
    }
  };

  const handleSponsorDecision = async (id: string, status: 'active' | 'closed') => {
    try {
      await apiRequest(`/api/admin/challenges/${id}`, { method: 'PATCH', body: { status } });
      onNotify(status === 'active' ? 'Sponsored challenge approved and published!' : 'Sponsored request closed.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update challenge.', true);
    }
  };

  const handleToggleSuspend = async (u: AdminUserRow) => {
    try {
      await apiRequest(`/api/admin/users/${u.uid}`, { method: 'PATCH', body: { suspended: !u.suspended } });
      onNotify(u.suspended ? `Restored ${u.displayName}.` : `Suspended ${u.displayName}.`);
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update user.', true);
    }
  };

  const handleCreateAd = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/ads', {
        method: 'POST',
        body: {
          title: adTitle,
          body: adBody,
          sponsorName: adSponsor,
          ctaText: adCta,
          targetUrl: adUrl,
          placement: adPlacement,
        },
      });
      setAdTitle('');
      setAdBody('');
      setAdSponsor('');
      setAdUrl('');
      onNotify('Quick sponsor placement published.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create ad.', true);
    }
  };

  const handleToggleAd = async (ad: AdPlacement) => {
    try {
      await apiRequest(`/api/admin/ads/${ad.id}`, { method: 'PATCH', body: { active: !ad.active } });
      onNotify(ad.active ? 'Ad paused.' : 'Ad activated.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update ad.', true);
    }
  };

  const handleDeleteAd = async (adId: string) => {
    try {
      await apiRequest(`/api/admin/ads/${adId}`, { method: 'DELETE' });
      onNotify('Ad placement deleted.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete ad.', true);
    }
  };

  return (
    <section aria-label="Private Owner Revenue Dashboard">
      <div className="cq-page-header">
        <div>
          <span className="cq-pill gold" style={{ marginBottom: 8 }}>
            <DollarSign size={12} /> Private Owner Revenue &amp; Ad Command Center
          </span>
          <h1 className="cq-h1">Owner Revenue Dashboard</h1>
          <p className="cq-subtitle">
            Verified advertising revenue, real impressions &amp; fill rates, Monthly Active Users, business campaign approvals, and placement controls. Never displays fake earnings.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn-gold" onClick={handlePublishLaunchPack}>
            <Sparkles size={15} /> Publish 9-Category Launch Pack
          </button>
          <button className="btn-ghost" onClick={() => void loadOverview()}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      {/* Section Switcher */}
      <div className="cq-chip-row" style={{ marginBottom: 18 }}>
        <button
          type="button"
          className={`cq-chip ${activeSection === 'revenue' ? 'active' : ''}`}
          onClick={() => setActiveSection('revenue')}
        >
          <BarChart3 size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
          Revenue &amp; Metrics
        </button>
        <button
          type="button"
          className={`cq-chip ${activeSection === 'placements' ? 'active' : ''}`}
          onClick={() => setActiveSection('placements')}
        >
          <Sliders size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
          AdSense / AdMob &amp; Placements
        </button>
        <button
          type="button"
          className={`cq-chip ${activeSection === 'campaigns' ? 'active' : ''}`}
          onClick={() => setActiveSection('campaigns')}
        >
          <Megaphone size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
          Business Campaigns ({campaigns.length})
          {metrics.pendingCampaigns > 0 ? ` • ${metrics.pendingCampaigns} Pending` : ''}
        </button>
        <button
          type="button"
          className={`cq-chip ${activeSection === 'moderation' ? 'active' : ''}`}
          onClick={() => setActiveSection('moderation')}
        >
          <ShieldAlert size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
          Moderation &amp; Users
        </button>
      </div>

      {loading ? (
        <div className="cq-card" style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)' }}>
          Loading live verified telemetry &amp; revenue records...
        </div>
      ) : (
        <>
          {/* SECTION 1: VERIFIED REVENUE & ANALYTICS */}
          {activeSection === 'revenue' && (
            <>
              <div className="cq-stats-grid" style={{ marginBottom: 18 }}>
                <div className="cq-stat-box" style={{ borderColor: 'rgba(245, 197, 66, 0.4)' }}>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Daily Ad Revenue (Verified)</div>
                  <div className="cq-stat-val" style={{ color: 'var(--gold-400)' }}>
                    {formatUsdFromCents(metrics.dailyRevenueCents)}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 4 }}>Today (UTC)</div>
                </div>

                <div className="cq-stat-box" style={{ borderColor: 'rgba(245, 197, 66, 0.3)' }}>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Weekly Ad Revenue (7d)</div>
                  <div className="cq-stat-val" style={{ color: 'var(--gold-400)' }}>
                    {formatUsdFromCents(metrics.weeklyRevenueCents)}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 4 }}>Last 7 days</div>
                </div>

                <div className="cq-stat-box" style={{ borderColor: 'rgba(245, 197, 66, 0.3)' }}>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Monthly Ad Revenue (30d)</div>
                  <div className="cq-stat-val" style={{ color: 'var(--gold-400)' }}>
                    {formatUsdFromCents(metrics.monthlyRevenueCents)}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 4 }}>Last 30 days</div>
                </div>

                <div className="cq-stat-box">
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Megaphone size={13} color="#a855f7" /> Sponsored Campaigns (Stripe Paid)
                  </div>
                  <div className="cq-stat-val" style={{ color: '#c084fc' }}>
                    {formatUsdFromCents(metrics.sponsoredRevenueCents)}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 4 }}>
                    {stripeStatus.stripeConfigured ? 'Stripe live connected' : 'Test Mode ($0.00 fake rev)'}
                  </div>
                </div>

                <div className="cq-stat-box">
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Eye size={13} color="#00e5ff" /> Ad Impressions
                  </div>
                  <div className="cq-stat-val" style={{ color: 'var(--blue-400)' }}>
                    {metrics.totalImpressions.toLocaleString()}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 4 }}>
                    {metrics.totalClicks.toLocaleString()} clicks tracked
                  </div>
                </div>

                <div className="cq-stat-box">
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Ad Fill Rate</div>
                  <div className="cq-stat-val" style={{ color: '#22c55e' }}>
                    {metrics.fillRatePct.toFixed(1)}%
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 4 }}>
                    {metrics.totalImpressions} filled / {metrics.totalRequests} requests
                  </div>
                </div>

                <div className="cq-stat-box">
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Users size={13} color="#a855f7" /> Monthly Active Users (MAU)
                  </div>
                  <div className="cq-stat-val">{Math.max(mauCount, data?.stats.totalUsers ? Math.min(mauCount, data.stats.totalUsers) : mauCount)}</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 4 }}>
                    Total accounts: {data?.stats.totalUsers ?? '—'}
                  </div>
                </div>
              </div>

              {/* Network Connection Status Strip */}
              <div className="cq-card" style={{ marginBottom: 18 }}>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.08rem', marginBottom: 10 }}>
                  Live Account Connection Status
                </h2>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <span className={`cq-pill ${adSettings.adsensePublisherId && !adSettings.testMode ? 'blue' : 'gold'}`}>
                    <Globe size={12} /> Google AdSense:{' '}
                    {adSettings.adsensePublisherId
                      ? adSettings.testMode
                        ? `${adSettings.adsensePublisherId} (Test Mode)`
                        : `${adSettings.adsensePublisherId} (Live)`
                      : 'Test Ads Active (Not Connected)'}
                  </span>
                  <span className={`cq-pill ${adSettings.admobIosAppId || adSettings.admobAndroidAppId ? 'blue' : 'muted'}`}>
                    <Smartphone size={12} /> Google AdMob (iOS/Android):{' '}
                    {adSettings.admobIosAppId || adSettings.admobAndroidAppId ? 'Configured' : 'Using Official Test Unit IDs'}
                  </span>
                  <span className={`cq-pill ${stripeStatus.stripeConfigured ? 'blue' : 'muted'}`}>
                    <DollarSign size={12} /> Stripe Business Checkout:{' '}
                    {stripeStatus.stripeConfigured ? 'Live Secret Connected' : 'Awaiting Stripe Keys (Test Mode)'}
                  </span>
                </div>
              </div>

              <div className="cq-grid-2" style={{ alignItems: 'start' }}>
                {/* Verified Revenue History Table */}
                <div className="cq-card">
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', marginBottom: 10 }}>
                    Revenue &amp; Delivery History ({telemetry.length} rows)
                  </h2>
                  {telemetry.length === 0 ? (
                    <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                      No ad delivery or verified revenue entries logged yet. Real impressions appear automatically as users browse feeds, and verified network payouts appear here once synced.
                    </p>
                  ) : (
                    <div style={{ overflowX: 'auto', maxHeight: 360 }}>
                      <table className="cq-table">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Network</th>
                            <th>Slot</th>
                            <th>Fill</th>
                            <th>Verified Rev</th>
                          </tr>
                        </thead>
                        <tbody>
                          {telemetry.slice(0, 40).map((row) => {
                            const fill = row.requests > 0 ? Math.min(100, Math.round((row.impressions / row.requests) * 100)) : 0;
                            return (
                              <tr key={`${row.day}-${row.network}-${row.placement}`}>
                                <td style={{ fontSize: '0.78rem' }}>{row.day}</td>
                                <td><span className="cq-pill muted">{row.network}</span></td>
                                <td style={{ fontSize: '0.78rem' }}>{row.placement}</td>
                                <td style={{ fontSize: '0.78rem' }}>
                                  {row.impressions}/{row.requests} ({fill}%)
                                </td>
                                <td style={{ color: 'var(--gold-400)', fontWeight: 700 }}>
                                  {formatUsdFromCents(row.verifiedRevenueCents)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Record Verified AdSense / AdMob Report */}
                <form onSubmit={handleSyncVerifiedReport} className="cq-card">
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', marginBottom: 6 }}>
                    Sync Verified Network Payout Report
                  </h2>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: 12 }}>
                    Enter finalized daily earnings directly from your Google AdSense or Google AdMob reporting console to keep revenue history 100% accurate and audit-ready.
                  </p>
                  <div className="cq-grid-2" style={{ gap: 10 }}>
                    <div className="cq-field">
                      <label className="cq-label">Report Date (UTC)</label>
                      <input type="date" className="cq-input" required value={syncDay} onChange={(e) => setSyncDay(e.target.value)} />
                    </div>
                    <div className="cq-field">
                      <label className="cq-label">Network</label>
                      <select
                        className="cq-select"
                        value={syncNetwork}
                        onChange={(e) => {
                          const v = e.target.value as 'adsense' | 'admob';
                          setSyncNetwork(v);
                          setSyncSource(v === 'adsense' ? 'Google AdSense Console Report' : 'Google AdMob Console Report');
                        }}
                      >
                        <option value="adsense">Google AdSense (Web)</option>
                        <option value="admob">Google AdMob (iOS/Android)</option>
                      </select>
                    </div>
                  </div>
                  <div className="cq-grid-2" style={{ gap: 10 }}>
                    <div className="cq-field">
                      <label className="cq-label">Placement</label>
                      <select
                        className="cq-select"
                        value={syncPlacement}
                        onChange={(e) => setSyncPlacement(e.target.value as 'feed' | 'video_interstitial' | 'sidebar' | 'rewarded')}
                      >
                        <option value="feed">Feed Native</option>
                        <option value="video_interstitial">Short Video Interstitial</option>
                        <option value="sidebar">Sidebar</option>
                        <option value="rewarded">Rewarded Cosmetics</option>
                      </select>
                    </div>
                    <div className="cq-field">
                      <label className="cq-label">Verified Earnings (USD)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        placeholder="0.00"
                        className="cq-input"
                        value={syncRevenueUsd}
                        onChange={(e) => setSyncRevenueUsd(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="cq-field">
                    <label className="cq-label">Report Source / Reference</label>
                    <input className="cq-input" maxLength={100} value={syncSource} onChange={(e) => setSyncSource(e.target.value)} />
                  </div>
                  <button type="submit" className="btn-gold" style={{ width: '100%' }} disabled={savingSync}>
                    <Save size={15} /> {savingSync ? 'Saving...' : 'Save Verified Report'}
                  </button>
                </form>
              </div>
            </>
          )}

          {/* SECTION 2: AD PLACEMENT CONTROLS, ADSENSE & ADMOB CONFIG */}
          {activeSection === 'placements' && (
            <form onSubmit={handleSaveAdSettings} className="cq-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
                <div>
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem' }}>
                    Advertising Placement, Network &amp; Pricing Controls
                  </h2>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    Changes apply live across CloutQuest and automatically update <code>/ads.txt</code>.
                  </p>
                </div>
                <button type="submit" className="btn-glow" disabled={savingSettings}>
                  <Save size={15} /> {savingSettings ? 'Saving...' : 'Save All Controls'}
                </button>
              </div>

              {/* Placement Toggles & Anti-Spam Frequency */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 18 }}>
                {[
                  { key: 'testMode', label: 'Test Advertisements Mode', desc: 'Use safe test ads until accounts are approved' },
                  { key: 'enableFeedAds', label: 'Native In-Feed Ads', desc: 'Show Sponsored cards between organic posts' },
                  { key: 'enableVideoAds', label: 'Short Video Interstitials', desc: 'Show eligible ads between short videos' },
                  { key: 'enableSidebarAds', label: 'Sidebar Sponsored Card', desc: 'Companion rail ad on desktop screens' },
                  { key: 'enableRewardedAds', label: 'Voluntary Rewarded Ads', desc: 'Optional cosmetic unlocks (frames/badges/auras)' },
                ].map((item) => {
                  const checked = Boolean(adSettings[item.key as keyof AdSettings]);
                  return (
                    <label
                      key={item.key}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        background: checked ? 'rgba(168,85,247,0.14)' : 'rgba(255,255,255,0.03)',
                        border: checked ? '1px solid rgba(168,85,247,0.45)' : '1px solid rgba(255,255,255,0.08)',
                        display: 'flex',
                        gap: 10,
                        alignItems: 'flex-start',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => setAdSettings((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                        style={{ marginTop: 3 }}
                      />
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>{item.label}</div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{item.desc}</div>
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="cq-grid-2" style={{ gap: 16, marginBottom: 18 }}>
                {/* Ad Density & Business Campaign Pricing */}
                <div style={{ padding: 14, borderRadius: 14, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.02rem', marginBottom: 12 }}>
                    Ad Spacing &amp; Business Pricing
                  </h3>
                  <div className="cq-field">
                    <label className="cq-label">
                      Show 1 Native Ad Every <strong>{adSettings.feedAdInterval}</strong> Posts (Policy Cap: 6–10)
                    </label>
                    <input
                      type="range"
                      min={6}
                      max={10}
                      value={adSettings.feedAdInterval}
                      onChange={(e) => setAdSettings((p) => ({ ...p, feedAdInterval: Number(e.target.value) }))}
                      style={{ width: '100%', accentColor: '#a855f7' }}
                    />
                  </div>
                  <div className="cq-grid-2" style={{ gap: 10 }}>
                    <div className="cq-field">
                      <label className="cq-label">Business Campaign Daily Rate ($ USD)</label>
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        step="1"
                        className="cq-input"
                        value={Math.round(adSettings.campaignDailyPriceCents / 100)}
                        onChange={(e) =>
                          setAdSettings((p) => ({ ...p, campaignDailyPriceCents: Math.max(100, Math.round(Number(e.target.value) * 100)) }))
                        }
                      />
                    </div>
                    <div className="cq-field">
                      <label className="cq-label">Allowed Duration (Min / Max Days)</label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          type="number"
                          min={1}
                          max={90}
                          className="cq-input"
                          value={adSettings.campaignMinDays}
                          onChange={(e) => setAdSettings((p) => ({ ...p, campaignMinDays: Math.max(1, Number(e.target.value)) }))}
                        />
                        <input
                          type="number"
                          min={1}
                          max={180}
                          className="cq-input"
                          value={adSettings.campaignMaxDays}
                          onChange={(e) => setAdSettings((p) => ({ ...p, campaignMaxDays: Math.max(p.campaignMinDays, Number(e.target.value)) }))}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Google AdSense Web Configuration */}
                <div style={{ padding: 14, borderRadius: 14, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.02rem', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Globe size={16} color="#00e5ff" /> Google AdSense (Web App)
                  </h3>
                  <div className="cq-field">
                    <label className="cq-label">AdSense Publisher ID (e.g. ca-pub-1234567890123456)</label>
                    <input
                      className="cq-input"
                      placeholder="ca-pub-XXXXXXXXXXXXXXXX"
                      value={adSettings.adsensePublisherId}
                      onChange={(e) => setAdSettings((p) => ({ ...p, adsensePublisherId: e.target.value }))}
                    />
                  </div>
                  <div className="cq-grid-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
                    <div className="cq-field">
                      <label className="cq-label">In-Feed Slot ID</label>
                      <input
                        className="cq-input"
                        placeholder="Slot #"
                        value={adSettings.adsenseFeedSlot}
                        onChange={(e) => setAdSettings((p) => ({ ...p, adsenseFeedSlot: e.target.value }))}
                      />
                    </div>
                    <div className="cq-field">
                      <label className="cq-label">Video Slot ID</label>
                      <input
                        className="cq-input"
                        placeholder="Slot #"
                        value={adSettings.adsenseVideoSlot}
                        onChange={(e) => setAdSettings((p) => ({ ...p, adsenseVideoSlot: e.target.value }))}
                      />
                    </div>
                    <div className="cq-field">
                      <label className="cq-label">Sidebar Slot ID</label>
                      <input
                        className="cq-input"
                        placeholder="Slot #"
                        value={adSettings.adsenseSidebarSlot}
                        onChange={(e) => setAdSettings((p) => ({ ...p, adsenseSidebarSlot: e.target.value }))}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Google AdMob iOS & Android Native App Readiness */}
              <div style={{ padding: 14, borderRadius: 14, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.02rem', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Smartphone size={16} color="#f5c542" /> Google AdMob (Prepared for Native iOS &amp; Android Apps)
                </h3>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: 12 }}>
                  While Test Mode is ON, native builds automatically use official Google AdMob test unit IDs (iOS Rewarded: <code>{GOOGLE_ADMOB_TEST_UNITS.ios.rewardedUnit}</code>). Paste your live AdMob IDs here once approved.
                </p>
                <div className="cq-grid-2" style={{ gap: 10 }}>
                  <div className="cq-field">
                    <label className="cq-label">iOS App ID</label>
                    <input className="cq-input" placeholder="ca-app-pub-XXXX~YYYY" value={adSettings.admobIosAppId} onChange={(e) => setAdSettings((p) => ({ ...p, admobIosAppId: e.target.value }))} />
                  </div>
                  <div className="cq-field">
                    <label className="cq-label">Android App ID</label>
                    <input className="cq-input" placeholder="ca-app-pub-XXXX~YYYY" value={adSettings.admobAndroidAppId} onChange={(e) => setAdSettings((p) => ({ ...p, admobAndroidAppId: e.target.value }))} />
                  </div>
                  <div className="cq-field">
                    <label className="cq-label">iOS Rewarded Ad Unit ID</label>
                    <input className="cq-input" placeholder="ca-app-pub-XXXX/YYYY" value={adSettings.admobIosRewardedUnit} onChange={(e) => setAdSettings((p) => ({ ...p, admobIosRewardedUnit: e.target.value }))} />
                  </div>
                  <div className="cq-field">
                    <label className="cq-label">Android Rewarded Ad Unit ID</label>
                    <input className="cq-input" placeholder="ca-app-pub-XXXX/YYYY" value={adSettings.admobAndroidRewardedUnit} onChange={(e) => setAdSettings((p) => ({ ...p, admobAndroidRewardedUnit: e.target.value }))} />
                  </div>
                  <div className="cq-field">
                    <label className="cq-label">iOS Native Feed Unit ID</label>
                    <input className="cq-input" placeholder="ca-app-pub-XXXX/YYYY" value={adSettings.admobIosNativeUnit} onChange={(e) => setAdSettings((p) => ({ ...p, admobIosNativeUnit: e.target.value }))} />
                  </div>
                  <div className="cq-field">
                    <label className="cq-label">Android Native Feed Unit ID</label>
                    <input className="cq-input" placeholder="ca-app-pub-XXXX/YYYY" value={adSettings.admobAndroidNativeUnit} onChange={(e) => setAdSettings((p) => ({ ...p, admobAndroidNativeUnit: e.target.value }))} />
                  </div>
                </div>
              </div>
            </form>
          )}

          {/* SECTION 3: BUSINESS CAMPAIGN APPROVAL QUEUE */}
          {activeSection === 'campaigns' && (
            <div className="cq-card">
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.18rem', marginBottom: 12 }}>
                Business Advertising Campaigns ({campaigns.length})
              </h2>
              {campaigns.length === 0 ? (
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                  No business campaigns submitted yet. Businesses can submit sponsored photos and videos anytime from the Advertise tab.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {campaigns.map((c) => (
                    <div
                      key={c.id}
                      style={{
                        padding: 14,
                        borderRadius: 14,
                        background: 'rgba(255,255,255,0.03)',
                        border: c.approvalStatus === 'approved' ? '1px solid rgba(0,229,255,0.4)' : '1px solid rgba(255,255,255,0.1)',
                        display: 'grid',
                        gridTemplateColumns: 'minmax(140px, 200px) minmax(0, 1fr)',
                        gap: 14,
                        alignItems: 'center',
                      }}
                    >
                      <div style={{ borderRadius: 10, overflow: 'hidden', background: '#05050b', aspectRatio: '4 / 3' }}>
                        {c.mediaType === 'video' ? (
                          <video src={c.mediaUrl} controls muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <img src={c.mediaUrl} alt={c.headline} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        )}
                      </div>

                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                          <div>
                            <strong style={{ fontSize: '1rem' }}>{c.headline}</strong>
                            <div style={{ fontSize: '0.78rem', color: 'var(--blue-400)' }}>
                              {c.businessName} ({c.contactEmail}) • {c.placement} • {c.durationDays} days
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <span className={`cq-pill ${c.approvalStatus === 'approved' ? 'blue' : c.approvalStatus === 'pending_review' ? 'gold' : 'muted'}`}>
                              {c.approvalStatus.replace('_', ' ')}
                            </span>
                            <span className={`cq-pill ${c.paymentStatus === 'paid' ? 'gold' : 'muted'}`}>
                              {c.paymentStatus === 'paid'
                                ? `Paid ${formatUsdFromCents(c.priceCents)}`
                                : `${c.paymentStatus.replace('_', ' ')} (${formatUsdFromCents(c.priceCents)})`}
                            </span>
                          </div>
                        </div>

                        <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 8 }}>{c.body}</p>
                        <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: 10 }}>
                          URL: <a href={c.targetUrl} target="_blank" rel="noopener noreferrer">{c.targetUrl}</a> • {c.impressions} impressions • {c.clicks} clicks
                        </div>

                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {c.approvalStatus !== 'approved' && (
                            <button type="button" className="btn-glow" style={{ padding: '6px 12px', fontSize: '0.78rem' }} onClick={() => handleCampaignDecision(c, 'approved')}>
                              <CheckCircle2 size={14} /> Approve &amp; Go Live
                            </button>
                          )}
                          {c.approvalStatus === 'approved' && (
                            <button type="button" className="btn-ghost" style={{ padding: '6px 12px', fontSize: '0.78rem' }} onClick={() => handleCampaignDecision(c, 'paused')}>
                              <PauseCircle size={14} /> Pause
                            </button>
                          )}
                          {c.approvalStatus !== 'rejected' && (
                            <button type="button" className="btn-ghost" style={{ padding: '6px 12px', fontSize: '0.78rem' }} onClick={() => handleCampaignDecision(c, 'rejected')}>
                              <XCircle size={14} /> Reject
                            </button>
                          )}
                          <button type="button" className="btn-danger" style={{ padding: '6px 12px', fontSize: '0.78rem' }} onClick={() => handleDeleteCampaign(c)}>
                            <Trash2 size={14} /> Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* SECTION 4: EXISTING MODERATION, SPONSORED CHALLENGES, QUICK ADS & USERS */}
          {activeSection === 'moderation' && data && (
            <>
              <div className="cq-grid-2" style={{ marginBottom: 18 }}>
                <div className="cq-card">
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                    <ShieldAlert size={18} color="#ff4d6d" /> Content Moderation Queue ({data.reports.filter((r) => r.status === 'open').length} open)
                  </h2>
                  {data.reports.length === 0 ? (
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem' }}>No moderation reports submitted yet.</p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 340, overflowY: 'auto' }}>
                      {data.reports.map((r) => (
                        <div key={r.id} style={{ padding: 12, borderRadius: 12, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <span className="cq-pill purple">{r.targetType}</span>
                            <span className={`cq-pill ${r.status === 'open' ? 'gold' : 'muted'}`}>{r.status}</span>
                          </div>
                          <div style={{ fontWeight: 700, fontSize: '0.88rem', marginTop: 6 }}>{r.reason}</div>
                          {r.details && <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 3 }}>{r.details}</p>}
                          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 4 }}>
                            Reported by {r.reporterName} • {new Date(r.createdAt).toLocaleString()}
                          </div>
                          {r.status === 'open' && (
                            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                              <button className="btn-danger" style={{ padding: '6px 10px', fontSize: '0.76rem' }} onClick={() => handleModerateReport(r.id, 'remove_content')}>
                                Remove Content
                              </button>
                              <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: '0.76rem' }} onClick={() => handleModerateReport(r.id, 'dismiss')}>
                                Dismiss
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="cq-card">
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                    <Sparkles size={18} color="#f5c542" /> Sponsored Challenge Approvals ({data.pendingSponsored.length})
                  </h2>
                  {data.pendingSponsored.length === 0 ? (
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem' }}>No pending sponsored challenges waiting for approval.</p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {data.pendingSponsored.map((c) => (
                        <div key={c.id} style={{ padding: 12, borderRadius: 12, background: 'rgba(245,197,66,0.08)', border: '1px solid rgba(245,197,66,0.3)' }}>
                          <div style={{ fontWeight: 800, fontSize: '0.94rem' }}>{c.title}</div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--gold-400)', marginTop: 2 }}>
                            Sponsor: {c.sponsorName || c.creatorName} • {c.category} • +{c.xpReward} XP
                          </div>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 5 }}>{c.description}</p>
                          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                            <button className="btn-glow" style={{ padding: '6px 12px', fontSize: '0.78rem' }} onClick={() => handleSponsorDecision(c.id, 'active')}>
                              <Check size={14} /> Approve
                            </button>
                            <button className="btn-danger" style={{ padding: '6px 12px', fontSize: '0.78rem' }} onClick={() => handleSponsorDecision(c.id, 'closed')}>
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Legacy Quick Text Sponsor Cards */}
              <div className="cq-card" style={{ marginBottom: 18 }}>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                  <Megaphone size={18} color="#00e5ff" /> Quick Text Sponsor Cards
                </h2>
                <form onSubmit={handleCreateAd} className="cq-grid-3" style={{ marginBottom: 14 }}>
                  <input className="cq-input" required placeholder="Sponsor brand name" value={adSponsor} onChange={(e) => setAdSponsor(e.target.value)} />
                  <input className="cq-input" required placeholder="Ad headline" value={adTitle} onChange={(e) => setAdTitle(e.target.value)} />
                  <input className="cq-input" required placeholder="https://destination-url" value={adUrl} onChange={(e) => setAdUrl(e.target.value)} />
                  <input className="cq-input" required placeholder="Short description" value={adBody} onChange={(e) => setAdBody(e.target.value)} />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input className="cq-input" required placeholder="CTA text" value={adCta} onChange={(e) => setAdCta(e.target.value)} />
                    <select className="cq-select" value={adPlacement} onChange={(e) => setAdPlacement(e.target.value as 'feed' | 'challenges' | 'sidebar')}>
                      <option value="feed">Feed</option>
                      <option value="challenges">Challenges</option>
                      <option value="sidebar">Sidebar</option>
                    </select>
                  </div>
                  <button type="submit" className="btn-gold">Publish Sponsor Card</button>
                </form>

                {data.ads.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {data.ads.map((ad) => (
                      <div key={ad.id} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
                        <div>
                          <span className="cq-pill gold" style={{ marginRight: 8 }}>{ad.placement}</span>
                          <strong>{ad.title}</strong> <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>by {ad.sponsorName} • {ad.clicks || 0} clicks</span>
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: '0.78rem' }} onClick={() => handleToggleAd(ad)}>
                            {ad.active ? 'Pause' : 'Activate'}
                          </button>
                          <button className="btn-danger" style={{ padding: '6px 10px', fontSize: '0.78rem' }} onClick={() => handleDeleteAd(ad.id)}>
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* User Management Table */}
              <div className="cq-card" style={{ overflowX: 'auto' }}>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', marginBottom: 12 }}>
                  User Management ({data.users.length})
                </h2>
                <table className="cq-table">
                  <thead>
                    <tr>
                      <th>Creator</th>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Level / XP</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.users.map((u) => (
                      <tr key={u.uid}>
                        <td>
                          <strong>{u.displayName}</strong>
                          <div style={{ fontSize: '0.74rem', color: 'var(--blue-400)' }}>@{u.handle}</div>
                        </td>
                        <td style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{u.email}</td>
                        <td><span className={`cq-pill ${u.role === 'owner' ? 'gold' : 'muted'}`}>{u.role}</span></td>
                        <td>LVL {u.level} • {u.xp.toLocaleString()} XP</td>
                        <td><span className={`cq-pill ${u.suspended ? 'purple' : 'blue'}`}>{u.suspended ? 'Suspended' : 'Active'}</span></td>
                        <td>
                          {u.role === 'owner' ? (
                            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Protected</span>
                          ) : (
                            <button
                              className={u.suspended ? 'btn-glow' : 'btn-danger'}
                              style={{ padding: '6px 10px', fontSize: '0.76rem' }}
                              onClick={() => handleToggleSuspend(u)}
                            >
                              {u.suspended ? <UserCheck size={13} /> : <Ban size={13} />}
                              {u.suspended ? 'Restore' : 'Suspend'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
};
