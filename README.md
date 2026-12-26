# CloutQuest

Competitive social gaming platform where creators complete creative challenges across 9 categories, upload compressed photo entries, battle 1v1, form multiplayer squads, earn XP and collectible badges, and climb live global and weekly leaderboards.

## Features

- **Google Sign-In & Customizable Profiles**: Display name, unique `@handle`, bio, favorite category, banner theme, compressed avatar upload, animated XP bar, and daily login streaks.
- **9 Creative Challenge Categories**: Music, Freestyle Rap, Comedy, Fashion, Dancing, Gaming, Photography, Art, and Creativity.
- **Daily, Weekly, Community & Sponsored Challenges**: Create community challenges or submit sponsored challenge requests for owner approval.
- **Vertical Discovery Feed**: Snap-scrolling vertical showcase with likes, comments, follows, Web Share / deep link sharing, and content reporting.
- **Anti-Bot Protected Community Voting**: Server-verified Firebase Auth identity, one-vote-per-target Firestore transactions, self-vote blocking, dwell verification, and sliding-window rate limits.
- **One-on-One Creator Battles**: Launch open 1v1 showdowns, accept opponent slots, vote head-to-head with live percentage meters, and crown winners for +250 XP.
- **Multiplayer Squads**: Create or join 5-player teams to stack collective Team XP.
- **Creator Analytics & Friend Invitations**: Real-time engagement breakdowns and shareable referral links (`?invite=CODE`).
- **Owner Command Center**: Role-protected Admin Dashboard to publish official challenges, approve sponsored campaigns, moderate reported content, manage users, and toggle optional sponsor placements.
- **PWA Installable**: Includes `manifest.webmanifest`, service worker, and iOS/Android home screen icons.
- **Fair Play Policy**: Core gameplay is 100% free. XP and leaderboard points have no monetary value. Paid features (CloutQuest Pro \$4.99/mo, promoted posts) remain disabled until payment processing is configured.

## Local Development

```bash
npm install
npm run build
npm start
```

## Security Rules

Firestore security rules live in `firestore.rules` (aligned with `firebase-blueprint.json`). All writes are validated server-side in `server.js` using Firebase Admin SDK token verification.
