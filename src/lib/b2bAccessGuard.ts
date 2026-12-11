import type { User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { db, getMyCompanyCallable } from "@/lib/firebase";
import {
  B2BAccessDeniedError,
  evaluateB2BPortalAccess,
  type CompanyPortalRole,
  type EvaluateB2BAccessResult,
  type GetMyCompanyAttempt,
} from "@/lib/b2bAccessPolicy";

export {
  B2BAccessDeniedError,
  evaluateB2BPortalAccess,
  resolveCompanyPortalRole,
  type B2BAccessErrorCode,
  type CompanyPortalRole,
  type EvaluateB2BAccessInput,
  type EvaluateB2BAccessResult,
  type GetMyCompanyAttempt,
} from "@/lib/b2bAccessPolicy";

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), ms)
    ),
  ]);
}

/**
 * Ejecuta la verificación completa contra Firebase Auth, Firestore y `getMyCompany`.
 * Lanza `B2BAccessDeniedError` si la cuenta no está autorizada para el Portal B2B.
 */
export async function verifyB2BPortalAccess(
  currentUser: User,
  forceTokenRefresh = true
): Promise<Extract<EvaluateB2BAccessResult, { allowed: true }>> {
  let tokenResult = await withTimeout(
    currentUser.getIdTokenResult(forceTokenRefresh),
    4000
  ).catch(() => null);

  if (!tokenResult?.claims?.companyId && !forceTokenRefresh) {
    tokenResult = await withTimeout(currentUser.getIdTokenResult(true), 4000).catch(
      () => null
    );
  }

  const claims = (tokenResult?.claims ?? {}) as Record<string, unknown>;

  // Leer users/{uid} y drivers/{uid} en paralelo (el dueño tiene permiso de lectura).
  const [userSnap, driverSnap] = await Promise.all([
    withTimeout(getDoc(doc(db, "users", currentUser.uid)), 3000).catch(() => null),
    withTimeout(getDoc(doc(db, "drivers", currentUser.uid)), 3000).catch(() => null),
  ]);

  const userData =
    userSnap && userSnap.exists()
      ? (userSnap.data() as Record<string, unknown>)
      : undefined;
  const driverDocExists = Boolean(driverSnap && driverSnap.exists());

  // Pre-evaluación rápida antes de gastar invocación a Cloud Functions.
  const preCheck = evaluateB2BPortalAccess({
    claims,
    userData,
    driverDocExists,
  });

  if (!preCheck.allowed) {
    throw new B2BAccessDeniedError(preCheck.code, preCheck.reason);
  }

  // Invocación autoritativa al backend (`getMyCompany`).
  let attempt: GetMyCompanyAttempt;
  try {
    const resolved = await withTimeout(getMyCompanyCallable(), 8000);
    attempt = { ok: true, data: resolved.data };
  } catch (err: unknown) {
    const rawCode =
      typeof (err as { code?: unknown })?.code === "string"
        ? String((err as { code?: string }).code)
        : err instanceof Error && err.message === "timeout"
          ? "timeout"
          : "unknown";
    const rawMessage = err instanceof Error ? err.message : String(err ?? "");
    attempt = { ok: false, code: rawCode, message: rawMessage };
  }

  const finalCheck = evaluateB2BPortalAccess({
    claims,
    userData,
    driverDocExists,
    getMyCompanyResult: attempt,
  });

  if (!finalCheck.allowed) {
    throw new B2BAccessDeniedError(finalCheck.code, finalCheck.reason);
  }

  return finalCheck;
}
