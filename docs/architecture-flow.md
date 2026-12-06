# SmartStock POS — Application Flow

This diagram documents the current repository implementation. It separates
the working local/offline paths from the hosted cross-device architecture that
is not yet connected to the Windows desktop client.

## Runtime and data stores

```mermaid
flowchart LR
    U[User] --> Installer[Windows installer]
    Installer --> Electron[Electron main process]
    Electron --> SecureCheck{Secure config complete?}
    SecureCheck -- No --> Setup[First-run secure setup]
    Setup --> DPAPI[Electron safeStorage<br/>Windows DPAPI]
    DPAPI --> Config[Encrypted per-install config<br/>JWT key, control DB URL, optional CA]
    SecureCheck -- Yes --> Backend
    Config --> Backend[Electron starts embedded Express backend]
    Backend --> LocalAPI[127.0.0.1:3333]
    Backend --> SQLite[(Local SQLite<br/>userData/data.db)]
    Backend --> ControlPG[(Configured control PostgreSQL)]

    Electron --> Renderer[React renderer]
    Renderer --> DesktopRouter[HashRouter on desktop]
    DesktopRouter --> LocalAPI

    WebMobile[Web and mobile clients] --> CloudAPI[HTTPS API from VITE_API_URL]
    CloudAPI --> HostedBackend[Hosted Express backend]
    HostedBackend --> HostedControlPG[(Hosted control PostgreSQL)]

    subgraph ControlPlane[Control plane — default PostgreSQL]
        HostedControlPG --> Admins[Admin and superadmin accounts<br/>password hashes]
        HostedControlPG --> Stores[Store directory and account metadata]
        HostedControlPG --> Profiles[Encrypted admin database profiles]
        HostedControlPG --> Audit[Audit and integration records]
        HostedControlPG --> Activity[smartstock_account_activity<br/>last seen, store, surface]
    end

    subgraph TenantData[Tenant operational databases]
        ProfileAPI[Admin database API<br/>GET/PUT /api/admin/database] --> Profiles
        Profiles --> TenantPool[One shared PostgreSQL pool<br/>per admin account]
        LegacyProfiles[Legacy per-store profiles] --> TenantPool
        TenantPool --> TenantPG[(Admin-owned PostgreSQL)]
        TenantPG --> TenantRows[Operational rows scoped by<br/>adminId and storeId]
        TenantPool --> Migrations[Store schema migrations]
    end

    LocalAPI --> AuthAPI[Auth, role, and page-access middleware]
    HostedBackend --> AuthAPI
    Renderer -. Windows desktop is not routed to hosted API yet .-> HostedBackend
    AuthAPI --> Routes[API route groups<br/>auth, items, sales, customers, integrations, activity,<br/>employees, expenses, reports, forecast, targets,<br/>CSV, settings, keys, backup, admin, super-admin]
    Routes --> SQLite
    Routes --> ControlPG
    Routes --> TenantPool

    subgraph LocalOffline[Offline-first local data]
        SQLite --> LocalUsers[Cached employee accounts<br/>and employee directory]
        SQLite --> Outboxes[Pending sales, inventory,<br/>employees, expenses, and sync work]
    end
    Outboxes --> SyncWorkers[Background sync workers<br/>startup and retry intervals]
    SyncWorkers --> TenantPool

    Health[GET /api/health] --> HealthResult[Current backend and<br/>control PostgreSQL status]
    HealthResult -. Not a persisted history .-> HostedControlPG
    Renderer --> Heartbeat[POST /api/activity/heartbeat<br/>every 30 seconds]
    Heartbeat --> LocalAPI
    Heartbeat -. Hosted clients .-> CloudAPI
    AuthAPI --> Activity
```

## Database connections and routing

