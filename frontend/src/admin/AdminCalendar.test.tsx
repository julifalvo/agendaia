import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AdminCalendar } from "./AdminCalendar";

/**
 * Cubre solo lo que tiene implicancia de seguridad/UX (mismo criterio que el
 * resto de `admin/`, que tiene baja densidad de tests): un admin (owner, o
 * los emails de `full_calendar_access_emails`) puede crear/reprogramar
 * turnos de cualquier profesional; un staff sin ese acceso puede hacer lo
 * mismo pero solo con los propios — su semana solo tiene columnas de sí
 * mismo, así que ahí puede crear, arrastrar y abrir el modal de edición
 * igual que un admin. La restricción real la impone el backend
 * (`_authorize_mutation`/`create_booking`/`has_full_access`); esto prueba
 * que la UI ofrece las mismas acciones que el backend va a aceptar.
 *
 * El reprogramado por arrastre usa Pointer Events (no HTML5 drag-and-drop,
 * que no dispara en touch) — jsdom no hace layout real, así que
 * `document.elementFromPoint` (con el que el componente detecta sobre qué
 * columna está el dedo/mouse) se mockea para devolver la columna elegida.
 *
 * Las fechas de los turnos de prueba se calculan relativas a "hoy" (no
 * fechas fijas): `bookingsFor`/`isWorking` en el componente filtran por
 * fecha exacta de columna, así que un turno con fecha fija quedaría fuera
 * de la semana/día que el calendario efectivamente pide según cuándo corra
 * el test.
 */

const mockUseProfile = vi.fn();
vi.mock("../hooks/useProfileContext", () => ({
  useProfile: () => mockUseProfile(),
}));

const apiGetMock = vi.fn();
const apiPostMock = vi.fn();
vi.mock("../lib/api", () => ({
  apiGet: (...args: unknown[]) => apiGetMock(...(args as [string])),
  apiPost: (...args: unknown[]) => apiPostMock(...(args as [string, unknown])),
  apiPatch: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
  ApiError: class ApiError extends Error {
    status = 0;
    code = "error";
    context = {};
  },
}));

/** Simula un drag completo con Pointer Events sobre `button`, haciendo que
 * `document.elementFromPoint` (no implementado en jsdom) devuelva `targetColumn`
 * durante el gesto. */
