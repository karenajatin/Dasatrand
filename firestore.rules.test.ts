/* ==========================================================================
   Security Rules Verification Spec — Dirty Dozen Matrix
   Documents expected PERMISSION_DENIED outcomes for all 12 attack vectors
   against /users/{userId} and /saves/{userId}.
   ========================================================================== */

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated read /saves/userA', op: 'get', path: 'saves/userA', auth: null, expect: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email write /users/userA', op: 'create', path: 'users/userA', auth: { uid: 'userA', email_verified: false }, expect: 'PERMISSION_DENIED' },
  { id: 3, name: 'Cross-user PII read /users/userB', op: 'get', path: 'users/userB', auth: { uid: 'userA', email_verified: true }, expect: 'PERMISSION_DENIED' },
  { id: 4, name: 'Cross-user write /saves/userB', op: 'update', path: 'saves/userB', auth: { uid: 'userA', email_verified: true }, expect: 'PERMISSION_DENIED' },
  { id: 5, name: 'Identity spoof ownerId on create', op: 'create', path: 'saves/userA', auth: { uid: 'userA', email_verified: true }, data: { ownerId: 'userB' }, expect: 'PERMISSION_DENIED' },
  { id: 6, name: 'Shadow field isAdmin on user create', op: 'create', path: 'users/userA', auth: { uid: 'userA', email_verified: true }, data: { isAdmin: true }, expect: 'PERMISSION_DENIED' },
  { id: 7, name: 'Shadow field cheatCash on save update', op: 'update', path: 'saves/userA', auth: { uid: 'userA', email_verified: true }, data: { cheatCash: 999999999 }, expect: 'PERMISSION_DENIED' },
  { id: 8, name: 'Immutable ownerId/createdAt mutation', op: 'update', path: 'saves/userA', auth: { uid: 'userA', email_verified: true }, data: { createdAt: '2020-01-01T00:00:00Z' }, expect: 'PERMISSION_DENIED' },
  { id: 9, name: 'Client-forged updatedAt timestamp', op: 'update', path: 'saves/userA', auth: { uid: 'userA', email_verified: true }, data: { updatedAt: '1999-01-01T00:00:00Z' }, expect: 'PERMISSION_DENIED' },
  { id: 10, name: 'ID poisoning > 128 chars or invalid chars', op: 'get', path: 'saves/' + 'a'.repeat(130), auth: { uid: 'userA', email_verified: true }, expect: 'PERMISSION_DENIED' },
  { id: 11, name: 'Value poisoning negative cash or huge string', op: 'update', path: 'saves/userA', auth: { uid: 'userA', email_verified: true }, data: { cash: -500, playerName: 'x'.repeat(200) }, expect: 'PERMISSION_DENIED' },
  { id: 12, name: 'Blanket collection list on /users and /saves', op: 'list', path: 'users', auth: { uid: 'userA', email_verified: true }, expect: 'PERMISSION_DENIED' }
];
