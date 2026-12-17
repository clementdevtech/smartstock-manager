# SmartStock POS Architecture Audit

**Audit date:** 2026-12-16  
**Overall status:** PARTIALLY VERIFIED — the confirmed authentication issues
have been remediated and backend tests pass, but missing end-to-end/offline
evidence means this is not a production-readiness approval.

## Scope and method

The initial review was read-only and compared the current working tree with
[`architecture-flow.md`](./architecture-flow.md). A follow-up applied only the
targeted authentication fixes listed below. No artifacts were published, and
no production credentials or services were used. The working tree already
contained numerous unrelated modifications and untracked files; findings
describe that working-tree snapshot, not an assumed clean commit.

Automated backend and client test suites were run. Their results confirm the
tested code paths, not real hosted or tenant PostgreSQL behavior. Many backend
tests replace database adapters with test doubles. Existing physical acceptance
reports were read as supplied evidence; physical tests were not repeated as
part of this audit.

## 1. Architecture that matches implementation

| Area | Status | Implementation evidence |
|---|---|---|
| Desktop backend startup | VERIFIED | `electron/mainApp.js:startBackend` launches the embedded server; `server/server.js:start` listens on `127.0.0.1` in Electron and connects to control PostgreSQL asynchronously. SQLite remains available if control PostgreSQL is unavailable. |
| Main role-specific login | VERIFIED | `server/controllers/authController.js:loginUser` handles admin, superadmin, manager, and employee login through `POST /api/auth/login`. |
| Admin and superadmin password check | VERIFIED | Admin and superadmin rows are read from control PostgreSQL and verified with bcrypt in `authController.js:loginUser`. Store ownership/assignment is loaded from the control database. |
| Manager lookup and password check | PARTIALLY VERIFIED | Manager identity/store metadata is resolved using control `users` and `smartstock_staff_access`; the manager password is normally checked against the tenant's `smartstock_staff_accounts`. If that tenant account is missing, the legacy control-database password hash is checked and copied to the tenant during migration. A missing/unavailable tenant database fails with an explicit 409/503; cached SQLite manager credentials do not allow fresh offline login. |
| Employee login and cache | VERIFIED | Employee password hashes, store assignment, and permissions are held in SQLite `local_users`; `authController.js:loginUser` verifies the SQLite hash. `adminController.js:getUsers` downloads eligible control staff records into the local cache. `offlineLogin.test.js` covers successful and incorrect-password cases. |
| Role/page authorization | PARTIALLY VERIFIED | `authMiddleware.js:protect` verifies HS256 JWTs, attaches an identity, and calls `pageAccess.js:requirePageAccess`; tests cover assigned/unassigned pages and superadmin/store-route separation. Staff sessions now reject missing/deleted control access records, fail closed when that lookup errors, and require a cached local identity when PostgreSQL is offline. Offline revocation still cannot be learned until connectivity returns or the token expires. |
| Admin store switching | VERIFIED for tested paths | `authController.js:selectAdminStore` requires the admin role and selects a store owned by that admin before issuing a store-scoped token. `multiStoreAdmin.test.js` covers owned and foreign store IDs. |
| Control/tenant database routing | VERIFIED in the routing helper | `storeDatabase.js:getStorePool` tries the admin-wide profile, then a legacy per-store profile. It does not fall back to control PostgreSQL for operational data; missing profiles and configured-database failures return errors. Tests cover no-control-fallback, admin-wide pools, legacy pools, and a missing previously configured profile. |
| Encrypted tenant profiles and TLS | VERIFIED in code and unit tests | `secretVault.js` uses AES-256-GCM; admin-wide and legacy profile APIs encrypt connection URL and CA material. `storeDatabase.js:createVerifiedPool` validates hosts and initializes TLS; `config/db.js:buildPoolConfig` forbids disabling TLS verification in Electron/production. Tests cover profile encryption, CA validation, and TLS configuration, but not a production database connection. |
| Tenant migrations and pool invalidation | VERIFIED in code and unit tests | `storeDatabase.js:initializeStoreSchema` applies ordered migrations under an advisory lock; admin profile updates/removals invalidate that admin's pools. Existing non-empty unmarked databases are rejected. |
| Sales and stock idempotency | PARTIALLY VERIFIED | Sales use a UUID `saleId`, a local transaction, and tenant `ON CONFLICT (sale_id)` handling. Stock movements use `movementId` and a unique local index. Inventory sync uses version checks and marks conflicts. Tests exercise a lost sales-sync response, store routing, and inventory version conflicts, but not multi-device production races. |
| Background sync | PARTIALLY VERIFIED | `server.js:runSalesSync` and `runAuxSync` run after control PostgreSQL connects and on 60-second/30-second intervals. Workers scope queued rows by their stored `adminId`/`storeId`. Retry and failure behavior is not uniform across queues; see below. |

