import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Jeder Versuch, an DATEV zu senden, hinterlässt einen Eintrag im Mailprotokoll – auch ein Abbruch vor dem
 * Versand und eine Sendung, bei der ein Original nur als Hinweisseite im PDF steht. Die Reise zeigt den
 * letzten Eintrag an; ohne Eintrag stünde dort nur „noch nicht übertragen“.
 */

vi.mock("server-only", () => ({}));

const protokoll = vi.hoisted(() => [] as { status: string; fehler?: string; an: string[] }[]);
const gesendet = vi.hoisted(() => [] as { an: string[]; text: string }[]);
const zustand = vi.hoisted(() => ({
  adresse: "datev@example.invalid" as string | null,
  nichtEingebettet: [] as number[],
  gefunden: true,
}));

vi.mock("@/lib/supabase/admin", () => ({
  protokolliereMail: async (p: (typeof protokoll)[number]) => {
    protokoll.push(p);
  },
}));
vi.mock("@/lib/mail/graph", () => ({
  mailKonfiguration: () => ({}),
  sendeMail: async (m: (typeof gesendet)[number]) => {
    gesendet.push(m);
  },
}));
vi.mock("@/lib/pdf/dokument-laden", () => ({
  dateiBasis: () => "RK-2026-0001_Reisekosten_Erika_Muster",
  ladeDokument: async () =>
    zustand.gefunden
      ? {
          reise: { art: "reise", status: "geprueft", beleg_nr: "RK-2026-0001" },
          dokument: { reisende: { name: "Erika Muster" }, belege: [{ nr: 1 }] },
          dateien: [{ nr: 1 }],
        }
      : null,
}));
vi.mock("@/lib/pdf/abrechnung-pdf", () => ({
  erzeugePdfMitBelegen: async () => ({ pdf: new Uint8Array(10), nichtEingebettet: zustand.nichtEingebettet }),
}));

// Erfundene Supabase-Attrappe: nur Anmeldung und die DATEV-Adressen
function fakeSupabase() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "p1" } } }) },
    from: () => ({
      select: () => ({
        maybeSingle: async () => ({ data: { datev_upload_mail: zustand.adresse, datev_upload_mail_auslagen: null } }),
      }),
    }),
  } as never;
}

describe("sendeAnDatev protokolliert jeden Versuch", () => {
  beforeEach(() => {
    protokoll.length = 0;
    gesendet.length = 0;
    Object.assign(zustand, { adresse: "datev@example.invalid", nichtEingebettet: [], gefunden: true });
  });

  it("normal: gesendet ohne Hinweis", async () => {
    const { sendeAnDatev } = await import("./senden");
    expect(await sendeAnDatev(fakeSupabase(), "r1")).toEqual({});
    expect(gesendet).toHaveLength(1);
    expect(protokoll).toEqual([expect.objectContaining({ status: "gesendet", fehler: "" })]);
  });

  it("Original nur als Hinweisseite: gesendet, der Hinweis steht im Protokoll", async () => {
    zustand.nichtEingebettet = [1];
    const { sendeAnDatev } = await import("./senden");
    expect(await sendeAnDatev(fakeSupabase(), "r1")).toEqual({});
    expect(gesendet).toHaveLength(1);
    expect(protokoll).toEqual([
      expect.objectContaining({ status: "gesendet", fehler: "Beleg 1 konnte nicht eingebettet werden." }),
    ]);
  });

  it("ohne DATEV-Adresse: kein Versand, aber ein Fehlereintrag", async () => {
    zustand.adresse = null;
    const { sendeAnDatev } = await import("./senden");
    const ergebnis = await sendeAnDatev(fakeSupabase(), "r1");
    expect(ergebnis.fehler).toMatch(/Keine DATEV-Upload-Mail-Adresse/);
    expect(gesendet).toHaveLength(0);
    expect(protokoll).toEqual([expect.objectContaining({ status: "fehler", fehler: ergebnis.fehler })]);
  });

  it("Reise nicht lesbar: kein Versand, aber ein Fehlereintrag", async () => {
    zustand.gefunden = false;
    const { sendeAnDatev } = await import("./senden");
    expect(await sendeAnDatev(fakeSupabase(), "r1")).toEqual({ fehler: "Reise nicht gefunden." });
    expect(gesendet).toHaveLength(0);
    expect(protokoll).toEqual([expect.objectContaining({ status: "fehler", fehler: "Reise nicht gefunden." })]);
  });
});
