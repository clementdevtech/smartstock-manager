import { useContext, useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  BarChart3,
  Boxes,
  BriefcaseBusiness,
  CircleHelp,
  CreditCard,
  ClipboardList,
  Database,
  ChevronLeft,
  ChevronRight,
  History,
  KeyRound,
  LayoutDashboard,
  Library,
  LogOut,
  MoreHorizontal,
  Moon,
  Package,
  Receipt,
  Settings,
  Shield,
  ShoppingCart,
  Sun,
  Users,
  X,
} from "lucide-react";
import { AuthContext } from "../context/AuthContext";
import BrandMark from "./BrandMark";
import StoreSwitcher from "./StoreSwitcher";

const storeGroups = [
  {
    title: "Workspace",
    links: [
      { name: "Overview", path: "/dashboard", icon: LayoutDashboard, permission: "dashboard", end: true },
      { name: "Point of sale", path: "/pos", icon: ShoppingCart, permission: "pos" },
    ],
  },
  {
    title: "Store operations",
    links: [
      { name: "Inventory", path: "/inventory", icon: Package, permission: "inventory" },
      { name: "Sales", path: "/sales", icon: Receipt, permission: "sales" },
      { name: "Operations", path: "/operations", icon: BriefcaseBusiness, permission: "operations" },
      { name: "Payments", path: "/payments", icon: CreditCard, permission: "payments" },
    ],
  },
  {
    title: "Customer relations",
    links: [
      { name: "Customers", path: "/customers", icon: Users, permission: "customers" },
    ],
  },
  {
    title: "Business tools",
    links: [
      { name: "Reports", path: "/reports", icon: BarChart3, permission: "reports" },
      { name: "Accounting readiness", path: "/accounting-setup", icon: BarChart3, permission: "accounting" },
      { name: "Stock counts", path: "/stock-counts", icon: ClipboardList, permission: "accounting" },
      { name: "Resource Centre", path: "/resource-centre", icon: Library, permission: "resources" },
      { name: "Activity log", path: "/activity", icon: History, permission: "activity" },
      { name: "Settings", path: "/settings", icon: Settings },
      { name: "Backup", path: "/backup", icon: Database },
    ],
  },
];

const mobileLinkOrder = [
  "/dashboard",
  "/pos",
  "/inventory",
  "/sales",
  "/customers",
  "/operations",
  "/payments",
  "/reports",
  "/accounting-setup",
  "/stock-counts",
  "/resource-centre",
  "/activity",
  "/settings",
  "/backup",
];

const superAdminMobileLinkOrder = [
  "/super-admin",
  "/super-admin/admins",
  "/super-admin/keys",
  "/activity",
];

const mobileLinkLabels = {
  "/dashboard": "Home",
  "/super-admin": "Home",
  "/pos": "POS",
  "/inventory": "Stock",
  "/super-admin/admins": "Admins",
  "/super-admin/keys": "Keys",
};

