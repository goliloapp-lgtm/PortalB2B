"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  B2BInvoiceRow,
  continueInvoiceCardPaymentCallable,
  payInvoiceWithCardCallable,
} from "@/lib/firebase";
import { formatFriendlyError } from "@/lib/friendlyError";
import { formatInvoiceMoney, getInvoiceRemainingBalance } from "@/lib/paymentUtils";
import { useLanguage } from "@/context/LanguageContext";

interface CardPaymentModalProps {
  open: boolean;
  invoice: B2BInvoiceRow | null;
  onClose: () => void;
  onPaid: (reference: string) => Promise<void> | void;
  onInspectPayments: (invoice: B2BInvoiceRow) => void;
}

type ModalPhase =
  | "form"
  | "challenge_3ds"
  | "failed"
  | "network_uncertain"
  | "reconciliation_required";

interface ChallengeState {
  url: string;
  attemptId: string;
  authenticationId: string;
  expiresAtMs: number;
}

const ATTEMPT_TTL_MS = 15 * 60 * 1000;

export default function CardPaymentModal({
  open,
  invoice,
  onClose,
  onPaid,
  onInspectPayments,
}: CardPaymentModalProps) {
  const { isEn, t } = useLanguage();
  const [cardNumber, setCardNumber] = useState("");
  const [cardHolder, setCardHolder] = useState("");
  const [expirationMonth, setExpirationMonth] = useState("");
  const [expirationYear, setExpirationYear] = useState("");
  const [cvv, setCvv] = useState("");

  const [phase, setPhase] = useState<ModalPhase>("form");
  const [submitting, setSubmitting] = useState(false);
  const [challenge, setChallenge] = useState<ChallengeState | null>(null);
  const [challengeOpened, setChallengeOpened] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(900);
  const [failureReason, setFailureReason] = useState<string>("");
  const [networkErrorMsg, setNetworkErrorMsg] = useState<string>("");

  const wipeSensitiveFields = () => {
    setCardNumber("");
    setCardHolder("");
    setExpirationMonth("");
    setExpirationYear("");
    setCvv("");
  };

  useEffect(() => {
    if (!open) {
      wipeSensitiveFields();
      setPhase("form");
      setSubmitting(false);
      setChallenge(null);
      setChallengeOpened(false);
      setFailureReason("");
      setNetworkErrorMsg("");
    }
    return () => {
      wipeSensitiveFields();
    };
  }, [open]);

  useEffect(() => {
    if (phase !== "challenge_3ds" || !challenge) return;
    const updateTick = () => {
      const secs = Math.max(0, Math.floor((challenge.expiresAtMs - Date.now()) / 1000));
      setRemainingSeconds(secs);
    };
    updateTick();
    const timer = setInterval(updateTick, 1000);
    return () => clearInterval(timer);
  }, [phase, challenge]);

  if (!open || !invoice) return null;

  const remainingAmount = getInvoiceRemainingBalance(invoice);
  const cleanDigits = cardNumber.replace(/\D/g, "");
  const cleanMonth = expirationMonth.replace(/\D/g, "").padStart(2, "0");
  const cleanYear = expirationYear.replace(/\D/g, "");
  const cleanCvv = cvv.replace(/\D/g, "");

  const isFormValid =
    cleanDigits.length >= 13 &&
    cleanDigits.length <= 19 &&
    cardHolder.trim().length >= 3 &&
    /^(0[1-9]|1[0-2])$/.test(cleanMonth) &&
    /^\d{4}$/.test(cleanYear) &&
    cleanCvv.length >= 3 &&
    cleanCvv.length <= 4;

  const handleSubmitCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFormValid || submitting) return;

    const numberToSend = cleanDigits;
    const holderToSend = cardHolder.trim();
    const monthToSend = cleanMonth;
    const yearToSend = cleanYear;
    const cvvToSend = cleanCvv;

    setSubmitting(true);
    setFailureReason("");
    setNetworkErrorMsg("");

    try {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "https://portal.liloapp.com";
      const res = await payInvoiceWithCardCallable({
        reference: invoice.reference,
        card: {
          number: numberToSend,
          cardHolder: holderToSend,
          expirationMonth: monthToSend,
          expirationYear: yearToSend,
          cvv: cvvToSend,
        },
        successUrl: `${origin}/facturas?paidRef=${encodeURIComponent(invoice.reference)}`,
        cancelUrl: `${origin}/facturas`,
      });

      wipeSensitiveFields();
      const outcome = res.data;

      if (outcome.status === "paid") {
        toast.success(
          t(
            `Pago aprobado para la factura ${invoice.reference}.`,
            `Payment approved for invoice ${invoice.reference}.`
          )
        );
        await onPaid(invoice.reference);
        onClose();
        return;
      }

      if (outcome.status === "authentication_required") {
        setChallenge({
          url: outcome.url,
          attemptId: outcome.attemptId,
          authenticationId: outcome.authenticationId,
          expiresAtMs: Date.now() + ATTEMPT_TTL_MS,
        });
        setChallengeOpened(false);
        setPhase("challenge_3ds");
        return;
      }

      if (outcome.status === "failed") {
        setFailureReason(
          outcome.reason ||
            t(
              "El emisor rechazó la transacción.",
              "The issuer declined the transaction."
            )
        );
        setPhase("failed");
        return;
      }
    } catch (err: any) {
      wipeSensitiveFields();
      const code = String(err?.code || "").toLowerCase();
      if (code.includes("internal")) {
        setPhase("reconciliation_required");
        return;
      }
      if (
        code.includes("unavailable") ||
        code.includes("deadline-exceeded") ||
        String(err?.message || "").toLowerCase().includes("fetch")
      ) {
        setNetworkErrorMsg(
          formatFriendlyError(
            err,
            t(
              "Se perdió la conexión al procesar el cobro. Verifica el estado antes de reintentar.",
              "Connection was lost while processing the charge. Check the payment status before retrying."
            ),
            isEn
          )
        );
        setPhase("network_uncertain");
        return;
      }
      toast.error(
        formatFriendlyError(
          err,
          t(
            "No pudimos procesar el pago con tarjeta.",
            "We could not process the card payment."
          ),
          isEn
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpen3dsUrl = () => {
    if (!challenge?.url) return;
    window.open(challenge.url, "_blank", "noopener,noreferrer");
    setChallengeOpened(true);
  };

  const handleContinue3ds = async () => {
    if (!challenge || submitting) return;
    setSubmitting(true);
    setFailureReason("");

    try {
      const res = await continueInvoiceCardPaymentCallable({
        attemptId: challenge.attemptId,
        authenticationId: challenge.authenticationId,
      });

      const outcome = res.data;
      if (outcome.status === "paid") {
        toast.success(
          t(
            `Pago 3DS confirmado para ${invoice.reference}.`,
            `3DS payment confirmed for ${invoice.reference}.`
          )
        );
        await onPaid(invoice.reference);
        onClose();
        return;
      }

      if (outcome.status === "authentication_required") {
        setChallenge({
          url: outcome.url,
          attemptId: outcome.attemptId,
          authenticationId: outcome.authenticationId,
          expiresAtMs: challenge.expiresAtMs,
        });
        setChallengeOpened(false);
        toast(
          t(
            "El emisor solicitó una verificación 3DS adicional.",
            "The issuer requested an additional 3DS verification."
          )
        );
        return;
      }

      if (outcome.status === "failed") {
        setFailureReason(
          outcome.reason ||
            t(
              "La autenticación 3DS o el cobro fue rechazado.",
              "3DS authentication or the charge was declined."
            )
        );
        setPhase("failed");
      }
    } catch (err: any) {
      const code = String(err?.code || "").toLowerCase();
      if (code.includes("internal")) {
        setPhase("reconciliation_required");
        return;
      }
      if (
        code.includes("unavailable") ||
        code.includes("deadline-exceeded") ||
        String(err?.message || "").toLowerCase().includes("fetch")
      ) {
        setNetworkErrorMsg(
          formatFriendlyError(
            err,
            t(
              "Se perdió la conexión confirmando 3DS. Revisa los pagos de la factura antes de reintentar.",
              "Connection was lost while confirming 3DS. Check the invoice payments before retrying."
            ),
            isEn
          )
        );
        setPhase("network_uncertain");
        return;
      }
      toast.error(
        formatFriendlyError(
          err,
          t(
            "No se pudo completar el cobro 3DS.",
            "Could not complete the 3DS charge."
          ),
          isEn
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  const formatCountdown = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
      <div className="bg-white rounded-[10px] border border-[#E5EAEF] shadow-xl w-full max-w-md overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E5EAEF] flex items-center justify-between bg-[#F8FAFC]">
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#ECF2FF] text-[#5D87FF] flex items-center justify-center">
              <CreditCard className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#2A3547]">
                {t("Pagar Factura con Tarjeta", "Pay Invoice by Card")}
              </h3>
              <p className="text-[11px] text-[#7C8FAC] font-mono">
                {invoice.reference}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="p-1.5 text-[#7C8FAC] hover:text-[#2A3547] rounded-lg hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Amount summary */}
        <div className="px-5 py-3 bg-[#ECF2FF]/50 border-b border-[#D8E5FF] flex items-center justify-between">
          <div>
            <span className="text-[11px] text-[#5A6A85] block">
              {invoice.costCentreName}
            </span>
            <span className="text-xs font-semibold text-[#2A3547]">
              {t("Saldo a cobrar (monto exacto)", "Balance due (exact amount)")}
            </span>
          </div>
          <span className="text-lg font-extrabold text-[#5D87FF]">
            {formatInvoiceMoney(remainingAmount, invoice.currency)}
          </span>
        </div>

        <div className="p-5">
          {phase === "form" && (
            <form onSubmit={handleSubmitCard} className="space-y-3.5" autoComplete="off">
              <div>
                <label className="block text-xs font-semibold text-[#2A3547] mb-1">
                  {t("Número de Tarjeta *", "Card Number *")}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-number"
                  placeholder="0000 0000 0000 0000"
                  maxLength={23}
                  value={cardNumber}
                  onChange={(e) => setCardNumber(e.target.value)}
                  disabled={submitting}
                  className="w-full px-3 py-2 text-sm border border-[#DFE5EF] rounded-[7px] focus:outline-none focus:border-[#5D87FF]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#2A3547] mb-1">
                  {t("Titular de la Tarjeta *", "Cardholder Name *")}
                </label>
                <input
                  type="text"
                  autoComplete="cc-name"
                  placeholder={t(
                    "NOMBRE COMO APARECE EN TARJETA",
                    "NAME AS SHOWN ON CARD"
                  )}
                  value={cardHolder}
                  onChange={(e) => setCardHolder(e.target.value)}
                  disabled={submitting}
                  className="w-full px-3 py-2 text-sm border border-[#DFE5EF] rounded-[7px] focus:outline-none focus:border-[#5D87FF]"
                  required
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-[#2A3547] mb-1">
                    {t("Mes (MM) *", "Month (MM) *")}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="cc-exp-month"
                    placeholder="12"
                    maxLength={2}
                    value={expirationMonth}
                    onChange={(e) =>
                      setExpirationMonth(e.target.value.replace(/\D/g, "").slice(0, 2))
                    }
                    disabled={submitting}
                    className="w-full px-3 py-2 text-sm border border-[#DFE5EF] rounded-[7px] focus:outline-none focus:border-[#5D87FF]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2A3547] mb-1">
                    {t("Año (AAAA) *", "Year (YYYY) *")}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="cc-exp-year"
                    placeholder="2030"
                    maxLength={4}
                    value={expirationYear}
                    onChange={(e) =>
                      setExpirationYear(e.target.value.replace(/\D/g, "").slice(0, 4))
                    }
                    disabled={submitting}
                    className="w-full px-3 py-2 text-sm border border-[#DFE5EF] rounded-[7px] focus:outline-none focus:border-[#5D87FF]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2A3547] mb-1">
                    CVV *
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="cc-csc"
                    placeholder="•••"
                    maxLength={4}
                    value={cvv}
                    onChange={(e) => setCvv(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    disabled={submitting}
                    className="w-full px-3 py-2 text-sm border border-[#DFE5EF] rounded-[7px] focus:outline-none focus:border-[#5D87FF]"
                    required
                  />
                </div>
              </div>

              <div className="flex items-start space-x-2 bg-[#F8FAFC] border border-[#E5EAEF] rounded-[7px] p-2.5 text-[11px] text-[#5A6A85]">
                <Lock className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" />
                <span>
                  {t(
                    "Tokenización de un solo uso vía EPay n1co. Lilo no almacena ni registra el número de tarjeta ni el CVV en tu navegador.",
                    "Single-use tokenization via EPay n1co. Lilo does not store or record your card number or CVV in your browser."
                  )}
                </span>
              </div>

              <div className="pt-2 flex justify-end space-x-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="px-3.5 py-2 text-xs font-semibold text-[#5A6A85] border border-[#DFE5EF] rounded-[7px] hover:bg-slate-50 cursor-pointer"
                >
                  {t("Cancelar", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={!isFormValid || submitting}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#5D87FF] hover:bg-[#4570EA] rounded-[7px] disabled:opacity-50 flex items-center space-x-1.5 cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>{t("Procesando cobro...", "Processing payment...")}</span>
                    </>
                  ) : (
                    <span>
                      {t("Pagar", "Pay")}{" "}
                      {formatInvoiceMoney(remainingAmount, invoice.currency)}
                    </span>
                  )}
                </button>
              </div>
            </form>
          )}

          {phase === "challenge_3ds" && challenge && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-[8px] bg-[#FEF5E5] border border-[#FDE68A] text-xs text-[#92400E] space-y-1.5">
                <div className="font-bold flex items-center space-x-1.5">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>
                    {t(
                      "Verificación 3D Secure requerida",
                      "3D Secure Verification Required"
                    )}
                  </span>
                </div>
                <p>
                  {isEn ? (
                    <>
                      Your bank requires validating this transaction on the
                      issuer&apos;s page. You have{" "}
                      <strong className="font-mono">
                        {formatCountdown(remainingSeconds)}
                      </strong>{" "}
                      before this attempt expires.
                    </>
                  ) : (
                    <>
                      Tu banco requiere validar esta operación en la página del emisor.
                      Tienes{" "}
                      <strong className="font-mono">
                        {formatCountdown(remainingSeconds)}
                      </strong>{" "}
                      antes de que expire este intento.
                    </>
                  )}
                </p>
              </div>

              <button
                type="button"
                onClick={handleOpen3dsUrl}
                className="w-full py-2.5 px-4 rounded-[7px] border-2 border-[#5D87FF] text-[#5D87FF] font-bold text-xs flex items-center justify-center space-x-2 hover:bg-[#ECF2FF] cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                <span>
                  {challengeOpened
                    ? t("Volver a abrir verificación 3DS", "Reopen 3DS verification")
                    : t(
                        "1. Abrir verificación del banco (3DS)",
                        "1. Open bank verification (3DS)"
                      )}
                </span>
              </button>

              <button
                type="button"
                disabled={submitting || remainingSeconds === 0}
                onClick={handleContinue3ds}
                className="w-full py-2.5 px-4 rounded-[7px] bg-[#13DEB9] hover:bg-[#0FB99A] text-white font-bold text-xs flex items-center justify-center space-x-2 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>
                      {t(
                        "Confirmando cobro con el banco...",
                        "Confirming charge with the bank..."
                      )}
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {t(
                        "2. Ya completé la verificación → Confirmar cobro",
                        "2. I completed verification → Confirm payment"
                      )}
                    </span>
                  </>
                )}
              </button>

              {remainingSeconds === 0 && (
                <p className="text-[11px] text-[#C62828] font-semibold text-center">
                  {t(
                    "El intento de 3DS expiró (15 min). Cierra e inicia un nuevo cobro.",
                    "The 3DS attempt expired (15 min). Close and start a new payment."
                  )}
                </p>
              )}
            </div>
          )}

          {phase === "failed" && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-[8px] bg-[#FDEDE8] border border-[#FECDCA] text-xs text-[#B42318] space-y-1">
                <div className="font-bold flex items-center space-x-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {t(
                      "Cobro rechazado por el proveedor",
                      "Charge declined by provider"
                    )}
                  </span>
                </div>
                <p className="font-mono text-[11px] break-words">{failureReason}</p>
              </div>
              <div className="flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 text-xs font-semibold text-[#5A6A85] border border-[#DFE5EF] rounded-[7px] cursor-pointer"
                >
                  {t("Cerrar", "Close")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFailureReason("");
                    setChallenge(null);
                    setPhase("form");
                  }}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#5D87FF] rounded-[7px] cursor-pointer"
                >
                  {t("Intentar con otra tarjeta", "Try another card")}
                </button>
              </div>
            </div>
          )}

          {phase === "network_uncertain" && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-[8px] bg-[#FEF5E5] border border-[#FDE68A] text-xs text-[#92400E] space-y-1.5">
                <div className="font-bold flex items-center space-x-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {t(
                      "Conexión interrumpida durante el cobro",
                      "Connection interrupted during payment"
                    )}
                  </span>
                </div>
                <p>{networkErrorMsg}</p>
                <p className="font-semibold">
                  {t(
                    "Para evitar un doble cargo, verifica primero si el pago quedó registrado en la factura antes de volver a pagar.",
                    "To avoid a double charge, first check whether the payment was recorded on the invoice before paying again."
                  )}
                </p>
              </div>
              <div className="flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 text-xs font-semibold text-[#5A6A85] border border-[#DFE5EF] rounded-[7px] cursor-pointer"
                >
                  {t("Cerrar", "Close")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = invoice;
                    onClose();
                    onInspectPayments(target);
                  }}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#5D87FF] rounded-[7px] cursor-pointer"
                >
                  {t(
                    "Consultar pagos de esta factura",
                    "Check payments for this invoice"
                  )}
                </button>
              </div>
            </div>
          )}

          {phase === "reconciliation_required" && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-[8px] bg-[#FDEDE8] border border-[#FECDCA] text-xs text-[#B42318] space-y-1.5">
                <div className="font-bold flex items-center space-x-1.5">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>
                    {t(
                      "Requiere conciliación manual",
                      "Manual reconciliation required"
                    )}
                  </span>
                </div>
                <p>
                  {isEn ? (
                    <>
                      The provider confirmed the charge, but the system could not update
                      the balance of invoice <strong>{invoice.reference}</strong>.
                    </>
                  ) : (
                    <>
                      El proveedor confirmó el cargo pero el sistema no pudo actualizar
                      el saldo de la factura <strong>{invoice.reference}</strong>.
                    </>
                  )}
                </p>
                <p className="font-bold">
                  {t(
                    "Por seguridad, NO vuelvas a enviar la tarjeta. Contacta a soporte de Lilo indicando la referencia de factura.",
                    "For safety, DO NOT submit the card again. Contact Lilo support providing the invoice reference."
                  )}
                </p>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#2A3547] rounded-[7px] cursor-pointer"
                >
                  {t("Entendido", "Understood")}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
