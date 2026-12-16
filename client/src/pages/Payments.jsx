import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, CreditCard, RefreshCw } from "lucide-react";
import { api } from "../utils/api";

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted && character === '"' && text[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  if (quoted || rows.length < 2) throw new Error("CSV must have a header row and valid records");

  const headers = rows[0].map((header) => header.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const column = (...names) => headers.findIndex((header) => names.includes(header));
  const referenceIndex = column("reference", "transactionreference", "transactionid", "receipt", "receiptnumber");
  const amountIndex = column("amount", "transactionamount", "paidamount");
  const currencyIndex = column("currency", "currencycode");
  const descriptionIndex = column("description", "details", "narration", "memo");
  if (referenceIndex < 0 || amountIndex < 0) {
    throw new Error("CSV needs reference and amount columns");
  }

  return rows.slice(1).map((cells, index) => {
    const amountText = String(cells[amountIndex] || "").replace(/[,\s]/g, "");
    const amount = Number(amountText);
    if (!cells[referenceIndex] || !Number.isFinite(amount) || amount <= 0) {
      throw new Error(`Invalid reference or amount on CSV row ${index + 2}`);
    }
    return {
      id: `${index}-${cells[referenceIndex]}`,
      reference: cells[referenceIndex],
      amount,
      currency: currencyIndex < 0 ? "KES" : String(cells[currencyIndex] || "KES").toUpperCase(),
      description: descriptionIndex < 0 ? "" : cells[descriptionIndex],
    };
  });
}

export default function Payments() {
  const [intents, setIntents] = useState([]);
  const [references, setReferences] = useState({});
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [statementRows, setStatementRows] = useState([]);
  const [reconciliationError, setReconciliationError] = useState("");
  const [mpesaDetails, setMpesaDetails] = useState({});

  const loadIntents = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api("/api/payments/intents?limit=200", "GET");
      const rows = result.intents || [];
      setIntents(rows);
      setReferences((current) => {
        const next = { ...current };
        rows.forEach((intent) => {
          if (next[intent.intentId] === undefined) {
            next[intent.intentId] = intent.providerReference || "";
          }
        });
        return next;
      });
    } catch (loadError) {
      setError(loadError.message || "Could not load pending payments");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIntents();
  }, [loadIntents]);

  const refreshIntent = async (intent) => {
    try {
      const updated = await api(
        `/api/payments/intents/${encodeURIComponent(intent.intentId)}`,
        "GET"
      );
      if (updated.status === "paid" || updated.sale?.paymentStatus === "paid") {
        setNotice(`Payment for sale ${intent.saleId} is confirmed.`);
      }
      await loadIntents();
    } catch (refreshError) {
      setError(refreshError.message || "Could not refresh payment status");
    }
  };

  const confirmTerminalPayment = async (intent, referenceOverride) => {
    const reference = String(referenceOverride || references[intent.intentId] || "").trim();
    if (!reference) {
      setError("Enter the terminal receipt or authorization reference before confirming.");
      return false;
    }
    setConfirming(intent.intentId);
    setError("");
    setNotice("");
    try {
      await api(
        `/api/payments/terminal/intents/${encodeURIComponent(intent.intentId)}/confirm`,
        "POST",
        {
          reference,
          amount: Number(intent.amount),
          currency: intent.currency,
        }
      );
      setNotice(`Terminal payment for sale ${intent.saleId} confirmed.`);
      await loadIntents();
      return true;
    } catch (confirmError) {
      setError(confirmError.message || "Payment confirmation failed");
      return false;
    } finally {
      setConfirming("");
    }
  };

  const reconcileMpesaPayment = async (intent) => {
    const details = mpesaDetails[intent.intentId] || {};
    const receiptCode = String(details.receiptCode || "").trim();
    const paymentSource = String(details.paymentSource || "").trim();
    if (!receiptCode || !paymentSource || !details.amount) {
      setError("Enter the M-Pesa receipt code, amount received, and Paybill or Till.");
      return;
    }
    setConfirming(intent.intentId);
    setError("");
    setNotice("");
    try {
      await api(
        `/api/payments/intents/${encodeURIComponent(intent.intentId)}/reconcile`,
        "POST",
        {
          receiptCode,
          amount: Number(details.amount),
          paymentSource,
        }
      );
      setNotice(`Sale ${intent.saleId} was manually reconciled. The receipt code was recorded for audit; it was not verified automatically by Safaricom.`);
      await loadIntents();
    } catch (reconcileError) {
      setError(reconcileError.message || "M-Pesa reconciliation failed");
    } finally {
      setConfirming("");
    }
  };

  const importStatement = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setReconciliationError("");
    try {
      const imported = parseCsv(await file.text());
      setStatementRows(imported);
      setNotice(`Loaded ${imported.length} bank statement rows. Only exact reference, amount, and currency matches are offered.`);
    } catch (importError) {
      setReconciliationError(importError.message || "Could not read bank statement CSV");
    }
  };

  const matchStatementRow = (row) => intents.find((intent) =>
    intent.provider === "terminal" &&
    intent.status !== "paid" &&
    (intent.providerReference === row.reference || intent.saleId === row.reference) &&
    Number(intent.amount) === row.amount &&
    String(intent.currency).toUpperCase() === row.currency
  );

  const reconcileStatementRow = async (row, intent) => {
    const confirmed = await confirmTerminalPayment({
      ...intent,
      providerReference: row.reference,
      amount: row.amount,
      currency: row.currency,
    }, row.reference);
    if (confirmed) {
      setStatementRows((current) => current.filter((entry) => entry.id !== row.id));
    }
  };

  return (
    <div className="space-y-6">
      <header className="rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 px-6 py-7 text-white shadow-lg sm:px-8">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-indigo-200 ring-1 ring-white/15">
            <CreditCard size={24} />
          </span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-300">
              Store operations
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              Payment review
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
              Review provider confirmations and reconcile externally verified payments before marking a sale paid.
            </p>
          </div>
        </div>
      </header>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">{notice}</p>}

      <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="font-bold">Bank statement reconciliation</h2>
          <p className="mt-1 text-xs text-slate-500">
            Import a CSV export. A row is eligible only when its reference, amount, and currency exactly match a pending terminal payment; an authorized user still confirms settlement.
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
          Import bank CSV
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={importStatement} />
        </label>
        {reconciliationError && <p role="alert" className="text-sm text-rose-700">{reconciliationError}</p>}
        {statementRows.length > 0 && (
          <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {statementRows.map((row) => {
              const intent = matchStatementRow(row);
              return (
                <div key={row.id} className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
                  <div>
                    <p className="font-mono text-sm font-semibold">{row.reference}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {row.currency} {row.amount.toFixed(2)} {row.description ? `· ${row.description}` : ""}
                    </p>
                  </div>
                  {intent ? (
                    <button
                      type="button"
                      onClick={() => reconcileStatementRow(row, intent)}
                      disabled={confirming === intent.intentId}
                      className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {confirming === intent.intentId ? "Confirming…" : `Confirm sale ${intent.saleId}`}
                    </button>
                  ) : (
                    <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                      No exact pending match
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 className="font-bold">Pending payments</h2>
            <p className="mt-1 text-xs text-slate-500">Provider confirmation or an authorized manual review is required to settle each sale.</p>
          </div>
          <button
            type="button"
            onClick={loadIntents}
            disabled={loading}
            aria-label="Refresh pending payments"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>

        {loading ? (
          <p className="p-6 text-sm text-slate-500">Loading payment intents…</p>
        ) : intents.length === 0 ? (
          <div className="p-10 text-center">
            <BadgeCheck className="mx-auto text-emerald-600" size={30} />
            <p className="mt-3 font-semibold">No pending payments</p>
            <p className="mt-1 text-sm text-slate-500">New payment attempts will appear here.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {intents.map((intent) => (
              <article key={intent.intentId} className="grid gap-4 p-5 lg:grid-cols-[1fr_auto] lg:items-center">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">Sale {intent.saleId}</h3>
                    <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold capitalize text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                      {intent.status}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold capitalize dark:bg-slate-800">
                      {intent.provider}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-500">
                    {intent.customerName || "Walk-in customer"} · {intent.currency} {Number(intent.amount).toFixed(2)}
                  </p>
                  <p className="mt-1 break-all text-xs text-slate-400">
                    Provider reference: {intent.providerReference || "Waiting for provider"}
                  </p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row lg:justify-end">
                  {intent.provider === "terminal" ? (
                    <>
                      <label className="block space-y-1 text-xs font-medium">
                        <span>Terminal Reference for Sale {intent.saleId}</span>
                        <input
                          value={references[intent.intentId] || ""}
                          onChange={(event) => setReferences((current) => ({
                            ...current,
                            [intent.intentId]: event.target.value,
                          }))}
                          maxLength={120}
                          placeholder="Enter terminal receipt or bank reference"
                          className="min-w-52 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => confirmTerminalPayment(intent)}
                        disabled={confirming === intent.intentId}
                        className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {confirming === intent.intentId ? "Confirming…" : "Confirm payment"}
                      </button>
                    </>
                  ) : intent.provider === "mpesa" ? (
                    <div className="space-y-3 sm:col-span-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => refreshIntent(intent)}
                          disabled={confirming === intent.intentId}
                          className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
                        >
                          Check provider status
                        </button>
                        <span className="text-xs text-slate-500">
                          Use this if payment was made to another Paybill or Till, or provider confirmation is missing.
                        </span>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <label className="space-y-1 text-xs font-medium">
                          <span>M-Pesa receipt code</span>
                          <input
                            value={mpesaDetails[intent.intentId]?.receiptCode || ""}
                            onChange={(event) => setMpesaDetails((current) => ({
                              ...current,
                              [intent.intentId]: {
                                ...current[intent.intentId],
                                receiptCode: event.target.value,
                              },
                            }))}
                            maxLength={32}
                            placeholder="e.g. QJK7..."
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm uppercase dark:border-slate-700 dark:bg-slate-950"
                          />
                        </label>
                        <label className="space-y-1 text-xs font-medium">
                          <span>Amount received ({intent.currency})</span>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={mpesaDetails[intent.intentId]?.amount ?? intent.amount}
                            onChange={(event) => setMpesaDetails((current) => ({
                              ...current,
                              [intent.intentId]: {
                                ...current[intent.intentId],
                                amount: event.target.value,
                              },
                            }))}
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                          />
                        </label>
                        <label className="space-y-1 text-xs font-medium">
                          <span>Paybill or Till used</span>
                          <input
                            value={mpesaDetails[intent.intentId]?.paymentSource || ""}
                            onChange={(event) => setMpesaDetails((current) => ({
                              ...current,
                              [intent.intentId]: {
                                ...current[intent.intentId],
                                paymentSource: event.target.value,
                              },
                            }))}
                            maxLength={160}
                            placeholder="Business number / Till"
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                          />
                        </label>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-xs text-amber-700 dark:text-amber-300">
                          Verify the transaction in your M-Pesa statement or confirmation message first. This action records staff verification; it does not contact Safaricom.
                        </p>
                        <button
                          type="button"
                          onClick={() => reconcileMpesaPayment(intent)}
                          disabled={confirming === intent.intentId}
                          className="shrink-0 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {confirming === intent.intentId ? "Resolving…" : "Record verified payment"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => refreshIntent(intent)}
                      className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      Check provider status
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
