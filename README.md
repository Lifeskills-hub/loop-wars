# LOOP WARS

A playable, mobile-first GPS territory game inspired by Paper.io. GPS starts automatically. Leave your colored territory to draw a trail, then return to any of your land to claim the enclosed area. The app uses Leaflet/OpenStreetMap for the live map, browser geolocation for tracking, Turf for polygon area, localStorage for offline persistence, and Firebase Authentication/Firestore for shared territories.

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

## Territory and trail rules

- If the current GPS position is outside your owned territory, the game grants a 10 m starter base for that session. You can also start from an existing base.
- The trail only appears after you leave your colored land. It closes when an accepted GPS fix returns to any of your territory, not necessarily the starting point.
- A trail must be at least 25 m long and enclose at least 100 m² to capture. Accepted fixes must have accuracy of 50 m or better; trail points are spaced at least 4 m apart, except the return-to-land point is always included.
- After a capture, GPS stays active. A new trail begins automatically when you leave your expanded territory.
- Territory paths are saved locally and synced to Firestore. Other players' territories are visible in different colors. Live opponent trails, trail cutting, and territory stealing are not implemented yet.

## Verification

`npm run build` runs the TypeScript project build and creates the production bundle. The current build succeeds. GitHub Pages and Firebase connection were verified. Manual capture with a real GPS walk was not verified in this workspace; phone accuracy and a physical trail are needed for that check.

## Phase 2

- Live multiplayer trail presence, trail cutting, and territory stealing.
- Server-authoritative capture verification and anti-spoofing (Cloud Functions or another trusted backend); current clients submit GPS paths and can fabricate them.
- Reliable conflict resolution for overlapping captures, territory ownership changes, and leaderboard/stat aggregation.
- Account linking and recovery so anonymous progress can move between devices.
- Background tracking, offline map tiles, battery tuning, and route recovery after browser suspension.
- Moderation/reporting, rate limits/App Check rollout, telemetry/observability, and adversarial testing before a public multiplayer launch.