```mermaid
flowchart LR
    Renderer[Windows React app] --> LocalAPI[Embedded API<br/>127.0.0.1:3333]
    SecureStorage[Windows secure storage<br/>control DB URL and JWT key] --> ControlConnect
    LocalAPI --> SQLite[(Local SQLite<br/>offline employees and pending work)]
    LocalAPI --> ControlConnect{Control PostgreSQL reachable?}

    ControlConnect -- Yes --> ControlDB[(Default or configured<br/>control PostgreSQL)]
    ControlDB --> AuthData[Admin and staff credentials<br/>store metadata]
    ControlDB --> EncryptedProfile[Encrypted per-admin<br/>tenant DB URL and CA]
    ControlDB --> LegacyConfig[Legacy per-store DB profiles]
    ControlConnect -- No --> OfflineLookup[Try cached employee login]
    OfflineLookup --> OfflineAuth{Cached employee account?}
    OfflineAuth -- Yes --> SQLite
    OfflineAuth -- No --> AuthError[Admin and superadmin login unavailable;<br/>employee not cached or service error]

    LocalAPI --> Authenticated[Authenticate request and check role]
    Authenticated --> RoleAccess{Authenticated account level?}
    RoleAccess -- Superadmin --> SuperadminAPI[Platform-level routes<br/>admins, keys, integrations, legacy store DB config]
    SuperadminAPI --> ControlDB
    SuperadminAPI --> LegacyConfig
    RoleAccess -- Admin --> AdminAPI[Admin account and database-profile routes]
    AdminAPI --> ControlDB
    AdminAPI --> EncryptedProfile
    RoleAccess -- Admin --> StoreRequest[Store operational request]
    RoleAccess -- Store staff --> StoreRequest
    StoreRequest --> Resolve[Resolve adminId and storeId<br/>from authenticated identity]
    Resolve --> ProfileLookup{Admin tenant profile exists?}
    ProfileLookup -- Yes --> Decrypt[Decrypt profile on backend]
    Decrypt --> SecureTenant[TLS certificate verification<br/>optional validated public CA]
    SecureTenant --> TenantConnect{Connection and migrations succeed?}
    TenantConnect -- Yes --> TenantPool[Shared PostgreSQL pool<br/>for this admin]
    TenantConnect -- No --> DBError[Return explicit database error<br/>never silently switch databases]

    ProfileLookup -- No --> LegacyLookup{Legacy per-store profile exists?}
    LegacyLookup -- Yes --> LegacyConnect[Connect to legacy store PostgreSQL<br/>with TLS verification]
    LegacyConnect --> LegacyPool[Legacy per-store pool]
    LegacyLookup -- No --> ControlFallback[Use control DB only for<br/>routes configured there]

    TenantPool --> TenantDB[(Admin-owned PostgreSQL)]
    LegacyPool --> LegacyDB[(Legacy store PostgreSQL)]
    TenantDB --> ScopedData[Operational data scoped by<br/>adminId and storeId]
    LegacyDB --> ScopedData
    ControlFallback --> ControlDB

    SQLite --> Outbox[Offline changes stay queued locally]
    Outbox --> Sync[Background retry/sync worker]
    Sync --> TenantPool
    Sync -. Tenant DB unavailable .-> Outbox
```

In the normal connected Windows flow, SQLite and the control PostgreSQL serve
different purposes; an admin's tenant PostgreSQL pool is opened when its
store-level data is requested. All stores belonging to that admin share that
tenant pool. Superadmins use the live control PostgreSQL for platform-level
actions; the superadmin API does not route them directly to an admin's
operational database. Admin and store-staff operational requests follow the
tenant/legacy routing shown above. Offline employee work remains in SQLite
and queued changes are retained until synchronization succeeds.

## Startup and sign-in

```mermaid
flowchart TD
    Start[Launch SmartStock] --> ReadConfig[Read Electron secure storage]
    ReadConfig --> Complete{JWT key and PostgreSQL<br/>configuration present?}
    Complete -- No --> FirstRun[Show secure setup]
    FirstRun --> Validate[Validate URL and optional public CA]
    Validate --> Save[Save values with OS secure storage]
    Save --> StartBackend
    Complete -- Yes --> StartBackend[Start embedded backend]
    StartBackend --> SQLiteInit[Initialize local SQLite]
    StartBackend --> PGConnect[Connect to configured control PostgreSQL<br/>TLS verification enabled]
    SQLiteInit --> MainWindow[Open React login screen]
    PGConnect --> MainWindow

    MainWindow --> AuthChoice{Login, register,<br/>or password reset?}
    AuthChoice -- Register --> Register[POST /api/auth/register]
    Register --> ControlRegistration[Create/verify account<br/>in control PostgreSQL]
    ControlRegistration --> MainWindow
    AuthChoice -- Password reset --> Reset[Request and verify reset code]
    Reset --> ControlReset[Update account in control PostgreSQL]
    ControlReset --> MainWindow
    AuthChoice -- Login --> Login[Submit email and password]
    Login --> PGAvailable{Control PostgreSQL connected?}
    PGAvailable -- Yes --> UserLookup[Look up admin or staff account]
    UserLookup --> PasswordCheck{Password hash matches?}
    PasswordCheck -- No --> Invalid[401 invalid credentials]
    PasswordCheck -- Yes --> IssueJWT[Issue signed JWT]
    IssueJWT --> CacheStaff[Cache eligible online staff<br/>for offline use]
    CacheStaff --> AppHome[Route by role and permissions]

    PGAvailable -- No --> LocalLookup[Look up local employee account]
    LocalLookup --> LocalFound{Employee account cached?}
    LocalFound -- No --> AdminUnavailable[503 admin sign-in unavailable]
    LocalFound -- Yes --> LocalPassword{Password hash matches?}
    LocalPassword -- No --> Invalid
    LocalPassword -- Yes --> IssueLocalJWT[Issue employee JWT]
    IssueLocalJWT --> AppHome

    AppHome --> ProtectedAPI[Protected API request]
    ProtectedAPI --> VerifyJWT[Verify JWT]
    VerifyJWT --> AccessCheck[Check role and page/API permissions]
    AccessCheck --> RoleRoute{Authenticated role?}
    RoleRoute -- Admin --> AdminPages[Store admin: dashboard, POS, inventory,<br/>sales, reports, settings, operations,<br/>payments, customers, activity, tenant DB profile]
    RoleRoute -- Superadmin --> SuperadminPages[Platform superadmin: admins, keys,<br/>integrations, platform and store DB config]
    RoleRoute -- Staff --> StaffPages[Assigned pages only]
```

