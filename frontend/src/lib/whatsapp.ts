/**
 * Recordatorio de turno por WhatsApp vía link `wa.me`: abre WhatsApp (app o
 * web) con el mensaje ya escrito y la recepcionista solo toca "enviar". No
 * usa la API de WhatsApp Business, así que no requiere cuenta ni costo.
 */

/**
 * Normaliza un teléfono argentino tipeado a mano ("011 15 1234-5678",
 * "+54 9 11 1234 5678", "2614123456") al formato que espera wa.me:
 * solo dígitos, con 54 + 9 (celular) + área + número, sin 0 ni 15.
 * Devuelve null si no parece un número válido.
 */
export function toWhatsAppNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  const hasCountryCode = raw.trim().startsWith("+") || digits.startsWith("54");

  if (hasCountryCode) {
    if (!digits.startsWith("54")) return digits.length >= 8 ? digits : null; // otro país
    digits = digits.slice(2);
    if (digits.startsWith("9")) digits = digits.slice(1);
  }

  digits = digits.replace(/^0/, "");
  // Número local con el "15" del celular: área (2-4 dígitos) + 15 + número
  // = 12 dígitos. Los números nacionales argentinos tienen 10.
  if (digits.length === 12) {
    for (const areaLength of [2, 3, 4]) {
      if (digits.slice(areaLength, areaLength + 2) === "15") {
        digits = digits.slice(0, areaLength) + digits.slice(areaLength + 2);
        break;
      }
    }
  }

  return digits.length === 10 ? `549${digits}` : null;
}

/** Link wa.me para abrir el chat con la clienta sin mensaje prearmado, o null si el teléfono no es usable. */
export function buildChatLink(phone: string | null | undefined): string | null {
  const number = toWhatsAppNumber(phone);
  return number ? `https://wa.me/${number}` : null;
}

interface ReminderParams {
  phone: string | null | undefined;
  clientName: string | null | undefined;
  serviceName?: string | null;
  salonName?: string | null;
  startTime: string;
}

export function buildReminderMessage({
  clientName,
  serviceName,
  salonName,
  startTime,
}: Omit<ReminderParams, "phone">): string {
  const start = new Date(startTime);
  const day = start.toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "numeric" });
  const time = start.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
  const firstName = clientName?.trim().split(/\s+/)[0];

  const greeting = firstName ? `¡Hola ${firstName}!` : "¡Hola!";
  const what = serviceName ? `tu turno de ${serviceName}` : "tu turno";
  const where = salonName ? ` en ${salonName}` : "";
  return `${greeting} Te recordamos ${what} el ${day} a las ${time}${where}. Si no podés venir, avisanos por acá. ¡Te esperamos!`;
}

/** Link wa.me listo para abrir, o null si el turno no tiene un teléfono usable. */
export function buildReminderLink(params: ReminderParams): string | null {
  const number = toWhatsAppNumber(params.phone);
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(buildReminderMessage(params))}`;
}
