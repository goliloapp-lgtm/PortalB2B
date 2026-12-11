"use client";

import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import {
  User,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  onAuthStateChanged,
} from "firebase/auth";
import {
  doc,
  onSnapshot,
} from "firebase/firestore";
import { auth, db, functions } from "@/lib/firebase";
import { httpsCallable } from "firebase/functions";
import { B2BCompany } from "@/types/b2b";
import {
  B2BAccessDeniedError,
  type CompanyPortalRole,
  verifyB2BPortalAccess,
} from "@/lib/b2bAccessGuard";
import { formatFriendlyError } from "@/lib/friendlyError";
import toast from "react-hot-toast";

export type { CompanyPortalRole };

interface AuthContextType {
  user: User | null;
  company: B2BCompany | null;
  isAuthorizedB2B: boolean;
  companyRole: CompanyPortalRole;
  actualCompanyRole: CompanyPortalRole;
  setCompanyRole: (role: CompanyPortalRole) => void;
  mustChangePassword: boolean;
  completeMandatoryPasswordChange: (newPassword: string) => Promise<void>;
  loading: boolean;
  signIn: (email: string, pass: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  company: null,
  isAuthorizedB2B: false,
  companyRole: "operator",
  actualCompanyRole: "operator",
  setCompanyRole: () => {},
  mustChangePassword: false,
  completeMandatoryPasswordChange: async () => {},
  loading: true,
  signIn: async () => {},
  signOut: async () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [company, setCompany] = useState<B2BCompany | null>(null);
  const [companyRole, setCompanyRoleState] =
    useState<CompanyPortalRole>("operator");
  const [actualCompanyRole, setActualCompanyRole] =
    useState<CompanyPortalRole>("operator");
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [loading, setLoading] = useState(true);

  // Evita toasts duplicados cuando `signIn()` ya rechazó y lanzó el error hacia LoginPage.
  const signingInRef = useRef(false);
  const suppressedDeniedUidRef = useRef<string | null>(null);

  const setCompanyRole = (role: CompanyPortalRole) => {
    if (actualCompanyRole !== "company_admin") {
      return;
    }
    setCompanyRoleState(role);
  };

  useEffect(() => {
    let unsubscribeCompany: (() => void) | null = null;
    let isMounted = true;

    const safetyTimer = setTimeout(() => {
      if (isMounted) setLoading(false);
    }, 6000);

    const unsubscribeAuth = onAuthStateChanged(auth, async (currentUser) => {
      clearTimeout(safetyTimer);
      if (unsubscribeCompany) {
        unsubscribeCompany();
        unsubscribeCompany = null;
      }

      if (!currentUser) {
        if (!isMounted) return;
        setUser(null);
        setCompany(null);
        setCompanyRoleState("operator");
        setActualCompanyRole("operator");
        setMustChangePassword(false);
        setLoading(false);
        return;
      }

      if (isMounted) {
        setLoading(true);
      }

      try {
        const verified = await verifyB2BPortalAccess(currentUser, false);
        if (!isMounted) return;

        setMustChangePassword(false);
        setActualCompanyRole(verified.companyRole);
        setCompanyRoleState(verified.companyRole);
        setUser(currentUser);

        if (verified.profile) {
          const profile = verified.profile;
          setCompany({
            id: profile.companyId,
            ...profile,
            tradeName:
              profile.tradeName ||
              profile.name ||
              profile.legalName ||
              "Empresa Corporativa",
            balance: 0,
          } as unknown as B2BCompany);
        }

        const snapTimer = setTimeout(() => {
          if (isMounted) setLoading(false);
        }, 2000);

        unsubscribeCompany = onSnapshot(
          doc(
            db,
            "countries",
            verified.countryId,
            "b2bCompanies",
            verified.companyId
          ),
          (docSnap) => {
            clearTimeout(snapTimer);
            if (!isMounted) return;
            if (docSnap.exists()) {
              const compData = docSnap.data();
              setCompany({
                id: docSnap.id,
                ...compData,
                tradeName:
                  compData.tradeName ||
                  compData.name ||
                  compData.legalName ||
                  "Empresa Corporativa",
                balance:
                  typeof compData.balance === "number" ? compData.balance : 0,
              } as B2BCompany);
            }
            setLoading(false);
          },
          (err) => {
            clearTimeout(snapTimer);
            console.warn(
              `[Portal Auth] No se pudo suscribir a countries/${verified.countryId}/b2bCompanies/${verified.companyId}:`,
              err?.message || err
            );
            if (isMounted) setLoading(false);
          }
        );
      } catch (err) {
        console.warn("[Portal Auth] Sesión rechazada por guardia B2B:", err);
        if (isMounted) {
          setUser(null);
          setCompany(null);
          setCompanyRoleState("operator");
          setActualCompanyRole("operator");
          setMustChangePassword(false);
        }
        try {
          await fbSignOut(auth);
        } catch {
          // ignore signOut failure
        }
        if (!signingInRef.current && suppressedDeniedUidRef.current !== currentUser.uid) {
          const fallbackMsg =
            err instanceof B2BAccessDeniedError
              ? formatFriendlyError(err)
              : formatFriendlyError({ code: "auth/b2b-company-required" });
          toast.error(fallbackMsg, { id: "b2b-access-denied" });
        }
        if (suppressedDeniedUidRef.current === currentUser.uid) {
          suppressedDeniedUidRef.current = null;
        }
        if (isMounted) {
          setLoading(false);
        }
      }
    });

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
      unsubscribeAuth();
      if (unsubscribeCompany) unsubscribeCompany();
    };
  }, []);

  const signIn = async (email: string, pass: string) => {
    signingInRef.current = true;
    suppressedDeniedUidRef.current = null;
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), pass);
      suppressedDeniedUidRef.current = cred.user.uid;
      try {
        await verifyB2BPortalAccess(cred.user, true);
        suppressedDeniedUidRef.current = null;
      } catch (guardErr) {
        try {
          await fbSignOut(auth);
        } catch {
          // ignore
        }
        setUser(null);
        setCompany(null);
        throw guardErr;
      }
    } finally {
      signingInRef.current = false;
    }
  };

  const completeMandatoryPasswordChange = async (newPassword: string) => {
    if (!auth.currentUser) {
      throw new Error("No hay sesión activa.");
    }
    // CF-39 / MIGRACION §6-ter: Invocación exclusiva de changeProvisionalPassword callable
    const changeProvisionalPasswordFn = httpsCallable<
      { newPassword: string },
      { uid: string; mustChangePassword: boolean }
    >(functions, "changeProvisionalPassword");
    
    await changeProvisionalPasswordFn({ newPassword });

    // En Firebase Auth, cuando Admin SDK cambia la contraseña en el servidor, revoca los tokens
    // de sesión anteriores por seguridad. Si getIdToken falla por user-token-expired, cerramos sesión limpiamente.
    try {
      await auth.currentUser.getIdToken(true);
      setMustChangePassword(false);
    } catch {
      try {
        await fbSignOut(auth);
      } catch {
        // Ignorar error al cerrar sesión
      }
      setMustChangePassword(false);
    }
  };

  const signOut = async () => {
    await fbSignOut(auth);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        company,
        isAuthorizedB2B: Boolean(user && company),
        companyRole,
        actualCompanyRole,
        setCompanyRole,
        mustChangePassword,
        completeMandatoryPasswordChange,
        loading,
        signIn,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);

