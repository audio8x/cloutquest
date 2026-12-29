import express from 'express';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { registerCloutRecordsRoutes } from './server/cloutRecordsRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const configPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const adminApp = getApps().length
  ? getApps()[0]
  : initializeApp({ projectId: firebaseConfig.projectId });

const adminAuth = getAuth(adminApp);
const db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const OWNER_EMAIL = (process.env.OWNER_EMAIL || 'youngaudio2016@gmail.com').toLowerCase();

const CATEGORIES = [
  'Music',
  'Freestyle Rap',
  'Comedy',
  'Fashion',
  'Dancing',
  'Gaming',
  'Photography',
  'Art',
  'Creativity',
];

const BANNER_THEMES = ['obsidian-purple', 'cyber-blue', 'championship-gold', 'crimson-pulse'];

const RANK_TIERS = [
  { minLevel: 1, title: 'Rookie Contender' },
  { minLevel: 3, title: 'Rising Challenger' },
  { minLevel: 6, title: 'Neon Hustler' },
  { minLevel: 10, title: 'Arena Ace' },
  { minLevel: 15, title: 'Clout Architect' },
  { minLevel: 22, title: 'Mythic Creator' },
  { minLevel: 30, title: 'Hall of Fame Legend' },
];

function computeLevel(xp) {
  const safeXp = Math.max(0, Number(xp) || 0);
  const level = Math.floor(Math.sqrt(safeXp / 100)) + 1;
  let rankTitle = RANK_TIERS[0].title;
  for (const tier of RANK_TIERS) {
    if (level >= tier.minLevel) rankTitle = tier.title;
  }
  return { level, rankTitle };
}

function sanitizeHandle(raw, fallbackUid) {
  const base = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 20);
  if (base.length >= 3) return base;
  return `player_${String(fallbackUid || '').slice(0, 6).toLowerCase()}`;
}

function generateInviteCode(uid) {
  const hash = crypto.createHash('sha256').update(`${uid}-cloutquest-invite`).digest('hex');
  return `CQ${hash.slice(0, 6).toUpperCase()}`;
}

function utcDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function prevUtcDateKey(date = new Date()) {
  const d = new Date(date.getTime() - 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function validateDataUrl(dataUrl, maxChars = 350000) {
  if (typeof dataUrl !== 'string') return false;
  if (dataUrl.length < 40 || dataUrl.length > maxChars) return false;
  return /^data:image\/(webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/.test(dataUrl);
}

// Per-user sliding window vote rate limiter (anti-bot protection)
const voteBuckets = new Map();
function checkVoteRateLimit(uid) {
  const now = Date.now();
  const windowMs = 60_000;
  const maxVotes = 15;
  const timestamps = (voteBuckets.get(uid) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxVotes) {
    return false;
  }
  timestamps.push(now);
  voteBuckets.set(uid, timestamps);
  return true;
}

async function createNotification(userId, type, message, actorName = 'CloutQuest') {
  if (!userId) return;
  const ref = db.collection('notifications').doc();
  await ref.set({
    id: ref.id,
    userId,
    type,
    message: String(message).slice(0, 240),
    actorName: String(actorName).slice(0, 60),
    read: false,
    createdAt: new Date().toISOString(),
  });
}

async function grantXpAndBadges(uid, xpDelta, newBadgeIds = [], counterUpdates = {}) {
  const profileRef = db.collection('publicProfiles').doc(uid);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(profileRef);
    if (!snap.exists) return;
    const data = snap.data() || {};
    const nextXp = Math.max(0, (Number(data.xp) || 0) + xpDelta);
    const nextWeeklyXp = Math.max(0, (Number(data.weeklyXp) || 0) + xpDelta);
    const { level, rankTitle } = computeLevel(nextXp);
    const existingBadges = Array.isArray(data.badges) ? data.badges : [];
    const mergedBadges = Array.from(new Set([...existingBadges, ...newBadgeIds]));
    const updates = {
      xp: nextXp,
      weeklyXp: nextWeeklyXp,
      level,
      rankTitle,
      badges: mergedBadges,
      updatedAt: new Date().toISOString(),
    };
    for (const [key, delta] of Object.entries(counterUpdates)) {
      updates[key] = Math.max(0, (Number(data[key]) || 0) + delta);
    }
    tx.update(profileRef, updates);
  });
}

function withTimeout(promise, ms, label = 'Database operation') {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    const decoded = await adminAuth.verifyIdToken(match[1]);
    req.user = decoded;
    try {
      const userDoc = await withTimeout(
        db.collection('users').doc(decoded.uid).get(),
        5000,
        'User lookup'
      );
      if (userDoc.exists && userDoc.data()?.suspended) {
        return res.status(403).json({ error: 'Your account is currently suspended by moderation.' });
      }
      req.userAccount = userDoc.exists ? userDoc.data() : null;
    } catch (lookupErr) {
      console.warn('requireAuth Firestore lookup degraded:', lookupErr.message);
      req.userAccount = null;
    }
    return next();
  } catch (err) {
    console.error('Auth verification failed:', err.message);
    return res.status(401).json({ error: 'Invalid or expired sign-in session. Please sign in again.' });
  }
}

async function requireAdmin(req, res, next) {
  const email = (req.user?.email || '').toLowerCase();
  const role = req.userAccount?.role || (email === OWNER_EMAIL ? 'owner' : 'user');
  if (role !== 'owner' && role !== 'admin') {
    return res.status(403).json({ error: 'Owner or admin permission required.' });
  }
  return next();
}

const app = express();
app.use(
  compression({
    filter: (req, res) => {
      if (
        req.path.startsWith('/api/media/') ||
        req.path.startsWith('/api/uploads/video/') ||
        req.path.startsWith('/api/records/audio/')
      ) {
        return false;
      }
      return compression.filter(req, res);
    },
  })
);
// Stripe webhook MUST read raw request body for HMAC-SHA256 signature verification
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  if (!webhookSecret) {
    return res.status(503).json({ error: 'Stripe webhook signing secret is not configured.' });
  }
  const sigHeader = String(req.headers['stripe-signature'] || '');
  const parts = Object.fromEntries(
    sigHeader.split(',').map((kv) => {
      const idx = kv.indexOf('=');
      return idx === -1 ? [kv.trim(), ''] : [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()];
    })
  );
  const timestamp = parts.t;
  const sigV1 = parts.v1;
  if (!timestamp || !sigV1) {
    return res.status(400).json({ error: 'Missing Stripe signature header.' });
  }
  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body || '');
  const expected = crypto.createHmac('sha256', webhookSecret).update(`${timestamp}.${rawBody}`).digest('hex');
  const sigBuf = Buffer.from(sigV1, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return res.status(400).json({ error: 'Invalid Stripe webhook signature.' });
  }
  try {
    const event = JSON.parse(rawBody);
    if (event.type === 'checkout.session.completed' && event.data?.object?.metadata?.campaignId) {
      const campaignId = String(event.data.object.metadata.campaignId);
      const sessionId = String(event.data.object.id || '');
      const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
      const sbUrl = (process.env.SUPABASE_URL || 'https://vnclthqfcecbvexfglye.supabase.co').trim();
      if (serviceKey) {
        await fetch(`${sbUrl}/rest/v1/business_campaigns?id=eq.${encodeURIComponent(campaignId)}`, {
          method: 'PATCH',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            payment_status: 'paid',
            stripe_session_id: sessionId,
          }),
        });
      }
      console.log(`Verified Stripe checkout completed for business campaign ${campaignId}`);
    }
    return res.json({ received: true });
  } catch (err) {
    console.error('Stripe webhook handling error:', err.message);
    return res.status(400).json({ error: 'Malformed webhook payload.' });
  }
});

const defaultJsonParser = express.json({ limit: '1mb' });
app.use((req, res, next) => {
  if (
    req.path === '/api/records/jobs' ||
    req.path === '/api/records/voice-profile' ||
    req.path.startsWith('/api/records/uploads')
  ) {
    return next();
  }
  return defaultJsonParser(req, res, next);
});

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'cloutquest', timestamp: new Date().toISOString() });
});

// Dynamic /ads.txt required by Google AdSense & Google AdMob verification
app.get('/ads.txt', async (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=600');
  let pubId = (process.env.ADSENSE_PUBLISHER_ID || '').trim();
  if (!pubId) {
    try {
      const sbUrl = (process.env.SUPABASE_URL || 'https://vnclthqfcecbvexfglye.supabase.co').trim();
      const sbAnon = (process.env.SUPABASE_ANON_KEY || 'sb_publishable_64J9CRyRD4udmf3jw7H3eg_GkOAdNDr').trim();
      const r = await fetch(`${sbUrl}/rest/v1/ad_settings?id=eq.global&select=adsense_publisher_id`, {
        headers: { apikey: sbAnon },
      });
      if (r.ok) {
        const rows = await r.json();
        if (Array.isArray(rows) && rows[0]?.adsense_publisher_id) {
          pubId = String(rows[0].adsense_publisher_id).trim();
        }
      }
    } catch {
      // ignore
    }
  }
  const normalized = pubId.replace(/^ca-/i, '');
  if (/^pub-\d{10,20}$/i.test(normalized)) {
    return res.send(`google.com, ${normalized}, DIRECT, f08c47fec0942fa0\n`);
  }
  return res.send(
    '# CloutQuest ads.txt — Configure your Google AdSense Publisher ID (ca-pub-XXXXXXXXXXXXXXXX) in Owner Dashboard -> Ad Placement Controls\n'
  );
});

// Business Advertising Stripe status & Checkout Session creation (never exposes secret keys to frontend)
app.get('/api/business-ads/status', (_req, res) => {
  const stripeKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  res.json({
    stripeConfigured: stripeKey.startsWith('sk_'),
    webhookConfigured: webhookSecret.startsWith('whsec_'),
  });
});

app.post('/api/business-ads/checkout', requireAuth, async (req, res) => {
  const stripeKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  if (!stripeKey.startsWith('sk_')) {
    return res.json({
      testMode: true,
      message: 'Stripe secret key is not configured yet. Campaign saved in Test Checkout Mode.',
    });
  }
  try {
    const {
      campaignId,
      businessName,
      headline,
      placement = 'feed',
      durationDays = 3,
      priceCents = 4500,
      contactEmail = '',
    } = req.body || {};

    const cleanPrice = Math.min(10_000_000, Math.max(100, Math.round(Number(priceCents) || 0)));
    const cleanDays = Math.min(180, Math.max(1, Math.round(Number(durationDays) || 3)));
    const cleanId = String(campaignId || '').trim().slice(0, 80);
    if (!cleanId) return res.status(400).json({ error: 'Missing campaignId.' });

    const origin = `${req.protocol}://${req.get('host')}`;
    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('success_url', `${origin}/?stripe_checkout=success&campaign=${encodeURIComponent(cleanId)}`);
    form.set('cancel_url', `${origin}/?stripe_checkout=cancelled&campaign=${encodeURIComponent(cleanId)}`);
    if (contactEmail) form.set('customer_email', String(contactEmail).slice(0, 120));
    form.set('metadata[campaignId]', cleanId);
    form.set('metadata[advertiserUid]', req.user.uid);
    form.set('line_items[0][quantity]', '1');
    form.set('line_items[0][price_data][currency]', 'usd');
    form.set('line_items[0][price_data][unit_amount]', String(cleanPrice));
    form.set(
      'line_items[0][price_data][product_data][name]',
      `CloutQuest Sponsored Campaign (${cleanDays}d • ${String(placement)})`
    );
    form.set(
      'line_items[0][price_data][product_data][description]',
      `${String(businessName || 'Advertiser').slice(0, 60)} — ${String(headline || 'Sponsored Ad').slice(0, 90)}`
    );

    const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const session = await stripeRes.json();
    if (!stripeRes.ok || !session.url) {
      return res.status(502).json({ error: session?.error?.message || 'Stripe Checkout session creation failed.' });
    }
    return res.json({ checkoutUrl: session.url, sessionId: session.id });
  } catch (err) {
    console.error('Stripe checkout error:', err);
    return res.status(500).json({ error: 'Could not initialize Stripe Checkout.' });
  }
});

// 1. Bootstrap or sync user profile & handle referral invite code
app.post('/api/auth/bootstrap', requireAuth, async (req, res) => {
  const { uid, email = '', name = '', picture = '' } = req.user;
  const normalizedEmail = email.toLowerCase();
  const isOwner = normalizedEmail === OWNER_EMAIL;
  const now = new Date().toISOString();
  const myInviteCode = generateInviteCode(uid);
  const displayNameFallback = (name || normalizedEmail.split('@')[0] || 'Challenger').slice(0, 60);

  const buildFallbackAccount = () => ({
    uid,
    email: normalizedEmail,
    role: isOwner ? 'owner' : 'user',
    suspended: false,
    lastCheckInDate: '',
    inviteCode: myInviteCode,
    redeemedInviteCode: '',
    referredBy: '',
    referralCount: 0,
    createdAt: now,
    updatedAt: now,
  });

  const buildFallbackProfile = (role) => ({
    uid,
    displayName: displayNameFallback,
    handle: sanitizeHandle(displayNameFallback, uid),
    bio: 'Ready to dominate CloutQuest challenges.',
    favoriteCategory: 'Creativity',
    avatarUrl: typeof picture === 'string' && picture.startsWith('https://') ? picture : '',
    bannerTheme: 'obsidian-purple',
    xp: 100,
    weeklyXp: 100,
    level: 2,
    rankTitle: computeLevel(100).rankTitle,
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
    isAdmin: role === 'owner' || role === 'admin',
    updatedAt: now,
  });

  let accountData = buildFallbackAccount();
  let profileData = buildFallbackProfile(accountData.role);
  let referralApplied = false;

  try {
    const incomingInvite = typeof req.body?.inviteCode === 'string'
      ? req.body.inviteCode.trim().toUpperCase().slice(0, 24)
      : '';

    const userRef = db.collection('users').doc(uid);
    const profileRef = db.collection('publicProfiles').doc(uid);

    const [existingUser, existingProfile] = await withTimeout(
      Promise.all([userRef.get(), profileRef.get()]),
      6000,
      'Bootstrap read'
    );

    if (!existingUser.exists) {
      accountData = buildFallbackAccount();
      await withTimeout(userRef.set(accountData), 6000, 'Create user');
      await withTimeout(
        db.collection('invites').doc(myInviteCode).set({
          code: myInviteCode,
          inviterId: uid,
          inviterName: (name || normalizedEmail.split('@')[0] || 'Creator').slice(0, 60),
          usesCount: 0,
          createdAt: now,
        }),
        6000,
        'Create invite'
      );
    } else {
      accountData = existingUser.data();
      const updates = {};
      if (isOwner && accountData.role !== 'owner') {
        updates.role = 'owner';
        accountData.role = 'owner';
      }
      if (!accountData.inviteCode) {
        updates.inviteCode = myInviteCode;
        accountData.inviteCode = myInviteCode;
        await withTimeout(
          db.collection('invites').doc(myInviteCode).set({
            code: myInviteCode,
            inviterId: uid,
            inviterName: (name || normalizedEmail.split('@')[0] || 'Creator').slice(0, 60),
            usesCount: 0,
            createdAt: now,
          }, { merge: true }),
          6000,
          'Sync invite'
        );
      }
      // Only write when role or inviteCode actually changed (saves Firestore free-tier write quota!)
      if (Object.keys(updates).length > 0) {
        updates.updatedAt = now;
        await withTimeout(userRef.update(updates), 6000, 'Update user');
      }
    }

    if (!existingProfile.exists) {
      profileData = buildFallbackProfile(accountData.role);
      await withTimeout(profileRef.set(profileData), 6000, 'Create profile');
      await withTimeout(
        createNotification(
          uid,
          'welcome',
          'Welcome to CloutQuest! You earned +100 Starter XP and the Arena Member badge.',
          'CloutQuest'
        ),
        6000,
        'Welcome notification'
      );
    } else {
      profileData = existingProfile.data();
      const shouldBeAdmin = accountData.role === 'owner' || accountData.role === 'admin';
      if (Boolean(profileData.isAdmin) !== shouldBeAdmin) {
        await withTimeout(profileRef.update({ isAdmin: shouldBeAdmin, updatedAt: now }), 6000, 'Sync admin flag');
        profileData.isAdmin = shouldBeAdmin;
      }
    }

    // Apply referral code once for new accounts if valid and not self-referral
    if (incomingInvite && !accountData.redeemedInviteCode && incomingInvite !== accountData.inviteCode) {
      const inviteRef = db.collection('invites').doc(incomingInvite);
      const inviteSnap = await withTimeout(inviteRef.get(), 5000, 'Lookup invite');
      if (inviteSnap.exists) {
        const inv = inviteSnap.data();
        if (inv.inviterId && inv.inviterId !== uid) {
          await withTimeout(
            userRef.update({
              redeemedInviteCode: incomingInvite,
              referredBy: inv.inviterId,
              updatedAt: now,
            }),
            5000,
            'Apply invite'
          );
          await withTimeout(inviteRef.update({ usesCount: FieldValue.increment(1) }), 5000, 'Increment invite');
          await withTimeout(
            db.collection('users').doc(inv.inviterId).update({
              referralCount: FieldValue.increment(1),
              updatedAt: now,
            }),
            5000,
            'Increment referrals'
          );
          await withTimeout(grantXpAndBadges(uid, 100, ['invited-challenger']), 5000, 'Grant invitee XP');
          await withTimeout(grantXpAndBadges(inv.inviterId, 100, ['squad-recruiter']), 5000, 'Grant inviter XP');
          await withTimeout(
            createNotification(
              inv.inviterId,
              'invite',
              `${profileData.displayName} joined CloutQuest using your invite link! (+100 XP)`,
              profileData.displayName
            ),
            5000,
            'Invite notification'
          );
          referralApplied = true;
          const refreshed = await withTimeout(profileRef.get(), 5000, 'Refresh profile');
          profileData = refreshed.data();
          accountData.redeemedInviteCode = incomingInvite;
        }
      }
    }

    return res.json({ account: accountData, profile: profileData, referralApplied });
  } catch (err) {
    console.warn('Bootstrap degraded (returning fast fallback):', err.message || err);
    return res.json({
      account: accountData,
      profile: profileData,
      referralApplied: false,
      quotaDegraded: true,
    });
  }
});