### Authentication matrix

| Role | Account/password source | Authentication API | Store/permission source | Fresh sign-in without hosted PostgreSQL |
|---|---|---|---|---|
| Admin | Control PostgreSQL `users`; bcrypt password check there | Main path: `POST /api/auth/login` | Control `stores`; admin-wide identity in JWT | NOT IMPLEMENTED. Desktop has a separate, 24-hour admin scanner-only grant; it is not a normal session. |
| Superadmin | Control PostgreSQL `users`; bcrypt password check there | Main path: `POST /api/auth/login` | Superadmin role from control account; platform routes enforce superadmin access | NOT IMPLEMENTED. |
| Store manager | Control `users`/`smartstock_staff_access` identity plus tenant `smartstock_staff_accounts`; legacy password hash may be read from control during tenant-account migration | Main path: `POST /api/auth/login` | Control assignment and tenant permissions | NOT IMPLEMENTED. Missing manager tenant setup or connectivity returns an error. |
| Employee/user | Cached SQLite `local_users`; bcrypt password check in SQLite | Main path: `POST /api/auth/login` | Cached SQLite store assignment and permissions, refreshed from control when available | IMPLEMENTED for a cached local account on the embedded backend. Limited by the offline-token risk below. |

## 2. Documented behavior that differs or is incomplete

| Finding | Status | Evidence and impact |
|---|---|---|
| Legacy auth URLs use the main authorization policy | VERIFIED | `server/routes/userRoutes.js` retains the legacy URLs but delegates registration and login to `authController.register` and `authController.loginUser`; login uses the same rate-limit policy as `/api/auth/login`. The obsolete generic registration/login controller implementations were removed. |
| Manager credential placement is understated | PARTIALLY VERIFIED | The flow says manager passwords are checked in the tenant database and only routing metadata resides in control PostgreSQL. `syncStaffAccounts.js` writes the password hash to control `users`; manager login also checks that legacy hash when a tenant account needs migration. Normal manager authentication is tenant-backed, but the control database can hold and use the legacy hash. |
| Desktop fallback is narrower than “hosted service unavailable” may imply | PARTIALLY VERIFIED | `client/src/utils/api.js:api` tries the local backend after a network-level `fetch` rejection. If the hosted API responds with HTTP 5xx/503, the response is parsed and returned as an error; it does not switch to local. Login UI has no separate retry-on-HTTP-error path. |
| Password reset is not a complete offline flow | PARTIALLY VERIFIED | The current forgot-password UI uses `/send-verification-email` and `/verify-email-code`, which creates the reset token; `/reset-password` updates the matching control or local password record. Email-code issuance/verification requires the control database and email service. The separate `/request-password-reset` and `/verify-reset-code` endpoints are not used by the current UI. |
| The API route list is stale/incomplete | FAILED | `architecture-flow.md` omits currently mounted `/api/payments`, `/api/public/auth-experience`, `/api/customer-credit`, and `/api/scanner` groups. See `server/server.js` route mounts. |
| Retry semantics do not always leave work automatically retryable | PARTIALLY VERIFIED | Sales, receipts, customer, and expense sync mark rows `failed` after five attempts; their workers select only `pending` rows, so retry stops until something explicitly resets them. Inventory rows remain `pending` but are filtered out once retry count reaches five. Records are retained, but “queued and automatically retried” is not true indefinitely for every failure. |
| Customer-credit synchronization is request-triggered, not a periodic worker | PARTIALLY VERIFIED | `server/server.js:runAuxSync` does not schedule `syncCustomerCredit`. `customerCreditController.js:syncTenant` invokes it during selected credit API operations, so retry depends on later user/API activity rather than the documented general background retry loop. |
| Missing store IDs use a default identity in several local controllers | NOT TESTED — no confirmed cross-tenant bypass | Sales, expenses, forecast, customers, and customer-credit helpers use `"default-store"` when `req.user.storeId` is absent. Reviewed SQLite queries also scope by `adminId`; tenant pool routing requires both identifiers. Every controller/default-store combination was not runtime-tested. |
| “Financial conflict handling is safe” is not established end-to-end | NOT TESTED | There is local transactional sale creation and sale-ID idempotency, and customer-credit events have unique IDs. Tests use injected adapters; no real multi-device concurrent sale/payment/credit conflict or network-partition acceptance test was run. |