function dragTo(button: HTMLElement, targetColumn: HTMLElement, clientY = 100) {
  const originalElementFromPoint = document.elementFromPoint;
  document.elementFromPoint = (() => targetColumn) as typeof document.elementFromPoint;
  try {
    fireEvent.pointerDown(button, { pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(button, { pointerId: 1, clientX: 0, clientY });
    fireEvent.pointerUp(button, { pointerId: 1, clientX: 0, clientY });
  } finally {
    document.elementFromPoint = originalElementFromPoint;
  }
}

/** ISO datetime `daysFromToday` días desde hoy a la hora local dada —
 * construido a partir de un `Date` real y serializado con `toISOString()`,
 * igual que una respuesta real del backend (mismo criterio de parseo que
 * `toLocalDateInput`/`localMinutesSinceMidnight` en el componente). */
function isoAt(daysFromToday: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

const STAFF_1 = {
  id: "staff-1",
  salon_id: "s1",
  full_name: "Ana",
  email: null,
  phone: null,
  role: "staff",
  is_active: true,
  color: "#ff0000",
};
const STAFF_2 = {
  id: "staff-2",
  salon_id: "s1",
  full_name: "Beatriz",
  email: null,
  phone: null,
  role: "staff",
  is_active: true,
  color: "#0000ff",
};

const SERVICE = {
  id: "svc-1",
  salon_id: "s1",
  name: "Manicura",
  description: null,
  duration_minutes: 60,
  buffer_minutes: 0,
  price: "1000",
  currency: "ARS",
  is_active: true,
};

const BOOKING = {
  id: "b1",
  salon_id: "s1",
  client_id: null,
  client_name: null,
  client_phone: null,
  client_email: null,
  guest_name: "Julieta",
  guest_phone: null,
  guest_email: null,
  staff_id: "staff-1",
  service_id: "svc-1",
  start_time: isoAt(0, 13),
  end_time: isoAt(0, 14),
  duration_minutes: 60,
  price: "1000",
  currency: "ARS",
  status: "pending",
  notes: null,
  created_at: "2026-08-01T00:00:00Z",
  payment_method: null,
  payment_status: "unpaid",
  deposit_amount: null,
  mp_init_point: null,
};

/** Un bloque laboral 08:00–18:00 por cada día entre `dateFrom` y `dateTo`
 * (inclusive) — la vista semanal de un staff sin acceso completo pide el
 * horario de toda la semana de una sola vez (no día por día como la vista
 * admin), así que el mock tiene que cubrir el rango completo. */
function workingBlock(dateFrom: string, dateTo: string = dateFrom) {
  const blocks: { id: string; date: string; start_time: string; end_time: string }[] = [];
  const cursor = new Date(`${dateFrom}T00:00:00`);
  const end = new Date(`${dateTo}T00:00:00`);
  while (cursor <= end) {
    const iso = cursor.toISOString().slice(0, 10);
    blocks.push({ id: `sb-${iso}`, date: iso, start_time: "08:00:00", end_time: "18:00:00" });
    cursor.setDate(cursor.getDate() + 1);
  }
  return blocks;
}

function setupApiGet(bookings: unknown[] = [BOOKING], googleBlocks: unknown[] = []) {
  apiGetMock.mockImplementation(async (path: string) => {
    if (path === "/staff") return [STAFF_1, STAFF_2];
    if (path === "/services/mine") return [SERVICE];
    if (path.startsWith("/bookings?")) return bookings;
    if (path.startsWith("/salon/closures")) return [];
    if (path.startsWith("/admin/google-calendar/blocks")) return googleBlocks;
    if (path.startsWith("/admin/google-calendar/status")) {
      return { connected: false, calendar_id: null, connected_at: null, last_synced_at: null };
    }
    const scheduleMatch = /^\/staff\/[^/]+\/schedule\?date_from=([^&]+)&date_to=([^&]+)/.exec(path);
    if (scheduleMatch) return workingBlock(scheduleMatch[1], scheduleMatch[2]);
    throw new Error(`apiGet no mockeado para: ${path}`);
  });
}

function renderCalendar() {
  return render(
    <MemoryRouter initialEntries={["/admin/calendar"]}>
      <AdminCalendar />
    </MemoryRouter>,
  );
}

function ownerProfile() {
  return {
    id: "owner-1",
    salon_id: "s1",
    full_name: "Camila",
    role: "owner",
    is_active: true,
    color: null,
    email: null,
    phone: null,
  };
}

function staffProfile() {
  return {
    id: "staff-2",
    salon_id: "s1",
    full_name: "Beatriz",
    role: "staff",
    is_active: true,
    color: "#0000ff",
    email: null,
    phone: null,
  };
}

describe("AdminCalendar", () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    apiPostMock.mockReset();
    setupApiGet();
  });

  it("un admin puede crear turnos en cualquier columna del día", async () => {
    mockUseProfile.mockReturnValue({ profile: ownerProfile(), loading: false, refresh: vi.fn() });

    renderCalendar();

    await waitFor(() =>
      expect(screen.getAllByLabelText("Crear turno 09:00")).toHaveLength(2),
    );
    const slots = screen.getAllByLabelText("Crear turno 09:00");
    expect(slots[0]).not.toBeDisabled();
    expect(slots[1]).not.toBeDisabled();

    const user = userEvent.setup();
    await user.click(slots[0]);
    expect(screen.getByText("Nuevo turno")).toBeInTheDocument();
  });

  it('el botón global "+ Nuevo turno" abre el modal de creación sin depender de un click en la grilla', async () => {
    mockUseProfile.mockReturnValue({ profile: ownerProfile(), loading: false, refresh: vi.fn() });

    renderCalendar();
    await waitFor(() => expect(screen.getAllByLabelText("Crear turno 09:00")).toHaveLength(2));

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "+ Nuevo turno" }));

    expect(screen.getByText("Nuevo turno")).toBeInTheDocument();
    expect(screen.getByLabelText("Profesional")).toBeInTheDocument();
    expect(screen.getByLabelText("Hora")).toBeInTheDocument();
  });

  it("un admin puede arrastrar el turno de una profesional a otra", async () => {
    apiPostMock.mockResolvedValue(BOOKING);
    mockUseProfile.mockReturnValue({ profile: ownerProfile(), loading: false, refresh: vi.fn() });

    renderCalendar();

    const bookingButton = await screen.findByRole("button", { name: /Manicura/ });
    const targetSlot = screen.getAllByLabelText("Crear turno 09:00")[1]; // columna de staff-2
    const targetColumn = targetSlot.parentElement!;

    dragTo(bookingButton, targetColumn, 300);

    await waitFor(() =>
      expect(apiPostMock).toHaveBeenCalledWith(
        expect.stringContaining("/reschedule"),
        expect.objectContaining({ staff_id: "staff-2" }),
      ),
    );
  });

  it("un staff sin acceso completo puede crear turnos en su propia semana", async () => {
    mockUseProfile.mockReturnValue({ profile: staffProfile(), loading: false, refresh: vi.fn() });

    renderCalendar();

    await waitFor(() =>
      expect(screen.getAllByLabelText("Crear turno 09:00")).toHaveLength(7),
    );
    for (const slot of screen.getAllByLabelText("Crear turno 09:00")) {
      expect(slot).not.toBeDisabled();
    }

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "+ Nuevo turno" }));
    expect(screen.getByText("Nuevo turno")).toBeInTheDocument();
  });

  it("clickear el turno propio de un staff abre el modal de edición", async () => {
    const OWN_BOOKING = {
      ...BOOKING,
      id: "b2",
      staff_id: "staff-2",
      guest_name: "Camila",
      start_time: isoAt(0, 13),
      end_time: isoAt(0, 14),
    };
    setupApiGet([OWN_BOOKING]);
    mockUseProfile.mockReturnValue({ profile: staffProfile(), loading: false, refresh: vi.fn() });

    renderCalendar();

    const ownBookingButton = await screen.findByRole("button", { name: /Camila/ });
    const user = userEvent.setup();
    await user.click(ownBookingButton);

    expect(screen.getByText("Reprogramar")).toBeInTheDocument();
  });

  it("el modal de edición ofrece recordar el turno por WhatsApp al teléfono de la clienta", async () => {
    const OWN_BOOKING = {
      ...BOOKING,
      id: "b3",
      staff_id: "staff-2",
      guest_name: "Camila Gómez",
      guest_phone: "011 15 1234-5678",
      start_time: isoAt(0, 13),
      end_time: isoAt(0, 14),
    };
    setupApiGet([OWN_BOOKING]);
    mockUseProfile.mockReturnValue({ profile: staffProfile(), loading: false, refresh: vi.fn() });

    renderCalendar();

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Camila/ }));

    const link = screen.getByRole("link", { name: "Recordar por WhatsApp" });
    const href = link.getAttribute("href")!;
    expect(href).toMatch(/^https:\/\/wa\.me\/5491112345678\?text=/);
    expect(decodeURIComponent(href.split("text=")[1])).toContain("¡Hola Camila! Te recordamos tu turno de Manicura");
  });

  it("un staff puede arrastrar su propio turno a otro día de su semana", async () => {
    const OWN_BOOKING = {
      ...BOOKING,
      id: "b2",
      staff_id: "staff-2",
      guest_name: "Camila",
      start_time: isoAt(0, 13),
      end_time: isoAt(0, 14),
    };
    setupApiGet([OWN_BOOKING]);
    apiPostMock.mockResolvedValue(OWN_BOOKING);
    mockUseProfile.mockReturnValue({ profile: staffProfile(), loading: false, refresh: vi.fn() });

    renderCalendar();

    const ownBookingButton = await screen.findByRole("button", { name: /Camila/ });
    const otherDaySlot = screen.getAllByLabelText("Crear turno 09:00")[1]; // otro día de la semana
    const otherDayColumn = otherDaySlot.parentElement!;

    dragTo(ownBookingButton, otherDayColumn, 300);

    await waitFor(() =>
      expect(apiPostMock).toHaveBeenCalledWith(
        expect.stringContaining("/reschedule"),
        expect.objectContaining({ staff_id: "staff-2" }),
      ),
    );
  });

  it("un admin ve el detalle de un bloqueo de Google Calendar como texto, no solo al pasar el mouse", async () => {
    const GOOGLE_BLOCK = {
      id: "gb-1",
      staff_id: "staff-1",
      summary: "Psiquiatra",
      starts_at: isoAt(0, 15),
      ends_at: isoAt(0, 16),
    };
    setupApiGet([], [GOOGLE_BLOCK]);
    mockUseProfile.mockReturnValue({ profile: ownerProfile(), loading: false, refresh: vi.fn() });

    renderCalendar();

    // No alcanza con que esté en el DOM como `title` (tooltip invisible en
    // touch): tiene que ser texto visible dentro del recuadro.
    expect(await screen.findByText("Psiquiatra")).toBeInTheDocument();
  });
});