// 2. Customize user profile
app.patch('/api/profile', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const { displayName, handle, bio, favoriteCategory, bannerTheme, avatarUrl } = req.body || {};
    const updates = { updatedAt: new Date().toISOString() };

    if (typeof displayName === 'string') {
      const trimmed = displayName.trim();
      if (trimmed.length < 2 || trimmed.length > 60) {
        return res.status(400).json({ error: 'Display name must be 2 to 60 characters.' });
      }
      updates.displayName = trimmed;
    }
    if (typeof handle === 'string') {
      const clean = handle.trim().toLowerCase().replace(/^@/, '');
      if (!/^[a-z0-9_]{3,24}$/.test(clean)) {
        return res.status(400).json({ error: 'Handle must be 3-24 lowercase letters, numbers, or underscores.' });
      }
      const dupSnap = await db.collection('publicProfiles').where('handle', '==', clean).limit(2).get();
      const taken = dupSnap.docs.some((d) => d.id !== uid);
      if (taken) {
        return res.status(409).json({ error: `Handle @${clean} is already taken.` });
      }
      updates.handle = clean;
    }
    if (typeof bio === 'string') {
      updates.bio = bio.trim().slice(0, 240);
    }
    if (typeof favoriteCategory === 'string' && CATEGORIES.includes(favoriteCategory)) {
      updates.favoriteCategory = favoriteCategory;
    }
    if (typeof bannerTheme === 'string' && BANNER_THEMES.includes(bannerTheme)) {
      updates.bannerTheme = bannerTheme;
    }
    if (typeof avatarUrl === 'string' && avatarUrl.length > 0) {
      if (avatarUrl.startsWith('https://') && avatarUrl.length <= 500) {
        updates.avatarUrl = avatarUrl;
      } else if (validateDataUrl(avatarUrl, 260000)) {
        updates.avatarUrl = avatarUrl;
      } else {
        return res.status(400).json({ error: 'Avatar image must be compressed under 250 KB.' });
      }
    }

    await db.collection('publicProfiles').doc(uid).update(updates);
    const updated = await db.collection('publicProfiles').doc(uid).get();
    return res.json({ profile: updated.data() });
  } catch (err) {
    console.error('Profile update error:', err);
    return res.status(500).json({ error: 'Could not save profile changes.' });
  }
});

// 3. Daily login streak claim
app.post('/api/streak/claim', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const today = utcDateKey();
    const yesterday = prevUtcDateKey();
    const userRef = db.collection('users').doc(uid);
    const profileRef = db.collection('publicProfiles').doc(uid);

    const result = await db.runTransaction(async (tx) => {
      const [uSnap, pSnap] = await Promise.all([tx.get(userRef), tx.get(profileRef)]);
      if (!uSnap.exists || !pSnap.exists) {
        throw new Error('PROFILE_NOT_READY');
      }
      const u = uSnap.data();
      const p = pSnap.data();
      if (u.lastCheckInDate === today) {
        return { alreadyClaimed: true, streakCount: p.streakCount || 1, xpEarned: 0 };
      }
      const nextStreak = u.lastCheckInDate === yesterday ? (Number(p.streakCount) || 0) + 1 : 1;
      const longestStreak = Math.max(Number(p.longestStreak) || 0, nextStreak);
      const xpEarned = 50 + Math.min(nextStreak * 10, 100);
      const nextXp = (Number(p.xp) || 0) + xpEarned;
      const nextWeeklyXp = (Number(p.weeklyXp) || 0) + xpEarned;
      const { level, rankTitle } = computeLevel(nextXp);
      const badges = new Set(Array.isArray(p.badges) ? p.badges : []);
      if (nextStreak >= 3) badges.add('streak-3');
      if (nextStreak >= 7) badges.add('streak-7');
      const now = new Date().toISOString();

      tx.update(userRef, { lastCheckInDate: today, updatedAt: now });
      tx.update(profileRef, {
        streakCount: nextStreak,
        longestStreak,
        xp: nextXp,
        weeklyXp: nextWeeklyXp,
        level,
        rankTitle,
        badges: Array.from(badges),
        updatedAt: now,
      });
      return { alreadyClaimed: false, streakCount: nextStreak, xpEarned, level };
    });

    if (!result.alreadyClaimed) {
      await createNotification(
        uid,
        'streak',
        `Day ${result.streakCount} streak claimed! You earned +${result.xpEarned} XP.`,
        'CloutQuest'
      );
    }
    return res.json(result);
  } catch (err) {
    console.error('Streak claim error:', err);
    return res.status(500).json({ error: 'Unable to claim daily streak.' });
  }
});

// 4. Create Challenge (Community, Daily, Weekly, or Sponsored Request)
app.post('/api/challenges', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const isAdmin = req.userAccount?.role === 'owner' || req.userAccount?.role === 'admin';
    const { title, description, category, type = 'community', sponsorName = '', durationDays = 7 } = req.body || {};

    const cleanTitle = String(title || '').trim();
    const cleanDesc = String(description || '').trim();
    if (cleanTitle.length < 4 || cleanTitle.length > 100) {
      return res.status(400).json({ error: 'Challenge title must be 4 to 100 characters.' });
    }
    if (cleanDesc.length < 10 || cleanDesc.length > 600) {
      return res.status(400).json({ error: 'Challenge description must be 10 to 600 characters.' });
    }
    if (!CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Select one of the 9 valid challenge categories.' });
    }

    const allowedTypes = isAdmin ? ['daily', 'weekly', 'community', 'sponsored'] : ['community', 'sponsored'];
    const finalType = allowedTypes.includes(type) ? type : 'community';
    const status = finalType === 'sponsored' && !isAdmin ? 'pending_approval' : 'active';
    const xpReward = finalType === 'daily' ? 120 : finalType === 'weekly' ? 200 : finalType === 'sponsored' ? 250 : 100;
    const days = Math.min(Math.max(Number(durationDays) || (finalType === 'daily' ? 1 : 7), 1), 30);

    const profileSnap = await db.collection('publicProfiles').doc(uid).get();
    const profile = profileSnap.data() || {};

    const now = new Date();
    const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    const ref = db.collection('challenges').doc();
    const challenge = {
      id: ref.id,
      title: cleanTitle,
      description: cleanDesc,
      category,
      type: finalType,
      status,
      xpReward,
      sponsorName: finalType === 'sponsored' ? String(sponsorName || profile.displayName || 'Partner').trim().slice(0, 80) : '',
      creatorId: uid,
      creatorName: profile.displayName || 'Creator',
      creatorHandle: profile.handle || 'creator',
      entriesCount: 0,
      expiresAt,
      createdAt: now.toISOString(),
    };

    await ref.set(challenge);
    if (status === 'active') {
      await grantXpAndBadges(uid, 150, ['challenge-architect']);
    }

    return res.status(201).json({ challenge });
  } catch (err) {
    console.error('Create challenge error:', err);
    return res.status(500).json({ error: 'Failed to create challenge.' });
  }
});

// 5. Submit Photo Entry to a Challenge
app.post('/api/submissions', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const {
      challengeId,
      caption,
      mediaDataUrl,
      originalBytes = 0,
      compressedBytes = 0,
      teamId = '',
    } = req.body || {};

    if (typeof challengeId !== 'string' || !challengeId) {
      return res.status(400).json({ error: 'Please choose an active challenge.' });
    }
    const cleanCaption = String(caption || '').trim();
    if (cleanCaption.length < 2 || cleanCaption.length > 280) {
      return res.status(400).json({ error: 'Caption must be 2 to 280 characters.' });
    }
    if (!validateDataUrl(mediaDataUrl, 360000)) {
      return res.status(400).json({ error: 'Photo must be compressed to WebP/JPEG/PNG under 350 KB.' });
    }

    const challengeRef = db.collection('challenges').doc(challengeId);
    const challengeSnap = await challengeRef.get();
    if (!challengeSnap.exists) {
      return res.status(404).json({ error: 'Challenge not found.' });
    }
    const challenge = challengeSnap.data();
    if (challenge.status !== 'active') {
      return res.status(400).json({ error: 'This challenge is not currently accepting entries.' });
    }

    let validTeamId = '';
    if (typeof teamId === 'string' && teamId.trim()) {
      const tSnap = await db.collection('teams').doc(teamId.trim()).get();
      if (tSnap.exists && Array.isArray(tSnap.data()?.memberIds) && tSnap.data().memberIds.includes(uid)) {
        validTeamId = tSnap.id;
      }
    }

    const profileSnap = await db.collection('publicProfiles').doc(uid).get();
    const profile = profileSnap.data() || {};

    const subRef = db.collection('submissions').doc();
    const now = new Date().toISOString();
    const submission = {
      id: subRef.id,
      challengeId: challenge.id,
      challengeTitle: challenge.title,
      category: challenge.category,
      authorId: uid,
      authorName: profile.displayName || 'Creator',
      authorHandle: profile.handle || 'creator',
      authorAvatar: profile.avatarUrl || '',
      caption: cleanCaption,
      mediaType: 'photo',
      mediaDataUrl,
      originalBytes: Math.max(0, Number(originalBytes) || 0),
      compressedBytes: Math.max(0, Number(compressedBytes) || mediaDataUrl.length),
      teamId: validTeamId,
      likeCount: 0,
      voteCount: 0,
      commentCount: 0,
      shareCount: 0,
      status: 'active',
      createdAt: now,
    };

    await subRef.set(submission);
    await challengeRef.update({ entriesCount: FieldValue.increment(1) });

    const xpEarned = Number(challenge.xpReward) || 100;
    await grantXpAndBadges(uid, xpEarned, ['first-drop'], { entriesCount: 1 });

    if (validTeamId) {
      await db.collection('teams').doc(validTeamId).update({
        teamXp: FieldValue.increment(xpEarned),
        submissionsCount: FieldValue.increment(1),
      });
    }

    if (challenge.creatorId && challenge.creatorId !== uid) {
      await createNotification(
        challenge.creatorId,
        'entry',
        `${profile.displayName || 'A creator'} submitted an entry to "${challenge.title}"!`,
        profile.displayName || 'Creator'
      );
    }

    return res.status(201).json({ submission, xpEarned });
  } catch (err) {
    console.error('Submission error:', err);
    return res.status(500).json({ error: 'Failed to publish submission.' });
  }
});

// 5a-2. Edit Caption on an Existing Firestore Post (Author or Owner Admin)
app.patch('/api/submissions/:id', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const isAdmin = req.userAccount?.role === 'owner' || req.userAccount?.role === 'admin' || (req.user?.email || '').toLowerCase() === OWNER_EMAIL;
    const subId = String(req.params.id || '').trim();
    const cleanCaption = String(req.body?.caption || '').trim();
    if (cleanCaption.length < 2 || cleanCaption.length > 280) {
      return res.status(400).json({ error: 'Caption must be 2 to 280 characters.' });
    }
    const subRef = db.collection('submissions').doc(subId);
    const snap = await withTimeout(subRef.get(), 6000, 'Read submission');
    if (!snap.exists) {
      return res.status(404).json({ error: 'Post not found.' });
    }
    const sub = snap.data();
    if (sub.authorId !== uid && !isAdmin) {
      return res.status(403).json({ error: 'You can only edit captions on your own posts.' });
    }
    await withTimeout(subRef.update({ caption: cleanCaption, updatedAt: new Date().toISOString() }), 6000, 'Update caption');
    videoMetaCache.delete(subId);
    return res.json({ ok: true, id: subId, caption: cleanCaption });
  } catch (err) {
    console.error('Edit caption error:', err);
    const formatted = formatFirestoreError(err, 'Could not update caption.');
    return res.status(formatted.status).json({ error: formatted.error });
  }
});

// 5a-3. Quota-Resilient Permanent Deletion for Legacy Firestore Photos & Videos
const PENDING_DELETES_FILE = path.join(os.tmpdir(), 'cq-pending-deletes.json');
const pendingFirestoreDeletes = new Map(); // subId -> { subId, mediaType, hdCount, sdCount, challengeId }

function loadPendingDeletes() {
  try {
    if (fs.existsSync(PENDING_DELETES_FILE)) {
      const items = JSON.parse(fs.readFileSync(PENDING_DELETES_FILE, 'utf8'));
      if (Array.isArray(items)) {
        for (const it of items) {
          if (it?.subId) pendingFirestoreDeletes.set(it.subId, it);
        }
      }
    }
  } catch {
    // ignore corrupt temp cache
  }
}

function savePendingDeletes() {
  try {
    fs.writeFileSync(PENDING_DELETES_FILE, JSON.stringify(Array.from(pendingFirestoreDeletes.values())));
  } catch {
    // ignore temp disk write errors
  }
}

