# Security Specification — DASATREND Firestore Rules

## 1. Data Invariants
1. **Default Deny**: Any unmatched path in `/databases/{database}/documents` is rejected (`allow read, write: if false`).
2. **Strict Ownership & Verified Identity**: Every read, create, update, and delete on `/users/{userId}` and `/saves/{userId}` requires `request.auth != null`, `request.auth.token.email_verified == true`, `isValidId(userId)`, and `request.auth.uid == userId`.
3. **No Cross-User Scraping (`list`)**: Blanket `allow list` is forbidden on both `/users` and `/saves`. Users may only access their own single document by UID.
4. **Immutable Ownership & Creation Timestamps**: `uid` / `ownerId` and `createdAt` can never change after creation, and `createdAt`/`updatedAt` must equal `request.time`.
5. **No Shadow Fields**: `create` enforces exact required/allowed keys (`hasAll` + `hasOnly`), and `update` enforces `affectedKeys().hasOnly(...)` combined with `isValid[Entity](incoming())`.
6. **PII Isolation**: User email, displayName, and photoURL live strictly in `/users/{userId}`, readable only by `userId`.
7. **Defensive Numeric & String Bounds**: All strings enforce `.size()` bounds; balances (`cash`, `rem`, `lifetimeEarnings`) are non-negative integers; `schemaVersion` is bounded `1..20`; `snapshot` must be a bounded `map` (`size() <= 40`).

## 2. The "Dirty Dozen" Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. **Unauthenticated read of `/saves/userA`**: Missing `request.auth`.
2. **Unverified email write to `/users/userA`**: `email_verified: false`.
3. **Cross-user get on `/users/userB` by `userA`**: PII leak attempt.
4. **Cross-user overwrite on `/saves/userB` by `userA`**: Unauthorized write.
5. **Identity spoofing on create `/saves/userA`**: `ownerId: "userB"` != `request.auth.uid`.
6. **Shadow/ghost field on create `/users/userA`**: Adds `isAdmin: true` or `role: "owner"`.
7. **Shadow/ghost field on update `/saves/userA`**: Adds `cheatCash: 999999999`.
8. **Immutable field mutation on update `/saves/userA`**: Changes `ownerId` or `createdAt`.
9. **Client-forged timestamp on create/update `/saves/userA`**: `updatedAt` != `request.time`.
10. **ID poisoning attack on `/saves/<150-char-or-invalid-symbols>`**: Fails `isValidId()`.
11. **Value poisoning attack on `/saves/userA`**: `cash: -500`, `cash: "hacked"`, or `playerName` > 40 chars.
12. **Blanket collection list on `/users` or `/saves`**: Scraping all users or saves.
