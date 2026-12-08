"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Landmark,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import toast from "react-hot-toast";
import {
  B2BInvoiceRow,
  reportBankTransferPaymentCallable,
  storage,
} from "@/lib/firebase";
import { formatFriendlyError } from "@/lib/friendlyError";
import { formatInvoiceMoney, getInvoiceRemainingBalance } from "@/lib/paymentUtils";
import { useLanguage } from "@/context/LanguageContext";

interface BankTransferModalProps {
  open: boolean;
  invoice: B2BInvoiceRow | null;
  companyId: string;
  onClose: () => void;
  onReported: (reference: string) => Promise<void> | void;
}

export default function BankTransferModal({
  open,
  invoice,
  companyId,
  onClose,
  onReported,
}: BankTransferModalProps) {
  const { isEn, t } = useLanguage();
  const [declaredReference, setDeclaredReference] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [proofUrlInput, setProofUrlInput] = useState("");
  const [uploadingProof, setUploadingProof] = useState(false);
  const [storageBlockedHint, setStorageBlockedHint] = useState(false);
  const [confirmStep, setConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open && invoice) {
      const remaining = getInvoiceRemainingBalance(invoice);
      setDeclaredReference("");
      setAmountInput(remaining > 0 ? remaining.toFixed(2) : "");
      setProofUrlInput("");
      setStorageBlockedHint(false);
      setConfirmStep(false);
      setSubmitting(false);
    }
  }, [open, invoice]);

  if (!open || !invoice) return null;

  const remaining = getInvoiceRemainingBalance(invoice);
  const parsedAmount = Number(amountInput);
  const trimmedRef = declaredReference.trim();
  const trimmedProof = proofUrlInput.trim();
  const isProofValid =
    trimmedProof === "" || /^https:\/\/.+/i.test(trimmedProof);
  const isAmountValid =
    Number.isFinite(parsedAmount) && parsedAmount > 0 && parsedAmount <= remaining + 0.001;
  const isPartialDiff =
    isAmountValid && Math.abs(parsedAmount - remaining) > 0.009;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !companyId) return;
    setUploadingProof(true);
    setStorageBlockedHint(false);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const fileRef = storageRef(
        storage,
        `b2b-receipts/${companyId}/${Date.now()}_${safeName}`
      );
      await uploadBytes(fileRef, file);
      const url = await getDownloadURL(fileRef);
      setProofUrlInput(url);
      toast.success(
        t("Comprobante adjuntado correctamente.", "Receipt attached successfully.")
      );
    } catch (err: any) {
      const code = String(err?.code || "").toLowerCase();
      if (code.includes("unauthorized") || code.includes("permission")) {
        setStorageBlockedHint(true);
        toast.error(
          t(
            "La subida directa a Storage requiere permiso de backend. Puedes pegar un enlace HTTPS o declarar sin comprobante.",
            "Direct upload to Storage requires backend permission. You can paste an HTTPS link or submit without a receipt."
          )
        );
      } else {
        toast.error(
          t(
            "No pudimos subir el archivo. Puedes pegar la URL o enviar sin comprobante.",
            "We could not upload the file. You can paste the URL or submit without a receipt."
          )
        );
      }
    } finally {
      setUploadingProof(false);
      e.target.value = "";
    }
  };

  const handleReviewSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedRef || !isAmountValid || !isProofValid || submitting) return;
    if (!confirmStep) {
      setConfirmStep(true);
      return;
    }
    void executeSubmit();
  };

  const executeSubmit = async () => {
    setSubmitting(true);
    try {
      const payload: {
        reference: string;
        declaredReference: string;
        amount: number;
        proofUrl?: string;
      } = {
        reference: invoice.reference,
        declaredReference: trimmedRef,
        amount: Math.round(parsedAmount * 100) / 100,
      };
      if (trimmedProof) {
        payload.proofUrl = trimmedProof;
      }

      await reportBankTransferPaymentCallable(payload);
      toast.success(
        t(
          "Transferencia registrada en revisión. La deuda bajará cuando Lilo la apruebe.",
          "Transfer submitted for review. Debt will decrease once Lilo approves it."
        )
      );
      await onReported(invoice.reference);
      onClose();
    } catch (err: any) {
      setConfirmStep(false);
      toast.error(
        formatFriendlyError(
          err,
          t(
            "No pudimos registrar la declaración de transferencia.",
            "We could not record the bank transfer report."
          ),
          isEn
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
      <div className="bg-white rounded-[10px] border border-[#E5EAEF] shadow-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5EAEF] flex items-center justify-between bg-[#F8FAFC]">
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#E6FFFA] text-[#0D9488] flex items-center justify-center">
              <Landmark className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#2A3547]">
                {t("Reportar Transferencia Bancaria", "Report Bank Transfer")}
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

        <form onSubmit={handleReviewSubmit} className="p-5 space-y-3.5">
          <div className="p-3 rounded-[7px] bg-[#F8FAFC] border border-[#E5EAEF] flex justify-between items-center text-xs">
            <span className="text-[#5A6A85]">
              {t("Saldo pendiente factura:", "Invoice balance due:")}
            </span>
            <strong className="text-[#2A3547] text-sm">
              {formatInvoiceMoney(remaining, invoice.currency)}
            </strong>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#2A3547] mb-1">
              {t(
                "Referencia Bancaria / Número de Comprobante *",
                "Bank Reference / Receipt Number *"
              )}
            </label>
            <input
              type="text"
              placeholder={t("Ej. TRF-889231", "E.g. TRF-889231")}
              value={declaredReference}
              onChange={(e) => {
                setDeclaredReference(e.target.value);
                setConfirmStep(false);
              }}
              disabled={submitting}
              className="w-full px-3 py-2 text-sm border border-[#DFE5EF] rounded-[7px] focus:outline-none focus:border-[#5D87FF]"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#2A3547] mb-1">
              {t("Monto Transferido", "Transferred Amount")} ({invoice.currency}) *
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              max={remaining}
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                setConfirmStep(false);
              }}
              disabled={submitting}
              className="w-full px-3 py-2 text-sm border border-[#DFE5EF] rounded-[7px] focus:outline-none focus:border-[#5D87FF]"
              required
            />
            {isPartialDiff && (
              <p className="text-[11px] text-[#D97706] mt-1 font-medium">
                {t(
                  "Nota: actualmente Lilo aprueba únicamente transferencias por el saldo total",
                  "Note: Lilo currently approves transfers only for the full balance"
                )}{" "}
                ({formatInvoiceMoney(remaining, invoice.currency)}).
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-[#2A3547]">
                {t(
                  "Comprobante (Opcional · URL HTTPS)",
                  "Receipt (Optional · HTTPS URL)"
                )}
              </label>
              <label className="text-[11px] font-semibold text-[#5D87FF] hover:underline flex items-center space-x-1 cursor-pointer">
                <Upload className="w-3 h-3" />
                <span>
                  {uploadingProof
                    ? t("Subiendo...", "Uploading...")
                    : t("Subir archivo", "Upload file")}
                </span>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  className="hidden"
                  disabled={uploadingProof || submitting}
                  onChange={handleFileChange}
                />
              </label>
            </div>
            <input
              type="url"
              placeholder={t(
                "https://... (dejar vacío si envías sin comprobante)",
                "https://... (leave blank if submitting without a receipt)"
              )}
              value={proofUrlInput}
              onChange={(e) => {
                setProofUrlInput(e.target.value);
                setConfirmStep(false);
              }}
              disabled={submitting}
              className="w-full px-3 py-2 text-xs border border-[#DFE5EF] rounded-[7px] focus:outline-none focus:border-[#5D87FF]"
            />
            {!isProofValid && (
              <p className="text-[11px] text-[#C62828] mt-1">
                {t(
                  "Si ingresas un enlace debe iniciar con https://",
                  "If you enter a link, it must start with https://"
                )}
              </p>
            )}
            {storageBlockedHint && (
              <p className="text-[11px] text-[#D97706] mt-1">
                {t(
                  "Storage aún sin regla B2B: puedes pegar enlace HTTPS del comprobante o enviar sin archivo (se registrará sin comprobante adjunto).",
                  "Storage does not yet have a B2B rule: you can paste an HTTPS receipt link or submit without a file (it will be recorded with no receipt attached)."
                )}
              </p>
            )}
          </div>

          <div className="p-2.5 rounded-[7px] bg-[#ECF2FF] border border-[#D8E5FF] text-[11px] text-[#2A3547] flex items-start space-x-2">
            <AlertCircle className="w-4 h-4 text-[#5D87FF] shrink-0 mt-0.5" />
            <span>
              {isEn ? (
                <>
                  Upon submission, the payment remains <strong>Under review</strong>.
                  The invoice debt will not decrease until a Lilo administrator
                  validates the transfer.
                </>
              ) : (
                <>
                  Al enviar, el pago queda <strong>En revisión</strong>. La deuda de la
                  factura no disminuirá hasta que un administrador de Lilo valide la
                  transferencia.
                </>
              )}
            </span>
          </div>

          {confirmStep && (
            <div className="p-3 rounded-[7px] bg-[#FEF5E5] border border-[#FDE68A] text-xs text-[#92400E]">
              {isEn ? (
                <>
                  <strong>Confirm before submitting:</strong> you will report{" "}
                  <strong>{formatInvoiceMoney(parsedAmount, invoice.currency)}</strong>{" "}
                  with reference <strong className="font-mono">{trimmedRef}</strong> for{" "}
                  <strong className="font-mono">{invoice.reference}</strong>.
                </>
              ) : (
                <>
                  <strong>Confirma antes de enviar:</strong> declararás{" "}
                  <strong>{formatInvoiceMoney(parsedAmount, invoice.currency)}</strong>{" "}
                  con referencia <strong className="font-mono">{trimmedRef}</strong>{" "}
                  para <strong className="font-mono">{invoice.reference}</strong>.
                </>
              )}
            </div>
          )}

          <div className="pt-2 flex justify-end space-x-2">
            <button
              type="button"
              disabled={submitting}
              onClick={confirmStep ? () => setConfirmStep(false) : onClose}
              className="px-3.5 py-2 text-xs font-semibold text-[#5A6A85] border border-[#DFE5EF] rounded-[7px] hover:bg-slate-50 cursor-pointer"
            >
              {confirmStep
                ? t("Editar datos", "Edit details")
                : t("Cancelar", "Cancel")}
            </button>
            <button
              type="submit"
              disabled={!trimmedRef || !isAmountValid || !isProofValid || submitting || uploadingProof}
              className="px-4 py-2 text-xs font-bold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-[7px] disabled:opacity-50 flex items-center space-x-1.5 cursor-pointer"
            >
              {submitting ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>{t("Enviando...", "Submitting...")}</span>
                </>
              ) : confirmStep ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t("Confirmar Declaración", "Confirm Report")}</span>
                </>
              ) : (
                <span>{t("Revisar y Enviar", "Review and Submit")}</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
