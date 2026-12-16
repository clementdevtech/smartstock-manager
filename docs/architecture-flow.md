# SmartStock POS — Application Flow

This diagram documents the desktop, web, and mobile authentication and data
routing paths. The default/control PostgreSQL authenticates administrators and
resolves manager account ownership; managers are verified against their admin's
tenant PostgreSQL, while employees authenticate from SQLite.

## Whole application flow

This overview connects the app's entry points, sign-in, role-based workspaces,
business features, API, data stores, and offline synchronization. The detailed
sections below cover authentication, database routing, and deployment behavior.

```mermaid
flowchart TD
    Start[Open SmartStock] --> Platform{Where is it running?}
    Platform -- Desktop --> Electron[Electron shell<br/>starts embedded Express API and SQLite]
    Electron --> DesktopClient[React application<br/>HashRouter]
    Platform -- Web or mobile --> WebClient[React application<br/>BrowserRouter]

    DesktopClient --> Startup[Restore saved session<br/>or show sign-in]
    WebClient --> Startup
    Startup --> AuthChoice{Sign-in flow}
    AuthChoice -- Register --> Register[Register admin account]
    AuthChoice -- Forgot password --> Reset[Request and verify reset code]
    Register --> Login[Sign in]
    Reset --> Login
    AuthChoice -- Sign in --> Login
    Login --> Auth[Authenticate account<br/>and issue session]
    Auth --> AuthOK{Credentials valid?}
    AuthOK -- No --> AuthError[Show sign-in error]
    AuthError --> Login
    AuthOK -- Yes --> Role{Account role?}

    Role -- Superadmin --> Superadmin[Platform console<br/>admins, integrations, keys,<br/>store and database setup]
    Role -- Admin --> AdminSetup{Admin tenant database<br/>configured?}
    AdminSetup -- No --> Configure[Verify and save tenant database]
    Configure --> AdminWorkspace
    AdminSetup -- Yes --> AdminWorkspace[Store workspace<br/>dashboard and store switcher]
    Role -- Manager --> StaffAccess[Resolve assigned store<br/>and page permissions]
    Role -- Employee --> StaffAccess
    StaffAccess --> StaffPages[Open permitted workspace pages]
    StaffPages --> POS

    AdminWorkspace --> Modules
    subgraph Modules[Store workspace features]
        POS[Point of sale<br/>scan/select items, customer,<br/>payment, receipt]
        Inventory[Inventory<br/>items, stock, scanner, CSV]
        Sales[Sales history]
        Customers[Customers and credit]
        Operations[Operations<br/>expenses and staff]
        Payments[Payments]
        Insights[Dashboard, reports,<br/>forecast and targets]
        Resources[Business Resource Centre<br/>permission-gated templates and<br/>available store-scoped reports]
        AccountingSetup[Accounting readiness<br/>owner-only setup and opening-balance drafts]
        StockCounts[Stock counts<br/>snapshot, physical counts,<br/>variance review and approval]
        Settings[Settings, backups,<br/>activity and staff access]
        POS -->|Sale and stock changes| Sales
        Inventory -->|Stock updates| Insights
        Sales --> Insights
        Customers --> Insights
        Operations --> Insights
        Inventory --> Resources
        Sales --> Resources
        Operations --> Resources
        Resources --> Insights
        AccountingSetup --> TenantDB
        StockCounts --> TenantDB
    end
    StaffPages --> Modules

    Modules --> API[API request]
    Superadmin --> API
    API --> APIPath{API connection}
    APIPath -- Hosted service available --> HostedAPI[Hosted Express API]
    APIPath -- Desktop offline<br/>cached employee or queued work --> LocalAPI[Embedded Express API]
    HostedAPI --> Middleware[Request validation,<br/>authentication, role and page access]
    LocalAPI --> Middleware
    Middleware --> Allowed{Allowed and valid?}
    Allowed -- No --> APIError[Return API error<br/>and show feedback]
    Allowed -- Yes --> Route[Route to feature controller]
    Route --> DataChoice{Data and connectivity}
    DataChoice -- Platform accounts,<br/>store directory, profiles --> ControlDB[(Control PostgreSQL)]
    DataChoice -- Store operations --> TenantDB[(Admin tenant PostgreSQL<br/>scoped by admin and store)]
    DataChoice -- Desktop offline<br/>employee or queued work --> SQLite[(Local SQLite)]
    ControlDB --> Response[Return result to application]
    TenantDB --> Response
    SQLite --> Response
    Response --> Modules

    SQLite --> Pending[Supported offline changes<br/>remain queued locally]
    Pending --> Sync[Background sync and retry]
    Sync --> TenantDB
    TenantDB -. Sync succeeds .-> Synced[Mark local changes synced]
    Synced --> SQLite
    TenantDB -. Unavailable .-> Pending

    Startup -. Offline scanner grant available .-> ScannerOnly[Enter offline scanner-only mode]
    ScannerOnly --> Inventory
```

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
    AuthAPI --> Routes[API route groups<br/>auth, items, sales, customers, integrations, activity,<br/>employees, expenses, reports, accounting, forecast, targets,<br/>CSV, settings, keys, backup, admin, super-admin]
    Routes --> ResourceRoutes[Resource Centre API<br/>permission checks and file generation]
    ResourceRoutes --> TenantPool
    ResourceRoutes --> SQLite
    Routes --> AccountingRoutes[Accounting API<br/>owner-only setup, opening balances,<br/>and stock-count sessions]
    AccountingRoutes --> TenantPool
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
    RoleRoute -- Admin --> AdminPages[Store admin: dashboard, POS, inventory,<br/>sales, reports, Resource Centre, settings,<br/>operations, payments, customers, activity, tenant DB profile]
    RoleRoute -- Superadmin --> SuperadminPages[Platform superadmin: admins, keys,<br/>integrations, platform and store DB config]
    RoleRoute -- Staff --> StaffPages[Assigned pages only]
    StaffPages --> ResourcePage[Resource Centre page access<br/>plus per-category view/generate/download/print grants]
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
- Accounting setup, opening-balance drafts, and stock-count sessions are stored
  in the selected tenant/store database. Stock-count approval compares the
  captured inventory snapshot with current tenant quantities and applies only
  unchanged-item variances atomically. Desktop counts require inventory sync.
  The legacy balance-sheet endpoint returns HTTP 501; balance sheet, cash flow,
  profit and loss, and stock-variance reports remain unavailable until their
  ledgers and reconciliations exist.
