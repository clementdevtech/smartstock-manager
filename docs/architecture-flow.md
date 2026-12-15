# SmartStock POS — Application Flow

This diagram documents the desktop, web, and mobile authentication and data
routing paths. The default/control PostgreSQL authenticates administrators and
resolves manager account ownership; managers are verified against their admin's
tenant PostgreSQL, while employees authenticate from SQLite.

## Runtime and data stores

```mermaid
flowchart LR
    U[User] --> Installer[Windows installer]
    Installer --> Electron[Electron main process]
    Electron --> Backend[Electron starts embedded Express backend]
    Backend --> LocalAPI[127.0.0.1:3333]
    Backend --> SQLite[(Local SQLite<br/>userData/data.db)]
    Backend -. Optional local configuration .-> ControlPG[(Control PostgreSQL)]

    Electron --> Renderer[React renderer]
    Renderer --> DesktopRouter[HashRouter on desktop]
    DesktopRouter --> HostedBackend

    WebMobile[Web and mobile clients] --> CloudAPI[HTTPS API from VITE_API_URL]
    CloudAPI --> HostedBackend[Hosted Express backend]
    HostedBackend --> HostedControlPG[(Hosted control PostgreSQL)]
    DesktopRouter -. Hosted service unavailable<br/>and local account cached .-> LocalAPI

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
    AuthAPI --> Routes[API route groups<br/>auth, items, sales, customers, integrations, activity,<br/>employees, expenses, reports, forecast, targets,<br/>CSV, settings, keys, backup, admin, super-admin]
    Routes --> SQLite
    Routes --> HostedControlPG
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
    Renderer[Windows, web, or mobile client] --> HostedAPI[Hosted HTTPS API]
    Renderer -. Cached offline employee session .-> LocalAPI[Embedded API<br/>127.0.0.1:3333]
    SecureStorage[Windows secure storage<br/>local JWT key] --> LocalAPI
    LocalAPI --> SQLite[(Local SQLite<br/>offline employees and pending work)]
    HostedAPI --> ControlDB[(Default/control PostgreSQL)]
    HostedAPI --> AuthData[Admin and staff credentials<br/>store metadata]
    HostedAPI --> EncryptedProfile[Encrypted per-admin<br/>tenant DB URL and CA contents]
    LocalAPI --> ControlConnect{Optional local control DB<br/>configured and reachable?}

    ControlConnect -- Yes --> LocalControlDB[(Configured control PostgreSQL)]
    LocalControlDB --> LocalAuthData[Local control data]
    LocalControlDB --> LocalEncryptedProfile[Encrypted admin profiles]
    ControlDB --> LegacyConfig[Legacy per-store DB profiles]
    ControlConnect -- No --> OfflineLookup[Try cached employee login]
    OfflineLookup --> OfflineAuth{Cached employee account?}
    OfflineAuth -- Yes --> SQLite
    OfflineAuth -- No --> AuthError[Admin and superadmin login unavailable;<br/>employee not cached or service error]

    LocalAPI --> Authenticated[Authenticate request and check role]
    Authenticated --> RoleAccess{Authenticated account level?}
    RoleAccess -- Superadmin --> SuperadminAPI[Platform-level routes<br/>admins, keys, integrations, admin/store DB profiles]
    SuperadminAPI --> ControlDB
    SuperadminAPI --> Profiles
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

In the connected flow, admin credentials are checked against the default
control PostgreSQL. Manager ownership is resolved there, but manager passwords
are checked against the admin-owned tenant PostgreSQL. Employee passwords are
checked in SQLite. After authentication, the hosted backend loads the admin's
encrypted tenant profile and routes store operations through that admin's
shared PostgreSQL pool. The database URL and CA contents stay on the backend;
clients do not receive a device-specific CA file path. Electron retains its
embedded SQLite backend for employee sign-in and offline data.

## Startup and sign-in

```mermaid
flowchart TD
    Start[Launch SmartStock] --> ReadConfig[Read Electron secure storage]
    ReadConfig --> StartBackend[Start embedded backend<br/>with local SQLite fallback]
    StartBackend --> SQLiteInit[Initialize local SQLite]
    SQLiteInit --> MainWindow[Open React login screen]

    MainWindow --> AuthChoice{Login, register,<br/>or password reset?}
    AuthChoice -- Admin registration --> Register[POST /api/auth/register<br/>admin registration only]
    Register --> ControlRegistration[Create admin account<br/>in control PostgreSQL]
    ControlRegistration --> IssueAdminJWT[Return admin token]
    IssueAdminJWT --> DeviceInit
    AuthChoice -- Password reset --> Reset[Request and verify reset code]
    Reset --> ControlReset[Update account in control PostgreSQL]
    ControlReset --> MainWindow
    AuthChoice -- Login --> Login[Submit email and password<br/>to hosted API first]
    Login --> PGAvailable{Default PostgreSQL available?}
    PGAvailable -- Yes --> AdminLookup[Look up admin/superadmin<br/>in default PostgreSQL]
    AdminLookup --> AdminFound{Administrator found?}
    AdminFound -- Yes --> AdminPassword[Verify administrator password<br/>in default PostgreSQL]
    AdminPassword --> PasswordCheck{Password matches?}
    AdminFound -- No --> ManagerLookup[Resolve manager's admin/store<br/>from control PostgreSQL]
    ManagerLookup --> ManagerFound{Manager found?}
    ManagerFound -- Yes --> TenantManagerAuth[Verify manager password<br/>in admin-owned PostgreSQL]
    TenantManagerAuth --> LegacyMigration[If needed, migrate legacy manager<br/>account without changing password]
    LegacyMigration --> PasswordCheck
    ManagerFound -- No --> LocalLookup
    PasswordCheck -- No --> Invalid[401 invalid credentials]
    PasswordCheck -- Yes --> IssueJWT[Issue signed JWT]
    IssueJWT --> DeviceInit{Account role?}
    DeviceInit -- Admin account --> AdminProfile{Admin tenant profile configured?}
    AdminProfile -- No --> AdminSetup[Admin verifies tenant PostgreSQL<br/>URL and optional CA]
    AdminSetup --> AppHome[Route by role and permissions]
    AdminProfile -- Yes --> AppHome
    DeviceInit -- Linked employee or manager --> DeviceReady{Admin initialized<br/>this device already?}
    DeviceReady -- Yes --> AppHome
    DeviceReady -- No --> RequireAdmin[Ask admin to sign in<br/>on this device first]
    DeviceInit -- Superadmin --> AppHome

    PGAvailable -- No --> LocalLookup[Check local SQLite employee account]
    LocalLookup --> EmployeeFound{Employee account found?}
    EmployeeFound -- Yes --> LocalPassword{SQLite password matches?}
    EmployeeFound -- No --> AdminUnavailable[Admin and manager sign-in unavailable]
    LocalPassword -- No --> Invalid
    LocalPassword -- Yes --> IssueEmployeeJWT[Issue employee JWT]
    IssueEmployeeJWT --> DeviceInit

    AppHome --> ProtectedAPI[Protected API request]
    ProtectedAPI --> VerifyJWT[Verify JWT]
    VerifyJWT --> AccessCheck[Check role and page/API permissions]
    AccessCheck --> RoleRoute{Authenticated role?}
    RoleRoute -- Admin --> AdminPages[Store admin: dashboard, POS, inventory,<br/>sales, reports, settings, operations,<br/>payments, customers, activity, tenant DB profile]
    RoleRoute -- Superadmin --> SuperadminPages[Platform superadmin: admins, keys,<br/>integrations, platform and store DB config]
    RoleRoute -- Staff --> StaffPages[Assigned pages only]
    AdminPages --> CreateStaff[Create employee or manager<br/>through admin-protected staff API]
    CreateStaff --> EmployeeAccount[Employee credentials in SQLite]
    CreateStaff --> ManagerAccount[Manager credentials in admin PostgreSQL;<br/>routing metadata in control PostgreSQL]
```

## Data routing, migrations, and synchronization

```mermaid
flowchart TD
    Request[Authenticated store request] --> Tenant[Resolve adminId and storeId<br/>from authenticated identity]
    Tenant --> AdminProfile{Admin-level database<br/>profile exists?}
    AdminProfile -- Yes --> AdminPG[Connect to that admin's shared PostgreSQL]
    AdminProfile -- No --> StoreProfile{Legacy per-store profile exists?}
    StoreProfile -- Yes --> StorePG[Connect to that store's PostgreSQL]
    StoreProfile -- No --> SetupRequired[Return store setup required<br/>Do not query control database]
    AdminPG --> Connect{Tenant database connection<br/>and TLS verification succeed?}
    StorePG --> Connect
    Connect -- No --> Error[Return database/service error<br/>Do not silently switch databases]
    Connect -- Yes --> Migration[Apply pending store schema migrations]
    Migration -- Success --> ScopedQuery[Execute query scoped by<br/>adminId and storeId]
    Migration -- Failure --> Error
    SetupRequired --> Error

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

## Deployment and offline notes

- Desktop builds use `VITE_API_URL` for hosted API requests. The embedded
  backend starts with local SQLite so first-run authentication does not require
  a tenant database or a per-device PostgreSQL prompt. It remains available
  for cached local employee sessions and offline work.
- The hosted API can keep the default/control PostgreSQL credentials and the
  `SMARTSTOCK_SECRET_ENCRYPTION_KEY` in its server-side secret manager. The
  admin database profile API stores the tenant URL and CA certificate contents
  encrypted in the control database. The profile follows the admin across
  desktop and mobile clients without exposing credentials or local file paths.
- `SMARTSTOCK_DATABASE_URL`, `SMARTSTOCK_JWT_SECRET`, and
  `SMARTSTOCK_SECRET_ENCRYPTION_KEY` belong in the production host's secret
  settings, never in the repository or desktop build. The public
  `prod-ca-2021.crt` trust certificate is bundled for TLS verification; it is
  not a database credential.
- On a new device, the admin must sign in once and confirm the profile is
  configured before linked employee and manager accounts can use that device.
- Store database pools are opened lazily after an admin-wide or legacy store
  profile is found. Unconfigured store requests return a setup-required error
  in every runtime, including Electron development; they never fall through to
  the control database. Background sync waits for the control PostgreSQL to be
  connected.
- Existing per-store profiles remain supported for compatibility. A configured
  tenant database failure does not fall back to another database.
- Superadmins can view profile status and set or remove admin-wide and
  per-store database profiles. Connection URLs and CA contents remain encrypted;
  profile removal does not delete the tenant database.
- A control-database admin account can own multiple stores. Admins switch stores
  from the dashboard, which issues a store-scoped session; manager and employee
  access remains scoped to the assigned store.
- Admins can soft-delete manager logins and employee directory records.
  Superadmins can restore them during the 30-day recovery period; a scheduled
  purge permanently removes expired records from local and tenant databases.
- Superadmins can soft-delete admin access for 30 days and restore it during
  that window. After expiry, the login details are anonymized while store
  ownership and tenant business data remain intact.
- If an administrator database profile disappears after being configured, the
  API returns a service-unavailable error instead of silently routing requests
  to a different database. A Super Admin must restore or verify that profile.
- Sales analytics currently aggregates tenant databases when requested;
  ranking snapshots are not persisted to the control database. `/api/health`
  reports backend/PostgreSQL live status but does not store a health history.
  The renderer separately posts `/api/activity/heartbeat` every 30 seconds;
  the control database stores each user's last-seen time, store, and active
  surface in `smartstock_account_activity`.
- No production PostgreSQL URL or certificate is embedded in this diagram or
  source documentation.