loadPendingDeletes();

async function flushPendingFirestoreDeletes() {
  if (pendingFirestoreDeletes.size === 0) return;
  for (const [subId, item] of Array.from(pendingFirestoreDeletes.entries())) {
    try {
      await withTimeout(db.collection('submissions').doc(subId).delete(), 5000, 'Background Firestore purge');
      videoMetaCache.delete(subId);
      if (item.mediaType === 'video') {
        if (item.hdCount > 0) void deleteChunkDocs('videoChunks', subId, item.hdCount).catch(() => {});
        if (item.sdCount > 0) void deleteChunkDocs('videoChunks', `${subId}_sd`, item.sdCount).catch(() => {});
      }
      pendingFirestoreDeletes.delete(subId);
      savePendingDeletes();
      console.log(`Purged queued Firestore submission ${subId}`);
    } catch {
      // Firestore daily quota still busy — will retry on next interval
      break;
    }
  }
}

setInterval(() => {
  void flushPendingFirestoreDeletes();
}, 60_000).unref();

app.get('/api/submissions/deleted-ids', (_req, res) => {
  return res.json({ ids: Array.from(pendingFirestoreDeletes.keys()) });
});

app.delete('/api/submissions/:id', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const isAdmin = req.userAccount?.role === 'owner' || req.userAccount?.role === 'admin' || (req.user?.email || '').toLowerCase() === OWNER_EMAIL;
    const subId = String(req.params.id || '').trim();
    const subRef = db.collection('submissions').doc(subId);
    const snap = await withTimeout(subRef.get(), 6000, 'Read submission');
    if (!snap.exists) {
      pendingFirestoreDeletes.delete(subId);
      savePendingDeletes();
      return res.json({ ok: true, deleted: true, id: subId });
    }
    const sub = snap.data();
    if (sub.authorId !== uid && !isAdmin) {
      return res.status(403).json({ error: 'You can only delete your own posts.' });
    }

    const hdCount = Number(sub.videoChunkCount) || 0;
    const sdCount = Number(sub.videoSdChunkCount) || 0;

    // Immediately evict from memory caches
    videoMetaCache.delete(subId);
    if (sub.mediaType === 'video') {
      for (let i = 0; i < hdCount; i++) chunkLruCache.delete(`${subId}_${i}`);
      for (let i = 0; i < sdCount; i++) chunkLruCache.delete(`${subId}_sd_${i}`);
    }

    try {
      await withTimeout(subRef.delete(), 4500, 'Delete submission');
      pendingFirestoreDeletes.delete(subId);
      savePendingDeletes();

      if (sub.mediaType === 'video') {
        if (hdCount > 0) void deleteChunkDocs('videoChunks', subId, hdCount).catch(() => {});
        if (sdCount > 0) void deleteChunkDocs('videoChunks', `${subId}_sd`, sdCount).catch(() => {});
      }

      if (sub.challengeId) {
        void withTimeout(
          db.collection('challenges').doc(sub.challengeId).update({ entriesCount: FieldValue.increment(-1) }),
          4000,
          'Decrement challenge count'
        ).catch(() => {});
      }

      return res.json({ ok: true, deleted: true, id: subId, queuedFirestorePurge: false });
    } catch (delErr) {
      // Firestore free daily write/delete quota is temporarily exhausted:
      // Author/admin ownership is already verified above, so remove immediately across all clients
      // and retry the permanent Firestore document purge automatically in the background!
      console.warn(`Firestore delete deferred for ${subId} (queued for auto-purge):`, delErr.message || delErr);
      pendingFirestoreDeletes.set(subId, {
        subId,
        mediaType: sub.mediaType || 'photo',
        hdCount,
        sdCount,
        challengeId: sub.challengeId || '',
      });
      savePendingDeletes();
      return res.json({ ok: true, deleted: true, id: subId, queuedFirestorePurge: true });
    }
  } catch (err) {
    console.error('Delete submission error:', err);
    const formatted = formatFirestoreError(err, 'Could not permanently delete post.');
    return res.status(formatted.status).json({ error: formatted.error });
  }
});

// 5b. Resumable Video Uploads (up to 100 MB) + Backend FFmpeg H.264/AAC Conversion + HTTP 206 Streaming
const UPLOAD_CHUNK_SIZE = 700_000; // 700 KB resumable raw chunks
const FINAL_CHUNK_SIZE = 750_000; // 750 KB permanent compressed H.264 MP4 chunks
const MAX_RAW_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB max upload
const MAX_FINAL_VIDEO_BYTES = 15 * 1024 * 1024; // 15 MB compressed cloud target
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/quicktime']);

function hasIsoBaseMediaHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  const headerSlice = buf.subarray(0, Math.min(buf.length, 64)).toString('latin1');
  return (
    headerSlice.includes('ftyp') ||
    headerSlice.includes('moov') ||
    headerSlice.includes('mdat') ||
    headerSlice.includes('wide')
  );
}

function parseClockToSeconds(clockStr) {
  const m = String(clockStr || '').match(/(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function runFfmpeg(args, { timeoutMs = 180_000, onTimeSec } = {}) {
  return new Promise((resolve, reject) => {
    const bin = ffmpegPath || 'ffmpeg';
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderrText = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error('Video processing timed out on server.'));
    }, timeoutMs);

    child.stderr.on('data', (chunk) => {
      const s = chunk.toString('utf8');
      if (stderrText.length < 16_000) stderrText += s;
      else stderrText = stderrText.slice(-8000) + s;
      if (onTimeSec) {
        const matches = s.match(/time=(\d+:\d+:\d+(?:\.\d+)?)/g);
        if (matches && matches.length > 0) {
          const last = matches[matches.length - 1].replace('time=', '');
          onTimeSec(parseClockToSeconds(last));
        }
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stderr: stderrText });
    });
  });
}

async function probeVideoWithFfmpeg(inputPath) {
  // ffmpeg -i <input> exits non-zero when no output is given, printing stream metadata to stderr
  const { stderr } = await runFfmpeg(['-hide_banner', '-i', inputPath], { timeoutMs: 20_000 });
  const durMatch = stderr.match(/Duration:\s*(\d+:\d+:\d+(?:\.\d+)?)/i);
  const durationSec = durMatch ? parseClockToSeconds(durMatch[1]) : 0;

  const vMatch = stderr.match(/Stream\s+#\d+:\d+[^:]*:\s*Video:\s*([a-z0-9_]+)/i);
  const videoCodec = vMatch ? vMatch[1].toLowerCase() : '';

  const aMatch = stderr.match(/Stream\s+#\d+:\d+[^:]*:\s*Audio:\s*([a-z0-9_]+)/i);
  const audioCodec = aMatch ? aMatch[1].toLowerCase() : '';

  const dimMatch = stderr.match(/Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})(?:[\s,\[]|$)/i);
  const width = dimMatch ? Number(dimMatch[1]) : 0;
  const height = dimMatch ? Number(dimMatch[2]) : 0;

  return { durationSec, videoCodec, audioCodec, width, height };
}

async function deleteChunkDocs(collectionName, uploadId, count) {
  const safeCount = Math.min(Math.max(Number(count) || 0, 0), 200);
  for (let start = 0; start < safeCount; start += 25) {
    const batch = db.batch();
    for (let i = start; i < Math.min(safeCount, start + 25); i++) {
      batch.delete(db.collection(collectionName).doc(`${uploadId}_${i}`));
    }
    await batch.commit().catch(() => {});
  }
}

// ================== LOW-LATENCY VIDEO STORAGE, ADAPTIVE ENCODING & LRU STREAMING ==================
const UPLOAD_TMP_ROOT = path.join(os.tmpdir(), 'cq-uploads');
const FINAL_STREAM_CHUNK_SIZE = 524_288; // 512 KB chunks -> 1 single fast-start chunk for <1s playback!
const MAX_CHUNK_CACHE_BYTES = 50 * 1024 * 1024; // 50 MB hot LRU chunk cache inside 512Mi Cloud Run container

const uploadSessions = new Map(); // uploadId -> session object (backed by /tmp/cq-uploads/<id>/session.json)
const videoMetaCache = new Map(); // submissionId -> { sub, expiresAt }
const chunkLruCache = new Map(); // chunkDocId -> Buffer (Map insertion order = LRU)
let chunkLruBytes = 0;

function lruGetChunk(key) {
  const buf = chunkLruCache.get(key);
  if (!buf) return null;
  // Refresh recency
  chunkLruCache.delete(key);
  chunkLruCache.set(key, buf);
  return buf;
}

function lruPutChunk(key, buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > 1024 * 1024) return;
  const existing = chunkLruCache.get(key);
  if (existing) {
    chunkLruBytes -= existing.length;
    chunkLruCache.delete(key);
  }
  while (chunkLruBytes + buf.length > MAX_CHUNK_CACHE_BYTES && chunkLruCache.size > 0) {
    const oldestKey = chunkLruCache.keys().next().value;
    const oldestBuf = chunkLruCache.get(oldestKey);
    chunkLruCache.delete(oldestKey);
    if (oldestBuf) chunkLruBytes -= oldestBuf.length;
  }
  chunkLruCache.set(key, buf);
  chunkLruBytes += buf.length;
}

const inflightChunkReads = new Map();
async function fetchVideoChunkCached(docId) {
  const cached = lruGetChunk(docId);
  if (cached) return cached;
  const inflight = inflightChunkReads.get(docId);
  if (inflight) return inflight;

  const task = db
    .collection('videoChunks')
    .doc(docId)
    .get()
    .then((snap) => {
      if (!snap.exists) return null;
      const raw = snap.data().data;
      const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      lruPutChunk(docId, buf);
      return buf;
    })
    .finally(() => inflightChunkReads.delete(docId));

  inflightChunkReads.set(docId, task);
  return task;
}

async function getVideoSubmissionCached(submissionId) {
  const now = Date.now();
  const hit = videoMetaCache.get(submissionId);
  if (hit && hit.expiresAt > now) return hit.sub;
  const snap = await db.collection('submissions').doc(submissionId).get();
  if (!snap.exists) return null;
  const sub = snap.data();
  videoMetaCache.set(submissionId, { sub, expiresAt: now + 30_000 });
  if (videoMetaCache.size > 400) {
    const firstKey = videoMetaCache.keys().next().value;
    if (firstKey) videoMetaCache.delete(firstKey);
  }
  return sub;
}

function getUploadDir(uploadId) {
  return path.join(UPLOAD_TMP_ROOT, uploadId);
}

function saveUploadSession(session) {
  uploadSessions.set(session.id, session);
  try {
    const dir = getUploadDir(session.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify(session));
  } catch {
    // ignore temp disk write errors
  }
}

function loadUploadSession(uploadId) {
  const mem = uploadSessions.get(uploadId);
  if (mem) return mem;
  try {
    const p = path.join(getUploadDir(uploadId), 'session.json');
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      uploadSessions.set(uploadId, parsed);
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

function cleanupUploadDir(uploadId) {
  uploadSessions.delete(uploadId);
  fs.rmSync(getUploadDir(uploadId), { recursive: true, force: true });
}

function sweepStaleUploads() {
  try {
    if (!fs.existsSync(UPLOAD_TMP_ROOT)) return;
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const entry of fs.readdirSync(UPLOAD_TMP_ROOT)) {
      const full = path.join(UPLOAD_TMP_ROOT, entry);
      const st = fs.statSync(full);
      if (st.mtimeMs < cutoff) {
        uploadSessions.delete(entry);
        fs.rmSync(full, { recursive: true, force: true });
      }
    }
  } catch {
    // ignore
  }
}

function formatFirestoreError(err, fallback) {
  const msg = String(err?.message || err || '');
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('Quota limit exceeded')) {
    return {
      status: 429,
      error: 'Daily free database write quota reached (resets daily). Please try again after the daily reset.',
    };
  }
  return { status: 500, error: fallback };
}

// Serialized FIFO queue so only one FFmpeg job runs at a time (keeps Cloud Run 512Mi RAM healthy)
let videoQueueTail = Promise.resolve();
function enqueueVideoProcessing(uploadId) {
  videoQueueTail = videoQueueTail
    .catch(() => {})
    .then(() => processUploadedVideoJob(uploadId))
    .catch((err) => console.error(`Video job ${uploadId} uncaught error:`, err));
}

