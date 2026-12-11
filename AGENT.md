# Party Rater agent guide

Use Node 24 and install dependencies with `npm ci`. Run `npm run lint`, `npm run build`, and `npm test`. For Firestore changes also run `npm run test:rules` with Java 21. Run `npm run test:e2e` to check the two-account browser flow. For interactive testing without a Firebase project, use `npm run emulators` and `npm run dev` with an emulator-enabled `.env.local`. Full setup is in README.md.

- Keep `src/domain.ts` independent of React and Firebase. Put database operations in `src/data.ts` and maintain `firestore.rules` alongside them.
- Verify rules with direct client requests. UI permissions are a convenience. Preserve vote privacy even from the creator, require every active vote before reveal, and keep reveal and advance separate. Keep event access separate from live participation.
- Use one document per author and category for votes and one comment per author and event. Keep server timestamps on comments. Score each rated category equally.
- Localize app copy in `src/i18n.ts` for both Ukrainian and US English. Keep source IDs independent of translated labels. Use the theme variables and SVG artwork.
- Treat offline data as read-only and account-specific. Do not add private responses to the service worker cache. Check reconnection, removal, and account changes when touching caching.
- Avoid product Firebase deployments and Git initialization unless requested. Keep project-specific configuration in `.env.local`.
