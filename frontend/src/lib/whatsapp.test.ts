import { describe, expect, it } from "vitest";
import { buildChatLink, buildReminderLink, buildReminderMessage, toWhatsAppNumber } from "./whatsapp";

describe("toWhatsAppNumber", () => {
  it.each([
    ["+54 9 11 1234-5678", "5491112345678"],
    ["+54 11 1234 5678", "5491112345678"],
    ["5491112345678", "5491112345678"],
    ["011 15 1234-5678", "5491112345678"],
    ["11 15 1234 5678", "5491112345678"],
    ["0261 15 412-3456", "5492614123456"],
    ["2614123456", "5492614123456"],
    ["(0351) 15-612-3456", "5493516123456"],
  ])("normaliza %s", (raw, expected) => {
    expect(toWhatsAppNumber(raw)).toBe(expected);
  });

  it("deja pasar números de otro país con +", () => {
    expect(toWhatsAppNumber("+1 415 555 0100")).toBe("14155550100");
  });

  it.each([null, undefined, "", "abc", "1234"])("devuelve null para %s", (raw) => {
    expect(toWhatsAppNumber(raw)).toBeNull();
  });
});

describe("buildChatLink", () => {
  it("arma el link de chat sin mensaje", () => {
    expect(buildChatLink("011 15 1234-5678")).toBe("https://wa.me/5491112345678");
  });

  it("devuelve null si el teléfono no es usable", () => {
    expect(buildChatLink("abc")).toBeNull();
    expect(buildChatLink(null)).toBeNull();
  });
});

describe("buildReminderMessage", () => {
  it("usa el primer nombre, servicio, salón y hora", () => {
    const start = new Date(2026, 9, 14, 15, 30).toISOString();
    const msg = buildReminderMessage({
      clientName: "Ana Pérez",
      serviceName: "Manicura",
      salonName: "MC Studio",
      startTime: start,
    });
    expect(msg).toContain("¡Hola Ana!");
    expect(msg).toContain("tu turno de Manicura");
    expect(msg).toContain("15:30");
    expect(msg).toContain("en MC Studio");
  });

  it("funciona sin nombre, servicio ni salón", () => {
    const msg = buildReminderMessage({ clientName: null, startTime: new Date().toISOString() });
    expect(msg.startsWith("¡Hola! Te recordamos tu turno el")).toBe(true);
  });
});

describe("buildReminderLink", () => {
  it("arma el link wa.me con el texto codificado", () => {
    const link = buildReminderLink({
      phone: "011 15 1234-5678",
      clientName: "Ana",
      startTime: new Date().toISOString(),
    });
    expect(link).toMatch(/^https:\/\/wa\.me\/5491112345678\?text=/);
    expect(decodeURIComponent(link!.split("text=")[1])).toContain("¡Hola Ana!");
  });

  it("devuelve null sin teléfono", () => {
    expect(buildReminderLink({ phone: null, clientName: "Ana", startTime: new Date().toISOString() })).toBeNull();
  });
});