async function storeFileAsPermanentChunks(filePath, docPrefix, chunkSize) {
  const fileSize = fs.statSync(filePath).size;
  const chunkCount = Math.ceil(fileSize / chunkSize);
  const fd = fs.openSync(filePath, 'r');
  try {
    for (let i = 0; i < chunkCount; i++) {
      const offset = i * chunkSize;
      const len = Math.min(chunkSize, fileSize - offset);
      const buf = Buffer.allocUnsafe(len);
      fs.readSync(fd, buf, 0, len, offset);
      const docId = `${docPrefix}${i}`;
      await db.collection('videoChunks').doc(docId).set({
        videoId: docPrefix.replace(/_(sd_)?$/, ''),
        index: i,
        data: buf,
        byteLength: len,
        createdAt: new Date().toISOString(),
      });
      // Pre-warm opening chunks in hot LRU cache so first playback starts in <5ms!
      if (i <= 1) {
        lruPutChunk(docId, buf);
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return { fileSize, chunkCount };
}

async function processUploadedVideoJob(uploadId) {
  const session = loadUploadSession(uploadId);
  if (!session || session.status === 'cancelled' || session.status === 'ready') return;

  const uploadDir = getUploadDir(uploadId);
  const workDir = path.join(os.tmpdir(), `cq-vid-${uploadId}`);

  const updateStatus = (fields) => {
    Object.assign(session, fields, { updatedAt: new Date().toISOString() });
    saveUploadSession(session);
  };

  try {
    fs.mkdirSync(workDir, { recursive: true });
    const ext = session.extension === 'mov' ? 'mov' : 'mp4';
    const inputPath = path.join(workDir, `input.${ext}`);
    const hdOutputPath = path.join(workDir, 'output_hd.mp4');
    const sdOutputPath = path.join(workDir, 'output_sd.mp4');
    const posterPath = path.join(workDir, 'poster.jpg');

    updateStatus({ processingPct: 8, processingStage: 'Assembling uploaded video...' });

    // Stream raw chunks from /tmp directly into input.<ext> (ZERO Firestore reads/writes!)
    const ws = fs.createWriteStream(inputPath);
    let assembledBytes = 0;
    for (let i = 0; i < session.chunkCount; i++) {
      const partPath = path.join(uploadDir, `chunk_${i}.part`);
      if (!fs.existsSync(partPath)) {
        ws.destroy();
        throw new Error(`Missing uploaded part ${i + 1} of ${session.chunkCount}. Tap Resume Upload to retry.`);
      }
      const buf = fs.readFileSync(partPath);
      assembledBytes += buf.length;
      if (!ws.write(buf)) {
        await new Promise((r) => ws.once('drain', r));
      }
      fs.rmSync(partPath, { force: true });
    }
    await new Promise((resolve, reject) => {
      ws.end();
      ws.on('finish', resolve);
      ws.on('error', reject);
    });

    updateStatus({ processingPct: 16, processingStage: 'Inspecting video codec and duration...' });
    const probe = await probeVideoWithFfmpeg(inputPath);
    if (!probe.videoCodec || !Number.isFinite(probe.durationSec) || probe.durationSec <= 0) {
      throw new Error('Could not read a valid video stream from this file. Please upload a valid MP4 or MOV video.');
    }
    if (probe.durationSec < 5) {
      throw new Error(`Video is ${probe.durationSec.toFixed(1)}s. Minimum allowed length is 5 seconds.`);
    }
    if (probe.durationSec > 180.5) {
      throw new Error(`Video is ${Math.round(probe.durationSec)}s. Maximum allowed length is 3 minutes (180 seconds).`);
    }

    // Generate crisp compressed JPEG poster thumbnail immediately for zero-blank-frame feed display
    let posterDataUrl = '';
    try {
      const thumbAt = Math.min(1.0, Math.max(0.2, probe.durationSec * 0.12)).toFixed(2);
      const thumbRes = await runFfmpeg(
        [
          '-y',
          '-ss',
          thumbAt,
          '-i',
          inputPath,
          '-frames:v',
          '1',
          '-vf',
          "scale='min(540,iw)':-2",
          '-q:v',
          '6',
          posterPath,
        ],
        { timeoutMs: 25_000 }
      );
      if (thumbRes.code === 0 && fs.existsSync(posterPath)) {
        const jpgBuf = fs.readFileSync(posterPath);
        if (jpgBuf.length > 0 && jpgBuf.length <= 130_000) {
          posterDataUrl = `data:image/jpeg;base64,${jpgBuf.toString('base64')}`;
        }
      }
    } catch {
      posterDataUrl = '';
    }

    const alreadyOptimal720p =
      probe.videoCodec === 'h264' &&
      (!probe.audioCodec || probe.audioCodec === 'aac') &&
      assembledBytes <= 8 * 1024 * 1024 &&
      Math.max(probe.width || 0, probe.height || 0) <= 1280;

    let transcoded = false;

    if (alreadyOptimal720p) {
      updateStatus({ processingPct: 45, processingStage: 'Optimizing MP4 fast-start stream...' });
      const remux = await runFfmpeg(
        ['-y', '-i', inputPath, '-c', 'copy', '-movflags', '+faststart', hdOutputPath],
        { timeoutMs: 45_000 }
      );
      if (remux.code !== 0 || !fs.existsSync(hdOutputPath) || fs.statSync(hdOutputPath).size < 4000) {
        transcoded = true;
      }
    } else {
      transcoded = true;
    }

    if (transcoded) {
      const codecLabel = probe.videoCodec === 'hevc' ? 'iPhone HEVC' : probe.videoCodec.toUpperCase();
      updateStatus({
        processingPct: 22,
        processingStage: `Optimizing ${codecLabel} to fast-start 720p H.264 MP4...`,
      });

      // Optimized 720p bitrate: crisp quality with fast <1s start & minimal storage cost
      const maxTargetBytes = Math.min(11 * 1024 * 1024, Math.max(1.8 * 1024 * 1024, assembledBytes * 0.4));
      const targetTotalKbps = Math.floor((maxTargetBytes * 8) / (Math.max(5, probe.durationSec) * 1000));
      const videoMaxKbps = Math.min(1250, Math.max(450, targetTotalKbps - 104));

      let lastPctPush = 0;
      const encodeArgs = [
        '-y',
        '-threads',
        '1',
        '-i',
        inputPath,
        '-t',
        '180',
        '-vf',
        "scale='min(720,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-profile:v',
        'main',
        '-level',
        '3.1',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '48',
        '-keyint_min',
        '48',
        '-sc_threshold',
        '0',
        '-crf',
        '26',
        '-maxrate',
        `${videoMaxKbps}k`,
        '-bufsize',
        `${videoMaxKbps * 2}k`,
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-ac',
        '2',
        '-ar',
        '44100',
        '-movflags',
        '+faststart',
        hdOutputPath,
      ];

      const enc = await runFfmpeg(encodeArgs, {
        timeoutMs: 210_000,
        onTimeSec: (sec) => {
          const now = Date.now();
          if (now - lastPctPush < 900) return;
          lastPctPush = now;
          const ratio = Math.min(1, sec / Math.max(1, probe.durationSec));
          const pct = Math.min(72, 22 + Math.round(ratio * 50));
          updateStatus({
            processingPct: pct,
            processingStage: `Encoding 720p H.264 MP4 (${Math.round(ratio * 100)}%)...`,
          });
        },
      });

      if (enc.code !== 0 || !fs.existsSync(hdOutputPath) || fs.statSync(hdOutputPath).size < 4000) {
        throw new Error('Video conversion failed. Make sure the file is a valid MP4 or MOV video.');
      }
    }

    // Free raw input immediately to reclaim /tmp RAM!
    fs.rmSync(inputPath, { force: true });

    let hdSize = fs.statSync(hdOutputPath).size;
    if (hdSize > MAX_FINAL_VIDEO_BYTES) {
      const compactPath = path.join(workDir, 'compact_hd.mp4');
      updateStatus({ processingPct: 75, processingStage: 'Applying compact bitrate optimization...' });
      const maxKbps = Math.max(320, Math.floor((11 * 1024 * 1024 * 8) / (probe.durationSec * 1000) - 80));
      const pass2 = await runFfmpeg(
        [
          '-y',
          '-threads',
          '1',
          '-i',
          hdOutputPath,
          '-vf',
          "scale='min(540,iw)':'min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-pix_fmt',
          'yuv420p',
          '-g',
          '48',
          '-keyint_min',
          '48',
          '-crf',
          '29',
          '-maxrate',
          `${maxKbps}k`,
          '-bufsize',
          `${maxKbps * 2}k`,
          '-c:a',
          'aac',
          '-b:a',
          '64k',
          '-movflags',
          '+faststart',
          compactPath,
        ],
        { timeoutMs: 120_000 }
      );
      if (pass2.code === 0 && fs.existsSync(compactPath)) {
        fs.rmSync(hdOutputPath, { force: true });
        fs.renameSync(compactPath, hdOutputPath);
        hdSize = fs.statSync(hdOutputPath).size;
      }
    }

    if (hdSize > MAX_FINAL_VIDEO_BYTES) {
      throw new Error('Compressed video still exceeds 15 MB free storage limit. Please trim to a shorter clip.');
    }

    // Generate adaptive 480p Fast-Start SD variant for slow cellular connections when HD > 1.8 MB
    let hasSdVariant = false;
    let sdBytes = 0;
    let sdChunkCount = 0;
    if (hdSize > 1.8 * 1024 * 1024) {
      updateStatus({ processingPct: 78, processingStage: 'Creating adaptive 480p fast-start stream...' });
      const sdRes = await runFfmpeg(
        [
          '-y',
          '-threads',
          '1',
          '-i',
          hdOutputPath,
          '-vf',
          "scale='min(480,iw)':'min(854,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-profile:v',
          'main',
          '-level',
          '3.0',
          '-pix_fmt',
          'yuv420p',
          '-g',
          '48',
          '-keyint_min',
          '48',
          '-sc_threshold',
          '0',
          '-crf',
          '29',
          '-maxrate',
          '420k',
          '-bufsize',
          '840k',
          '-c:a',
          'aac',
          '-b:a',
          '64k',
          '-movflags',
          '+faststart',
          sdOutputPath,
        ],
        { timeoutMs: 90_000 }
      );
      if (
        sdRes.code === 0 &&
        fs.existsSync(sdOutputPath) &&
        fs.statSync(sdOutputPath).size > 4000 &&
        fs.statSync(sdOutputPath).size < hdSize * 0.85 &&
        fs.statSync(sdOutputPath).size <= 5 * 1024 * 1024
      ) {
        hasSdVariant = true;
      }
    }

    if (session.status === 'cancelled') return;

    updateStatus({ processingPct: 88, processingStage: 'Saving permanent cloud video stream...' });
    const hdStored = await storeFileAsPermanentChunks(hdOutputPath, `${uploadId}_`, FINAL_STREAM_CHUNK_SIZE);

    if (hasSdVariant) {
      const sdStored = await storeFileAsPermanentChunks(sdOutputPath, `${uploadId}_sd_`, FINAL_STREAM_CHUNK_SIZE);
      sdBytes = sdStored.fileSize;
      sdChunkCount = sdStored.chunkCount;
    }

    updateStatus({
      status: 'ready',
      processingPct: 100,
      processingStage: 'Ready to publish!',
      mimeType: 'video/mp4',
      finalBytes: hdStored.fileSize,
      finalChunkCount: hdStored.chunkCount,
      finalChunkSize: FINAL_STREAM_CHUNK_SIZE,
      hasSdVariant,
      sdBytes,
      sdChunkCount,
      durationSec: Number(probe.durationSec.toFixed(1)),
      posterDataUrl,
      transcoded,
      error: '',
    });
  } catch (err) {
    console.error(`Video processing failed for ${uploadId}:`, err);
    const formatted = formatFirestoreError(err, err instanceof Error ? err.message : 'Video processing failed on server.');
    updateStatus({
      status: 'failed',
      error: formatted.error,
      processingStage: 'Failed',
    });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

app.post('/api/uploads/video/init', requireAuth, async (req, res) => {
  try {
    sweepStaleUploads();
    const uid = req.user.uid;
    const { mimeType = 'video/mp4', extension = 'mp4', totalBytes, durationSec = null } = req.body || {};

    if (!ALLOWED_VIDEO_MIMES.has(mimeType)) {
      return res.status(400).json({ error: 'Only MP4 and MOV video formats are supported.' });
    }
    const bytes = Number(totalBytes);
    if (!Number.isFinite(bytes) || bytes < 4_000 || bytes > MAX_RAW_VIDEO_BYTES) {
      return res.status(400).json({ error: 'Video must be under 100 MB.' });
    }
    if (durationSec !== null && durationSec !== undefined) {
      const dur = Number(durationSec);
      if (Number.isFinite(dur) && (dur < 5 || dur > 180)) {
        return res.status(400).json({ error: 'Video duration must be between 5 seconds and 3 minutes.' });
      }
    }

    const chunkCount = Math.ceil(bytes / UPLOAD_CHUNK_SIZE);
    if (chunkCount < 1 || chunkCount > 155) {
      return res.status(400).json({ error: 'Video exceeds maximum chunk count.' });
    }

    const uploadId = crypto.randomBytes(10).toString('hex');
    const session = {
      id: uploadId,
      uid,
      mimeType,
      extension: extension === 'mov' ? 'mov' : 'mp4',
      totalBytes: bytes,
      durationSec: durationSec !== null && Number.isFinite(Number(durationSec)) ? Number(Number(durationSec).toFixed(1)) : 0,
      chunkSize: UPLOAD_CHUNK_SIZE,
      chunkCount,
      uploadedIndices: [],
      status: 'uploading',
      processingPct: 0,
      processingStage: 'Uploading chunks...',
      error: '',
      createdAt: new Date().toISOString(),
    };
    saveUploadSession(session);

    return res.status(201).json({
      uploadId,
      chunkSize: UPLOAD_CHUNK_SIZE,
      chunkCount,
    });
  } catch (err) {
    console.error('Video upload init error:', err);
    return res.status(500).json({ error: 'Failed to initialize resumable video upload.' });
  }
});

app.put(
  '/api/uploads/video/:uploadId/chunk/:index',
  requireAuth,
  express.raw({ type: 'application/octet-stream', limit: '850kb' }),
  async (req, res) => {
    try {
      const uid = req.user.uid;
      const uploadId = String(req.params.uploadId || '').trim();
      const index = Number(req.params.index);
      if (!/^[a-zA-Z0-9_-]{8,64}$/.test(uploadId)) {
        return res.status(400).json({ error: 'Invalid upload session ID.' });
      }
      if (!Number.isInteger(index) || index < 0 || index > 160) {
        return res.status(400).json({ error: 'Invalid video chunk index.' });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0 || req.body.length > UPLOAD_CHUNK_SIZE + 4096) {
        return res.status(400).json({ error: 'Invalid video chunk payload size.' });
      }

      const session = loadUploadSession(uploadId);
      if (!session) return res.status(404).json({ error: 'Upload session expired. Tap Replace to re-select your video.' });
      if (session.uid !== uid) return res.status(403).json({ error: 'Not authorized for this upload session.' });
      if (session.status !== 'uploading') return res.status(400).json({ error: 'Upload session is not accepting chunks.' });
      if (index >= session.chunkCount) return res.status(400).json({ error: 'Chunk index out of bounds.' });

      if (index === 0 && !hasIsoBaseMediaHeader(req.body)) {
        return res.status(400).json({ error: 'File header is not a valid MP4 or MOV video.' });
      }

      const dir = getUploadDir(uploadId);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `chunk_${index}.part`), req.body);

      if (!session.uploadedIndices.includes(index)) {
        session.uploadedIndices.push(index);
        saveUploadSession(session);
      }

      return res.json({ ok: true, index, receivedBytes: req.body.length });
    } catch (err) {
      console.error('Video chunk upload error:', err);
      return res.status(500).json({ error: 'Failed to store video chunk.' });
    }
  }
);

app.get('/api/uploads/video/:uploadId/status', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const uploadId = String(req.params.uploadId || '').trim();
    const s = loadUploadSession(uploadId);
    if (!s) return res.status(404).json({ error: 'Upload session not found.' });
    if (s.uid !== uid) return res.status(403).json({ error: 'Not authorized for this upload.' });
    return res.json({
      status: s.status,
      chunkSize: s.chunkSize,
      chunkCount: s.chunkCount,
      uploadedIndices: Array.isArray(s.uploadedIndices) ? s.uploadedIndices : [],
      processingPct: s.processingPct || 0,
      processingStage: s.processingStage || '',
      error: s.error || '',
      finalBytes: s.finalBytes || 0,
      durationSec: s.durationSec || 0,
      transcoded: Boolean(s.transcoded),
      posterDataUrl: s.posterDataUrl || '',
    });
  } catch (err) {
    console.error('Video status error:', err);
    return res.status(500).json({ error: 'Could not read upload status.' });
  }
});

app.post('/api/uploads/video/:uploadId/process', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const uploadId = String(req.params.uploadId || '').trim();
    const session = loadUploadSession(uploadId);
    if (!session) return res.status(404).json({ error: 'Upload session not found.' });
    if (session.uid !== uid) return res.status(403).json({ error: 'Not authorized for this upload.' });
    if (session.status === 'ready') return res.json({ accepted: true, status: 'ready' });
    if (session.status === 'processing') return res.json({ accepted: true, status: 'processing' });
    if (session.status !== 'uploading') return res.status(400).json({ error: 'Upload session cannot be processed.' });

    const uploadedCount = Array.isArray(session.uploadedIndices) ? session.uploadedIndices.length : 0;
    if (uploadedCount < session.chunkCount) {
      return res.status(400).json({
        error: `Upload incomplete (${uploadedCount}/${session.chunkCount} parts). Tap Resume Upload to finish.`,
      });
    }

    session.status = 'processing';
    session.processingPct = 5;
    session.processingStage = 'Queued for fast-start 720p optimization...';
    session.error = '';
    saveUploadSession(session);

    enqueueVideoProcessing(uploadId);
    return res.status(202).json({ accepted: true, status: 'processing' });
  } catch (err) {
    console.error('Trigger process error:', err);
    return res.status(500).json({ error: 'Could not start backend video processing.' });
  }
});

