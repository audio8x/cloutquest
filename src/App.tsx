import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import {
  Flame,
  Compass,
  Trophy,
  Swords,
  Users,
  BarChart3,
  User as UserIcon,
  Shield,
  Bell,
  LogIn,
  LogOut,
  Download,
  Flag,
  X,
  CheckCheck,
  ExternalLink,
  Search,
  Heart,
  MessageCircle,
  MessageSquare,
  Megaphone,
  Lock,
  AtSign,
  UserPlus,
} from 'lucide-react';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
} from './firebase';
import {
  castSupabaseVideoVote,
  createSupabaseNotification,
  deleteSupabaseVideoEntry,
  fetchActiveBusinessCampaigns,
  fetchAdSettings,
  fetchAllUserCosmetics,
  fetchMyDirectMessages,
  fetchMySupabaseEngagements,
  fetchMySupabaseNotifications,
  fetchSupabaseFollows,
  fetchSupabaseProfiles,
  fetchSupabaseVideoComments,
  fetchSupabaseVideoEntries,
  incrementSupabaseVideoShare,
  markDirectMessagesRead,
  markSupabaseNotificationsRead,
  pingMonthlyActiveUser,
  postSupabaseVideoComment,
  reportSupabaseVideo,
  saveMyUserCosmetics,
  sendDirectMessage,
  toggleSupabaseBookmark,
  toggleSupabaseFollow,
  toggleSupabaseVideoLike,
  updateSupabaseVideoCaption,
  uploadPhotoAndInsertSupabase,
  upsertSupabaseProfile,
} from './supabase';
import {
  ActiveTab,
  AdPlacement,
  AdSettings,
  Battle,
  BusinessCampaign,
  Challenge,
  ChallengeCategory,
  CommentItem,
  DEFAULT_AD_SETTINGS,
  DirectMessage,
  FollowEdge,
  NotificationItem,
  PublicProfile,
  Submission,
  Team,
  UserAccount,
  UserCosmetics,
  xpProgressForLevel,
} from './types';
import { apiRequest, generateInteractionProof } from './utils/api';
import {
  ConsentChoice,
  CosmeticItemDef,
  ensureAdSenseLoaded,
  getHiddenAdIds,
  getStoredConsent,
  hideAdIdLocally,
  saveConsentChoice,
} from './utils/adNetwork';
import { DiscoveryFeed } from './components/DiscoveryFeed';
import { ChallengesView } from './components/ChallengesView';
import { BattlesView } from './components/BattlesView';
import { TeamsView } from './components/TeamsView';
import { LeaderboardView } from './components/LeaderboardView';
import { AnalyticsView } from './components/AnalyticsView';
import { ProfileView } from './components/ProfileView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { BusinessAdPortalView } from './components/BusinessAdPortalView';
import { MessagesView } from './components/MessagesView';
import { PrivacyConsentBanner, PrivacyPolicyModal } from './components/PrivacyConsentModal';
import { RewardedCosmeticsModal } from './components/RewardedCosmeticsModal';
import { SubmitEntryModal } from './components/SubmitEntryModal';
import { DeleteConfirmModal, EditCaptionModal } from './components/PostMenuModals';
import { CreatorProfileModal, FollowListModal, UserSearchModal } from './components/SocialModals';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const REPORT_REASONS = [
  'Spam or bot activity',
  'Inappropriate or explicit content',
  'Harassment or hate speech',
  'Stolen or copyrighted media',
  'Off-topic or misleading entry',
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('feed');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [account, setAccount] = useState<UserAccount | null>(null);
  const [profile, setProfile] = useState<PublicProfile | null>(null);

  const [firestoreProfiles, setFirestoreProfiles] = useState<PublicProfile[]>([]);
  const [supabaseProfiles, setSupabaseProfiles] = useState<PublicProfile[]>([]);
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [firestoreSubmissions, setFirestoreSubmissions] = useState<Submission[]>([]);
  const [supabaseVideos, setSupabaseVideos] = useState<Submission[]>([]);
  const [firestoreComments, setFirestoreComments] = useState<CommentItem[]>([]);
  const [supabaseComments, setSupabaseComments] = useState<CommentItem[]>([]);
  const [battles, setBattles] = useState<Battle[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [ads, setAds] = useState<AdPlacement[]>([]);
  const [firestoreNotifications, setFirestoreNotifications] = useState<NotificationItem[]>([]);
  const [supabaseNotifications, setSupabaseNotifications] = useState<NotificationItem[]>([]);
  const [firestoreLikedIds, setFirestoreLikedIds] = useState<Set<string>>(new Set());
  const [supabaseLikedIds, setSupabaseLikedIds] = useState<Set<string>>(new Set());
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<string>>(new Set());
  const [firestoreVotedSubmissionIds, setFirestoreVotedSubmissionIds] = useState<Set<string>>(new Set());
  const [supabaseVotedSubmissionIds, setSupabaseVotedSubmissionIds] = useState<Set<string>>(new Set());
  const [votedBattleIds, setVotedBattleIds] = useState<Set<string>>(new Set());
  const [firestoreFollowingIds, setFirestoreFollowingIds] = useState<Set<string>>(new Set());
  const [supabaseFollows, setSupabaseFollows] = useState<FollowEdge[]>([]);
  const [inviteUses, setInviteUses] = useState<number>(0);
  const [myReportsCount, setMyReportsCount] = useState<number>(0);

  const [adSettings, setAdSettings] = useState<AdSettings>(DEFAULT_AD_SETTINGS);
  const [businessCampaigns, setBusinessCampaigns] = useState<BusinessCampaign[]>([]);
  const [cosmeticsByUid, setCosmeticsByUid] = useState<Record<string, UserCosmetics>>({});
  const [directMessages, setDirectMessages] = useState<DirectMessage[]>([]);
  const [activeMessagePartnerUid, setActiveMessagePartnerUid] = useState<string | null>(null);
  const [consent, setConsent] = useState<ConsentChoice>(() => getStoredConsent());
  const [hiddenAdIds, setHiddenAdIds] = useState<Set<string>>(() => getHiddenAdIds());
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [showCosmeticVault, setShowCosmeticVault] = useState(false);

  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submitChallengeId, setSubmitChallengeId] = useState<string | undefined>(undefined);
  const [submitMode, setSubmitMode] = useState<'video' | 'photo'>('video');
  const [showNotifs, setShowNotifs] = useState(false);
  const [notifFilter, setNotifFilter] = useState<'all' | 'social' | 'games'>('all');
  const [showUserSearch, setShowUserSearch] = useState(false);
  const [viewingProfileUid, setViewingProfileUid] = useState<string | null>(null);
  const [followListModal, setFollowListModal] = useState<{
    uid: string;
    tab: 'followers' | 'following';
  } | null>(null);
  const [editingCaptionSub, setEditingCaptionSub] = useState<Submission | null>(null);
  const [deletingSub, setDeletingSub] = useState<Submission | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    targetType: 'submission' | 'battle' | 'comment';
    targetId: string;
    targetAuthorId: string;
  } | null>(null);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);
  const [reportDetails, setReportDetails] = useState('');

  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);
  const [authBanner, setAuthBanner] = useState<{ msg: string; url?: string } | null>(null);
  const [deferredInstall, setDeferredInstall] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosInstallTip, setShowIosInstallTip] = useState(false);
  const [deletedLegacyIds, setDeletedLegacyIds] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('cq_deleted_legacy_ids') || '[]');
      return new Set(Array.isArray(saved) ? saved.map(String) : []);
    } catch {
      return new Set();
    }
  });

  const rememberDeletedLegacyId = useCallback((id: string) => {
    setDeletedLegacyIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      try {
        localStorage.setItem('cq_deleted_legacy_ids', JSON.stringify(Array.from(next)));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const notify = (msg: string, isError = false) => {
    setToast({ msg, isError });
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4200);
  };

  const refreshSupabaseFeed = useCallback(async () => {
    const [videos, vidComments, sbProfiles, sbFollows, srvDeleted, cfg, camps, cosmetics] = await Promise.all([
      fetchSupabaseVideoEntries().catch(() => null),
      fetchSupabaseVideoComments().catch(() => null),
      fetchSupabaseProfiles().catch(() => null),
      fetchSupabaseFollows().catch(() => null),
      fetch('/api/submissions/deleted-ids')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetchAdSettings().catch(() => null),
      fetchActiveBusinessCampaigns().catch(() => null),
      fetchAllUserCosmetics().catch(() => null),
    ]);
    if (videos) setSupabaseVideos(videos);
    if (vidComments) setSupabaseComments(vidComments);
    if (sbProfiles) setSupabaseProfiles(sbProfiles);
    if (sbFollows) setSupabaseFollows(sbFollows);
    if (cfg) setAdSettings(cfg);
    if (camps) setBusinessCampaigns(camps);
    if (cosmetics) setCosmeticsByUid(cosmetics);
    if (srvDeleted && Array.isArray(srvDeleted.ids) && srvDeleted.ids.length > 0) {
      setDeletedLegacyIds((prev) => {
        const next = new Set(prev);
        for (const id of srvDeleted.ids) next.add(String(id));
        return next;
      });
    }
    if (auth.currentUser) {
      const [sbNotifs, sbDms] = await Promise.all([
        fetchMySupabaseNotifications().catch(() => null),
        fetchMyDirectMessages().catch(() => null),
      ]);
      if (sbNotifs) setSupabaseNotifications(sbNotifs);
      if (sbDms) setDirectMessages(sbDms);
    }
  }, []);

  // Capture ?invite=CODE and ?stripe_checkout=status from URL
  const pendingInviteCode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('invite') || '').trim().toUpperCase();
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkoutState = params.get('stripe_checkout');
    if (checkoutState === 'success') {
      notify('Stripe payment completed! Your sponsored campaign is now queued for owner approval.');
      setActiveTab('advertise');
      params.delete('stripe_checkout');
      params.delete('campaign');
      const clean = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${clean ? `?${clean}` : ''}`);
    } else if (checkoutState === 'cancelled') {
      notify('Stripe checkout was cancelled. Your campaign draft remains unpaid.', true);
      setActiveTab('advertise');
      params.delete('stripe_checkout');
      params.delete('campaign');
      const clean = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${clean ? `?${clean}` : ''}`);
    }
  }, []);

  // Load Google AdSense lazily on browser idle once user picks consent preference
  useEffect(() => {
    if (consent !== 'unset' && adSettings.adsensePublisherId) {
      ensureAdSenseLoaded(adSettings, consent);
    }
  }, [consent, adSettings]);

  // PWA install prompt listener
  useEffect(() => {
    const onInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredInstall(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onInstallPrompt);
  }, []);

  // Load Supabase direct-storage video feed & keep fresh
  useEffect(() => {
    void refreshSupabaseFeed();
    const timer = window.setInterval(() => {
      void refreshSupabaseFeed();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [refreshSupabaseFeed]);

  // Public discovery listeners (active public data only — matches firestore.rules)
  useEffect(() => {
    const unsubs = [
      onSnapshot(
        collection(db, 'publicProfiles'),
        (snap) => setFirestoreProfiles(snap.docs.map((d) => d.data() as PublicProfile)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'publicProfiles')
      ),
      onSnapshot(
        query(collection(db, 'challenges'), where('status', '==', 'active')),
        (snap) =>
          setChallenges(
            snap.docs
              .map((d) => d.data() as Challenge)
              .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
          ),
        (err) => handleFirestoreError(err, OperationType.LIST, 'challenges')
      ),
      onSnapshot(
        query(collection(db, 'submissions'), where('status', '==', 'active')),
        (snap) =>
          setFirestoreSubmissions(
            snap.docs
              .map((d) => d.data() as Submission)
              .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
          ),
        (err) => handleFirestoreError(err, OperationType.LIST, 'submissions')
      ),
      onSnapshot(
        collection(db, 'comments'),
        (snap) =>
          setFirestoreComments(
            snap.docs
              .map((d) => d.data() as CommentItem)
              .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
          ),
        (err) => handleFirestoreError(err, OperationType.LIST, 'comments')
      ),
      onSnapshot(
        collection(db, 'battles'),
        (snap) =>
          setBattles(
            snap.docs
              .map((d) => d.data() as Battle)
              .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
          ),
        (err) => handleFirestoreError(err, OperationType.LIST, 'battles')
      ),
      onSnapshot(
        collection(db, 'teams'),
        (snap) => setTeams(snap.docs.map((d) => d.data() as Team)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'teams')
      ),
      onSnapshot(
        query(collection(db, 'ads'), where('active', '==', true)),
        (snap) => setAds(snap.docs.map((d) => d.data() as AdPlacement)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'ads')
      ),
    ];

    return () => unsubs.forEach((u) => u());
  }, []);

  // Auth state + private user-scoped listeners
  useEffect(() => {
    let privateUnsubs: (() => void)[] = [];

    const clearPrivate = () => {
      privateUnsubs.forEach((u) => u());
      privateUnsubs = [];
      setAccount(null);
      setProfile(null);
      setFirestoreNotifications([]);
      setSupabaseNotifications([]);
      setFirestoreLikedIds(new Set());
      setSupabaseLikedIds(new Set());
      setBookmarkedIds(new Set());
      setFirestoreVotedSubmissionIds(new Set());
      setSupabaseVotedSubmissionIds(new Set());
      setVotedBattleIds(new Set());
      setFirestoreFollowingIds(new Set());
      setInviteUses(0);
      setMyReportsCount(0);
      setDirectMessages([]);
    };

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      clearPrivate();
      setFirebaseUser(user);
      if (!user) return;

      void pingMonthlyActiveUser();
      void fetchMySupabaseEngagements().then(({ likedIds: sbLikes, votedIds: sbVotes, bookmarkedIds: sbMarks }) => {
        setSupabaseLikedIds(new Set(sbLikes));
        setSupabaseVotedSubmissionIds(new Set(sbVotes));
        setBookmarkedIds(new Set(sbMarks));
      });
      void fetchMySupabaseNotifications()
        .then((sbNotifs) => setSupabaseNotifications(sbNotifs))
        .catch(() => {});
      void fetchMyDirectMessages()
        .then((sbDms) => setDirectMessages(sbDms))
        .catch(() => {});

      try {
        const res = await apiRequest<{
          account: UserAccount;
          profile: PublicProfile;
          referralApplied?: boolean;
        }>('/api/auth/bootstrap', {
          method: 'POST',
          body: { inviteCode: pendingInviteCode },
        });
        setAccount(res.account);
        setProfile(res.profile);
        // Sync signed-in user's profile to Supabase for searchable directory & follow lists
        void upsertSupabaseProfile(res.profile)
          .then(() => fetchSupabaseProfiles().then(setSupabaseProfiles).catch(() => {}))
          .catch(() => {});
        if (res.referralApplied) {
          notify('Friend invite redeemed! You earned +100 bonus XP.');
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not sync player profile.', true);
      }

      privateUnsubs = [
        onSnapshot(
          doc(db, 'users', user.uid),
          (snap) => {
            if (snap.exists()) setAccount(snap.data() as UserAccount);
          },
          (err) => handleFirestoreError(err, OperationType.GET, `users/${user.uid}`)
        ),
        onSnapshot(
          doc(db, 'publicProfiles', user.uid),
          (snap) => {
            if (snap.exists()) {
              const p = snap.data() as PublicProfile;
              setProfile((prev) => {
                if (prev?.updatedAt && p.updatedAt && prev.updatedAt > p.updatedAt) return prev;
                return p;
              });
            }
          },
          (err) => handleFirestoreError(err, OperationType.GET, `publicProfiles/${user.uid}`)
        ),
        onSnapshot(
          query(collection(db, 'notifications'), where('userId', '==', user.uid)),
          (snap) =>
            setFirestoreNotifications(
              snap.docs
                .map((d) => ({ ...(d.data() as NotificationItem), source: 'firestore' as const }))
                .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
            ),
          (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
        ),
        onSnapshot(
          query(collection(db, 'likes'), where('userId', '==', user.uid)),
          (snap) => setFirestoreLikedIds(new Set(snap.docs.map((d) => String(d.data().submissionId)))),
          (err) => handleFirestoreError(err, OperationType.LIST, 'likes')
        ),
        onSnapshot(
          query(collection(db, 'votes'), where('voterId', '==', user.uid)),
          (snap) => {
            const subSet = new Set<string>();
            const batSet = new Set<string>();
            snap.docs.forEach((d) => {
              const v = d.data();
              if (v.targetType === 'submission') subSet.add(String(v.targetId));
              if (v.targetType === 'battle') batSet.add(String(v.targetId));
            });
            setFirestoreVotedSubmissionIds(subSet);
            setVotedBattleIds(batSet);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'votes')
        ),
        onSnapshot(
          query(collection(db, 'follows'), where('followerId', '==', user.uid)),
          (snap) => setFirestoreFollowingIds(new Set(snap.docs.map((d) => String(d.data().followingId)))),
          (err) => handleFirestoreError(err, OperationType.LIST, 'follows')
        ),
        onSnapshot(
          query(collection(db, 'invites'), where('inviterId', '==', user.uid)),
          (snap) => {
            const total = snap.docs.reduce((sum, d) => sum + (Number(d.data().usesCount) || 0), 0);
            setInviteUses(total);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'invites')
        ),
        onSnapshot(
          query(collection(db, 'reports'), where('reporterId', '==', user.uid)),
          (snap) => setMyReportsCount(snap.size),
          (err) => handleFirestoreError(err, OperationType.LIST, 'reports')
        ),
      ];
    });

    return () => {
      clearPrivate();
      unsubAuth();
    };
  }, [pendingInviteCode]);

  const ensureSignedIn = async (): Promise<boolean> => {
    if (auth.currentUser) return true;
    setAuthBanner(null);
    const res = await signInWithGoogle();
    if (!res.ok) {
      if (res.needsExternalBrowser && res.standaloneUrl) {
        setAuthBanner({
          msg: 'Popup sign-in was blocked in this preview window. Open CloutQuest in a full browser tab to sign in with Google.',
          url: res.standaloneUrl,
        });
      } else if (res.error) {
        notify(res.error, true);
      }
      return false;
    }
    return true;
  };

  // Merge direct-storage Supabase videos with existing Firestore entries (deduplicated, newest first)
  const submissions = useMemo(() => {
    const byId = new Map<string, Submission>();
    for (const s of firestoreSubmissions) byId.set(s.id, s);
    for (const v of supabaseVideos) byId.set(v.id, v);
    return Array.from(byId.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [firestoreSubmissions, supabaseVideos]);

  // Merge Firestore & Supabase creator profiles (+ fallback from submissions so every author is clickable!)
  const profiles = useMemo(() => {
    const byUid = new Map<string, PublicProfile>();
    for (const p of firestoreProfiles) {
      if (p?.uid) byUid.set(p.uid, p);
    }
    for (const p of supabaseProfiles) {
      if (!p?.uid) continue;
      const existing = byUid.get(p.uid);
      if (!existing) {
        byUid.set(p.uid, p);
      } else {
        const useSbMeta = (p.updatedAt || '') >= (existing.updatedAt || '');
        byUid.set(p.uid, {
          ...existing,
          displayName: useSbMeta ? p.displayName : existing.displayName,
          handle: useSbMeta ? p.handle : existing.handle,
          bio: useSbMeta ? p.bio : existing.bio,
          avatarUrl: (useSbMeta ? p.avatarUrl : existing.avatarUrl) || existing.avatarUrl || p.avatarUrl,
          bannerTheme: useSbMeta ? p.bannerTheme : existing.bannerTheme,
          favoriteCategory: useSbMeta ? p.favoriteCategory : existing.favoriteCategory,
          xp: Math.max(existing.xp || 0, p.xp || 0),
          weeklyXp: Math.max(existing.weeklyXp || 0, p.weeklyXp || 0),
          level: Math.max(existing.level || 1, p.level || 1),
          streakCount: Math.max(existing.streakCount || 0, p.streakCount || 0),
          longestStreak: Math.max(existing.longestStreak || 0, p.longestStreak || 0),
          battleWins: Math.max(existing.battleWins || 0, p.battleWins || 0),
          battleLosses: Math.max(existing.battleLosses || 0, p.battleLosses || 0),
          badges: Array.from(new Set([...(existing.badges || []), ...(p.badges || [])])),
        });
      }
    }
    if (profile?.uid) {
      const existing = byUid.get(profile.uid);
      byUid.set(profile.uid, existing ? { ...existing, ...profile } : profile);
    }
    for (const s of submissions) {
      if (s.authorId && !byUid.has(s.authorId)) {
        byUid.set(s.authorId, {
          uid: s.authorId,
          displayName: s.authorName || 'Creator',
          handle: s.authorHandle || `player_${s.authorId.slice(0, 6).toLowerCase()}`,
          bio: 'CloutQuest creator',
          favoriteCategory: s.category || 'Creativity',
          avatarUrl: s.authorAvatar || '',
          bannerTheme: 'obsidian-purple',
          xp: 100,
          weeklyXp: 100,
          level: 2,
          rankTitle: 'Rookie Contender',
          streakCount: 0,
          longestStreak: 0,
          badges: ['founder-member'],
          followersCount: 0,
          followingCount: 0,
          entriesCount: 0,
          votesCastCount: 0,
          votesReceivedCount: 0,
          likesReceivedCount: 0,
          battleWins: 0,
          battleLosses: 0,
          isAdmin: false,
        });
      }
    }
    return Array.from(byUid.values());
  }, [firestoreProfiles, supabaseProfiles, profile, submissions]);

  const profileByUid = useMemo(() => {
    const map = new Map<string, PublicProfile>();
    for (const p of profiles) map.set(p.uid, p);
    return map;
  }, [profiles]);

  const globalRankByUid = useMemo(() => {
    const sorted = [...profiles].sort((a, b) => (b.xp || 0) - (a.xp || 0));
    const map: Record<string, number> = {};
    sorted.forEach((p, idx) => {
      map[p.uid] = idx + 1;
    });
    return map;
  }, [profiles]);

  // Unified Supabase follow graph (instant counts & Followers/Following lists)
  const { followerCounts, followingCounts, followersByUid, followingByUid, followingIds } = useMemo(() => {
    const edgeSet = new Set<string>();
    const edges: FollowEdge[] = [];
    for (const e of supabaseFollows) {
      const key = `${e.followerId}_${e.followingId}`;
      if (!edgeSet.has(key) && e.followerId !== e.followingId) {
        edgeSet.add(key);
        edges.push(e);
      }
    }
    if (firebaseUser) {
      firestoreFollowingIds.forEach((targetUid) => {
        const key = `${firebaseUser.uid}_${targetUid}`;
        if (!edgeSet.has(key) && firebaseUser.uid !== targetUid) {
          edgeSet.add(key);
          edges.push({ followerId: firebaseUser.uid, followingId: targetUid, createdAt: '' });
        }
      });
    }

    const fCounts: Record<string, number> = {};
    const fgCounts: Record<string, number> = {};
    const fMap: Record<string, string[]> = {};
    const fgMap: Record<string, string[]> = {};
    const myFollowing = new Set<string>();

    for (const e of edges) {
      fCounts[e.followingId] = (fCounts[e.followingId] || 0) + 1;
      fgCounts[e.followerId] = (fgCounts[e.followerId] || 0) + 1;
      if (!fMap[e.followingId]) fMap[e.followingId] = [];
      fMap[e.followingId].push(e.followerId);
      if (!fgMap[e.followerId]) fgMap[e.followerId] = [];
      fgMap[e.followerId].push(e.followingId);
      if (firebaseUser && e.followerId === firebaseUser.uid) {
        myFollowing.add(e.followingId);
      }
    }

    return {
      followerCounts: fCounts,
      followingCounts: fgCounts,
      followersByUid: fMap,
      followingByUid: fgMap,
      followingIds: myFollowing,
    };
  }, [supabaseFollows, firestoreFollowingIds, firebaseUser]);

  const totalLikesByUid = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of submissions) {
      if (s.status !== 'active') continue;
      map[s.authorId] = (map[s.authorId] || 0) + (Number(s.likeCount) || 0);
    }
    return map;
  }, [submissions]);

  const comments = useMemo(() => {
    const byId = new Map<string, CommentItem>();
    for (const c of firestoreComments) byId.set(c.id, c);
    for (const c of supabaseComments) byId.set(c.id, c);
    return Array.from(byId.values()).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  }, [firestoreComments, supabaseComments]);

  const notifications = useMemo(() => {
    const byId = new Map<string, NotificationItem>();
    for (const n of firestoreNotifications) byId.set(n.id, n);
    for (const n of supabaseNotifications) byId.set(n.id, n);
    return Array.from(byId.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [firestoreNotifications, supabaseNotifications]);

  const likedIds = useMemo(() => {
    const s = new Set<string>(firestoreLikedIds);
    supabaseLikedIds.forEach((id) => s.add(id));
    return s;
  }, [firestoreLikedIds, supabaseLikedIds]);

  const votedSubmissionIds = useMemo(() => {
    const s = new Set<string>(firestoreVotedSubmissionIds);
    supabaseVotedSubmissionIds.forEach((id) => s.add(id));
    return s;
  }, [firestoreVotedSubmissionIds, supabaseVotedSubmissionIds]);

  const isSupabaseVideoId = useCallback(
    (submissionId: string) => supabaseVideos.some((v) => v.id === submissionId),
    [supabaseVideos]
  );

  const commentsBySubmission = useMemo(() => {
    const map: Record<string, CommentItem[]> = {};
    for (const c of comments) {
      if (!map[c.submissionId]) map[c.submissionId] = [];
      map[c.submissionId].push(c);
    }
    return map;
  }, [comments]);

  const isAdmin = account?.role === 'owner' || account?.role === 'admin';
  const unreadNotifs = notifications.filter((n) => !n.read).length;
  const myTeams = teams.filter((t) => firebaseUser && t.memberIds?.includes(firebaseUser.uid));
  const mySubmissions = submissions.filter((s) => firebaseUser && s.authorId === firebaseUser.uid);
  const bookmarkedSubmissions = useMemo(
    () => submissions.filter((s) => bookmarkedIds.has(s.id)),
    [submissions, bookmarkedIds]
  );
  const sidebarAds = ads.filter((a) => a.active && a.placement === 'sidebar');

  const getActorIdentity = () => {
    const user = auth.currentUser;
    const actorName =
      profile?.displayName || user?.displayName || (user?.email ? user.email.split('@')[0] : 'Creator');
    const actorHandle =
      profile?.handle ||
      actorName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) ||
      'creator';
    const actorAvatar = profile?.avatarUrl || (user?.photoURL?.startsWith('https://') ? user.photoURL : '');
    return { actorName, actorHandle, actorAvatar };
  };

  // Detect @handle mentions in captions/comments and deliver real Supabase notifications
  const notifyMentionedUsers = useCallback(
    (text: string, contextLabel: string, targetId = '') => {
      if (!auth.currentUser) return;
      const matches = text.match(/@([a-zA-Z0-9_]{3,24})/g);
      if (!matches) return;
      const { actorName, actorHandle, actorAvatar } = getActorIdentity();
      const notifiedUids = new Set<string>();
      for (const raw of matches) {
        const handle = raw.slice(1).toLowerCase();
        const target = profiles.find((p) => (p.handle || '').toLowerCase() === handle);
        if (target && target.uid !== auth.currentUser.uid && !notifiedUids.has(target.uid)) {
          notifiedUids.add(target.uid);
          void createSupabaseNotification({
            userId: target.uid,
            type: 'mention',
            message: `${actorName} (@${actorHandle}) mentioned you in ${contextLabel}: "${text.slice(0, 120)}"`,
            actorName,
            actorHandle,
            actorAvatar,
            targetId,
          });
        }
      }
    },
    [profiles, profile]
  );

  const handleOpenProfile = (uid: string) => {
    if (!uid) return;
    if (firebaseUser && uid === firebaseUser.uid) {
      setViewingProfileUid(null);
      setActiveTab('profile');
      return;
    }
    setViewingProfileUid(uid);
  };

  const handleInstallApp = async () => {
    if (deferredInstall) {
      await deferredInstall.prompt();
      setDeferredInstall(null);
    } else {
      setShowIosInstallTip(true);
    }
  };

  // Action Handlers (backed by Supabase for social graph/videos & Cloud Run API for core games)
  const handleLike = async (submissionId: string) => {
    if (!(await ensureSignedIn())) return;
    const targetSub = submissions.find((s) => s.id === submissionId);
    if (isSupabaseVideoId(submissionId)) {
      try {
        const currentlyLiked = supabaseLikedIds.has(submissionId);
        const nowLiked = await toggleSupabaseVideoLike(submissionId, currentlyLiked);
        setSupabaseLikedIds((prev) => {
          const next = new Set(prev);
          if (nowLiked) next.add(submissionId);
          else next.delete(submissionId);
          return next;
        });
        setSupabaseVideos((prev) =>
          prev.map((v) =>
            v.id === submissionId
              ? { ...v, likeCount: Math.max(0, (v.likeCount || 0) + (nowLiked ? 1 : -1)) }
              : v
          )
        );
        if (nowLiked && targetSub && targetSub.authorId !== auth.currentUser?.uid) {
          const { actorName, actorHandle, actorAvatar } = getActorIdentity();
          void createSupabaseNotification({
            userId: targetSub.authorId,
            type: 'like',
            message: `${actorName} (@${actorHandle}) liked your video in "${targetSub.challengeTitle}".`,
            actorName,
            actorHandle,
            actorAvatar,
            targetId: submissionId,
          });
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Like failed.', true);
      }
      return;
    }
    try {
      const res = await apiRequest<{ liked: boolean }>(`/api/submissions/${submissionId}/like`, { method: 'POST' });
      if (res?.liked && targetSub && targetSub.authorId !== auth.currentUser?.uid) {
        const { actorName, actorHandle, actorAvatar } = getActorIdentity();
        void createSupabaseNotification({
          userId: targetSub.authorId,
          type: 'like',
          message: `${actorName} (@${actorHandle}) liked your photo in "${targetSub.challengeTitle}".`,
          actorName,
          actorHandle,
          actorAvatar,
          targetId: submissionId,
        });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Like failed.', true);
    }
  };

  const handleToggleBookmark = async (sub: Submission) => {
    if (!(await ensureSignedIn())) return;
    const currentlyBookmarked = bookmarkedIds.has(sub.id);
    // Optimistic update
    setBookmarkedIds((prev) => {
      const next = new Set(prev);
      if (currentlyBookmarked) next.delete(sub.id);
      else next.add(sub.id);
      return next;
    });
    try {
      const nowSaved = await toggleSupabaseBookmark(sub.id, currentlyBookmarked);
      notify(nowSaved ? 'Saved to your Bookmarks!' : 'Removed from Bookmarks.');
    } catch (err) {
      // Revert optimistic update on failure
      setBookmarkedIds((prev) => {
        const next = new Set(prev);
        if (currentlyBookmarked) next.add(sub.id);
        else next.delete(sub.id);
        return next;
      });
      notify(err instanceof Error ? err.message : 'Could not update bookmark.', true);
    }
  };

  const handleEditCaption = async (sub: Submission, nextCaption: string) => {
    if (!(await ensureSignedIn())) throw new Error('Please sign in first.');
    if (isSupabaseVideoId(sub.id)) {
      const updated = await updateSupabaseVideoCaption(sub.id, nextCaption);
      setSupabaseVideos((prev) =>
        prev.map((v) => (v.id === sub.id ? { ...v, caption: updated || nextCaption } : v))
      );
    } else {
      await apiRequest(`/api/submissions/${sub.id}`, {
        method: 'PATCH',
        body: { caption: nextCaption },
      });
      setFirestoreSubmissions((prev) =>
        prev.map((s) => (s.id === sub.id ? { ...s, caption: nextCaption } : s))
      );
    }
    notifyMentionedUsers(nextCaption, 'a caption', sub.id);
    notify('Caption updated!');
  };

  const handleDeletePost = async (sub: Submission) => {
    if (!(await ensureSignedIn())) throw new Error('Please sign in first.');
    if (isSupabaseVideoId(sub.id)) {
      await deleteSupabaseVideoEntry(sub);
      setSupabaseVideos((prev) => prev.filter((v) => v.id !== sub.id));
    } else {
      await apiRequest(`/api/submissions/${sub.id}`, { method: 'DELETE' });
      setFirestoreSubmissions((prev) => prev.filter((s) => s.id !== sub.id));
    }
    setBookmarkedIds((prev) => {
      if (!prev.has(sub.id)) return prev;
      const next = new Set(prev);
      next.delete(sub.id);
      return next;
    });
    notify('Post permanently deleted from feeds, profile, storage, and database.');
  };

  const handleVoteSubmission = async (submissionId: string, dwellMs: number) => {
    if (!(await ensureSignedIn())) return;
    if (isSupabaseVideoId(submissionId)) {
      const target = supabaseVideos.find((v) => v.id === submissionId);
      if (target && auth.currentUser && target.authorId === auth.currentUser.uid) {
        notify('You cannot vote on your own entry.', true);
        return;
      }
      if (supabaseVotedSubmissionIds.has(submissionId)) {
        notify('You already cast your verified vote on this video.', true);
        return;
      }
      if (dwellMs < 800) {
        notify('Watch the video for a moment before casting a verified vote.', true);
        return;
      }
      try {
        await castSupabaseVideoVote(submissionId);
        setSupabaseVotedSubmissionIds((prev) => new Set(prev).add(submissionId));
        setSupabaseVideos((prev) =>
          prev.map((v) => (v.id === submissionId ? { ...v, voteCount: (v.voteCount || 0) + 1 } : v))
        );
        notify('Verified vote recorded! +10 XP');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Vote rejected.', true);
      }
      return;
    }
    try {
      const res = await apiRequest<{ xpEarned: number }>('/api/votes', {
        method: 'POST',
        body: {
          targetType: 'submission',
          targetId: submissionId,
          dwellMs,
          honeypot: '',
          interactionProof: generateInteractionProof(),
        },
      });
      notify(`Verified vote recorded! +${res.xpEarned} XP`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Vote rejected.', true);
    }
  };

  const handleComment = async (submissionId: string, body: string) => {
    if (!(await ensureSignedIn())) return;
    const targetSub = submissions.find((s) => s.id === submissionId);
    const { actorName, actorHandle, actorAvatar } = getActorIdentity();
    if (isSupabaseVideoId(submissionId)) {
      try {
        await postSupabaseVideoComment(submissionId, body, actorName, actorHandle);
        setSupabaseVideos((prev) =>
          prev.map((v) => (v.id === submissionId ? { ...v, commentCount: (v.commentCount || 0) + 1 } : v))
        );
        if (targetSub && targetSub.authorId !== auth.currentUser?.uid) {
          void createSupabaseNotification({
            userId: targetSub.authorId,
            type: 'comment',
            message: `${actorName} (@${actorHandle}) commented: "${body.slice(0, 120)}"`,
            actorName,
            actorHandle,
            actorAvatar,
            targetId: submissionId,
          });
        }
        notifyMentionedUsers(body, 'a comment', submissionId);
        void refreshSupabaseFeed();
        notify('Comment posted! +5 XP');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Comment failed.', true);
      }
      return;
    }
    try {
      await apiRequest(`/api/submissions/${submissionId}/comments`, { method: 'POST', body: { body } });
      if (targetSub && targetSub.authorId !== auth.currentUser?.uid) {
        void createSupabaseNotification({
          userId: targetSub.authorId,
          type: 'comment',
          message: `${actorName} (@${actorHandle}) commented: "${body.slice(0, 120)}"`,
          actorName,
          actorHandle,
          actorAvatar,
          targetId: submissionId,
        });
      }
      notifyMentionedUsers(body, 'a comment', submissionId);
      notify('Comment posted! +5 XP');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Comment failed.', true);
    }
  };

  const handleShare = async (sub: Submission) => {
    const shareUrl = `${window.location.origin}/?entry=${sub.id}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `CloutQuest — ${sub.challengeTitle}`, text: sub.caption, url: shareUrl });
      } else {
        await navigator.clipboard.writeText(shareUrl);
        notify('Share link copied to clipboard!');
      }
      if (isSupabaseVideoId(sub.id)) {
        await incrementSupabaseVideoShare(sub.id);
        setSupabaseVideos((prev) =>
          prev.map((v) => (v.id === sub.id ? { ...v, shareCount: (v.shareCount || 0) + 1 } : v))
        );
      } else {
        await apiRequest(`/api/submissions/${sub.id}/share`, { method: 'POST', requireAuth: false });
      }
    } catch {
      notify('Share link ready: ' + shareUrl);
    }
  };

  const handleFollow = async (targetUid: string) => {
    if (!(await ensureSignedIn())) return;
    const myUid = auth.currentUser?.uid;
    if (!myUid || myUid === targetUid) return;

    const currentlyFollowing = followingIds.has(targetUid);
    // Optimistic update so follower & following counts update IMMEDIATELY
    setSupabaseFollows((prev) => {
      if (currentlyFollowing) {
        return prev.filter((e) => !(e.followerId === myUid && e.followingId === targetUid));
      }
      return [
        { followerId: myUid, followingId: targetUid, createdAt: new Date().toISOString() },
        ...prev.filter((e) => !(e.followerId === myUid && e.followingId === targetUid)),
      ];
    });
    if (currentlyFollowing && firestoreFollowingIds.has(targetUid)) {
      setFirestoreFollowingIds((prev) => {
        const next = new Set(prev);
        next.delete(targetUid);
        return next;
      });
    }

    try {
      const nowFollowing = await toggleSupabaseFollow(targetUid, currentlyFollowing);
      const targetProfile = profileByUid.get(targetUid);
      notify(
        nowFollowing
          ? `Following ${targetProfile ? `@${targetProfile.handle}` : 'creator'}!`
          : `Unfollowed ${targetProfile ? `@${targetProfile.handle}` : 'creator'}.`
      );
      if (nowFollowing) {
        const { actorName, actorHandle, actorAvatar } = getActorIdentity();
        void createSupabaseNotification({
          userId: targetUid,
          type: 'follow',
          message: `${actorName} (@${actorHandle}) started following you!`,
          actorName,
          actorHandle,
          actorAvatar,
          targetId: myUid,
        });
      }
      // Best-effort sync to legacy Firestore follows for badge tracking (never blocks!)
      void apiRequest('/api/follows', { method: 'POST', body: { targetUid } }).catch(() => {});
    } catch (err) {
      // Revert optimistic update
      void fetchSupabaseFollows().then(setSupabaseFollows).catch(() => {});
      notify(err instanceof Error ? err.message : 'Could not update follow status.', true);
    }
  };

  const handleSendGameInvite = async (targetProfile: PublicProfile, gameLabel: string, targetTab: string) => {
    if (!(await ensureSignedIn())) return;
    const { actorName, actorHandle, actorAvatar } = getActorIdentity();
    await createSupabaseNotification({
      userId: targetProfile.uid,
      type: 'game_invite',
      message: `${actorName} (@${actorHandle}) invited you to play: ${gameLabel}!`,
      actorName,
      actorHandle,
      actorAvatar,
      targetId: targetTab,
    });
    notify(`Game invitation sent to @${targetProfile.handle}!`);
  };

  const handleCreateChallenge = async (payload: {
    title: string;
    description: string;
    category: ChallengeCategory;
    type: 'daily' | 'weekly' | 'community' | 'sponsored';
    sponsorName?: string;
    durationDays: number;
  }) => {
    if (!(await ensureSignedIn())) return;
    try {
      const res = await apiRequest<{ challenge: Challenge }>('/api/challenges', {
        method: 'POST',
        body: payload,
      });
      notify(
        res.challenge.status === 'pending_approval'
          ? 'Sponsored challenge submitted for owner approval!'
          : `Challenge "${res.challenge.title}" is LIVE! (+150 XP)`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create challenge.', true);
      throw err;
    }
  };

  const handleCreateSubmission = async (payload: {
    challengeId: string;
    caption: string;
    mediaDataUrl: string;
    originalBytes: number;
    compressedBytes: number;
    teamId?: string;
  }) => {
    if (!(await ensureSignedIn())) return;
    const user = auth.currentUser;
    if (!user) return;
    const challenge = challenges.find((c) => c.id === payload.challengeId) || challenges[0];
    if (!challenge) {
      notify('Please select an active challenge.', true);
      return;
    }

    try {
      const { actorName, actorHandle, actorAvatar } = getActorIdentity();
      const created = await uploadPhotoAndInsertSupabase({
        challengeId: challenge.id,
        challengeTitle: challenge.title,
        category: challenge.category,
        authorId: user.uid,
        authorName: actorName,
        authorHandle: actorHandle,
        authorAvatar: actorAvatar,
        caption: payload.caption,
        mediaDataUrl: payload.mediaDataUrl,
        originalBytes: payload.originalBytes,
        compressedBytes: payload.compressedBytes,
        teamId: payload.teamId || '',
      });
      setSupabaseVideos((prev) => [created, ...prev.filter((v) => v.id !== created.id)]);
      void apiRequest('/api/video-xp-credit', {
        method: 'POST',
        body: { challengeId: challenge.id, teamId: payload.teamId || '' },
      }).catch(() => {});
      notifyMentionedUsers(payload.caption, 'a photo drop', created.id);
      notify(`Photo dropped to the Discovery Feed! +${Number(challenge.xpReward) || 100} XP`);
      setActiveTab('feed');
      void refreshSupabaseFeed();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Photo upload failed.', true);
      throw err;
    }
  };

  const handleCreateBattle = async (payload: {
    title: string;
    category: ChallengeCategory;
    caption: string;
    mediaDataUrl: string;
  }) => {
    if (!(await ensureSignedIn())) return;
    try {
      await apiRequest('/api/battles', { method: 'POST', body: payload });
      notify('1v1 Battle launched! Waiting for a challenger (+75 XP).');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not start battle.', true);
      throw err;
    }
  };

  const handleAcceptBattle = async (battleId: string, caption: string, mediaDataUrl: string) => {
    if (!(await ensureSignedIn())) return;
    try {
      await apiRequest(`/api/battles/${battleId}/accept`, {
        method: 'POST',
        body: { caption, mediaDataUrl },
      });
      notify('Battle locked in! Community voting is now LIVE (+75 XP).');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not accept battle.', true);
      throw err;
    }
  };

  const handleVoteBattle = async (battleId: string, choice: 'challenger' | 'opponent', dwellMs: number) => {
    if (!(await ensureSignedIn())) return;
    try {
      await apiRequest('/api/votes', {
        method: 'POST',
        body: {
          targetType: 'battle',
          targetId: battleId,
          choice,
          dwellMs,
          honeypot: '',
          interactionProof: generateInteractionProof(),
        },
      });
      notify('Verified battle vote locked in! +10 XP');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Battle vote failed.', true);
    }
  };

  const handleResolveBattle = async (battleId: string) => {
    if (!(await ensureSignedIn())) return;
    try {
      await apiRequest(`/api/battles/${battleId}/resolve`, { method: 'POST' });
      notify('Battle finalized and XP prize awarded!');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not finalize battle.', true);
    }
  };

  const handleCreateTeam = async (payload: {
    name: string;
    tag: string;
    category: ChallengeCategory;
    motto: string;
  }) => {
    if (!(await ensureSignedIn())) return;
    try {
      await apiRequest('/api/teams', { method: 'POST', body: payload });
      notify('Squad created! +120 XP');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create squad.', true);
      throw err;
    }
  };

  const handleJoinTeam = async (teamId: string) => {
    if (!(await ensureSignedIn())) return;
    try {
      await apiRequest(`/api/teams/${teamId}/join`, { method: 'POST' });
      notify('Joined squad! +80 XP');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not join squad.', true);
    }
  };

  const handleLeaveTeam = async (teamId: string) => {
    if (!(await ensureSignedIn())) return;
    try {
      await apiRequest(`/api/teams/${teamId}/leave`, { method: 'POST' });
      notify('Left squad.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not leave squad.', true);
    }
  };

  const handleClaimStreak = async () => {
    if (!(await ensureSignedIn())) return;
    try {
      const res = await apiRequest<{ alreadyClaimed: boolean; streakCount: number; xpEarned: number }>(
        '/api/streak/claim',
        { method: 'POST' }
      );
      notify(
        res.alreadyClaimed
          ? 'Daily streak already claimed today!'
          : `Day ${res.streakCount} streak! +${res.xpEarned} XP`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not claim streak.', true);
    }
  };

  const handleUpdateProfile = async (payload: {
    displayName: string;
    handle: string;
    bio: string;
    favoriteCategory: string;
    bannerTheme: PublicProfile['bannerTheme'];
    avatarUrl?: string;
  }) => {
    if (!(await ensureSignedIn())) return;
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    const updatedProfile: PublicProfile = {
      ...(profile || {
        uid,
        displayName: payload.displayName,
        handle: payload.handle,
        bio: payload.bio,
        favoriteCategory: payload.favoriteCategory,
        avatarUrl: payload.avatarUrl || '',
        bannerTheme: payload.bannerTheme,
        xp: 100,
        weeklyXp: 100,
        level: 2,
        rankTitle: 'Rookie Contender',
        streakCount: 0,
        longestStreak: 0,
        badges: ['founder-member'],
        followersCount: 0,
        followingCount: 0,
        entriesCount: 0,
        votesCastCount: 0,
        votesReceivedCount: 0,
        likesReceivedCount: 0,
        battleWins: 0,
        battleLosses: 0,
        isAdmin: false,
      }),
      displayName: payload.displayName.trim(),
      handle: payload.handle.trim().toLowerCase().replace(/^@/, ''),
      bio: payload.bio.trim(),
      favoriteCategory: payload.favoriteCategory,
      bannerTheme: payload.bannerTheme,
      avatarUrl: payload.avatarUrl || profile?.avatarUrl || '',
      updatedAt: new Date().toISOString(),
    };

    try {
      // Persist immediately in Supabase (reliable even during Firestore quota spikes) + Firestore
      await upsertSupabaseProfile(updatedProfile);
      setProfile(updatedProfile);
      setSupabaseProfiles((prev) => [updatedProfile, ...prev.filter((p) => p.uid !== uid)]);
      void apiRequest('/api/profile', { method: 'PATCH', body: payload }).catch(() => {});
      notify('Profile & bio saved!');
    } catch (err) {
      // Fallback to Cloud Run API if Supabase user_profiles SQL hasn't been run yet
      try {
        await apiRequest('/api/profile', { method: 'PATCH', body: payload });
        setProfile(updatedProfile);
        notify('Profile & bio saved!');
      } catch (apiErr) {
        notify(apiErr instanceof Error ? apiErr.message : err instanceof Error ? err.message : 'Could not update profile.', true);
        throw apiErr;
      }
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget) return;
    if (!(await ensureSignedIn())) return;
    try {
      if (reportTarget.targetType === 'submission' && isSupabaseVideoId(reportTarget.targetId)) {
        const user = auth.currentUser;
        await reportSupabaseVideo({
          targetType: 'submission',
          targetId: reportTarget.targetId,
          targetAuthorId: reportTarget.targetAuthorId,
          reporterName: profile?.displayName || user?.displayName || 'Member',
          reason: reportReason,
          details: reportDetails,
        });
      } else {
        await apiRequest('/api/reports', {
          method: 'POST',
          body: { ...reportTarget, reason: reportReason, details: reportDetails },
        });
      }
      notify('Report sent to CloutQuest moderation.');
      setReportTarget(null);
      setReportDetails('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Report failed.', true);
    }
  };

  const handleMarkAllRead = async () => {
    if (!firebaseUser) return;
    setSupabaseNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setFirestoreNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    await Promise.allSettled([
      markSupabaseNotificationsRead(),
      apiRequest('/api/notifications/read', { method: 'POST' }),
    ]);
  };

  const handleAdClick = (ad: AdPlacement) => {
    apiRequest(`/api/ads/${ad.id}/click`, { method: 'POST', requireAuth: false }).catch(() => {});
  };

  const handleChooseConsent = (choice: 'personalized' | 'non_personalized') => {
    saveConsentChoice(choice);
    setConsent(choice);
    if (adSettings.adsensePublisherId) {
      ensureAdSenseLoaded(adSettings, choice);
    }
    notify(
      choice === 'personalized'
        ? 'Ad preference saved: Personalized ads enabled.'
        : 'Ad preference saved: Non-personalized ads only.'
    );
  };

  const handleHideAd = (adKey: string) => {
    setHiddenAdIds(hideAdIdLocally(adKey));
    notify('Ad hidden from your feed.');
  };

  const handleReportAd = (adKey: string, label: string) => {
    setHiddenAdIds(hideAdIdLocally(adKey));
    notify(`Reported "${label}" to CloutQuest ad safety and hid it from your feed.`);
  };

  const myCosmetics: UserCosmetics = useMemo(() => {
    if (firebaseUser && cosmeticsByUid[firebaseUser.uid]) {
      return cosmeticsByUid[firebaseUser.uid];
    }
    return {
      uid: firebaseUser?.uid || '',
      unlockedItems: [],
      equippedFrame: '',
      equippedBadge: '',
      equippedAura: '',
      rewardedViewsCount: 0,
    };
  }, [firebaseUser, cosmeticsByUid]);

  const handleUnlockCosmetic = async (item: CosmeticItemDef) => {
    if (!(await ensureSignedIn()) || !auth.currentUser) return;
    const uid = auth.currentUser.uid;
    const next: UserCosmetics = {
      ...myCosmetics,
      uid,
      unlockedItems: Array.from(new Set([...myCosmetics.unlockedItems, item.id])),
      equippedFrame: item.slot === 'frame' ? item.id : myCosmetics.equippedFrame,
      equippedBadge: item.slot === 'badge' ? item.id : myCosmetics.equippedBadge,
      equippedAura: item.slot === 'aura' ? item.id : myCosmetics.equippedAura,
      rewardedViewsCount: (myCosmetics.rewardedViewsCount || 0) + 1,
      lastRewardAt: new Date().toISOString(),
    };
    const saved = await saveMyUserCosmetics(next);
    setCosmeticsByUid((prev) => ({ ...prev, [uid]: saved }));
    notify(`Unlocked & equipped "${item.name}"!`);
  };

  const handleEquipCosmetic = async (item: CosmeticItemDef) => {
    if (!(await ensureSignedIn()) || !auth.currentUser) return;
    const uid = auth.currentUser.uid;
    const next: UserCosmetics = {
      ...myCosmetics,
      uid,
      equippedFrame:
        item.slot === 'frame'
          ? myCosmetics.equippedFrame === item.id
            ? ''
            : item.id
          : myCosmetics.equippedFrame,
      equippedBadge:
        item.slot === 'badge'
          ? myCosmetics.equippedBadge === item.id
            ? ''
            : item.id
          : myCosmetics.equippedBadge,
      equippedAura:
        item.slot === 'aura'
          ? myCosmetics.equippedAura === item.id
            ? ''
            : item.id
          : myCosmetics.equippedAura,
    };
    const saved = await saveMyUserCosmetics(next);
    setCosmeticsByUid((prev) => ({ ...prev, [uid]: saved }));
    notify(`Updated equipped ${item.slot}.`);
  };

  const handleSendDirectMessage = async (recipientId: string, body: string) => {
    if (!(await ensureSignedIn()) || !auth.currentUser) return;
    try {
      const sent = await sendDirectMessage(recipientId, body);
      setDirectMessages((prev) => [...prev, sent]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not send message.', true);
    }
  };

  const handleMarkMessagesRead = useCallback(
    async (senderId: string) => {
      if (!firebaseUser) return;
      setDirectMessages((prev) =>
        prev.map((m) =>
          m.senderId === senderId && m.recipientId === firebaseUser.uid ? { ...m, read: true } : m
        )
      );
      await markDirectMessagesRead(senderId);
    },
    [firebaseUser]
  );

  const handleOpenMessageUser = (uid: string) => {
    setActiveMessagePartnerUid(uid);
    setActiveTab('messages');
  };

  const unreadMessagesCount = useMemo(() => {
    if (!firebaseUser) return 0;
    return directMessages.filter((m) => m.recipientId === firebaseUser.uid && !m.read).length;
  }, [directMessages, firebaseUser]);

  const xpInfo = profile ? xpProgressForLevel(profile.xp || 0, profile.level || 1) : null;

  return (
    <div className="cq-shell">
      {/* Desktop Sidebar */}
      <aside className="cq-sidebar">
        <div className="cq-brand">
          <img src="/icons/icon-192.png" alt="CloutQuest emblem" className="cq-brand-icon" />
          <div>
            <div className="cq-brand-title">CLOUTQUEST</div>
            <div className="cq-brand-sub">100% Free Arena</div>
          </div>
        </div>

        {/* Live XP HUD */}
        {profile && xpInfo ? (
          <div className="cq-hud-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 800, fontSize: '0.88rem' }}>{profile.displayName}</span>
              <span className="cq-pill gold">LVL {profile.level}</span>
            </div>
            <div style={{ fontSize: '0.74rem', color: 'var(--blue-400)' }}>
              @{profile.handle} • {profile.streakCount || 0}d streak
            </div>
            <div className="cq-xp-track">
              <div className="cq-xp-fill" style={{ width: `${xpInfo.pct}%` }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
              <span>{profile.xp.toLocaleString()} XP</span>
              <span>{xpInfo.nextXp.toLocaleString()} XP</span>
            </div>
          </div>
        ) : (
          <div className="cq-hud-card">
            <div style={{ fontWeight: 800, fontSize: '0.88rem' }}>Enter the Arena</div>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
              Sign in with Google for 100% free uploads, direct messaging, 1v1 battles, and global leaderboards.
            </p>
            <button id="sidebar-signin-btn" className="btn-glow" style={{ width: '100%' }} onClick={ensureSignedIn}>
              <LogIn size={15} /> Sign in with Google
            </button>
          </div>
        )}

        <nav className="cq-nav" aria-label="Primary Navigation">
          <button className={`cq-nav-btn ${activeTab === 'feed' ? 'active' : ''}`} onClick={() => setActiveTab('feed')}>
            <Compass size={18} /> Discovery Feed
          </button>
          <button className={`cq-nav-btn ${activeTab === 'challenges' ? 'active' : ''}`} onClick={() => setActiveTab('challenges')}>
            <Flame size={18} /> Challenges ({challenges.length})
          </button>
          <button className={`cq-nav-btn ${activeTab === 'battles' ? 'active' : ''}`} onClick={() => setActiveTab('battles')}>
            <Swords size={18} /> 1v1 Battles ({battles.length})
          </button>
          <button className={`cq-nav-btn ${activeTab === 'teams' ? 'active' : ''}`} onClick={() => setActiveTab('teams')}>
            <Users size={18} /> Squads ({teams.length})
          </button>
          <button className={`cq-nav-btn ${activeTab === 'leaderboard' ? 'active' : ''}`} onClick={() => setActiveTab('leaderboard')}>
            <Trophy size={18} /> Leaderboards
          </button>
          <button
            id="sidebar-messages-btn"
            className={`cq-nav-btn ${activeTab === 'messages' ? 'active' : ''}`}
            onClick={() => setActiveTab('messages')}
          >
            <MessageSquare size={18} /> Messages {unreadMessagesCount > 0 ? `(${unreadMessagesCount})` : ''}
          </button>
          <button className={`cq-nav-btn ${activeTab === 'analytics' ? 'active' : ''}`} onClick={() => setActiveTab('analytics')}>
            <BarChart3 size={18} /> Creator Analytics
          </button>
          <button className={`cq-nav-btn ${activeTab === 'profile' ? 'active' : ''}`} onClick={() => setActiveTab('profile')}>
            <UserIcon size={18} /> Profile &amp; Cosmetics
          </button>
          <button
            id="sidebar-advertise-btn"
            className={`cq-nav-btn ${activeTab === 'advertise' ? 'active' : ''}`}
            onClick={() => setActiveTab('advertise')}
          >
            <Megaphone size={18} /> Advertise (Business)
          </button>
          {isAdmin && (
            <button
              id="admin-nav-btn"
              className={`cq-nav-btn admin-tab ${activeTab === 'admin' ? 'active' : ''}`}
              onClick={() => setActiveTab('admin')}
            >
              <Shield size={18} /> Owner Revenue
            </button>
          )}
        </nav>

        {sidebarAds.map((ad) => (
          <div key={ad.id} className="cq-hud-card" style={{ borderColor: 'rgba(245,197,66,0.35)' }}>
            <span className="cq-pill gold" style={{ alignSelf: 'flex-start' }}>Sponsored</span>
            <div style={{ fontWeight: 700, fontSize: '0.84rem' }}>{ad.title}</div>
            <a
              href={ad.targetUrl}
              target="_blank"
              rel="noopener noreferrer sponsored"
              style={{ fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}
              onClick={() => handleAdClick(ad)}
            >
              {ad.ctaText} <ExternalLink size={12} />
            </a>
          </div>
        ))}

        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button className="btn-ghost" style={{ width: '100%', fontSize: '0.78rem' }} onClick={() => setShowPrivacyModal(true)}>
            <Lock size={13} /> Privacy &amp; Ad Choices
          </button>
          <button className="btn-ghost" style={{ width: '100%', fontSize: '0.8rem' }} onClick={handleInstallApp}>
            <Download size={14} /> Install App (iOS / Android)
          </button>
          {firebaseUser && (
            <button
              className="btn-ghost"
              style={{ width: '100%', fontSize: '0.8rem' }}
              onClick={() => signOutUser().then(() => notify('Signed out.'))}
            >
              <LogOut size={14} /> Sign Out
            </button>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div className="cq-main">
        <header className="cq-topbar">
          <div className="cq-topbar-left">
            <div className="cq-mobile-logo">
              <img src="/icons/icon-192.png" alt="CloutQuest" style={{ width: 32, height: 32, borderRadius: 8 }} />
              <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, letterSpacing: '0.04em' }}>
                CLOUTQUEST
              </span>
            </div>
            <span className="cq-pill muted" style={{ fontSize: '0.7rem' }}>
              100% Free Forever • Ad-Supported Arena
            </span>
          </div>

          <div className="cq-topbar-actions">
            <button
              id="topbar-search-btn"
              className="btn-ghost"
              style={{ padding: '8px 11px' }}
              aria-label="Search creators"
              title="Search creators"
              onClick={() => setShowUserSearch(true)}
            >
              <Search size={17} />
            </button>

            <button
              id="topbar-messages-btn"
              className="btn-ghost"
              style={{ position: 'relative', padding: '8px 11px' }}
              aria-label="Open free direct messages"
              title="Free direct messages"
              onClick={() => setActiveTab('messages')}
            >
              <MessageSquare size={17} />
              {unreadMessagesCount > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: -4,
                    right: -4,
                    background: 'var(--blue-400)',
                    color: '#06060d',
                    fontSize: '0.66rem',
                    fontWeight: 800,
                    padding: '1px 6px',
                    borderRadius: 999,
                  }}
                >
                  {unreadMessagesCount}
                </span>
              )}
            </button>

            <button
              id="topbar-advertise-btn"
              className="btn-ghost"
              style={{ padding: '8px 10px' }}
              aria-label="Business Advertising Portal"
              title="Advertise your business"
              onClick={() => setActiveTab('advertise')}
            >
              <Megaphone size={16} color="#f5c542" />
            </button>

            {isAdmin && (
              <button
                className="btn-gold"
                style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                onClick={() => setActiveTab('admin')}
              >
                <Shield size={14} /> Owner
              </button>
            )}

            <button
              id="notifications-btn"
              className="btn-ghost"
              style={{ position: 'relative', padding: '8px 11px' }}
              aria-label="Open notifications"
              onClick={() => setShowNotifs(true)}
            >
              <Bell size={17} />
              {unreadNotifs > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: -4,
                    right: -4,
                    background: 'var(--danger)',
                    color: '#fff',
                    fontSize: '0.66rem',
                    fontWeight: 800,
                    padding: '1px 6px',
                    borderRadius: 999,
                  }}
                >
                  {unreadNotifs}
                </span>
              )}
            </button>

            {firebaseUser ? (
              <button className="btn-ghost" style={{ padding: '6px 12px' }} onClick={() => setActiveTab('profile')}>
                {profile?.displayName?.split(' ')[0] || 'Profile'} • LVL {profile?.level || 1}
              </button>
            ) : (
              <button id="topbar-signin-btn" className="btn-glow" style={{ padding: '8px 14px', fontSize: '0.84rem' }} onClick={ensureSignedIn}>
                <LogIn size={15} /> Sign in with Google
              </button>
            )}
          </div>
        </header>

        {authBanner && (
          <div
            role="alert"
            style={{
              margin: '12px 24px 0',
              padding: '12px 16px',
              borderRadius: 12,
              background: 'rgba(168,85,247,0.2)',
              border: '1px solid var(--purple-500)',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <span style={{ fontSize: '0.86rem' }}>{authBanner.msg}</span>
            {authBanner.url && (
              <a
                href={authBanner.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-gold"
                style={{ padding: '7px 14px', fontSize: '0.82rem' }}
              >
                Open in Browser to Sign In
              </a>
            )}
          </div>
        )}

        <main className="cq-content">
          {activeTab === 'feed' && (
            <DiscoveryFeed
              submissions={submissions}
              profiles={profiles}
              commentsBySubmission={commentsBySubmission}
              likedIds={likedIds}
              bookmarkedIds={bookmarkedIds}
              votedSubmissionIds={votedSubmissionIds}
              followingIds={followingIds}
              ads={ads}
              adSettings={adSettings}
              businessCampaigns={businessCampaigns}
              consent={consent}
              hiddenAdIds={hiddenAdIds}
              currentUserId={firebaseUser?.uid}
              currentProfile={profile}
              isAdmin={isAdmin}
              onLike={handleLike}
              onToggleBookmark={handleToggleBookmark}
              onVote={handleVoteSubmission}
              onComment={handleComment}
              onShare={handleShare}
              onFollow={handleFollow}
              onEditCaption={(sub) => setEditingCaptionSub(sub)}
              onDeletePost={(sub) => setDeletingSub(sub)}
              onSelectProfile={handleOpenProfile}
              onOpenUserSearch={() => setShowUserSearch(true)}
              onReport={(targetType, targetId, targetAuthorId) =>
                setReportTarget({ targetType, targetId, targetAuthorId })
              }
              onOpenSubmitModal={(mode = 'video') => {
                setSubmitChallengeId(undefined);
                setSubmitMode(mode);
                setShowSubmitModal(true);
              }}
              onAdClick={handleAdClick}
              onHideAd={handleHideAd}
              onReportAd={handleReportAd}
              onOpenPrivacy={() => setShowPrivacyModal(true)}
              onOpenBusinessPortal={() => setActiveTab('advertise')}
            />
          )}

          {activeTab === 'challenges' && (
            <ChallengesView
              challenges={challenges}
              ads={ads}
              isAdmin={isAdmin}
              onEnterChallenge={(c) => {
                setSubmitChallengeId(c.id);
                setSubmitMode(['Freestyle Rap', 'Dancing', 'Comedy', 'Music', 'Gaming'].includes(c.category) ? 'video' : 'photo');
                setShowSubmitModal(true);
              }}
              onCreateChallenge={handleCreateChallenge}
              onAdClick={handleAdClick}
            />
          )}

          {activeTab === 'battles' && (
            <BattlesView
              battles={battles}
              votedBattleIds={votedBattleIds}
              currentUserId={firebaseUser?.uid}
              isAdmin={isAdmin}
              onCreateBattle={handleCreateBattle}
              onAcceptBattle={handleAcceptBattle}
              onVoteBattle={handleVoteBattle}
              onResolveBattle={handleResolveBattle}
              onReport={(targetId, targetAuthorId) =>
                setReportTarget({ targetType: 'battle', targetId, targetAuthorId })
              }
            />
          )}

          {activeTab === 'teams' && (
            <TeamsView
              teams={teams}
              currentUserId={firebaseUser?.uid}
              onCreateTeam={handleCreateTeam}
              onJoinTeam={handleJoinTeam}
              onLeaveTeam={handleLeaveTeam}
            />
          )}

          {activeTab === 'leaderboard' && (
            <LeaderboardView
              profiles={profiles}
              teams={teams}
              followingIds={followingIds}
              followerCounts={followerCounts}
              currentUserId={firebaseUser?.uid}
              onFollow={handleFollow}
              onSelectProfile={handleOpenProfile}
            />
          )}

          {activeTab === 'messages' && (
            <MessagesView
              currentUserId={firebaseUser?.uid}
              profiles={profiles}
              messages={directMessages}
              initialPartnerUid={activeMessagePartnerUid}
              onSignIn={ensureSignedIn}
              onSendMessage={handleSendDirectMessage}
              onMarkRead={handleMarkMessagesRead}
              onSelectProfile={handleOpenProfile}
            />
          )}

          {activeTab === 'advertise' && (
            <BusinessAdPortalView
              currentUserId={firebaseUser?.uid}
              currentEmail={firebaseUser?.email || account?.email || ''}
              adSettings={adSettings}
              onSignIn={ensureSignedIn}
              onNotify={notify}
              onCampaignsChanged={() => void refreshSupabaseFeed()}
            />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsView profile={profile} submissions={submissions} onSignIn={ensureSignedIn} />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              account={account ? { ...account, referralCount: Math.max(account.referralCount || 0, inviteUses) } : null}
              profile={profile}
              cosmetics={myCosmetics}
              rewardedAdsEnabled={adSettings.enableRewardedAds}
              mySubmissions={mySubmissions}
              bookmarkedSubmissions={bookmarkedSubmissions}
              bookmarkedIds={bookmarkedIds}
              followersCount={firebaseUser ? followerCounts[firebaseUser.uid] || 0 : 0}
              followingCount={firebaseUser ? followingCounts[firebaseUser.uid] || 0 : 0}
              totalLikes={firebaseUser ? totalLikesByUid[firebaseUser.uid] || 0 : 0}
              globalRank={firebaseUser ? globalRankByUid[firebaseUser.uid] || 0 : 0}
              isAdmin={isAdmin}
              onSignIn={ensureSignedIn}
              onClaimStreak={handleClaimStreak}
              onUpdateProfile={handleUpdateProfile}
              onOpenFollowList={(uid, tab) => setFollowListModal({ uid, tab })}
              onOpenCosmeticVault={() => setShowCosmeticVault(true)}
              onEditCaption={(sub) => setEditingCaptionSub(sub)}
              onDeletePost={(sub) => setDeletingSub(sub)}
              onShare={handleShare}
              onToggleBookmark={handleToggleBookmark}
              onSelectProfile={handleOpenProfile}
            />
          )}

          {activeTab === 'admin' && isAdmin && (
            <AdminDashboardView
              onNotify={notify}
              onAdConfigUpdated={(next) => setAdSettings(next)}
              onCampaignsUpdated={() => void refreshSupabaseFeed()}
            />
          )}

          {/* Subtle status summary for active user reports */}
          {myReportsCount > 0 && activeTab === 'profile' && (
            <div style={{ marginTop: 14, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Moderation reports submitted by you: {myReportsCount}
            </div>
          )}

          {/* Footer compliance links for Google AdSense approval */}
          <footer
            style={{
              marginTop: 28,
              paddingTop: 14,
              borderTop: '1px solid rgba(255,255,255,0.07)',
              display: 'flex',
              flexWrap: 'wrap',
              gap: 14,
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.76rem',
              color: 'var(--text-muted)',
            }}
          >
            <span>CloutQuest • 100% Free Social Arena • Zero Subscriptions</span>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <button type="button" style={{ color: 'var(--blue-400)', fontWeight: 600 }} onClick={() => setShowPrivacyModal(true)}>
                Privacy Policy &amp; Ad Consent
              </button>
              <button type="button" style={{ color: 'var(--gold-400)', fontWeight: 600 }} onClick={() => setActiveTab('advertise')}>
                Advertise Your Business
              </button>
              <a href="/ads.txt" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--text-secondary)' }}>
                ads.txt
              </a>
            </div>
          </footer>
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="cq-mobile-nav" aria-label="Mobile Navigation">
        <button className={`cq-mobile-tab ${activeTab === 'feed' ? 'active' : ''}`} onClick={() => setActiveTab('feed')}>
          <Compass size={20} /> Feed
        </button>
        <button className={`cq-mobile-tab ${activeTab === 'challenges' ? 'active' : ''}`} onClick={() => setActiveTab('challenges')}>
          <Flame size={20} /> Quests
        </button>
        <button className={`cq-mobile-tab ${activeTab === 'battles' ? 'active' : ''}`} onClick={() => setActiveTab('battles')}>
          <Swords size={20} /> Battles
        </button>
        <button className={`cq-mobile-tab ${activeTab === 'teams' ? 'active' : ''}`} onClick={() => setActiveTab('teams')}>
          <Users size={20} /> Squads
        </button>
        <button className={`cq-mobile-tab ${activeTab === 'leaderboard' ? 'active' : ''}`} onClick={() => setActiveTab('leaderboard')}>
          <Trophy size={20} /> Ranks
        </button>
        <button className={`cq-mobile-tab ${activeTab === 'profile' ? 'active' : ''}`} onClick={() => setActiveTab('profile')}>
          <UserIcon size={20} /> Profile
        </button>
      </nav>

      {/* Submit Video or Photo Entry Modal */}
      {showSubmitModal && (
        <SubmitEntryModal
          challenges={challenges}
          myTeams={myTeams}
          currentProfile={profile}
          initialChallengeId={submitChallengeId}
          initialMode={submitMode}
          onClose={() => setShowSubmitModal(false)}
          onEnsureSignedIn={ensureSignedIn}
          onSubmitPhoto={handleCreateSubmission}
          onVideoPublished={(newSubmission, xpEarned) => {
            setSupabaseVideos((prev) => [newSubmission, ...prev.filter((v) => v.id !== newSubmission.id)]);
            notifyMentionedUsers(newSubmission.caption, 'a video drop', newSubmission.id);
            notify(`Video published to the Discovery Feed! +${xpEarned} XP`);
            setActiveTab('feed');
            void refreshSupabaseFeed();
          }}
        />
      )}

      {/* User Search Modal */}
      {showUserSearch && (
        <UserSearchModal
          profiles={profiles}
          followingIds={followingIds}
          followerCounts={followerCounts}
          currentUserId={firebaseUser?.uid}
          onClose={() => setShowUserSearch(false)}
          onFollow={handleFollow}
          onSelectProfile={handleOpenProfile}
        />
      )}

      {/* Creator Profile Modal (clickable usernames & profile pictures everywhere!) */}
      {viewingProfileUid && profileByUid.get(viewingProfileUid) && (
        <CreatorProfileModal
          creator={profileByUid.get(viewingProfileUid)!}
          cosmetics={cosmeticsByUid[viewingProfileUid] || null}
          globalRank={globalRankByUid[viewingProfileUid] || 0}
          posts={submissions.filter((s) => s.authorId === viewingProfileUid && s.status === 'active')}
          followersCount={followerCounts[viewingProfileUid] || 0}
          followingCount={followingCounts[viewingProfileUid] || 0}
          totalLikes={totalLikesByUid[viewingProfileUid] || 0}
          isFollowing={followingIds.has(viewingProfileUid)}
          isOwnProfile={firebaseUser?.uid === viewingProfileUid}
          isAdmin={isAdmin}
          bookmarkedIds={bookmarkedIds}
          challenges={challenges}
          battles={battles}
          teams={teams}
          onClose={() => setViewingProfileUid(null)}
          onFollow={handleFollow}
          onOpenFollowList={(uid, tab) => setFollowListModal({ uid, tab })}
          onMessageUser={handleOpenMessageUser}
          onSendGameInvite={handleSendGameInvite}
          onEditCaption={(sub) => setEditingCaptionSub(sub)}
          onDeletePost={(sub) => setDeletingSub(sub)}
          onShare={handleShare}
          onToggleBookmark={handleToggleBookmark}
          onReport={(sub) => setReportTarget({ targetType: 'submission', targetId: sub.id, targetAuthorId: sub.authorId })}
        />
      )}

      {/* Followers / Following List Modal */}
      {followListModal && profileByUid.get(followListModal.uid) && (
        <FollowListModal
          targetProfile={profileByUid.get(followListModal.uid)!}
          initialTab={followListModal.tab}
          followers={(followersByUid[followListModal.uid] || [])
            .map((id) => profileByUid.get(id))
            .filter((p): p is PublicProfile => Boolean(p))}
          following={(followingByUid[followListModal.uid] || [])
            .map((id) => profileByUid.get(id))
            .filter((p): p is PublicProfile => Boolean(p))}
          myFollowingIds={followingIds}
          currentUserId={firebaseUser?.uid}
          onClose={() => setFollowListModal(null)}
          onFollow={handleFollow}
          onSelectProfile={handleOpenProfile}
        />
      )}

      {/* Edit Caption Modal */}
      {editingCaptionSub && (
        <EditCaptionModal
          submission={editingCaptionSub}
          onClose={() => setEditingCaptionSub(null)}
          onSave={handleEditCaption}
        />
      )}

      {/* Permanent Delete Confirmation Modal */}
      {deletingSub && (
        <DeleteConfirmModal
          submission={deletingSub}
          onClose={() => setDeletingSub(null)}
          onConfirmDelete={handleDeletePost}
        />
      )}

      {/* Upgraded Notifications Drawer (Followers, Likes, Comments, Mentions, Game Invites) */}
      {showNotifs && (
        <div className="cq-modal-backdrop" onClick={() => setShowNotifs(false)}>
          <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem' }}>Notifications</h2>
              <div style={{ display: 'flex', gap: 8 }}>
                {unreadNotifs > 0 && (
                  <button className="btn-ghost" onClick={handleMarkAllRead}>
                    <CheckCheck size={14} /> Mark All Read
                  </button>
                )}
                <button className="btn-ghost" onClick={() => setShowNotifs(false)}><X size={16} /></button>
              </div>
            </div>

            {firebaseUser && (
              <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
                <button className={`cq-chip ${notifFilter === 'all' ? 'active' : ''}`} onClick={() => setNotifFilter('all')}>
                  All ({notifications.length})
                </button>
                <button className={`cq-chip ${notifFilter === 'social' ? 'active' : ''}`} onClick={() => setNotifFilter('social')}>
                  Social (Follows / Likes / @Mentions)
                </button>
                <button className={`cq-chip ${notifFilter === 'games' ? 'active' : ''}`} onClick={() => setNotifFilter('games')}>
                  Game Invites &amp; Arena
                </button>
              </div>
            )}

            {!firebaseUser ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                Sign in with Google to receive live follower, like, comment, @mention, and game invitation notifications.
              </p>
            ) : (() => {
                const visibleNotifs = notifications.filter((n) => {
                  if (notifFilter === 'social') return ['follow', 'like', 'comment', 'mention'].includes(n.type);
                  if (notifFilter === 'games') return ['game_invite', 'battle', 'battle_vote', 'battle_win', 'team', 'vote', 'streak', 'invite'].includes(n.type);
                  return true;
                });
                if (visibleNotifs.length === 0) {
                  return <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', padding: '16px 0' }}>No notifications in this category yet.</p>;
                }
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 380, overflowY: 'auto' }}>
                    {visibleNotifs.map((n) => {
                      const icon =
                        n.type === 'follow' ? <UserPlus size={15} color="#00e5ff" /> :
                        n.type === 'like' ? <Heart size={15} color="#ff4d6d" /> :
                        n.type === 'comment' ? <MessageCircle size={15} color="#a855f7" /> :
                        n.type === 'mention' ? <AtSign size={15} color="#00e5ff" /> :
                        n.type === 'game_invite' || n.type.startsWith('battle') ? <Swords size={15} color="#f5c542" /> :
                        <Bell size={15} color="#f5c542" />;
                      return (
                        <div
                          key={n.id}
                          style={{
                            padding: 11,
                            borderRadius: 11,
                            background: n.read ? 'rgba(255,255,255,0.03)' : 'rgba(0,229,255,0.09)',
                            border: n.read ? '1px solid rgba(255,255,255,0.07)' : '1px solid rgba(0,229,255,0.35)',
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 10,
                          }}
                        >
                          <div style={{ marginTop: 2, flexShrink: 0 }}>{icon}</div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: '0.86rem', color: 'var(--text-primary)' }}>{n.message}</div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                                {new Date(n.createdAt).toLocaleString()}
                              </span>
                              {n.actorId && (
                                <button
                                  type="button"
                                  style={{ fontSize: '0.74rem', color: 'var(--blue-400)', fontWeight: 700 }}
                                  onClick={() => {
                                    setShowNotifs(false);
                                    handleOpenProfile(n.actorId!);
                                  }}
                                >
                                  View Profile
                                </button>
                              )}
                              {n.type === 'game_invite' && (
                                <button
                                  type="button"
                                  className="btn-gold"
                                  style={{ padding: '4px 10px', fontSize: '0.72rem' }}
                                  onClick={() => {
                                    setShowNotifs(false);
                                    const tab = (['battles', 'challenges', 'teams'].includes(n.targetId || '')
                                      ? n.targetId
                                      : 'battles') as ActiveTab;
                                    setActiveTab(tab);
                                  }}
                                >
                                  Join Game
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
          </div>
        </div>
      )}

      {/* Report Content Modal */}
      {reportTarget && (
        <div className="cq-modal-backdrop" onClick={() => setReportTarget(null)}>
          <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Flag size={17} color="#ff4d6d" /> Report Content
              </h2>
              <button className="btn-ghost" onClick={() => setReportTarget(null)}><X size={16} /></button>
            </div>
            <form onSubmit={handleSubmitReport}>
              <div className="cq-field">
                <label className="cq-label">Reason</label>
                <select className="cq-select" value={reportReason} onChange={(e) => setReportReason(e.target.value)}>
                  {REPORT_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              <div className="cq-field">
                <label className="cq-label">Details (Optional)</label>
                <textarea
                  className="cq-textarea"
                  rows={3}
                  maxLength={300}
                  placeholder="Provide context for the moderation team..."
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                />
              </div>
              <button type="submit" className="btn-danger" style={{ width: '100%' }}>
                Submit Moderation Report
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Install PWA Instructions Modal (iOS & Android) */}
      {showIosInstallTip && (
        <div className="cq-modal-backdrop" onClick={() => setShowIosInstallTip(false)}>
          <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem' }}>Install CloutQuest on Your Phone</h2>
              <button className="btn-ghost" onClick={() => setShowIosInstallTip(false)}><X size={16} /></button>
            </div>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: 10 }}>
              <strong>iPhone / iPad (Safari):</strong> Tap the <em>Share</em> icon at the bottom of Safari, then select <strong>Add to Home Screen</strong>.
            </p>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              <strong>Android (Chrome):</strong> Tap the browser menu (⋮) and choose <strong>Install App</strong> or <strong>Add to Home Screen</strong>.
            </p>
          </div>
        </div>
      )}

      {/* Voluntary Rewarded Cosmetic Vault Modal */}
      {showCosmeticVault && (
        <RewardedCosmeticsModal
          adSettings={adSettings}
          consent={consent}
          cosmetics={myCosmetics}
          onUnlockAndEquip={handleUnlockCosmetic}
          onEquipExisting={handleEquipCosmetic}
          onClose={() => setShowCosmeticVault(false)}
          onNotify={notify}
        />
      )}

      {/* Privacy Policy & Ad Consent Modal */}
      {showPrivacyModal && (
        <PrivacyPolicyModal
          consent={consent}
          onChoose={handleChooseConsent}
          onClose={() => setShowPrivacyModal(false)}
        />
      )}

      {/* First-visit GDPR/CCPA Privacy & Ad Consent Banner */}
      <PrivacyConsentBanner
        consent={consent}
        onChoose={handleChooseConsent}
        onOpenPolicy={() => setShowPrivacyModal(true)}
      />

      {toast && (
        <div className={`cq-toast ${toast.isError ? 'error' : ''}`} role="status">
          {toast.msg}
        </div>
      )}
    </div>
  );
}
