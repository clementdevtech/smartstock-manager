import { useCallback, useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import { api } from "../utils/api";

const ACCOUNT_GROUPS = [
  {
    label: "Assets",
    accounts: [
      ["cash_on_hand", "Cash on hand", "debit", true],
      ["bank_account", "Bank account", "debit", true],
      ["mpesa_account", "M-Pesa account", "debit", true],
      ["other_mobile_money", "Other mobile-money account", "debit", true],
      ["customer_receivables", "Customer outstanding debts", "debit", false],
      ["inventory", "Inventory", "debit", false],
      ["furniture_equipment", "Furniture and equipment", "debit", false],
      ["vehicles", "Vehicles", "debit", false],
      ["buildings_property", "Buildings and property", "debit", false],
      ["other_assets", "Other assets", "debit", true],
    ],
  },
  {
    label: "Liabilities",
    accounts: [
      ["supplier_payables", "Supplier outstanding balances", "credit", false],
      ["customer_deposits", "Customer deposits", "credit", false],
      ["loans", "Outstanding loans", "credit", false],
      ["taxes_payable", "Taxes payable", "credit", false],
      ["employee_liabilities", "Employee liabilities", "credit", false],
      ["other_liabilities", "Other liabilities", "credit", true],
    ],
  },
  {
    label: "Equity",
    accounts: [
      ["owner_capital", "Owner capital", "credit", false],
      ["owner_contributions", "Owner contributions", "credit", false],
      ["owner_drawings", "Owner drawings", "debit", false],
      ["retained_earnings", "Retained earnings", "credit", false],
      ["other_equity", "Other equity", "credit", true],
    ],
  },
];

const ACCOUNT_TYPES = ACCOUNT_GROUPS.flatMap((group) => group.accounts);
const emptyEntry = (accountKey) => {
  const account = ACCOUNT_TYPES.find(([key]) => key === accountKey);
  return {
    accountKey,
    accountName: account?.[3] ? "" : account?.[1] || "",
    responseStatus: "",
    amount: "",
    balanceSide: account?.[2] || "debit",
    description: "",
    supportingReference: "",
  };
};
const emptySetup = {
  financialYearStart: "",
  financialYearEnd: "",
  reportingCurrency: "",
  accountingMethod: "",
  hasMultipleCashAccounts: "",
  usesBankAccounts: "",
  usesMobileMoneyAccounts: "",
};

function entriesForBatch(batch) {
  const saved = Array.isArray(batch?.entries) ? batch.entries : [];
  return ACCOUNT_TYPES.flatMap(([accountKey]) => {
    const matches = saved.filter((entry) => entry.accountKey === accountKey);
    return matches.length ? matches : [emptyEntry(accountKey)];
  });
}

function StatusBadge({ status }) {
  const labels = {
    ready: "Ready",
    needs_information: "Needs information",
    needs_reconciliation: "Needs reconciliation",
    pending_approval: "Pending approval",
    unavailable: "Unavailable",
  };
  const colors = {
    ready: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
    needs_information: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
    needs_reconciliation: "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200",
    pending_approval: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
    unavailable: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  };
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${colors[status] || colors.unavailable}`}>
      {labels[status] || "Unavailable"}
    </span>
  );
}

function FormField({ label, children, help }) {
  return (
    <label className="block space-y-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {help && <span className="block text-xs text-slate-500">{help}</span>}
    </label>
  );
}

const fieldClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950";

export default function AccountingSetup() {
  const { user } = useContext(AuthContext);
  const [data, setData] = useState(null);
  const [setupForm, setSetupForm] = useState(emptySetup);
  const [effectiveDate, setEffectiveDate] = useState("");
  const [openingEntries, setOpeningEntries] = useState([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const editable = !["pending_approval", "approved"].includes(data?.openingBatch?.status);
  const setupLocked = ["pending_approval", "approved"].includes(data?.openingBatch?.status);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api("/api/accounting/setup", "GET");
      setData(result);
      setSetupForm(result.setup || emptySetup);
      const batch = result.openingBatch;
      setEffectiveDate(batch?.effectiveDate || result.setup?.financialYearStart || "");
      setOpeningEntries(entriesForBatch(batch));
    } catch (loadError) {
      setError(loadError.message || "Could not load accounting readiness");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const saveSetup = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/api/accounting/setup", "PUT", {
        ...setupForm,
        hasMultipleCashAccounts: setupForm.hasMultipleCashAccounts === true || setupForm.hasMultipleCashAccounts === "true",
        usesBankAccounts: setupForm.usesBankAccounts === true || setupForm.usesBankAccounts === "true",
        usesMobileMoneyAccounts: setupForm.usesMobileMoneyAccounts === true || setupForm.usesMobileMoneyAccounts === "true",
      });
      setNotice("Accounting configuration saved.");
      await load();
    } catch (saveError) {
      setError(saveError.message || "Could not save accounting configuration");
    } finally {
      setBusy(false);
    }
  };

  const createBatch = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api("/api/accounting/opening-batches", "POST", {
        effectiveDate: setupForm.financialYearStart,
      });
      setData((current) => ({ ...current, openingBatch: result.batch }));
      setEffectiveDate(result.batch.effective_date || result.batch.effectiveDate);
      setOpeningEntries(entriesForBatch(result.batch));
      setNotice("Opening balance draft created. Missing categories remain blank until you enter them.");
    } catch (createError) {
      setError(createError.message || "Could not create opening balance draft");
    } finally {
      setBusy(false);
    }
  };

  const updateEntry = (index, field, value) => {
    setOpeningEntries((current) => current.map((entry, entryIndex) =>
      entryIndex === index ? { ...entry, [field]: value } : entry
    ));
  };

  const addAccountEntry = (accountKey) => {
    setOpeningEntries((current) => [...current, emptyEntry(accountKey)]);
  };

  const removeEntry = (index) => {
    setOpeningEntries((current) => current.filter((_, entryIndex) => entryIndex !== index));
  };

  const saveOpeningDraft = async () => {
    const batch = data?.openingBatch;
    if (!batch?.id) throw new Error("Create an opening balance draft first");
    const entries = openingEntries
      .filter((entry) => entry.responseStatus)
      .map((entry) => ({
        id: entry.id,
        accountKey: entry.accountKey,
        accountName: entry.accountName,
        responseStatus: entry.responseStatus,
        amount: entry.amount,
        balanceSide: entry.balanceSide,
        description: entry.description,
        supportingReference: entry.supportingReference,
      }));
    const result = await api(`/api/accounting/opening-batches/${encodeURIComponent(batch.id)}`, "PUT", {
      effectiveDate,
      entries,
    });
    setData((current) => ({ ...current, openingBatch: result.batch }));
    setOpeningEntries(entriesForBatch(result.batch));
    return result.batch;
  };

  const saveDraft = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await saveOpeningDraft();
      setNotice("Opening balance draft saved. Blank categories have not been treated as zero.");
    } catch (saveError) {
      setError(saveError.message || "Could not save opening balance draft");
    } finally {
      setBusy(false);
    }
  };

  const submitOpening = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const batch = await saveOpeningDraft();
      await api(`/api/accounting/opening-batches/${encodeURIComponent(batch.id)}/submit`, "POST");
      setNotice("Opening balances submitted for approval.");
      await load();
    } catch (submitError) {
      const issueText = Array.isArray(submitError.issues) ? ` ${submitError.issues.join("; ")}` : "";
      setError(`${submitError.message || "Could not submit opening balances"}${issueText}`);
    } finally {
      setBusy(false);
    }
  };

  const approveOpening = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/api/accounting/opening-batches/${encodeURIComponent(data.openingBatch.id)}/approve`, "POST");
      setNotice("Opening balances approved. They are collected and validated but are not yet posted to a ledger.");
      await load();
    } catch (approveError) {
      setError(approveError.message || "Could not approve opening balances");
    } finally {
      setBusy(false);
    }
  };

  const businessName = data?.businessProfile?.name || user?.storeName || "";
  const businessType = data?.businessProfile?.type || "Not set in the business profile";

  if (loading) {
    return <p role="status" className="py-8 text-sm text-slate-500">Loading accounting readiness…</p>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8 pb-10">
      <header className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Business owner tools</p>
        <h1 className="text-2xl font-bold sm:text-3xl">Accounting setup and readiness</h1>
        <p className="max-w-3xl text-sm text-slate-600 dark:text-slate-300">
          Supply missing information and review what each report still needs. SmartStock does not estimate balances or treat blank fields as zero.
        </p>
        {data?.defaultReportingStore && (
          <p className="text-sm text-slate-500">
            Setup applies to this store: <strong>{data.defaultReportingStore.name || data.defaultReportingStore.id}</strong>.
          </p>
        )}
      </header>

      {(error || notice) && (
        <div
          role={error ? "alert" : "status"}
          className={`rounded-xl border p-4 text-sm ${error
            ? "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
            : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"}`}
        >
          {error || notice}
        </div>
      )}

      <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
        <div>
          <h2 className="text-lg font-semibold">1. Business accounting configuration</h2>
          <p className="mt-1 text-sm text-slate-500">Business name and type are taken from the existing store profile; update them in <Link className="font-medium text-emerald-700 underline dark:text-emerald-300" to="/settings">Settings</Link> if they are incorrect.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-950">
            <span className="text-slate-500">Business name</span>
            <p className="font-medium">{businessName || "Not set in the store profile"}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-950">
            <span className="text-slate-500">Business type</span>
            <p className="font-medium">{businessType}</p>
          </div>
        </div>
        <form className="space-y-4" onSubmit={saveSetup}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <FormField label="Financial year starts">
              <input required disabled={setupLocked} className={fieldClass} type="date" value={setupForm.financialYearStart || ""} onChange={(event) => setSetupForm((current) => ({ ...current, financialYearStart: event.target.value }))} />
            </FormField>
            <FormField label="Financial year ends">
              <input required disabled={setupLocked} className={fieldClass} type="date" value={setupForm.financialYearEnd || ""} onChange={(event) => setSetupForm((current) => ({ ...current, financialYearEnd: event.target.value }))} />
            </FormField>
            <FormField label="Reporting currency" help="Opening balance values in this setup must use this currency. Foreign currency balances need review before reporting.">
              <input required disabled={setupLocked} maxLength={3} minLength={3} className={fieldClass} placeholder="e.g. KES" value={setupForm.reportingCurrency || ""} onChange={(event) => setSetupForm((current) => ({ ...current, reportingCurrency: event.target.value.toUpperCase() }))} />
            </FormField>
            <FormField label="Accounting method" help="Choose the method used by your existing accounting records.">
              <select required disabled={setupLocked} className={fieldClass} value={setupForm.accountingMethod || ""} onChange={(event) => setSetupForm((current) => ({ ...current, accountingMethod: event.target.value }))}>
                <option value="">Choose one</option>
                <option value="cash">Cash basis</option>
                <option value="accrual">Accrual basis</option>
              </select>
            </FormField>
            {[
              ["hasMultipleCashAccounts", "Does the business use multiple cash accounts?"],
              ["usesBankAccounts", "Does the business use bank accounts?"],
              ["usesMobileMoneyAccounts", "Does the business use M-Pesa or other mobile money?"],
            ].map(([field, label]) => (
              <FormField key={field} label={label}>
                <select required disabled={setupLocked} className={fieldClass} value={String(setupForm[field] ?? "")} onChange={(event) => setSetupForm((current) => ({ ...current, [field]: event.target.value }))}>
                  <option value="">Choose one</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </FormField>
            ))}
          </div>
          <button type="submit" disabled={busy || setupLocked} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {busy ? "Saving…" : "Save configuration"}
          </button>
        </form>
      </section>

      <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">2. Opening balances</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-500">
              Use verified records as at the selected date. Enter zero explicitly or mark a category not applicable. Do not enter bank credentials. Attachments are not supported here; you can record a supporting document reference.
            </p>
          </div>
          {!data?.openingBatch && (
            <button type="button" disabled={busy || !data?.setup} onClick={createBatch} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-slate-900">
              Start opening balances
            </button>
          )}
        </div>

        {data?.openingBatch ? (
          <>
            <div className="flex flex-wrap items-end gap-3 rounded-xl bg-slate-50 p-4 dark:bg-slate-950">
              <FormField label="Opening balance date">
                <input disabled={!editable} className={fieldClass} type="date" value={effectiveDate || ""} onChange={(event) => setEffectiveDate(event.target.value)} />
              </FormField>
              <div className="space-y-1 text-sm">
                <span className="block text-slate-500">Draft status</span>
                <StatusBadge status={data.openingBatch.status === "draft" || data.openingBatch.status === "rejected" ? "needs_information" : data.openingBatch.status} />
              </div>
              <p className="w-full text-xs text-slate-500">
                Enter all amounts in {data.setup?.reportingCurrency || "the selected reporting currency"}. Debits and credits must balance exactly; SmartStock will not create a balancing equity figure.
              </p>
            </div>

            {ACCOUNT_GROUPS.map((group) => (
              <div key={group.label} className="space-y-3">
                <h3 className="font-semibold">{group.label}</h3>
                {group.accounts.map(([accountKey, label, defaultSide, supportsMultiple]) => {
                  const rows = openingEntries
                    .map((entry, index) => ({ entry, index }))
                    .filter(({ entry }) => entry.accountKey === accountKey);
                  return (
                    <div key={accountKey} className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-medium">{label}</p>
                          <p className="text-xs text-slate-500">A blank response is incomplete; enter 0 when confirmed to be zero.</p>
                        </div>
                        {supportsMultiple && editable && (
                          <button type="button" onClick={() => addAccountEntry(accountKey)} className="rounded-md border px-3 py-1.5 text-xs font-semibold">
                            Add account
                          </button>
                        )}
                      </div>
                      {rows.map(({ entry, index }, rowIndex) => (
                        <div key={entry.id || `${accountKey}-${rowIndex}`} className="grid gap-3 border-t border-slate-100 pt-3 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-6">
                          {supportsMultiple && (
                            <FormField label="Account name">
                              <input disabled={!editable} className={fieldClass} value={entry.accountName || ""} placeholder={label} onChange={(event) => updateEntry(index, "accountName", event.target.value)} />
                            </FormField>
                          )}
                          <FormField label="Response">
                            <select disabled={!editable} className={fieldClass} value={entry.responseStatus || ""} onChange={(event) => updateEntry(index, "responseStatus", event.target.value)}>
                              <option value="">Not entered</option>
                              <option value="provided">Enter a balance</option>
                              <option value="not_applicable">Not applicable</option>
                            </select>
                          </FormField>
                          {entry.responseStatus === "provided" && (
                            <>
                              <FormField label="Amount">
                                <input disabled={!editable} className={fieldClass} type="text" inputMode="decimal" value={entry.amount || ""} placeholder="0.00" onChange={(event) => updateEntry(index, "amount", event.target.value)} />
                              </FormField>
                              <FormField label="Balance side">
                                <select disabled={!editable} className={fieldClass} value={entry.balanceSide || defaultSide} onChange={(event) => updateEntry(index, "balanceSide", event.target.value)}>
                                  <option value="debit">Debit</option>
                                  <option value="credit">Credit</option>
                                </select>
                              </FormField>
                              <FormField label="Description">
                                <input disabled={!editable} className={fieldClass} value={entry.description || ""} onChange={(event) => updateEntry(index, "description", event.target.value)} placeholder="Optional detail" />
                              </FormField>
                              <FormField label="Supporting document reference">
                                <input disabled={!editable} className={fieldClass} value={entry.supportingReference || ""} onChange={(event) => updateEntry(index, "supportingReference", event.target.value)} placeholder="Optional reference" />
                              </FormField>
                            </>
                          )}
                          {supportsMultiple && editable && rows.length > 1 && (
                            <button type="button" onClick={() => removeEntry(index)} className="text-left text-xs font-semibold text-red-700 underline dark:text-red-300">
                              Remove account entry
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            ))}

            {editable ? (
              <div className="flex flex-wrap gap-3">
                <button type="button" disabled={busy} onClick={saveDraft} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-60 dark:border-slate-700">
                  Save draft
                </button>
                <button type="button" disabled={busy} onClick={submitOpening} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
                  Submit for approval
                </button>
              </div>
            ) : data.openingBatch.status === "pending_approval" ? (
              <div className="space-y-3">
                <p className="text-sm text-slate-600 dark:text-slate-300">Review the submitted entries above. The store owner can approve only after the backend revalidates completeness and balanced totals.</p>
                <button type="button" disabled={busy} onClick={approveOpening} className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
                  Approve opening balances
                </button>
              </div>
            ) : (
              <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                Approved opening balances are immutable. They are collected and validated but are not yet posted to a general ledger.
              </p>
            )}
          </>
        ) : (
          <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600 dark:bg-slate-950 dark:text-slate-300">
            Save the accounting configuration first, then start a draft. You may save and continue the draft later.
          </p>
        )}
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold">Accounting and inventory readiness</h2>
          <p className="mt-1 text-sm text-slate-500">Statuses are based on tenant/store records. No readiness percentage is inferred.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {(data?.readiness?.items || []).map((item) => (
            <article key={item.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="font-semibold">{item.label}</h3>
                <StatusBadge status={item.status} />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300">{item.detail}</p>
              <Link className="text-sm font-semibold text-emerald-700 underline dark:text-emerald-300" to={item.action.path}>{item.action.label}</Link>
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold">Report readiness</h2>
          <p className="mt-1 text-sm text-slate-500">Reports remain unavailable until their source data and validation rules are implemented and pass.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {(data?.readiness?.reports || []).map((report) => (
            <article key={report.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">{report.label}</h3>
                <StatusBadge status={report.status} />
              </div>
              <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
                {report.missing.map((requirement) => <li key={requirement}>{requirement}</li>)}
              </ul>
              <Link className="text-sm font-semibold text-emerald-700 underline dark:text-emerald-300" to={report.action.path}>{report.action.label}</Link>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
