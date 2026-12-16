import { useCallback, useEffect, useState } from "react";
import { KeyRound, Save, Shield, Trash2, UserPlus, X } from "lucide-react";
import {
  createUser,
  deleteUserAccount,
  getResourcePermissions,
  getUsers,
  resetUserPassword,
  updateUserPermissions,
} from "../../services/admin";
import { DEFAULT_STAFF_PERMISSIONS, STAFF_PAGES } from "../../config/staffAccess";

const initialForm = {
  name: "",
  email: "",
  password: "",
  role: "employee",
  permissions: DEFAULT_STAFF_PERMISSIONS.employee,
};

export default function UserManagement() {
  const [users, setUsers] = useState([]);
  const [resourcePermissionGroups, setResourcePermissionGroups] = useState([]);
  const [resourcePermissionActions, setResourcePermissionActions] = useState([]);
  const [passwords, setPasswords] = useState({});
  const [form, setForm] = useState(initialForm);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [resettingEmail, setResettingEmail] = useState("");
  const [editingPermissionsId, setEditingPermissionsId] = useState(null);
  const [permissionDraft, setPermissionDraft] = useState([]);
  const [savingPermissionsId, setSavingPermissionsId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const load = useCallback(async () => {
    try {
      const [res, resourcePermissions] = await Promise.all([
        getUsers(),
        getResourcePermissions(),
      ]);
      setUsers(Array.isArray(res) ? res : res?.users ?? []);
      setResourcePermissionGroups(resourcePermissions.groups || []);
      setResourcePermissionActions(resourcePermissions.actions || []);
      setError("");
    } catch (err) {
      setError(err.message || "Could not load store staff");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const onCreate = async (event) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setSaving(true);
    try {
      const result = await createUser(form);
      setNotice(`Created ${result.user.name} (${result.user.role.replace("_", " ")}).`);
      setForm(initialForm);
      await load();
    } catch (err) {
      setError(err.message || "Could not create the staff account");
    } finally {
      setSaving(false);
    }
  };

  const changeRole = (role) => {
    setForm((current) => ({
      ...current,
      role,
      permissions: DEFAULT_STAFF_PERMISSIONS[role],
    }));
  };

  const togglePermission = (pageId) => {
    setForm((current) => ({
      ...current,
      permissions: current.permissions.includes(pageId)
        ? current.permissions.filter((permission) => permission !== pageId)
        : [...current.permissions, pageId],
    }));
  };

  const toggleFormResourcePermission = (permissionId) => {
    setForm((current) => ({
      ...current,
      permissions: current.permissions.includes(permissionId)
        ? current.permissions.filter((permission) => permission !== permissionId)
        : [...current.permissions, permissionId],
    }));
  };

  const updatePassword = async (user) => {
    const password = passwords[user.email] || "";
    setError("");
    setNotice("");
    setResettingEmail(user.email);
    try {
      await resetUserPassword(user.email, password);
      setPasswords((current) => ({ ...current, [user.email]: "" }));
      setNotice(`Password updated for ${user.name || user.email}.`);
    } catch (err) {
      setError(err.message || "Could not update the staff password");
    } finally {
      setResettingEmail("");
    }
  };

  const editPermissions = (user) => {
    setError("");
    setNotice("");
    setEditingPermissionsId(String(user.id));
    setPermissionDraft(Array.isArray(user.permissions) ? [...user.permissions] : []);
  };

  const toggleStaffPermission = (pageId) => {
    setPermissionDraft((current) => current.includes(pageId)
      ? current.filter((permission) => permission !== pageId)
      : [...current, pageId]);
  };

  const toggleStaffResourcePermission = (permissionId) => {
    setPermissionDraft((current) => current.includes(permissionId)
      ? current.filter((permission) => permission !== permissionId)
      : [...current, permissionId]);
  };

  const savePermissions = async (user) => {
    setError("");
    setNotice("");
    setSavingPermissionsId(String(user.id));
    try {
      const result = await updateUserPermissions(user.id, permissionDraft);
      const updatedPermissions = result.user.permissions;
      setUsers((current) => current.map((entry) =>
        String(entry.id) === String(user.id)
          ? { ...entry, permissions: updatedPermissions }
          : entry
      ));
      setEditingPermissionsId(null);
      setPermissionDraft([]);
      setNotice(`Permissions updated for ${user.name || user.email}.`);
    } catch (err) {
      setError(err.message || "Could not update staff permissions");
    } finally {
      setSavingPermissionsId(null);
    }
  };

  const deleteAccount = async (user) => {
    if (!window.confirm(
      `Remove ${user.name || user.email} from this store? Their access will stop immediately. The account can be restored by a Super Admin for 30 days before permanent deletion.`,
    )) return;
    setError("");
    setNotice("");
    setDeletingId(String(user.id));
    try {
      await deleteUserAccount(user.id);
      setNotice(`Removed ${user.name || user.email}. A Super Admin can restore the account for 30 days.`);
      await load();
    } catch (err) {
      setError(err.message || "Could not remove the staff account");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{notice}</p>}

      <form onSubmit={onCreate} className="space-y-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <UserPlus size={18} className="text-emerald-600" />
          <h3 className="font-semibold">Create a staff login</h3>
        </div>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span>Employee name</span>
            <input
              className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              autoComplete="name"
              placeholder="e.g. Alex Kimani"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              maxLength={120}
              required
            />
          </label>
          <label className="space-y-1 text-sm">
            <span>Login username (email)</span>
            <input
              className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              type="email"
              autoComplete="username"
              placeholder="e.g. alex@example.com"
              value={form.email}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
              required
            />
          </label>
          <label className="space-y-1 text-sm">
            <span>Role</span>
            <select
              className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              value={form.role}
              onChange={(event) => changeRole(event.target.value)}
            >
              <option value="employee">Employee</option>
              <option value="store_manager">Store manager</option>
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Initial password</span>
            <input
              className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              type="password"
              autoComplete="new-password"
              placeholder="At least 12 characters"
              minLength={12}
              maxLength={128}
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
              required
            />
          </label>
        </div>

        <fieldset className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
          <legend className="px-1 text-sm font-semibold">Pages this account can access</legend>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {STAFF_PAGES.map((page) => (
              <label key={page.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                <input
                  type="checkbox"
                  checked={form.permissions.includes(page.id)}
                  onChange={() => togglePermission(page.id)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                {page.label}
              </label>
            ))}
          </div>
        </fieldset>
        <ResourcePermissionOptions
          groups={resourcePermissionGroups}
          actions={resourcePermissionActions}
          permissions={form.permissions}
          onToggle={toggleFormResourcePermission}
          legend="Resource Centre permissions"
        />
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <UserPlus size={16} />
          {saving ? "Creating account…" : "Create staff account"}
        </button>
      </form>

      <div className="space-y-3">
        <h3 className="font-semibold">Store staff</h3>
        {users.length === 0 && <p className="text-sm text-slate-500">No staff accounts for this store yet.</p>}
        {users.map((user) => (
          <article key={user.id} className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
              <div className="min-w-0">
                <p className="break-words font-semibold">{user.name || "Unnamed staff member"}</p>
                <p className="break-all text-sm text-slate-500">{user.email}</p>
              </div>
              <span className="w-fit rounded-full bg-violet-100 px-2.5 py-1 text-xs font-semibold capitalize text-violet-800 dark:bg-violet-950 dark:text-violet-200">
                {user.role.replace("_", " ")}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Access: {(user.permissions || []).map((id) =>
                STAFF_PAGES.find((page) => page.id === id)?.label ||
                resourcePermissionGroups.flatMap((group) => group.permissions || [])
                  .find((permission) => permission.id === id)?.label ||
                id
              ).join(", ") || "No pages"}
            </p>
            {editingPermissionsId === String(user.id) ? (
              <fieldset className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <legend className="px-1 text-sm font-semibold">Allowed pages</legend>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {STAFF_PAGES.map((page) => (
                    <label key={page.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                      <input
                        type="checkbox"
                        checked={permissionDraft.includes(page.id)}
                        onChange={() => toggleStaffPermission(page.id)}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      {page.label}
                    </label>
                  ))}
                </div>
                <ResourcePermissionOptions
                  groups={resourcePermissionGroups}
                  actions={resourcePermissionActions}
                  permissions={permissionDraft}
                  onToggle={toggleStaffResourcePermission}
                  legend="Resource Centre permissions"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => savePermissions(user)}
                    disabled={savingPermissionsId === String(user.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Save size={15} />
                    {savingPermissionsId === String(user.id) ? "Saving…" : "Save access"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPermissionsId(null);
                      setPermissionDraft([]);
                    }}
                    disabled={savingPermissionsId === String(user.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
                  >
                    <X size={15} />
                    Cancel
                  </button>
                </div>
              </fieldset>
            ) : (
              <button
                type="button"
                onClick={() => editPermissions(user)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <Shield size={15} />
                Edit page access
              </button>
            )}
            <div className="flex min-w-0 items-end gap-2">
              <label className="block min-w-0 flex-1 space-y-1 text-xs font-medium">
                <span>Set New Password for {user.name || user.email}</span>
                <input
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  placeholder="Use at least 12 characters"
                  value={passwords[user.email] || ""}
                  onChange={(event) => setPasswords((current) => ({ ...current, [user.email]: event.target.value }))}
                />
              </label>
              <button
                type="button"
                onClick={() => updatePassword(user)}
                disabled={resettingEmail === user.email}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-50 dark:bg-slate-700"
              >
                <KeyRound size={15} />
                {resettingEmail === user.email ? "Saving…" : "Reset"}
              </button>
            </div>
            <button
              type="button"
              onClick={() => deleteAccount(user)}
              disabled={deletingId === String(user.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/40"
            >
              <Trash2 size={15} />
              {deletingId === String(user.id) ? "Removing…" : "Remove account"}
            </button>
          </article>
        ))}
      </div>
    </div>
  );
}

function ResourcePermissionOptions({ groups, actions, permissions, onToggle, legend }) {
  return (
    <fieldset className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
      <legend className="px-1 text-sm font-semibold">{legend}</legend>
      {groups.length === 0 ? (
        <p className="text-sm text-slate-500">Resource permissions are unavailable.</p>
      ) : groups.map((group) => (
        <fieldset key={group.id} className="rounded-lg border border-slate-200 p-2 dark:border-slate-800">
          <legend className="px-1 text-xs font-semibold">{group.label}</legend>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {group.permissions.map((permission) => (
              <label key={permission.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800">
                <input
                  type="checkbox"
                  checked={permissions.includes(permission.id)}
                  onChange={() => onToggle(permission.id)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                {permission.label}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <p className="text-xs text-slate-500">
        {actions.map((action) => action.label).join(", ")} are controlled independently. Financial access is not granted by page access alone.
      </p>
    </fieldset>
  );
}