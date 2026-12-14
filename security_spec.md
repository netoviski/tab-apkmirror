# Security Specification & Invariants

## 1. Data Invariants
1. **User Isolation**: `/users/{userId}` and its subcollections (`trackedApps`, `notifications`) belong exclusively to the verified user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. **Owner Integrity**: Every document must contain `ownerId == request.auth.uid`, immutable across updates.
3. **Strict Schema Enforcement**: All writes validate exact required and allowed keys (`hasAll` and `hasOnly`), field types, regex patterns for IDs/package names, and maximum string sizes.
4. **Temporal Integrity**: `createdAt` is locked to `request.time` on create and immutable on update; `updatedAt` is locked to `request.time` on create and update.
5. **Master Gate**: Subcollection access (`trackedApps`, `notifications`) requires `userId == request.auth.uid` and verifies the parent `/users/{userId}` document exists (or allows atomic profile-first creation).

## 2. Adversarial "Dirty Dozen" Payloads Blocked
1. Unauthenticated read/write on `/users/{uid}` -> `PERMISSION_DENIED`
2. Cross-user read/write (`uid_A` accessing `/users/uid_B/trackedApps`) -> `PERMISSION_DENIED`
3. Unverified email (`email_verified == false`) attempting write -> `PERMISSION_DENIED`
4. Identity spoofing (`ownerId: "victim_uid"` inside `/users/attacker_uid`) -> `PERMISSION_DENIED`
5. Shadow field injection (`isAdmin: true` or `extraField: 1`) -> `PERMISSION_DENIED`
6. Oversized `packageName` (>160 chars) or invalid characters (`../script`) -> `PERMISSION_DENIED`
7. Oversized `appId` (>128 chars) or invalid ID characters -> `PERMISSION_DENIED`
8. Spoofed `createdAt` or `updatedAt` not matching `request.time` -> `PERMISSION_DENIED`
9. Mutating immutable `ownerId` or `createdAt` on update -> `PERMISSION_DENIED`
10. Invalid `architecture` enum (`"mips64"`) -> `PERMISSION_DENIED`
11. Negative or huge `checkIntervalMinutes` (< 1 or > 1440) -> `PERMISSION_DENIED`
12. Blanket list query on `/users/{otherUid}/trackedApps` -> `PERMISSION_DENIED`
