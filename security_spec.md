# Security Specification (Phase 0)

## 1. Data Invariants
1. No unauthenticated or unverified user can read or write any workspace collection (`proformas`, `advisors`, `brandingAssets`, `machineChunks`, `config`, `teamMembers`, `authorizedEmails`, `accessRequests`).
2. Only the single designated admin (`aramos@platino.hn`) may use Google Auth or bootstrap/link password auth on the same admin UID (`role == 'admin'`). Non-admin users can only be provisioned by the admin using username/password (`authMethod == 'password'`, `role == 'advisor'`) — Google Sign-In and self-registration are completely blocked for regular users.
3. No duplicate admin accounts can be created or promoted (`uid != request.auth.uid` requires `incoming().role == 'advisor'`).
4. `teamMembers/{uid}` contains user identity PII and is strictly readable only by the document owner (`uid == request.auth.uid`) or the admin.
5. Every `create` and `update` passes a standalone `isValid[Entity]()` schema validator verifying exact keys (`hasAll`/`hasOnly`), data types, bounded string lengths, bounded array sizes (`items` <= 50, machine chunks <= 150), `createdByUid == request.auth.uid` integrity, and server timestamps (`request.time`).
6. Creating a proforma requires an atomic update of `config/counter` ensuring `getAfter(/databases/$(database)/documents/config/counter).data.nextNumber >= incoming().numeroSecuencia + 1`.
7. Disabled users (`teamMembers/{uid}.enabled == false`) are synchronously denied all reads and writes across every collection, and non-admin users can only access/modify records allowed by `teamMembers/{uid}.permissions` (including `verTodasProformas == false` scoping `proformas` strictly to `createdByUid == request.auth.uid`).

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read**: `get /proformas/PLAM-00001` with `auth = null`.
2. **Unverified Email Spoof**: `create /teamMembers/u1` with `email: "aramos@platino.hn", email_verified: false`.
3. **Self-Privilege Escalation / Duplicate Admin**: `create /teamMembers/u2` with `role: "admin"` or `update /teamMembers/u2` promoting `role` to `"admin"` or mutating `enabled`/`permissions`.
4. **Google Non-Admin Self-Join**: `create /teamMembers/u3` by non-admin `@platino.hn` Google user or `create /accessRequests/u3`.
5. **Ghost Field Shadow Update**: `update /proformas/PLAM-00001` including `{ isAdminOverride: true }`.
6. **Counter Tampering by Non-Admin**: `update /config/counter` changing `prefix` or decrementing `nextNumber` by a non-admin advisor.
7. **Orphan Proforma Without Counter**: `create /proformas/PLAM-00999` with `numeroSecuencia: 999` without atomically incrementing `config/counter`.
8. **PII Cross-Read**: `get /teamMembers/otherUid` by non-admin user.
9. **ID Poisoning**: `create /proformas/../../bad$id` with invalid characters or >128 chars.
10. **Oversized Array Exhaustion**: `create /proformas/PLAM-00002` with `items` length 51 or empty `items` length 0.
11. **Immutable Field Mutation**: `update /proformas/PLAM-00001` altering `createdByUid`, `correlativo`, `numeroSecuencia`, or `createdAt`.
12. **Terminal State Bypass**: `update /proformas/PLAM-00001` when `existing().estado == "anulada"` by non-admin user.
13. **Disabled Account / Restricted Scope Bypass**: `list /proformas` when `teamMembers/{uid}.enabled == false` or `get /proformas/otherDoc` when `permissions.verTodasProformas == false`.
