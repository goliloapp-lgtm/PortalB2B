"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { verifyPasswordResetCode, confirmPasswordReset } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { useLanguage } from "@/context/LanguageContext";
import { formatFriendlyError } from "@/lib/friendlyError";
import toast from "react-hot-toast";
import {
  Lock,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Building2,
} from "lucide-react";

function EstablecerClaveContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const oobCode = searchParams.get("oobCode") || "";
  const { isEn, toggleLang, t } = useLanguage();

  const [email, setEmail] = useState<string>("");
  const [verifying, setVerifying] = useState<boolean>(true);
  const [newPassword, setNewPassword] = useState<string>("");
  const [confirmPassword, setConfirmPassword] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [success, setSuccess] = useState<boolean>(false);

  useEffect(() => {
    if (!oobCode) {
      const msg = t(
        "El enlace de invitación no es válido o está incompleto. Por favor solicita uno nuevo desde la pantalla de inicio de sesión.",
        "The invitation link is invalid or incomplete. Please request a new one from the sign-in screen."
      );
      setError(msg);
      toast.error(msg);
      setVerifying(false);
      return;
    }

    let active = true;
    verifyPasswordResetCode(auth, oobCode)
      .then((resolvedEmail) => {
        if (active) {
          setEmail(resolvedEmail);
          setVerifying(false);
        }
      })
      .catch(() => {
        if (active) {
          const msg = t(
            "Este enlace de activación ya venció o ya fue utilizado anteriormente.",
            "This activation link has expired or has already been used."
          );
          setError(msg);
          toast.error(msg);
          setVerifying(false);
        }
      });

    return () => {
      active = false;
    };
  }, [oobCode, t]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (newPassword.length < 8) {
      const msg = t(
        "La contraseña debe tener al menos 8 caracteres.",
        "The password must be at least 8 characters long."
      );
      setError(msg);
      toast.error(msg);
      return;
    }
    if (newPassword !== confirmPassword) {
      const msg = t(
        "Las contraseñas ingresadas no coinciden.",
        "The passwords entered do not match."
      );
      setError(msg);
      toast.error(msg);
      return;
    }

    setSubmitting(true);
    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
      setSuccess(true);
      toast.success(
        t(
          "¡Contraseña configurada con éxito! Ya puedes iniciar sesión.",
          "Password set successfully! You can now sign in."
        )
      );
      setTimeout(() => {
        router.push("/login");
      }, 2200);
    } catch (err: any) {
      const friendly = formatFriendlyError(
        err,
        t(
          "No fue posible guardar tu nueva contraseña. Por favor intenta nuevamente.",
          "We could not save your new password. Please try again."
        ),
        isEn
      );
      setError(friendly);
      toast.error(friendly);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F19] text-white flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-slate-900/90 border border-slate-800 rounded-2xl p-8 shadow-2xl relative">
        <button
          type="button"
          onClick={toggleLang}
          className="absolute top-4 right-4 px-2.5 py-1 text-[11px] font-bold border border-slate-700 rounded-lg text-slate-300 hover:bg-slate-800 cursor-pointer"
        >
          {isEn ? "EN 🇺🇸 / ES" : "ES 🇸🇻 / EN"}
        </button>

        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#FF6B35] to-[#F7B32B] flex items-center justify-center shadow-lg">
            <Building2 className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">
              {t("Establecer Contraseña Corporativa", "Set Corporate Password")}
            </h1>
            <p className="text-xs text-slate-400">
              {t("Portal de Empresas B2B · Lilo El Salvador", "B2B Corporate Portal · Lilo El Salvador")}
            </p>
          </div>
        </div>

        {verifying ? (
          <div className="py-10 text-center text-slate-400 text-sm">
            {t("Verificando enlace de seguridad...", "Verifying security link...")}
          </div>
        ) : success ? (
          <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-5 text-center space-y-3">
            <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
            <p className="text-sm font-semibold text-emerald-300">
              {t("Contraseña establecida correctamente", "Password set successfully")}
            </p>
            <p className="text-xs text-slate-400">
              {t("Redirigiendo al inicio de sesión corporativo...", "Redirecting to corporate sign-in...")}
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {email && (
              <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl px-4 py-3 text-xs text-slate-300">
                {t("Cuenta corporativa:", "Corporate account:")}{" "}
                <span className="font-semibold text-white">{email}</span>
              </div>
            )}

            {error && (
              <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 flex items-start gap-2.5 text-xs text-red-300">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t("Nueva Contraseña (mín. 8 caracteres)", "New Password (min. 8 characters)")}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={!oobCode || submitting}
                  placeholder="••••••••"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF6B35]"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t("Confirmar Contraseña", "Confirm Password")}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={!oobCode || submitting}
                  placeholder="••••••••"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF6B35]"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={!oobCode || submitting}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-[#FF6B35] to-[#F7B32B] text-white font-semibold text-sm flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-50 transition"
            >
              {submitting
                ? t("Guardando...", "Saving...")
                : t("Activar Contraseña e Ingresar", "Activate Password & Sign In")}
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={() => router.push("/login")}
                className="text-xs text-slate-400 hover:text-white transition"
              >
                {t("Volver a Iniciar Sesión", "Back to Sign In")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default function EstablecerClavePage() {
  const { t } = useLanguage();
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#0B0F19] text-slate-400 flex items-center justify-center text-sm">
          {t("Cargando...", "Loading...")}
        </div>
      }
    >
      <EstablecerClaveContent />
    </Suspense>
  );
}
