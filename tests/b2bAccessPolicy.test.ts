import test from "node:test";
import assert from "node:assert/strict";
import { evaluateB2BPortalAccess } from "../src/lib/b2bAccessPolicy";
import { formatFriendlyError } from "../src/lib/friendlyError";

test("bloquea cuenta de conductor sin companyId (caso pasajero1liloprueba@gmail.com)", () => {
  const res = evaluateB2BPortalAccess({
    claims: { countryIds: ["sv"] },
    userData: { userType: "driver", countryId: "sv" },
    driverDocExists: true,
  });

  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.code, "auth/b2b-driver-not-allowed");
  }
});

test("bloquea cuenta de conductor aunque tenga claim legacy companyId", () => {
  const res = evaluateB2BPortalAccess({
    claims: { companyId: "comp_123", companyRole: "company_admin" },
    userData: { userType: "driver", companyId: "comp_123" },
    driverDocExists: true,
  });

  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.code, "auth/b2b-driver-not-allowed");
  }
});

test("bloquea cuando getMyCompany responde permission-denied por conductor", () => {
  const res = evaluateB2BPortalAccess({
    claims: { companyId: "comp_123" },
    userData: { companyId: "comp_123" },
    driverDocExists: false,
    getMyCompanyResult: {
      ok: false,
      code: "functions/permission-denied",
      message: "La cuenta uid es de un conductor: existe drivers/uid.",
    },
  });

  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.code, "auth/b2b-driver-not-allowed");
  }
});

test("bloquea cuenta de pasajero retail", () => {
  const res = evaluateB2BPortalAccess({
    claims: { countryIds: ["sv"] },
    userData: { userType: "passenger" },
    driverDocExists: false,
  });

  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.code, "auth/b2b-company-required");
  }
});

test("bloquea administrador de sistema sin companyId", () => {
  const res = evaluateB2BPortalAccess({
    claims: { admin: true, superAdmin: true, countryIds: ["sv"] },
    userData: { role: "admin" },
    driverDocExists: false,
  });

  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.code, "auth/b2b-company-required");
  }
});

test("bloquea cuenta con companyId inexistente cuando getMyCompany devuelve not-found", () => {
  const res = evaluateB2BPortalAccess({
    claims: { companyId: "comp_deleted" },
    userData: { companyId: "comp_deleted" },
    driverDocExists: false,
    getMyCompanyResult: {
      ok: false,
      code: "functions/not-found",
      message: "b2bCompanies/comp_deleted exists under no countries document",
    },
  });

  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.code, "auth/b2b-company-required");
  }
});

test("autoriza usuario corporativo company_admin válido con getMyCompany OK", () => {
  const res = evaluateB2BPortalAccess({
    claims: { companyId: "comp_sv_1", companyRole: "company_admin" },
    userData: { companyId: "comp_sv_1", companyRole: "company_admin" },
    driverDocExists: false,
    getMyCompanyResult: {
      ok: true,
      data: {
        companyId: "comp_sv_1",
        countryId: "sv",
        tradeName: "Acme El Salvador",
      },
    },
  });

  assert.equal(res.allowed, true);
  if (res.allowed) {
    assert.equal(res.companyId, "comp_sv_1");
    assert.equal(res.countryId, "sv");
    assert.equal(res.companyRole, "company_admin");
    assert.equal(res.usedFallback, false);
  }
});

test("autoriza usuario operador y preserva rol operator", () => {
  const res = evaluateB2BPortalAccess({
    claims: { companyId: "comp_sv_1", companyRole: "operador" },
    userData: { companyId: "comp_sv_1" },
    driverDocExists: false,
    getMyCompanyResult: {
      ok: true,
      data: { companyId: "comp_sv_1", countryId: "sv", tradeName: "Acme" },
    },
  });

  assert.equal(res.allowed, true);
  if (res.allowed) {
    assert.equal(res.companyRole, "operator");
  }
});

test("friendlyError muestra mensajes claros ES y EN para bloqueos B2B", () => {
  const driverEs = formatFriendlyError(
    { code: "auth/b2b-driver-not-allowed" },
    undefined,
    false
  );
  const driverEn = formatFriendlyError(
    { code: "auth/b2b-driver-not-allowed" },
    undefined,
    true
  );
  const noCompEs = formatFriendlyError(
    { code: "auth/b2b-company-required" },
    undefined,
    false
  );

  assert.match(driverEs, /conductor/i);
  assert.match(driverEn, /driver/i);
  assert.match(noCompEs, /empresa corporativa/i);
});