## 3. Security findings

The security review identified the following confirmed issues. No secret values
are included.

| # | Severity | File | Lines | Vulnerability | Confidence | Remediation |
|---|----------|------|-------|---------------|------------|-------------|
| 1 | 🟠 HIGH | [`server/routes/userRoutes.js`](../server/routes/userRoutes.js), [`server/controllers/userController.js`](../server/controllers/userController.js) | Original audit: 14-15; 24-54, 70-106. Remediation: 18-20 | At the audit snapshot, public legacy registration bypassed the documented gate and legacy login was a separate, unthrottled JWT path. | 9/10 | REMEDIATED — legacy URLs now use the role-aware auth handlers and login limiter; the generic controller paths were removed. |
| 2 | 🟡 MEDIUM | [`server/controllers/authController.js`](../server/controllers/authController.js), [`server/middleware/authMiddleware.js`](../server/middleware/authMiddleware.js) | 23-33; 62-81, 160-165 | At the audit snapshot, stale local staff records could survive missing control access rows, errors could reach claims fallback, and cached employee JWTs lasted seven days. | 9/10 | REMEDIATED — missing/deleted rows reject, control lookup errors return 503, offline staff tokens require a matching active local record, and desktop staff JWTs expire after 24 hours. Offline revocation remains deferred until reconnect or expiry. |

These are historical findings from the initial audit. The remediation column
describes current code; the original line numbers refer to the pre-fix snapshot.

### Other security controls observed

- Passwords use bcrypt hashing; main account registration and staff creation use
  cost 12.
- Tenant profile URL and CA contents are encrypted before storage; the admin
  profile API returns status metadata rather than credentials.
- Electron secure storage uses Electron `safeStorage`; offline scanner grants
  are admin-only, store-scoped, and limited to 24 hours.
- Electron generates a per-installation JWT key by default, while environment
  variables can override it. The hosted and desktop deployment configurations
  were unavailable, so actual key separation is NOT TESTED.
- API page access is enforced server-side, not solely by the React route guards.
- Production/Electron PostgreSQL TLS verification cannot be disabled by the
  standard configuration path.
- These controls were verified by source inspection and available tests, not by
  a production deployment assessment.

## 4. Offline capabilities actually implemented

| Capability | Status | Evidence / limitation |
|---|---|---|
| Embedded Express backend and SQLite | VERIFIED in code | Electron starts a localhost-only backend; server startup does not wait for control PostgreSQL. |
| Employee offline login | VERIFIED in automated tests; NOT physically end-to-end tested | Requires an employee account in local SQLite. Manager SQLite rows are explicitly rejected for fresh manager login. |
| Admin offline access | PARTIALLY VERIFIED | A desktop-only 24-hour admin grant enters scanner-only mode. It is not a general store-workspace session and blocks API requests. |
| Manager and superadmin offline login | NOT IMPLEMENTED | Fresh login requires PostgreSQL; manager additionally requires the tenant account database. |
| Local sales and inventory queue | VERIFIED in code and unit tests | Sale and stock changes are committed locally with admin/store identity before synchronization. Sales use sale UUIDs; stock movements use movement IDs. |
| Customer, expense, employee, and staff-account queues | PARTIALLY VERIFIED | Local tables and sync code exist; worker retry behavior varies and customer-credit sync is request-triggered. |
| Sync resumption after connectivity returns | PARTIALLY VERIFIED | Control PostgreSQL reconnects on a timer; sales and auxiliary workers rerun on intervals while control PostgreSQL is connected. No full disconnected desktop restart flow was demonstrated. |
| Conflict handling | PARTIALLY VERIFIED | Inventory version conflicts are marked; other business-data/payment conflict outcomes have not been tested under real concurrent clients. |

