# Security Specification — Ruangan Sakura Handover (Firestore)

## 1. Data Invariants
1. Every document access requires an authenticated user (`request.auth != null`).
2. Owner authentication (`isBootstrappedOwner()`, `isOwner()`) strictly requires a verified Google email (`request.auth.token.email_verified == true`). Unverified emails (`email_verified == false`) can never satisfy `isBootstrappedOwner()`, `isOwner()`, or invite claims.
3. Nurse username/password accounts authenticate via Firebase Auth (`sign_in_provider == 'password'`) and are authorized **only** if an active `role: 'nurse'` profile document exists at `/users/{request.auth.uid}` created by the Owner. Self-registration as an active nurse or Owner is denied.
4. `users/{userId}` PII is strictly readable only by the Owner or the document owner (`request.auth.uid == userId`).
5. All `wards/{wardId}/beds/{bedId}`, `movements`, and `history` documents can only be read or written by active authorized ward members (`isOwner()` or active member of `wards/{wardId}`).
6. `createdAt` and `updatedAt` fields must equal `request.time`, and `createdAt` / `ownerUid` / `uid` are immutable once created.
7. Every document ID variable (`userId`, `inviteId`, `wardId`, `bedId`, `staffId`, `movementId`, `historyId`, `logId`) must pass `isValidId()` (`^[a-zA-Z0-9_-]+$`, `<= 128` chars).
8. `allow list` rules never use `get()` or `exists()`, evaluating only `resource.data` and auth claims (`isBootstrappedOwner()` or `resource.data.ownerUid == request.auth.uid` or `request.auth.uid in resource.data.memberUids` or `resource.data.authUid == request.auth.uid`).
9. `wards/{wardId}/masterDokter/{doctorId}` is readable by active ward members for dynamic doctor search, while `create` and `update` are restricted exclusively to Owner (`isOwner()`), with `delete` disabled (`allow delete: if false`, doctors are deactivated via `status: 'Tidak Aktif'`).

## 2. Dirty Dozen Adversarial Payloads
1. **Unauthenticated read of beds**: `auth: null` -> `GET /wards/sakura/beds/bed-01` -> `PERMISSION_DENIED`.
2. **Email spoofing without verification**: `auth: { uid: 'u1', token: { email: 'destria.one@gmail.com', email_verified: false, firebase: { sign_in_provider: 'password' } } }` -> `READ/WRITE` -> `PERMISSION_DENIED`.
3. **Self-assigned Owner or active Nurse escalation**: Non-owner creates `/users/u2` with `{ role: 'owner', active: true }` or `{ role: 'nurse', active: true }` via password auth -> `PERMISSION_DENIED`.
4. **Cross-user PII read**: Nurse A reads `/users/nurseB` -> `PERMISSION_DENIED`.
5. **Shadow field injection on bed update**: Authorized nurse updates `/wards/sakura/beds/bed-01` with extra ghost field `{ isHack: true }` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Creating `/wards/sakura/beds/bad..id/../../x` or 200-char ID -> `PERMISSION_DENIED`.
7. **Timestamp spoofing**: Creating `/wards/sakura/movements/m1` with `createdAt: "2026-01-01"` instead of `request.time` -> `PERMISSION_DENIED`.
8. **Immutable field mutation**: Updating `/wards/sakura` changing `ownerUid` -> `PERMISSION_DENIED`.
9. **Unauthorized staff credential read**: Nurse A attempts to read `/wards/sakura/staff/s2` belonging to Nurse B -> `PERMISSION_DENIED`.
10. **Unauthorized security policy update**: Nurse attempts to update `securityPolicy` on `/wards/sakura` -> `PERMISSION_DENIED`.
11. **Unauthorized audit log read**: Nurse attempts to read `/wards/sakura/auditLogs/a1` -> `PERMISSION_DENIED`.
12. **Blanket list scraping**: Unrelated signed-in user attempts `LIST /wards/sakura/movements` -> `PERMISSION_DENIED`.
13. **Non-owner MASTER_DOKTER tampering**: Nurse attempts to create, edit, or delete `/wards/sakura/masterDokter/dok-001` -> `PERMISSION_DENIED`.
