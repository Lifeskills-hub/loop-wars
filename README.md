# LOOP WARS

A playable, mobile-first GPS territory game. Walk outdoors, record a route, and return within 35 m of your starting point to capture the enclosed area. The app uses Leaflet/OpenStreetMap for the live map, browser geolocation for tracking, Turf for polygon area, localStorage for offline persistence, and Firebase Authentication/Firestore for optional shared territories.

## Run locally

1. Install Node.js 22.12 or newer (or Node.js 24).
2. From this folder, run `npm install`.
3. Copy `.env.example` to `.env.local` and fill in your Firebase web app values if you want cloud sync. The game works without Firebase.
4. Run `npm run dev` and open the local URL on a phone or computer.

Location APIs require a secure context. `localhost` is allowed; a deployed site must use HTTPS. For a real phone GPS session, use the HTTPS GitHub Pages URL, grant location access, and play outdoors for a clear GPS fix. The map uses OpenStreetMap tiles and includes attribution.

## Firebase setup

1. Create a Firebase project in the [Firebase console](https://console.firebase.google.com/), register a Web App, and copy its web config values into `.env.local` (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`). These browser config values identify the app; Firestore security rules are what control access.
2. In Firebase Authentication, enable **Anonymous** sign-in.
3. Create a Cloud Firestore database.
4. Publish the included `firestore.rules` to Firestore Rules (Firebase Console → Firestore Database → Rules). Or install the Firebase CLI, run `firebase init firestore` after selecting your project, and deploy with `firebase deploy --only firestore:rules`.
5. Rebuild/redeploy after changing `.env.local`; Vite embeds `VITE_` values into the browser bundle.

Without the config, Firebase is not contacted and the UI stays in local-only mode. Cloud territory reads are public so every player can see captured polygons. Writes require an authenticated anonymous player and are owner-scoped by rules. Configure Firebase App Check and quotas before a public launch.

## GitHub Pages deployment

1. Create a GitHub repository and push this folder to its `main` branch.
2. In repository Settings → Pages, set the source to **GitHub Actions**.
3. If you want Firebase on the hosted build, add these repository Actions secrets: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, and `VITE_FIREBASE_APP_ID`. Add a build step that writes those secrets into `.env.production` before `npm run build`, or configure them as repository variables in the workflow. The default workflow deliberately builds the game in local-only mode until you supply credentials.
4. The included `.github/workflows/deploy.yml` builds and deploys on each push to `main`. Find the hosted URL in the workflow run or Pages settings.
5. Add the Pages domain to Firebase Authentication → Settings → Authorized domains. Firebase web config is public client configuration; never put admin/service-account keys in the site.

Vite is configured with relative asset paths (`base: './'`) to support both project pages and user/organization pages. See the [Vite GitHub Pages deployment guide](https://vite.dev/guide/static-deploy).

## How a loop is scored

- GPS tracking requests high-accuracy updates, rejects fixes less accurate than 50 m, and ignores points less than 4 m from the preceding point.
- A loop closes when a new fix comes within 35 m of its first accepted point, with at least four recorded points and a non-trivial first/last segment.
- Polygon area must be between 100 m² and 10 km². Territory paths are rendered as Leaflet polygons.
- Local territories and stats survive reloads in this browser profile. Firebase adds anonymous identity and a shared live territory layer; local play does not depend on network access to Firebase.

## Verification

`npm run typecheck` checks TypeScript, and `npm run build` makes a production bundle. In this workspace, dependency installation was attempted but failed because `registry.npmjs.org` could not be resolved (DNS/network access unavailable), so TypeScript and production build checks could not run. Manual GPS capture, Firebase rules in a live project, and GitHub Pages deployment require a phone/browser, Firebase project, and GitHub repository respectively; they have not been exercised here.

## Phase 2

- Server-authoritative capture verification and anti-spoofing (Cloud Functions or another trusted backend); current clients submit GPS paths and can fabricate them.
- Reliable conflict resolution for overlapping captures, territory ownership changes, and leaderboard/stat aggregation.
- Account linking and recovery so anonymous progress can move between devices.
- Background tracking, offline map tiles, battery tuning, and route recovery after browser suspension.
- Moderation/reporting, rate limits/App Check rollout, telemetry/observability, and adversarial testing before a public multiplayer launch.
