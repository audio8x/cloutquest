export const CHALLENGE_CATEGORIES = [
  'Music',
  'Freestyle Rap',
  'Comedy',
  'Fashion',
  'Dancing',
  'Gaming',
  'Photography',
  'Art',
  'Creativity',
] as const;

export type ChallengeCategory = (typeof CHALLENGE_CATEGORIES)[number];

export interface BadgeDef {
  id: string;
  label: string;
  description: string;
  tier: 'purple' | 'blue' | 'gold';
}

export const BADGE_CATALOG: Record<string, BadgeDef> = {
  'founder-member': { id: 'founder-member', label: 'Arena Member', description: 'Joined the CloutQuest competitive arena', tier: 'blue' },
  'first-drop': { id: 'first-drop', label: 'First Drop', description: 'Published your first challenge entry', tier: 'purple' },
  'challenge-architect': { id: 'challenge-architect', label: 'Challenge Architect', description: 'Launched a community challenge', tier: 'gold' },
  'crowd-judge': { id: 'crowd-judge', label: 'Crowd Judge', description: 'Cast 5 verified community votes', tier: 'blue' },
  'streak-3': { id: 'streak-3', label: '3-Day Flame', description: 'Claimed a 3-day daily login streak', tier: 'gold' },
  'streak-7': { id: 'streak-7', label: '7-Day Unstoppable', description: 'Claimed a 7-day daily login streak', tier: 'gold' },
  'battle-contender': { id: 'battle-contender', label: '1v1 Contender', description: 'Stepped into a head-to-head creator battle', tier: 'purple' },
  'battle-victor': { id: 'battle-victor', label: 'Battle Champion', description: 'Won a community-voted 1v1 battle', tier: 'gold' },
  'squad-player': { id: 'squad-player', label: 'Squad Player', description: 'Formed or joined a multiplayer challenge team', tier: 'blue' },
  'social-spark': { id: 'social-spark', label: 'Social Spark', description: 'Followed 3 creators in the arena', tier: 'purple' },
  'invited-challenger': { id: 'invited-challenger', label: 'Invited Challenger', description: 'Joined via a friend invitation code', tier: 'blue' },
  'squad-recruiter': { id: 'squad-recruiter', label: 'Squad Recruiter', description: 'Invited a friend who joined CloutQuest', tier: 'gold' },
};

export interface UserAccount {
  uid: string;
  email: string;
  role: 'user' | 'admin' | 'owner';
  suspended: boolean;
  lastCheckInDate: string;
  inviteCode: string;
  redeemedInviteCode: string;
  referredBy: string;
  referralCount: number;
  createdAt: string;
  updatedAt?: string;
}

export interface PublicProfile {
  uid: string;
  displayName: string;
  handle: string;
  bio: string;
  favoriteCategory: string;
  avatarUrl: string;
  bannerTheme: 'obsidian-purple' | 'cyber-blue' | 'championship-gold' | 'crimson-pulse';
  xp: number;
  weeklyXp: number;
  level: number;
  rankTitle: string;
  streakCount: number;
  longestStreak: number;
  badges: string[];
  followersCount: number;
  followingCount: number;
  entriesCount: number;
  votesCastCount: number;
  votesReceivedCount: number;
  likesReceivedCount: number;
  battleWins: number;
  battleLosses: number;
  isAdmin: boolean;
  updatedAt?: string;
}

export interface Challenge {
  id: string;
  title: string;
  description: string;
  category: ChallengeCategory;
  type: 'daily' | 'weekly' | 'community' | 'sponsored';
  status: 'active' | 'pending_approval' | 'closed';
  xpReward: number;
  sponsorName?: string;
  creatorId: string;
  creatorName: string;
  creatorHandle: string;
  entriesCount: number;
  expiresAt: string;
  createdAt: string;
}

export interface Submission {
  id: string;
  challengeId: string;
  challengeTitle: string;
  category: ChallengeCategory;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatar?: string;
  caption: string;
  mediaType: 'photo' | 'video';
  mediaDataUrl?: string;
  videoUrl?: string;
  storagePath?: string;
  posterDataUrl?: string;
  videoDurationSec?: number;
  videoMimeType?: string;
  videoChunkCount?: number;
  videoChunkSize?: number;
  hasSdVariant?: boolean;
  videoSdTotalBytes?: number;
  originalBytes?: number;
  compressedBytes?: number;
  teamId?: string;
  likeCount: number;
  voteCount: number;
  commentCount: number;
  shareCount: number;
  status: 'active' | 'hidden';
  createdAt: string;
}

export interface FollowEdge {
  followerId: string;
  followingId: string;
  createdAt: string;
}

export interface CommentItem {
  id: string;
  submissionId: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  body: string;
  createdAt: string;
}

export interface Battle {
  id: string;
  title: string;
  category: ChallengeCategory;
  status: 'open' | 'active' | 'completed';
  challengerId: string;
  challengerName: string;
  challengerHandle: string;
  challengerCaption: string;
  challengerMedia: string;
  challengerVotes: number;
  opponentId: string;
  opponentName: string;
  opponentHandle: string;
  opponentCaption: string;
  opponentMedia: string;
  opponentVotes: number;
  winnerId: string;
  xpPrize: number;
  endsAt: string;
  createdAt: string;
}