## Data routing, migrations, and synchronization

```mermaid
flowchart TD
    Request[Authenticated store request] --> Tenant[Resolve adminId and storeId<br/>from authenticated identity]
    Tenant --> AdminProfile{Admin-level database<br/>profile exists?}
    AdminProfile -- Yes --> AdminPG[Connect to that admin's shared PostgreSQL]
    AdminProfile -- No --> StoreProfile{Legacy per-store profile exists?}
    StoreProfile -- Yes --> StorePG[Connect to that store's PostgreSQL]
    StoreProfile -- No --> ControlFallback[Use control database for<br/>routes still configured there]
    AdminPG --> Connect{Tenant database connection<br/>and TLS verification succeed?}
    StorePG --> Connect
    Connect -- No --> Error[Return database/service error<br/>Do not silently switch databases]
    Connect -- Yes --> Migration[Apply pending store schema migrations]
    Migration -- Success --> ScopedQuery[Execute query scoped by<br/>adminId and storeId]
    Migration -- Failure --> Error
    ControlFallback --> ScopedQuery

    AdminSetup[Authenticated admin saves URL and optional CA] --> Guard[Reject known legacy/control data<br/>that would be hidden by a switch]
    Guard --> Verify[Verify public host, TLS, permissions,<br/>and provision schema]
    Verify --> Encrypt[Encrypt URL and CA with AES-256-GCM]
    Encrypt --> CentralStore[(Store encrypted profile in control PostgreSQL)]
    CentralStore --> Invalidate[Invalidate active pools for this admin]

    SQLite[(Local SQLite)] --> Pending[Offline changes remain queued locally]
    Pending --> Worker[Background retry worker]
    Worker --> TenantPool[Tenant PostgreSQL when available]
    TenantPool --> Synced[Mark local rows synced]
    TenantPool -. Unavailable .-> Pending
```

## Current boundaries and incomplete release wiring

- The Windows app uses an embedded backend and sends API calls to
  `127.0.0.1:3333`. Its control PostgreSQL URL and optional CA are configured
  per installation, and its JWT signing key is unique per installation;
  database credentials are not bundled in the installer.
- The hosted API can keep the default/control PostgreSQL credentials and the
  `SMARTSTOCK_SECRET_ENCRYPTION_KEY` in its server-side secret manager. The
  admin database profile API stores an admin's tenant URL and CA encrypted in
  that control database. The admin's stores share the tenant database.
- The Windows client is not yet routed to that hosted API, so admin database
  profiles do not yet follow a user across Windows installations.
- Existing per-store profiles remain supported for compatibility. A configured
  tenant database failure does not fall back to another database.
- Sales analytics currently aggregates tenant databases when requested;
  ranking snapshots are not persisted to the control database. `/api/health`
  reports backend/PostgreSQL live status but does not store a health history.
  The renderer separately posts `/api/activity/heartbeat` every 30 seconds;
  the control database stores each user's last-seen time, store, and active
  surface in `smartstock_account_activity`.
- No production PostgreSQL URL or certificate is embedded in this diagram or
  source documentation.
