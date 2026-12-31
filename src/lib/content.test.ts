import { describe, expect, it } from "vitest";

import {
  codePrefix,
  cycleWeekOf,
  DEFAULT_PLAN,
  defaultLayers,
  effectiveStatus,
  CONTENT_PROJECTS,
  DEFAULT_PLANS,
  OFFICE_DEFAULT_PLAN,
  DETAILS_SCHEMAS,
  isContentProject,
  PLATFORM_LABELS,
  PLATFORMS,
  PROJECTS,
  SLOTS,
  WRITER_DEFAULT_PLAN,
  emptySlots,
  isoInZone,
  isWebUrl,
  isoWeekday,
  mondayOf,
  nextCode,
  plannedSlots,
  publishTexts,
  textOn,
  todoItems,
  todoKey,
  type TodoPiece,
  voteTotals,
  zonedInstant,
} from "./content";

describe("dates", () => {
  it("runs weeks Monday to Sunday", () => {
    expect(mondayOf("2026-11-08")).toBe("2026-11-02");
    expect(mondayOf("2026-11-02")).toBe("2026-11-02");
    expect(isoWeekday("2026-11-02")).toBe(1);
    expect(isoWeekday("2026-11-08")).toBe(7);
  });

  it("cycles A, B, C, D from the week of 2 November 2026", () => {
    expect(cycleWeekOf("2026-11-02")).toBe("A");
    expect(cycleWeekOf("2026-11-08")).toBe("A");
    expect(cycleWeekOf("2026-11-09")).toBe("B");
    expect(cycleWeekOf("2026-11-23")).toBe("D");
    expect(cycleWeekOf("2026-11-30")).toBe("A");
    expect(cycleWeekOf("2026-10-30")).toBe("D");
  });

  it("writes Rome date-times with their offset", () => {
    expect(isoInZone(new Date("2026-11-02T18:00:00Z"))).toBe("2026-11-02T19:00:00+01:00");
    expect(isoInZone(new Date("2026-07-01T11:00:00Z"))).toBe("2026-07-01T13:00:00+02:00");
  });

  it("places a slot in Rome time across daylight saving", () => {
    expect(zonedInstant("2026-11-02", "19:00").toISOString()).toBe("2026-11-02T18:00:00.000Z");
    expect(zonedInstant("2026-07-01", "13:00").toISOString()).toBe("2026-07-01T11:00:00.000Z");
    expect(zonedInstant("2026-10-25", "19:00").toISOString()).toBe("2026-10-25T18:00:00.000Z");
  });
});

describe("layers and status", () => {
  it("picks the default layers from rubric and slot", () => {
    expect(defaultLayers("il-trono", "19:00").map((l) => l.platform)).toEqual([
      "tiktok",
      "youtube",
      "instagram",
    ]);
    expect(defaultLayers("pov", "13:00").map((l) => l.platform)).toEqual(["tiktok", "youtube"]);
    expect(defaultLayers("compilation", "19:00")).toEqual([
      { platform: "youtube", details: { kind: "Video lungo" } },
    ]);
    expect(defaultLayers("carosello", "19:00")).toEqual([
      { platform: "instagram", details: { kind: "Carosello" } },
    ]);
  });

  it("gives the YouTube channels one YouTube layer, format chosen per piece", () => {
    for (const project of ["squadra-corta-it", "squadra-corta-en"] as const) {
      expect(defaultLayers("qualsiasi", "19:00", project)).toEqual([
        { platform: "youtube", details: {} },
      ]);
    }
  });

  it("derives programmato and pubblicato from the active layers", () => {
    expect(effectiveStatus("pronto", ["pronto", "pronto"])).toEqual({
      status: "pronto",
      partial: false,
    });
    expect(effectiveStatus("pronto", ["programmato", "pubblicato"])).toEqual({
      status: "programmato",
      partial: true,
    });
    expect(effectiveStatus("pronto", ["pubblicato", "pubblicato"])).toEqual({
      status: "pubblicato",
      partial: false,
    });
    expect(effectiveStatus("pronto", ["pubblicato", "pronto"])).toEqual({
      status: "pronto",
      partial: true,
    });
    expect(effectiveStatus("scartato", ["pubblicato"])).toEqual({
      status: "scartato",
      partial: false,
    });
  });

  it("totals the votes of every platform", () => {
    expect(
      voteTotals(
        ["PAIRING", "RESET"],
        [{ votes: { PAIRING: 10, RESET: 3 } }, { votes: { RESET: 5 } }],
      ),
    ).toEqual([
      { option: "PAIRING", count: 10 },
      { option: "RESET", count: 8 },
    ]);
  });

  it("lists the texts to copy of a layer", () => {
    expect(publishTexts("youtube", { title: "T", description: "" }, "Vota!")).toEqual([
      { label: "Titolo", value: "T" },
      { label: "Commento fissato", value: "Vota!" },
    ]);
    expect(publishTexts("tiktok", { caption: "Ciao #tag" }, null)).toEqual([
      { label: "Didascalia", value: "Ciao #tag" },
    ]);
  });

  it("picks a readable text color", () => {
    expect(textOn("#12051F")).toBe("#FFFFFF");
    expect(textOn("#FFC83D")).toBe("#000000");
    expect(textOn("#FF5FA2")).toBe("#000000");
    expect(textOn("#7B3FE4")).toBe("#FFFFFF");
  });
});