export interface Team {
  id: string;
  name: string;
  tag: string;
  category: ChallengeCategory;
  motto: string;
  captainId: string;
  captainName: string;
  memberIds: string[];
  memberNames: string[];
  maxMembers: number;
  teamXp: number;
  submissionsCount: number;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  type: string;
  message: string;
  actorName: string;
  actorId?: string;
  actorHandle?: string;
  actorAvatar?: string;
  targetId?: string;
  source?: 'supabase' | 'firestore';
  read: boolean;
  createdAt: string;
}

export interface ReportItem {
  id: string;
  targetType: 'submission' | 'battle' | 'comment';
  targetId: string;
  targetAuthorId: string;
  reporterId: string;
  reporterName: string;
  reason: string;
  details: string;
  status: 'open' | 'resolved_removed' | 'dismissed';
  createdAt: string;
}

export interface AdPlacement {
  id: string;
  title: string;
  body: string;
  ctaText: string;
  targetUrl: string;
  sponsorName: string;
  placement: 'feed' | 'challenges' | 'sidebar';
  active: boolean;
  clicks: number;
  createdAt: string;
}

export interface AdSettings {
  id: string;
  testMode: boolean;
  adsensePublisherId: string;
  adsenseFeedSlot: string;
  adsenseVideoSlot: string;
  adsenseSidebarSlot: string;
  admobIosAppId: string;
  admobAndroidAppId: string;
  admobIosRewardedUnit: string;
  admobAndroidRewardedUnit: string;
  admobIosNativeUnit: string;
  admobAndroidNativeUnit: string;
  feedAdInterval: number; // 6 to 10
  enableFeedAds: boolean;
  enableVideoAds: boolean;
  enableSidebarAds: boolean;
  enableRewardedAds: boolean;
  campaignDailyPriceCents: number;
  campaignMinDays: number;
  campaignMaxDays: number;
  updatedAt?: string;
}

export const DEFAULT_AD_SETTINGS: AdSettings = {
  id: 'global',
  testMode: true,
  adsensePublisherId: '',
  adsenseFeedSlot: '',
  adsenseVideoSlot: '',
  adsenseSidebarSlot: '',
  admobIosAppId: '',
  admobAndroidAppId: '',
  admobIosRewardedUnit: '',
  admobAndroidRewardedUnit: '',
  admobIosNativeUnit: '',
  admobAndroidNativeUnit: '',
  feedAdInterval: 7,
  enableFeedAds: true,
  enableVideoAds: true,
  enableSidebarAds: true,
  enableRewardedAds: true,
  campaignDailyPriceCents: 1500, // $15/day default
  campaignMinDays: 3,
  campaignMaxDays: 30,
};

export interface BusinessCampaign {
  id: string;
  advertiserUid: string;
  businessName: string;
  contactEmail: string;
  headline: string;
  body: string;
  ctaText: string;
  targetUrl: string;
  mediaType: 'photo' | 'video';
  mediaUrl: string;
  storagePath: string;
  placement: 'feed' | 'video_interstitial' | 'sidebar';
  durationDays: number;
  priceCents: number;
  paymentStatus: 'unpaid' | 'test_checkout' | 'paid' | 'refunded';
  stripeSessionId: string;
  approvalStatus: 'pending_review' | 'approved' | 'rejected' | 'paused' | 'completed';
  impressions: number;
  clicks: number;
  startsAt?: string;
  endsAt?: string;
  createdAt: string;
}

export interface AdTelemetryDailyRow {
  day: string;
  network: 'adsense' | 'admob' | 'business_sponsored' | 'rewarded' | 'test';
  placement: string;
  requests: number;
  impressions: number;
  clicks: number;
  verifiedRevenueCents: number;
  reportSource?: string;
}

export interface UserCosmetics {
  uid: string;
  unlockedItems: string[];
  equippedFrame: string;
  equippedBadge: string;
  equippedAura: string;
  rewardedViewsCount: number;
  lastRewardAt?: string;
  updatedAt?: string;
}

export interface DirectMessage {
  id: string;
  senderId: string;
  recipientId: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export type ActiveTab =
  | 'feed'
  | 'clout_city'
  | 'clout_records'
  | 'challenges'
  | 'battles'
  | 'teams'
  | 'leaderboard'
  | 'messages'
  | 'advertise'
  | 'analytics'
  | 'profile'
  | 'admin';

export function xpProgressForLevel(xp: number, level: number) {
  const floorXp = Math.pow(Math.max(0, level - 1), 2) * 100;
  const nextXp = Math.pow(level, 2) * 100;
  const span = Math.max(100, nextXp - floorXp);
  const current = Math.max(0, xp - floorXp);
  const pct = Math.min(100, Math.round((current / span) * 100));
  return { floorXp, nextXp, current, span, pct };
}