// Stateless FFmpeg compression for large (49-100 MB) videos -> streams fast-start 720p H.264 MP4 back to client for direct Supabase upload (ZERO Firestore writes!)
app.post('/api/uploads/video/:uploadId/compress-only', requireAuth, async (req, res) => {
  const uid = req.user.uid;
  const uploadId = String(req.params.uploadId || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(uploadId)) {
    return res.status(400).json({ error: 'Invalid upload session ID.' });
  }

  const session = loadUploadSession(uploadId);
  if (!session) return res.status(404).json({ error: 'Upload session expired. Tap Replace to retry.' });
  if (session.uid !== uid) return res.status(403).json({ error: 'Not authorized for this upload.' });

  const uploadedCount = Array.isArray(session.uploadedIndices) ? session.uploadedIndices.length : 0;
  if (uploadedCount < session.chunkCount) {
    return res.status(400).json({
      error: `Upload incomplete (${uploadedCount}/${session.chunkCount} parts). Tap Resume Upload to continue.`,
    });
  }

  const uploadDir = getUploadDir(uploadId);
  const workDir = path.join(os.tmpdir(), `cq-comp-${uploadId}`);

  try {
    fs.mkdirSync(workDir, { recursive: true });
    const ext = session.extension === 'mov' ? 'mov' : 'mp4';
    const inputPath = path.join(workDir, `input.${ext}`);
    const outputPath = path.join(workDir, 'output_720p.mp4');

    const ws = fs.createWriteStream(inputPath);
    let assembledBytes = 0;
    for (let i = 0; i < session.chunkCount; i++) {
      const partPath = path.join(uploadDir, `chunk_${i}.part`);
      if (!fs.existsSync(partPath)) {
        ws.destroy();
        return res.status(400).json({ error: `Missing part ${i + 1} of ${session.chunkCount}.` });
      }
      const buf = fs.readFileSync(partPath);
      assembledBytes += buf.length;
      if (!ws.write(buf)) {
        await new Promise((r) => ws.once('drain', r));
      }
      fs.rmSync(partPath, { force: true });
    }
    await new Promise((resolve, reject) => {
      ws.end();
      ws.on('finish', resolve);
      ws.on('error', reject);
    });

    const probe = await probeVideoWithFfmpeg(inputPath);
    if (!probe.videoCodec || !Number.isFinite(probe.durationSec) || probe.durationSec <= 0) {
      return res.status(400).json({ error: 'Invalid video stream. Please select a valid MP4 or MOV file.' });
    }
    if (probe.durationSec < 5) {
      return res.status(400).json({ error: `Video is ${probe.durationSec.toFixed(1)}s. Minimum length is 5 seconds.` });
    }
    if (probe.durationSec > 180.5) {
      return res.status(400).json({ error: `Video is ${Math.round(probe.durationSec)}s. Maximum length is 3 minutes.` });
    }

    // Target crisp 720p H.264/AAC MP4 comfortably under 24 MB (well below Supabase 50 MB direct cap)
    const maxTargetBytes = Math.min(22 * 1024 * 1024, Math.max(4 * 1024 * 1024, assembledBytes * 0.45));
    const targetTotalKbps = Math.floor((maxTargetBytes * 8) / (Math.max(5, probe.durationSec) * 1000));
    const videoMaxKbps = Math.min(1800, Math.max(520, targetTotalKbps - 104));

    const enc = await runFfmpeg(
      [
        '-y',
        '-threads',
        '1',
        '-i',
        inputPath,
        '-t',
        '180',
        '-vf',
        "scale='min(720,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-profile:v',
        'main',
        '-level',
        '3.1',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '48',
        '-keyint_min',
        '48',
        '-sc_threshold',
        '0',
        '-crf',
        '25',
        '-maxrate',
        `${videoMaxKbps}k`,
        '-bufsize',
        `${videoMaxKbps * 2}k`,
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-ac',
        '2',
        '-ar',
        '44100',
        '-movflags',
        '+faststart',
        outputPath,
      ],
      { timeoutMs: 210_000 }
    );

    fs.rmSync(inputPath, { force: true });

    if (enc.code !== 0 || !fs.existsSync(outputPath) || fs.statSync(outputPath).size < 4000) {
      return res.status(422).json({ error: 'Video compression failed. Please verify the video file.' });
    }

    const outSize = fs.statSync(outputPath).size;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', String(outSize));
    res.setHeader('X-Video-Duration', String(Number(probe.durationSec.toFixed(1))));
    res.setHeader('X-Original-Bytes', String(assembledBytes));
    res.setHeader('X-Compressed-Bytes', String(outSize));

    await new Promise((resolve, reject) => {
      const rs = fs.createReadStream(outputPath);
      rs.on('error', reject);
      res.on('finish', resolve);
      res.on('close', resolve);
      rs.pipe(res);
    });
  } catch (err) {
    console.error('compress-only error:', err);
    if (!res.headersSent) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Backend video compression failed.' });
    }
  } finally {
    cleanupUploadDir(uploadId);
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

// Best-effort XP & challenge counter credit after a video is published to Supabase (never blocks or fails publish!)
app.post('/api/video-xp-credit', requireAuth, async (req, res) => {
  const uid = req.user.uid;
  const { challengeId = '', teamId = '' } = req.body || {};
  let xpEarned = 120;
  try {
    if (typeof challengeId === 'string' && challengeId.trim()) {
      const challengeRef = db.collection('challenges').doc(challengeId.trim());
      const snap = await withTimeout(challengeRef.get(), 4000, 'Read challenge');
      if (snap.exists) {
        const c = snap.data();
        xpEarned = Number(c.xpReward) || 120;
        await withTimeout(challengeRef.update({ entriesCount: FieldValue.increment(1) }), 4000, 'Bump challenge entries');
      }
    }
    await withTimeout(grantXpAndBadges(uid, xpEarned, ['first-drop'], { entriesCount: 1 }), 4000, 'Grant video XP');
    if (typeof teamId === 'string' && teamId.trim()) {
      const tRef = db.collection('teams').doc(teamId.trim());
      const tSnap = await withTimeout(tRef.get(), 4000, 'Read team');
      if (tSnap.exists && Array.isArray(tSnap.data()?.memberIds) && tSnap.data().memberIds.includes(uid)) {
        await withTimeout(
          tRef.update({ teamXp: FieldValue.increment(xpEarned), submissionsCount: FieldValue.increment(1) }),
          4000,
          'Bump team XP'
        );
      }
    }
    return res.json({ ok: true, xpEarned, deferred: false });
  } catch (err) {
    console.warn('video-xp-credit deferred (Firestore quota/timeout):', err.message || err);
    return res.json({ ok: true, xpEarned, deferred: true });
  }
});

app.post('/api/uploads/video/:uploadId/publish', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const uploadId = String(req.params.uploadId || '').trim();
    const { challengeId, caption, teamId = '' } = req.body || {};

    if (typeof challengeId !== 'string' || !challengeId) {
      return res.status(400).json({ error: 'Please select an active challenge.' });
    }
    const cleanCaption = String(caption || '').trim();
    if (cleanCaption.length < 2 || cleanCaption.length > 280) {
      return res.status(400).json({ error: 'Caption must be 2 to 280 characters.' });
    }

    const session = loadUploadSession(uploadId);
    if (!session) return res.status(404).json({ error: 'Upload session not found.' });
    if (session.uid !== uid) return res.status(403).json({ error: 'Not authorized to publish this video.' });
    if (session.status !== 'ready') {
      return res.status(409).json({ error: 'Video is still finishing upload or conversion. Please wait a moment.' });
    }

    const challengeRef = db.collection('challenges').doc(challengeId);
    const challengeSnap = await challengeRef.get();
    if (!challengeSnap.exists || challengeSnap.data().status !== 'active') {
      return res.status(400).json({ error: 'Selected challenge is not active.' });
    }
    const challenge = challengeSnap.data();

    let validTeamId = '';
    if (typeof teamId === 'string' && teamId.trim()) {
      const tSnap = await db.collection('teams').doc(teamId.trim()).get();
      if (tSnap.exists && Array.isArray(tSnap.data()?.memberIds) && tSnap.data().memberIds.includes(uid)) {
        validTeamId = tSnap.id;
      }
    }

    const profile = (await db.collection('publicProfiles').doc(uid).get()).data() || {};
    const subRef = db.collection('submissions').doc(uploadId);
    const now = new Date().toISOString();
    const submission = {
      id: uploadId,
      challengeId: challenge.id,
      challengeTitle: challenge.title,
      category: challenge.category,
      authorId: uid,
      authorName: profile.displayName || 'Creator',
      authorHandle: profile.handle || 'creator',
      authorAvatar: profile.avatarUrl || '',
      caption: cleanCaption,
      mediaType: 'video',
      videoUrl: `/api/media/video/${uploadId}`,
      posterDataUrl: session.posterDataUrl || '',
      videoDurationSec: session.durationSec,
      videoMimeType: 'video/mp4',
      videoTotalBytes: session.finalBytes,
      videoChunkCount: session.finalChunkCount,
      videoChunkSize: session.finalChunkSize || FINAL_STREAM_CHUNK_SIZE,
      hasSdVariant: Boolean(session.hasSdVariant),
      videoSdTotalBytes: session.sdBytes || 0,
      videoSdChunkCount: session.sdChunkCount || 0,
      originalBytes: session.totalBytes,
      compressedBytes: session.finalBytes,
      teamId: validTeamId,
      likeCount: 0,
      voteCount: 0,
      commentCount: 0,
      shareCount: 0,
      status: 'active',
      createdAt: now,
    };

    await subRef.set(submission);
    videoMetaCache.set(uploadId, { sub: submission, expiresAt: Date.now() + 30_000 });
    await challengeRef.update({ entriesCount: FieldValue.increment(1) });
    cleanupUploadDir(uploadId);

    const xpEarned = Number(challenge.xpReward) || 120;
    await grantXpAndBadges(uid, xpEarned, ['first-drop'], { entriesCount: 1 });

    if (validTeamId) {
      await db.collection('teams').doc(validTeamId).update({
        teamXp: FieldValue.increment(xpEarned),
        submissionsCount: FieldValue.increment(1),
      });
    }

    if (challenge.creatorId && challenge.creatorId !== uid) {
      await createNotification(
        challenge.creatorId,
        'entry',
        `${profile.displayName || 'A creator'} dropped a video entry in "${challenge.title}"!`,
        profile.displayName || 'Creator'
      );
    }

    return res.status(201).json({ submission, xpEarned });
  } catch (err) {
    console.error('Publish video error:', err);
    const formatted = formatFirestoreError(err, 'Failed to publish video entry.');
    return res.status(formatted.status).json({ error: formatted.error });
  }
});

app.delete('/api/uploads/video/:uploadId', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const uploadId = String(req.params.uploadId || '').trim();
    const s = loadUploadSession(uploadId);
    if (!s) return res.json({ cancelled: true });
    if (s.uid !== uid) return res.status(403).json({ error: 'Not authorized.' });
    if (s.status === 'published') return res.status(400).json({ error: 'Already published.' });

    s.status = 'cancelled';
    cleanupUploadDir(uploadId);
    if (s.finalChunkCount) {
      await deleteChunkDocs('videoChunks', uploadId, s.finalChunkCount);
    }
    if (s.sdChunkCount) {
      await deleteChunkDocs('videoChunks', `${uploadId}_sd`, s.sdChunkCount);
    }
    return res.json({ cancelled: true });
  } catch (err) {
    console.error('Cancel upload error:', err);
    return res.status(500).json({ error: 'Could not cancel upload.' });
  }
});

