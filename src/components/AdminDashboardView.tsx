import React, { useEffect, useState } from 'react';
import {
  ShieldAlert,
  Sparkles,
  Check,
  Ban,
  UserCheck,
  RefreshCw,
  Users,
  Shield,
} from 'lucide-react';
import { Challenge, ReportItem } from '../types';
import { fetchMonthlyActiveUserCount } from '../supabase';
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
  };
  users: AdminUserRow[];
  reports: ReportItem[];
  pendingSponsored: Challenge[];
}

interface AdminDashboardViewProps {
  onNotify: (msg: string, isError?: boolean) => void;
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({ onNotify }) => {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [mauCount, setMauCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const [overviewRes, mauRes] = await Promise.all([
        apiRequest<AdminOverview>('/api/admin/overview').catch(() => null),
        fetchMonthlyActiveUserCount().catch(() => 0),
      ]);
      if (overviewRes) setData(overviewRes);
      setMauCount(mauRes);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load admin overview.', true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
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
      onNotify(status === 'active' ? 'Challenge approved and published!' : 'Challenge request closed.');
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

  return (
    <section aria-label="Owner Admin Dashboard">
      <div className="cq-page-header">
        <div>
          <span className="cq-pill gold" style={{ marginBottom: 8 }}>
            <Shield size={12} /> Private Owner Dashboard
          </span>
          <h1 className="cq-h1">Owner Dashboard</h1>
          <p className="cq-subtitle">
            Manage CloutQuest challenges, community engagement stats, content moderation, and user accounts.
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

      {loading || !data ? (
        <div className="cq-card" style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)' }}>
          {loading ? 'Loading live platform stats...' : 'Could not load admin overview right now.'}
        </div>
      ) : (
        <>
          <div className="cq-stats-grid" style={{ marginBottom: 18 }}>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <Users size={13} color="#a855f7" /> Total Users
              </div>
              <div className="cq-stat-val">{data.stats.totalUsers}</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 4 }}>
                Monthly Active: {mauCount}
              </div>
            </div>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Active Challenges</div>
              <div className="cq-stat-val" style={{ color: 'var(--gold-400)' }}>{data.stats.activeChallenges}</div>
            </div>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Total Entries</div>
              <div className="cq-stat-val" style={{ color: 'var(--blue-400)' }}>{data.stats.totalSubmissions}</div>
            </div>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Verified Votes</div>
              <div className="cq-stat-val">{data.stats.totalVotes}</div>
            </div>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>1v1 Battles / Squads</div>
              <div className="cq-stat-val">{data.stats.totalBattles} / {data.stats.totalTeams}</div>
            </div>
            <div className="cq-stat-box">
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Open Reports</div>
              <div className="cq-stat-val" style={{ color: data.stats.openReports > 0 ? '#ff4d6d' : '#22c55e' }}>
                {data.stats.openReports}
              </div>
            </div>
          </div>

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
                <Sparkles size={18} color="#f5c542" /> Pending Challenge Approvals ({data.pendingSponsored.length})
              </h2>
              {data.pendingSponsored.length === 0 ? (
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem' }}>No pending challenge requests waiting for approval.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {data.pendingSponsored.map((c) => (
                    <div key={c.id} style={{ padding: 12, borderRadius: 12, background: 'rgba(245,197,66,0.08)', border: '1px solid rgba(245,197,66,0.3)' }}>
                      <div style={{ fontWeight: 800, fontSize: '0.94rem' }}>{c.title}</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--gold-400)', marginTop: 2 }}>
                        Creator: {c.sponsorName || c.creatorName} • {c.category} • +{c.xpReward} XP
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
    </section>
  );
};
