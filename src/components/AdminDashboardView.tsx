import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';
import { AdPlacement, Challenge, ReportItem } from '../types';
import { apiRequest } from '../utils/api';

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
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({ onNotify }) => {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [adTitle, setAdTitle] = useState('');
  const [adBody, setAdBody] = useState('');
  const [adSponsor, setAdSponsor] = useState('');
  const [adCta, setAdCta] = useState('Visit Partner');
  const [adUrl, setAdUrl] = useState('');
  const [adPlacement, setAdPlacement] = useState<'feed' | 'challenges' | 'sidebar'>('feed');

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<AdminOverview>('/api/admin/overview');
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load admin overview.', true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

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
      onNotify('Optional sponsor ad placement published.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create ad.', true);
    }
  };

  const handleToggleAd = async (ad: AdPlacement) => {
    try {
      await apiRequest(`/api/admin/ads/${ad.id}`, { method: 'PATCH', body: { active: !ad.active } });
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update ad.', true);
    }
  };

  const handleDeleteAd = async (id: string) => {
    try {
      await apiRequest(`/api/admin/ads/${id}`, { method: 'DELETE' });
      onNotify('Ad placement deleted.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete ad.', true);
    }
  };

  if (loading && !data) {
    return <div className="cq-card">Loading owner statistics...</div>;
  }

  return (
    <section aria-label="Owner Admin Dashboard">
      <div className="cq-page-header">
        <div>
          <h1 className="cq-h1">Owner Command Center</h1>
          <p className="cq-subtitle">
            Manage official challenges, approve sponsored campaigns, moderate reports, govern users, and monitor real engagement.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button id="publish-launch-pack-btn" className="btn-gold" onClick={handlePublishLaunchPack}>
            <Sparkles size={15} /> Publish 9-Category Official Pack
          </button>
          <button className="btn-ghost" onClick={loadOverview}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      {data && (
        <>
          {/* Live Telemetry */}
          <div className="cq-stats-grid" style={{ marginBottom: 20 }}>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Registered Users</div>
              <div className="cq-stat-val">{data.stats.totalUsers}</div>
            </div>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Active Challenges</div>
              <div className="cq-stat-val" style={{ color: 'var(--blue-400)' }}>{data.stats.activeChallenges}</div>
            </div>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Entries &amp; Votes</div>
              <div className="cq-stat-val">{data.stats.totalSubmissions} / {data.stats.totalVotes}</div>
            </div>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Open Reports</div>
              <div className="cq-stat-val" style={{ color: data.stats.openReports > 0 ? 'var(--danger)' : 'var(--success)' }}>
                {data.stats.openReports}
              </div>
            </div>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <DollarSign size={13} color="#f5c542" /> Real Revenue
              </div>
              <div className="cq-stat-val" style={{ color: 'var(--gold-400)' }}>$0.00</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Payments disabled • {data.stats.totalAdClicks} ad clicks</div>
            </div>
          </div>

          <div className="cq-grid-2" style={{ marginBottom: 20 }}>
            {/* Moderation Queue */}
            <div className="cq-card">
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <ShieldAlert size={18} color="#ff4d6d" /> Content Moderation Queue ({data.reports.filter((r) => r.status === 'open').length} open)
              </h2>
              {data.reports.length === 0 ? (
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem' }}>No content reports submitted yet.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 320, overflowY: 'auto' }}>
                  {data.reports.map((r) => (
                    <div key={r.id} style={{ padding: 12, borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span className="cq-pill danger">{r.targetType} • {r.reason}</span>
                        <span className="cq-pill muted">{r.status}</span>
                      </div>
                      <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '6px 0' }}>
                        Reported by {r.reporterName}: {r.details || 'No extra notes'}
                      </p>
                      {r.status === 'open' && (
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button className="btn-danger" onClick={() => handleModerateReport(r.id, 'remove_content')}>
                            Hide Content
                          </button>
                          <button className="btn-ghost" onClick={() => handleModerateReport(r.id, 'dismiss')}>
                            Dismiss
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Sponsored Challenge Approvals */}
            <div className="cq-card">
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', marginBottom: 12 }}>
                Sponsored Challenge Approvals ({data.pendingSponsored.length})
              </h2>
              {data.pendingSponsored.length === 0 ? (
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
                  No pending sponsored challenge requests right now.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {data.pendingSponsored.map((c) => (
                    <div key={c.id} style={{ padding: 12, borderRadius: 12, background: 'rgba(245,197,66,0.08)', border: '1px solid rgba(245,197,66,0.3)' }}>
                      <div style={{ fontWeight: 700 }}>{c.title} ({c.category})</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--gold-400)' }}>Sponsor: {c.sponsorName} • by @{c.creatorHandle}</div>
                      <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '6px 0 10px' }}>{c.description}</p>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button className="btn-gold" onClick={() => handleSponsorDecision(c.id, 'active')}>
                          <Check size={14} /> Approve
                        </button>
                        <button className="btn-danger" onClick={() => handleSponsorDecision(c.id, 'closed')}>
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Ad Manager & Users */}
          <div className="cq-grid-2">
            <div className="cq-card">
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <Megaphone size={17} color="#f5c542" /> Optional Ad Placements
              </h2>
              <form onSubmit={handleCreateAd} style={{ marginBottom: 14 }}>
                <div className="cq-grid-2" style={{ gap: 8 }}>
                  <input className="cq-input" required placeholder="Ad headline" value={adTitle} onChange={(e) => setAdTitle(e.target.value)} />
                  <input className="cq-input" required placeholder="Sponsor name" value={adSponsor} onChange={(e) => setAdSponsor(e.target.value)} />
                </div>
                <input className="cq-input" style={{ marginTop: 8 }} required placeholder="Short ad copy" value={adBody} onChange={(e) => setAdBody(e.target.value)} />
                <div className="cq-grid-2" style={{ gap: 8, marginTop: 8 }}>
                  <input className="cq-input" required placeholder="https://partner-site.com" value={adUrl} onChange={(e) => setAdUrl(e.target.value)} />
                  <select className="cq-select" value={adPlacement} onChange={(e) => setAdPlacement(e.target.value as 'feed' | 'challenges' | 'sidebar')}>
                    <option value="feed">Feed Rail</option>
                    <option value="challenges">Challenges Banner</option>
                    <option value="sidebar">Sidebar</option>
                  </select>
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <input className="cq-input" placeholder="CTA button text" value={adCta} onChange={(e) => setAdCta(e.target.value)} />
                  <button type="submit" className="btn-glow" style={{ flexShrink: 0 }}>Create Ad</button>
                </div>
              </form>

              {data.ads.map((ad) => (
                <div key={ad.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderTop: '1px solid rgba(255,255,255,0.08)', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>{ad.title} ({ad.placement})</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                      {ad.sponsorName} • {ad.clicks || 0} real clicks • {ad.active ? 'Active' : 'Paused'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: '0.75rem' }} onClick={() => handleToggleAd(ad)}>
                      {ad.active ? 'Pause' : 'Activate'}
                    </button>
                    <button className="btn-danger" style={{ padding: '6px 8px' }} onClick={() => handleDeleteAd(ad.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="cq-card">
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', marginBottom: 12 }}>
                Registered Users ({data.users.length})
              </h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflowY: 'auto' }}>
                {data.users.map((u) => (
                  <div key={u.uid} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.04)', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>
                        {u.displayName} <span className="cq-pill purple">{u.role}</span>
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        {u.email} • LVL {u.level} ({u.xp} XP)
                      </div>
                    </div>
                    {u.role !== 'owner' && (
                      <button
                        className={u.suspended ? 'btn-ghost' : 'btn-danger'}
                        style={{ padding: '6px 10px', fontSize: '0.75rem', flexShrink: 0 }}
                        onClick={() => handleToggleSuspend(u)}
                      >
                        {u.suspended ? <UserCheck size={13} /> : <Ban size={13} />}
                        {u.suspended ? 'Restore' : 'Suspend'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
};
