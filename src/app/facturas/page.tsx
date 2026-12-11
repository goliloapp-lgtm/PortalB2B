"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  Globe,
  History,
  Landmark,
  Lock,
  Receipt,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import {
  B2BInvoiceRow,
  CompanyPaymentRow,
  CompanyPaymentsTotals,
  createInvoicePaymentLinkCallable,
  DebtSummary,
  InvoicePaymentRow,
  listCompanyInvoicesCallable,
  listCompanyPaymentsCallable,
  listInvoicePaymentsCallable,
} from "@/lib/firebase";
import { formatFriendlyError } from "@/lib/friendlyError";
import {
  formatEpochDate,
  formatEpochDateTime,
  formatInvoiceMoney,
  getInvoiceRemainingBalance,
  INVOICE_STATUS_META,
  isInvoicePayable,
  isUsableReceiptUrl,
  PAYMENT_STATUS_META,
} from "@/lib/paymentUtils";
import CardPaymentModal from "@/components/payments/CardPaymentModal";
import BankTransferModal from "@/components/payments/BankTransferModal";

// Flags de visibilidad en UI: mantener código y modales intactos para reactivar fácilmente.
const SHOW_CARD_PAYMENT_OPTION = false;
const SHOW_BANK_TRANSFER_OPTION = false;

function FacturasContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const paidRefParam = searchParams.get("paidRef");

  const { user, company, companyRole, loading: authLoading } = useAuth();
  const { isEn, t, toggleLang } = useLanguage();
  const isCompanyAdmin = companyRole === "company_admin";

  const [activeTab, setActiveTab] = useState<"invoices" | "payments">("invoices");

  // Facturas & deuda (CF-105.1)
  const [invoices, setInvoices] = useState<B2BInvoiceRow[]>([]);
  const [outstanding, setOutstanding] = useState<DebtSummary | null>(null);
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [invoicesError, setInvoicesError] = useState<string | null>(null);
  const [invoiceFilter, setInvoiceFilter] = useState<
    "all" | "open" | "overdue" | "paid" | "anulled"
  >("all");

  const invoiceCounts = useMemo(() => {
    const open = invoices.filter(
      (i) => i.status === "pending" || i.status === "overdue" || i.status === "partially_paid"
    ).length;
    const overdue = invoices.filter((i) => i.status === "overdue").length;
    const paid = invoices.filter((i) => i.status === "paid").length;
    const anulled = invoices.filter((i) => i.status === "anulled").length;
    return { all: invoices.length, open, overdue, paid, anulled };
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    if (invoiceFilter === "all") return invoices;
    if (invoiceFilter === "open") {
      return invoices.filter(
        (i) => i.status === "pending" || i.status === "overdue" || i.status === "partially_paid"
      );
    }
    return invoices.filter((i) => i.status === invoiceFilter);
  }, [invoices, invoiceFilter]);

  // Historial global de pagos (CF-105.10)
  const [companyPayments, setCompanyPayments] = useState<CompanyPaymentRow[]>([]);
  const [paymentsTotals, setPaymentsTotals] = useState<CompanyPaymentsTotals | null>(
    null
  );
  const [loadingPaymentsHistory, setLoadingPaymentsHistory] = useState(false);

  // Drawer / Modal de pagos por factura (CF-105.9)
  const [selectedInvoiceForPayments, setSelectedInvoiceForPayments] =
    useState<B2BInvoiceRow | null>(null);
  const [invoicePayments, setInvoicePayments] = useState<InvoicePaymentRow[]>([]);
  const [loadingInvoicePayments, setLoadingInvoicePayments] = useState(false);

  // Modales de cobro
  const [cardModalInvoice, setCardModalInvoice] = useState<B2BInvoiceRow | null>(null);
  const [transferModalInvoice, setTransferModalInvoice] =
    useState<B2BInvoiceRow | null>(null);
  const [creatingLinkRef, setCreatingLinkRef] = useState<string | null>(null);

  const loadInvoices = useCallback(async () => {
    if (!user || !isCompanyAdmin) return;
    setLoadingInvoices(true);
    setInvoicesError(null);
    try {
      const res = await listCompanyInvoicesCallable({ limit: 100 });
      setInvoices(res.data.invoices || []);
      setOutstanding(res.data.outstanding);
    } catch (err: any) {
      const msg = formatFriendlyError(
        err,
        t(
          "No pudimos cargar las facturas de tu empresa.",
          "We could not load your company's invoices."
        ),
        isEn
      );
      setInvoicesError(msg);
    } finally {
      setLoadingInvoices(false);
    }
  }, [user, isCompanyAdmin, isEn, t]);

  const loadPaymentsHistory = useCallback(async () => {
    if (!user || !isCompanyAdmin) return;
    setLoadingPaymentsHistory(true);
    try {
      const res = await listCompanyPaymentsCallable({ limit: 100 });
      setCompanyPayments(res.data.payments || []);
      setPaymentsTotals(res.data.totals || null);
    } catch (err: any) {
      toast.error(
        formatFriendlyError(
          err,
          t(
            "No pudimos cargar el historial de pagos.",
            "We could not load the payment history."
          ),
          isEn
        )
      );
    } finally {
      setLoadingPaymentsHistory(false);
    }
  }, [user, isCompanyAdmin, isEn, t]);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !company) {
      router.replace("/login");
      return;
    }
    if (!isCompanyAdmin) {
      setLoadingInvoices(false);
      return;
    }
    void loadInvoices();
    void loadPaymentsHistory();
  }, [authLoading, user, company, isCompanyAdmin, router, loadInvoices, loadPaymentsHistory]);

  useEffect(() => {
    if (paidRefParam && isCompanyAdmin && user) {
      toast(
        t(
          `Verificando el estado actualizado de la factura ${paidRefParam}...`,
          `Checking the updated status of invoice ${paidRefParam}...`
        ),
        { icon: "🔄" }
      );
      void loadInvoices();
      void loadPaymentsHistory();
    }
  }, [paidRefParam, isCompanyAdmin, user, loadInvoices, loadPaymentsHistory, t]);

  const openInvoicePayments = async (invoice: B2BInvoiceRow) => {
    setSelectedInvoiceForPayments(invoice);
    setInvoicePayments([]);
    setLoadingInvoicePayments(true);
    try {
      const res = await listInvoicePaymentsCallable({
        reference: invoice.reference,
        limit: 100,
      });
      setInvoicePayments(res.data.payments || []);
    } catch (err: any) {
      toast.error(
        formatFriendlyError(
          err,
          t(
            "No pudimos consultar los pagos de esta factura.",
            "We could not retrieve the payments for this invoice."
          ),
          isEn
        )
      );
    } finally {
      setLoadingInvoicePayments(false);
    }
  };

  const handlePayByLink = async (invoice: B2BInvoiceRow) => {
    if (creatingLinkRef) return;
    setCreatingLinkRef(invoice.reference);
    try {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "https://portal.liloapp.com";
      const res = await createInvoicePaymentLinkCallable({
        reference: invoice.reference,
        successUrl: `${origin}/facturas?paidRef=${encodeURIComponent(invoice.reference)}`,
        cancelUrl: `${origin}/facturas`,
      });
      if (res.data?.url) {
        window.open(res.data.url, "_blank", "noopener,noreferrer");
        toast.success(
          t(
            "Enlace de pago abierto. Al completar el pago, actualiza esta vista para confirmar.",
            "Payment link opened. Once you complete the payment, refresh this view to confirm."
          )
        );
      }
    } catch (err: any) {
      toast.error(
        formatFriendlyError(
          err,
          t(
            "No pudimos obtener el link de pago de la factura.",
            "We could not obtain the invoice payment link."
          ),
          isEn
        )
      );
    } finally {
      setCreatingLinkRef(null);
    }
  };

  const handleCopyReference = async (reference: string) => {
    try {
      await navigator.clipboard.writeText(reference);
      toast.success(
        t(`Referencia ${reference} copiada.`, `Reference ${reference} copied.`)
      );
    } catch {
      toast.error(
        t("No pudimos copiar al portapapeles.", "We could not copy to clipboard.")
      );
    }
  };

  const refreshAll = async () => {
    await Promise.all([loadInvoices(), loadPaymentsHistory()]);
    if (selectedInvoiceForPayments) {
      void openInvoicePayments(selectedInvoiceForPayments);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F2F6FA] text-sm text-[#5A6A85]">
        {t("Cargando Portal B2B...", "Loading B2B Portal...")}
      </div>
    );
  }

  if (!user || !company) return null;

  if (!isCompanyAdmin) {
    return (
      <div className="min-h-screen bg-[#F2F6FA] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-[10px] border border-[#E5EAEF] p-7 text-center space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-full bg-[#FDEDE8] text-[#C62828] flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-[#2A3547]">
            {t(
              "Sección exclusiva para Administrador",
              "Administrator-only section"
            )}
          </h1>
          <p className="text-xs text-[#5A6A85] leading-relaxed">
            {isEn ? (
              <>
                Corporate invoices, debt, and payments are only enabled for users with
                the <strong>Company Administrator</strong> role (
                <code className="text-[11px]">company_admin</code>).
              </>
            ) : (
              <>
                La consulta de facturas, deuda y pagos corporativos está habilitada
                únicamente para usuarios con rol{" "}
                <strong>Administrador de Empresa</strong> (
                <code className="text-[11px]">company_admin</code>).
              </>
            )}
          </p>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="px-4 py-2 bg-[#5D87FF] text-white text-xs font-bold rounded-[7px] hover:bg-[#4570EA] cursor-pointer"
          >
            {t("Volver al Portal", "Back to Portal")}
          </button>
        </div>
      </div>
    );
  }

  const currency = outstanding?.currency || "USD";
  const decimals = outstanding?.currencyDecimals ?? 2;

  return (
    <div className="min-h-screen flex flex-col bg-[#F2F6FA] text-[#2A3547]">
      {/* Header */}
      <header className="bg-white border-b border-[#E5EAEF] sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-[68px] flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <button
              type="button"
              onClick={() => router.push("/")}
              className="p-2 rounded-[7px] border border-[#DFE5EF] text-[#5A6A85] hover:bg-slate-50 cursor-pointer"
              title={t("Volver al inicio", "Back to home")}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <Image
              src="/images/logos/Logo.png"
              alt="Lilo Logo"
              width={110}
              height={40}
              className="object-contain hidden sm:block"
            />
            <div className="hidden sm:block h-6 w-px bg-[#E5EAEF]" />
            <div>
              <h1 className="text-sm sm:text-base font-bold text-[#2A3547]">
                {t("Facturas y Pagos Corporativos", "Corporate Invoices & Payments")}
              </h1>
              <p className="text-[11px] text-[#7C8FAC]">
                {company?.tradeName || t("Empresa B2B", "B2B Company")} · El Salvador (USD)
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            {/* Selector Bilingüe ES / EN */}
            <button
              type="button"
              onClick={toggleLang}
              className="text-xs border border-[#DFE5EF] rounded-[7px] px-2.5 py-1.5 bg-white text-[#5D87FF] font-bold flex items-center space-x-1 hover:bg-slate-50 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{isEn ? "EN 🇺🇸 / ES" : "ES 🇸🇻 / EN"}</span>
            </button>

            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={loadingInvoices || loadingPaymentsHistory}
              className="px-3 py-1.5 text-xs font-semibold border border-[#DFE5EF] rounded-[7px] bg-white text-[#5D87FF] hover:bg-[#ECF2FF] flex items-center space-x-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  loadingInvoices || loadingPaymentsHistory ? "animate-spin" : ""
                }`}
              />
              <span>{t("Actualizar", "Refresh")}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* KPIs de Deuda (CF-105.1) - Skeleton mientras carga, NUNCA 0 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {loadingInvoices || !outstanding ? (
            [0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="bg-white rounded-[10px] border border-[#E5EAEF] p-5 animate-pulse space-y-2"
              >
                <div className="h-3 w-28 bg-slate-200 rounded" />
                <div className="h-7 w-24 bg-slate-200 rounded" />
                <div className="h-3 w-36 bg-slate-100 rounded" />
              </div>
            ))
          ) : (
            <>
              <div className="bg-white rounded-[10px] border border-[#E5EAEF] p-5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#5A6A85]">
                  {t("Deuda Total Pendiente", "Total Outstanding Debt")}
                </span>
                <p className="text-2xl font-extrabold text-[#2A3547] mt-1">
                  {formatInvoiceMoney(outstanding.total, currency, decimals)}
                </p>
                <span className="text-xs text-[#7C8FAC]">
                  {t(
                    "Ya descuenta pagos aprobados",
                    "Approved payments already deducted"
                  )}
                </span>
              </div>

              <div
                className={`rounded-[10px] border p-5 ${
                  outstanding.overdueTotal > 0
                    ? "bg-[#FEF3F2] border-[#FECDCA]"
                    : "bg-white border-[#E5EAEF]"
                }`}
              >
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#5A6A85]">
                  {t("Saldo Vencido", "Overdue Balance")}
                </span>
                <p
                  className={`text-2xl font-extrabold mt-1 ${
                    outstanding.overdueTotal > 0 ? "text-[#C62828]" : "text-[#0D9488]"
                  }`}
                >
                  {formatInvoiceMoney(outstanding.overdueTotal, currency, decimals)}
                </p>
                <span className="text-xs text-[#7C8FAC]">
                  {outstanding.overdueCount}{" "}
                  {outstanding.overdueCount === 1
                    ? t("factura vencida", "overdue invoice")
                    : t("facturas vencidas", "overdue invoices")}
                </span>
              </div>

              <div className="bg-white rounded-[10px] border border-[#E5EAEF] p-5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#5A6A85]">
                  {t("Pendiente en Plazo", "Pending Within Term")}
                </span>
                <p className="text-2xl font-extrabold text-[#5D87FF] mt-1">
                  {formatInvoiceMoney(outstanding.pendingTotal, currency, decimals)}
                </p>
                <span className="text-xs text-[#7C8FAC]">
                  {outstanding.pendingCount}{" "}
                  {outstanding.pendingCount === 1
                    ? t("factura vigente", "current invoice")
                    : t("facturas vigentes", "current invoices")}
                </span>
              </div>

              <div className="bg-white rounded-[10px] border border-[#E5EAEF] p-5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#5A6A85]">
                  {t("Facturas Emitidas Listadas", "Listed Issued Invoices")}
                </span>
                <p className="text-2xl font-extrabold text-[#2A3547] mt-1">
                  {outstanding.invoiceCount}
                </p>
                <span className="text-xs text-[#7C8FAC]">
                  {t(
                    "Una factura por centro de costo/período",
                    "One invoice per cost center/period"
                  )}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Nota de contrato S16 */}
        <div className="px-4 py-2.5 rounded-[8px] bg-[#ECF2FF] border border-[#D8E5FF] text-xs text-[#2A3547] flex items-center justify-between flex-wrap gap-2">
          <span>
            {isEn ? (
              <>
                <strong>Accounting note:</strong> Paying an invoice settles your
                corporate debt; each Cost Center budget resets at the end of the
                period.
              </>
            ) : (
              <>
                <strong>Nota contable:</strong> Pagar una factura salda tu deuda
                corporativa; el presupuesto de cada Centro de Costo se reinicia al cierre
                del período.
              </>
            )}
          </span>
          {outstanding && outstanding.overdueTotal > 0 && (
            <span className="font-bold text-[#C62828] flex items-center space-x-1">
              <AlertTriangle className="w-4 h-4" />
              <span>
                {t("Tienes saldo vencido por", "You have an overdue balance of")}{" "}
                {formatInvoiceMoney(outstanding.overdueTotal, currency, decimals)}
              </span>
            </span>
          )}
        </div>

        {/* Tabs */}
        <div className="flex items-center space-x-2 border-b border-[#E5EAEF]">
          <button
            type="button"
            onClick={() => setActiveTab("invoices")}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center space-x-1.5 cursor-pointer ${
              activeTab === "invoices"
                ? "border-[#5D87FF] text-[#5D87FF]"
                : "border-transparent text-[#7C8FAC] hover:text-[#2A3547]"
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>
              {t("Facturas", "Invoices")} ({invoices.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("payments")}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center space-x-1.5 cursor-pointer ${
              activeTab === "payments"
                ? "border-[#5D87FF] text-[#5D87FF]"
                : "border-transparent text-[#7C8FAC] hover:text-[#2A3547]"
            }`}
          >
            <History className="w-4 h-4" />
            <span>
              {t("Historial de Pagos", "Payment History")} ({companyPayments.length})
            </span>
          </button>
        </div>

        {/* Contenido Tab Facturas */}
        {activeTab === "invoices" && (
          <div className="bg-white rounded-[10px] border border-[#E5EAEF] overflow-hidden">
            {invoicesError ? (
              <div className="p-8 text-center space-y-3">
                <ShieldAlert className="w-8 h-8 text-[#C62828] mx-auto" />
                <p className="text-sm font-semibold text-[#2A3547]">{invoicesError}</p>
                <button
                  type="button"
                  onClick={() => void loadInvoices()}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#5D87FF] rounded-[7px] cursor-pointer"
                >
                  {t("Reintentar", "Retry")}
                </button>
              </div>
            ) : loadingInvoices ? (
              <div className="p-8 text-center text-xs text-[#7C8FAC]">
                {t("Cargando facturas emitidas...", "Loading issued invoices...")}
              </div>
            ) : invoices.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <FileText className="w-8 h-8 text-[#94A3B8] mx-auto" />
                <p className="text-sm font-semibold text-[#2A3547]">
                  {t(
                    "Aún no hay facturas emitidas para tu empresa",
                    "No invoices have been issued for your company yet"
                  )}
                </p>
                <p className="text-xs text-[#7C8FAC]">
                  {t(
                    "Las facturas se generan automáticamente al cerrar cada período por centro de costo.",
                    "Invoices are generated automatically when each period closes per cost center."
                  )}
                </p>
              </div>
            ) : (
              <div>
                {invoices.length >= 100 && (
                  <div className="px-4 py-2.5 bg-[#ECF2FF] border-b border-[#D8E5FF] text-xs text-[#2A3547]">
                    {t(
                      "Mostrando hasta las 100 facturas más recientes y vencidas primero (límite actual de consulta).",
                      "Showing up to the 100 most recent invoices with overdue first (current query limit)."
                    )}
                  </div>
                )}
                <div className="px-4 py-3 border-b border-[#E5EAEF] flex items-center gap-2 flex-wrap bg-[#F8FAFC]">
                  {(
                    [
                      { key: "all", label: `${t("Todas", "All")} (${invoiceCounts.all})` },
                      { key: "open", label: `${t("Por pagar", "Unpaid")} (${invoiceCounts.open})` },
                      { key: "overdue", label: `${t("Vencidas", "Overdue")} (${invoiceCounts.overdue})` },
                      { key: "paid", label: `${t("Pagadas", "Paid")} (${invoiceCounts.paid})` },
                      { key: "anulled", label: `${t("Anuladas", "Voided")} (${invoiceCounts.anulled})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setInvoiceFilter(tab.key)}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                        invoiceFilter === tab.key
                          ? "bg-[#5D87FF] text-white border-[#5D87FF]"
                          : "bg-white text-[#5A6A85] border-[#DFE5EF] hover:bg-slate-50"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                {filteredInvoices.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#7C8FAC]">
                    {t(
                      "No hay facturas en el estado seleccionado.",
                      "No invoices in the selected status."
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-[#F8FAFC] border-b border-[#E5EAEF] text-[11px] font-bold uppercase text-[#5A6A85]">
                          <th className="py-3 px-4">{t("Referencia", "Reference")}</th>
                          <th className="py-3 px-4">{t("Centro de Costo", "Cost Center")}</th>
                          <th className="py-3 px-4">{t("Período", "Period")}</th>
                          <th className="py-3 px-4">{t("Vencimiento", "Due Date")}</th>
                          <th className="py-3 px-4 text-right">{t("Total", "Total")}</th>
                          <th className="py-3 px-4 text-right">{t("Pagado", "Paid")}</th>
                          <th className="py-3 px-4 text-right">{t("Saldo", "Balance")}</th>
                          <th className="py-3 px-4">{t("Estado", "Status")}</th>
                          <th className="py-3 px-4 text-right">{t("Acciones", "Actions")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5EAEF] text-xs">
                        {filteredInvoices.map((inv) => {
                      const remaining = getInvoiceRemainingBalance(inv);
                      const payable = isInvoicePayable(inv);
                      const meta = INVOICE_STATUS_META[inv.status] || INVOICE_STATUS_META.pending;

                      return (
                        <tr key={inv.reference} className="hover:bg-[#F8FAFC]">
                          <td className="py-3 px-4 font-mono font-semibold text-[#2A3547]">
                            <div className="flex items-center space-x-1.5">
                              <span>{inv.reference}</span>
                              <button
                                type="button"
                                onClick={() => void handleCopyReference(inv.reference)}
                                className="p-1 text-[#7C8FAC] hover:text-[#5D87FF] rounded cursor-pointer"
                                title={t("Copiar referencia", "Copy reference")}
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                          <td className="py-3 px-4 font-medium">{inv.costCentreName}</td>
                          <td className="py-3 px-4 text-[#5A6A85] whitespace-nowrap">
                            {formatEpochDate(inv.periodStart, isEn)} –{" "}
                            {formatEpochDate(inv.periodEnd, isEn)}
                          </td>
                          <td className="py-3 px-4 text-[#5A6A85] whitespace-nowrap">
                            {formatEpochDate(inv.dueAtMs, isEn)}
                          </td>
                          <td className="py-3 px-4 text-right font-semibold">
                            {formatInvoiceMoney(inv.total, inv.currency)}
                          </td>
                          <td className="py-3 px-4 text-right text-[#0D9488] font-medium">
                            {formatInvoiceMoney(inv.paidAmount, inv.currency)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold">
                            {formatInvoiceMoney(remaining, inv.currency)}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold border ${meta.badgeClass}`}
                            >
                              {isEn ? meta.labelEn : meta.label}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center justify-end space-x-1.5 flex-wrap gap-y-1">
                              <button
                                type="button"
                                onClick={() => void openInvoicePayments(inv)}
                                className="px-2.5 py-1 text-[11px] font-semibold border border-[#DFE5EF] rounded-[6px] text-[#5A6A85] hover:bg-slate-100 cursor-pointer"
                              >
                                {t("Ver pagos", "View payments")}
                              </button>
                              {payable && (
                                <>
                                  <button
                                    type="button"
                                    disabled={creatingLinkRef === inv.reference}
                                    onClick={() => void handlePayByLink(inv)}
                                    className="px-2.5 py-1 text-[11px] font-bold rounded-[6px] bg-[#5D87FF] hover:bg-[#4570EA] text-white disabled:opacity-50 flex items-center space-x-1 cursor-pointer"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    <span>
                                      {creatingLinkRef === inv.reference
                                        ? t("Abriendo...", "Opening...")
                                        : t("Pagar Link", "Pay by Link")}
                                    </span>
                                  </button>
                                  {SHOW_CARD_PAYMENT_OPTION && (
                                    <button
                                      type="button"
                                      onClick={() => setCardModalInvoice(inv)}
                                      className="px-2.5 py-1 text-[11px] font-bold rounded-[6px] bg-[#ECF2FF] hover:bg-[#D8E5FF] text-[#4570EA] flex items-center space-x-1 cursor-pointer"
                                    >
                                      <CreditCard className="w-3 h-3" />
                                      <span>{t("Tarjeta", "Card")}</span>
                                    </button>
                                  )}
                                  {SHOW_BANK_TRANSFER_OPTION && (
                                    <button
                                      type="button"
                                      onClick={() => setTransferModalInvoice(inv)}
                                      className="px-2.5 py-1 text-[11px] font-bold rounded-[6px] bg-[#E6FFFA] hover:bg-[#CCFBF1] text-[#0D9488] flex items-center space-x-1 cursor-pointer"
                                    >
                                      <Landmark className="w-3 h-3" />
                                      <span>{t("Transferencia", "Bank Transfer")}</span>
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Contenido Tab Historial de Pagos (CF-105.10) */}
        {activeTab === "payments" && (
          <div className="space-y-4">
            {paymentsTotals && (
              <div
                className={`grid grid-cols-1 ${
                  SHOW_BANK_TRANSFER_OPTION ? "sm:grid-cols-2" : "sm:grid-cols-1"
                } gap-4`}
              >
                <div className="bg-white rounded-[10px] border border-[#E5EAEF] p-4 flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-bold uppercase text-[#5A6A85]">
                      {t(
                        "Total Pagado Aprobado (listado)",
                        "Total Approved Paid (listed)"
                      )}
                    </span>
                    <p className="text-xl font-extrabold text-[#0D9488] mt-0.5">
                      {formatInvoiceMoney(
                        paymentsTotals.paidAmount,
                        paymentsTotals.currency,
                        paymentsTotals.currencyDecimals
                      )}
                    </p>
                  </div>
                  <CheckCircle2 className="w-6 h-6 text-[#0D9488]" />
                </div>
                {SHOW_BANK_TRANSFER_OPTION && (
                  <div className="bg-white rounded-[10px] border border-[#E5EAEF] p-4 flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-bold uppercase text-[#5A6A85]">
                        {t(
                          "Transferencias En Revisión (listado)",
                          "Transfers Under Review (listed)"
                        )}
                      </span>
                      <p className="text-xl font-extrabold text-[#D97706] mt-0.5">
                        {formatInvoiceMoney(
                          paymentsTotals.pendingAmount,
                          paymentsTotals.currency,
                          paymentsTotals.currencyDecimals
                        )}
                      </p>
                    </div>
                    <RefreshCw className="w-6 h-6 text-[#D97706]" />
                  </div>
                )}
              </div>
            )}

            <p className="text-[11px] text-[#7C8FAC]">
              {t(
                "Los totales anteriores corresponden únicamente a los registros listados (los pagos rechazados se muestran en la tabla pero no suman).",
                "The totals above correspond only to the listed records (rejected payments appear in the table but are not added)."
              )}
            </p>

            <div className="bg-white rounded-[10px] border border-[#E5EAEF] overflow-hidden">
              {loadingPaymentsHistory ? (
                <div className="p-8 text-center text-xs text-[#7C8FAC]">
                  {t("Cargando historial de pagos...", "Loading payment history...")}
                </div>
              ) : companyPayments.length === 0 ? (
                <div className="p-10 text-center text-xs text-[#7C8FAC]">
                  {t(
                    "No hay pagos registrados todavía.",
                    "No payments recorded yet."
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F8FAFC] border-b border-[#E5EAEF] text-[11px] font-bold uppercase text-[#5A6A85]">
                        <th className="py-3 px-4">{t("Fecha", "Date")}</th>
                        <th className="py-3 px-4">{t("Factura", "Invoice")}</th>
                        <th className="py-3 px-4">{t("Método", "Method")}</th>
                        <th className="py-3 px-4">{t("Ref. Declarada", "Declared Ref.")}</th>
                        <th className="py-3 px-4 text-right">{t("Importe", "Amount")}</th>
                        <th className="py-3 px-4">{t("Estado", "Status")}</th>
                        <th className="py-3 px-4">
                          {t("Detalle / Comprobante", "Details / Receipt")}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5EAEF] text-xs">
                      {companyPayments.map((pay) => {
                        const pMeta = PAYMENT_STATUS_META[pay.status];
                        return (
                          <tr key={pay.paymentId} className="hover:bg-[#F8FAFC]">
                            <td className="py-3 px-4 text-[#5A6A85] whitespace-nowrap">
                              {formatEpochDateTime(pay.reportedAtMs, isEn)}
                            </td>
                            <td className="py-3 px-4 font-mono font-semibold">
                              {pay.invoiceReference}
                            </td>
                            <td className="py-3 px-4">
                              {pay.method === "card"
                                ? t("Tarjeta (EPay)", "Card (EPay)")
                                : t("Transferencia", "Bank Transfer")}
                            </td>
                            <td className="py-3 px-4 font-mono text-[#5A6A85]">
                              {pay.declaredReference || "—"}
                            </td>
                            <td className="py-3 px-4 text-right font-bold">
                              {formatInvoiceMoney(
                                pay.amount,
                                paymentsTotals?.currency || "USD",
                                paymentsTotals?.currencyDecimals ?? 2
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold border ${pMeta.badgeClass}`}
                              >
                                {isEn ? pMeta.labelEn : pMeta.label}
                              </span>
                            </td>
                            <td className="py-3 px-4 space-y-1">
                              {pay.decisionReason && (
                                <p className="text-[11px] text-[#C62828] font-medium">
                                  {t("Motivo:", "Reason:")} {pay.decisionReason}
                                </p>
                              )}
                              {isUsableReceiptUrl(pay.receiptUrl) ? (
                                <a
                                  href={pay.receiptUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center space-x-1 text-[11px] font-semibold text-[#5D87FF] hover:underline"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>{t("Ver comprobante", "View receipt")}</span>
                                </a>
                              ) : pay.method === "transfer" ? (
                                <span className="text-[11px] text-[#94A3B8]">
                                  {t("Sin comprobante adjunto", "No receipt attached")}
                                </span>
                              ) : (
                                <span className="text-[11px] text-[#94A3B8]">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Modal Detalle de Pagos de una Factura (CF-105.9) */}
      {selectedInvoiceForPayments && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
          <div className="bg-white rounded-[10px] border border-[#E5EAEF] shadow-xl w-full max-w-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5EAEF] flex items-center justify-between bg-[#F8FAFC]">
              <div>
                <h3 className="text-sm font-bold text-[#2A3547]">
                  {t("Pagos de Factura", "Invoice Payments")}
                </h3>
                <p className="text-xs font-mono text-[#5D87FF]">
                  {selectedInvoiceForPayments.reference} ·{" "}
                  {selectedInvoiceForPayments.costCentreName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedInvoiceForPayments(null)}
                className="p-1.5 text-[#7C8FAC] hover:text-[#2A3547] rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 max-h-[70vh] overflow-y-auto space-y-3">
              {loadingInvoicePayments ? (
                <div className="py-8 text-center text-xs text-[#7C8FAC]">
                  {t("Consultando pagos...", "Loading payments...")}
                </div>
              ) : invoicePayments.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#7C8FAC]">
                  {t(
                    "Esta factura no tiene pagos reportados ni aprobados aún.",
                    "This invoice has no reported or approved payments yet."
                  )}
                </div>
              ) : (
                invoicePayments.map((pay) => {
                  const pMeta = PAYMENT_STATUS_META[pay.status];
                  return (
                    <div
                      key={pay.paymentId}
                      className="p-3.5 rounded-[8px] border border-[#E5EAEF] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center space-x-2">
                          <span className="font-bold text-xs text-[#2A3547]">
                            {pay.method === "card"
                              ? t("Pago con Tarjeta", "Card Payment")
                              : t("Transferencia Bancaria", "Bank Transfer")}
                          </span>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${pMeta.badgeClass}`}
                          >
                            {isEn ? pMeta.labelEn : pMeta.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#7C8FAC]">
                          {t("Fecha:", "Date:")}{" "}
                          {formatEpochDateTime(pay.reportedAtMs, isEn)}
                          {pay.declaredReference
                            ? ` · ${t("Ref:", "Ref:")} ${pay.declaredReference}`
                            : ""}
                        </p>
                        {pay.decisionReason && (
                          <p className="text-[11px] text-[#C62828] font-semibold">
                            {t("Motivo rechazo:", "Rejection reason:")} {pay.decisionReason}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center space-x-3 sm:text-right">
                        <span className="text-sm font-extrabold text-[#2A3547]">
                          {formatInvoiceMoney(
                            pay.amount,
                            selectedInvoiceForPayments.currency
                          )}
                        </span>
                        {isUsableReceiptUrl(pay.receiptUrl) && (
                          <a
                            href={pay.receiptUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1 text-[11px] font-semibold border border-[#DFE5EF] rounded text-[#5D87FF] hover:bg-[#ECF2FF] inline-flex items-center space-x-1"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>{t("Comprobante", "Receipt")}</span>
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Tarjeta EPay + 3DS */}
      {SHOW_CARD_PAYMENT_OPTION && (
        <CardPaymentModal
          open={Boolean(cardModalInvoice)}
          invoice={cardModalInvoice}
          onClose={() => setCardModalInvoice(null)}
          onPaid={refreshAll}
          onInspectPayments={(inv) => void openInvoicePayments(inv)}
        />
      )}

      {/* Modal Declarar Transferencia */}
      {SHOW_BANK_TRANSFER_OPTION && (
        <BankTransferModal
          open={Boolean(transferModalInvoice)}
          invoice={transferModalInvoice}
          companyId={company?.id || ""}
          onClose={() => setTransferModalInvoice(null)}
          onReported={refreshAll}
        />
      )}
    </div>
  );
}

export default function FacturasPortalPage() {
  const { t } = useLanguage();
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#F2F6FA] text-sm text-[#5A6A85]">
          {t("Cargando Facturación...", "Loading Billing...")}
        </div>
      }
    >
      <FacturasContent />
    </Suspense>
  );
}
