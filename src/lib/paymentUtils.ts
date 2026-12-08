import type { B2BInvoicePaymentStatus, B2BInvoiceRow } from "./firebase";

/**
 * Formatea un monto en USD o en la moneda indicada sin asumir valores nulos.
 */
export function formatInvoiceMoney(
  amount: number,
  currency: string | null = "USD",
  decimals: number | null = 2
): string {
  const safeDecimals =
    typeof decimals === "number" && decimals >= 0 && decimals <= 4 ? decimals : 2;
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const code = currency || "USD";
  const prefix = code === "USD" ? "$" : `${code} `;
  return `${prefix}${safeAmount.toFixed(safeDecimals)}`;
}

/**
 * Formatea un epoch en milisegundos a fecha corta legible (El Salvador).
 */
export function formatEpochDate(ms?: number | null, isEn = false): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "—";
  return new Intl.DateTimeFormat(isEn ? "en-US" : "es-SV", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(ms));
}

export function formatEpochDateTime(ms?: number | null, isEn = false): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "—";
  return new Intl.DateTimeFormat(isEn ? "en-US" : "es-SV", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
}

/**
 * Saldo pendiente real de una factura (`total - paidAmount`), acotado >= 0.
 */
export function getInvoiceRemainingBalance(invoice: B2BInvoiceRow): number {
  const diff = Number(invoice.total || 0) - Number(invoice.paidAmount || 0);
  return Math.max(0, Math.round(diff * 100) / 100);
}

/**
 * Indica si una factura emitida admite acciones de cobro / declaración.
 */
export function isInvoicePayable(invoice: B2BInvoiceRow): boolean {
  return (
    invoice.state === "emitida" &&
    invoice.status !== "paid" &&
    invoice.status !== "anulled" &&
    getInvoiceRemainingBalance(invoice) > 0
  );
}

/**
 * Sólo abre URLs HTTPS reales. Rechaza el literal `"sin-comprobante"` (CF-105.9).
 */
export function isUsableReceiptUrl(url?: string | null): boolean {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed === "sin-comprobante") return false;
  return /^https:\/\/.+/i.test(trimmed);
}

export const INVOICE_STATUS_META: Record<
  B2BInvoicePaymentStatus,
  { label: string; labelEn: string; badgeClass: string }
> = {
  pending: {
    label: "Pendiente",
    labelEn: "Pending",
    badgeClass: "bg-[#FEF5E5] text-[#D97706] border-[#FDE68A]",
  },
  overdue: {
    label: "Vencida",
    labelEn: "Overdue",
    badgeClass: "bg-[#FDEDE8] text-[#C62828] border-[#FECDCA]",
  },
  partially_paid: {
    label: "Pago parcial",
    labelEn: "Partially paid",
    badgeClass: "bg-[#ECF2FF] text-[#4570EA] border-[#D8E5FF]",
  },
  paid: {
    label: "Pagada",
    labelEn: "Paid",
    badgeClass: "bg-[#E6FFFA] text-[#0D9488] border-[#A7F3D0]",
  },
  anulled: {
    label: "Anulada",
    labelEn: "Voided",
    badgeClass: "bg-[#F1F5F9] text-[#64748B] border-[#CBD5E1]",
  },
};

export const PAYMENT_STATUS_META: Record<
  "pending_verification" | "approved" | "rejected",
  { label: string; labelEn: string; badgeClass: string }
> = {
  pending_verification: {
    label: "En revisión",
    labelEn: "Under review",
    badgeClass: "bg-[#FEF5E5] text-[#D97706] border-[#FDE68A]",
  },
  approved: {
    label: "Aprobado",
    labelEn: "Approved",
    badgeClass: "bg-[#E6FFFA] text-[#0D9488] border-[#A7F3D0]",
  },
  rejected: {
    label: "Rechazado",
    labelEn: "Rejected",
    badgeClass: "bg-[#FDEDE8] text-[#C62828] border-[#FECDCA]",
  },
};