function SidebarContent({
  user,
  groups,
  isSuperAdmin,
  darkMode,
  onToggleTheme,
  onHelp,
  onLogout,
  onNavigate,
  onClose,
  collapsed = false,
  onToggleCollapse,
  mobile = false,
}) {
  const role = user?.role?.toLowerCase();
  const accountLabel = isSuperAdmin
    ? "Platform superadmin"
    : role === "admin"
      ? "Store administrator"
      : role === "store_manager"
        ? "Store manager"
        : "Employee";

  return (
    <div className="flex h-full flex-col bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className={`flex h-[76px] items-center justify-between border-b border-slate-200 dark:border-slate-800 ${collapsed ? "px-3" : "px-5"}`}>
        <div className={`flex min-w-0 items-center ${collapsed ? "justify-center" : "gap-3"}`}>
          <BrandMark alt="" className="h-10 w-10 shadow-sm" />
          {!collapsed && <div className="min-w-0">
            <p className="truncate text-base font-bold tracking-tight">SmartStock</p>
            <p className="truncate text-[11px] font-medium uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
              Business suite
            </p>
          </div>}
        </div>
        {mobile && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close navigation"
          >
            <X size={20} />
          </button>
        )}
        {!mobile && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className={`rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 ${collapsed ? "absolute -right-3 top-6 z-10 border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900" : ""}`}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-pressed={collapsed}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
          </button>
        )}
      </div>

      {!collapsed && <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div
          className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${
            isSuperAdmin
              ? "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200"
              : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
          }`}
        >
          {isSuperAdmin ? <Shield size={13} /> : <Boxes size={13} />}
          {accountLabel}
        </div>
        <p className="mt-2 truncate text-sm font-medium">
          {user?.storeName || user?.email || "Store workspace"}
        </p>
        {!collapsed && <StoreSwitcher user={user} />}
      </div>}

      <nav className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3 py-5" aria-label="Main navigation">
        {groups.map((group) => (
          <section key={group.title}>
            {!collapsed && (
              <h2 className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                {group.title}
              </h2>
            )}
            <div className="space-y-1">
              {group.links.map((link) => {
                const Icon = link.icon;
                return (
                  <NavLink
                    key={link.path}
                    to={link.path}
                    end={link.end}
                    onClick={onNavigate}
                    title={collapsed ? link.name : undefined}
                    aria-label={link.name}
                    className={({ isActive }) =>
                      `flex items-center rounded-xl py-2.5 text-sm font-medium transition ${
                        collapsed ? "justify-center px-0" : "gap-3 px-3"
                      } ${
                        isActive
                          ? isSuperAdmin
                            ? "bg-violet-50 text-violet-800 shadow-sm dark:bg-violet-950/70 dark:text-violet-200"
                            : "bg-emerald-50 text-emerald-800 shadow-sm dark:bg-emerald-950/70 dark:text-emerald-200"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-white"
                      }`
                    }
                  >
                    <Icon size={18} strokeWidth={1.8} />
                    {!collapsed && <span>{link.name}</span>}
                  </NavLink>
                );
              })}
            </div>
          </section>
        ))}
      </nav>

      <div className="space-y-1 border-t border-slate-200 p-3 dark:border-slate-800">
        <button
          type="button"
          onClick={onHelp}
          title={collapsed ? "Help & guided tour" : undefined}
          aria-label="Help and guided tour"
          className={`flex w-full items-center rounded-xl py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-900 ${collapsed ? "justify-center px-0" : "gap-3 px-3"}`}
        >
          <CircleHelp size={18} />
          {!collapsed && "Help & guided tour"}
        </button>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-pressed={darkMode}
          title={collapsed ? (darkMode ? "Switch to light mode" : "Switch to dark mode") : undefined}
          aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
          className={`flex w-full items-center rounded-xl py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-900 ${collapsed ? "justify-center px-0" : "gap-3 px-3"}`}
        >
          {darkMode ? <Sun size={18} /> : <Moon size={18} />}
          {!collapsed && (darkMode ? "Switch to light mode" : "Switch to dark mode")}
        </button>
        <button
          type="button"
          onClick={onLogout}
          title={collapsed ? "Sign out" : undefined}
          aria-label="Sign out"
          className={`flex w-full items-center rounded-xl py-2.5 text-sm font-medium text-rose-700 transition hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/40 ${collapsed ? "justify-center px-0" : "gap-3 px-3"}`}
        >
          <LogOut size={18} />
          {!collapsed && "Sign out"}
        </button>
      </div>
    </div>
  );
}

const Navbar = ({ collapsed, onCollapsedChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const navigate = useNavigate();
  const { user, logoutUser } = useContext(AuthContext);
  const role = user?.role?.toLowerCase();
  const isSuperAdmin = role === "superadmin";
  const isStoreAdmin = role === "admin";
  const permissions = new Set(Array.isArray(user?.permissions) ? user.permissions : []);
  if (role === "user" && permissions.size === 0) permissions.add("pos");
  const permittedGroups = storeGroups
    .map((group) => ({
      ...group,
      links: group.links.filter((link) => permissions.has(link.permission)),
    }))
    .filter((group) => group.links.length > 0);

  const groups = isSuperAdmin
    ? [
        {
          title: "Platform management",
          links: [
            { name: "Overview", path: "/super-admin", icon: Shield, end: true },
            { name: "Administrators", path: "/super-admin/admins", icon: Users, end: true },
            { name: "Product keys", path: "/super-admin/keys", icon: KeyRound, end: true },
            { name: "Payment setup", path: "/super-admin/payments", icon: CreditCard, end: true },
            { name: "Activity log", path: "/activity", icon: History, end: true },
          ],
        },
      ]
    : isStoreAdmin
      ? storeGroups
      : permittedGroups;
  const allLinks = groups.flatMap((group) => group.links);
  const preferredMobilePaths = isSuperAdmin
    ? superAdminMobileLinkOrder
    : mobileLinkOrder;
  const mobileLinks = preferredMobilePaths
    .map((path) => allLinks.find((link) => link.path === path))
    .filter(Boolean)
    .slice(0, 3);

  useEffect(() => {
    const initialMode = localStorage.getItem("darkMode") === "true";
    setDarkMode(initialMode);
    document.documentElement.classList.toggle("dark", initialMode);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    localStorage.setItem("darkMode", String(darkMode));
  }, [darkMode]);

  const handleLogout = () => {
    setIsOpen(false);
    logoutUser();
    navigate("/login");
  };

  const reopenGuide = () =>
    window.dispatchEvent(new Event("smartstock:open-guide"));

  const closeMenu = () => setIsOpen(false);
  const sidebarProps = {
    user,
    groups,
    isSuperAdmin,
    darkMode,
    onToggleTheme: () => setDarkMode((current) => !current),
    onHelp: () => {
      closeMenu();
      reopenGuide();
    },
    onLogout: handleLogout,
    onNavigate: closeMenu,
    collapsed,
    onToggleCollapse: () => onCollapsedChange((current) => !current),
  };

  return (
    <>
      <header className="mobile-app-header sticky top-0 z-40 flex items-center border-b border-slate-200/80 bg-white/90 px-3 backdrop-blur-xl dark:border-slate-800 dark:bg-slate-950/90 lg:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark alt="" className="h-9 w-9 shadow-sm" />
          <div className="min-w-0">
            <p className="text-sm font-bold leading-tight">SmartStock</p>
            <p className="max-w-[65vw] truncate text-[10px] font-medium text-slate-500 dark:text-slate-400">
              {isSuperAdmin ? "Platform" : user?.storeName || "Store"}
            </p>
          </div>
        </div>
      </header>

      <aside className={`fixed inset-y-0 left-0 z-40 hidden border-r border-slate-200 shadow-sm transition-[width] duration-200 dark:border-slate-800 lg:flex ${collapsed ? "w-20" : "w-72"}`}>
        <SidebarContent {...sidebarProps} />
      </aside>

      {isOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-slate-950/50"
            onClick={closeMenu}
            aria-label="Close navigation"
          />
          <aside className="relative z-10 h-full w-[min(20rem,85vw)] shadow-2xl">
            <SidebarContent {...sidebarProps} collapsed={false} mobile onClose={closeMenu} />
          </aside>
        </div>
      )}

      <nav
        className="mobile-bottom-nav fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/90 bg-white/95 shadow-[0_-8px_24px_rgba(15,23,42,0.08)] backdrop-blur-xl dark:border-slate-800 dark:bg-slate-950/95 lg:hidden"
        aria-label="Quick navigation"
      >
        <div
          className="grid h-16"
          style={{ gridTemplateColumns: `repeat(${mobileLinks.length + 1}, minmax(0, 1fr))` }}
        >
          {mobileLinks.map((link) => {
            const Icon = link.icon;
            return (
              <NavLink
                key={link.path}
                to={link.path}
                end={link.end}
                aria-label={link.name}
                className={({ isActive }) =>
                  `flex min-w-0 flex-col items-center justify-center gap-1 px-1 text-[10px] font-medium transition ${
                    isActive
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon size={20} strokeWidth={isActive ? 2.2 : 1.8} />
                    <span className="max-w-full truncate">
                      {mobileLinkLabels[link.path] || link.name}
                    </span>
                  </>
                )}
              </NavLink>
            );
          })}
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            aria-label="More navigation options"
            aria-expanded={isOpen}
            className="flex min-w-0 flex-col items-center justify-center gap-1 px-1 text-[10px] font-medium text-slate-500 transition hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <MoreHorizontal size={20} />
            <span>More</span>
          </button>
        </div>
      </nav>
    </>
  );
};

export default Navbar;
