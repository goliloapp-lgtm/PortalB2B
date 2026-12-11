"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { sendPasswordResetEmail } from "firebase/auth";
import {
  auth,
  requestPasswordResetCodeCallable,
  verifyPasswordResetCodeAndUpdatePasswordCallable,
} from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { formatFriendlyError } from "@/lib/friendlyError";
import {
  Lock,
  Mail,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  CheckCircle2,
} from "lucide-react";
import toast from "react-hot-toast";


export default function LoginPage() {
  const router = useRouter();
  const { signIn } = useAuth();
  const { isEn, toggleLang, t } = useLanguage();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  // Estado para recuperación de contraseña ("¿Olvidaste tu contraseña?")
  const [forgotMode, setForgotMode] = useState<
    "none" | "request" | "verify"
  >("none");
  const [resetEmail, setResetEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [resetLoading, setResetLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      toast.error(t("Por favor completa todos los campos", "Please fill in all fields"));
      return;
    }

    try {
      setLoading(true);
      await signIn(email, password);
      toast.success(
        t("¡Bienvenido al Portal Corporativo Lilo B2B!", "Welcome to the Lilo B2B Corporate Portal!")
      );
      router.push("/");
    } catch (err: any) {
      if (err?.code === "auth/b2b-driver-not-allowed" || err?.code === "auth/b2b-company-required" || err?.code === "portal/not-a-company") {
        console.warn("[LoginPage] Acceso bloqueado por guardia B2B:", err?.code || err?.message);
      } else {
        console.warn("[LoginPage] Error de autenticación:", err?.code || err?.message);
      }
      // CF-106 — la cuenta no es de una empresa. El mensaje del contexto ya dice
      // qué pasó y a dónde ir; el traductor genérico lo taparía con «verificá tu
      // correo y contraseña», que es exactamente lo que confundió al reporte.
      if (err?.code === "portal/not-a-company") {
        toast.error(err.message, { id: "b2b-access-denied" });
        return;
      }
      toast.error(
        formatFriendlyError(
          err,
          t(
            "No pudimos iniciar sesión. Verifica tu correo electrónico y contraseña.",
            "We could not sign you in. Please verify your email and password."
          ),
          isEn
        ),
        { id: "b2b-access-denied" }
      );
    } finally {
      setLoading(false);
    }
  };


  const handleRequestResetCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmail = resetEmail.trim().toLowerCase();
    if (!targetEmail) {
      toast.error(
        t("Por favor ingresa tu correo electrónico corporativo.", "Please enter your corporate email address.")
      );
      return;
    }
    setResetLoading(true);
    try {
      await requestPasswordResetCodeCallable({
        email: targetEmail,
      });
      toast.success(
        t(
          "Te hemos enviado un código de 6 dígitos a tu correo corporativo.",
          "We have sent a 6-digit verification code to your corporate email."
        )
      );
      setForgotMode("verify");
    } catch (err: any) {
      console.warn(
        "[LoginPage] requestPasswordResetCodeCallable error, trying Firebase sendPasswordResetEmail:",
        err
      );
      try {
        await sendPasswordResetEmail(auth, targetEmail);
        toast.success(
          t(
            "Te enviamos un enlace a tu correo para restablecer tu contraseña.",
            "We sent a password reset link to your email."
          )
        );
        setForgotMode("none");
      } catch (fbErr: any) {
        toast.error(
          formatFriendlyError(
            fbErr || err,
            t(
              "No pudimos enviar el código de recuperación. Verifica tu correo electrónico.",
              "We could not send the recovery code. Please check your email address."
            ),
            isEn
          )
        );
      }
    } finally {
      setResetLoading(false);
    }
  };

  const handleVerifyResetCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmail = resetEmail.trim().toLowerCase();
    if (!resetCode.trim() || resetCode.trim().length < 6) {
      toast.error(
        t("Por favor ingresa el código de verificación de 6 dígitos.", "Please enter the 6-digit verification code.")
      );
      return;
    }
    if (newPassword.length < 8) {
      toast.error(
        t("La nueva contraseña debe tener al menos 8 caracteres.", "The new password must be at least 8 characters long.")
      );
      return;
    }
    if (newPassword !== confirmNewPassword) {
      toast.error(t("Las contraseñas ingresadas no coinciden.", "The passwords entered do not match."));
      return;
    }

    setResetLoading(true);
    try {
      await verifyPasswordResetCodeAndUpdatePasswordCallable({
        email: targetEmail,
        code: resetCode.trim(),
        newPassword,
      });
      toast.success(
        t(
          "¡Tu contraseña ha sido actualizada con éxito! Iniciando sesión...",
          "Your password has been updated successfully! Signing in..."
        )
      );
      setEmail(targetEmail);
      setPassword(newPassword);
      await signIn(targetEmail, newPassword);
      router.push("/");
    } catch (err: any) {
      toast.error(
        formatFriendlyError(
          err,
          t(
            "El código ingresado no es válido o ya venció. Solicita uno nuevo.",
            "The code entered is invalid or expired. Please request a new one."
          ),
          isEn
        )
      );
    } finally {
      setResetLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-center items-center bg-[#F2F6FA] p-4 font-sans">
      <div className="w-full max-w-[440px] modern-card p-8 bg-white relative">
        <button
          type="button"
          onClick={toggleLang}
          className="absolute top-4 right-4 px-2.5 py-1 text-[11px] font-bold border border-[#DFE5EF] rounded-[7px] text-[#2A3547] hover:bg-slate-50 cursor-pointer"
          title={t("Cambiar idioma a Inglés", "Switch language to Spanish")}
        >
          {isEn ? "EN 🇺🇸 / ES" : "ES 🇸🇻 / EN"}
        </button>

        {/* Brand Header */}
        <div className="flex flex-col items-center mb-6 text-center">
          <div className="mb-4">
            <Image
              src="/images/logos/Logo.png"
              alt="Lilo Logo"
              width={160}
              height={60}
              priority
              className="object-contain"
            />
          </div>
          <h1 className="text-xl font-bold text-[#2A3547]">
            {t("Portal Corporativo B2B", "B2B Corporate Portal")}
          </h1>
          <p className="text-xs text-[#5A6A85] mt-1">
            {t("Gestión de viajes empresariales · El Salvador", "Corporate ride management · El Salvador")}
          </p>
        </div>

        {/* Vista: Recuperación de Contraseña */}
        {forgotMode !== "none" ? (
          <div className="space-y-4">
            <div className="p-3.5 bg-[#ECF2FF] border border-[#DFE5EF] rounded-[7px] text-xs text-[#2A3547]">
              <p className="font-bold text-[#5D87FF] mb-1">
                {forgotMode === "request"
                  ? t("Recuperar Contraseña Corporativa", "Recover Corporate Password")
                  : t("Verificar Código y Nueva Contraseña", "Verify Code & New Password")}
              </p>
              <p className="text-[#5A6A85]">
                {forgotMode === "request"
                  ? t(
                      "Ingresa el correo electrónico registrado para tu empresa. Te enviaremos un código de seguridad de 6 dígitos válido por 15 minutos.",
                      "Enter the email address registered for your company. We will send you a 6-digit security code valid for 15 minutes."
                    )
                  : t(
                      `Ingresa el código de 6 dígitos enviado a ${resetEmail} y define tu nueva contraseña corporativa.`,
                      `Enter the 6-digit code sent to ${resetEmail} and set your new corporate password.`
                    )}
              </p>
            </div>

            {forgotMode === "request" ? (
              <form onSubmit={handleRequestResetCode} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[#2A3547] mb-1.5">
                    {t("Correo Electrónico Corporativo", "Corporate Email Address")}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#7C8FAC] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      name="email"
                      autoComplete="username"
                      required
                      placeholder={t("corporativo@empresa.com", "corporate@company.com")}
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 modern-input text-sm text-[#2A3547] placeholder-[#7C8FAC]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={resetLoading}
                  className="w-full py-2.5 modern-btn-primary flex items-center justify-center space-x-2 text-sm shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {resetLoading ? (
                    <span>{t("Enviando código...", "Sending code...")}</span>
                  ) : (
                    <>
                      <span>{t("Enviar Código de Recuperación", "Send Recovery Code")}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>

                <div className="flex items-center justify-between pt-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setForgotMode("none")}
                    className="text-[#5A6A85] hover:text-[#2A3547] flex items-center space-x-1 font-medium cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{t("Volver al inicio de sesión", "Back to sign in")}</span>
                  </button>
                  {resetEmail.trim() && (
                    <button
                      type="button"
                      onClick={() => setForgotMode("verify")}
                      className="text-[#5D87FF] hover:underline font-medium cursor-pointer"
                    >
                      {t("Ya tengo un código", "I already have a code")}
                    </button>
                  )}
                </div>
              </form>
            ) : (
              <form onSubmit={handleVerifyResetCode} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#2A3547] mb-1">
                    {t("Código de Verificación (6 dígitos)", "Verification Code (6 digits)")}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    placeholder="123456"
                    value={resetCode}
                    onChange={(e) =>
                      setResetCode(e.target.value.replace(/\D/g, ""))
                    }
                    className="w-full px-3 py-2.5 modern-input text-center tracking-[0.35em] font-mono text-base font-bold text-[#2A3547]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#2A3547] mb-1">
                    {t("Nueva Contraseña Corporativa (mín. 8 caracteres)", "New Corporate Password (min. 8 characters)")}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#7C8FAC] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      name="new-password"
                      autoComplete="new-password"
                      minLength={8}
                      required
                      placeholder={t("Mínimo 8 caracteres", "Minimum 8 characters")}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 modern-input text-sm text-[#2A3547]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#2A3547] mb-1">
                    {t("Confirmar Nueva Contraseña", "Confirm New Password")}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#7C8FAC] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      name="confirm-password"
                      autoComplete="new-password"
                      minLength={8}
                      required
                      placeholder={t("Repite tu nueva contraseña", "Repeat your new password")}
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 modern-input text-sm text-[#2A3547]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={resetLoading}
                  className="w-full py-2.5 modern-btn-primary flex items-center justify-center space-x-2 text-sm shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {resetLoading ? (
                    <span>{t("Actualizando contraseña...", "Updating password...")}</span>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{t("Actualizar Contraseña e Ingresar", "Update Password & Sign In")}</span>
                    </>
                  )}
                </button>

                <div className="flex items-center justify-between pt-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setForgotMode("request")}
                    className="text-[#5A6A85] hover:text-[#2A3547] flex items-center space-x-1 font-medium cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{t("Reenviar código", "Resend code")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setForgotMode("none")}
                    className="text-[#5D87FF] hover:underline font-medium cursor-pointer"
                  >
                    {t("Cancelar", "Cancel")}
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
          /* Formulario de Inicio de Sesión */
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#2A3547] mb-1.5">
                {t("Correo Electrónico", "Email Address")}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#7C8FAC] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  name="email"
                  autoComplete="username"
                  required
                  placeholder={t("ejemplo@empresa.com", "example@company.com")}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 modern-input text-sm text-[#2A3547] placeholder-[#7C8FAC]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#2A3547] mb-1.5">
                {t("Contraseña", "Password")}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#7C8FAC] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 modern-input text-sm text-[#2A3547] placeholder-[#7C8FAC]"
                />
              </div>
            </div>

            <div className="flex items-center justify-between text-xs text-[#5A6A85] pt-1">
              <label className="flex items-center space-x-2 cursor-pointer">
                <input
                  type="checkbox"
                  defaultChecked
                  className="rounded border-[#E5EAEF] text-[#5D87FF] focus:ring-[#5D87FF]"
                />
                <span>{t("Recordar este equipo", "Remember this device")}</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setResetEmail(email);
                  setForgotMode("request");
                }}
                className="text-[#5D87FF] hover:underline font-medium cursor-pointer"
              >
                {t("¿Olvidaste tu contraseña?", "Forgot your password?")}
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full mt-3 py-2.5 modern-btn-primary flex items-center justify-center space-x-2 text-sm shadow-sm disabled:opacity-50 cursor-pointer"
            >
              {loading ? (
                <span>{t("Verificando credenciales...", "Verifying credentials...")}</span>
              ) : (
                <>
                  <span>{t("Iniciar Sesión", "Sign In")}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}


        {/* Footer info */}
        <div className="mt-5 pt-3 border-t border-[#E5EAEF] flex items-center justify-center space-x-1.5 text-xs text-[#7C8FAC]">
          <ShieldCheck className="w-4 h-4 text-[#13DEB9]" />
          <span>
            {t(
              "Acceso seguro cifrado SSL · Lilo App LLC",
              "SSL encrypted secure access · Lilo App LLC"
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
