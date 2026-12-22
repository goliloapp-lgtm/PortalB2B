"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import {
  collection,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import { ref as rtdbRef, onValue as onRtdbValue } from "firebase/database";
import {
  cancelCompanyReservationCallable,
  cancelScheduledTripCallable,
  listCompanyTripsCallable,
  getCompanyPeriodSummaryCallable,
  GetCompanyPeriodSummaryResponse,
  listCostCentresCallable,
  listTravellersCallable,
  createTravellerCallable,
  updateTravellerCallable,
  TravellerRow,
  listCompanyRatesCallable,
  CompanyRateRow,
  listVehicleTypesCallable,
  VehicleTypeSummary,
  listTripEventsCallable,
  TripEventRow,
  reportTripIncidentCallable,
  listTripIncidentsCallable,
  TripIncidentRow,
  IncidentType,
  IncidentSeverity,
  listCompanyScheduledTripsCallable,
  CompanyScheduledTripRow,
  requestCostCentreCallable,
  listCostCentreRequestsCallable,
  CostCentreRequestRow,
  createCompanyUserCallable,
  updateCompanyUserCallable,
  listCompanyUsersCallable,
  deleteCompanyUserCallable,
  CompanyUserView,
  resolveCompanyRoleId,
  CompanyUserRow,
  db,
  rtdb,
} from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { B2BServiceRequest, CostCenter } from "@/types/b2b";
import GoogleTripTrackingMap from "@/components/maps/GoogleTripTrackingMap";
import DualScrollWrapper from "@/components/DualScrollWrapper";
import { formatFriendlyError } from "@/lib/friendlyError";
import { describeCompanyUserProvisionFailure } from "@/lib/companyUserProvisionError";
import {
  mapRawTripStatus,
  getLifecycleStepIndex,
  isCompanyCancellableStatus,
  isAwaitingDriverStatus,
  isTerminalStatus,
  LIFECYCLE_STEPS,
  type ScheduledTripStatus,
} from "@/lib/tripStatus";
import {
  Wallet,
  Phone,
  Mail,
  MapPin,
  LogOut,
  FileText,
  AlertCircle,
  Plus,
  CreditCard,
  Building,
  Clock,
  CheckCircle2,
  Car,
  Navigation,
  Eye,
  XCircle,
  Package,
  Globe,
  Lock,
  ShieldCheck,
  Users,
  UserPlus,
  Shield,
  UserCheck,
  UserX,
} from "lucide-react";
import toast from "react-hot-toast";

/**
 * Una reserva tal como la muestra la consola: el estado ya normalizado por
 * `mapRawTripStatus`, no el crudo de Firestore. `B2BServiceRequest` sigue tipando
 * el documento de entrada (`rawRequests`), cuyo `status` es el que dejaron
 * documentos que ya nadie escribe.
 */
type PortalRequest = Omit<
  B2BServiceRequest,
  "status" | "vehicleCategory" | "tariffApplied"
> & {
  status: ScheduledTripStatus;
  /**
   * La categoría REAL de la reserva: el `categoryId` del catálogo, no la unión de
   * tres valores. Colapsar `van` o `bus-coaster` a `"suv"` describía otro vehículo.
   */
  vehicleCategory: string;
  /** El nombre de la categoría, cuando la empresa tiene tarifa para ella. */
  categoryName?: string;
  /**
   * La tarifa aplicada: la categoría REAL y la tarifa por km SOLO cuando se conoce
   * para esa categoría. Antes se escribían la tarifa y el mínimo publicados del SUV
   * para cualquier reserva, así que una `van` mostraba el precio de otro vehículo.
   */
  tariffApplied: {
    category: string;
    ratePerKm?: number;
    minFare?: number;
    calculatedAmount: number;
  };
};

const STATUS_LABELS: Record<
  ScheduledTripStatus,
  { label: string; labelEn: string; bg: string; text: string }
> = {
  pending_approval: {
    label: "Pendiente de Aprobación",
    labelEn: "Pending Approval",
    bg: "bg-[#FEF5E5]",
    text: "text-[#B45309]",
  },
  available: {
    label: "Buscando Conductor",
    labelEn: "Finding Driver",
    bg: "bg-[#FEF5E5]",
    text: "text-[#FFAE1F]",
  },
  offered: {
    label: "Ofrecida a un Conductor",
    labelEn: "Offered to Driver",
    bg: "bg-[#ECF2FF]",
    text: "text-[#5D87FF]",
  },
  driver_rejected: {
    label: "Rechazada por el Conductor",
    labelEn: "Rejected by Driver",
    bg: "bg-[#FEF5E5]",
    text: "text-[#D97706]",
  },
  driver_assigned: {
    label: "Conductor Asignado",
    labelEn: "Driver Assigned",
    bg: "bg-[#ECF2FF]",
    text: "text-[#5D87FF]",
  },
  dispatched: {
    label: "Despachada (en Viaje)",
    labelEn: "Dispatched (In Transit)",
    bg: "bg-[#E8F7FF]",
    text: "text-[#0284C7]",
  },
  completed: {
    label: "Completada",
    labelEn: "Completed",
    bg: "bg-[#E6FFFA]",
    text: "text-[#13DEB9]",
  },
  expired: {
    label: "Vencida",
    labelEn: "Expired",
    bg: "bg-[#F3F0FF]",
    text: "text-[#7C3AED]",
  },
  cancelled: {
    label: "Cancelada",
    labelEn: "Cancelled",
    bg: "bg-[#FDEDE8]",
    text: "text-[#FA896B]",
  },
};

const CADENCE_LABELS_MAP: Record<string, { es: string; en: string }> = {
  daily: { es: "Diaria", en: "Daily" },
  weekly: { es: "Semanal", en: "Weekly" },
  "semi-monthly": { es: "Quincenal", en: "Semi-monthly" },
  monthly: { es: "Mensual", en: "Monthly" },
};

/**
 * El máximo de filas del listado de colaboradores (`CF-101`): el contrato acepta
 * de 1 a 100, y ausente vale 100.
 *
 * Es el techo de la lista, no un recorte silencioso: si la empresa creciera más
 * allá, la pantalla lo tendría que decir, no esconder colaboradores.
 */
const COMPANY_USERS_LIMIT = 100;

/**
 * Adapta una fila del callable (`CF-101`) a la fila que pinta la tabla.
 *
 * La lista blanca del backend no publica un dato que el documento no declara, así
 * que un campo ausente se queda ausente y la celda dice «s/d». Este mapeo no
 * rellena ni el rol, ni el estado, ni el nombre: el `getDocs` anterior recibía el
 * documento entero y completaba lo que faltaba con un valor propio.
 *
 * Un `companyRole` que no es ninguno de los dos roles conocidos tampoco se
 * presenta como si lo fuera: se queda sin declarar.
 */
function companyUserRowFromView(view: CompanyUserView): CompanyUserRow {
  const knownRole =
    view.companyRole === "company_admin" || view.companyRole === "operador"
      ? view.companyRole
      : undefined;

  return {
    uid: view.uid,
    email: view.email,
    firstName: view.firstName,
    lastName: view.lastName,
    companyRole: knownRole,
    isActive: typeof view.isActive === "boolean" ? view.isActive : undefined,
    createdAt: view.createdAt,
  };
}

/**
 * Lee un campo de texto de un error sin asumir su forma.
 */
function readErrorField(err: unknown, field: "code" | "message"): string {
  if (typeof err !== "object" || err === null) return "";
  const value = (err as Record<string, unknown>)[field];
  return typeof value === "string" ? value.trim() : "";
}

/**
 * El mensaje que ve el administrador cuando la baja de un colaborador falla.
 *
 * `deleteCompanyUser` rechaza con `failed-precondition` en un solo caso (CF-101):
 * la empresa quedaría sin ningún administrador activo, y ese mensaje nombra la
 * empresa y el motivo. `formatFriendlyError` no puede publicarlo —su último filtro
 * ve el código `failed-precondition` y lo clasifica como técnico—, así que para
 * esa negativa se muestra el texto del servidor tal cual en vez de un genérico que
 * la oculte.
 *
 * No se usa para `updateCompanyUser`: esa puerta también responde
 * `failed-precondition` a la auto-desactivación, con un texto en inglés que no es
 * para el usuario.
 */
function formatDeleteCompanyUserError(
  err: unknown,
  fallback: string,
  isEn = false
): string {
  if (readErrorField(err, "code").includes("failed-precondition")) {
    const serverMessage = readErrorField(err, "message");
    if (serverMessage !== "") return serverMessage;
  }

  return formatFriendlyError(err, fallback, isEn);
}