describe("weekly plan", () => {
  it("generates the slots of the first weeks with rotation and activation dates", () => {
    const week1 = plannedSlots(DEFAULT_PLAN, "2026-11-02", "2026-11-08");
    // No 13:00 slots before 16 November.
    expect(week1.some((s) => s.slot === "13:00")).toBe(false);
    expect(week1.find((s) => s.date === "2026-11-05")?.rubric).toBe("recensioni-a-una-stella");
    expect(week1.filter((s) => s.date === "2026-11-07").map((s) => s.rubric)).toEqual([
      "consigli-di-gemma",
    ]);
    expect(week1.filter((s) => s.date === "2026-11-08").map((s) => s.rubric)).toEqual([
      "compilation",
      "carosello",
    ]);
    const week2 = plannedSlots(DEFAULT_PLAN, "2026-11-09", "2026-11-15");
    expect(week2.find((s) => s.date === "2026-11-12")?.rubric).toBe("tg-delle-macchine");
    expect(week2.find((s) => s.date === "2026-11-14")?.rubric).toBe("trono-obsoleto");
    const week3 = plannedSlots(DEFAULT_PLAN, "2026-11-16", "2026-11-22");
    expect(week3.filter((s) => s.slot === "13:00")).toHaveLength(6);
    expect(week3.find((s) => s.date === "2026-11-19" && s.slot === "19:00")?.rubric).toBe(
      "galateo-per-umani",
    );
    expect(plannedSlots(DEFAULT_PLAN, "2026-10-26", "2026-11-01")).toEqual([]);
  });

  it("hides the slots a piece fills, matching the rubric first", () => {
    const planned = plannedSlots(DEFAULT_PLAN, "2026-11-08", "2026-11-08");
    const piece = (rubric: string, extra = {}) => ({
      date: "2026-11-08",
      slot: "19:00" as const,
      rubric,
      status: "pronto",
      archived: false,
      ...extra,
    });
    expect(emptySlots(planned, [piece("carosello")]).map((s) => s.rubric)).toEqual(["compilation"]);
    expect(emptySlots(planned, [piece("speciale")]).map((s) => s.rubric)).toEqual(["carosello"]);
    expect(emptySlots(planned, [piece("compilation"), piece("carosello")])).toEqual([]);
    expect(
      emptySlots(planned, [piece("compilation", { status: "scartato" }), piece("carosello")]).map(
        (s) => s.rubric,
      ),
    ).toEqual(["compilation"]);
  });
});

