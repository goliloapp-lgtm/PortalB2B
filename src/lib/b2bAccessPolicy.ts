export type CompanyPortalRole = "company_admin" | "operator" | "analyst";

export type B2BAccessErrorCode =
  | "auth/b2b-driver-not-allowed"
  | "auth/b2b-company-required";

export class B2BAccessDeniedError extends Error {
  readonly code: B2BAccessErrorCode;

  constructor(code: B2BAccessErrorCode, message: string) {
    super(message);
    this.name = "B2BAccessDeniedError";
    this.code = code;
  }
}

export interface MyCompanyProfileView {
  companyId: string;
  countryId: string;
  tradeName?: string;
  legalName?: string;
  name?: string;
  nit?: string;
  status?: string;
  contactName?: string;
  contactPhone?: string;
  phone?: string;
  billingPeriod?: string;
  paymentCondition?: string;
  allowsImmediateTrips?: boolean;
  allowsScheduledTrips?: boolean;
  minimumBookingLeadMinutes?: number;
}

export type GetMyCompanyAttempt =
  | { ok: true; data: MyCompanyProfileView }
  | { ok: false; code: string; message?: string };

export interface EvaluateB2BAccessInput {
  claims: Record<string, unknown>;
  userData?: Record<string, unknown>;
  driverDocExists: boolean;
  getMyCompanyResult?: GetMyCompanyAttempt;
}

export type EvaluateB2BAccessResult =
  | {
      allowed: true;
      companyId: string;
      countryId: string;
      companyRole: CompanyPortalRole;
      profile?: MyCompanyProfileView;
      usedFallback: boolean;
    }
  | {
      allowed: false;
      code: B2BAccessErrorCode;
      reason: string;
    };

function readTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readLowerString(value: unknown): string {
  return readTrimmedString(value).toLowerCase();
}

export function resolveCompanyPortalRole(
  claims: Record<string, unknown>,
  userData?: Record<string, unknown>
): CompanyPortalRole {
  const rawRole = readLowerString(claims.companyRole || userData?.companyRole);
  if (rawRole === "operator" || rawRole === "operador") {
    return "operator";
  }
  if (rawRole === "analyst" || rawRole === "analista") {
    return "analyst";
  }
  return "company_admin";
}

function resolveFallbackCountryId(
  claims: Record<string, unknown>,
  userData?: Record<string, unknown>
): string {
  const claimCountryIds = Array.isArray(claims.countryIds)
    ? (claims.countryIds as unknown[])
    : [];
  const firstClaimCountry =
    claimCountryIds.length > 0 ? readLowerString(claimCountryIds[0]) : "";
  if (firstClaimCountry) return firstClaimCountry;
  const docCountry = readLowerString(userData?.countryId);
  return docCountry || "sv";
}

/**
 * Guardia pura y determinista (fail-closed) para el Portal Corporativo B2B.
 * Bloquea conductores, pasajeros y cualquier cuenta sin empresa B2B válida.
 */
export function evaluateB2BPortalAccess(
  input: EvaluateB2BAccessInput
): EvaluateB2BAccessResult {
  const { claims, userData, driverDocExists, getMyCompanyResult } = input;

  const userType = readLowerString(userData?.userType);
  const claimRole = readLowerString(claims.role);

  // 1. Un conductor nunca puede entrar al Portal B2B (S1, S2).
  if (driverDocExists || userType === "driver" || claimRole === "driver") {
    return {
      allowed: false,
      code: "auth/b2b-driver-not-allowed",
      reason:
        "Driver accounts cannot access the B2B Corporate Portal. Use the Lilo Driver app.",
    };
  }

  // 2. Un pasajero retail tampoco es usuario de empresa.
  if (userType === "passenger" || userType === "rider") {
    return {
      allowed: false,
      code: "auth/b2b-company-required",
      reason: "Passenger accounts cannot access the B2B Corporate Portal.",
    };
  }

  // 3. Debe existir companyId (priorizando custom claim de Firebase Auth).
  const claimCompanyId = readTrimmedString(claims.companyId);
  const docCompanyId = readTrimmedString(userData?.companyId);
  const targetCompanyId = claimCompanyId || docCompanyId;

  if (!targetCompanyId) {
    return {
      allowed: false,
      code: "auth/b2b-company-required",
      reason: "This account is not associated with any B2B company.",
    };
  }

  const companyRole = resolveCompanyPortalRole(claims, userData);

  // 4. Verificación autoritativa del backend (`getMyCompany`).
  if (getMyCompanyResult) {
    if (getMyCompanyResult.ok) {
      const profile = getMyCompanyResult.data;
      const resolvedCompanyId = readTrimmedString(profile?.companyId);
      const resolvedCountryId = readTrimmedString(profile?.countryId);

      if (!resolvedCompanyId || !resolvedCountryId) {
        return {
          allowed: false,
          code: "auth/b2b-company-required",
          reason: "Company profile returned by backend is incomplete.",
        };
      }

      return {
        allowed: true,
        companyId: resolvedCompanyId,
        countryId: resolvedCountryId,
        companyRole,
        profile,
        usedFallback: false,
      };
    }

    const errCode = readLowerString(getMyCompanyResult.code);
    const errMsg = readTrimmedString(getMyCompanyResult.message);

    // Denegación explícita por conductor desde el servidor.
    if (
      errCode.includes("permission-denied") &&
      /conductor|driver/i.test(errMsg)
    ) {
      return {
        allowed: false,
        code: "auth/b2b-driver-not-allowed",
        reason: errMsg || "Driver accounts cannot access the B2B Portal.",
      };
    }

    // Solo permitir fallback cuando hay indisponibilidad transitoria de red y el token sí lleva claim companyId.
    const isTransientUnavailable =
      errCode === "functions/unavailable" ||
      errCode === "unavailable" ||
      errCode === "timeout";

    if (isTransientUnavailable && claimCompanyId) {
      return {
        allowed: true,
        companyId: claimCompanyId,
        countryId: resolveFallbackCountryId(claims, userData),
        companyRole,
        usedFallback: true,
      };
    }

    return {
      allowed: false,
      code: "auth/b2b-company-required",
      reason:
        errMsg ||
        `Company authorization rejected by backend (${errCode || "denied"}).`,
    };
  }

  // Sin respuesta del callable: nunca abrir por defecto si falta el claim.
  if (!claimCompanyId) {
    return {
      allowed: false,
      code: "auth/b2b-company-required",
      reason: "Missing verified companyId claim.",
    };
  }

  return {
    allowed: true,
    companyId: claimCompanyId,
    countryId: resolveFallbackCountryId(claims, userData),
    companyRole,
    usedFallback: true,
  };
}
