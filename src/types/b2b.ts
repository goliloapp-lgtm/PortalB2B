import { Timestamp } from "firebase/firestore";

export type PaymentCondition =
  | "cash"
  | "transfer"
  | "card"
  | "immediate"
  | "credit15"
  | "credit30"
  | "credit_15"
  | "credit_30";

export type BillingPeriodId =
  | "daily"
  | "weekly"
  | "semi-monthly"
  | "monthly"
  | "biweekly";

export type CompanyStatus = "active" | "suspended" | "inactive";

export interface B2BCompany {
  id: string;
  name?: string;
  tradeName: string;
  legalName: string;
  nit: string;
  nrc: string;
  contactName: string;
  contactPerson?: string;
  phone: string;
  contactPhone?: string;
  /** Los campos de contacto del contrato. El documento los guarda así, y el panel
   * los escribe con esos nombres; `phone`/`address`/`email`/`whatsapp` son legacy. */
  contactAddress?: string;
  contactWhatsapp?: string;
  contactEmail?: string;
  whatsapp: string;
  email: string;
  address: string;
  paymentCondition: PaymentCondition;
  billingPeriod?: BillingPeriodId | null;
  negotiatedFareRate?: number;
  validFrom?: Timestamp | any;
  creditLimit?: number | null;
  requiresInvoice: boolean;
  requiresCCF: boolean;
  allowsImmediateTrips?: boolean;
  allowsScheduledTrips?: boolean;
  minimumBookingLeadMinutes?: number;
  balance: number;
  status: CompanyStatus;
  countryId: "SV" | "sv" | string;
  authUid?: string;
  mustChangePassword?: boolean;
  passwordUpdatedAt?: Timestamp | any;
  createdAt?: Timestamp | any;
  updatedAt?: Timestamp | any;
}

export interface CostCenter {
  id: string;
  code?: string;
  name: string;
  department: string;
  /** null o ausente = SIN LÍMITE (CF-23) */
  budgetLimit: number | null;
  monthlyBudget?: number | null;
  budgetPeriod?: string;
  budgetWindowPeriod?: string;
  budgetPeriodPending?: {
    budgetPeriod: string;
    effectiveFromMs: number;
  };
  spent: number;
  reserved?: number;
  budgetWindowStart?: number | null;
  status: "active" | "inactive";
  createdAt?: Timestamp | any;
}

export interface LimitRequest {
  id?: string;
  companyId: string;
  costCenterId?: string | null;
  requestedLimit: number | null;
  previousLimit?: number | null;
  reason?: string;
  requestedByUid?: string;
  requestedByEmail?: string;
  status: "pending" | "approved" | "applied" | "rejected";
  createdAt?: Timestamp | any;
}

export interface B2BTraveller {
  id: string;
  companyId: string;
  name?: string;
  fullName: string;
  email?: string;
  phone: string;
  department?: string;
  costCenterId?: string;
  notes?: string;
  active?: boolean;
  status?: "active" | "inactive";
  createdAt?: Timestamp | any;
}

export interface TripLegInput {
  distance: number;
  durationMinutes: number;
}

export interface FrozenFareBreakdown {
  baseFare: number;
  distanceCharge: number;
  timeCharge: number;
  bookingFee: number;
  minimumApplied: boolean;
  subtotal: number;
  commissionAmount: number;
  driverEarning: number;
  totalFare: number;
  currency: string;
  distanceUnit: "mi" | "km";
  chargedDistance?: number;
  legCount?: number;
}

/**
 * Los estados que el backend escribe hoy en `scheduledTrips`.
 *
 * Es el vocabulario de `functions/src/b2b/scheduledTripStatus.ts`: el backend no
 * escribe ningún otro. La consola los muestra tal cual (`src/lib/tripStatus.ts`).
 */
export type B2BRequestStatus =
  | "pending_approval"
  | "available"
  | "offered"
  | "driver_rejected"
  | "driver_assigned"
  | "dispatched"
  | "completed"
  | "expired"
  | "cancelled";

/**
 * @deprecated Vocabulario del espejo legado `b2bRequests` y de la UI anterior
 * (F7, 2026-11-13). Ninguna reserva nueva escribe estos valores: `requested`,
 * `seeking_driver`, `confirmed`, `assigned`, `enRoute`, `driverArrived`,
 * `inService`, `arrived`, `invoiced` y `rejected` son sólo historia. Existe para
 * tipar documentos viejos que todavía se leen, no para escribir.
 */
export type LegacyB2BRequestStatus =
  | "requested"
  | "seeking_driver"
  | "confirmed"
  | "assigned"
  | "enRoute"
  | "driverArrived"
  | "inService"
  | "arrived"
  | "invoiced"
  | "rejected";

/** Lo que puede traer un documento, nuevo o heredado. Nada más. */
export type B2BAnyRequestStatus = B2BRequestStatus | LegacyB2BRequestStatus;

export type VehicleCategory = "suv" | "pickup" | "microbus";
export type B2BVehicleType = VehicleCategory;

export interface RoutePoint {
  address: string;
  lat?: number;
  lng?: number;
  reference?: string;
}

export type GeoLocation = RoutePoint;

export interface B2BServiceRequest {
  id: string;
  folio: string;
  tripId?: string;
  countryId: string;
  companyId: string;
  companyName: string;
  costCenterId?: string;
  costCenterName?: string;
  requestedByUid: string;
  requestedByName: string;
  travellerId?: string;
  travellerName?: string;
  passengersCount: number;
  passengerNames?: string[];
  passengerPhone?: string;
  vehicleCategory: VehicleCategory;
  hasCargo: boolean;
  cargoDescription?: string;
  origin: RoutePoint;
  stops?: RoutePoint[];
  destination: RoutePoint;
  legs?: TripLegInput[];
  roundTrip: boolean;
  scheduledAt: string | Timestamp | any;
  isImmediate: boolean;
  estimatedDistanceKm: number;
  estimatedDurationMinutes?: number;
  tariffApplied: {
    category: VehicleCategory;
    ratePerKm: number;
    minFare: number;
    baseDistanceKm: number;
    calculatedAmount: number;
  };
  fareBreakdown?: FrozenFareBreakdown;
  finalAmount?: number;
  assignedDriverId?: string;
  assignedDriverName?: string;
  assignedDriverPhone?: string;
  assignedVehicleId?: string;
  assignedVehiclePlate?: string;
  status: B2BAnyRequestStatus;
  notes?: string;
  createdAt?: Timestamp | any;
  updatedAt?: Timestamp | any;
  completedAt?: Timestamp | any;
}

export type B2BRequest = B2BServiceRequest;