describe("to do", () => {
  const now = new Date("2026-11-05T10:00:00Z");
  const piece = (overrides: Partial<TodoPiece>): TodoPiece => ({
    code: "ep001",
    title: "Il Trono ep. 1",
    date: "2026-11-02",
    question: null,
    voteResult: null,
    voteCloses: null,
    archived: false,
    status: "pronto",
    layers: [],
    ...overrides,
  });
  const layer = (overrides: Partial<TodoPiece["layers"][number]>) => ({
    platform: "tiktok" as const,
    active: true,
    publishStatus: "pubblicato" as const,
    plannedAt: "2026-11-02T18:00:00Z",
    publishedAt: "2026-11-02T18:00:00Z",
    pinnedComment: null,
    pinnedCommentDone: false,
    metrics: 0,
    ...overrides,
  });

  it("collects what needs an action", () => {
    const items = todoItems(
      [
        piece({
          question: "PAIRING o RESET?",
          voteCloses: "2026-11-04",
          layers: [layer({ pinnedComment: "Vota!" })],
        }),
        piece({
          code: "caf002",
          title: "Cafoni Umani",
          date: "2026-11-07",
          layers: [layer({ publishStatus: "pronto", plannedAt: "2026-11-07T18:00:00Z" })],
        }),
        piece({ code: "old", archived: true, layers: [layer({ pinnedComment: "x" })] }),
      ],
      [{ date: "2026-11-09", slot: "19:00", rubric: "il-trono" }],
      now,
      () => "Il Trono",
    );
    expect(items.map((i) => i.kind)).toEqual(["pin", "metrics", "vote", "schedule", "slot"]);
    expect(items.at(-1)?.text).toBe("Slot vuoto: Il Trono (19:00)");
  });
});

describe("generated codes", () => {
  it("uses the rubric's established prefix", () => {
    expect(codePrefix("il-trono")).toBe("ep");
    expect(codePrefix("il-confessionale")).toBe("conf");
    expect(codePrefix("nuova-rubrica")).toBe("nuovarubrica");
  });

  it("takes one more than the highest number of the prefix", () => {
    expect(nextCode("ep", [])).toBe("ep001");
    expect(nextCode("ep", ["ep001", "ep007", "ep003", "speciale-halloween"])).toBe("ep008");
    // "epx002" and "ep" alone do not count.
    expect(nextCode("ep", ["epx002", "ep", "ep1000"])).toBe("ep1001");
  });
});

describe("to-do keys", () => {
  it("tell items apart by kind, piece, platform, day and slot", () => {
    const base = {
      kind: "schedule",
      code: "ep001",
      platform: "tiktok",
      date: "2026-11-02",
    } as const;
    expect(todoKey(base)).toBe("schedule|ep001|tiktok|2026-11-02||");
    expect(todoKey({ ...base, platform: "youtube" })).not.toBe(todoKey(base));
    const slot = { date: "2026-11-02", slot: "19:00", rubric: "il-trono" } as const;
    expect(todoKey({ kind: "slot", code: null, platform: null, date: slot.date, slot })).toBe(
      "slot|||2026-11-02|19:00|il-trono",
    );
  });
});

describe("writer project", () => {
  it("gives every piece one Instagram layer, its format from the rubric", () => {
    expect(defaultLayers("notizia-ai-dal-loop", "18:00", "scrittore")).toEqual([
      { platform: "instagram", details: { kind: "Carosello" } },
    ]);
    expect(defaultLayers("dietro-le-quinte", "18:00", "scrittore")).toEqual([
      { platform: "instagram", details: { kind: "Reel" } },
    ]);
    // A rubric added later: a post.
    expect(defaultLayers("nuova-rubrica", "18:00", "scrittore")).toEqual([
      { platform: "instagram", details: { kind: "Post" } },
    ]);
  });

  it("plans one rubric a day at 18:00, every week", () => {
    const week = plannedSlots(WRITER_DEFAULT_PLAN, "2026-11-23", "2026-11-29");
    expect(week).toHaveLength(7);
    expect(new Set(week.map((s) => s.slot))).toEqual(new Set(["18:00"]));
    expect(new Set(week.map((s) => s.rubric)).size).toBe(7);
    expect(week.every((s) => PROJECTS.scrittore.slots.includes(s.slot))).toBe(true);
    expect(codePrefix("la-parola-della-settimana")).toBe("parola");
  });
});

