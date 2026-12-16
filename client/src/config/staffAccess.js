export const STAFF_PAGES = [
  { id: "dashboard", label: "Dashboard", path: "/dashboard" },
  { id: "pos", label: "Point of sale", path: "/pos" },
  { id: "inventory", label: "Inventory", path: "/inventory" },
  { id: "sales", label: "Sales", path: "/sales" },
  { id: "operations", label: "Operations", path: "/operations" },
  { id: "payments", label: "Payments", path: "/payments" },
  { id: "customers", label: "Customers", path: "/customers" },
  { id: "reports", label: "Reports", path: "/reports" },
  { id: "resources", label: "Resource Centre", path: "/resource-centre" },
  { id: "activity", label: "Activity log", path: "/activity" },
];

export const DEFAULT_STAFF_PERMISSIONS = {
  employee: ["pos"],
  store_manager: STAFF_PAGES.map((page) => page.id),
};

export function getStaffHomePath(user) {
  const permissions = Array.isArray(user?.permissions) ? user.permissions : [];
  if (user?.role === "user" && permissions.length === 0) return "/pos";
  return STAFF_PAGES.find((page) => permissions.includes(page.id))?.path || "/pos";
}
