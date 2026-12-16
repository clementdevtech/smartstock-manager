const formatAmount = (value, currency) => `${currency || "KES"} ${Number(value || 0).toFixed(2)}`;

export default function ReceiptDocument({ receipt, copy = false }) {
  if (!receipt) return null;

  const business = receipt.business || {};
  const customer = receipt.customer || {};
  const payment = receipt.payment || {};
  const currency = receipt.currency || "KES";
  const isCreditCollection = receipt.type === "credit_collection";
  const paperWidth = business.receiptWidth === "80mm" ? "80" : "58";

  return (
    <article className={`thermal-receipt thermal-receipt-${paperWidth} bg-white p-3 text-black`}>
      {copy && <p className="mb-1 text-center font-bold">COPY</p>}
      <header className="text-center">
        {business.logoUrl && (
          <img
            src={business.logoUrl}
            alt=""
            className="mx-auto mb-2 max-h-16 max-w-32 object-contain"
          />
        )}
        <h2 className="font-bold">{business.name || "Store"}</h2>
        {business.address && <p>{business.address}</p>}
        {business.phone && <p>{business.phone}</p>}
        {business.email && <p>{business.email}</p>}
        {business.registrationNumber && <p>Reg: {business.registrationNumber}</p>}
        {business.taxIdentificationNumber && <p>Tax ID: {business.taxIdentificationNumber}</p>}
        {business.taxPin && <p>Tax PIN: {business.taxPin}</p>}
        <p>{receipt.createdAt ? new Date(receipt.createdAt).toLocaleString() : ""}</p>
        {receipt.receiptNo && <p>Receipt {receipt.receiptNo}</p>}
        {receipt.saleId && <p>Sale {receipt.saleId}</p>}
        {receipt.saleReceiptNo && <p>Original sale receipt {receipt.saleReceiptNo}</p>}
      </header>

      <hr />
      {receipt.cashier?.name && <p>Cashier: {receipt.cashier.name}</p>}
      {(customer.name || receipt.customerName) && (
        <p>Customer: {customer.name || receipt.customerName}</p>
      )}
      {customer.phone && <p>Phone: {customer.phone}</p>}
      {customer.email && <p>Email: {customer.email}</p>}
      <hr />

      {!isCreditCollection && (receipt.items || []).map((item, index) => {
        const quantity = Number(item.quantity ?? item.qty ?? 0);
        const unitPrice = Number(item.unitPrice ?? item.retailPrice ?? 0);
        const lineTotal = Number(item.total ?? quantity * unitPrice);
        return (
          <div key={`${item.sku || item.description || item.name}-${index}`} className="mb-1">
            <div className="flex justify-between gap-2">
              <span>{item.description || item.name} × {quantity} {item.unit || ""}</span>
              <span>{formatAmount(lineTotal, currency)}</span>
            </div>
            {(item.sku || item.barcode) && (
              <p className="text-[10px]">{[item.sku, item.barcode].filter(Boolean).join(" · ")}</p>
            )}
            <p className="text-[10px]">Each: {formatAmount(unitPrice, currency)}</p>
          </div>
        );
      })}

      <hr />
      {isCreditCollection ? (
        <div className="space-y-1">
          <div className="flex justify-between"><span>Previous balance</span><span>{formatAmount(payment.previousBalance, currency)}</span></div>
          <div className="flex justify-between font-bold"><span>Amount collected</span><span>{formatAmount(payment.amountCollected, currency)}</span></div>
          <div className="flex justify-between"><span>Payment method</span><span>{payment.method}</span></div>
          {payment.reference && <div className="flex justify-between"><span>Reference</span><span>{payment.reference}</span></div>}
          <div className="flex justify-between font-bold"><span>Remaining balance</span><span>{formatAmount(payment.outstandingBalance, currency)}</span></div>
        </div>
      ) : (
        <>
          <div className="flex justify-between"><span>Subtotal</span><span>{formatAmount(receipt.subtotal, currency)}</span></div>
          <div className="flex justify-between"><span>Discount</span><span>{formatAmount(receipt.discount ?? receipt.discountAmount, currency)}</span></div>
          <div className="flex justify-between"><span>Tax</span><span>{formatAmount(receipt.tax, currency)}</span></div>
          <div className="flex justify-between font-bold"><span>Total</span><span>{formatAmount(receipt.total, currency)}</span></div>
          <hr />
          {(payment.breakdown || []).map((part, index) => (
            <div key={`${part.method}-${index}`} className="flex justify-between">
              <span>{part.method}</span><span>{formatAmount(part.amount, currency)}</span>
            </div>
          ))}
          {payment.amountReceived != null && (
            <div className="flex justify-between"><span>Amount received</span><span>{formatAmount(payment.amountReceived, currency)}</span></div>
          )}
          {payment.changeGiven > 0 && (
            <div className="flex justify-between font-bold"><span>Change</span><span>{formatAmount(payment.changeGiven, currency)}</span></div>
          )}
          {payment.outstandingBalance > 0 && (
            <div className="flex justify-between font-bold"><span>Balance due</span><span>{formatAmount(payment.outstandingBalance, currency)}</span></div>
          )}
        </>
      )}
      <p className="mt-1">Payment status: {payment.status || receipt.paymentStatus || ""}</p>
      {business.returnPolicy && <p className="mt-2 text-center">{business.returnPolicy}</p>}
      <footer className="mt-2 whitespace-pre-wrap text-center">
        {business.receiptFooter}
        <p>{business.thankYouMessage || "Thank you for shopping"}</p>
      </footer>
    </article>
  );
}