describe("social channels", () => {
  it("lists five channels under /social, the old two keeping their keys", () => {
    expect(CONTENT_PROJECTS).toEqual([
      "robotti",
      "scrittore",
      "ufficio-relazioni",
      "squadra-corta-it",
      "squadra-corta-en",
    ]);
    for (const project of CONTENT_PROJECTS) {
      expect(PROJECTS[project].value).toBe(project);
      expect(PROJECTS[project].path).toBe(`/social/${project}`);
    }
    expect(PROJECTS["squadra-corta-en"]).toMatchObject({
      label: "Squadra Corta EN",
      platforms: ["youtube"],
      slots: ["13:00", "19:00"],
      cycles: true,
    });
  });

  it("keys match the format the database checks", () => {
    for (const project of CONTENT_PROJECTS) {
      expect(project).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
    }
    for (const platform of PLATFORMS) expect(platform).toMatch(/^[a-z][a-z0-9]*$/);
    for (const slot of SLOTS) expect(slot).toMatch(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);
  });

  it("only offers known platforms and slots", () => {
    for (const project of CONTENT_PROJECTS) {
      for (const p of PROJECTS[project].platforms) expect(PLATFORMS).toContain(p);
      for (const s of PROJECTS[project].slots) expect(SLOTS).toContain(s);
    }
  });

  it("every platform has a label and a details schema", () => {
    for (const platform of PLATFORMS) {
      expect(PLATFORM_LABELS[platform]).toBeTruthy();
      expect(DETAILS_SCHEMAS[platform].safeParse({}).success).toBe(true);
    }
    expect(DETAILS_SCHEMAS.linkedin.strict().safeParse({ caption: "Ciao" }).success).toBe(true);
    expect(DETAILS_SCHEMAS.linkedin.strict().safeParse({ title: "No" }).success).toBe(false);
  });

  it("new channels start with an empty plan", () => {
    expect(DEFAULT_PLANS["squadra-corta-it"]).toEqual([]);
    expect(DEFAULT_PLANS["squadra-corta-en"]).toEqual([]);
    expect(DEFAULT_PLANS.robotti).toBe(DEFAULT_PLAN);
    expect(DEFAULT_PLANS.scrittore).toBe(WRITER_DEFAULT_PLAN);
  });

  it("recognises channel keys", () => {
    expect(isContentProject("squadra-corta-it")).toBe(true);
    expect(isContentProject("robotti")).toBe(true);
    expect(isContentProject("altro")).toBe(false);
    expect(isContentProject(undefined)).toBe(false);
  });
});

describe("isWebUrl", () => {
  it("accepts empty and http(s) links only", () => {
    expect(isWebUrl("")).toBe(true);
    expect(isWebUrl("https://www.instagram.com/p/abc")).toBe(true);
    expect(isWebUrl("javascript:alert(1)")).toBe(false);
    expect(isWebUrl("data:text/html,x")).toBe(false);
    expect(isWebUrl("www.instagram.com")).toBe(false);
  });
});

describe("Ufficio Relazioni", () => {
  it("gives every piece TikTok, a YouTube Short and an Instagram Reel", () => {
    expect(defaultLayers("ur-bandierina", "18:00", "ufficio-relazioni")).toEqual([
      { platform: "tiktok", details: {} },
      { platform: "youtube", details: { kind: "Short", notForKids: true } },
      { platform: "instagram", details: { kind: "Reel" } },
    ]);
    expect(PROJECTS["ufficio-relazioni"]).toMatchObject({
      platforms: ["tiktok", "youtube", "instagram"],
      slots: ["18:00"],
      cycles: false,
    });
  });

  it("plans a rubric a weekday at 18:00 from 11 January 2027", () => {
    expect(plannedSlots(OFFICE_DEFAULT_PLAN, "2027-01-04", "2027-01-10")).toEqual([]);
    const week = plannedSlots(OFFICE_DEFAULT_PLAN, "2027-01-11", "2027-01-17");
    expect(week.map((s) => [s.date, s.slot, s.rubric])).toEqual([
      ["2027-01-11", "18:00", "ur-riavvolgi"],
      ["2027-01-12", "18:00", "ur-frase-pronta"],
      ["2027-01-13", "18:00", "ur-bandierina"],
      ["2027-01-14", "18:00", "ur-chat"],
      ["2027-01-15", "18:00", "ur-pausa-caffe"],
    ]);
  });

  it("continues the codes already used in the channel", () => {
    expect(nextCode(codePrefix("ur-riavvolgi"), ["ur-riav001", "ur-riav004"])).toBe("ur-riav005");
    expect(nextCode(codePrefix("ur-posta"), [])).toBe("ur-posta001");
  });
});
