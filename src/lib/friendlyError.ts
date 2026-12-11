/**
 * Convierte cualquier error técnico (Firebase Auth, Cloud Functions HttpsError,
 * Firestore, red o validaciones) en un mensaje claro, amable y en español
 * comprensible para cualquier usuario no técnico.
 */
/**
 * La negativa P4: la reserva no entra en el techo del centro de costo.
 *
 * El servidor la cuenta entera —techo, consumido, retenido y lo que pide la
 * reserva— en inglés. El empleado de la empresa necesita esos números para saber
 * qué hacer: pedir que amplíen el techo, esperar a que se libere una reserva o
 * elegir un servicio más económico.
 *
 * @param {string} combined El texto del servidor en minúsculas.
 * @return {string | undefined} La frase, o `undefined` si no es esta negativa.
 */
function readCeilingRefusal(combined: string, isEn = false): string | undefined {
  if (!combined.includes("would be occupied against it")) return undefined;

  const number = "([0-9]+(?:\\.[0-9]+)?)";
  const pick = (pattern: string): number | undefined => {
    const match = new RegExp(pattern.replace("%s", number)).exec(combined);
    return match ? Number(match[1]) : undefined;
  };

  const needs = pick("needs %s");
  const ceiling = pick("ceiling is %s");
  const realised = pick("%s is realised") ?? 0;
  const reserved = pick("%s is reserved") ?? 0;
  const money = (value: number): string => `$${value.toFixed(2)}`;
  const head = isEn
    ? "This booking cannot be created: it exceeds the cost center's spending cap"
    : "No se puede registrar esta reserva: supera el techo de consumo del centro de costo";

  if (needs === undefined || ceiling === undefined) return `${head}.`;

  const available = ceiling - realised - reserved;
  if (isEn) {
    return (
      `${head}. Cap ${money(ceiling)}, spent ${money(realised)}, ` +
      `reserved ${money(reserved)} — available ${money(available)} — and this ` +
      `booking requires ${money(needs)}. Ask the platform admin to raise the cap, ` +
      "wait for an active reservation to be released, or choose a lower-cost service."
    );
  }
  return (
    `${head}. Techo ${money(ceiling)}, consumido ${money(realised)}, ` +
    `retenido ${money(reserved)} — disponibles ${money(available)} — y esta ` +
    `reserva pide ${money(needs)}. Pedile a la plataforma ampliar el techo, ` +
    "esperá a que se libere una reserva o elegí un servicio más económico."
  );
}

/**
 * La negativa de cubrimiento: ninguna categoría con flota atiende la cantidad.
 *
 * El servidor la escribe en inglés —«13 passengers do not fit in any vehicle with
 * fleet in countries/sv (the largest carries 12). Categories with fleet: suv,
 * microbus.»— y nombra el máximo REAL del país. Traducirla con un «12» fijo
 * mentiría en cuanto cambie la flota: los números que se muestran son los del
 * mensaje del servidor, y si no vinieron se omite el número en lugar de inventarlo.
 *
 * @param {string} combined El texto del servidor en minúsculas.
 * @return {string | undefined} La frase, o `undefined` si no es esta negativa.
 */
function readPassengerCoverageRefusal(combined: string, isEn = false): string | undefined {
  if (!combined.includes("do not fit in any vehicle with fleet")) {
    return undefined;
  }

  const count = /([0-9]+) passengers? do not fit/.exec(combined);
  const capacity = /the largest carries ([0-9]+)/.exec(combined);
  const fleet = /categories with fleet: ([^.]+)\./.exec(combined);

  if (isEn) {
    const head =
      count === null
        ? "No fleet category covers this number of passengers"
        : `No fleet category accommodates ${count[1]} passengers`;
    const capacityText =
      capacity === null ? "" : `: the largest vehicle carries ${capacity[1]}`;
    const fleetText =
      fleet === null ? "" : `. Fleet categories: ${fleet[1].trim()}`;

    return (
      `${head}${capacityText}${fleetText}. Split the request into multiple rides ` +
      "with fewer passengers or contact us via WhatsApp or phone and we will gladly " +
      "coordinate your transfer."
    );
  }

  const head =
    count === null
      ? "Ninguna categoría con flota cubre esta cantidad de pasajeros"
      : `Para ${count[1]} pasajeros no hay ninguna categoría con flota`;
  const capacityText =
    capacity === null ? "" : `: la unidad más amplia lleva ${capacity[1]}`;
  const fleetText =
    fleet === null ? "" : `. Categorías con flota: ${fleet[1].trim()}`;

  return (
    `${head}${capacityText}${fleetText}. Divide la solicitud en varios traslados ` +
    "con menos pasajeros o contáctanos por WhatsApp o teléfono y con gusto " +
    "coordinaremos tu traslado."
  );
}

