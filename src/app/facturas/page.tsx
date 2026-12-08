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
        "No pudimos cargar las facturas de tu empresa."
      );
      setInvoicesError(msg);
    } finally {
      setLoadingInvoices(false);
    }
  }, [user, isCompanyAdmin]);

  const loadPaymentsHistory = useCallback(async () => {
    if (!user || !isCompanyAdmin) return;
    setLoadingPaymentsHistory(true);
    try {
      const res = await listCompanyPaymentsCallable({ limit: 100 });
      setCompanyPayments(res.data.payments || []);
      setPaymentsTotals(res.data.totals || null);
    } catch (err: any) {
      toast.error(
        formatFriendlyError(err, "No pudimos cargar el historial de pagos.")
      );
    } finally {
      setLoadingPaymentsHistory(false);
    }
  }, [user, isCompanyAdmin]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (!isCompanyAdmin) {
      setLoadingInvoices(false);
      return;
    }
    void loadInvoices();
    void loadPaymentsHistory();
  }, [authLoading, user, isCompanyAdmin, router, loadInvoices, loadPaymentsHistory]);

  useEffect(() => {
    if (paidRefParam && isCompanyAdmin && user) {
      toast(
        `Verificando el estado actualizado de la factura ${paidRefParam}...`,
        { icon: "🔄" }
      );
      void loadInvoices();
      void loadPaymentsHistory();
    }
  }, [paidRefParam, isCompanyAdmin, user, loadInvoices, loadPaymentsHistory]);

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
        formatFriendlyError(err, "No pudimos consultar los pagos de esta factura.")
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
          "Enlace de pago abierto. Al completar el pago, actualiza esta vista para confirmar."
        );
      }
    } catch (err: any) {
      toast.error(
        formatFriendlyError(err, "No pudimos obtener el link de pago de la factura.")
      );
    } finally {
      setCreatingLinkRef(null);
    }
  };

  const handleCopyReference = async (reference: string) => {
    try {
      await navigator.clipboard.writeText(reference);
      toast.success(`Referencia ${reference} copiada.`);
    } catch {
      toast.error("No pudimos copiar al portapapeles.");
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
        Cargando Portal B2B...
      </div>
    );
  }

  if (!user) return null;

  if (!isCompanyAdmin) {
    return (
      <div className="min-h-screen bg-[#F2F6FA] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-[10px] border border-[#E5EAEF] p-7 text-center space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-full bg-[#FDEDE8] text-[#C62828] flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-[#2A3547]">
            Sección exclusiva para Administrador
          </h1>
          <p className="text-xs text-[#5A6A85] leading-relaxed">
            La consulta de facturas, deuda y pagos corporativos está habilitada
            únicamente para usuarios con rol <strong>Administrador de Empresa</strong>{" "}
            (<code className="text-[11px]">company_admin</code>).
          </p>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="px-4 py-2 bg-[#5D87FF] text-white text-xs font-bold rounded-[7px] hover:bg-[#4570EA] cursor-pointer"
          >
            Volver al Portal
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
              title="Volver al inicio"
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
                Facturas y Pagos Corporativos
              </h1>
              <p className="text-[11px] text-[#7C8FAC]">
                {company?.tradeName || "Empresa B2B"} · El Salvador (USD)
              </p>
            </div>
          </div>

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
            <span>Actualizar</span>
          </button>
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
                  Deuda Total Pendiente
                </span>
                <p className="text-2xl font-extrabold text-[#2A3547] mt-1">
                  {formatInvoiceMoney(outstanding.total, currency, decimals)}
                </p>
                <span className="text-xs text-[#7C8FAC]">
                  Ya descuenta pagos aprobados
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
                  Saldo Vencido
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
                  {outstanding.overdueCount === 1 ? "factura vencida" : "facturas vencidas"}
                </span>
              </div>

              <div className="bg-white rounded-[10px] border border-[#E5EAEF] p-5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#5A6A85]">
                  Pendiente en Plazo
                </span>
                <p className="text-2xl font-extrabold text-[#5D87FF] mt-1">
                  {formatInvoiceMoney(outstanding.pendingTotal, currency, decimals)}
                </p>
                <span className="text-xs text-[#7C8FAC]">
                  {outstanding.pendingCount}{" "}
                  {outstanding.pendingCount === 1 ? "factura vigente" : "facturas vigentes"}
                </span>
              </div>

              <div className="bg-white rounded-[10px] border border-[#E5EAEF] p-5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#5A6A85]">
                  Facturas Emitidas Listadas
                </span>
                <p className="text-2xl font-extrabold text-[#2A3547] mt-1">
                  {outstanding.invoiceCount}
                </p>
                <span className="text-xs text-[#7C8FAC]">
                  Una factura por centro de costo/período
                </span>
              </div>
            </>
          )}
        </div>

        {/* Nota de contrato S16 */}
        <div className="px-4 py-2.5 rounded-[8px] bg-[#ECF2FF] border border-[#D8E5FF] text-xs text-[#2A3547] flex items-center justify-between flex-wrap gap-2">
          <span>
            <strong>Nota contable:</strong> Pagar una factura salda tu deuda
            corporativa; el presupuesto de cada Centro de Costo se reinicia al cierre
            del período.
          </span>
          {outstanding && outstanding.overdueTotal > 0 && (
            <span className="font-bold text-[#C62828] flex items-center space-x-1">
              <AlertTriangle className="w-4 h-4" />
              <span>
                Tienes saldo vencido por{" "}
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
            <span>Facturas ({invoices.length})</span>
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
            <span>Historial de Pagos ({companyPayments.length})</span>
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
                  Reintentar
                </button>
              </div>
            ) : loadingInvoices ? (
              <div className="p-8 text-center text-xs text-[#7C8FAC]">
                Cargando facturas emitidas...
              </div>
            ) : invoices.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <FileText className="w-8 h-8 text-[#94A3B8] mx-auto" />
                <p className="text-sm font-semibold text-[#2A3547]">
                  Aún no hay facturas emitidas para tu empresa
                </p>
                <p className="text-xs text-[#7C8FAC]">
                  Las facturas se generan automáticamente al cerrar cada período por
                  centro de costo.
                </p>
              </div>
            ) : (
              <div>
                {invoices.length >= 100 && (
                  <div className="px-4 py-2.5 bg-[#ECF2FF] border-b border-[#D8E5FF] text-xs text-[#2A3547]">
                    Mostrando hasta las 100 facturas más recientes y vencidas primero
                    (límite actual de consulta).
                  </div>
                )}
                <div className="px-4 py-3 border-b border-[#E5EAEF] flex items-center gap-2 flex-wrap bg-[#F8FAFC]">
                  {(
                    [
                      { key: "all", label: `Todas (${invoiceCounts.all})` },
                      { key: "open", label: `Por pagar (${invoiceCounts.open})` },
                      { key: "overdue", label: `Vencidas (${invoiceCounts.overdue})` },
                      { key: "paid", label: `Pagadas (${invoiceCounts.paid})` },
                      { key: "anulled", label: `Anuladas (${invoiceCounts.anulled})` },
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
                    No hay facturas en el estado seleccionado.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-[#F8FAFC] border-b border-[#E5EAEF] text-[11px] font-bold uppercase text-[#5A6A85]">
                          <th className="py-3 px-4">Referencia</th>
                          <th className="py-3 px-4">Centro de Costo</th>
                          <th className="py-3 px-4">Período</th>
                          <th className="py-3 px-4">Vencimiento</th>
                          <th className="py-3 px-4 text-right">Total</th>
                          <th className="py-3 px-4 text-right">Pagado</th>
                          <th className="py-3 px-4 text-right">Saldo</th>
                          <th className="py-3 px-4">Estado</th>
                          <th className="py-3 px-4 text-right">Acciones</th>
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
                                title="Copiar referencia"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                          <td className="py-3 px-4 font-medium">{inv.costCentreName}</td>
                          <td className="py-3 px-4 text-[#5A6A85] whitespace-nowrap">
                            {formatEpochDate(inv.periodStart)} –{" "}
                            {formatEpochDate(inv.periodEnd)}
                          </td>
                          <td className="py-3 px-4 text-[#5A6A85] whitespace-nowrap">
                            {formatEpochDate(inv.dueAtMs)}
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
                              {meta.label}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center justify-end space-x-1.5 flex-wrap gap-y-1">
                              <button
                                type="button"
                                onClick={() => void openInvoicePayments(inv)}
                                className="px-2.5 py-1 text-[11px] font-semibold border border-[#DFE5EF] rounded-[6px] text-[#5A6A85] hover:bg-slate-100 cursor-pointer"
                              >
                                Ver pagos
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
                                        ? "Abriendo..."
                                        : "Pagar Link"}
                                    </span>
                                  </button>
                                  {SHOW_CARD_PAYMENT_OPTION && (
                                    <button
                                      type="button"
                                      onClick={() => setCardModalInvoice(inv)}
                                      className="px-2.5 py-1 text-[11px] font-bold rounded-[6px] bg-[#ECF2FF] hover:bg-[#D8E5FF] text-[#4570EA] flex items-center space-x-1 cursor-pointer"
                                    >
                                      <CreditCard className="w-3 h-3" />
                                      <span>Tarjeta</span>
                                    </button>
                                  )}
                                  {SHOW_BANK_TRANSFER_OPTION && (
                                    <button
                                      type="button"
                                      onClick={() => setTransferModalInvoice(inv)}
                                      className="px-2.5 py-1 text-[11px] font-bold rounded-[6px] bg-[#E6FFFA] hover:bg-[#CCFBF1] text-[#0D9488] flex items-center space-x-1 cursor-pointer"
                                    >
                                      <Landmark className="w-3 h-3" />
                                      <span>Transferencia</span>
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
                      Total Pagado Aprobado (listado)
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
                        Transferencias En Revisión (listado)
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
              Los totales anteriores corresponden únicamente a los registros listados
              (los pagos rechazados se muestran en la tabla pero no suman).
            </p>

            <div className="bg-white rounded-[10px] border border-[#E5EAEF] overflow-hidden">
              {loadingPaymentsHistory ? (
                <div className="p-8 text-center text-xs text-[#7C8FAC]">
                  Cargando historial de pagos...
                </div>
              ) : companyPayments.length === 0 ? (
                <div className="p-10 text-center text-xs text-[#7C8FAC]">
                  No hay pagos registrados todavía.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F8FAFC] border-b border-[#E5EAEF] text-[11px] font-bold uppercase text-[#5A6A85]">
                        <th className="py-3 px-4">Fecha</th>
                        <th className="py-3 px-4">Factura</th>
                        <th className="py-3 px-4">Método</th>
                        <th className="py-3 px-4">Ref. Declarada</th>
                        <th className="py-3 px-4 text-right">Importe</th>
                        <th className="py-3 px-4">Estado</th>
                        <th className="py-3 px-4">Detalle / Comprobante</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5EAEF] text-xs">
                      {companyPayments.map((pay) => {
                        const pMeta = PAYMENT_STATUS_META[pay.status];
                        return (
                          <tr key={pay.paymentId} className="hover:bg-[#F8FAFC]">
                            <td className="py-3 px-4 text-[#5A6A85] whitespace-nowrap">
                              {formatEpochDateTime(pay.reportedAtMs)}
                            </td>
                            <td className="py-3 px-4 font-mono font-semibold">
                              {pay.invoiceReference}
                            </td>
                            <td className="py-3 px-4">
                              {pay.method === "card" ? "Tarjeta (EPay)" : "Transferencia"}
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
                                {pMeta.label}
                              </span>
                            </td>
                            <td className="py-3 px-4 space-y-1">
                              {pay.decisionReason && (
                                <p className="text-[11px] text-[#C62828] font-medium">
                                  Motivo: {pay.decisionReason}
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
                                  <span>Ver comprobante</span>
                                </a>
                              ) : pay.method === "transfer" ? (
                                <span className="text-[11px] text-[#94A3B8]">
                                  Sin comprobante adjunto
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
                  Pagos de Factura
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
                  Consultando pagos...
                </div>
              ) : invoicePayments.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#7C8FAC]">
                  Esta factura no tiene pagos reportados ni aprobados aún.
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
                              ? "Pago con Tarjeta"
                              : "Transferencia Bancaria"}
                          </span>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${pMeta.badgeClass}`}
                          >
                            {pMeta.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#7C8FAC]">
                          Fecha: {formatEpochDateTime(pay.reportedAtMs)}
                          {pay.declaredReference
                            ? ` · Ref: ${pay.declaredReference}`
                            : ""}
                        </p>
                        {pay.decisionReason && (
                          <p className="text-[11px] text-[#C62828] font-semibold">
                            Motivo rechazo: {pay.decisionReason}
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
                            <span>Comprobante</span>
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
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#F2F6FA] text-sm text-[#5A6A85]">
          Cargando Facturación...
        </div>
      }
    >
      <FacturasContent />
    </Suspense>
  );
}
