import { useRef, useState } from "react";
import { useReactToPrint } from "react-to-print";
import Modal from "./Modal";
import ReceiptDocument from "./ReceiptDocument";
import { api } from "../utils/api";

export default function ReceiptActions({
  identifier,
  endpoint,
  modalTitle = "Sale receipt",
  buttonLabel = "View / print",
}) {
  const [receipt, setReceipt] = useState(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const receiptRef = useRef(null);
  const printReceipt = useReactToPrint({
    content: () => receiptRef.current,
    documentTitle: receipt?.receiptNo || "SmartStock Receipt",
  });

  const showReceipt = async () => {
    setOpen(true);
    setLoading(true);
    setError("");
    try {
      const url = endpoint || `/api/sales/${encodeURIComponent(identifier)}/receipt`;
      const result = await api(url, "GET");
      if (!result?.receipt) throw new Error("Receipt data was not returned");
      setReceipt(result.receipt);
    } catch (requestError) {
      setError(requestError.message || "Could not load receipt");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={showReceipt}
        className="text-sm font-semibold text-blue-700 underline dark:text-blue-300"
      >
        {buttonLabel}
      </button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title={modalTitle}>
        <div className="space-y-4">
          {loading && <p role="status">Loading receipt…</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {receipt && (
            <div className="max-h-[65vh] overflow-auto">
              <div ref={receiptRef}>
                <ReceiptDocument receipt={receipt} copy />
              </div>
            </div>
          )}
          {receipt && (
            <button
              type="button"
              onClick={printReceipt}
              className="w-full rounded-lg bg-slate-800 px-4 py-2 font-semibold text-white"
            >
              Print receipt copy
            </button>
          )}
        </div>
      </Modal>
    </>
  );
}