function resolvePortalIsEn(explicit?: boolean): boolean {
  if (typeof explicit === "boolean") return explicit;
  try {
    if (typeof window !== "undefined") {
      return window.localStorage?.getItem("lilo_portal_b2b_lang") === "en";
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

export function formatFriendlyError(
  err: unknown,
  fallbackMessage?: string,
  explicitIsEn?: boolean
): string {
  const isEn = resolvePortalIsEn(explicitIsEn);
  const t = (es: string, en: string) => (isEn ? en : es);
  const resolvedFallback =
    fallbackMessage ||
    t(
      "No pudimos completar tu solicitud en este momento. Por favor intenta nuevamente.",
      "We could not complete your request right now. Please try again."
    );

  if (!err) return resolvedFallback;

  const rawMessage =
    typeof err === "string"
      ? err
      : typeof (err as any)?.message === "string"
      ? (err as any).message
      : "";
  const rawCode =
    typeof (err as any)?.code === "string" ? (err as any).code : "";
  const serverDetail =
    typeof (err as any)?.details === "string"
      ? (err as any).details
      : typeof (err as any)?.details?.message === "string"
      ? (err as any).details.message
      : "";
  const combined = `${rawCode} ${rawMessage} ${serverDetail}`.toLowerCase();

  // 0b. Circuito de Pagos B2B Hito 4 (CF-105.5 / CF-105.9)
  if (
    rawCode.toLowerCase().includes("internal") &&
    (combined.includes("factura") ||
      combined.includes("invoice") ||
      combined.includes("charge") ||
      combined.includes("cobro") ||
      combined.includes("mark") ||
      combined.includes("card"))
  ) {
    return t(
      "El proveedor pudo haber confirmado el cobro, pero no pudimos marcar la factura en el sistema. Por seguridad NO reintentes el cobro; contacta a soporte de Lilo con la referencia de tu factura.",
      "The provider may have confirmed the charge, but we could not mark the invoice in the system. For safety, DO NOT retry the charge; contact Lilo support with your invoice reference."
    );
  }

  if (
    combined.includes("se está generando un link") ||
    combined.includes("link creation is already in progress") ||
    combined.includes("desafío se está resolviendo") ||
    combined.includes("challenge is already being resolved")
  ) {
    return t(
      "Ya hay una operación en curso para esta factura. Espera unos segundos e intenta nuevamente.",
      "There is already an operation in progress for this invoice. Wait a few seconds and try again."
    );
  }

  if (
    combined.includes("expired") &&
    (combined.includes("attempt") || combined.includes("3ds") || combined.includes("intento"))
  ) {
    return t(
      "El intento de verificación 3DS venció (vigencia de 15 minutos). Inicia un nuevo pago desde el formulario.",
      "The 3DS verification attempt expired (15-minute validity). Start a new payment from the form."
    );
  }

  if (
    (combined.includes("already used") || combined.includes("ya se usó") || combined.includes("no se puede repetir")) &&
    (combined.includes("attempt") || combined.includes("intento") || combined.includes("desafío"))
  ) {
    return t(
      "Este intento de verificación 3DS ya fue utilizado. Antes de iniciar un nuevo pago, verifica el estado en el historial de la factura.",
      "This 3DS verification attempt has already been used. Before starting a new payment, check the status in the invoice history."
    );
  }

  // 1. Anticipación mínima de reserva (minimumBookingLeadMinutes)
  if (
    combined.includes("minimumbookingleadminutes") ||
    combined.includes("leaves ") ||
    combined.includes("requires at least")
  ) {
    const reqMatch = rawMessage.match(/requires at least\s+(\d+)/i);
    const reqMinutes = reqMatch ? Number(reqMatch[1]) : 180;
    const hours = Math.round((reqMinutes / 60) * 10) / 10;
    const timeLabel =
      reqMinutes >= 60 && reqMinutes % 60 === 0
        ? isEn
          ? `${hours} ${hours === 1 ? "hour" : "hours"}`
          : `${hours} ${hours === 1 ? "hora" : "horas"}`
        : isEn
        ? `${reqMinutes} minutes`
        : `${reqMinutes} minutos`;
    return t(
      `La hora de salida seleccionada es muy próxima. Por política de tu empresa, las reservas deben programarse con al menos ${timeLabel} de anticipación. Por favor elige una hora más tarde.`,
      `The selected departure time is too soon. Under your company policy, bookings must be scheduled at least ${timeLabel} in advance. Please choose a later time.`
    );
  }

  // 2. Viajes inmediatos deshabilitados (allowsImmediateTrips)
  if (
    combined.includes("allowsimmediatetrips") ||
    combined.includes("immediate trip") ||
    combined.includes("inmediatos inhabilitados")
  ) {
    return t(
      "Por el momento tu empresa tiene habilitadas únicamente las reservas programadas. Por favor selecciona una fecha y hora de salida.",
      "For now, your company only has scheduled bookings enabled. Please select a departure date and time."
    );
  }

  // 0. Techo de consumo (P4)
  const ceilingRefusal = readCeilingRefusal(combined, isEn);
  if (ceilingRefusal !== undefined) return ceilingRefusal;

  // 3. Presupuesto / Techo del centro de costo agotado
  if (
    combined.includes("resource-exhausted") ||
    combined.includes("budgetlimit") ||
    combined.includes("raise the ceiling") ||
    combined.includes("techo de consumo")
  ) {
    return t(
      "El departamento o centro de costo seleccionado ha alcanzado su presupuesto máximo para este periodo. Solicita al administrador de tu empresa ampliar el límite.",
      "The selected department or cost center has reached its maximum budget for this period. Ask your company administrator to increase the limit."
    );
  }

  if (
    combined.includes("which is not one of the categories") ||
    combined.includes("must be a non-empty category id")
  ) {
    return t(
      "La categoría elegida ya no está disponible; elegí otra.",
      "The selected category is no longer available; please choose another."
    );
  }

  const coverageRefusal = readPassengerCoverageRefusal(combined, isEn);
  if (coverageRefusal !== undefined) return coverageRefusal;

  if (
    combined.includes("no active vehicle in any category offered to companies") ||
    combined.includes("has no active vehicles in country")
  ) {
    return t(
      "Todavía no hay vehículos disponibles para reservas en tu país. Contáctanos por WhatsApp o teléfono y con gusto coordinamos tu traslado.",
      "There are no vehicles available for bookings in your country yet. Contact us via WhatsApp or phone and we will gladly coordinate your ride."
    );
  }

  // 4. Capacidad máxima de pasajeros (> 12)
  if (
    combined.includes("12 pasajeros") ||
    combined.includes("12 passengers") ||
    combined.includes("passengercount")
  ) {
    return t(
      "Para viajes de más de 12 pasajeros, por favor contáctanos directamente por WhatsApp o teléfono y con gusto coordinaremos tu traslado.",
      "For trips with more than 12 passengers, please contact us directly via WhatsApp or phone and we will gladly coordinate your transfer."
    );
  }

  // 5. Centro de costo requerido o inválido
  if (
    combined.includes("costcentre") ||
    combined.includes("costcenter") ||
    combined.includes("cost centre")
  ) {
    return t(
      "Por favor selecciona un departamento o centro de costo válido para continuar.",
      "Please select a valid department or cost center to continue."
    );
  }

  // 6. Viajero corporativo requerido o inactivo
  if (combined.includes("traveller")) {
    return t(
      "Por favor selecciona un pasajero corporativo activo o regístralo antes de solicitar el traslado.",
      "Please select an active corporate passenger or register one before requesting a ride."
    );
  }

  // 7. Categoría vehicular o tarifa
  if (
    combined.includes("categoryid") ||
    combined.includes("vehicle category") ||
    combined.includes("farerate")
  ) {
    return t(
      "No pudimos calcular la tarifa para la categoría de vehículo seleccionada. Por favor intenta nuevamente.",
      "We could not calculate the fare for the selected vehicle category. Please try again."
    );
  }

  // 8. Cancelación no permitida por estado del viaje
  if (
    combined.includes("cannot be cancelled") ||
    combined.includes("cannot be canceled") ||
    combined.includes("already in progress") ||
    combined.includes("already completed") ||
    combined.includes("is cancelled by the trip path") ||
    combined.includes("nothing left to cancel")
  ) {
    return t(
      "No es posible cancelar este traslado porque ya se encuentra en curso o ya fue finalizado.",
      "It is not possible to cancel this trip because it is already in progress or has already been completed."
    );
  }

  // 9. Conductor o vehículo no disponible
  if (
    combined.includes("vehicle") ||
    combined.includes("driver") ||
    combined.includes("conductor")
  ) {
    if (
      combined.includes("not available") ||
      combined.includes("already assigned") ||
      combined.includes("eligible") ||
      combined.includes("failed-precondition")
    ) {
      return t(
        "El conductor o vehículo seleccionado no está disponible en este momento. Por favor elige otra unidad.",
        "The selected driver or vehicle is currently unavailable. Please choose another unit."
      );
    }
  }

  // 10. Errores de inicio de sesión y autenticación
  if (
    combined.includes("auth/b2b-driver-not-allowed") ||
    combined.includes("es de un conductor") ||
    combined.includes("driver accounts cannot access the b2b")
  ) {
    return t(
      "Acceso denegado: esta cuenta pertenece a un conductor. El Portal B2B es exclusivo para usuarios corporativos; utiliza la app Lilo Driver.",
      "Access denied: this account belongs to a driver. The B2B Portal is exclusively for corporate users; please use the Lilo Driver app."
    );
  }

  if (
    combined.includes("auth/b2b-company-required") ||
    combined.includes("not associated with any b2b company") ||
    combined.includes("passenger accounts cannot access the b2b") ||
    combined.includes("token carries no companyid")
  ) {
    return t(
      "Acceso denegado: esta cuenta no está asociada a ninguna empresa corporativa autorizada en Lilo B2B.",
      "Access denied: this account is not associated with an authorized corporate company in Lilo B2B."
    );
  }

  if (
    combined.includes("auth/invalid-credential") ||
    combined.includes("auth/wrong-password") ||
    combined.includes("auth/user-not-found") ||
    combined.includes("credenciales incorrectas")
  ) {
    return t(
      "El correo electrónico o la contraseña no son correctos. Por favor verifica tus datos e intenta de nuevo.",
      "The email or password is incorrect. Please check your credentials and try again."
    );
  }

  if (combined.includes("auth/invalid-email")) {
    return t(
      "El formato del correo electrónico no es válido. Por favor revísalo.",
      "The email format is invalid. Please check it."
    );
  }

  if (combined.includes("auth/too-many-requests")) {
    return t(
      "Has realizado demasiados intentos seguidos. Por seguridad, espera unos minutos antes de volver a intentarlo.",
      "You have made too many consecutive attempts. For security, please wait a few minutes before trying again."
    );
  }

  if (
    combined.includes("auth/email-already-in-use") ||
    (combined.includes("already-exists") && combined.includes("email"))
  ) {
    return t(
      "Este correo electrónico ya está registrado en la plataforma.",
      "This email address is already registered on the platform."
    );
  }

  if (combined.includes("auth/weak-password")) {
    return t(
      "La contraseña elegida es muy corta. Debe tener al menos 8 caracteres.",
      "The chosen password is too short. It must be at least 8 characters long."
    );
  }

  if (
    combined.includes("oobcode") ||
    combined.includes("expired-action-code") ||
    combined.includes("invalid-action-code") ||
    combined.includes("reset code")
  ) {
    return t(
      "El código o enlace de seguridad ya venció o fue utilizado. Por favor solicita uno nuevo.",
      "The security code or link has expired or has already been used. Please request a new one."
    );
  }

  if (
    combined.includes("unauthenticated") ||
    combined.includes("auth/requires-recent-login") ||
    combined.includes("authenticated caller")
  ) {
    return t(
      "Tu sesión ha expirado por seguridad. Por favor vuelve a iniciar sesión.",
      "Your session has expired for security. Please sign in again."
    );
  }

  // 11. Permisos
  if (
    combined.includes("company_admin") ||
    combined.includes("only company_admin")
  ) {
    return t(
      "Esta sección financiera es exclusiva para usuarios con rol Administrador de Empresa (company_admin).",
      "This financial section is exclusively for users with the Company Admin (company_admin) role."
    );
  }

  if (
    combined.includes("permission-denied") ||
    combined.includes("insufficient permissions") ||
    combined.includes("[403]")
  ) {
    return t(
      "No tienes permisos suficientes para realizar esta acción con tu perfil actual.",
      "You do not have sufficient permissions to perform this action with your current role."
    );
  }

  // 11b. Rechazos explícitos de negocio/validación del circuito de pagos
  if (
    (rawCode.toLowerCase().includes("failed-precondition") ||
      rawCode.toLowerCase().includes("invalid-argument")) &&
    (combined.includes("invoice") ||
      combined.includes("factura") ||
      combined.includes("transfer") ||
      combined.includes("billing") ||
      combined.includes("card") ||
      combined.includes("currency") ||
      combined.includes("moneda") ||
      combined.includes("exceeds") ||
      combined.includes("saldo") ||
      combined.includes("balance") ||
      combined.includes("proofurl"))
  ) {
    return serverDetail || rawMessage || resolvedFallback;
  }

  // 12. Registro no encontrado
  if (
    combined.includes("not-found") ||
    combined.includes("does not exist") ||
    combined.includes("disappeared") ||
    combined.includes("[404]")
  ) {
    return t(
      "No encontramos el registro solicitado o fue actualizado recientemente. Refresca la pantalla e intenta de nuevo.",
      "We could not find the requested record or it was recently updated. Refresh the screen and try again."
    );
  }

  // 13. Red / Conexión
  if (
    combined.includes("network-request-failed") ||
    combined.includes("failed to fetch") ||
    combined.includes("networkerror") ||
    combined.includes("deadline-exceeded") ||
    combined.includes("unavailable")
  ) {
    return t(
      "Hay un problema temporal con tu conexión a internet. Verifica tu red e intenta nuevamente en unos segundos.",
      "There is a temporary issue with your internet connection. Check your network and try again in a few seconds."
    );
  }

  // 14. Limpiar mensajes que ya están en español pero contienen códigos técnicos (ej. CF-84, [400], etc.)
  const cleanedSpanish = rawMessage
    .replace(/\[4\d\d\]|\[5\d\d\]/g, "")
    .replace(/\((?:CF|LO|D)-\d+(?:\.\d+)?\)/gi, "")
    .replace(/Nothing was written\.?/gi, "")
    .replace(/Firebase:\s*Error\s*\([^)]+\)\.?/gi, "")
    .trim();

  const looksTechnicalOrEnglish =
    /requires|must be|nothing was written|httpserror|firebase|invalid-argument|failed-precondition|already-exists|undefined|null|uid|callable|collection|document|\[4\d\d\]|\[5\d\d\]/i.test(
      combined
    );

  if (!isEn && !looksTechnicalOrEnglish && cleanedSpanish.length > 4) {
    return cleanedSpanish;
  }

  return resolvedFallback;
}
