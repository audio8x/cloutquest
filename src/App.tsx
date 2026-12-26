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
  fetchMySupabaseEngagements,
  fetchSupabaseVideoComments,
  fetchSupabaseVideoEntries,
  incrementSupabaseVideoShare,
  postSupabaseVideoComment,
  reportSupabaseVideo,
  toggleSupabaseVideoLike,
} from './supabase';
import {
  ActiveTab,
  AdPlacement,
  Battle,
  Challenge,
  ChallengeCategory,
  CommentItem,
  NotificationItem,
  PublicProfile,
  Submission,
  Team,
  UserAccount,
  xpProgressForLevel,
} from './types';
import { apiRequest, generateInteractionProof } from './utils/api';
import { DiscoveryFeed } from './components/DiscoveryFeed';
import { ChallengesView } from './components/ChallengesView';
import { BattlesView } from './components/BattlesView';
import { TeamsView } from './components/TeamsView';
import { LeaderboardView } from './components/LeaderboardView';
import { AnalyticsView } from './components/AnalyticsView';
import { ProfileView } from './components/ProfileView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { SubmitEntryModal } from './components/SubmitEntryModal';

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

  const [profiles, setProfiles] = useState<PublicProfile[]>([]);
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [firestoreSubmissions, setFirestoreSubmissions] = useState<Submission[]>([]);
  const [supabaseVideos, setSupabaseVideos] = useState<Submission[]>([]);
  const [firestoreComments, setFirestoreComments] = useState<CommentItem[]>([]);
  const [supabaseComments, setSupabaseComments] = useState<CommentItem[]>([]);
  const [battles, setBattles] = useState<Battle[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [ads, setAds] = useState<AdPlacement[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [firestoreLikedIds, setFirestoreLikedIds] = useState<Set<string>>(new Set());
  const [supabaseLikedIds, setSupabaseLikedIds] = useState<Set<string>>(new Set());
  const [firestoreVotedSubmissionIds, setFirestoreVotedSubmissionIds] = useState<Set<string>>(new Set());
  const [supabaseVotedSubmissionIds, setSupabaseVotedSubmissionIds] = useState<Set<string>>(new Set());
  const [votedBattleIds, setVotedBattleIds] = useState<Set<string>>(new Set());
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [inviteUses, setInviteUses] = useState<number>(0);
  const [myReportsCount, setMyReportsCount] = useState<number>(0);

  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submitChallengeId, setSubmitChallengeId] = useState<string | undefined>(undefined);
  const [submitMode, setSubmitMode] = useState<'video' | 'photo'>('video');
  const [showNotifs, setShowNotifs] = useState(false);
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

  const notify = (msg: string, isError = false) => {
    setToast({ msg, isError });
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4200);
  };

  const refreshSupabaseFeed = useCallback(async () => {
    try {
      const [videos, vidComments] = await Promise.all([
        fetchSupabaseVideoEntries(),
        fetchSupabaseVideoComments(),
      ]);
      setSupabaseVideos(videos);
      setSupabaseComments(vidComments);
    } catch {
      // Gracefully keep existing feed if Supabase policies are still initializing
    }
  }, []);

  // Capture ?invite=CODE from URL
  const pendingInviteCode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('invite') || '').trim().toUpperCase();
  }, []);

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
        (snap) => setProfiles(snap.docs.map((d) => d.data() as PublicProfile)),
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
      setNotifications([]);
      setFirestoreLikedIds(new Set());
      setSupabaseLikedIds(new Set());
      setFirestoreVotedSubmissionIds(new Set());
      setSupabaseVotedSubmissionIds(new Set());
      setVotedBattleIds(new Set());
      setFollowingIds(new Set());
      setInviteUses(0);
      setMyReportsCount(0);
    };

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      clearPrivate();
      setFirebaseUser(user);
      if (!user) return;

      void fetchMySupabaseEngagements().then(({ likedIds: sbLikes, votedIds: sbVotes }) => {
        setSupabaseLikedIds(new Set(sbLikes));
        setSupabaseVotedSubmissionIds(new Set(sbVotes));
      });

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
            if (snap.exists()) setProfile(snap.data() as PublicProfile);
          },
          (err) => handleFirestoreError(err, OperationType.GET, `publicProfiles/${user.uid}`)
        ),
        onSnapshot(
          query(collection(db, 'notifications'), where('userId', '==', user.uid)),
          (snap) =>
            setNotifications(
              snap.docs
                .map((d) => d.data() as NotificationItem)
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
          (snap) => setFollowingIds(new Set(snap.docs.map((d) => String(d.data().followingId)))),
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

  const comments = useMemo(() => {
    const byId = new Map<string, CommentItem>();
    for (const c of firestoreComments) byId.set(c.id, c);
    for (const c of supabaseComments) byId.set(c.id, c);
    return Array.from(byId.values()).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  }, [firestoreComments, supabaseComments]);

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
  const sidebarAds = ads.filter((a) => a.active && a.placement === 'sidebar');

  const handleInstallApp = async () => {
    if (deferredInstall) {
      await deferredInstall.prompt();
      setDeferredInstall(null);
    } else {
      setShowIosInstallTip(true);
    }
  };

  // Action Handlers (backed by Supabase for direct-storage videos & Cloud Run API for core features)
  const handleLike = async (submissionId: string) => {
    if (!(await ensureSignedIn())) return;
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
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Like failed.', true);
      }
      return;
    }
    try {
      await apiRequest(`/api/submissions/${submissionId}/like`, { method: 'POST' });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Like failed.', true);
    }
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
    if (isSupabaseVideoId(submissionId)) {
      try {
        const user = auth.currentUser;
        const authorName =
          profile?.displayName || user?.displayName || (user?.email ? user.email.split('@')[0] : 'Creator');
        const authorHandle =
          profile?.handle ||
          authorName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) ||
          'creator';
        await postSupabaseVideoComment(submissionId, body, authorName, authorHandle);
        setSupabaseVideos((prev) =>
          prev.map((v) => (v.id === submissionId ? { ...v, commentCount: (v.commentCount || 0) + 1 } : v))
        );
        void refreshSupabaseFeed();
        notify('Comment posted! +5 XP');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Comment failed.', true);
      }
      return;
    }
    try {
      await apiRequest(`/api/submissions/${submissionId}/comments`, { method: 'POST', body: { body } });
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
    try {
      const res = await apiRequest<{ following: boolean }>('/api/follows', {
        method: 'POST',
        body: { targetUid },
      });
      notify(res.following ? 'Following creator!' : 'Unfollowed creator.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update follow.', true);
    }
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
    try {
      const res = await apiRequest<{ xpEarned: number }>('/api/submissions', {
        method: 'POST',
        body: payload,
      });
      notify(`Entry dropped to the Discovery Feed! +${res.xpEarned} XP`);
      setActiveTab('feed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload failed.', true);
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
    try {
      await apiRequest('/api/profile', { method: 'PATCH', body: payload });
      notify('Profile customized and saved!');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update profile.', true);
      throw err;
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
    try {
      await apiRequest('/api/notifications/read', { method: 'POST' });
    } catch {
      // ignore
    }
  };

  const handleAdClick = (ad: AdPlacement) => {
    apiRequest(`/api/ads/${ad.id}/click`, { method: 'POST', requireAuth: false }).catch(() => {});
  };

  const xpInfo = profile ? xpProgressForLevel(profile.xp || 0, profile.level || 1) : null;

  return (
    <div className="cq-shell">
      {/* Desktop Sidebar */}
      <aside className="cq-sidebar">
        <div className="cq-brand">
          <img src="/icons/icon-192.png" alt="CloutQuest emblem" className="cq-brand-icon" />
          <div>
            <div className="cq-brand-title">CLOUTQUEST</div>
            <div className="cq-brand-sub">Social Arena</div>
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
              Sign in with Google to earn XP, battle 1v1, join squads, and climb global leaderboards.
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
          <button className={`cq-nav-btn ${activeTab === 'analytics' ? 'active' : ''}`} onClick={() => setActiveTab('analytics')}>
            <BarChart3 size={18} /> Creator Analytics
          </button>
          <button className={`cq-nav-btn ${activeTab === 'profile' ? 'active' : ''}`} onClick={() => setActiveTab('profile')}>
            <UserIcon size={18} /> Profile &amp; Badges
          </button>
          {isAdmin && (
            <button
              id="admin-nav-btn"
              className={`cq-nav-btn admin-tab ${activeTab === 'admin' ? 'active' : ''}`}
              onClick={() => setActiveTab('admin')}
            >
              <Shield size={18} /> Owner Dashboard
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
              rel="noopener noreferrer"
              style={{ fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}
              onClick={() => handleAdClick(ad)}
            >
              {ad.ctaText} <ExternalLink size={12} />
            </a>
          </div>
        ))}

        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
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
              Free Core Arena • No Cash Value XP
            </span>
          </div>

          <div className="cq-topbar-actions">
            {isAdmin && (
              <button
                className="btn-gold"
                style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                onClick={() => setActiveTab('admin')}
              >
                <Shield size={14} /> Admin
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
              commentsBySubmission={commentsBySubmission}
              likedIds={likedIds}
              votedSubmissionIds={votedSubmissionIds}
              followingIds={followingIds}
              ads={ads}
              currentUserId={firebaseUser?.uid}
              currentProfile={profile}
              onLike={handleLike}
              onVote={handleVoteSubmission}
              onComment={handleComment}
              onShare={handleShare}
              onFollow={handleFollow}
              onReport={(targetType, targetId, targetAuthorId) =>
                setReportTarget({ targetType, targetId, targetAuthorId })
              }
              onOpenSubmitModal={(mode = 'video') => {
                setSubmitChallengeId(undefined);
                setSubmitMode(mode);
                setShowSubmitModal(true);
              }}
              onAdClick={handleAdClick}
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
              currentUserId={firebaseUser?.uid}
              onFollow={handleFollow}
            />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsView profile={profile} submissions={submissions} onSignIn={ensureSignedIn} />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              account={account ? { ...account, referralCount: Math.max(account.referralCount || 0, inviteUses) } : null}
              profile={profile}
              mySubmissions={mySubmissions}
              onSignIn={ensureSignedIn}
              onClaimStreak={handleClaimStreak}
              onUpdateProfile={handleUpdateProfile}
            />
          )}

          {activeTab === 'admin' && isAdmin && <AdminDashboardView onNotify={notify} />}

          {/* Subtle status summary for active user reports */}
          {myReportsCount > 0 && activeTab === 'profile' && (
            <div style={{ marginTop: 14, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Moderation reports submitted by you: {myReportsCount}
            </div>
          )}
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
            notify(`Video published to the Discovery Feed! +${xpEarned} XP`);
            setActiveTab('feed');
            void refreshSupabaseFeed();
          }}
        />
      )}

      {/* Notifications Drawer */}
      {showNotifs && (
        <div className="cq-modal-backdrop" onClick={() => setShowNotifs(false)}>
          <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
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
            {!firebaseUser ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                Sign in with Google to receive live battle, vote, streak, and follower notifications.
              </p>
            ) : notifications.length === 0 ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>No notifications yet.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 360, overflowY: 'auto' }}>
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    style={{
                      padding: 11,
                      borderRadius: 11,
                      background: n.read ? 'rgba(255,255,255,0.03)' : 'rgba(0,229,255,0.09)',
                      border: n.read ? '1px solid rgba(255,255,255,0.07)' : '1px solid rgba(0,229,255,0.35)',
                    }}
                  >
                    <div style={{ fontSize: '0.86rem', color: 'var(--text-primary)' }}>{n.message}</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 4 }}>
                      {new Date(n.createdAt).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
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

      {toast && (
        <div className={`cq-toast ${toast.isError ? 'error' : ''}`} role="status">
          {toast.msg}
        </div>
      )}
    </div>
  );
}
