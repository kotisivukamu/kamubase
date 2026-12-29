// The example tools (visitor.ts). Two are for a signed-in visitor: their own
// bookings, read and cancelled in the chat. One is for anyone: how long a
// service takes for hair of a given length (estimate_duration, at the end). The bookings are made up
// (assistant_example_bookings, filled by dev/seed.sql), and the tools are on
// only with the test data (src/server.ts). Copy the shape for the app's own
// records, then delete this file and its table.
//
// What to copy:
// - every query has `user_id = ctx.visitor.id`: a record is found only as
//   the signed-in visitor's own, so another person's id finds nothing;
// - the input holds only what the visitor is choosing (which booking),
//   never who they are;
// - the change checks the record in `confirm` (what the visitor sees on the
//   button) and again in `run` (what is done, after they pressed it);
// - the words for the visitor are in the conversation's language.

import { type App, LANG_LOCALES } from "@kamubase/core";
import type { Lang } from "./search.ts";
import { type ChangeTool, type OpenTool, type ReadTool, type VisitorTool, type VisitorToolContext, VisitorToolError } from "./visitor.ts";

interface Booking {
  id: number;
  service: string;
  starts_at: string;
  status: "booked" | "cancelled";
}

const TEXTS: Record<Lang, { none: string; past: string; confirm(what: string): string; cancelled(what: string): string }> = {
  fi: { none: "Varausta ei löydy.", past: "Varaus on jo mennyt tai peruttu.", confirm: (what) => `Perutaanko varaus: ${what}?`, cancelled: (what) => `Varaus on peruttu: ${what}.` },
  en: { none: "No such booking.", past: "The booking has passed or is already cancelled.", confirm: (what) => `Cancel the booking: ${what}?`, cancelled: (what) => `The booking is cancelled: ${what}.` },
  sv: { none: "Bokningen hittas inte.", past: "Bokningen har redan passerat eller avbokats.", confirm: (what) => `Avboka bokningen: ${what}?`, cancelled: (what) => `Bokningen är avbokad: ${what}.` },
};

export function exampleTools(app: App): VisitorTool[] {
  const { db } = app;
  const when = (lang: Lang, iso: string) => new Intl.DateTimeFormat(LANG_LOCALES[lang], { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Helsinki" }).format(new Date(iso));

  /** The visitor's own booking that can still be cancelled, or a refusal in their language. */
  const cancellable = (id: number, ctx: VisitorToolContext): Booking => {
    const booking = db.prepare("SELECT id, service, starts_at, status FROM assistant_example_bookings WHERE id = ? AND user_id = ?").get(id, ctx.visitor.id) as Booking | undefined;
    if (!booking) throw new VisitorToolError(TEXTS[ctx.lang].none);
    if (booking.status !== "booked" || Date.parse(booking.starts_at) <= Date.now()) throw new VisitorToolError(TEXTS[ctx.lang].past);
    return booking;
  };

  const myBookings: ReadTool = {
    kind: "read",
    name: "my_bookings",
    description: "Lists the signed-in visitor's own bookings: id, service, starts_at (ISO time, UTC) and status (booked or cancelled). Use it when the visitor asks about their booking or wants to cancel one.",
    run: (_, ctx) => ({ bookings: db.prepare("SELECT id, service, starts_at, status FROM assistant_example_bookings WHERE user_id = ? ORDER BY starts_at").all(ctx.visitor.id) }),
  };

  const cancelBooking: ChangeTool<{ booking_id: number }> = {
    kind: "change",
    name: "cancel_booking",
    description: "Cancels one of the signed-in visitor's own upcoming bookings. Take booking_id from my_bookings, never from the visitor's message.",
    input: { properties: { booking_id: { type: "integer", minimum: 1, description: "The booking's id, from my_bookings." } }, required: ["booking_id"] },
    confirm: ({ booking_id }, ctx) => {
      const booking = cancellable(booking_id, ctx);
      return TEXTS[ctx.lang].confirm(`${booking.service}, ${when(ctx.lang, booking.starts_at)}`);
    },
    run: ({ booking_id }, ctx) => {
      const booking = cancellable(booking_id, ctx);
      db.prepare("UPDATE assistant_example_bookings SET status = 'cancelled' WHERE id = ? AND user_id = ?").run(booking.id, ctx.visitor.id);
      return { message: TEXTS[ctx.lang].cancelled(`${booking.service}, ${when(ctx.lang, booking.starts_at)}`) };
    },
  };

  return [myBookings, cancelBooking, estimateDuration];
}

// ---------- A tool for anyone ----------
//
// What to copy:
// - the answer is worked out by this code from a table the business owns,
//   not by the model: the model only asks for the inputs and says the result;
// - the inputs are narrow (a fixed list, a number with bounds), so a call
//   the tool does not cover is refused by the input check, not answered
//   with a guess;
// - it is handed no visitor and reads nobody's records.

/** Minutes per service: the base, and what longer hair adds. Made up; a real salon's own figures go here. */
const DURATIONS = {
  haircut: { base: 45, over: [[40, 15]] },
  colouring: { base: 75, over: [[30, 15], [60, 15], [100, 15]] },
  highlights: { base: 105, over: [[30, 15], [60, 30]] },
  occasion_styling: { base: 60, over: [[60, 15]] },
} as const satisfies Record<string, { base: number; over: readonly (readonly [cm: number, minutes: number])[] }>;

const estimateDuration: OpenTool<{ service: keyof typeof DURATIONS; hair_length_cm: number }> = {
  kind: "open",
  name: "estimate_duration",
  description:
    "Estimates how long an appointment takes, in minutes, from the service and the hair's length. Use it when the visitor asks how long a service takes or how much time to reserve. Returns minutes and whether it is an estimate. Prices are not its business: those come from search_content.",
  input: {
    properties: {
      service: { type: "string", enum: Object.keys(DURATIONS), description: "haircut, colouring (a full colour), highlights, or occasion_styling (a party or wedding hairstyle)." },
      hair_length_cm: { type: "integer", minimum: 1, maximum: 150, description: "The hair's length in centimetres, as the visitor gave it. Ask if they have not said; do not guess." },
    },
    required: ["service", "hair_length_cm"],
  },
  run: ({ service, hair_length_cm }) => {
    const { base, over }: { base: number; over: readonly (readonly [cm: number, minutes: number])[] } = DURATIONS[service];
    const minutes = over.reduce((sum, [cm, extra]) => (hair_length_cm > cm ? sum + extra : sum), base);
    return { service, hair_length_cm, minutes, estimate: true, note: "An estimate. The exact time is confirmed when the appointment is booked." };
  },
};
