# Party Rater

A mobile-first app for rating a shared experience. Friends use a Google account and an invitation link. The creator runs live voting and everybody can revisit the event, revise their scores, and leave one optional comment.

## Run locally

Use Node 24 and Java 21. In PowerShell:

```powershell
npm ci
Copy-Item .env.example .env.local
```

Set `VITE_USE_EMULATORS=true` in `.env.local`. Run `npm run emulators` in one terminal and `npm run dev` in another. The Firebase Auth emulator supplies an interactive Google sign-in stub. To simulate separate users, use a normal browser window and a private window. Try creating an event, opening its invitation, and joining live voting from another account.

```powershell
npm test
npm run lint
npm run test:rules
npm run build
npm run preview
```

Use the production build and preview to test the service worker. For a cold offline launch, enable offline reading in Profile, visit an event and its comments, disconnect, then reopen. Desktop and mobile install behavior varies by browser.

Run `npx playwright install chromium` and `npm run test:e2e` to check the full flow in two independent browser sessions. Close any manually started emulators first.

## Connect your Firebase project

Create a web app and Firestore database in your Firebase Spark project. Enable the Google sign-in provider and add the local and hosted domains you use to Authentication's authorized domains. Fill in `.env.local` from the web app config and set `VITE_USE_EMULATORS=false`. Use the matching Hosting domain for the auth handler when serving the app there. Configure an OAuth redirect URI if a custom domain requires it.

Local development and loopback previews open Google sign-in in a pop-up. When using your real Firebase project locally, add `localhost` under Authentication → Settings → Authorized domains. Use the hostname without a protocol or port. Keep `VITE_FIREBASE_AUTH_DOMAIN` pointed at your Firebase Hosting auth domain and allow browser pop-ups for the local app.

```powershell
npm run build
npx firebase login
npx firebase deploy --project YOUR_FIREBASE_PROJECT_ID --only firestore:rules,firestore:indexes,hosting
```

The app uses Firestore and Firebase Authentication directly. It has no Cloud Functions. Install instructions appear on supported mobile browsers. For offline reading, opt in on a trusted device. An offline device applies access removal after reconnecting.