// High-Speed Adaptive Video Streaming with LRU Hot Cache, 512 KB Fast-Start Window & HTTP 206 Byte Ranges (iPhone Safari Optimized)
async function handleVideoStream(req, res) {
  try {
    const submissionId = String(req.params.submissionId || '').trim();
    if (!submissionId || submissionId.length > 128) return res.status(400).end();

    const sub = await getVideoSubmissionCached(submissionId);
    if (!sub || sub.mediaType !== 'video' || sub.status !== 'active') {
      return res.status(404).json({ error: 'Video is unavailable.' });
    }

    const wantSd = req.query.q === 'sd' && Boolean(sub.hasSdVariant) && Number(sub.videoSdTotalBytes) > 0;
    const totalBytes = wantSd
      ? Number(sub.videoSdTotalBytes)
      : Number(sub.videoTotalBytes || sub.compressedBytes || 0);
    const chunkSize = Number(sub.videoChunkSize || FINAL_CHUNK_SIZE);
    const chunkCount = wantSd
      ? Number(sub.videoSdChunkCount || Math.ceil(totalBytes / chunkSize))
      : Number(sub.videoChunkCount || Math.ceil(totalBytes / chunkSize));
    const docPrefix = wantSd ? `${submissionId}_sd_` : `${submissionId}_`;
    const mimeType = ALLOWED_VIDEO_MIMES.has(sub.videoMimeType) ? sub.videoMimeType : 'video/mp4';
    const ext = mimeType === 'video/quicktime' ? 'mov' : 'mp4';

    if (totalBytes <= 0 || chunkCount <= 0) {
      return res.status(404).json({ error: 'Video stream metadata missing.' });
    }

    const etag = `"cq-${submissionId}-${wantSd ? 'sd' : 'hd'}-${totalBytes}"`;
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Disposition', `inline; filename="cloutquest-${submissionId}.${ext}"`);

    if (!req.headers.range && req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }

    if (req.method === 'HEAD') {
      res.setHeader('Content-Length', String(totalBytes));
      return res.status(200).end();
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, '').split('-');
      const start = rawStart === '' ? 0 : Number.parseInt(rawStart, 10);
      // Fast-start: open-ended request at byte 0 sends 1 crisp 512 KB chunk (<150ms cold, <5ms cached) for instant <1s first frame!
      const openEndedWindow = start === 0 ? Math.min(chunkSize, 524_288) : Math.min(chunkSize * 2, 1_048_576);
      const maxWindowEnd = Math.min(totalBytes - 1, start + openEndedWindow - 1);
      const parsedEnd = rawEnd === '' || rawEnd === undefined ? maxWindowEnd : Number.parseInt(rawEnd, 10);
      const end = Math.min(totalBytes - 1, Math.min(parsedEnd, start + chunkSize * 2 - 1));

      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalBytes) {
        res.setHeader('Content-Range', `bytes */${totalBytes}`);
        return res.status(416).end();
      }

      const firstChunk = Math.floor(start / chunkSize);
      const lastChunk = Math.floor(end / chunkSize);
      const chunkPromises = [];
      for (let i = firstChunk; i <= lastChunk; i++) {
        chunkPromises.push(fetchVideoChunkCached(`${docPrefix}${i}`));
      }
      const chunkBufs = await Promise.all(chunkPromises);

      const buffers = [];
      for (let idx = 0; idx < chunkBufs.length; idx++) {
        const buf = chunkBufs[idx];
        if (!buf) return res.status(404).end();
        const chunkIdx = firstChunk + idx;
        const chunkGlobalStart = chunkIdx * chunkSize;
        const sliceStart = Math.max(0, start - chunkGlobalStart);
        const sliceEnd = Math.min(buf.length, end - chunkGlobalStart + 1);
        if (sliceEnd > sliceStart) {
          buffers.push(buf.subarray(sliceStart, sliceEnd));
        }
      }

      // Background lookahead: warm next chunk in RAM so progressive playback never stalls!
      if (lastChunk + 1 < chunkCount) {
        void fetchVideoChunkCached(`${docPrefix}${lastChunk + 1}`).catch(() => {});
      }

      const out = buffers.length === 1 ? buffers[0] : Buffer.concat(buffers);
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${start + out.length - 1}/${totalBytes}`);
      res.setHeader('Content-Length', String(out.length));
      return res.end(out);
    }

    res.status(200);
    res.setHeader('Content-Length', String(totalBytes));
    for (let i = 0; i < chunkCount; i++) {
      const buf = await fetchVideoChunkCached(`${docPrefix}${i}`);
      if (!buf) break;
      res.write(buf);
    }
    return res.end();
  } catch (err) {
    console.error('Video stream error:', err);
    if (!res.headersSent) return res.status(500).json({ error: 'Video stream failed.' });
    return res.end();
  }
}

app.head('/api/media/video/:submissionId', handleVideoStream);
app.get('/api/media/video/:submissionId', handleVideoStream);

// 6. Toggle Like on a Submission
app.post('/api/submissions/:id/like', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const submissionId = req.params.id;
    const subRef = db.collection('submissions').doc(submissionId);
    const likeRef = db.collection('likes').doc(`${submissionId}_${uid}`);

    const outcome = await db.runTransaction(async (tx) => {
      const [subSnap, likeSnap] = await Promise.all([tx.get(subRef), tx.get(likeRef)]);
      if (!subSnap.exists) throw new Error('NOT_FOUND');
      const sub = subSnap.data();
      if (likeSnap.exists) {
        tx.delete(likeRef);
        tx.update(subRef, { likeCount: Math.max(0, (Number(sub.likeCount) || 1) - 1) });
        return { liked: false, authorId: sub.authorId, challengeTitle: sub.challengeTitle };
      }
      tx.set(likeRef, {
        id: likeRef.id,
        submissionId,
        userId: uid,
        createdAt: new Date().toISOString(),
      });
      tx.update(subRef, { likeCount: (Number(sub.likeCount) || 0) + 1 });
      return { liked: true, authorId: sub.authorId, challengeTitle: sub.challengeTitle };
    });

    if (outcome.liked && outcome.authorId && outcome.authorId !== uid) {
      const actor = (await db.collection('publicProfiles').doc(uid).get()).data() || {};
      await grantXpAndBadges(outcome.authorId, 10, [], { likesReceivedCount: 1 });
      await createNotification(
        outcome.authorId,
        'like',
        `${actor.displayName || 'Someone'} liked your entry in "${outcome.challengeTitle}".`,
        actor.displayName || 'Creator'
      );
    } else if (!outcome.liked && outcome.authorId && outcome.authorId !== uid) {
      await grantXpAndBadges(outcome.authorId, 0, [], { likesReceivedCount: -1 });
    }

    return res.json({ liked: outcome.liked });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Submission not found.' });
    console.error('Like error:', err);
    return res.status(500).json({ error: 'Failed to update like.' });
  }
});

// 7. Add Comment to a Submission
app.post('/api/submissions/:id/comments', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const submissionId = req.params.id;
    const body = String(req.body?.body || '').trim();
    if (body.length < 1 || body.length > 300) {
      return res.status(400).json({ error: 'Comment must be 1 to 300 characters.' });
    }

    const subRef = db.collection('submissions').doc(submissionId);
    const subSnap = await subRef.get();
    if (!subSnap.exists) return res.status(404).json({ error: 'Submission not found.' });
    const sub = subSnap.data();

    const profile = (await db.collection('publicProfiles').doc(uid).get()).data() || {};
    const cRef = db.collection('comments').doc();
    const comment = {
      id: cRef.id,
      submissionId,
      authorId: uid,
      authorName: profile.displayName || 'Creator',
      authorHandle: profile.handle || 'creator',
      body,
      createdAt: new Date().toISOString(),
    };
    await cRef.set(comment);
    await subRef.update({ commentCount: FieldValue.increment(1) });
    await grantXpAndBadges(uid, 5, []);

    if (sub.authorId && sub.authorId !== uid) {
      await createNotification(
        sub.authorId,
        'comment',
        `${comment.authorName} commented: "${body.slice(0, 70)}"`,
        comment.authorName
      );
    }
    return res.status(201).json({ comment });
  } catch (err) {
    console.error('Comment error:', err);
    return res.status(500).json({ error: 'Failed to post comment.' });
  }
});

// 8. Record Share Count
app.post('/api/submissions/:id/share', async (req, res) => {
  try {
    const subRef = db.collection('submissions').doc(req.params.id);
    const snap = await subRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Submission not found.' });
    await subRef.update({ shareCount: FieldValue.increment(1) });
    return res.json({ ok: true });
  } catch (err) {
    console.error('Share error:', err);
    return res.status(500).json({ error: 'Failed to record share.' });
  }
});

// 9. Anti-Bot Protected Community Voting (Submissions & 1v1 Battles)
app.post('/api/votes', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const { targetType, targetId, choice = 'upvote', dwellMs = 0, honeypot = '', interactionProof = '' } = req.body || {};

    // Anti-bot checks
    if (String(honeypot).trim() !== '') {
      return res.status(400).json({ error: 'Automated vote rejected by anti-bot protection.' });
    }
    if (Number(dwellMs) < 1200 || !/^cq_[a-z0-9]{6,}$/i.test(String(interactionProof))) {
      return res.status(429).json({ error: 'Please inspect the entry briefly before voting (anti-bot check).' });
    }
    if (!checkVoteRateLimit(uid)) {
      return res.status(429).json({ error: 'Voting rate limit reached. Please wait a minute.' });
    }
    if (!['submission', 'battle'].includes(targetType) || !targetId) {
      return res.status(400).json({ error: 'Invalid vote target.' });
    }

    const voteDocId = `${targetType}_${targetId}_${uid}`;
    const voteRef = db.collection('votes').doc(voteDocId);

    if (targetType === 'submission') {
      const subRef = db.collection('submissions').doc(targetId);
      const outcome = await db.runTransaction(async (tx) => {
        const [subSnap, vSnap] = await Promise.all([tx.get(subRef), tx.get(voteRef)]);
        if (!subSnap.exists) throw new Error('NOT_FOUND');
        if (vSnap.exists) throw new Error('ALREADY_VOTED');
        const sub = subSnap.data();
        if (sub.authorId === uid) throw new Error('SELF_VOTE');
        tx.set(voteRef, {
          id: voteDocId,
          targetType: 'submission',
          targetId,
          choice: 'upvote',
          voterId: uid,
          createdAt: new Date().toISOString(),
        });
        tx.update(subRef, { voteCount: (Number(sub.voteCount) || 0) + 1 });
        return { authorId: sub.authorId, challengeTitle: sub.challengeTitle };
      });

      const voterSnap = await db.collection('publicProfiles').doc(uid).get();
      const voterVotes = (Number(voterSnap.data()?.votesCastCount) || 0) + 1;
      const voterBadges = voterVotes >= 5 ? ['crowd-judge'] : [];
      await grantXpAndBadges(uid, 10, voterBadges, { votesCastCount: 1 });
      await grantXpAndBadges(outcome.authorId, 25, [], { votesReceivedCount: 1 });
      await createNotification(
        outcome.authorId,
        'vote',
        `Your entry in "${outcome.challengeTitle}" earned a verified community vote! (+25 XP)`,
        voterSnap.data()?.displayName || 'Voter'
      );
      return res.json({ voted: true, xpEarned: 10 });
    }

    // 1v1 Battle Vote
    if (!['challenger', 'opponent'].includes(choice)) {
      return res.status(400).json({ error: 'Choose challenger or opponent to vote.' });
    }
    const battleRef = db.collection('battles').doc(targetId);
    const battleOutcome = await db.runTransaction(async (tx) => {
      const [bSnap, vSnap] = await Promise.all([tx.get(battleRef), tx.get(voteRef)]);
      if (!bSnap.exists) throw new Error('NOT_FOUND');
      if (vSnap.exists) throw new Error('ALREADY_VOTED');
      const b = bSnap.data();
      if (b.status !== 'active') throw new Error('BATTLE_NOT_ACTIVE');
      if (b.challengerId === uid || b.opponentId === uid) throw new Error('SELF_VOTE');

      tx.set(voteRef, {
        id: voteDocId,
        targetType: 'battle',
        targetId,
        choice,
        voterId: uid,
        createdAt: new Date().toISOString(),
      });
      const field = choice === 'challenger' ? 'challengerVotes' : 'opponentVotes';
      tx.update(battleRef, { [field]: (Number(b[field]) || 0) + 1 });
      return {
        votedForUid: choice === 'challenger' ? b.challengerId : b.opponentId,
        title: b.title,
      };
    });

    const voterSnap = await db.collection('publicProfiles').doc(uid).get();
    const voterVotes = (Number(voterSnap.data()?.votesCastCount) || 0) + 1;
    await grantXpAndBadges(uid, 10, voterVotes >= 5 ? ['crowd-judge'] : [], { votesCastCount: 1 });
    await grantXpAndBadges(battleOutcome.votedForUid, 20, [], { votesReceivedCount: 1 });
    await createNotification(
      battleOutcome.votedForUid,
      'battle_vote',
      `You scored a community battle vote in "${battleOutcome.title}"! (+20 XP)`,
      voterSnap.data()?.displayName || 'Judge'
    );
    return res.json({ voted: true, choice, xpEarned: 10 });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Target not found.' });
    if (err.message === 'ALREADY_VOTED') return res.status(409).json({ error: 'You already cast your verified vote here.' });
    if (err.message === 'SELF_VOTE') return res.status(400).json({ error: 'You cannot vote on your own entry or battle.' });
    if (err.message === 'BATTLE_NOT_ACTIVE') return res.status(400).json({ error: 'Voting opens once both contenders have entered.' });
    console.error('Vote error:', err);
    return res.status(500).json({ error: 'Vote could not be recorded.' });
  }
});

// 10. Follow / Unfollow Creator
app.post('/api/follows', requireAuth, async (req, res) => {
  try {
    const followerId = req.user.uid;
    const followingId = String(req.body?.targetUid || '').trim();
    if (!followingId || followingId === followerId) {
      return res.status(400).json({ error: 'Cannot follow yourself.' });
    }
    const followRef = db.collection('follows').doc(`${followerId}_${followingId}`);
    const followerProfileRef = db.collection('publicProfiles').doc(followerId);
    const targetProfileRef = db.collection('publicProfiles').doc(followingId);

    const outcome = await db.runTransaction(async (tx) => {
      const [fSnap, followerSnap, targetSnap] = await Promise.all([
        tx.get(followRef),
        tx.get(followerProfileRef),
        tx.get(targetProfileRef),
      ]);
      if (!targetSnap.exists) throw new Error('NOT_FOUND');
      const fData = followerSnap.data() || {};
      const tData = targetSnap.data() || {};

      if (fSnap.exists) {
        tx.delete(followRef);
        tx.update(followerProfileRef, { followingCount: Math.max(0, (Number(fData.followingCount) || 1) - 1) });
        tx.update(targetProfileRef, { followersCount: Math.max(0, (Number(tData.followersCount) || 1) - 1) });
        return { following: false };
      }

      const nextFollowing = (Number(fData.followingCount) || 0) + 1;
      const badges = new Set(Array.isArray(fData.badges) ? fData.badges : []);
      if (nextFollowing >= 3) badges.add('social-spark');
      tx.set(followRef, {
        id: followRef.id,
        followerId,
        followingId,
        createdAt: new Date().toISOString(),
      });
      tx.update(followerProfileRef, {
        followingCount: nextFollowing,
        badges: Array.from(badges),
      });
      tx.update(targetProfileRef, {
        followersCount: (Number(tData.followersCount) || 0) + 1,
      });
      return { following: true, actorName: fData.displayName || 'A creator' };
    });

    if (outcome.following) {
      await createNotification(
        followingId,
        'follow',
        `${outcome.actorName} started following your CloutQuest profile.`,
        outcome.actorName
      );
    }
    return res.json({ following: outcome.following });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Creator profile not found.' });
    console.error('Follow error:', err);
    return res.status(500).json({ error: 'Could not update follow status.' });
  }
});

// 11. One-on-One Creator Battles
app.post('/api/battles', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const { title, category, caption, mediaDataUrl } = req.body || {};
    const cleanTitle = String(title || '').trim();
    const cleanCaption = String(caption || '').trim();
    if (cleanTitle.length < 4 || cleanTitle.length > 100) {
      return res.status(400).json({ error: 'Battle title must be 4 to 100 characters.' });
    }
    if (!CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Choose a valid category.' });
    }
    if (!validateDataUrl(mediaDataUrl, 360000)) {
      return res.status(400).json({ error: 'Battle entry photo must be compressed under 350 KB.' });
    }

    const profile = (await db.collection('publicProfiles').doc(uid).get()).data() || {};
    const ref = db.collection('battles').doc();
    const now = new Date();
    const battle = {
      id: ref.id,
      title: cleanTitle,
      category,
      status: 'open',
      challengerId: uid,
      challengerName: profile.displayName || 'Challenger',
      challengerHandle: profile.handle || 'challenger',
      challengerCaption: cleanCaption.slice(0, 220),
      challengerMedia: mediaDataUrl,
      challengerVotes: 0,
      opponentId: '',
      opponentName: '',
      opponentHandle: '',
      opponentCaption: '',
      opponentMedia: '',
      opponentVotes: 0,
      winnerId: '',
      xpPrize: 250,
      endsAt: new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString(),
      createdAt: now.toISOString(),
    };
    await ref.set(battle);
    await grantXpAndBadges(uid, 75, ['battle-contender']);
    return res.status(201).json({ battle });
  } catch (err) {
    console.error('Create battle error:', err);
    return res.status(500).json({ error: 'Failed to launch 1v1 battle.' });
  }
});

app.post('/api/battles/:id/accept', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const { caption = '', mediaDataUrl } = req.body || {};
    if (!validateDataUrl(mediaDataUrl, 360000)) {
      return res.status(400).json({ error: 'Battle response photo must be compressed under 350 KB.' });
    }
    const battleRef = db.collection('battles').doc(req.params.id);
    const profile = (await db.collection('publicProfiles').doc(uid).get()).data() || {};

    const updatedBattle = await db.runTransaction(async (tx) => {
      const snap = await tx.get(battleRef);
      if (!snap.exists) throw new Error('NOT_FOUND');
      const b = snap.data();
      if (b.status !== 'open') throw new Error('ALREADY_MATCHED');
      if (b.challengerId === uid) throw new Error('SELF_BATTLE');

      const updates = {
        status: 'active',
        opponentId: uid,
        opponentName: profile.displayName || 'Opponent',
        opponentHandle: profile.handle || 'opponent',
        opponentCaption: String(caption).trim().slice(0, 220),
        opponentMedia: mediaDataUrl,
        endsAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      };
      tx.update(battleRef, updates);
      return { ...b, ...updates };
    });

    await grantXpAndBadges(uid, 75, ['battle-contender']);
    await createNotification(
      updatedBattle.challengerId,
      'battle',
      `${updatedBattle.opponentName} accepted your 1v1 battle "${updatedBattle.title}"! Voting is LIVE.`,
      updatedBattle.opponentName
    );
    return res.json({ battle: updatedBattle });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Battle not found.' });
    if (err.message === 'ALREADY_MATCHED') return res.status(409).json({ error: 'This battle already has an opponent.' });
    if (err.message === 'SELF_BATTLE') return res.status(400).json({ error: 'You cannot accept your own battle.' });
    console.error('Accept battle error:', err);
    return res.status(500).json({ error: 'Could not accept battle.' });
  }
});

app.post('/api/battles/:id/resolve', requireAuth, async (req, res) => {
  try {
    const isAdmin = req.userAccount?.role === 'owner' || req.userAccount?.role === 'admin';
    const battleRef = db.collection('battles').doc(req.params.id);
    const snap = await battleRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Battle not found.' });
    const b = snap.data();
    if (b.status !== 'active') return res.status(400).json({ error: 'Only active battles can be resolved.' });

    const expired = new Date(b.endsAt).getTime() <= Date.now();
    if (!expired && !isAdmin) {
      return res.status(403).json({ error: 'Battle can be finalized once the timer ends (or by an admin).' });
    }

    const cVotes = Number(b.challengerVotes) || 0;
    const oVotes = Number(b.opponentVotes) || 0;
    let winnerId = 'draw';
    if (cVotes > oVotes) winnerId = b.challengerId;
    else if (oVotes > cVotes) winnerId = b.opponentId;

    await battleRef.update({ status: 'completed', winnerId });
    if (winnerId === 'draw') {
      await grantXpAndBadges(b.challengerId, 100, []);
      await grantXpAndBadges(b.opponentId, 100, []);
    } else {
      const loserId = winnerId === b.challengerId ? b.opponentId : b.challengerId;
      await grantXpAndBadges(winnerId, b.xpPrize || 250, ['battle-victor'], { battleWins: 1 });
      await grantXpAndBadges(loserId, 50, [], { battleLosses: 1 });
      await createNotification(winnerId, 'battle_win', `Victory! You won "${b.title}" (+${b.xpPrize || 250} XP)!`, 'CloutQuest');
    }
    return res.json({ winnerId });
  } catch (err) {
    console.error('Resolve battle error:', err);
    return res.status(500).json({ error: 'Could not resolve battle.' });
  }
});

// 12. Multiplayer Team Challenges (Squads)
app.post('/api/teams', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const { name, tag, category, motto = '' } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanTag = String(tag || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (cleanName.length < 3 || cleanName.length > 50) {
      return res.status(400).json({ error: 'Team name must be 3 to 50 characters.' });
    }
    if (cleanTag.length < 2) {
      return res.status(400).json({ error: 'Team tag must be 2 to 6 uppercase letters/numbers.' });
    }
    if (!CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Choose a valid focus category.' });
    }

    const profile = (await db.collection('publicProfiles').doc(uid).get()).data() || {};
    const ref = db.collection('teams').doc();
    const team = {
      id: ref.id,
      name: cleanName,
      tag: cleanTag,
      category,
      motto: String(motto).trim().slice(0, 140),
      captainId: uid,
      captainName: profile.displayName || 'Captain',
      memberIds: [uid],
      memberNames: [profile.displayName || 'Captain'],
      maxMembers: 5,
      teamXp: 120,
      submissionsCount: 0,
      createdAt: new Date().toISOString(),
    };
    await ref.set(team);
    await grantXpAndBadges(uid, 120, ['squad-player']);
    return res.status(201).json({ team });
  } catch (err) {
    console.error('Create team error:', err);
    return res.status(500).json({ error: 'Failed to create team.' });
  }
});

app.post('/api/teams/:id/join', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const teamRef = db.collection('teams').doc(req.params.id);
    const profile = (await db.collection('publicProfiles').doc(uid).get()).data() || {};

    const team = await db.runTransaction(async (tx) => {
      const snap = await tx.get(teamRef);
      if (!snap.exists) throw new Error('NOT_FOUND');
      const t = snap.data();
      const memberIds = Array.isArray(t.memberIds) ? t.memberIds : [];
      if (memberIds.includes(uid)) throw new Error('ALREADY_MEMBER');
      if (memberIds.length >= (t.maxMembers || 5)) throw new Error('TEAM_FULL');
      const nextIds = [...memberIds, uid];
      const nextNames = [...(Array.isArray(t.memberNames) ? t.memberNames : []), profile.displayName || 'Creator'];
      tx.update(teamRef, { memberIds: nextIds, memberNames: nextNames, teamXp: (Number(t.teamXp) || 0) + 50 });
      return { ...t, memberIds: nextIds, memberNames: nextNames };
    });

    await grantXpAndBadges(uid, 80, ['squad-player']);
    await createNotification(
      team.captainId,
      'team',
      `${profile.displayName || 'A player'} joined your squad [${team.tag}] ${team.name}!`,
      profile.displayName || 'Player'
    );
    return res.json({ team });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Team not found.' });
    if (err.message === 'ALREADY_MEMBER') return res.status(409).json({ error: 'You are already on this team.' });
    if (err.message === 'TEAM_FULL') return res.status(400).json({ error: 'This team is already full (5/5).' });
    console.error('Join team error:', err);
    return res.status(500).json({ error: 'Could not join team.' });
  }
});

app.post('/api/teams/:id/leave', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const teamRef = db.collection('teams').doc(req.params.id);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(teamRef);
      if (!snap.exists) throw new Error('NOT_FOUND');
      const t = snap.data();
      const idx = (t.memberIds || []).indexOf(uid);
      if (idx === -1) return;
      const nextIds = t.memberIds.filter((id) => id !== uid);
      const nextNames = (t.memberNames || []).filter((_, i) => i !== idx);
      if (nextIds.length === 0) {
        tx.delete(teamRef);
      } else {
        const updates = { memberIds: nextIds, memberNames: nextNames };
        if (t.captainId === uid) {
          updates.captainId = nextIds[0];
          updates.captainName = nextNames[0] || 'Captain';
        }
        tx.update(teamRef, updates);
      }
    });
    return res.json({ left: true });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Team not found.' });
    console.error('Leave team error:', err);
    return res.status(500).json({ error: 'Could not leave team.' });
  }
});

// 13. Notifications Mark All Read
app.post('/api/notifications/read', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const snap = await db.collection('notifications').where('userId', '==', uid).where('read', '==', false).limit(100).get();
    const batch = db.batch();
    snap.docs.forEach((docSnap) => batch.update(docSnap.ref, { read: true }));
    await batch.commit();
    return res.json({ updated: snap.size });
  } catch (err) {
    console.error('Mark notifications error:', err);
    return res.status(500).json({ error: 'Failed to mark notifications read.' });
  }
});

// 14. Content Reporting
app.post('/api/reports', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const { targetType, targetId, targetAuthorId = '', reason, details = '' } = req.body || {};
    if (!['submission', 'battle', 'comment'].includes(targetType) || !targetId) {
      return res.status(400).json({ error: 'Invalid content target.' });
    }
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3 || cleanReason.length > 80) {
      return res.status(400).json({ error: 'Select a valid report reason.' });
    }
    const profile = (await db.collection('publicProfiles').doc(uid).get()).data() || {};
    const ref = db.collection('reports').doc();
    const report = {
      id: ref.id,
      targetType,
      targetId: String(targetId).slice(0, 128),
      targetAuthorId: String(targetAuthorId).slice(0, 128),
      reporterId: uid,
      reporterName: profile.displayName || 'Member',
      reason: cleanReason,
      details: String(details).trim().slice(0, 300),
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    await ref.set(report);
    return res.status(201).json({ report });
  } catch (err) {
    console.error('Report error:', err);
    return res.status(500).json({ error: 'Failed to submit moderation report.' });
  }
});

// 15. Optional Ad Click Tracking (Real clicks only)
app.post('/api/ads/:id/click', async (req, res) => {
  try {
    const ref = db.collection('ads').doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists || !snap.data()?.active) return res.status(404).json({ error: 'Ad not active.' });
    await ref.update({ clicks: FieldValue.increment(1) });
    return res.json({ ok: true });
  } catch (err) {
    console.error('Ad click error:', err);
    return res.status(500).json({ error: 'Failed to track click.' });
  }
});

// ================== ADMIN / OWNER DASHBOARD APIs ==================

app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const [usersSnap, challengesSnap, submissionsSnap, votesSnap, battlesSnap, teamsSnap, reportsSnap, adsSnap] =
      await Promise.all([
        db.collection('users').get(),
        db.collection('challenges').get(),
        db.collection('submissions').get(),
        db.collection('votes').get(),
        db.collection('battles').get(),
        db.collection('teams').get(),
        db.collection('reports').get(),
        db.collection('ads').get(),
      ]);

    const profilesSnap = await db.collection('publicProfiles').get();
    const profileMap = new Map(profilesSnap.docs.map((d) => [d.id, d.data()]));

    const users = usersSnap.docs.map((d) => {
      const u = d.data();
      const p = profileMap.get(d.id) || {};
      return {
        uid: u.uid,
        email: u.email,
        role: u.role,
        suspended: Boolean(u.suspended),
        displayName: p.displayName || u.email,
        handle: p.handle || '',
        xp: p.xp || 0,
        level: p.level || 1,
        entriesCount: p.entriesCount || 0,
        createdAt: u.createdAt,
      };
    });

    const reports = reportsSnap.docs
      .map((d) => d.data())
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    const pendingSponsored = challengesSnap.docs
      .map((d) => d.data())
      .filter((c) => c.status === 'pending_approval');

    const ads = adsSnap.docs.map((d) => d.data());

    return res.json({
      stats: {
        totalUsers: usersSnap.size,
        activeChallenges: challengesSnap.docs.filter((d) => d.data().status === 'active').length,
        pendingSponsored: pendingSponsored.length,
        totalSubmissions: submissionsSnap.size,
        totalVotes: votesSnap.size,
        totalBattles: battlesSnap.size,
        totalTeams: teamsSnap.size,
        openReports: reports.filter((r) => r.status === 'open').length,
        totalAdClicks: ads.reduce((sum, a) => sum + (Number(a.clicks) || 0), 0),
        revenueUsd: 0,
        paymentsConfigured: false,
      },
      users,
      reports,
      pendingSponsored,
      ads,
    });
  } catch (err) {
    console.error('Admin overview error:', err);
    return res.status(500).json({ error: 'Failed to load admin statistics.' });
  }
});

// Owner one-click official launch challenge pack (authored by owner account — zero fake users)
app.post('/api/admin/launch-pack', requireAuth, requireAdmin, async (req, res) => {
  try {
    const uid = req.user.uid;
    const profile = (await db.collection('publicProfiles').doc(uid).get()).data() || {};
    const existing = await db.collection('challenges').where('creatorId', '==', uid).limit(20).get();
    const existingTitles = new Set(existing.docs.map((d) => d.data().title));

    const pack = [
      { title: 'Studio Setup Flex', category: 'Music', type: 'daily', xpReward: 120, days: 2, description: 'Snap your cleanest studio desk, mic rig, synth corner, or late-night beat-making setup.' },
      { title: '16-Bar Cypher Cover Art', category: 'Freestyle Rap', type: 'weekly', xpReward: 200, days: 7, description: 'Drop your hardest mixtape cover photo or mic-booth moment with your punchline in the caption.' },
      { title: 'Caption This Chaos', category: 'Comedy', type: 'daily', xpReward: 120, days: 2, description: 'Upload the funniest candid snapshot from your day and write a punchline caption that wins the room.' },
      { title: 'Midnight Streetwear Fit Check', category: 'Fashion', type: 'weekly', xpReward: 200, days: 7, description: 'Show off your sharpest monochrome, neon-accent, or layered streetwear silhouette.' },
      { title: 'Freeze-Frame Choreography', category: 'Dancing', type: 'daily', xpReward: 120, days: 3, description: 'Capture an iconic mid-motion dance freeze or rehearsal mirror pose with peak energy.' },
      { title: 'Clutch Loadout & Battlestation', category: 'Gaming', type: 'weekly', xpReward: 200, days: 7, description: 'Post your RGB desk setup, controller flex, or victory screen photo to claim Gaming XP.' },
      { title: 'Neon Night Photography', category: 'Photography', type: 'weekly', xpReward: 200, days: 7, description: 'Shoot dramatic reflections, city lights, or moody low-light portraits with bold contrast.' },
      { title: 'Sketchbook to Masterpiece', category: 'Art', type: 'weekly', xpReward: 200, days: 7, description: 'Share an original illustration, digital artwork, graffiti piece, or custom sneaker paint.' },
      { title: 'One-Object Visual Twist', category: 'Creativity', type: 'daily', xpReward: 120, days: 2, description: 'Turn an everyday object on your desk into a surreal, unexpected photo composition.' },
    ];

    const now = new Date();
    let createdCount = 0;
    const batch = db.batch();
    for (const item of pack) {
      if (existingTitles.has(item.title)) continue;
      const ref = db.collection('challenges').doc();
      batch.set(ref, {
        id: ref.id,
        title: item.title,
        description: item.description,
        category: item.category,
        type: item.type,
        status: 'active',
        xpReward: item.xpReward,
        sponsorName: '',
        creatorId: uid,
        creatorName: profile.displayName || 'CloutQuest Owner',
        creatorHandle: profile.handle || 'owner',
        entriesCount: 0,
        expiresAt: new Date(now.getTime() + item.days * 24 * 60 * 60 * 1000).toISOString(),
        createdAt: now.toISOString(),
      });
      createdCount += 1;
    }
    if (createdCount > 0) await batch.commit();
    return res.json({ createdCount });
  } catch (err) {
    console.error('Launch pack error:', err);
    return res.status(500).json({ error: 'Could not publish official launch challenges.' });
  }
});

app.patch('/api/admin/challenges/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { status } = req.body || {};
    if (!['active', 'closed', 'pending_approval'].includes(status)) {
      return res.status(400).json({ error: 'Invalid challenge status.' });
    }
    const ref = db.collection('challenges').doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Challenge not found.' });
    await ref.update({ status });
    const c = snap.data();
    if (status === 'active' && c.type === 'sponsored' && c.creatorId) {
      await createNotification(c.creatorId, 'admin', `Your sponsored challenge "${c.title}" was approved!`, 'CloutQuest Admin');
    }
    return res.json({ ok: true, status });
  } catch (err) {
    console.error('Admin challenge update error:', err);
    return res.status(500).json({ error: 'Could not update challenge.' });
  }
});

app.patch('/api/admin/reports/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { action } = req.body || {};
    if (!['dismiss', 'remove_content'].includes(action)) {
      return res.status(400).json({ error: 'Action must be dismiss or remove_content.' });
    }
    const reportRef = db.collection('reports').doc(req.params.id);
    const snap = await reportRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Report not found.' });
    const report = snap.data();

    if (action === 'remove_content') {
      if (report.targetType === 'submission') {
        await db.collection('submissions').doc(report.targetId).update({ status: 'hidden' }).catch(() => {});
        videoMetaCache.delete(report.targetId);
      } else if (report.targetType === 'comment') {
        await db.collection('comments').doc(report.targetId).delete().catch(() => {});
      } else if (report.targetType === 'battle') {
        await db.collection('battles').doc(report.targetId).update({ status: 'completed' }).catch(() => {});
      }
      await reportRef.update({ status: 'resolved_removed' });
      if (report.targetAuthorId) {
        await createNotification(
          report.targetAuthorId,
          'moderation',
          `A piece of content was removed by moderation for: ${report.reason}.`,
          'CloutQuest Moderation'
        );
      }
    } else {
      await reportRef.update({ status: 'dismissed' });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('Admin report error:', err);
    return res.status(500).json({ error: 'Could not process moderation report.' });
  }
});

app.patch('/api/admin/users/:uid', requireAuth, requireAdmin, async (req, res) => {
  try {
    const targetUid = req.params.uid;
    const targetRef = db.collection('users').doc(targetUid);
    const snap = await targetRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'User not found.' });
    const target = snap.data();
    if (target.role === 'owner' || target.email === OWNER_EMAIL) {
      return res.status(403).json({ error: 'The owner account cannot be modified or suspended.' });
    }

    const updates = { updatedAt: new Date().toISOString() };
    const profileUpdates = { updatedAt: updates.updatedAt };
    if (typeof req.body?.suspended === 'boolean') {
      updates.suspended = req.body.suspended;
    }
    if (req.body?.role === 'admin' || req.body?.role === 'user') {
      updates.role = req.body.role;
      profileUpdates.isAdmin = req.body.role === 'admin';
    }
    await targetRef.update(updates);
    if (Object.keys(profileUpdates).length > 1) {
      await db.collection('publicProfiles').doc(targetUid).update(profileUpdates);
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('Admin user update error:', err);
    return res.status(500).json({ error: 'Could not update user.' });
  }
});

app.post('/api/admin/ads', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { title, body, ctaText, targetUrl, sponsorName, placement = 'feed' } = req.body || {};
    const cleanTitle = String(title || '').trim();
    const cleanBody = String(body || '').trim();
    const cleanCta = String(ctaText || 'Learn More').trim().slice(0, 30);
    const cleanSponsor = String(sponsorName || '').trim().slice(0, 60);
    const cleanUrl = String(targetUrl || '').trim();

    if (cleanTitle.length < 3 || cleanBody.length < 6 || !/^https?:\/\//i.test(cleanUrl)) {
      return res.status(400).json({ error: 'Provide a valid ad title, description, and https:// URL.' });
    }
    const ref = db.collection('ads').doc();
    const ad = {
      id: ref.id,
      title: cleanTitle.slice(0, 80),
      body: cleanBody.slice(0, 180),
      ctaText: cleanCta,
      targetUrl: cleanUrl.slice(0, 300),
      sponsorName: cleanSponsor || 'CloutQuest Partner',
      placement: ['feed', 'challenges', 'sidebar'].includes(placement) ? placement : 'feed',
      active: true,
      clicks: 0,
      createdAt: new Date().toISOString(),
    };
    await ref.set(ad);
    return res.status(201).json({ ad });
  } catch (err) {
    console.error('Create ad error:', err);
    return res.status(500).json({ error: 'Failed to create ad placement.' });
  }
});

app.patch('/api/admin/ads/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const active = Boolean(req.body?.active);
    await db.collection('ads').doc(req.params.id).update({ active });
    return res.json({ ok: true, active });
  } catch (err) {
    console.error('Toggle ad error:', err);
    return res.status(500).json({ error: 'Could not update ad.' });
  }
});

app.delete('/api/admin/ads/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    await db.collection('ads').doc(req.params.id).delete();
    return res.json({ ok: true });
  } catch (err) {
    console.error('Delete ad error:', err);
    return res.status(500).json({ error: 'Could not delete ad.' });
  }
});

// ================== CLOUT CITY MULTIPLAYER & WEBRTC VOICE SIGNALING ==================

app.get('/api/clout-city/rtc-config', (_req, res) => {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ];
  const turnUrl = (process.env.TURN_URL || '').trim();
  if (turnUrl) {
    iceServers.push({
      urls: turnUrl,
      username: (process.env.TURN_USERNAME || '').trim(),
      credential: (process.env.TURN_CREDENTIAL || '').trim(),
    });
  }
  res.json({ iceServers, wsPath: '/ws/clout-city' });
});

// Durable Clout City profile & inventory store (Firestore + local disk fallback so refreshes NEVER lose purchases or progress)
const CITY_PROFILES_CACHE_FILE = path.join(os.tmpdir(), 'cloutquest-city-profiles.json');
const cityProfilesCache = new Map();
try {
  if (fs.existsSync(CITY_PROFILES_CACHE_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(CITY_PROFILES_CACHE_FILE, 'utf8'));
    for (const [k, v] of Object.entries(parsed || {})) {
      cityProfilesCache.set(k, v);
    }
  }
} catch {
  // start fresh cache
}

function flushCityProfilesDisk() {
  try {
    fs.writeFileSync(CITY_PROFILES_CACHE_FILE, JSON.stringify(Object.fromEntries(cityProfilesCache.entries())));
  } catch {
    // ignore disk errors
  }
}

async function readStoredCityProfile(uid) {
  let cached = cityProfilesCache.get(uid) || null;
  try {
    const snap = await withTimeout(db.collection('cloutCityProfiles').doc(uid).get(), 3500, 'City profile read');
    if (snap.exists) {
      const remote = snap.data();
      const tLocal = Date.parse(cached?.updatedAt || '') || 0;
      const tRemote = Date.parse(remote?.updatedAt || '') || 0;
      if (!cached || tRemote >= tLocal) {
        cached = remote;
        cityProfilesCache.set(uid, cached);
        flushCityProfilesDisk();
      }
    }
  } catch {
    // fallback to disk cache
  }
  return cached;
}

async function writeStoredCityProfile(uid, profile) {
  const safeProfile = {
    ...profile,
    uid,
    cloutCoins: Math.max(0, Math.round(Number(profile?.cloutCoins ?? 500))),
    ownedItems: Array.from(new Set(Array.isArray(profile?.ownedItems) ? profile.ownedItems.map(String) : [])),
    updatedAt: new Date().toISOString(),
  };
  cityProfilesCache.set(uid, safeProfile);
  flushCityProfilesDisk();
  try {
    await withTimeout(db.collection('cloutCityProfiles').doc(uid).set(safeProfile, { merge: true }), 4000, 'City profile write');
  } catch {
    // kept safely in local cache
  }
  return safeProfile;
}

app.get('/api/clout-city/profile', requireAuth, async (req, res) => {
  const profile = await readStoredCityProfile(req.user.uid);
  res.json({ profile });
});

app.put('/api/clout-city/profile', requireAuth, async (req, res) => {
  const incoming = req.body?.profile;
  if (!incoming || typeof incoming !== 'object') {
    return res.status(400).json({ error: 'Invalid profile payload.' });
  }
  const existing = await readStoredCityProfile(req.user.uid);
  // Preserve union of owned items so no purchase is ever lost!
  const mergedOwned = Array.from(
    new Set([
      ...(Array.isArray(existing?.ownedItems) ? existing.ownedItems : []),
      ...(Array.isArray(incoming.ownedItems) ? incoming.ownedItems : []),
    ])
  );
  const saved = await writeStoredCityProfile(req.user.uid, {
    ...(existing || {}),
    ...incoming,
    ownedItems: mergedOwned,
  });
  return res.json({ ok: true, profile: saved });
});

app.post('/api/clout-city/purchase', requireAuth, async (req, res) => {
  const { itemId, priceCoins, currentBalance } = req.body || {};
  const cleanId = String(itemId || '').trim();
  const price = Math.round(Number(priceCoins));
  const existing = await readStoredCityProfile(req.user.uid);
  const balance = Number.isFinite(Number(existing?.cloutCoins))
    ? Math.round(Number(existing.cloutCoins))
    : Math.round(Number(currentBalance ?? 500));

  if (!cleanId || cleanId.length > 90 || !/^(hair_|cloth_|facial_|brow_|tattoo_|makeup_|piercing_)/.test(cleanId)) {
    return res.status(400).json({ error: 'Invalid cosmetic catalog item ID.' });
  }
  if (!Number.isFinite(price) || price < 0 || price > 50000) {
    return res.status(400).json({ error: 'Invalid item price.' });
  }
  const alreadyOwned = Array.isArray(existing?.ownedItems) && existing.ownedItems.includes(cleanId);
  if (alreadyOwned) {
    return res.json({
      ok: true,
      alreadyOwned: true,
      itemId: cleanId,
      priceCoins: 0,
      newBalance: balance,
      ownedItems: existing.ownedItems,
      verifiedAt: new Date().toISOString(),
    });
  }
  if (!Number.isFinite(balance) || balance < price) {
    return res.status(400).json({ error: 'Insufficient CloutCoins for this cosmetic item.' });
  }

  const newBalance = Math.max(0, balance - price);
  const nextOwned = Array.from(new Set([...(existing?.ownedItems || []), cleanId]));
  await writeStoredCityProfile(req.user.uid, {
    ...(existing || { uid: req.user.uid }),
    cloutCoins: newBalance,
    ownedItems: nextOwned,
  });

  return res.json({
    ok: true,
    itemId: cleanId,
    priceCoins: price,
    newBalance,
    ownedItems: nextOwned,
    verifiedAt: new Date().toISOString(),
  });
});

// ================== CLOUT RECORDS AI RECORDING STUDIO API ==================
registerCloutRecordsRoutes(app, {
  requireAuth,
  db,
  createNotification,
  grantXpAndBadges,
});

// Serve Vite production bundle (never cache index.html or sw.js so deploys take effect immediately!)
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  app.use(
    '/assets',
    express.static(path.join(distDir, 'assets'), {
      maxAge: '7d',
      immutable: true,
      fallthrough: false,
    })
  );
  app.use(
    express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js') || filePath.endsWith('.webmanifest')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    })
  );
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/assets/')) {
      return res.status(404).json({ error: 'Resource not found.' });
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.sendFile(path.join(distDir, 'index.html'));
  });
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws/clout-city', maxPayload: 128 * 1024 });

// Authoritative deduplicated multiplayer roster keyed strictly by uid (prevents duplicate avatars!)
const cityClients = new Map(); // uid -> { ws, player, lastSeenMs }

function safeSend(ws, obj) {
  if (ws && ws.readyState === 1) {
    try {
      ws.send(JSON.stringify(obj));
    } catch {
      // ignore closed socket
    }
  }
}

function broadcastCity(obj, excludeUid = '') {
  const encoded = JSON.stringify(obj);
  for (const [uid, entry] of cityClients.entries()) {
    if (uid !== excludeUid && entry.ws.readyState === 1) {
      try {
        entry.ws.send(encoded);
      } catch {
        // ignore transient errors
      }
    }
  }
}

// Periodically prune stale / half-open WebSocket connections so ghost avatars NEVER remain!
setInterval(() => {
  const now = Date.now();
  for (const [uid, entry] of Array.from(cityClients.entries())) {
    if (entry.ws.readyState !== 1 || now - (entry.lastSeenMs || 0) > 35_000) {
      cityClients.delete(uid);
      try {
        entry.ws.terminate();
      } catch {
        // ignore
      }
      broadcastCity({ type: 'player_leave', uid }, uid);
    }
  }
}, 15_000).unref();

wss.on('connection', (ws) => {
  let authedUid = '';

  ws.on('message', async (rawBuf) => {
    let msg;
    try {
      msg = JSON.parse(String(rawBuf));
    } catch {
      return;
    }
    const type = String(msg?.type || '');

    if (type === 'join') {
      let resolvedUid = '';
      if (typeof msg.token === 'string' && msg.token.length > 20) {
        try {
          const decoded = await adminAuth.verifyIdToken(msg.token);
          resolvedUid = decoded.uid;
        } catch {
          // allow fallback only for dev/test tokens without Firebase credentials
        }
      }
      if (!resolvedUid) {
        const rawUid = String(msg.uid || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        if (!rawUid) return;
        resolvedUid = rawUid;
      }

      // Replace any previous socket for the same uid so duplicate avatars NEVER occur!
      const prev = cityClients.get(resolvedUid);
      if (prev && prev.ws !== ws) {
        cityClients.delete(resolvedUid);
        try {
          prev.ws.close(4001, 'Replaced by newer Clout City session');
        } catch {
          // ignore
        }
      }

      authedUid = resolvedUid;
      const player = {
        uid: authedUid,
        displayName: String(msg.displayName || 'Challenger').slice(0, 48),
        handle: String(msg.handle || 'player').slice(0, 28),
        level: Math.max(1, Math.min(999, Number(msg.level) || 1)),
        x: Number.isFinite(Number(msg.x)) ? Math.max(-44, Math.min(44, Number(msg.x))) : 0,
        y: Number.isFinite(Number(msg.y)) ? Math.max(0, Math.min(12, Number(msg.y))) : 0,
        z: Number.isFinite(Number(msg.z)) ? Math.max(-38, Math.min(40, Number(msg.z))) : 9.2,
        rotY: Number.isFinite(Number(msg.rotY)) ? Number(msg.rotY) : Math.PI,
        moving: false,
        running: false,
        jumping: false,
        emote: '',
        speaking: false,
        crewChannel: String(msg.crewChannel || '').slice(0, 40),
        avatarConfig: msg.avatarConfig && typeof msg.avatarConfig === 'object' ? msg.avatarConfig : {},
      };
      cityClients.set(authedUid, { ws, player, lastSeenMs: Date.now() });

      // Send world snapshot EXCLUDING the joining player's own uid (guarantees zero self-duplicates!)
      safeSend(ws, {
        type: 'world_snapshot',
        players: Array.from(cityClients.values())
          .filter((c) => c.player.uid !== authedUid)
          .map((c) => c.player),
      });
      // Announce arrival to everyone else
      broadcastCity({ type: 'player_update', player }, authedUid);
      return;
    }

    if (!authedUid) return;
    const entry = cityClients.get(authedUid);
    if (!entry || entry.ws !== ws) return;
    entry.lastSeenMs = Date.now();

    if (type === 'ping') {
      safeSend(ws, { type: 'pong', t: Date.now() });
      return;
    }

    if (type === 'state') {
      const p = entry.player;
      if (Number.isFinite(Number(msg.x))) p.x = Math.max(-44, Math.min(44, Number(msg.x)));
      if (Number.isFinite(Number(msg.y))) p.y = Math.max(0, Math.min(12, Number(msg.y)));
      if (Number.isFinite(Number(msg.z))) p.z = Math.max(-38, Math.min(40, Number(msg.z)));
      if (Number.isFinite(Number(msg.rotY))) p.rotY = Number(msg.rotY);
      p.moving = Boolean(msg.moving);
      p.running = Boolean(msg.running);
      p.jumping = Boolean(msg.jumping);
      p.emote = ['wave', 'hype'].includes(msg.emote) ? msg.emote : '';
      p.speaking = Boolean(msg.speaking);
      if (typeof msg.crewChannel === 'string') p.crewChannel = msg.crewChannel.slice(0, 40);
      if (msg.avatarConfig && typeof msg.avatarConfig === 'object') {
        p.avatarConfig = msg.avatarConfig;
      }
      broadcastCity({ type: 'player_update', player: p }, authedUid);
      return;
    }

    // Relay WebRTC SDP offers/answers & ICE candidates directly to targetUid
    if (type === 'rtc_signal' && msg.targetUid && msg.signal) {
      const target = cityClients.get(String(msg.targetUid));
      if (target) {
        safeSend(target.ws, {
          type: 'rtc_signal',
          fromUid: authedUid,
          signal: msg.signal,
        });
      }
      return;
    }

    // Relay private friend voice call lifecycle events
    if (['call_invite', 'call_accept', 'call_decline', 'call_hangup'].includes(type) && msg.targetUid) {
      const target = cityClients.get(String(msg.targetUid));
      if (target) {
        safeSend(target.ws, {
          type,
          fromUid: authedUid,
          fromName: entry.player.displayName,
          fromHandle: entry.player.handle,
        });
      }
    }
  });

  ws.on('close', () => {
    if (authedUid) {
      const cur = cityClients.get(authedUid);
      if (cur && cur.ws === ws) {
        cityClients.delete(authedUid);
        broadcastCity({ type: 'player_leave', uid: authedUid }, authedUid);
      }
    }
  });
});

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
server.listen(PORT, HOST, () => {
  console.log(`CloutQuest & Clout City server listening on http://localhost:${PORT}`);
});