export default function CorporatePortalPage() {
  const router = useRouter();
  const {
    user,
    company,
    companyRole,
    actualCompanyRole,
    setCompanyRole,
    mustChangePassword,
    completeMandatoryPasswordChange,
    loading,
    signOut,
  } = useAuth();
  const { isEn, toggleLang, t } = useLanguage();
  const isCompanyAdmin = companyRole === "company_admin";

  const [newPasswordInput, setNewPasswordInput] = useState("");
  const [confirmPasswordInput, setConfirmPasswordInput] = useState("");
  const [updatingPassword, setUpdatingPassword] = useState(false);

  const [rawRequests, setRawRequests] = useState<B2BServiceRequest[]>([]);
  const [companyTrips, setCompanyTrips] = useState<any[]>([]);
  const [vehiclesMap, setVehiclesMap] = useState<Record<string, any>>({});

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [selectedRequest, setSelectedRequest] =
    useState<PortalRequest | null>(null);
  const [periodFilter, setPeriodFilter] = useState<"week" | "month" | "all">(
    "month"
  );

  // Hito 3 Callables State (CF-33, CF-45, CF-47, CF-61, CF-62, CF-63)
  const [periodSummary, setPeriodSummary] =
    useState<GetCompanyPeriodSummaryResponse | null>(null);
  const [companyRates, setCompanyRates] = useState<CompanyRateRow[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeSummary[]>([]);
  const [travellersList, setTravellersList] = useState<TravellerRow[]>([]);
  const [newTravName, setNewTravName] = useState("");
  const [newTravPhone, setNewTravPhone] = useState("+503 ");
  const [newTravDoc, setNewTravDoc] = useState("");
  const [newTravEmail, setNewTravEmail] = useState("");
  const [creatingTraveller, setCreatingTraveller] = useState(false);

  const [tripEvents, setTripEvents] = useState<TripEventRow[]>([]);
  const [tripIncidents, setTripIncidents] = useState<TripIncidentRow[]>([]);
  const [showIncidentForm, setShowIncidentForm] = useState(false);
  const [incidentType, setIncidentType] = useState<IncidentType>("other");
  const [incidentSeverity, setIncidentSeverity] =
    useState<IncidentSeverity>("medium");
  const [incidentDesc, setIncidentDesc] = useState("");
  const [reportingIncident, setReportingIncident] = useState(false);

  // CF-75 y CF-84: Reservas oficiales de empresa y Solicitudes de centros de costo
  const [scheduledTrips, setScheduledTrips] = useState<CompanyScheduledTripRow[]>([]);
  const [costCentreRequests, setCostCentreRequests] = useState<CostCentreRequestRow[]>([]);
  const [showRequestCCModal, setShowRequestCCModal] = useState(false);
  const [proposedCCName, setProposedCCName] = useState("");
  const [proposedCCBudget, setProposedCCBudget] = useState("");
  const [requestingCC, setRequestingCC] = useState(false);

  // CF-39 & CF-44: Gestión de Usuarios Corporativos y Roles
  const [companyUsers, setCompanyUsers] = useState<CompanyUserRow[]>([]);
  const [showInviteUserModal, setShowInviteUserModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteFirstName, setInviteFirstName] = useState("");
  const [inviteLastName, setInviteLastName] = useState("");
  const [inviteRole, setInviteRole] = useState<"operador" | "company_admin">("operador");
  const [invitingUser, setInvitingUser] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && (!user || !company)) {
      const timer = setTimeout(() => {
        if (typeof window !== "undefined") {
          router.replace("/login");
        }
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [user, company, loading, router]);

  const fetchCompanyTripsAndScheduled = async () => {
    if (!user || !company?.id) return;
    try {
      const [schedRes, tripsRes] = await Promise.allSettled([
        listCompanyScheduledTripsCallable({ limit: 50 }),
        listCompanyTripsCallable({ limit: 50 }),
      ]);
      if (
        schedRes.status === "fulfilled" &&
        Array.isArray(schedRes.value.data?.scheduledTrips)
      ) {
        setScheduledTrips(schedRes.value.data.scheduledTrips);
      }
      if (
        tripsRes.status === "fulfilled" &&
        Array.isArray(tripsRes.value.data?.trips)
      ) {
        setCompanyTrips(tripsRes.value.data.trips);
      }
    } catch {
      // Silencio en polling
    } finally {
      setLoadingRequests(false);
    }
  };

  const reloadAdminData = async () => {
    if (!user || !company?.id) return;
    void fetchCompanyTripsAndScheduled();
    listVehicleTypesCallable({ b2bSuitable: true })
      .then((res) => {
        if (Array.isArray(res.data?.types)) {
          setVehicleTypes(res.data.types);
        }
      })
      .catch(() => {});
    if (!isCompanyAdmin) return;
    try {
      const [summaryRes, ratesRes, ccRes, travRes, schedRes, ccReqRes] = await Promise.allSettled([
        getCompanyPeriodSummaryCallable(),
        listCompanyRatesCallable(),
        listCostCentresCallable(),
        listTravellersCallable(),
        listCompanyScheduledTripsCallable({ limit: 50 }),
        listCostCentreRequestsCallable(),
      ]);
      if (summaryRes.status === "fulfilled" && summaryRes.value.data) {
        setPeriodSummary(summaryRes.value.data);
      }
      if (ratesRes.status === "fulfilled" && Array.isArray(ratesRes.value.data?.rates)) {
        setCompanyRates(ratesRes.value.data.rates);
      }
      if (ccRes.status === "fulfilled" && Array.isArray(ccRes.value.data?.costCentres)) {
        setCostCenters(
          ccRes.value.data.costCentres.map((c) => ({
            id: c.costCentreId,
            name: c.name,
            department: c.name,
            budgetLimit: c.budgetLimit ?? null,
            budgetPeriod: c.budgetPeriod,
            budgetWindowStart: c.budgetWindowStartAt ?? null,
            budgetWindowPeriod: c.budgetWindowPeriod,
            budgetPeriodPending: c.budgetPeriodPending,
            spent: c.spent ?? 0,
            reserved: c.reserved ?? 0,
            status: c.active ? "active" : "inactive",
          }))
        );
      }
      if (travRes.status === "fulfilled" && Array.isArray(travRes.value.data?.travellers)) {
        setTravellersList(travRes.value.data.travellers);
      }
      if (schedRes.status === "fulfilled" && Array.isArray(schedRes.value.data?.scheduledTrips)) {
        setScheduledTrips(schedRes.value.data.scheduledTrips);
      }
      if (ccReqRes.status === "fulfilled" && Array.isArray(ccReqRes.value.data?.requests)) {
        setCostCentreRequests(ccReqRes.value.data.requests);
      }
    } catch {
      // Fallback a onSnapshot
    }
  };

  useEffect(() => {
    reloadAdminData();
    const refresh = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void fetchCompanyTripsAndScheduled();
    };
    const timer = setInterval(refresh, 10000);
    const onFocus = () => void fetchCompanyTripsAndScheduled();
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchCompanyTripsAndScheduled();
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [user, company?.id, isCompanyAdmin]);

  useEffect(() => {
    if (!company?.id) return;
    const targetCountryId = String(company.countryId || "sv").toLowerCase();
    const unsubCC = onSnapshot(
      collection(
        db,
        "countries",
        targetCountryId,
        "b2bCompanies",
        company.id,
        "costCenters"
      ),
      (snap) => {
        const list = snap.docs.map(
          (d) => ({ id: d.id, ...d.data() } as CostCenter)
        );
        setCostCenters(list);
      }
    );
    return () => unsubCC();
  }, [company?.id, company?.countryId]);

  // CF-101 (S5): la lista de colaboradores se lee por `listCompanyUsers`, no con
  // `getDocs` sobre `users`. Aquella consulta dependía de las reglas de Firestore y
  // recibía el documento ENTERO de cada colaborador —su saldo, sus tarifas, su
  // teléfono— para pintar siete campos.
  const [loadingCompanyUsers, setLoadingCompanyUsers] = useState(true);

  /**
   * Trae las filas del listado. No toca el estado: lo fija quien la llama, para
   * que el efecto pueda esperar la respuesta en vez de re-renderizar de entrada.
   */
  const fetchCompanyUserRows = useCallback(async (): Promise<
    CompanyUserRow[]
  > => {
    const res = await listCompanyUsersCallable({
      limit: COMPANY_USERS_LIMIT,
    });
    const rows = Array.isArray(res.data?.users) ? res.data.users : [];
    return rows.map(companyUserRowFromView);
  }, []);

  /** Recarga la lista después de una acción sobre el equipo. */
  const reloadCompanyUsers = async () => {
    if (!isCompanyAdmin) return;
    try {
      setCompanyUsers(await fetchCompanyUserRows());
    } catch (err) {
      // El listado es de administración: a un `operador` la puerta le contesta
      // `permission-denied`, y eso no es un error que esta vista deba mostrar.
      console.warn(
        "[companyUsers] El listado de colaboradores no está disponible:",
        err
      );
    }
  };

  useEffect(() => {
    if (!isCompanyAdmin) return;
    let cancelled = false;
    fetchCompanyUserRows()
      .then((rows) => {
        if (!cancelled) setCompanyUsers(rows);
      })
      .catch((err) => {
        console.warn(
          "[companyUsers] El listado de colaboradores no está disponible:",
          err
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingCompanyUsers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isCompanyAdmin, fetchCompanyUserRows]);

  useEffect(() => {
    if (!user || !company?.id) {
      if (!loading) setLoadingRequests(false);
      return;
    }
    const q = query(
      collection(db, "b2bRequests"),
      where("companyId", "==", company.id)
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(
          (d) => ({ id: d.id, ...d.data() } as B2BServiceRequest)
        );
        setRawRequests(list);
        setLoadingRequests(false);
      },
      (err) => {
        console.warn("[PortalB2B] Error subscribing to b2bRequests:", err?.message || err);
        setLoadingRequests(false);
      }
    );

    return () => unsubscribe();
  }, [user, company?.id, loading]);

  const mappedScheduledRequests = useMemo<PortalRequest[]>(() => {
    return scheduledTrips.map((st) => {
      const liveTrip = companyTrips.find(
        (t) =>
          t.scheduledTripId === st.scheduledTripId ||
          ((st as any).dispatchedTripId && t.tripId === (st as any).dispatchedTripId) ||
          t.tripId === st.scheduledTripId ||
          t.tripId === (st as any).id
      );
      // Un viaje vivo sólo existe después del despacho: mientras corre, la
      // reserva está despachada, y el viaje sólo puede bajarla a un terminal.
      // El detalle del viaje (en camino, en punto, a bordo) se lee en el mapa y
      // en la bitácora, no en el estado de la reserva.
      const liveTripStatus = liveTrip?.status
        ? mapRawTripStatus(liveTrip.status)
        : null;
      const mappedStatus: ScheduledTripStatus =
        liveTripStatus === "completed" || liveTripStatus === "cancelled"
          ? liveTripStatus
          : liveTrip
          ? "dispatched"
          : mapRawTripStatus(st.status);

      const effectiveTripId =
        liveTrip?.tripId ||
        (st as any).dispatchedTripId ||
        st.scheduledTripId;

      const vehId = st.acceptedVehicleId;
      const veh = vehId ? vehiclesMap[vehId] : undefined;
      const cc = costCenters.find(
        (c) => c.id === (st as any).costCentreId || c.id === (st as any).costCenterId
      );
      const trav = travellersList.find((t) => t.travellerId === st.travellerId);

      const isSeeking = isAwaitingDriverStatus(mappedStatus);
      const driverId = isSeeking
        ? undefined
        : liveTrip?.driverId || (st as any).driverId || veh?.driverId || undefined;
      const driverName = isSeeking
        ? undefined
        : veh?.driverName || (st as any).driverName || undefined;
      const driverPhone = isSeeking
        ? undefined
        : veh?.driverPhone || (st as any).driverPhone || undefined;
      const vehiclePlate = isSeeking
        ? undefined
        : veh?.plate || (st as any).vehiclePlate || undefined;

      // La categoría es la que el alta congeló, no una de tres etiquetas: una
      // reserva en `van` o `bus-coaster` no se muestra como «SUV». El nombre y la
      // tarifa por km solo están a mano cuando la empresa tiene fila para esa
      // categoría.
      const categoryId = String(st.categoryId || "").trim();
      const categoryRate = companyRates.find(
        (rate) => rate.categoryId === categoryId
      );
      const vehicleType = vehicleTypes.find((vt) => vt.id === categoryId);
      const categoryName = categoryRate?.categoryName || vehicleType?.name;
      const categoryFareRate = categoryRate?.fareRate;
      const categoryRatePerKm =
        typeof categoryFareRate === "number" &&
        Number.isFinite(categoryFareRate) &&
        categoryFareRate > 0
          ? categoryFareRate
          : undefined;
      const isLargeCategory = /microbus|minibus|furgon|coaster|van/.test(
        categoryId.toLowerCase()
      );
      const rawChargedDistance = Number((st as any).chargedDistance);
      const chargedDistanceKm =
        Number.isFinite(rawChargedDistance) && rawChargedDistance > 0
          ? rawChargedDistance
          : Number.NaN;

      const readFiniteCoord = (value: unknown): number | undefined =>
        typeof value === "number" && Number.isFinite(value) ? value : undefined;

      const originLat =
        readFiniteCoord((st as any).originLatitude) ??
        readFiniteCoord((liveTrip as any)?.originLatitude) ??
        readFiniteCoord((liveTrip as any)?.origin?.latitude) ??
        readFiniteCoord((liveTrip as any)?.origin?.lat);
      const originLng =
        readFiniteCoord((st as any).originLongitude) ??
        readFiniteCoord((liveTrip as any)?.originLongitude) ??
        readFiniteCoord((liveTrip as any)?.origin?.longitude) ??
        readFiniteCoord((liveTrip as any)?.origin?.lng);
      const destinationLat =
        readFiniteCoord((st as any).destinationLatitude) ??
        readFiniteCoord((liveTrip as any)?.destinationLatitude) ??
        readFiniteCoord((liveTrip as any)?.destination?.latitude) ??
        readFiniteCoord((liveTrip as any)?.destination?.lat);
      const destinationLng =
        readFiniteCoord((st as any).destinationLongitude) ??
        readFiniteCoord((liveTrip as any)?.destinationLongitude) ??
        readFiniteCoord((liveTrip as any)?.destination?.longitude) ??
        readFiniteCoord((liveTrip as any)?.destination?.lng);

      return {
        id: st.scheduledTripId,
        tripId: effectiveTripId,
        scheduledTripId: st.scheduledTripId,
        folio:
          (st as any).folio ||
          `B2B-SV-${st.scheduledTripId.slice(0, 6).toUpperCase()}`,
        countryId: "sv",
        companyId: company?.id || "",
        companyName: company?.tradeName || company?.legalName || t("Empresa B2B", "B2B Company"),
        costCenterId: (st as any).costCentreId || cc?.id || "",
        costCenterName:
          (st as any).costCentreName || cc?.name || "General",
        requestedByUid: user?.uid || "",
        requestedByName: company?.contactName || t("Coordinador Corporativo", "Corporate Coordinator"),
        travellerId: st.travellerId || "",
        travellerName:
          (st as any).travellerName ||
          trav?.name ||
          (st.travellerId ? t("Viajero Corporativo", "Corporate Traveler") : ""),
        passengersCount:
          (st as any).passengerCount || (isLargeCategory ? 8 : 1),
        passengerNames: trav?.name ? [trav.name] : [],
        passengerPhone: trav?.phone || "",
        vehicleCategory: categoryId,
        categoryName,
        hasCargo: Boolean((st as any).hasCargo),
        origin: {
          address: st.originAddress,
          ...(originLat !== undefined && originLng !== undefined
            ? { lat: originLat, lng: originLng }
            : {}),
        },
        stops: [],
        destination: {
          address: st.destinationAddress,
          ...(destinationLat !== undefined && destinationLng !== undefined
            ? { lat: destinationLat, lng: destinationLng }
            : {}),
        },
        roundTrip: false,
        legs: Number.isFinite(chargedDistanceKm)
          ? [
              {
                distance: chargedDistanceKm,
                durationMinutes: 25,
              },
            ]
          : [],
        scheduledAt: st.scheduledPickupAt,
        createdAt: (st as any).createdAt || undefined,
        isImmediate: false,
        estimatedDistanceKm: chargedDistanceKm,
        estimatedDurationMinutes: 25,
        tariffApplied: {
          // El id real que congeló el alta, sin colapsar a `suv`, y la tarifa por km
          // solo cuando `listCompanyRates` la conoce para esa categoría.
          category: categoryId,
          ratePerKm: categoryRatePerKm,
          calculatedAmount: st.totalAmount,
        },
        finalAmount: st.totalAmount,
        assignedDriverId: driverId,
        assignedDriverName: driverName,
        assignedDriverPhone: driverPhone,
        assignedVehicleId: isSeeking ? undefined : vehId,
        assignedVehiclePlate: vehiclePlate,
        status: mappedStatus,
        notes: (liveTrip as any)?.notes,
      } as PortalRequest;
    });
  }, [
    scheduledTrips,
    companyTrips,
    vehiclesMap,
    costCenters,
    travellersList,
    companyRates,
    vehicleTypes,
    company?.id,
    company?.tradeName,
    company?.legalName,
    company?.contactName,
    user?.uid,
  ]);

  const requests = useMemo<PortalRequest[]>(() => {
    const list: PortalRequest[] = rawRequests.map((r) => {
      const resolvedStatus = mapRawTripStatus(r.status);
      const isSeeking = isAwaitingDriverStatus(resolvedStatus);
      const vehId = r.assignedVehicleId;
      const veh = vehId ? vehiclesMap[vehId] : undefined;

      return {
        ...r,
        status: resolvedStatus,
        assignedDriverId: isSeeking ? undefined : r.assignedDriverId ?? veh?.driverId,
        assignedDriverName: isSeeking ? undefined : r.assignedDriverName ?? veh?.driverName,
        assignedDriverPhone: isSeeking ? undefined : r.assignedDriverPhone ?? veh?.driverPhone,
        assignedVehicleId: isSeeking ? undefined : vehId,
        assignedVehiclePlate: isSeeking ? undefined : r.assignedVehiclePlate ?? veh?.plate,
        notes: r.notes,
      };
    });

    for (const sReq of mappedScheduledRequests) {
      const existingIdx = list.findIndex(
        (r) =>
          r.id === sReq.id ||
          (r as any).scheduledTripId === sReq.id ||
          r.tripId === sReq.id
      );

      const resolvedStatus = sReq.status;
      const isSeeking = isAwaitingDriverStatus(resolvedStatus);

      if (existingIdx >= 0) {
        list[existingIdx] = {
          ...list[existingIdx],
          ...sReq,
          status: resolvedStatus,
          assignedDriverId: isSeeking
            ? undefined
            : sReq.assignedDriverId ?? list[existingIdx].assignedDriverId,
          assignedDriverName: isSeeking
            ? undefined
            : sReq.assignedDriverName ?? list[existingIdx].assignedDriverName,
          assignedDriverPhone: isSeeking
            ? undefined
            : sReq.assignedDriverPhone ?? list[existingIdx].assignedDriverPhone,
          assignedVehicleId: isSeeking
            ? undefined
            : sReq.assignedVehicleId ?? list[existingIdx].assignedVehicleId,
          assignedVehiclePlate: isSeeking
            ? undefined
            : sReq.assignedVehiclePlate ?? list[existingIdx].assignedVehiclePlate,
        };
      } else {
        list.push({
          ...sReq,
          status: resolvedStatus,
        });
      }
    }

    const getCreatedTimestamp = (req: PortalRequest): number => {
      const c = req.createdAt as any;
      if (typeof c === "number" && c > 0) return c;
      if (typeof c?.toMillis === "function") return c.toMillis();
      if (typeof c?.seconds === "number") return c.seconds * 1000;
      if (typeof c === "string") {
        const parsed = Date.parse(c);
        if (!isNaN(parsed)) return parsed;
      }
      return Date.parse(String(req.scheduledAt || "")) || 0;
    };

    list.sort((a, b) => getCreatedTimestamp(b) - getCreatedTimestamp(a));

    return list;
  }, [rawRequests, mappedScheduledRequests, vehiclesMap]);

  // Mantener sincronizada la solicitud abierta en el modal de monitoreo en vivo
  const liveSelectedRequest = useMemo(() => {
    if (!selectedRequest) return null;
    return (
      requests.find(
        (r) =>
          r.id === selectedRequest.id ||
          r.tripId === selectedRequest.id ||
          (r as any).scheduledTripId === selectedRequest.id
      ) || selectedRequest
    );
  }, [requests, selectedRequest]);

  // La tarifa por km de la reserva abierta, SOLO si se conoce para su categoría.
  // La tarjeta imprimía la tarifa publicada del SUV para cualquier categoría.
  const liveRatePerKm = liveSelectedRequest?.tariffApplied?.ratePerKm;
  const liveRateKnown =
    typeof liveRatePerKm === "number" &&
    Number.isFinite(liveRatePerKm) &&
    liveRatePerKm > 0;
  const liveMinFare = liveSelectedRequest?.tariffApplied?.minFare;
  const liveMinFareKnown =
    typeof liveMinFare === "number" &&
    Number.isFinite(liveMinFare) &&
    liveMinFare > 0;

  // Telemetría GPS en tiempo real desde Firebase Realtime Database (RTDB)
  const [driverTelemetry, setDriverTelemetry] = useState<{
    lat?: number;
    lng?: number;
    driverName?: string;
    speed?: number;
    heading?: number;
    updatedAt?: number;
    status?: string;
  } | null>(null);

  useEffect(() => {
    const driverId = liveSelectedRequest?.assignedDriverId;
    if (!driverId) {
      setDriverTelemetry(null);
      return;
    }

    let lastSig: string | null = null;
    const driverLocationRef = rtdbRef(rtdb, `conductores_activos/${driverId}`);
    const unsubscribeRtdb = onRtdbValue(
      driverLocationRef,
      (snapshot) => {
        const val = snapshot.val();
        if (val && typeof val === "object") {
          setDriverTelemetry({
            lat: typeof val.lat === "number" ? val.lat : val.latitude,
            lng: typeof val.lng === "number" ? val.lng : val.longitude,
            driverName: val.driverName || val.name,
            speed: typeof val.speed === "number" ? val.speed : undefined,
            heading:
              typeof val.bearing === "number"
                ? val.bearing
                : typeof val.heading === "number"
                ? val.heading
                : undefined,
            updatedAt: val.updatedAt || val.timestamp || Date.now(),
            status: val.status,
          });
          const nextSig = `${val.status || ""}:${val.currentRideId || ""}:${val.lastStatusUpdate || ""}`;
          if (lastSig !== null && lastSig !== nextSig) {
            void fetchCompanyTripsAndScheduled();
          }
          lastSig = nextSig;
        } else {
          setDriverTelemetry(null);
        }
      },
      (err) => {
        console.warn("[PortalB2B RTDB] Error en telemetría de conductor:", err);
      }
    );

    return () => unsubscribeRtdb();
  }, [liveSelectedRequest?.assignedDriverId]);

  const activeAssignedDriverIdsKey = useMemo(() => {
    const ids = new Set<string>();
    for (const r of requests) {
      if (
        r.assignedDriverId &&
        r.status !== "completed" &&
        r.status !== "cancelled" &&
        r.status !== "expired"
      ) {
        ids.add(r.assignedDriverId);
      }
    }
    return Array.from(ids).sort().join(",");
  }, [requests]);

  // Escucha cambios en conductores_activos/{driverId} (regla RTDB 9731da6: auth != null)
  // para refrescar la tabla corporativa al instante cuando el conductor cambia de estado.
  useEffect(() => {
    if (!user || !company?.id || !activeAssignedDriverIdsKey) return;
    const driverIds = activeAssignedDriverIdsKey.split(",").filter(Boolean);
    const lastSigs = new Map<string, string>();
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void fetchCompanyTripsAndScheduled();
      }, 250);
    };

    const unsubscribers = driverIds.map((driverId) =>
      onRtdbValue(
        rtdbRef(rtdb, `conductores_activos/${driverId}`),
        (snapshot) => {
          const val = snapshot.val();
          const nextSig =
            val && typeof val === "object"
              ? `${val.status || ""}:${val.currentRideId || ""}:${val.lastStatusUpdate || ""}`
              : "__empty__";
          const prevSig = lastSigs.get(driverId);
          lastSigs.set(driverId, nextSig);
          if (prevSig !== undefined && prevSig !== nextSig) {
            scheduleRefresh();
          }
        },
        (err) => {
          console.warn(`[PortalB2B RTDB] Listener conductor ${driverId}:`, err);
        }
      )
    );

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [user?.uid, company?.id, activeAssignedDriverIdsKey]);

  const filteredRequests = useMemo(() => {
    const now = Date.now();
    const cutoff =
      periodFilter === "week"
        ? 7 * 24 * 60 * 60 * 1000
        : periodFilter === "month"
        ? 30 * 24 * 60 * 60 * 1000
        : Infinity;
    const q = searchTerm.trim().toLowerCase();

    return requests.filter((r) => {
      if (cutoff !== Infinity) {
        const ts =
          (r.createdAt as any)?.toMillis?.() ||
          ((r.createdAt as any)?.seconds
            ? (r.createdAt as any).seconds * 1000
            : Date.parse(String(r.scheduledAt || "")) || now);
        if (now - ts > cutoff) return false;
      }
      if (statusFilter !== "all" && r.status !== statusFilter) {
        return false;
      }
      if (q) {
        const matchesSearch =
          (r.folio || "").toLowerCase().includes(q) ||
          (r.costCenterName || "").toLowerCase().includes(q) ||
          (r.travellerName || "").toLowerCase().includes(q) ||
          (r.origin?.address || "").toLowerCase().includes(q) ||
          (r.destination?.address || "").toLowerCase().includes(q) ||
          (r.assignedDriverName || "").toLowerCase().includes(q) ||
          (r.assignedVehiclePlate || "").toLowerCase().includes(q);
        if (!matchesSearch) return false;
      }
      return true;
    });
  }, [requests, periodFilter, statusFilter, searchTerm]);

  const kpis = useMemo(() => {
    const inProgress = filteredRequests.filter(
      (r) => !isTerminalStatus(r.status)
    ).length;

    const completed = filteredRequests.filter(
      (r) => r.status === "completed"
    ).length;

    // Una reserva vencida no se cobra, igual que una cancelada.
    const billable = filteredRequests.filter(
      (r) => r.status !== "cancelled" && r.status !== "expired"
    );

    const totalSpend = billable.reduce(
      (acc, r) =>
        acc + Number(r.finalAmount ?? r.tariffApplied?.calculatedAmount ?? 0),
      0
    );

    const totalKm = billable.reduce(
      (acc, r) => acc + Number(r.estimatedDistanceKm || 0),
      0
    );

    return {
      inProgress,
      completed,
      totalSpend,
      totalKm: Number(totalKm.toFixed(1)),
    };
  }, [filteredRequests]);

  const getRequestBadge = (req: {
    id: string;
    tripId?: string;
    scheduledTripId?: string;
    status: ScheduledTripStatus;
    interruptionReason?: string;
    notes?: string;
  }) => {
    const base = STATUS_LABELS[req.status] ?? STATUS_LABELS.available;
    const resolvedLabel = isEn ? base.labelEn : base.label;
    if (req.status !== "available" && req.status !== "driver_rejected") {
      return { ...base, label: resolvedLabel };
    }
    const isReassigning =
      Boolean(req.interruptionReason) ||
      Boolean(req.notes);
    return isReassigning
      ? { ...base, label: t("Reasignando Conductor", "Reassigning Driver") }
      : { ...base, label: t("Buscando Conductor", "Finding Driver") };
  };

  const isSelectedPoolWaiting = Boolean(
    liveSelectedRequest &&
      !liveSelectedRequest.assignedDriverId &&
      !(liveSelectedRequest as any)?.tripId &&
      (liveSelectedRequest.status === "pending_approval" ||
        ((liveSelectedRequest.status === "available" ||
          liveSelectedRequest.status === "driver_rejected") &&
          !(liveSelectedRequest as any)?.interruptionReason &&
          !(liveSelectedRequest as any)?.notes))
  );

  useEffect(() => {
    const targetTripId =
      liveSelectedRequest?.tripId ||
      (liveSelectedRequest as any)?.scheduledTripId ||
      liveSelectedRequest?.id;

    if (!targetTripId || !user || isSelectedPoolWaiting) {
      setTripEvents([]);
      setTripIncidents([]);
      return;
    }
    const fetchEventsAndIncidents = () => {
      listTripEventsCallable({ tripId: targetTripId, limit: 25 })
        .then((res) => setTripEvents(res.data?.events || []))
        .catch(() => {});

      listTripIncidentsCallable({ tripId: targetTripId, limit: 20 })
        .then((res) => setTripIncidents(res.data?.incidents || []))
        .catch(() => {});
    };

    fetchEventsAndIncidents();
    const timer = setInterval(fetchEventsAndIncidents, 4000);
    return () => clearInterval(timer);
  }, [
    liveSelectedRequest?.id,
    liveSelectedRequest?.tripId,
    (liveSelectedRequest as any)?.scheduledTripId,
    isSelectedPoolWaiting,
    user,
  ]);

  const handleRequestNewCostCentre = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proposedCCName.trim()) {
      toast.error(
        t("Por favor ingresa el nombre del nuevo departamento.", "Please enter the name of the new department.")
      );
      return;
    }
    setRequestingCC(true);
    try {
      const budgetNum =
        proposedCCBudget.trim() === ""
          ? undefined
          : Math.max(1, Math.round(Number(proposedCCBudget)));
      await requestCostCentreCallable({
        proposedName: proposedCCName.trim(),
        proposedBudgetLimit: budgetNum,
      });
      setProposedCCName("");
      setProposedCCBudget("");
      setShowRequestCCModal(false);
      toast.success(
        t(
          "Tu solicitud de nuevo departamento fue enviada para aprobación.",
          "Your new department request was submitted for approval."
        )
      );
      await reloadAdminData();
    } catch (err: any) {
      toast.error(
        formatFriendlyError(
          err,
          t(
            "No pudimos enviar la solicitud del departamento en este momento.",
            "We could not submit the department request right now."
          ),
          isEn
        )
      );
    } finally {
      setRequestingCC(false);
    }
  };

  const handleCreateTraveller = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTravName.trim()) {
      toast.error(
        t("Por favor ingresa el nombre completo del pasajero.", "Please enter the passenger's full name.")
      );
      return;
    }
    setCreatingTraveller(true);
    try {
      const cleanedPhone = newTravPhone.trim();
      const hasRealPhone = cleanedPhone.length > 0 && cleanedPhone !== "+503";
      const cleanedDoc = newTravDoc.trim();
      const cleanedEmail = newTravEmail.trim();

      await createTravellerCallable({
        name: newTravName.trim(),
        ...(hasRealPhone ? { phone: cleanedPhone } : {}),
        ...(cleanedDoc ? { documentNumber: cleanedDoc } : {}),
        ...(cleanedEmail ? { email: cleanedEmail } : {}),
      });
      toast.success(
        t(
          "Pasajero corporativo agregado correctamente al directorio.",
          "Corporate traveler added to the directory successfully."
        )
      );
      setNewTravName("");
      setNewTravPhone("+503 ");
      setNewTravDoc("");
      setNewTravEmail("");
      await reloadAdminData();
    } catch (err: any) {
      toast.error(
        formatFriendlyError(
          err,
          t(
            "No pudimos registrar al pasajero. Verifica los datos e intenta de nuevo.",
            "We could not register the passenger. Check the details and try again."
          ),
          isEn
        )
      );
    } finally {
      setCreatingTraveller(false);
    }
  };

  const handleToggleTravellerActive = async (trav: TravellerRow) => {
    try {
      await updateTravellerCallable({
        travellerId: trav.travellerId,
        active: !trav.active,
      });
      toast.success(
        !trav.active
          ? t("El pasajero ha sido reactivado en el directorio.", "The traveler has been reactivated in the directory.")
          : t("El pasajero ha sido marcado como inactivo.", "The traveler has been marked as inactive.")
      );
      await reloadAdminData();
    } catch (err: any) {
      toast.error(
        formatFriendlyError(
          err,
          t("No pudimos actualizar el estado del pasajero.", "We could not update the traveler status."),
          isEn
        )
      );
    }
  };

  // CF-39 & CF-44: Handlers de Colaboradores Corporativos
  const handleInviteUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCompanyAdmin) return;
    if (!inviteEmail.trim() || !inviteEmail.includes("@")) {
      toast.error(t("Por favor ingresa un correo electrónico válido.", "Please enter a valid email address."));
      return;
    }
    setInvitingUser(true);
    try {
      const roleId = await resolveCompanyRoleId(inviteRole);
      const normalizedEmail = inviteEmail.trim().toLowerCase();
      const cleanedFirstName = inviteFirstName.trim();
      const cleanedLastName = inviteLastName.trim();
      await createCompanyUserCallable({
        email: normalizedEmail,
        roleId,
        ...(cleanedFirstName ? { firstName: cleanedFirstName } : {}),
        ...(cleanedLastName ? { lastName: cleanedLastName } : {}),
      });

      toast.success(
        t(
          `Invitación enviada a ${normalizedEmail}. Recibirá un correo para crear su contraseña.`,
          `Invitation sent to ${normalizedEmail}. They will receive an email to set their password.`
        )
      );
      setInviteEmail("");
      setInviteFirstName("");
      setInviteLastName("");
      setInviteRole("operador");
      setShowInviteUserModal(false);
      await reloadCompanyUsers();
    } catch (err) {
      const failure = describeCompanyUserProvisionFailure(err, isEn);
      console.error("[handleInviteUser] Error:", failure?.stepCode ?? err);
      toast.error(
        failure?.message ??
          t(
            "No pudimos completar el alta del colaborador. Reintenta en unos minutos.",
            "We could not complete onboarding for this team member. Please retry in a few minutes."
          )
      );
    } finally {
      setInvitingUser(false);
    }
  };

  const handleToggleUserActive = async (targetUser: CompanyUserRow) => {
    if (!isCompanyAdmin) return;
    setUpdatingUserId(targetUser.uid);
    try {
      const newStatus = !targetUser.isActive;
      await updateCompanyUserCallable({
        userId: targetUser.uid,
        isActive: newStatus,
      });
      toast.success(
        newStatus
          ? t("La cuenta del colaborador fue reactivada.", "The team member's account has been reactivated.")
          : t("La cuenta del colaborador fue desactivada.", "The team member's account has been deactivated.")
      );
      await reloadCompanyUsers();
    } catch (err) {
      toast.error(
        formatFriendlyError(
          err,
          t("No pudimos cambiar el estado del colaborador.", "We could not update the team member's status."),
          isEn
        )
      );
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleChangeUserRole = async (
    targetUser: CompanyUserRow,
    newRole: "company_admin" | "operador"
  ) => {
    if (!isCompanyAdmin || targetUser.companyRole === newRole) return;
    setUpdatingUserId(targetUser.uid);
    try {
      const roleId = await resolveCompanyRoleId(newRole);
      await updateCompanyUserCallable({
        userId: targetUser.uid,
        roleId,
      });
      toast.success(
        t(
          `El permiso del colaborador cambió a ${
            newRole === "company_admin" ? "Administrador de Empresa" : "Operador"
          }.`,
          `The team member's role was changed to ${
            newRole === "company_admin" ? "Company Admin" : "Operator"
          }.`
        )
      );
      await reloadCompanyUsers();
    } catch (err) {
      toast.error(
        formatFriendlyError(
          err,
          t("No pudimos actualizar el permiso del colaborador.", "We could not update the team member's role."),
          isEn
        )
      );
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleDeleteUser = async (targetUser: CompanyUserRow) => {
    if (!isCompanyAdmin) return;

    const confirmed = window.confirm(
      t(
        `¿Eliminar a ${targetUser.email} del equipo de la empresa?\n\n` +
          "Su cuenta quedará deshabilitada y perderá el acceso al portal. " +
          "Los viajes y registros anteriores se conservan.",
        `Remove ${targetUser.email} from the company team?\n\n` +
          "Their account will be disabled and they will lose portal access. " +
          "Previous trips and records will be preserved."
      )
    );
    if (!confirmed) return;

    setUpdatingUserId(targetUser.uid);
    try {
      const res = await deleteCompanyUserCallable({ userId: targetUser.uid });
      const removedEmail = res.data?.email || targetUser.email;
      toast.success(
        t(
          `El colaborador ${removedEmail} fue eliminado del equipo de la empresa.`,
          `Team member ${removedEmail} was removed from the company.`
        )
      );
      await reloadCompanyUsers();
    } catch (err) {
      toast.error(
        formatDeleteCompanyUserError(
          err,
          t("No pudimos eliminar al colaborador. Intenta de nuevo.", "We could not remove the team member. Please try again."),
          isEn
        )
      );
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleReportIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetTripId =
      liveSelectedRequest?.tripId ||
      (liveSelectedRequest as any)?.scheduledTripId;
    if (!targetTripId) {
      toast.error(
        t(
          "Este traslado aún se está procesando. Intenta reportar el inconveniente en unos segundos.",
          "This trip is still being processed. Try reporting the issue in a few seconds."
        )
      );
      return;
    }
    if (!incidentDesc.trim()) {
      toast.error(
        t("Por favor escribe una breve descripción de lo ocurrido.", "Please write a brief description of what happened.")
      );
      return;
    }
    setReportingIncident(true);
    try {
      await reportTripIncidentCallable({
        tripId: targetTripId,
        type: incidentType,
        severity: incidentSeverity,
        description: incidentDesc.trim(),
      });
      toast.success(
        t(
          "Tu reporte fue enviado al equipo de operaciones de Lilo.",
          "Your report has been sent to Lilo's operations team."
        )
      );
      setIncidentDesc("");
      setShowIncidentForm(false);
      const incRes = await listTripIncidentsCallable({
        tripId: targetTripId,
        limit: 20,
      });
      setTripIncidents(incRes.data?.incidents || []);
    } catch (err: any) {
      toast.error(
        formatFriendlyError(
          err,
          t("No pudimos enviar tu reporte en este momento.", "We could not submit your report right now."),
          isEn
        )
      );
    } finally {
      setReportingIncident(false);
    }
  };

  const handleCancelRequest = async (reqId: string) => {
    if (
      !window.confirm(
        t("¿Deseas cancelar esta solicitud de traslado?", "Do you want to cancel this ride request?")
      )
    )
      return;
    try {
      const target = requests.find((r) => r.id === reqId);
      const schedId = (target as any)?.scheduledTripId || target?.tripId;
      const isDispatched = Boolean(target?.tripId && target.tripId !== schedId);

      if (isDispatched || target?.isImmediate) {
        const liveTripId = target?.tripId || schedId || reqId;
        await cancelCompanyReservationCallable({ tripId: liveTripId });
      } else if (schedId) {
        await cancelScheduledTripCallable({ scheduledTripId: schedId });
      }
      toast.success(
        t(
          "Tu traslado fue cancelado y el saldo ha sido liberado.",
          "Your ride was cancelled and the reserved balance has been released."
        )
      );
      setSelectedRequest(null);
      await reloadAdminData();
    } catch (err: any) {
      console.error("Error cancelando solicitud:", err);
      toast.error(
        formatFriendlyError(
          err,
          t("No fue posible cancelar el traslado en este momento.", "We could not cancel the ride right now."),
          isEn
        )
      );
    }
  };


  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F2F6FA]">
        <div className="flex flex-col items-center space-y-3">
          <div className="w-9 h-9 border-3 border-[#5D87FF] border-t-transparent rounded-full animate-spin"></div>
          <p className="text-xs text-[#5A6A85] font-medium">
            {t("Cargando portal corporativo...", "Loading corporate portal...")}
          </p>
        </div>
      </div>
    );
  }

  if (!user || !company) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F2F6FA]">
        <div className="flex flex-col items-center space-y-3">
          <div className="w-8 h-8 border-2 border-[#5D87FF] border-t-transparent rounded-full animate-spin"></div>
          <p className="text-xs text-[#5A6A85] font-medium">
            {t("Redirigiendo a inicio de sesión...", "Redirecting to sign in...")}
          </p>
        </div>
      </div>
    );
  }

  const handleMandatoryPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPasswordInput.length < 8) {
      toast.error(
        t(
          "La contraseña corporativa debe tener al menos 8 caracteres.",
          "Corporate password must be at least 8 characters long."
        )
      );
      return;
    }
    if (newPasswordInput !== confirmPasswordInput) {
      toast.error(t("Las contraseñas no coinciden.", "Passwords do not match."));
      return;
    }
    setUpdatingPassword(true);
    try {
      await completeMandatoryPasswordChange(newPasswordInput);
      toast.success(
        t(
          "Contraseña configurada exitosamente. Inicia sesión con tu nueva clave.",
          "Password set successfully. Sign in with your new password."
        )
      );
      setNewPasswordInput("");
      setConfirmPasswordInput("");
      router.push("/login");
    } catch (err: any) {
      toast.error(
        formatFriendlyError(
          err,
          t(
            "No pudimos actualizar tu contraseña en este momento. Intenta nuevamente.",
            "We could not update your password right now. Please try again."
          ),
          isEn
        )
      );
    } finally {
      setUpdatingPassword(false);
    }
  };

  if (mustChangePassword) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[#F2F6FA] p-4 font-sans">
        <div className="w-full max-w-[460px] modern-card p-8 bg-white space-y-5 relative">
          <button
            type="button"
            onClick={toggleLang}
            className="absolute top-4 right-4 px-2.5 py-1 text-[11px] font-bold border border-[#DFE5EF] rounded-[6px] text-[#5D87FF] hover:bg-slate-50 cursor-pointer"
          >
            {isEn ? "EN 🇺🇸 / ES" : "ES 🇸🇻 / EN"}
          </button>
          <div className="flex flex-col items-center text-center">
            <div className="w-12 h-12 rounded-full bg-[#ECF2FF] text-[#5D87FF] flex items-center justify-center mb-3">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-[#2A3547]">
              {t("Configura tu Contraseña Corporativa", "Set Your Corporate Password")}
            </h1>
            <p className="text-xs text-[#5A6A85] mt-1">
              {t(
                "Has iniciado sesión con una contraseña temporal asignada a ",
                "You signed in with a temporary password assigned to "
              )}
              <strong>{company?.tradeName || user.email}</strong>
              {t(
                ". Por seguridad, define tu contraseña definitiva para acceder al Portal B2B.",
                ". For security, set your permanent password to access the B2B Portal."
              )}
            </p>
          </div>

          <form onSubmit={handleMandatoryPasswordSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#2A3547] mb-1.5">
                {t(
                  "Nueva Contraseña Corporativa (mín. 8 caracteres) *",
                  "New Corporate Password (min. 8 characters) *"
                )}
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
                  value={newPasswordInput}
                  onChange={(e) => setNewPasswordInput(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 modern-input text-sm text-[#2A3547]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#2A3547] mb-1.5">
                {t("Confirmar Nueva Contraseña *", "Confirm New Password *")}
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
                  value={confirmPasswordInput}
                  onChange={(e) => setConfirmPasswordInput(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 modern-input text-sm text-[#2A3547]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={updatingPassword}
              className="w-full py-2.5 modern-btn-primary flex items-center justify-center space-x-2 text-sm shadow-sm disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {updatingPassword
                  ? t("Guardando contraseña...", "Saving password...")
                  : t("Guardar Contraseña y Continuar al Portal", "Save Password & Continue to Portal")}
              </span>
            </button>
          </form>

          <div className="pt-2 border-t border-[#E5EAEF] text-center">
            <button
              type="button"
              onClick={() => signOut()}
              className="text-xs text-[#7C8FAC] hover:text-[#FA896B] font-medium cursor-pointer"
            >
              {t("Cerrar sesión", "Sign out")} ({user.email})
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F2F6FA] text-[#2A3547] font-sans">
      {/* Top Header */}
      <header className="bg-white border-b border-[#E5EAEF] sticky top-0 z-30 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-[70px] flex items-center justify-between">
          <div className="flex items-center space-x-4">
            <Image
              src="/images/logos/Logo.png"
              alt="Lilo Logo"
              width={140}
              height={50}
              priority
              className="object-contain"
            />
            <div className="hidden sm:block h-6 w-px bg-[#E5EAEF]" />
            <span className="hidden sm:inline-block text-xs font-semibold uppercase tracking-wider text-[#5D87FF] bg-[#ECF2FF] px-2.5 py-1 rounded-[5px]">
              {t("Portal B2B · El Salvador", "B2B Portal · El Salvador")}
            </span>
          </div>

          <div className="flex items-center space-x-3">
            {isCompanyAdmin && (
              <button
                type="button"
                onClick={() => router.push("/facturas")}
                className="text-xs border border-[#D8E5FF] rounded-[6px] px-3 py-1.5 bg-[#ECF2FF] text-[#4570EA] font-bold flex items-center space-x-1.5 hover:bg-[#D8E5FF] transition cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>{isEn ? "Invoices & Payments" : "Facturas y Pagos"}</span>
              </button>
            )}

            {/* Selector Bilingüe ES / EN */}
            <button
              type="button"
              onClick={toggleLang}
              className="text-xs border border-[#DFE5EF] rounded-[6px] px-2.5 py-1.5 bg-white text-[#5D87FF] font-bold flex items-center space-x-1 hover:bg-slate-50 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{isEn ? "EN 🇺🇸 / ES" : "ES 🇸🇻 / EN"}</span>
            </button>

            {/* Selector de Rol Corporativo: editable solo para company_admin; insignia fija para otros roles */}
            {actualCompanyRole === "company_admin" ? (
              <select
                value={companyRole}
                onChange={(e) =>
                  setCompanyRole(e.target.value as "company_admin" | "operator" | "analyst")
                }
                className="text-xs border border-[#DFE5EF] rounded-[6px] px-2.5 py-1.5 bg-[#ECF2FF] text-[#5D87FF] font-bold"
                title={t("Rol Portal Corporativo", "Corporate Portal Role")}
              >
                <option value="company_admin">
                  {isEn ? "Role: Admin" : "Rol: Administrador"}
                </option>
                <option value="operator">
                  {isEn ? "Role: Operator (Issue Services)" : "Rol: Operador (Emitir Servicios)"}
                </option>
                <option value="analyst">
                  {isEn ? "Role: Analyst (Accounts Payable)" : "Rol: Analista (Cuentas por Pagar)"}
                </option>
              </select>
            ) : (
              <span className="text-xs border border-[#DFE5EF] rounded-[6px] px-2.5 py-1.5 bg-[#ECF2FF] text-[#5D87FF] font-bold">
                {companyRole === "analyst"
                  ? isEn
                    ? "Role: Analyst"
                    : "Rol: Analista"
                  : isEn
                    ? "Role: Operator"
                    : "Rol: Operador"}
              </span>
            )}

            <div className="text-right hidden sm:block">
              <span className="text-sm font-semibold text-[#2A3547] block leading-tight">
                {company?.tradeName || t("Cliente Corporativo", "Corporate Client")}
              </span>
              <span className="text-xs text-[#7C8FAC]">{user.email}</span>
            </div>

            <div className="w-10 h-10 rounded-full bg-[#ECF2FF] text-[#5D87FF] font-bold flex items-center justify-center text-sm border border-[#DFE5EF]">
              {(company?.tradeName || user.email || "B")[0].toUpperCase()}
            </div>

            <button
              onClick={() => signOut()}
              className="p-2 text-[#7C8FAC] hover:text-[#FA896B] hover:bg-[#FDEDE8] rounded-[7px] transition ml-1"
              title={t("Cerrar Sesión", "Sign Out")}
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
        {/* Banner Principal */}
        <div className="bg-gradient-to-r from-[#5D87FF] to-[#4570EA] rounded-[7px] p-6 sm:p-7 text-white shadow-[0_0_2px_0_rgba(145,158,171,0.3),0_12px_24px_-4px_rgba(145,158,171,0.12)] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <div className="flex items-center space-x-2 mb-2">
              <span className="px-2 py-0.5 bg-white/20 rounded-[4px] text-[11px] font-semibold uppercase tracking-wider">
                {t("Cuenta Corporativa El Salvador", "El Salvador Corporate Account")}
              </span>
              {company?.status === "active" && (
                <span className="px-2 py-0.5 bg-[#13DEB9]/30 text-white border border-[#13DEB9]/40 rounded-[4px] text-[11px] font-semibold">
                  {t("Activa", "Active")}
                </span>
              )}
              <span className="px-2 py-0.5 bg-white/20 rounded-[4px] text-[11px] font-semibold">
                {companyRole === "company_admin"
                  ? t("Vista: Administrador Financiero", "View: Financial Administrator")
                  : companyRole === "operator"
                  ? t("Vista: Operador (Emisión de Servicios)", "View: Operator (Service Booking)")
                  : t("Vista: Analista (Cuentas por Pagar)", "View: Analyst (Accounts Payable)")}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              {company ? company.tradeName : t("Bienvenido a Lilo B2B", "Welcome to Lilo B2B")}
            </h1>
            <p className="text-white/80 text-xs sm:text-sm mt-1">
              {company?.legalName ||
                t(
                  "Dashboard corporativo, solicitud de traslados y monitoreo en tiempo real",
                  "Corporate dashboard, ride booking and real-time monitoring"
                )}
            </p>
          </div>

          <button
            onClick={() => router.push("/solicitudes/nueva")}
            className="px-4 py-2.5 bg-white text-[#5D87FF] hover:bg-slate-50 font-semibold rounded-[7px] text-xs sm:text-sm transition shadow-sm flex items-center space-x-2 shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t("Solicitar Traslado Corporativo", "Request Corporate Ride")}</span>
          </button>
        </div>

        {/* KPIs en Tiempo Real */}
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 ${
            isCompanyAdmin ? "lg:grid-cols-4" : "lg:grid-cols-3"
          } gap-4`}
        >
          <div className="modern-card p-5 flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold text-[#5A6A85] uppercase tracking-wider block">
                {t("Solicitudes en Curso", "Active Requests")}
              </span>
              <span className="text-2xl font-extrabold text-[#FFAE1F] mt-1 block">
                {kpis.inProgress}
              </span>
              <span className="text-xs text-[#7C8FAC]">
                {t("Monitoreo en vivo", "Live tracking")}
              </span>
            </div>
            <div className="w-11 h-11 rounded-full bg-[#FEF5E5] text-[#FFAE1F] flex items-center justify-center">
              <Clock className="w-5 h-5" />
            </div>
          </div>

          <div className="modern-card p-5 flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold text-[#5A6A85] uppercase tracking-wider block">
                {t("Traslados Completados", "Completed Rides")}
              </span>
              <span className="text-2xl font-extrabold text-[#13DEB9] mt-1 block">
                {kpis.completed}
              </span>
              <span className="text-xs text-[#7C8FAC]">
                {t(
                  `De ${filteredRequests.length} registrados`,
                  `Out of ${filteredRequests.length} total`
                )}
              </span>
            </div>
            <div className="w-11 h-11 rounded-full bg-[#E6FFFA] text-[#13DEB9] flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          </div>

          {isCompanyAdmin && (
            <div className="modern-card p-5 flex items-center justify-between">
              <div>
                <span className="text-[11px] font-bold text-[#5A6A85] uppercase tracking-wider block">
                  {t("Gasto Acumulado (USD)", "Accumulated Spend (USD)")}
                </span>
                <span className="text-2xl font-extrabold text-[#5D87FF] mt-1 block">
                  ${kpis.totalSpend.toFixed(2)}
                </span>
                <span className="text-xs text-[#7C8FAC]">
                  {t("Saldo cuenta:", "Account balance:")} ${(company?.balance || 0).toFixed(2)}
                </span>
              </div>
              <div className="w-11 h-11 rounded-full bg-[#ECF2FF] text-[#5D87FF] flex items-center justify-center">
                <Wallet className="w-5 h-5" />
              </div>
            </div>
          )}

          <div className="modern-card p-5 flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold text-[#5A6A85] uppercase tracking-wider block">
                {t("Kilómetros Recorridos", "Kilometers Driven")}
              </span>
              <span className="text-2xl font-extrabold text-[#2A3547] mt-1 block">
                {kpis.totalKm} km
              </span>
              <span className="text-xs text-[#7C8FAC]">
                {t("Tarifa oficial El Salvador", "Official El Salvador rate")}
              </span>
            </div>
            <div className="w-11 h-11 rounded-full bg-[#E8F7FF] text-[#49BEFF] flex items-center justify-center">
              <Navigation className="w-5 h-5" />
            </div>
          </div>
        </div>

        {/* Centros de Costo y Techo de Consumo (Solo Administrador de Empresa) */}
        {isCompanyAdmin && costCenters.length > 0 && (
          <div className="modern-card p-6">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#E5EAEF] flex-wrap gap-2">
              <div>
                <h2 className="text-base font-bold text-[#2A3547]">
                  {t("Centros de Costo y Límite de Consumo", "Cost Centers & Spending Caps")}
                </h2>
                <p className="text-xs text-[#7C8FAC]">
                  {t(
                    "Consulta el límite presupuestario y el saldo disponible por centro de costo. Para modificar un límite, contacta a Lilo.",
                    "Review budget limits and available balance per cost center. To modify a limit, contact Lilo."
                  )}
                </p>
              </div>
              <div className="flex items-center space-x-2">
                <span className="text-xs font-semibold text-[#5D87FF] bg-[#ECF2FF] px-2.5 py-1 rounded">
                  {t("Cadencia:", "Cadence:")}{" "}
                  {CADENCE_LABELS_MAP[company?.billingPeriod || "monthly"]
                    ? isEn
                      ? CADENCE_LABELS_MAP[company?.billingPeriod || "monthly"].en
                      : CADENCE_LABELS_MAP[company?.billingPeriod || "monthly"].es
                    : company?.billingPeriod || "monthly"}
                </span>
                <button
                  type="button"
                  onClick={() => setShowRequestCCModal(true)}
                  className="text-xs font-semibold text-white bg-[#5D87FF] hover:bg-[#4570EA] px-3 py-1 rounded cursor-pointer transition-colors"
                >
                  {t("+ Solicitar Centro", "+ Request Cost Center")}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {costCenters.map((cc) => {
                const limitVal =
                  typeof cc.budgetLimit === "number" && Number.isFinite(cc.budgetLimit)
                    ? cc.budgetLimit
                    : null;
                const isUnlimited = limitVal === null;
                const spent = Number(cc.spent || 0);
                const reserved = Number(cc.reserved || 0);
                const used = spent + reserved;
                const available = isUnlimited ? null : Number(limitVal) - used;

                return (
                  <div
                    key={cc.id}
                    className="p-4 rounded-[8px] border border-[#E5EAEF] bg-[#F8FAFC] space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#2A3547]">
                        {cc.code ? `${cc.code} · ` : ""}
                        {cc.name}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                          isUnlimited
                            ? "bg-[#E6FFFA] text-[#0D9488]"
                            : "bg-[#ECF2FF] text-[#5D87FF]"
                        }`}
                      >
                        {isUnlimited
                          ? t("SIN LÍMITE", "UNLIMITED")
                          : `${t("Techo:", "Cap:")} $${Number(limitVal).toFixed(2)}`}
                      </span>
                    </div>

                    <div className="text-[#5A6A85] flex justify-between">
                      <span>{t("Consumido + Reservado:", "Spent + Reserved:")}</span>
                      <span className="font-bold text-[#2A3547]">
                        ${used.toFixed(2)} USD
                      </span>
                    </div>

                    <div className="text-[#5A6A85] flex justify-between">
                      <span>{t("Saldo Disponible:", "Available Balance:")}</span>
                      <span
                        className={`font-bold ${
                          isUnlimited
                            ? "text-[#0D9488]"
                            : (available ?? 0) <= 0
                            ? "text-[#FA896B]"
                            : "text-[#13DEB9]"
                        }`}
                      >
                        {isUnlimited
                          ? t("SIN LÍMITE", "UNLIMITED")
                          : `$${(available ?? 0).toFixed(2)} USD`}
                      </span>
                    </div>

                    <div className="text-[#5A6A85] flex justify-between">
                      <span>{t("Cadencia vigente:", "Current cadence:")}</span>
                      <span className="font-semibold text-[#2A3547]">
                        {(() => {
                          const eff =
                            cc.budgetWindowPeriod ||
                            cc.budgetPeriod ||
                            company?.billingPeriod ||
                            "monthly";
                          const entry = CADENCE_LABELS_MAP[eff];
                          return entry ? (isEn ? entry.en : entry.es) : eff;
                        })()}
                      </span>
                    </div>

                    {cc.budgetPeriodPending && (
                      <div className="px-2.5 py-1.5 rounded bg-[#FEF5E5] border border-[#FDE68A] text-[11px] font-semibold text-[#92400E]">
                        {t("Cambio programado: pasa a ", "Scheduled change: switches to ")}
                        {(() => {
                          const entry =
                            CADENCE_LABELS_MAP[cc.budgetPeriodPending.budgetPeriod];
                          return entry
                            ? isEn
                              ? entry.en
                              : entry.es
                            : cc.budgetPeriodPending.budgetPeriod;
                        })()}{" "}
                        {t("el", "on")}{" "}
                        {new Intl.DateTimeFormat(isEn ? "en-US" : "es-SV", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                          timeZone: "UTC",
                        }).format(new Date(cc.budgetPeriodPending.effectiveFromMs))}
                      </div>
                    )}

                    <div className="pt-1.5 border-t border-[#E5EAEF] text-[11px] text-[#7C8FAC]">
                      {t(
                        "Para aumentar o disminuir este límite, contacta a Lilo.",
                        "To increase or decrease this limit, contact Lilo."
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* CF-84: Solicitudes de centros de costo */}
            {costCentreRequests.length > 0 && (
              <div className="mt-5 pt-4 border-t border-[#E5EAEF]">
                <h3 className="text-xs font-bold text-[#5A6A85] uppercase tracking-wider mb-2">
                  {t(
                    "Solicitudes de Extensión Presupuestaria (CF-84)",
                    "Budget Extension & Cost Center Requests (CF-84)"
                  )}
                </h3>
                <div className="space-y-2">
                  {costCentreRequests.map((req) => (
                    <div
                      key={req.requestId}
                      className="flex items-center justify-between p-2.5 bg-white border border-[#E5EAEF] rounded text-xs"
                    >
                      <div>
                        <span className="font-bold text-[#2A3547]">{req.proposedName}</span>
                        <span className="text-[#7C8FAC] ml-2">
                          {req.proposedBudgetLimit
                            ? `${t("Techo propuesto:", "Proposed cap:")} $${req.proposedBudgetLimit}`
                            : t("Sin techo", "No cap")}{" "}
                          · {new Date(req.requestedAt).toLocaleDateString(isEn ? "en-US" : "es-SV")}
                        </span>
                        {req.status === "rejected" && req.rejectionReason && (
                          <p className="text-[11px] text-red-600 mt-0.5">
                            {t("Motivo de rechazo:", "Rejection reason:")} {req.rejectionReason}
                          </p>
                        )}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${
                          req.status === "approved"
                            ? "bg-emerald-100 text-emerald-800"
                            : req.status === "rejected"
                            ? "bg-red-100 text-red-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {req.status === "pending"
                          ? t("Pendiente Aprobación", "Pending Approval")
                          : req.status === "approved"
                          ? t("Aprobado", "Approved")
                          : t("Rechazado", "Rejected")}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tarifas Corporativas (CF-45) y Directorio de Viajeros (CF-47) — Solo Admin */}
        {isCompanyAdmin && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Tarifas por Categoría */}
            <div className="modern-card p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E5EAEF] pb-3">
                <div>
                  <h2 className="text-base font-bold text-[#2A3547]">
                    {t("Tarifas Vigentes por Categoría (CF-45)", "Active Rates by Category (CF-45)")}
                  </h2>
                  <p className="text-xs text-[#7C8FAC]">
                    {t(
                      "Tarifa negociada por contrato o precio base del país",
                      "Contract negotiated rate or base country price"
                    )}
                  </p>
                </div>
                {periodSummary && (
                  <span className="text-[11px] font-semibold bg-[#E6FFFA] text-[#0D9488] px-2.5 py-1 rounded">
                    {t("Facturable Periodo:", "Period Billable:")} ${Number(periodSummary.billableTotal || 0).toFixed(2)} USD
                  </span>
                )}
              </div>

              {companyRates.length === 0 ? (
                <p className="text-xs text-[#7C8FAC]">
                  {t(
                    "Las tarifas por categoría se resuelven automáticamente desde el motor B2B al cotizar.",
                    "Category rates are resolved automatically by the B2B pricing engine on quote."
                  )}
                </p>
              ) : (
                <div className="space-y-2">
                  {companyRates.map((r) => (
                    <div
                      key={r.categoryId}
                      className="flex items-center justify-between p-3 rounded-[7px] bg-[#F8FAFC] border border-[#E5EAEF] text-xs"
                    >
                      <div>
                        <span className="font-bold text-[#2A3547] uppercase block">
                          {r.categoryName || r.categoryId}
                        </span>
                        <span className="text-[11px] text-[#7C8FAC]">
                          ID: {r.categoryId}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="font-extrabold text-[#5D87FF] text-sm block">
                          ${Number(r.fareRate).toFixed(2)} USD/km
                        </span>
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                            r.hasNegotiatedRate
                              ? "bg-[#ECF2FF] text-[#5D87FF]"
                              : "bg-[#FEF5E5] text-[#D97706]"
                          }`}
                        >
                          {r.hasNegotiatedRate
                            ? t("Tarifa negociada", "Negotiated rate")
                            : t("Precio de país", "Country base rate")}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Directorio de Viajeros Corporativos */}
            <div className="modern-card p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E5EAEF] pb-3">
                <div>
                  <h2 className="text-base font-bold text-[#2A3547]">
                    {t("Directorio de Viajeros Corporativos (CF-47)", "Corporate Travelers Directory (CF-47)")}
                  </h2>
                  <p className="text-xs text-[#7C8FAC]">
                    {t(
                      "Alta y retiro de viajeros autorizados para reservas B2B",
                      "Add or remove authorized travelers for B2B bookings"
                    )}
                  </p>
                </div>
                <span className="text-xs font-bold text-[#5D87FF] bg-[#ECF2FF] px-2.5 py-1 rounded">
                  {travellersList.filter((tItem) => tItem.active).length} {t("activos", "active")}
                </span>
              </div>

              <form
                onSubmit={handleCreateTraveller}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs"
              >
                <input
                  type="text"
                  placeholder={t("Nombre completo *", "Full name *")}
                  value={newTravName}
                  onChange={(e) => setNewTravName(e.target.value)}
                  className="border border-[#DFE5EF] rounded px-2.5 py-1.5 bg-white"
                  required
                />
                <input
                  type="text"
                  placeholder={t("Teléfono (+503 7000-0000)", "Phone (+503 7000-0000)")}
                  value={newTravPhone}
                  onChange={(e) => setNewTravPhone(e.target.value)}
                  className="border border-[#DFE5EF] rounded px-2.5 py-1.5 bg-white"
                />
                <div className="flex space-x-1.5">
                  <input
                    type="text"
                    placeholder={t("DUI opcional", "Optional ID")}
                    value={newTravDoc}
                    onChange={(e) => setNewTravDoc(e.target.value)}
                    className="w-full border border-[#DFE5EF] rounded px-2.5 py-1.5 bg-white"
                  />
                  <button
                    type="submit"
                    disabled={creatingTraveller}
                    className="px-3 py-1.5 bg-[#5D87FF] text-white font-bold rounded shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {t("+ Alta", "+ Add")}
                  </button>
                </div>
              </form>

              <div className="max-h-44 overflow-y-auto divide-y divide-[#E5EAEF] text-xs">
                {travellersList.length === 0 ? (
                  <p className="text-xs text-[#7C8FAC] py-2">
                    {t(
                      "No hay viajeros registrados aún. Agrega el primero arriba.",
                      "No travelers registered yet. Add the first one above."
                    )}
                  </p>
                ) : (
                  travellersList.map((tr) => (
                    <div
                      key={tr.travellerId}
                      className="py-2 flex items-center justify-between"
                    >
                      <div>
                        <span className="font-semibold text-[#2A3547]">
                          {tr.name}
                        </span>
                        <span className="text-[#7C8FAC] ml-2">
                          {tr.phone || t("Sin teléfono", "No phone")}
                          {tr.documentNumber ? ` · DUI ${tr.documentNumber}` : ""}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleTravellerActive(tr)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                          tr.active
                            ? "bg-[#E6FFFA] text-[#0D9488]"
                            : "bg-[#FDEDE8] text-[#FA896B]"
                        }`}
                      >
                        {tr.active
                          ? t("Activo (Retirar)", "Active (Disable)")
                          : t("Inactivo (Reactivar)", "Inactive (Reactivate)")}
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Gestión de Usuarios y Roles Corporativos */}
            <div className="modern-card p-6 lg:col-span-2 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E5EAEF] pb-3">
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 rounded-lg bg-[#ECF2FF] flex items-center justify-center text-[#5D87FF]">
                    <Users className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-[#2A3547] flex items-center gap-2">
                      <span>
                        {t(
                          "Equipo Corporativo y Gestión de Roles (CF-39 / CF-44)",
                          "Corporate Team & Role Management (CF-39 / CF-44)"
                        )}
                      </span>
                      <span className="text-[10px] font-bold uppercase tracking-wider bg-[#ECF2FF] text-[#5D87FF] px-2 py-0.5 rounded-full">
                        {t("Empresa", "Company")}
                      </span>
                    </h2>
                    <p className="text-xs text-[#7C8FAC]">
                      {t(
                        `Administra los colaboradores con acceso al portal de tu empresa (${company?.tradeName || company?.name}). Las invitaciones envían un enlace de activación seguro a `,
                        `Manage team members with portal access for your company (${company?.tradeName || company?.name}). Invitations send a secure activation link to `
                      )}
                      <span className="font-mono text-[#5D87FF]">/establecer-clave</span>.
                    </p>
                  </div>
                </div>

                <div className="flex items-center space-x-3">
                  <span className="text-xs font-semibold text-[#7C8FAC]">
                    {companyUsers.filter((u) => u.isActive).length} {t("activos", "active")} / {companyUsers.length} total
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowInviteUserModal(true)}
                    className="px-3.5 py-2 bg-[#5D87FF] hover:bg-[#4570EA] text-white rounded-[6px] text-xs font-semibold flex items-center space-x-1.5 cursor-pointer shadow-sm transition"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>{t("Invitar Empleado", "Invite Employee")}</span>
                  </button>
                </div>
              </div>

              {/* Lista de Colaboradores */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E5EAEF] text-[#7C8FAC] font-semibold">
                      <th className="py-2.5 px-3">{t("Colaborador", "Team Member")}</th>
                      <th className="py-2.5 px-3">{t("Correo Electrónico", "Email Address")}</th>
                      <th className="py-2.5 px-3">{t("Rol Corporativo", "Corporate Role")}</th>
                      <th className="py-2.5 px-3">{t("Estado", "Status")}</th>
                      <th className="py-2.5 px-3 text-right">{t("Acciones", "Actions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5EAEF]">
                    {loadingCompanyUsers && companyUsers.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-[#7C8FAC]">
                          {t("Cargando colaboradores...", "Loading team members...")}
                        </td>
                      </tr>
                    ) : companyUsers.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-[#7C8FAC]">
                          {t(
                            'No hay colaboradores registrados. Haz clic en "Invitar Empleado" para agregar miembros al equipo.',
                            'No team members registered yet. Click "Invite Employee" to add members to your team.'
                          )}
                        </td>
                      </tr>
                    ) : (
                      companyUsers.map((u) => {
                        const isSelf = u.email.toLowerCase() === user?.email?.toLowerCase();
                        const isUpdating = updatingUserId === u.uid;
                        const roleLabel =
                          u.companyRole === "company_admin"
                            ? t("Administrador de Empresa", "Company Admin")
                            : u.companyRole === "operador"
                            ? t("Operador de Traslados", "Ride Operator")
                            : t("s/d", "N/A");
                        const roleClass =
                          u.companyRole === "company_admin"
                            ? "bg-[#EDE9FE] text-[#6D28D9]"
                            : u.companyRole === "operador"
                            ? "bg-[#E0F2FE] text-[#0369A1]"
                            : "bg-[#F2F6FA] text-[#5A6A85]";
                        const statusLabel =
                          u.isActive === true
                            ? t("Activo", "Active")
                            : u.isActive === false
                            ? t("Inactivo", "Inactive")
                            : t("s/d", "N/A");
                        const statusClass =
                          u.isActive === true
                            ? "bg-[#E6FFFA] text-[#0D9488]"
                            : u.isActive === false
                            ? "bg-[#FDEDE8] text-[#FA896B]"
                            : "bg-[#F2F6FA] text-[#5A6A85]";
                        const statusDotClass =
                          u.isActive === true
                            ? "bg-[#0D9488]"
                            : u.isActive === false
                            ? "bg-[#FA896B]"
                            : "bg-[#5A6A85]";
                        return (
                          <tr key={u.uid} className="hover:bg-[#F8FAFD] transition">
                            <td className="py-3 px-3 font-semibold text-[#2A3547]">
                              {u.firstName || u.lastName
                                ? `${u.firstName || ""} ${u.lastName || ""}`.trim()
                                : t("s/d", "N/A")}
                              {isSelf && (
                                <span className="ml-2 text-[10px] font-bold bg-[#ECF2FF] text-[#5D87FF] px-1.5 py-0.5 rounded">
                                  {t("Tú", "You")}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-[#5A6A85] font-mono">
                              {u.email}
                            </td>
                            <td className="py-3 px-3">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${roleClass}`}
                              >
                                <Shield className="w-3 h-3" />
                                {roleLabel}
                              </span>
                            </td>
                            <td className="py-3 px-3">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${statusClass}`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${statusDotClass}`}
                                />
                                {statusLabel}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right">
                              <div className="flex items-center justify-end space-x-1.5">
                                {!isSelf && isCompanyAdmin && (
                                  <>
                                    {(u.companyRole === "company_admin" ||
                                      u.companyRole === "operador") && (
                                      <button
                                        type="button"
                                        disabled={isUpdating}
                                        onClick={() =>
                                          handleChangeUserRole(
                                            u,
                                            u.companyRole === "company_admin"
                                              ? "operador"
                                              : "company_admin"
                                          )
                                        }
                                        className="px-2 py-1 text-[11px] font-semibold border border-[#DFE5EF] hover:bg-[#F2F6FA] text-[#2A3547] rounded cursor-pointer transition disabled:opacity-50"
                                        title={t(
                                          "Cambiar rol entre Operador y Administrador",
                                          "Switch role between Operator and Admin"
                                        )}
                                      >
                                        {t("Cambiar a", "Switch to")}{" "}
                                        {u.companyRole === "company_admin"
                                          ? t("Operador", "Operator")
                                          : t("Admin", "Admin")}
                                      </button>
                                    )}
                                    {typeof u.isActive === "boolean" && (
                                      <button
                                        type="button"
                                        disabled={isUpdating}
                                        onClick={() => handleToggleUserActive(u)}
                                        className={`px-2 py-1 text-[11px] font-bold rounded cursor-pointer transition disabled:opacity-50 ${
                                          u.isActive
                                            ? "bg-[#FDEDE8] text-[#FA896B] hover:bg-[#FCDAD2]"
                                            : "bg-[#E6FFFA] text-[#0D9488] hover:bg-[#CCFBEF]"
                                        }`}
                                      >
                                        {u.isActive
                                          ? t("Desactivar", "Deactivate")
                                          : t("Reactivar", "Reactivate")}
                                      </button>
                                    )}
                                  </>
                                )}
                                {isCompanyAdmin && (
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() => handleDeleteUser(u)}
                                    className="px-2 py-1 text-[11px] font-bold rounded cursor-pointer transition disabled:opacity-50 border border-[#FA896B] text-[#FA896B] hover:bg-[#FDEDE8]"
                                    title={t(
                                      "Eliminar al colaborador de la empresa (su cuenta de acceso queda deshabilitada)",
                                      "Remove team member from company (their portal access is disabled)"
                                    )}
                                  >
                                    {t("Eliminar", "Remove")}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Historial Centralizado y Monitoreo en Tiempo Real (H2.3-FE & H2.5-FE) */}
        <div className="modern-card p-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-5 pb-3 border-b border-[#E5EAEF]">
            <div>
              <h2 className="text-base font-bold text-[#2A3547]">
                {t(
                  "Solicitudes y Monitoreo en Tiempo Real (H2.4 / H2.5)",
                  "Requests & Real-Time Monitoring (H2.4 / H2.5)"
                )}
              </h2>
              <p className="text-xs text-[#7C8FAC]">
                {t(
                  "Seguimiento en vivo conectado a Firebase Realtime Database (Solicitada → Asignada → En Camino → En Punto → En Curso → Completado)",
                  "Live tracking connected to Firebase Realtime Database (Requested → Assigned → En Route → Arrived → In Progress → Completed)"
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder={t(
                  "Buscar por folio, origen, destino o conductor...",
                  "Search by ref, origin, destination or driver..."
                )}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="text-xs border border-[#DFE5EF] rounded-[6px] px-3 py-2 bg-white text-[#2A3547] min-w-[240px]"
              />

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="text-xs border border-[#DFE5EF] rounded-[6px] px-3 py-2 bg-white text-[#2A3547]"
              >
                <option value="all">{t("Todos los estados", "All statuses")}</option>
                <option value="pending_approval">{t("Pendiente de Aprobación", "Pending Approval")}</option>
                <option value="available">{t("Buscando Conductor", "Finding Driver")}</option>
                <option value="offered">{t("Ofrecida a un Conductor", "Offered to Driver")}</option>
                <option value="driver_rejected">{t("Rechazada por el Conductor", "Rejected by Driver")}</option>
                <option value="driver_assigned">{t("Conductor Asignado", "Driver Assigned")}</option>
                <option value="dispatched">{t("Despachada (en Viaje)", "Dispatched (In Transit)")}</option>
                <option value="completed">{t("Completada", "Completed")}</option>
                <option value="expired">{t("Vencida", "Expired")}</option>
                <option value="cancelled">{t("Cancelada", "Cancelled")}</option>
              </select>

              <select
                value={periodFilter}
                onChange={(e) => setPeriodFilter(e.target.value as any)}
                className="text-xs border border-[#DFE5EF] rounded-[6px] px-3 py-2 bg-white text-[#2A3547]"
              >
                <option value="week">{t("Últimos 7 días", "Last 7 days")}</option>
                <option value="month">{t("Últimos 30 días", "Last 30 days")}</option>
                <option value="all">{t("Todo el historial", "All history")}</option>
              </select>

              <button
                onClick={() => router.push("/solicitudes/nueva")}
                className="px-3.5 py-2 bg-[#5D87FF] text-white hover:bg-[#4570EA] rounded-[6px] text-xs font-semibold flex items-center space-x-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t("Nueva Solicitud", "New Request")}</span>
              </button>
            </div>
          </div>

          {loadingRequests ? (
            <div className="py-10 text-center text-xs text-[#7C8FAC]">
              {t("Sincronizando solicitudes en tiempo real...", "Syncing requests in real time...")}
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-semibold text-[#5A6A85]">
                {t(
                  "No tienes solicitudes de traslado en este periodo",
                  "You have no ride requests in this period"
                )}
              </p>
              <p className="text-xs text-[#7C8FAC] mt-1 mb-4">
                {t(
                  "Solicita un vehículo SUV, Pick-up Doble Cabina o Microbús con tarifa corporativa garantizada.",
                  "Request an SUV, Double-Cab Pickup, or Minibus with guaranteed corporate pricing."
                )}
              </p>
              <button
                onClick={() => router.push("/solicitudes/nueva")}
                className="px-4 py-2 bg-[#5D87FF] text-white rounded-[6px] text-xs font-semibold"
              >
                {t("Solicitar Primer Traslado", "Request First Ride")}
              </button>
            </div>
          ) : (
            <DualScrollWrapper>
              <table className="w-full min-w-[920px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E5EAEF] text-[#5A6A85] uppercase">
                    <th className="py-3 px-3 font-semibold">{t("Folio / Modalidad", "Ref / Mode")}</th>
                    <th className="py-3 px-3 font-semibold">{t("Centro de Costo", "Cost Center")}</th>
                    <th className="py-3 px-3 font-semibold">{t("Ruta & Paradas", "Route & Stops")}</th>
                    <th className="py-3 px-3 font-semibold">{t("Vehículo & Pasajeros", "Vehicle & Passengers")}</th>
                    <th className="py-3 px-3 font-semibold">{t("Conductor Asignado", "Assigned Driver")}</th>
                    {isCompanyAdmin && (
                      <th className="py-3 px-3 font-semibold text-right">
                        {t("Tarifa USD", "Fare USD")}
                      </th>
                    )}
                    <th className="py-3 px-3 font-semibold text-center">{t("Estado en Vivo", "Live Status")}</th>
                    <th className="py-3 px-3 font-semibold text-right">{t("Monitoreo", "Monitoring")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAEF]">
                  {filteredRequests.map((req) => {
                    const badge = getRequestBadge(req as any);
                    return (
                      <tr
                        key={req.id}
                        className="hover:bg-[#F8FAFC] transition"
                      >
                        <td className="py-3.5 px-3">
                          <span className="font-bold text-[#2A3547] block">
                            {req.folio}
                          </span>
                          <span className="text-[11px] text-[#7C8FAC]">
                            {req.isImmediate ? t("Inmediato", "Immediate") : t("Programado", "Scheduled")} ·{" "}
                            {req.roundTrip ? t("Ida y Vuelta", "Round Trip") : t("Solo Ida", "One Way")}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 font-medium text-[#2A3547]">
                          {req.costCenterName || "General"}
                          {req.travellerName && (
                            <span className="block text-[10px] text-[#5D87FF]">
                              {t("Viajero:", "Traveler:")} {req.travellerName}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 max-w-[260px]">
                          <div className="truncate font-medium text-[#2A3547]">
                            <strong>{t("Origen:", "Origin:")}</strong> {req.origin?.address}
                          </div>
                          {req.stops && req.stops.length > 0 && (
                            <div className="text-[11px] text-[#5D87FF] font-semibold">
                              + {req.stops.length} {t("parada(s) intermedia(s)", "intermediate stop(s)")}
                            </div>
                          )}
                          <div className="truncate text-[#7C8FAC]">
                            <strong>{t("Destino:", "Destination:")}</strong> {req.destination?.address}
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          <span className="px-2 py-0.5 rounded bg-[#ECF2FF] text-[#5D87FF] font-bold uppercase text-[10px]">
                            {(req.categoryName || req.vehicleCategory || t("Sin categoría", "Uncategorized")).toUpperCase()} · {req.passengersCount} pax
                          </span>
                          {req.hasCargo && (
                            <span className="block text-[10px] text-[#FFAE1F] font-semibold mt-0.5">
                              {t("Con Carga / Equipaje", "With Cargo / Luggage")}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-3">
                          {req.assignedDriverName ? (
                            <div>
                              <span className="font-semibold text-[#2A3547] block">
                                {req.assignedDriverName}
                              </span>
                              <span className="text-[11px] text-[#7C8FAC]">
                                {req.assignedVehiclePlate}
                                {req.assignedDriverPhone
                                  ? ` · ${req.assignedDriverPhone}`
                                  : ""}
                              </span>
                            </div>
                          ) : req.status === "driver_assigned" ||
                            req.status === "dispatched" ||
                            req.status === "completed" ||
                            Boolean(req.assignedVehicleId || req.assignedDriverId) ? (
                            <div>
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#ECF2FF] border border-[#5D87FF]/40 text-[#4570EA] text-[11px] font-semibold">
                                {t("Conductor asignado", "Driver assigned")}
                              </span>
                              {req.assignedVehiclePlate ? (
                                <span className="block text-[11px] text-[#7C8FAC] mt-0.5">
                                  {req.assignedVehiclePlate}
                                </span>
                              ) : (
                                <span className="block text-[10px] text-[#7C8FAC] mt-0.5">
                                  {t("Unidad confirmada", "Vehicle confirmed")}
                                </span>
                              )}
                            </div>
                          ) : req.status === "cancelled" ||
                            req.status === "expired" ? (
                            <span className="text-[11px] text-[#7C8FAC]">—</span>
                          ) : (
                            <span className="inline-block px-2 py-0.5 rounded border border-[#FFAE1F]/50 text-[#D97706] text-[11px] font-semibold">
                              {req.status === "available" ||
                              req.status === "offered" ||
                              req.status === "driver_rejected"
                                ? t("Buscando conductor...", "Finding driver...")
                                : req.status === "pending_approval"
                                ? t("Pendiente de aprobación", "Pending approval")
                                : t("Sin asignar", "Unassigned")}
                            </span>
                          )}
                        </td>
                        {isCompanyAdmin && (
                          <td className="py-3.5 px-3 text-right">
                            <span className="font-bold text-[#2A3547] block">
                              $
                              {Number(
                                req.finalAmount ??
                                  req.tariffApplied?.calculatedAmount ??
                                  0
                              ).toFixed(2)}
                            </span>
                            <span className="text-[10px] text-[#7C8FAC]">
                              {Number.isFinite(req.estimatedDistanceKm)
                                ? `${req.estimatedDistanceKm} km`
                                : t("s/d", "N/A")}
                            </span>
                          </td>
                        )}
                        <td className="py-3.5 px-3 text-center">
                          <span
                            className={`inline-flex px-2.5 py-1 rounded-[5px] text-[11px] font-bold ${badge.bg} ${badge.text}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <button
                            onClick={() => setSelectedRequest(req)}
                            className="inline-flex items-center space-x-1 px-3 py-1.5 border border-[#5D87FF] text-[#5D87FF] hover:bg-[#ECF2FF] rounded-[6px] font-semibold cursor-pointer transition"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{t("Monitorear", "Track")}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </DualScrollWrapper>
          )}
        </div>

        {/* Expediente Fiscal de la Empresa */}
        {company && (
          <div className="modern-card p-6 sm:p-7">
            <div className="flex items-center justify-between mb-5 pb-3 border-b border-[#E5EAEF]">
              <div className="flex items-center space-x-2">
                <FileText className="w-5 h-5 text-[#5D87FF]" />
                <h2 className="text-base font-bold text-[#2A3547]">
                  {t(
                    `Expediente Fiscal y Condición Comercial (${company.nit})`,
                    `Tax Record & Commercial Terms (${company.nit})`
                  )}
                </h2>
              </div>
              <span className="text-xs text-[#7C8FAC]">
                {t("Condición:", "Terms:")}{" "}
                <strong className="text-[#2A3547]">
                  {company.paymentCondition}
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
              <div>
                <span className="text-[#7C8FAC] uppercase font-semibold block">
                  {t("Razón Social", "Legal Name")}
                </span>
                <span className="font-bold text-[#2A3547] mt-0.5 block">
                  {company.legalName}
                </span>
              </div>
              <div>
                <span className="text-[#7C8FAC] uppercase font-semibold block">
                  {t("Contacto Principal", "Primary Contact")}
                </span>
                <span className="font-bold text-[#2A3547] mt-0.5 block">
                  {company.contactPerson || company.contactName} ·{" "}
                  {company.contactPhone || company.phone}
                </span>
              </div>
              <div>
                <span className="text-[#7C8FAC] uppercase font-semibold block">
                  {t("Dirección Fiscal", "Tax Address")}
                </span>
                <span className="font-bold text-[#2A3547] mt-0.5 block">
                  {company.contactAddress || company.address}
                </span>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Drawer Lateral de Monitoreo en Tiempo Real */}
      {liveSelectedRequest && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex justify-end"
          onClick={() => setSelectedRequest(null)}
        >
          <div
            className="bg-white w-full max-w-[520px] h-full p-6 shadow-2xl space-y-5 overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-[#E5EAEF] pb-3">
              <div>
                <h3 className="text-xl font-bold text-[#2A3547]">
                  {liveSelectedRequest.folio}
                </h3>
                <p className="text-xs text-[#7C8FAC]">
                  {company?.tradeName || liveSelectedRequest.companyName} · {t("CC:", "CC:")}{" "}
                  {liveSelectedRequest.costCenterName || "General"}
                </p>
              </div>
              <div className="flex items-center space-x-2">
                {(() => {
                  const badge = getRequestBadge(liveSelectedRequest as any);
                  return (
                    <span
                      className={`inline-flex px-2.5 py-1 rounded-[5px] text-[11px] font-bold ${badge.bg} ${badge.text}`}
                    >
                      {badge.label}
                    </span>
                  );
                })()}
                <button
                  onClick={() => setSelectedRequest(null)}
                  className="text-xs text-[#7C8FAC] hover:text-[#2A3547] font-bold px-2 py-1"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Mapa de Monitoreo en Vivo */}
            <div>
              <span className="text-xs font-bold text-[#2A3547] block mb-2">
                {t(
                  "Monitoreo en Vivo de Ruta y Unidad (Google Maps API)",
                  "Live Route & Vehicle Tracking (Google Maps API)"
                )}
              </span>
              <GoogleTripTrackingMap
                origin={liveSelectedRequest.origin}
                destination={liveSelectedRequest.destination}
                stops={liveSelectedRequest.stops}
                driverLocation={driverTelemetry}
                driverName={liveSelectedRequest.assignedDriverName}
                vehiclePlate={liveSelectedRequest.assignedVehiclePlate}
                height="220px"
              />
            </div>

            {/* Línea de Tiempo de Estados en Vivo */}
            <div>
              <span className="text-xs font-bold text-[#2A3547] block mb-2">
                {t(
                  "Línea de Tiempo en Vivo (Sincronizada con Realtime Database)",
                  "Live Timeline (Synced with Realtime Database)"
                )}
              </span>
              <div className="bg-[#F8FAFC] p-4 rounded-[8px] border border-[#E5EAEF] space-y-2.5">
                {(liveSelectedRequest.status === "cancelled" ||
                  liveSelectedRequest.status === "expired") && (
                  <div
                    className={`p-3 rounded-[7px] border text-xs font-semibold ${
                      liveSelectedRequest.status === "expired"
                        ? "bg-[#F3F0FF] border-[#7C3AED]/40 text-[#5B21B6]"
                        : "bg-[#FDEDE8] border-[#FA896B]/50 text-[#B91C1C]"
                    }`}
                  >
                    {liveSelectedRequest.status === "expired"
                      ? t(
                          "Reserva vencida: llegó la fecha límite sin ejecutarse y el techo se liberó.",
                          "Reservation expired: the deadline passed without dispatch and the cap was released."
                        )
                      : t(
                          "Reserva cancelada: no se ejecutó y el techo comprometido se liberó.",
                          "Reservation cancelled: it was not executed and the committed cap was released."
                        )}
                  </div>
                )}
                {LIFECYCLE_STEPS.map((st, idx) => {
                  const activeStepIdx = getLifecycleStepIndex(
                    liveSelectedRequest.status
                  );
                  const isCompletedStep =
                    liveSelectedRequest.status === "completed" ||
                    idx < activeStepIdx;
                  const isCurrentStep =
                    liveSelectedRequest.status !== "completed" &&
                    idx === activeStepIdx;
                  return (
                    <div key={st.status}>
                      <div className="flex items-center space-x-3">
                        <div
                          className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                            isCompletedStep || isCurrentStep
                              ? "bg-[#5D87FF] text-white"
                              : "bg-[#94A3B8] text-white"
                          }`}
                        >
                          {isCompletedStep ? "✓" : idx + 1}
                        </div>
                        <span
                          className={`text-xs ${
                            isCompletedStep || isCurrentStep
                              ? "font-bold text-[#2A3547]"
                              : "text-[#7C8FAC]"
                          }`}
                        >
                          {isEn ? st.labelEn : st.label}
                        </span>
                      </div>
                      {idx < LIFECYCLE_STEPS.length - 1 && (
                        <div className="ml-3 h-3 w-px bg-[#CBD5E1] my-0.5" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {(liveSelectedRequest.status === "available" ||
              liveSelectedRequest.status === "driver_rejected") &&
              (liveSelectedRequest.notes ||
                (liveSelectedRequest as any).interruptionReason) && (
                <div className="p-3 rounded-[7px] bg-[#FEF5E5] border border-[#FFAE1F]/50 text-xs text-[#92400E]">
                  <strong className="block mb-0.5">
                    {t(
                      "Incidencia en ruta reportada (CF-87 · Reasignando unidad):",
                      "En-route incident reported (CF-87 · Reassigning vehicle):"
                    )}
                  </strong>
                  <span>
                    {(liveSelectedRequest as any).interruptionReason ||
                      liveSelectedRequest.notes}
                  </span>
                </div>
              )}

            {/* Información de Conductor y Ruta */}
            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-[7px] bg-[#ECF2FF] flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase font-bold text-[#5D87FF] block">
                    {t("Conductor y Unidad Asignada", "Assigned Driver & Vehicle")}
                  </span>
                  <span className="font-bold text-[#2A3547] text-sm">
                    {liveSelectedRequest.assignedDriverName
                      ? liveSelectedRequest.assignedDriverName
                      : liveSelectedRequest.status === "driver_assigned" ||
                        liveSelectedRequest.status === "dispatched" ||
                        liveSelectedRequest.status === "completed" ||
                        Boolean(
                          liveSelectedRequest.assignedVehicleId ||
                            liveSelectedRequest.assignedDriverId
                        )
                      ? t("Conductor y unidad confirmados", "Driver & vehicle confirmed")
                      : liveSelectedRequest.status === "pending_approval"
                      ? t("Pendiente de aprobación administrativa", "Pending administrative approval")
                      : liveSelectedRequest.status === "cancelled" ||
                        liveSelectedRequest.status === "expired"
                      ? t("Sin conductor asignado", "No driver assigned")
                      : t("Pendiente de asignación por despacho", "Pending dispatch assignment")}
                  </span>
                  {liveSelectedRequest.assignedVehiclePlate ? (
                    <span className="block text-[#5A6A85]">
                      {t("Placa:", "Plate:")} {liveSelectedRequest.assignedVehiclePlate}
                      {liveSelectedRequest.assignedDriverPhone
                        ? ` · ${t("Tel:", "Phone:")} ${liveSelectedRequest.assignedDriverPhone}`
                        : ""}
                    </span>
                  ) : !liveSelectedRequest.assignedDriverName &&
                    (liveSelectedRequest.status === "driver_assigned" ||
                      liveSelectedRequest.status === "dispatched") ? (
                    <span className="block text-[#5A6A85]">
                      {t(
                        "Unidad confirmada por despacho para este servicio.",
                        "Vehicle confirmed by dispatch for this service."
                      )}
                    </span>
                  ) : null}
                </div>
                <Car className="w-6 h-6 text-[#5D87FF]" />
              </div>

              {/* Telemetría GPS en Vivo */}
              {driverTelemetry?.lat && driverTelemetry?.lng ? (
                <div className="p-3 rounded-[8px] bg-[#E6FFFA] border border-[#13DEB9]/30 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#13DEB9] opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#0D9488]"></span>
                      </span>
                      <span className="text-[11px] font-bold text-[#0D9488] uppercase tracking-wide">
                        {t(
                          "GPS en Vivo (Firebase Realtime Database)",
                          "Live GPS (Firebase Realtime Database)"
                        )}
                      </span>
                    </div>
                    <span className="text-[10px] text-[#0D9488] font-semibold">
                      {driverTelemetry.status
                        ? `${t("Estado:", "Status:")} ${driverTelemetry.status}`
                        : t("Transmitiendo", "Streaming")}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#2A3547] pt-1">
                    <span>
                      {t("Coords:", "Coords:")}{" "}
                      <strong>
                        {driverTelemetry.lat.toFixed(5)},{" "}
                        {driverTelemetry.lng.toFixed(5)}
                      </strong>
                      {driverTelemetry.speed !== undefined &&
                        ` · ${t("Vel:", "Speed:")} ${driverTelemetry.speed} km/h`}
                    </span>
                    <a
                      href={`https://www.google.com/maps?q=${driverTelemetry.lat},${driverTelemetry.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-bold text-[#5D87FF] hover:underline flex items-center space-x-1"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>{t("Abrir en Maps", "Open in Maps")}</span>
                    </a>
                  </div>
                </div>
              ) : liveSelectedRequest.assignedDriverId ? (
                <div className="p-2.5 rounded-[7px] bg-[#F8FAFC] border border-[#E5EAEF] text-[11px] text-[#7C8FAC] flex items-center justify-between">
                  <span>
                    {t(
                      "Conectado a Firebase RTDB (monitoreando conductor...)",
                      "Connected to Firebase RTDB (tracking driver...)"
                    )}
                  </span>
                  <Clock className="w-3.5 h-3.5 animate-spin text-[#7C8FAC]" />
                </div>
              ) : null}

              <div className="pt-2 border-t border-[#E5EAEF] space-y-2.5">
                <div>
                  <span className="text-[10px] uppercase text-[#7C8FAC] font-bold block">
                    {t("ORIGEN", "ORIGIN")}
                  </span>
                  <span className="font-bold text-[#2A3547]">
                    {liveSelectedRequest.origin?.address}
                  </span>
                </div>

                {liveSelectedRequest.stops &&
                  liveSelectedRequest.stops.length > 0 && (
                    <div>
                      <span className="text-[10px] uppercase text-[#5D87FF] font-bold block">
                        {t("PARADAS INTERMEDIAS", "INTERMEDIATE STOPS")} ({liveSelectedRequest.stops.length})
                      </span>
                      {liveSelectedRequest.stops.map((s, i) => (
                        <span key={i} className="block text-[#2A3547]">
                          {i + 1}. {s.address}
                        </span>
                      ))}
                    </div>
                  )}

                <div>
                  <span className="text-[10px] uppercase text-[#7C8FAC] font-bold block">
                    {t("DESTINO", "DESTINATION")} (
                    {liveSelectedRequest.roundTrip
                      ? t("IDA Y VUELTA", "ROUND TRIP")
                      : t("SOLO IDA", "ONE WAY")}
                    )
                  </span>
                  <span className="font-bold text-[#2A3547]">
                    {liveSelectedRequest.destination?.address}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <span className="text-[10px] uppercase text-[#7C8FAC] font-bold block">
                      {t("PASAJEROS", "PASSENGERS")} ({liveSelectedRequest.passengersCount})
                    </span>
                    <span className="font-bold text-[#2A3547]">
                      {(liveSelectedRequest.passengerNames || []).join(", ") ||
                        liveSelectedRequest.travellerName ||
                        liveSelectedRequest.requestedByName ||
                        t("Coordinador Corporativo", "Corporate Coordinator")}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase text-[#7C8FAC] font-bold block">
                      {t("CARGA / EQUIPAJE", "CARGO / LUGGAGE")}
                    </span>
                    <span className="font-bold text-[#2A3547]">
                      {liveSelectedRequest.hasCargo
                        ? liveSelectedRequest.cargoDescription || t("Sí incluye carga", "Includes cargo")
                        : t("Sin carga especial", "No special cargo")}
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-[8px] bg-[#E6FFFA] border border-[#13DEB9]/40">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#0D9488] text-xs">
                    {t("Tarifa Oficial Aplicada:", "Official Applied Fare:")} $
                    {Number(
                      liveSelectedRequest.finalAmount ??
                        liveSelectedRequest.tariffApplied?.calculatedAmount ??
                        0
                    ).toFixed(2)}{" "}
                    USD
                  </span>
                </div>
                <span className="text-[11px] text-[#0F766E] block mt-0.5">
                  {t("Categoría:", "Category:")}{" "}
                  {(liveSelectedRequest.categoryName ||
                    liveSelectedRequest.vehicleCategory ||
                    t("Sin categoría", "Uncategorized")
                  ).toUpperCase()}{" "}
                  · {t("Distancia facturable:", "Billable distance:")}{" "}
                  {Number.isFinite(liveSelectedRequest.estimatedDistanceKm)
                    ? `${liveSelectedRequest.estimatedDistanceKm} km`
                    : t("s/d", "N/A")}{" "}
                  ·{" "}
                  {liveRateKnown
                    ? `${t("Tarifa/km:", "Rate/km:")} $${Number(liveRatePerKm).toFixed(2)}`
                    : t("Tarifa por km pendiente de cotización", "Rate/km pending quote")}
                  {liveMinFareKnown
                    ? ` · ${t("Mínimo:", "Minimum:")} $${Number(liveMinFare).toFixed(2)}`
                    : ""}
                </span>
              </div>

              {/* Bitácora de Eventos e Incidencias */}
              <div className="pt-3 border-t border-[#E5EAEF] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#2A3547]">
                    {t(
                      `Incidencias del Traslado (${tripIncidents.length}) y Bitácora (CF-61 / CF-63)`,
                      `Trip Incidents (${tripIncidents.length}) & Audit Log (CF-61 / CF-63)`
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowIncidentForm((v) => !v)}
                    className="text-[11px] font-bold text-[#FA896B] bg-[#FDEDE8] px-2.5 py-1 rounded cursor-pointer"
                  >
                    {showIncidentForm
                      ? t("Ocultar formulario", "Hide form")
                      : t("+ Reportar Incidencia", "+ Report Incident")}
                  </button>
                </div>

                {showIncidentForm && (
                  <form
                    onSubmit={handleReportIncident}
                    className="p-3 bg-[#FFF8F6] border border-[#FA896B]/40 rounded-[7px] space-y-2"
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-[#5A6A85] mb-1">
                          {t("Tipo (CF-62)", "Type (CF-62)")}
                        </label>
                        <select
                          value={incidentType}
                          onChange={(e) =>
                            setIncidentType(e.target.value as IncidentType)
                          }
                          className="w-full border border-[#DFE5EF] rounded px-2 py-1 bg-white text-xs"
                        >
                          <option value="driver_no_show">{t("Conductor no llegó", "Driver no-show")}</option>
                          <option value="passenger_no_show">{t("Pasajero no llegó", "Passenger no-show")}</option>
                          <option value="route_deviation">{t("Desvío de ruta", "Route deviation")}</option>
                          <option value="breakdown">{t("Falla mecánica", "Mechanical breakdown")}</option>
                          <option value="accident">{t("Accidente", "Accident")}</option>
                          <option value="safety">{t("Seguridad", "Safety")}</option>
                          <option value="payment">{t("Facturación / Cobro", "Billing / Payment")}</option>
                          <option value="other">{t("Otro", "Other")}</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-[#5A6A85] mb-1">
                          {t("Severidad", "Severity")}
                        </label>
                        <select
                          value={incidentSeverity}
                          onChange={(e) =>
                            setIncidentSeverity(
                              e.target.value as IncidentSeverity
                            )
                          }
                          className="w-full border border-[#DFE5EF] rounded px-2 py-1 bg-white text-xs"
                        >
                          <option value="low">{t("Baja", "Low")}</option>
                          <option value="medium">{t("Media", "Medium")}</option>
                          <option value="high">{t("Alta", "High")}</option>
                          <option value="critical">{t("Crítica", "Critical")}</option>
                        </select>
                      </div>
                    </div>
                    <textarea
                      rows={2}
                      placeholder={t(
                        "Describe lo ocurrido (nota: reportar no cancela el viaje ni libera el techo — D-09)...",
                        "Describe what happened (note: reporting does not cancel the ride or release the cap — D-09)..."
                      )}
                      value={incidentDesc}
                      onChange={(e) => setIncidentDesc(e.target.value)}
                      className="w-full border border-[#DFE5EF] rounded px-2.5 py-1.5 bg-white text-xs"
                      required
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={reportingIncident}
                        className="px-3 py-1 bg-[#FA896B] text-white font-bold rounded text-xs cursor-pointer disabled:opacity-50"
                      >
                        {reportingIncident
                          ? t("Enviando...", "Submitting...")
                          : t("Registrar Incidencia", "Submit Incident")}
                      </button>
                    </div>
                  </form>
                )}

                {tripIncidents.length > 0 && (
                  <div className="space-y-1.5">
                    {tripIncidents.map((inc) => (
                      <div
                        key={inc.incidentId}
                        className="p-2.5 rounded bg-[#F8FAFC] border border-[#E5EAEF] text-[11px]"
                      >
                        <div className="flex items-center justify-between font-bold text-[#2A3547]">
                          <span>
                            {inc.type.toUpperCase()} · {t("Severidad:", "Severity:")} {inc.severity}
                          </span>
                          <span className="text-[#5D87FF]">{inc.status}</span>
                        </div>
                        <p className="text-[#5A6A85] mt-0.5">{inc.description}</p>
                        {inc.resolutionNote && (
                          <p className="text-[#0D9488] font-semibold mt-0.5">
                            {t("Resolución", "Resolution")} ({inc.resolutionCode}): {inc.resolutionNote}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {tripEvents.length > 0 && (
                  <div className="p-3 rounded-[7px] bg-[#F8FAFC] border border-[#E5EAEF] space-y-1 max-h-36 overflow-y-auto">
                    <span className="text-[10px] font-bold uppercase text-[#7C8FAC] block">
                      {t("BITÁCORA DE AUDITORÍA DEL SERVIDOR", "SERVER AUDIT LOG")} (CF-61 · {tripEvents.length})
                    </span>
                    {tripEvents.map((ev) => (
                      <div
                        key={ev.eventId}
                        className="text-[11px] text-[#5A6A85] flex justify-between"
                      >
                        <span>
                          • <strong>{ev.eventType}</strong>:{" "}
                          {ev.fromStatus ? `${ev.fromStatus} → ` : ""}
                          {ev.toStatus || ""} ({ev.actorType || "system"})
                        </span>
                        <span className="text-[10px] text-[#7C8FAC]">
                          {ev.at
                            ? new Date(ev.at).toLocaleTimeString(isEn ? "en-US" : "es-SV")
                            : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end space-x-2 pt-3 border-t border-[#E5EAEF]">
              {isCompanyCancellableStatus(liveSelectedRequest.status) && (
                <button
                  onClick={() => handleCancelRequest(liveSelectedRequest.id)}
                  disabled={companyRole !== "operator" && companyRole !== "company_admin"}
                  title={
                    companyRole !== "operator" && companyRole !== "company_admin"
                      ? t(
                          "La cancelación corporativa está restringida a usuarios con rol Operador o Administrador de Empresa",
                          "Corporate cancellation is restricted to Operator or Company Admin roles"
                        )
                      : undefined
                  }
                  className={`px-3.5 py-2 rounded-[6px] text-xs font-bold flex items-center space-x-1 ${
                    companyRole !== "operator" && companyRole !== "company_admin"
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed"
                      : "bg-[#FDEDE8] text-[#FA896B] cursor-pointer"
                  }`}
                >
                  <XCircle className="w-4 h-4" />
                  <span>{t("Cancelar Solicitud", "Cancel Request")}</span>
                </button>
              )}
              <button
                onClick={() => setSelectedRequest(null)}
                className="px-4 py-2 bg-[#5D87FF] text-white rounded-[6px] text-xs font-bold cursor-pointer"
              >
                {t("Cerrar", "Close")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Solicitar Nuevo Centro de Costo */}
      {showRequestCCModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E5EAEF] pb-3">
              <div>
                <h3 className="text-base font-bold text-[#2A3547]">
                  {t("Solicitar Centro de Costo (CF-84)", "Request Cost Center (CF-84)")}
                </h3>
                <p className="text-xs text-[#7C8FAC]">
                  {t(
                    "Envía una solicitud a la plataforma de Lilo para habilitar una nueva partida presupuestaria",
                    "Submit a request to Lilo platform to enable a new budget cost center"
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRequestCCModal(false)}
                className="text-[#7C8FAC] hover:text-[#2A3547] text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleRequestNewCostCentre} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-[#2A3547] block mb-1">
                  {t("Nombre Propuesto del Centro *", "Proposed Cost Center Name *")}
                </label>
                <input
                  type="text"
                  required
                  placeholder={t("Ej: Operaciones Puerto Acajutla", "e.g., Acajutla Port Operations")}
                  value={proposedCCName}
                  onChange={(e) => setProposedCCName(e.target.value)}
                  className="w-full border border-[#DFE5EF] rounded px-3 py-2 bg-white text-xs"
                />
              </div>

              <div>
                <label className="font-bold text-[#2A3547] block mb-1">
                  {t("Techo Presupuestario Propuesto (USD)", "Proposed Budget Cap (USD)")}
                </label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  placeholder={t("Opcional. Vacío = SIN TECHO", "Optional. Empty = NO CAP")}
                  value={proposedCCBudget}
                  onChange={(e) => setProposedCCBudget(e.target.value)}
                  className="w-full border border-[#DFE5EF] rounded px-3 py-2 bg-white text-xs"
                />
                <span className="text-[10px] text-[#7C8FAC] block mt-0.5">
                  {t("Hereda la cadencia de cobro de la empresa", "Inherits company billing cadence")} (
                  {CADENCE_LABELS_MAP[company?.billingPeriod || "monthly"]
                    ? isEn
                      ? CADENCE_LABELS_MAP[company?.billingPeriod || "monthly"].en
                      : CADENCE_LABELS_MAP[company?.billingPeriod || "monthly"].es
                    : company?.billingPeriod || "monthly"}
                  )
                </span>
              </div>

              <div className="flex justify-end space-x-2 pt-2 border-t border-[#E5EAEF]">
                <button
                  type="button"
                  onClick={() => setShowRequestCCModal(false)}
                  className="px-3.5 py-2 border border-[#DFE5EF] rounded text-xs font-semibold text-[#5A6A85]"
                >
                  {t("Cancelar", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={requestingCC}
                  className="px-4 py-2 bg-[#5D87FF] text-white rounded text-xs font-bold disabled:opacity-50"
                >
                  {requestingCC ? t("Enviando...", "Submitting...") : t("Enviar Solicitud", "Submit Request")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Invitar Colaborador */}
      {isCompanyAdmin && showInviteUserModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-[#E5EAEF] max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E5EAEF] pb-3">
              <div className="flex items-center space-x-2">
                <div className="w-8 h-8 rounded-lg bg-[#ECF2FF] flex items-center justify-center text-[#5D87FF]">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#2A3547]">
                    {t("Invitar Empleado al Portal B2B", "Invite Employee to B2B Portal")}
                  </h3>
                  <p className="text-xs text-[#7C8FAC]">
                    {company?.tradeName || company?.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowInviteUserModal(false)}
                className="text-[#7C8FAC] hover:text-[#2A3547] text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleInviteUser} className="space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-[#2A3547] block mb-1">
                  {t("Correo Electrónico Corporativo *", "Corporate Email Address *")}
                </label>
                <input
                  type="email"
                  required
                  placeholder={t("ejemplo@empresa.com", "example@company.com")}
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="w-full border border-[#DFE5EF] rounded px-3 py-2 bg-white text-xs font-mono"
                />
                <span className="text-[10px] text-[#7C8FAC] block mt-0.5">
                  {t(
                    "El colaborador recibirá la invitación oficial en este correo.",
                    "The team member will receive the official invitation at this email."
                  )}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-[#2A3547] block mb-1">
                    {t("Nombre", "First Name")}
                  </label>
                  <input
                    type="text"
                    placeholder="Carlos"
                    value={inviteFirstName}
                    onChange={(e) => setInviteFirstName(e.target.value)}
                    className="w-full border border-[#DFE5EF] rounded px-3 py-2 bg-white text-xs"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#2A3547] block mb-1">
                    {t("Apellido", "Last Name")}
                  </label>
                  <input
                    type="text"
                    placeholder="Mendoza"
                    value={inviteLastName}
                    onChange={(e) => setInviteLastName(e.target.value)}
                    className="w-full border border-[#DFE5EF] rounded px-3 py-2 bg-white text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-[#2A3547] block mb-1">
                  {t("Rol Corporativo B2B *", "B2B Corporate Role *")}
                </label>
                <select
                  value={inviteRole}
                  onChange={(e) =>
                    setInviteRole(e.target.value as "operador" | "company_admin")
                  }
                  className="w-full border border-[#DFE5EF] rounded px-3 py-2 bg-white text-xs"
                >
                  <option value="operador">
                    {t(
                      "Operador de Traslados (Cotizaciones, reservas y monitoreo)",
                      "Ride Operator (Quotes, bookings and tracking)"
                    )}
                  </option>
                  <option value="company_admin">
                    {t(
                      "Administrador de Empresa (Facturación, centros de costo y equipo)",
                      "Company Admin (Billing, cost centers and team)"
                    )}
                  </option>
                </select>
              </div>

              <div className="bg-[#F8FAFD] border border-[#DFE5EF] rounded-lg p-3 text-[11px] text-[#5A6A85] space-y-1">
                <p className="font-semibold text-[#2A3547] flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#5D87FF]" />
                  <span>{t("Seguridad de Acceso Lilo B2B (D-22 / CF-39)", "Lilo B2B Access Security (D-22 / CF-39)")}</span>
                </p>
                <p>
                  {t(
                    "No se generan contraseñas temporales. El empleado recibirá un enlace de un solo uso para establecer su contraseña en ",
                    "No temporary passwords are generated. The employee will receive a one-time link to set their password at "
                  )}
                  <span className="font-mono text-[#5D87FF]">/establecer-clave</span>.
                </p>
              </div>

              <div className="flex justify-end space-x-2 pt-2 border-t border-[#E5EAEF]">
                <button
                  type="button"
                  onClick={() => setShowInviteUserModal(false)}
                  className="px-3.5 py-2 border border-[#DFE5EF] rounded text-xs font-semibold text-[#5A6A85]"
                >
                  {t("Cancelar", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={invitingUser}
                  className="px-4 py-2 bg-[#5D87FF] hover:bg-[#4570EA] text-white rounded text-xs font-bold disabled:opacity-50 flex items-center space-x-1.5 cursor-pointer"
                >
                  {invitingUser ? (
                    <span>{t("Enviando invitación...", "Sending invitation...")}</span>
                  ) : (
                    <>
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{t("Enviar Invitación Oficial", "Send Official Invitation")}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