## 5. Automated tests executed

| Command | Result |
|---|---|
| `npm --prefix server test` (after fixes) | PASS — 159 tests, 0 failures. Includes authentication role cases, offline login, legacy route wiring, revocation fail-closed behavior, role/page access, store switching, tenant routing, TLS/profile checks, and sync behavior. |
| `npm --prefix client test` (during initial audit) | PASS — 66 tests, 0 failures. Includes offline scanner grant, cached shell, inventory/POS utilities, and scanner behavior; not rerun because the remediation changed server code only. |

These are automated tests in the current worktree. Database-focused tests
commonly inject fake pools or query functions. Passing results do not prove
production PostgreSQL availability, real TLS handshakes, deployment secrets,
or offline persistence after a disconnected desktop restart. Five focused
regression tests were added for legacy auth route wiring, missing staff access,
control lookup failure, cached employee access during a genuine PostgreSQL
outage, and rejecting claims without a local employee record. The existing
offline login test now also asserts the desktop staff-token lifetime.

## 6. Physical and production tests still required

The existing acceptance reports record camera activation and online stock
receive/adjustment exercises. They explicitly do **not** establish physical
barcode/QR decoding or complete offline desktop operation. Still required:

1. Disconnect the laptop from the network, sign in with a cached employee,
   complete supported sales/inventory/credit operations, close/reopen the app,
   reconnect, and confirm records synchronize once.
2. Verify the 24-hour admin scanner grant through app close/reopen, expiry,
   logout, and revoked-account scenarios.
3. Perform physical barcode/QR scans across formats, lighting, distances, and
   angles; test the USB keyboard-wedge scanner and duplicate scans.
4. Run real tenant PostgreSQL integration tests for manager login, profile
   changes, migrations, TLS CA/SNI, pool invalidation, and database failure
   behavior.
5. Exercise two clients concurrently creating sales, changing stock, collecting
   payments, and changing customer credit while injecting lost responses and
   connectivity loss.
6. Validate authentication and authorization against the production
   deployment configuration without exposing credentials; verify hosted and
   embedded signing-key configuration and staff-token revocation behavior.

## 7. Recommended fixes, ordered by severity

1. **HIGH — REMEDIATED.** Legacy `/api/users/register` and `/api/users/login`
   delegate to the role-aware auth handlers; login shares the same limiter.
   Route-wiring and full backend tests pass.
2. **MEDIUM — REMEDIATED with an offline limitation.** Staff middleware rejects
   missing/deleted control records, returns an explicit service error when the
   connected control lookup fails, and requires a matching active local record
   while offline. Embedded staff JWT lifetime is 24 hours. Offline revocation
   cannot be immediate without a connection; production reconnect, expiry, and
   revoked-account acceptance testing remains required.
3. **MEDIUM — make sync terminal states actionable.** Provide a retry/recovery
   path for retained `failed` rows and for inventory rows excluded at the retry
   cap; include customer-credit sync in a deliberate retry strategy.
4. **MEDIUM — decide the desktop fallback contract.** Either fall back to the
   local employee service for selected hosted 5xx responses or document that
   fallback only occurs when the hosted network request itself fails; test the
   chosen behavior.
5. **LOW — consolidate and document password reset routes.** Keep one reset
   flow and clearly state that email-code reset requires the control service.
6. **LOW — update the API group list in `architecture-flow.md`.** Include
   payments, customer credit, scanner, and public auth-experience routes, and
   clarify manager hash migration and per-queue retry limits.

## Conclusion

Core role routing, tenant database selection, encrypted profiles, and several
offline queues are present and covered by automated tests. The two confirmed
authentication issues from the initial audit have targeted fixes and backend
regression coverage. Offline employee login and queued writes are implemented,
but full disconnected desktop acceptance, manager/tenant integration, and
multi-client financial conflict behavior remain unverified. Do not treat this
audit or passing test suites as a production-readiness approval.
