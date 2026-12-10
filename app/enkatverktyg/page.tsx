"use client";

import {
  ANONYMITY_THRESHOLD,
  DEFAULT_CONSENT_TEXT,
  saveAndPublishSurvey,
  type AnonymityMode,
  type StoredQuestionKind,
  type SurveyStatus,
} from "@/lib/surveyStore";

import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ArrowLeft, Bot, Plus, RotateCcw, Send, Sparkles, Trash2 } from "lucide-react";

type QuestionKind =
  | "single_choice"
  | "multi_choice"
  | "scale"
  | "matrix"
  | "ranking"
  | "open_text"
  | "date_time_contact";

interface SurveyQuestionItem {
  id: string;
  kind: QuestionKind;
  prompt: string;
  required: boolean;
  options: string[];
  rows: string[];
  allowOther?: boolean;
  maxSelections?: number;
  scaleMin?: number;
  scaleMax?: number;
  scaleMinLabel?: string;
  scaleMaxLabel?: string;
  textLength?: "kort" | "lång";
  fieldFormat?: "valfritt" | "datum" | "tid" | "epost" | "nummer" | "intervall";
  consentNote?: string;
}

interface EphemeralChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

const QUESTION_CATALOG: Array<{
  kind: QuestionKind;
  label: string;
  bestFor: string;
  guidance: string;
  defaultPrompt: string;
  defaultOptions: string[];
  defaultRows: string[];
}> = [
  {
    kind: "single_choice",
    label: "Flerval (ett svar)",
    bestFor: "Demografi, tydliga kategorier eller val mellan ömsesidigt uteslutande alternativ.",
    guidance: 'Lägg ofta till "Annat (ange)" och undvik överlappande svarsalternativ.',
    defaultPrompt: "Vilket svarsalternativ beskriver din nuvarande situation bäst?",
    defaultOptions: ["Alternativ 1", "Alternativ 2", "Annat (ange)"],
    defaultRows: [],
  },
  {
    kind: "multi_choice",
    label: "Flerval (flera svar)",
    bestFor: "Funktioner användare gillar, kanaler de använder eller behov som kan gälla samtidigt.",
    guidance: "Ange tydligt om de kan välja flera (eller sätt ett maxantal).",
    defaultPrompt: "Vilka delar eller behov är mest aktuella för dig just nu? (Välj upp till 3)",
    defaultOptions: ["Trygghet i teamet", "Arbetsbelastning", "Återhämtning", "Tydliga mål"],
    defaultRows: [],
  },
  {
    kind: "scale",
    label: "Skalor (Likert, NPS, betyg)",
    bestFor: "Attityder, nöjdhet, kundlojalitet (NPS) eller upplevd svårighetsgrad.",
    guidance: "Håll skalan konsekvent genom enkäten och definiera ytterpunkterna tydligt.",
    defaultPrompt: "Hur sannolikt är det att du rekommenderar arbetsplatsen/tjänsten (0–10 NPS)?",
    defaultOptions: [],
    defaultRows: [],
  },
  {
    kind: "matrix",
    label: "Matris / Rutnät",
    bestFor: "Flera påståenden mot samma skala för att spara plats och tid.",
    guidance: "Begränsa antalet rader så att respondenter inte fastnar eller kryssar slentrianmässigt.",
    defaultPrompt: "Ta ställning till följande påståenden om trygghet och arbetsmiljö:",
    defaultOptions: ["Instämmer helt", "Instämmer delvis", "Tveksam", "Tar avstånd"],
    defaultRows: ["Jag känner psykologisk trygghet i gruppen", "Arbetsbelastningen är hållbar över tid"],
  },
  {
    kind: "ranking",
    label: "Ranking / Prioritering",
    bestFor: "Att tvinga fram en ordning mellan alternativ (1:a, 2:a, 3:e plats).",
    guidance: "Funkar bäst med få alternativ (cirka 3–6), annars blir det tungt.",
    defaultPrompt: "Prioritera följande förbättringsområden i ordning (1:a, 2:a, 3:e plats):",
    defaultOptions: ["Bättre kommunikation", "Minskad stress", "Tydligare roller", "Mer stöd"],
    defaultRows: [],
  },
  {
    kind: "open_text",
    label: "Öppen fritext (kort/lång)",
    bestFor: "Fördjupning, förbättringsförslag eller oväntade insikter.",
    guidance: "Använd sparsamt och helst som uppföljning på en kvantitativ fråga.",
    defaultPrompt: "Vad vill du lyfta fram som fördjupning eller förbättringsförslag?",
    defaultOptions: [],
    defaultRows: [],
  },
  {
    kind: "date_time_contact",
    label: "Datum, tid & kontaktfält",
    bestFor: "Bokningar, uppföljningar eller segmentering med e-post/ID.",
    guidance: "Ha tydlig datavalidering och informerande samtycke vid personuppgifter.",
    defaultPrompt: "Önskat datum/tid eller kontaktuppgift för uppföljning:",
    defaultOptions: [],
    defaultRows: [],
  },
];

let questionSeq = 0;

function createQuestion(kind: QuestionKind, index: number): SurveyQuestionItem {
  questionSeq += 1;
  const meta = QUESTION_CATALOG.find((item) => item.kind === kind) || QUESTION_CATALOG[0];
  return {
    id: `q-${kind}-${index}-${questionSeq}`,
    kind,
    prompt: meta.defaultPrompt,
    required: kind === "single_choice" || kind === "scale",
    options: [...meta.defaultOptions],
    rows: [...meta.defaultRows],
    allowOther: kind === "single_choice",
    maxSelections: kind === "multi_choice" ? 3 : undefined,
    scaleMin: kind === "scale" ? 0 : undefined,
    scaleMax: kind === "scale" ? 10 : undefined,
    scaleMinLabel: kind === "scale" ? "Inte alls" : undefined,
    scaleMaxLabel: kind === "scale" ? "Helt och hållet" : undefined,
    textLength: kind === "open_text" ? "lång" : undefined,
    fieldFormat: kind === "date_time_contact" ? "datum" : undefined,
    consentNote:
      kind === "date_time_contact"
        ? "Endast angivet frivilligt för uppföljning enligt informerat samtycke."
        : undefined,
  };
}

function buildPulseSurvey(): {
  title: string;
  track: "combined" | "safety" | "work_env";
  questions: SurveyQuestionItem[];
} {
  return {
    title: "Kort pulsmätning",
    track: "combined",
    questions: [
      {
        ...createQuestion("scale", 1),
        prompt: "Hur upplever du energin och balansen i arbetet just nu (0–10)?",
        scaleMin: 0,
        scaleMax: 10,
        scaleMinLabel: "Mycket låg",
        scaleMaxLabel: "Mycket hög",
      },
      {
        ...createQuestion("single_choice", 2),
        prompt: "Hur känns tempot den här veckan?",
        options: ["Lagom", "Något högt", "För högt", "Annat (ange)"],
        allowOther: true,
      },
      {
        ...createQuestion("open_text", 3),
        prompt: "Vad är det viktigaste vi bör känna till inför kommande vecka?",
        textLength: "kort",
      },
    ],
  };
}

function buildOnboardingSurvey(): {
  title: string;
  track: "combined" | "safety" | "work_env";
  questions: SurveyQuestionItem[];
} {
  return {
    title: "Onboarding-enkät",
    track: "combined",
    questions: [
      {
        ...createQuestion("scale", 1),
        prompt: "Hur välkommen och förberedd kände du dig under din start (1–5)?",
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: "Inte alls",
        scaleMaxLabel: "Mycket väl",
      },
      {
        ...createQuestion("multi_choice", 2),
        prompt: "Vad har varit mest hjälpsamt under introduktionen? (Välj upp till 3)",
        options: ["Introduktionsplan", "Fadder / mentor", "Genomgång av verktyg", "Teamträffar"],
        maxSelections: 3,
      },
      {
        ...createQuestion("open_text", 3),
        prompt: "Vad kan vi göra tydligare eller bättre för nästa nyanställd?",
        textLength: "lång",
      },
      {
        ...createQuestion("date_time_contact", 4),
        prompt: "Önskat datum/tid för avstämning eller kontaktuppgift:",
        fieldFormat: "datum",
        consentNote: "Används enbart för uppföljning av onboarding enligt samtycke.",
      },
    ],
  };
}

function buildWorkshopFollowupSurvey(): {
  title: string;
  track: "combined" | "safety" | "work_env";
  questions: SurveyQuestionItem[];
} {
  return {
    title: "Uppföljningsenkät efter workshop",
    track: "work_env",
    questions: [
      {
        ...createQuestion("scale", 1),
        prompt: "Hur värdefull upplevde du workshopen för ditt arbete (1–5)?",
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: "Lågt värde",
        scaleMaxLabel: "Högt värde",
      },
      {
        ...createQuestion("ranking", 2),
        prompt: "Rangordna vilka beslut eller insatser från workshopen som är viktigast att driva (1 = högst):",
        options: ["Nästa steg & ansvar", "Tidsplan & uppföljning", "Gemensamma arbetssätt", "Dokumentation & delning"],
      },
      {
        ...createQuestion("open_text", 3),
        prompt: "Vilken konkret insikt eller fråga tar du med dig härifrån?",
        textLength: "kort",
      },
    ],
  };
}

function reviewSurveyQuality(items: SurveyQuestionItem[]): string {
  if (items.length === 0) {
    return "Kvalitetsgranskning: Enkäten är tom. Börja med en tydlig skal- eller flervalsfråga och följ upp vid behov med en kort fritextfråga.";
  }
  const tips: string[] = [];

  let consecutiveOpen = 0;
  let hasConsecutiveOpen = false;
  for (const q of items) {
    if (q.kind === "open_text") {
      consecutiveOpen += 1;
      if (consecutiveOpen >= 2) hasConsecutiveOpen = true;
    } else {
      consecutiveOpen = 0;
    }
  }
  if (hasConsecutiveOpen) {
    tips.push("Flera öppna fritextfrågor i rad kan öka avhopp – sprid ut dem eller använd dem som uppföljning på kvantitativa frågor.");
  }

  const hasScale = items.some((q) => q.kind === "scale");
  if (!hasScale) {
    tips.push("Ingen skalfråga (Likert/NPS/betyg) hittades – lägg gärna till en skala för enkel jämförelse över tid.");
  }

  for (let i = 0; i < items.length; i++) {
    const q = items[i];
    if (q.kind === "ranking" && q.options.length > 6) {
      tips.push(`Fråga ${i + 1} (Ranking) har ${q.options.length} alternativ – begränsa helst till 3–6 alternativ.`);
    }
    if (q.kind === "matrix" && q.rows.length > 4) {
      tips.push(`Fråga ${i + 1} (Matris) har ${q.rows.length} rader – färre rader minskar risken för slentriansvar.`);
    }
    if (q.kind === "date_time_contact" && !q.consentNote?.trim()) {
      tips.push(`Fråga ${i + 1} (Kontakt/datum) saknar samtyckesnotis – lägg till informerat samtycke vid personuppgifter.`);
    }
  }

  if (tips.length === 0) {
    return `Kvalitetsgranskning (${items.length} frågor): Bra balans mellan struktur och nyans, tydliga frågetyper och rimlig längd.`;
  }
  return `Kvalitetsgranskning (${items.length} frågor): ` + tips.join(" ");
}

function buildCombinedSafetyWorkEnvSurvey(): {
  title: string;
  track: "combined" | "safety" | "work_env";
  questions: SurveyQuestionItem[];
} {
  return {
    title: "Sammanslagen Trygghets- & Arbetsmiljöenkät",
    track: "combined",
    questions: [
      {
        ...createQuestion("scale", 1),
        prompt: "Hur trygg och hållbar upplever du din arbetssituation just nu (0–10)?",
        scaleMin: 0,
        scaleMax: 10,
        scaleMinLabel: "Mycket låg trygghet / hög belastning",
        scaleMaxLabel: "Mycket hög trygghet / god balans",
      },
      {
        ...createQuestion("matrix", 2),
        prompt: "Bedöm trygghet och arbetsmiljö utifrån följande påståenden:",
        options: ["Stämmer sällan", "Delvis", "Stämmer oftast", "Stämmer helt"],
        rows: [
          "Jag vågar säga ifrån och ta upp svåra frågor i teamet",
          "Arbetskrav och resurser hänger ihop i vardagen",
          "Det finns utrymme för återhämtning efter intensiva perioder",
        ],
      },
      {
        ...createQuestion("multi_choice", 3),
        prompt: "Vilka områden behöver mest fokus framåt? (Välj upp till 3)",
        options: [
          "Psykologisk trygghet",
          "Arbetsbelastning & tempo",
          "Ledarskap & tydlighet",
          "Återhämtning & balans",
          "Fysisk arbetsmiljö",
        ],
        maxSelections: 3,
      },
      {
        ...createQuestion("ranking", 4),
        prompt: "Rangordna vad som skulle göra störst skillnad kommande kvartal (1 = högst):",
        options: [
          "Tydligare prioriteringar",
          "Mer tid för återhämtning",
          "Starkare teamdialog",
          "Bättre verktyg och stöd",
        ],
      },
      {
        ...createQuestion("open_text", 5),
        prompt: "Vad är viktigast att förstå bakom dina svar (trygghet eller arbetsmiljö)?",
        textLength: "lång",
      },
    ],
  };
}

export default function EnkatverktygPage() {


  const [drawerOpen, setDrawerOpen] = useState<boolean>(true);
  const [builderStep, setBuilderStep] = useState<"info" | "build" | "settings" | "preview" | "publish">("build");
  const [previewDevice, setPreviewDevice] = useState<"mobile" | "desktop">("mobile");
  const [surveyStartDate, setSurveyStartDate] = useState<string>("2026-12-10");
  const [surveyEndDate, setSurveyEndDate] = useState<string>("2026-12-31");
  const [remindersEnabled, setRemindersEnabled] = useState<boolean>(true);
  const [reminderCadence, setReminderCadence] = useState<string>("Efter 5 dagar");
  const [roleSummaryEnabled, setRoleSummaryEnabled] = useState<boolean>(true);
  const [surveyTitle, setSurveyTitle] = useState<string>(
    "Sammanslagen Trygghets- & Arbetsmiljöenkät"
  );
  const [surveyTrack, setSurveyTrack] = useState<"combined" | "safety" | "work_env">("combined");
  const [questions, setQuestions] = useState<SurveyQuestionItem[]>(() => [
    createQuestion("single_choice", 1),
    createQuestion("scale", 2),
    createQuestion("open_text", 3),
  ]);

  // Strikt lokal/ephemeral chat-state: sparas aldrig i sessioner/storage och nollställs vid sidlämnande
  const [chatMessages, setChatMessages] = useState<EphemeralChatMessage[]>([
    {
      id: "welcome-ephemeral",
      role: "assistant",
      text: "Hej! Jag hjälper dig bygga och justera enkäten här. Den här chatten sparas inte i sessioner och nollställs när du lämnar enkätverktyget. Be mig t.ex. skapa en trygghets- och arbetsmiljöenkät, lägga till en skala, matris, ranking eller byta titel.",
    },
  ]);
  const [chatInput, setChatInput] = useState<string>("");
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const [surveyStatus, setSurveyStatus] = useState<SurveyStatus>("active");
  const [anonymityMode, setAnonymityMode] = useState<AnonymityMode>("anonymous_group");
  const [consentText, setConsentText] = useState<string>(DEFAULT_CONSENT_TEXT);
  const [publishedSurveyId, setPublishedSurveyId] = useState<string>("");
  const [shareLink, setShareLink] = useState<string>("");
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [loginEmail, setLoginEmail] = useState<string>("");
  const [loginPassword, setLoginPassword] = useState<string>("");
  const [loginLoading, setLoginLoading] = useState<boolean>(false);
  const [loginError, setLoginError] = useState<string>("");

  useEffect(() => {
    let mounted = true;
    async function initAuth() {
      if (!supabase) {
        if (mounted) setAuthChecking(false);
        return;
      }
      const { data } = await supabase.auth.getSession();
      const email = data?.session?.user?.email || null;
      if (mounted) {
        setSessionEmail(email);
        setAuthChecking(false);
      }
    }
    initAuth();

    const sub = supabase?.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      setSessionEmail(session?.user?.email || null);
      setAuthChecking(false);
    });

    return () => {
      mounted = false;
      sub?.data?.subscription?.unsubscribe();
    };
  }, []);

  const handlePortalLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setLoginLoading(true);
    setLoginError("");
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: loginEmail.trim(),
        password: loginPassword,
      });
      if (error) throw error;
      setSessionEmail(data?.user?.email || loginEmail.trim());
      setLoginPassword("");
    } catch (err: unknown) {
      setLoginError(
        err instanceof Error ? err.message : "Kunde inte logga in på B2B-portalen."
      );
    } finally {
      setLoginLoading(false);
    }
  };

  const handlePortalLogout = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    setSessionEmail(null);
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tpl = params.get("template");
    if (tpl === "pulse") {
      const built = buildPulseSurvey();
      setSurveyTitle(built.title);
      setSurveyTrack(built.track);
      setQuestions(built.questions);
    } else if (tpl === "onboarding") {
      const built = buildOnboardingSurvey();
      setSurveyTitle(built.title);
      setSurveyTrack(built.track);
      setQuestions(built.questions);
    } else if (tpl === "workshop") {
      const built = buildWorkshopFollowupSurvey();
      setSurveyTitle(built.title);
      setSurveyTrack(built.track);
      setQuestions(built.questions);
    } else if (tpl === "combined") {
      setSurveyTitle("Sammanslagen Trygghets- & Arbetsmiljöenkät");
      setSurveyTrack("combined");
    }
  }, []);

  const handlePublishSurvey = async () => {
    const saved = await saveAndPublishSurvey({
      id: publishedSurveyId || undefined,
      title: surveyTitle,
      track: surveyTrack,
      status: surveyStatus,
      anonymityMode,
      minGroupSize: ANONYMITY_THRESHOLD,
      consentText,
      questions: questions.map((q) => {
        const raw = q as unknown as Record<string, unknown>;
        const textLength: "short" | "long" | undefined =
          q.textLength === "lång"
            ? "long"
            : q.textLength === "kort"
              ? "short"
              : undefined;
        const kindMap: Record<QuestionKind, StoredQuestionKind> = {
          single_choice: "single_choice",
          multi_choice: "multiple_choice",
          scale: "scale",
          matrix: "matrix",
          ranking: "ranking",
          open_text: "open_text",
          date_time_contact: "date_contact",
        };
        return {
          id: q.id,
          kind: kindMap[q.kind] || "single_choice",
          prompt: q.prompt,
          required: q.required,
          options: Array.isArray(q.options) ? q.options : undefined,
          includeOther: Boolean(q.allowOther),
          scaleMin: typeof q.scaleMin === "number" ? q.scaleMin : undefined,
          scaleMax: typeof q.scaleMax === "number" ? q.scaleMax : undefined,
          matrixRows: Array.isArray(q.rows) ? q.rows : undefined,
          matrixColumns:
            Array.isArray(raw.matrixColumns) ? (raw.matrixColumns as string[]) : undefined,
          textLength,
          contactFormat:
            q.fieldFormat === "epost"
              ? "email"
              : q.fieldFormat === "nummer"
                ? "number"
                : q.fieldFormat === "intervall"
                  ? "range"
                  : q.fieldFormat === "valfritt"
                    ? "any"
                    : undefined,
        };
      }),
    });
    setPublishedSurveyId(saved.id);
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    setShareLink(`${origin}/enkat/${saved.id}`);
    setCopiedLink(false);
  };

  useEffect(() => {
    return () => {
      setChatMessages([]);
      setChatInput("");
    };
  }, []);

  const catalogByKind = useMemo(() => {
    const map = new Map<QuestionKind, (typeof QUESTION_CATALOG)[number]>();
    for (const item of QUESTION_CATALOG) {
      map.set(item.kind, item);
    }
    return map;
  }, []);

  const handleAddQuestion = (kind: QuestionKind) => {
    setQuestions((prev) => [...prev, createQuestion(kind, prev.length + 1)]);
    const label = catalogByKind.get(kind)?.label || "Fråga";
    setStatusBanner(`Lade till frågetypen "${label}".`);
  };

  const handleUpdateQuestion = (id: string, patch: Partial<SurveyQuestionItem>) => {
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const handleRemoveQuestion = (id: string) => {
    setQuestions((prev) => prev.filter((q) => q.id !== id));
  };

  const handleResetEphemeralChat = () => {
    setChatMessages([
      {
        id: `reset-${Date.now()}`,
        role: "assistant",
        text: "Chatten i enkätverktyget har nollställts lokalt och sparas inte i några sessioner.",
      },
    ]);
    setChatInput("");
  };

  const executeFalkAction = (rawCommand: string): string => {
    const trimmed = rawCommand.trim();
    const lower = trimmed.toLowerCase();

    const extractCount = (text: string): number => {
      const digitMatch = text.match(/\b(\d+)\b/);
      if (digitMatch) {
        const parsed = parseInt(digitMatch[1], 10);
        if (!Number.isNaN(parsed) && parsed > 0) return Math.min(parsed, 15);
      }
      const wordMap: Record<string, number> = {
        en: 1,
        ett: 1,
        tva: 2,
        två: 2,
        tre: 3,
        fyra: 4,
        fem: 5,
        sex: 6,
        sju: 7,
        atta: 8,
        åtta: 8,
        nio: 9,
        tio: 10,
      };
      for (const [word, num] of Object.entries(wordMap)) {
        if (new RegExp(`\\b${word}\\b`, "i").test(text)) return num;
      }
      return 1;
    };

    const detectKind = (text: string, indexOffset: number): QuestionKind => {
      if (text.includes("matris") || text.includes("rutnät") || text.includes("rutnat")) return "matrix";
      if (text.includes("ranking") || text.includes("priorit")) return "ranking";
      if (text.includes("skala") || text.includes("likert") || text.includes("nps") || text.includes("betyg")) return "scale";
      if (text.includes("flerval") || text.includes("flera svar")) return "multi_choice";
      if (text.includes("enkelval") || text.includes("ett svar") || text.includes("flerval (ett")) return "single_choice";
      if (text.includes("fritext") || text.includes("öppen") || text.includes("oppen")) return "open_text";
      if (text.includes("datum") || text.includes("kontakt") || text.includes("tid")) return "date_time_contact";
      const cycle: QuestionKind[] = ["scale", "single_choice", "open_text", "multi_choice", "ranking", "matrix"];
      return cycle[indexOffset % cycle.length];
    };

    const titleMatch = trimmed.match(/(?:byt titel till|ändra titel till|andra titel till|titel:|döp om till|dop om till)\s+["“']?([^"”'\n]+)["”']?/i);
    if (titleMatch && titleMatch[1]?.trim()) {
      const nextTitle = titleMatch[1].trim();
      setSurveyTitle(nextTitle);
      return `Jag har uppdaterat enkättiteln till "${nextTitle}".`;
    }

    if (lower.includes("granska")) {
      return reviewSurveyQuality(questions);
    }

    if (lower.includes("pulsmätning") || lower.includes("pulsmatning") || lower.includes("puls")) {
      const built = buildPulseSurvey();
      setSurveyTitle(built.title);
      setSurveyTrack(built.track);
      setQuestions(built.questions);
      return `Jag har skapat en "${built.title}" med ${built.questions.length} frågor (skala, enkelval och kort fritext).`;
    }

    if (lower.includes("onboarding")) {
      const built = buildOnboardingSurvey();
      setSurveyTitle(built.title);
      setSurveyTrack(built.track);
      setQuestions(built.questions);
      return `Jag har skapat en "${built.title}" med ${built.questions.length} frågor (betygsskala, flerval, fritext och uppföljningsfält).`;
    }

    if (lower.includes("workshop") || lower.includes("uppföljningsenkät") || lower.includes("uppfoljningsenkat")) {
      const built = buildWorkshopFollowupSurvey();
      setSurveyTitle(built.title);
      setSurveyTrack(built.track);
      setQuestions(built.questions);
      return `Jag har skapat en "${built.title}" med ${built.questions.length} frågor (skala, ranking och kort fritext).`;
    }

    if (
      lower.includes("hel enkät") ||
      lower.includes("hel enkat") ||
      lower.includes("skapa en enkät") ||
      lower.includes("skapa en enkat") ||
      (lower.includes("trygghet") && (lower.includes("arbetsmiljö") || lower.includes("arbetsmiljo")))
    ) {
      const built = buildCombinedSafetyWorkEnvSurvey();
      setSurveyTitle(built.title);
      setSurveyTrack(built.track);
      setQuestions(built.questions);
      return `Jag har skapat en komplett "${built.title}" med ${built.questions.length} frågor (skala, matris, flerval, ranking och öppen fritext).`;
    }

    if (
      lower.includes("fråga") ||
      lower.includes("fraga") ||
      lower.includes("utöka") ||
      lower.includes("utoka") ||
      lower.includes("lägg till") ||
      lower.includes("lagg till") ||
      lower.includes("matris") ||
      lower.includes("rutnät") ||
      lower.includes("rutnat") ||
      lower.includes("ranking") ||
      lower.includes("priorit") ||
      lower.includes("skala") ||
      lower.includes("likert") ||
      lower.includes("nps") ||
      lower.includes("flerval") ||
      lower.includes("fritext")
    ) {
      const count = extractCount(lower);
      const addedLabels: string[] = [];
      setQuestions((prev) => {
        const next = [...prev];
        for (let i = 0; i < count; i++) {
          const kind = detectKind(lower, prev.length + i);
          next.push(createQuestion(kind, next.length + 1));
          addedLabels.push(catalogByKind.get(kind)?.label || kind);
        }
        return next;
      });
      const summary = addedLabels.length > 0 ? ` (${addedLabels.join(", ")})` : "";
      return `Jag har lagt till ${count} ${count === 1 ? "ny fråga" : "nya frågor"}${summary} i enkäten.`;
    }

    if (lower.includes("arbetsmiljö") || lower.includes("arbetsmiljo")) {
      setSurveyTrack("work_env");
      return "Jag har bytt enkätspår till Arbetsmiljö.";
    }
    if (lower.includes("trygghet")) {
      setSurveyTrack("safety");
      return "Jag har bytt enkätspår till Trygghet.";
    }
    if (lower.includes("sammanslagen") || lower.includes("kombinerad")) {
      setSurveyTrack("combined");
      return "Jag har bytt enkätspår till Sammanslagen (Trygghet + Arbetsmiljö).";
    }

    setQuestions((prev) => [...prev, createQuestion("open_text", prev.length + 1)]);
    return `Jag tolkade "${trimmed}" som en begäran om att anpassa enkäten och la till en ny fråga. Du kan också be mig t.ex. "lägg till 2 frågor", "skapa en pulsmätning", "byt titel till ..." eller "granska enkäten".`;
  };

  const handleFalkCommand = (rawCommand: string) => {
    const trimmed = rawCommand.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();

    const userMsg: EphemeralChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: "user",
      text: trimmed,
    };

    const isRepeatCommand =
      /^(gör det igen|gor det igen|upprepa|samma igen|en till likadan|kör det igen|kor det igen|igen)[.!?]*$/i.test(
        lower
      ) ||
      lower.includes("senaste kommandot") ||
      lower.includes("det senaste kommandot") ||
      lower.includes("samma som sist");

    const previousUserMsg = [...chatMessages].reverse().find((m) => m.role === "user");
    const effectiveCommand = isRepeatCommand && previousUserMsg ? previousUserMsg.text : trimmed;

    let replyText = executeFalkAction(effectiveCommand);
    if (isRepeatCommand && previousUserMsg) {
      replyText = `Jag utförde det senaste kommandot ("${previousUserMsg.text}") igen: ${replyText}`;
    } else if (isRepeatCommand && !previousUserMsg) {
      replyText =
        'Det finns inget tidigare kommando i den här chatten än. Skriv t.ex. "lägg till 2 frågor" eller "skapa en pulsmätning".';
    }

    const assistantMsg: EphemeralChatMessage = {
      id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: "assistant",
      text: replyText,
    };

    setChatMessages((prev) => [...prev, userMsg, assistantMsg]);
    setChatInput("");
  };;



  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#E8DCC4] text-[#1C211B] flex items-center justify-center p-6">
        <p className="text-sm tracking-wide text-[#4E5C4B] font-medium">
          Verifierar B2B-beh&ouml;righet...
        </p>
      </div>
    );
  }

  if (!sessionEmail) {
    return (
      <div className="min-h-screen bg-[#E8DCC4] text-[#1C211B] flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md bg-[#F7F2E8] border border-[#4E5C4B]/20 rounded-2xl p-8">
          <div className="mb-4 flex items-center justify-between gap-2">
            <a
              href="/b2b"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4E5C4B] hover:text-[#1C211B] transition"
            >
              <span>&larr;</span>
              <span>Till B2B-portalen</span>
            </a>
            <a
              href="/"
              className="text-xs font-medium text-[#4E5C4B] hover:text-[#1C211B] transition"
            >
              Startsida
            </a>
          </div>
          <p className="text-xs uppercase tracking-[0.2em] text-[#4E5C4B] font-semibold">
            FALK B2B &middot; ENK&Auml;TVERKTYG
          </p>
          <h1 className="text-2xl font-semibold text-[#1C211B] mt-1">
            B2B-inloggning kr&auml;vs
          </h1>
          <p className="text-sm text-[#4E5C4B] mt-2 leading-relaxed">
            Enk&auml;tverktyget &auml;r endast tillg&auml;ngligt n&auml;r du &auml;r inloggad p&aring; B2B-portalen.
          </p>
          <form onSubmit={handlePortalLogin} className="space-y-4 mt-5">
            <div>
              <label className="block text-xs font-semibold text-[#4E5C4B] mb-1">
                E-postadress
              </label>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="namn@organisation.se"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#4E5C4B]/25 text-sm text-[#1C211B] focus:outline-none focus:border-[#4E5C4B]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#4E5C4B] mb-1">
                L&ouml;senord
              </label>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Ditt l&ouml;senord"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#4E5C4B]/25 text-sm text-[#1C211B] focus:outline-none focus:border-[#4E5C4B]"
              />
            </div>
            {loginError && (
              <p className="text-xs font-medium text-[#8F3519]">{loginError}</p>
            )}
            <button
              type="submit"
              disabled={loginLoading}
              className="w-full py-2.5 px-4 rounded-xl bg-[#3D4A3A] text-white text-sm font-medium hover:bg-[#2D382B] transition disabled:opacity-50"
            >
              {loginLoading ? "Loggar in..." : "Logga in på B2B-portalen"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4EFE6] text-[#1C211B]">
      <header className="border-b border-[#3D4A3A]/15 bg-[#F4EFE6]/95 fixed top-0 left-0 right-0 z-30 backdrop-blur-sm">
        <div className="w-full px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Växla sidomeny"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen((prev) => !prev)}
              className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-[#3D4A3A]/25 bg-[#FAF6EE] text-[#2F3B2C] hover:bg-[#E7DEC8] transition"
            >
              <span className="flex flex-col gap-1 w-4" aria-hidden="true">
                <span className="block h-0.5 w-full bg-current rounded" />
                <span className="block h-0.5 w-full bg-current rounded" />
                <span className="block h-0.5 w-full bg-current rounded" />
              </span>
            </button>

            <a href="/" className="flex items-center gap-2.5">
              <svg
                viewBox="0 0 48 48"
                className="w-9 h-9 text-[#1C211B] shrink-0"
                fill="none"
                aria-hidden="true"
              >
                <circle cx="24" cy="24" r="20" stroke="currentColor" strokeWidth="1.6" />
                <circle cx="24" cy="24" r="16.5" stroke="currentColor" strokeWidth="1.1" />
                <polygon points="24,5 27,21 24,24 21,21" fill="#3D4A3A" stroke="currentColor" strokeWidth="1.1" />
                <polygon points="24,43 27,27 24,24 21,27" fill="#FAF6EE" stroke="currentColor" strokeWidth="1.1" />
                <polygon points="43,24 27,27 24,24 27,21" fill="#B86B43" stroke="currentColor" strokeWidth="1.1" />
                <polygon points="5,24 21,27 24,24 21,21" fill="#FAF6EE" stroke="currentColor" strokeWidth="1.1" />
                <circle cx="24" cy="24" r="2.2" fill="currentColor" />
              </svg>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-serif text-xl tracking-[0.14em] text-[#1C211B] font-normal">
                    FALK
                  </span>
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#3D4A3A] text-[#FAF6EE] font-medium">
                    Enk&auml;tverktyg
                  </span>
                </div>
                <p className="text-[11px] italic text-[#4E5C4B] leading-tight">
                  En kompass med perspektiv
                </p>
              </div>
            </a>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-[#4E5C4B] hidden sm:inline">{sessionEmail}</span>
            <button
              type="button"
              onClick={handlePortalLogout}
              className="px-3.5 py-1.5 rounded-lg border border-[#3D4A3A]/30 bg-[#FAF6EE] text-xs font-medium text-[#1C211B] hover:bg-[#E7DEC8] transition"
            >
              Logga ut
            </button>
          </div>
        </div>
      </header>

      <main className={`min-h-screen pt-[68px] bg-[#F4EFE6] transition-all duration-200 ${drawerOpen ? "lg:pl-60" : "lg:pl-0"}`}>
        {drawerOpen && (
          <aside
            aria-label="B2B-filtermeny"
            className="mb-6 lg:mb-0 lg:fixed lg:left-0 lg:top-[68px] lg:bottom-0 lg:w-60 lg:overflow-y-auto bg-[#2F3B2C] text-[#F4EFE6] border-b lg:border-b-0 lg:border-r border-[#1F281D] p-4 space-y-4 z-20"
          >
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#C7D1C2]">
                Enk&auml;tmeny
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="text-[11px] text-[#C7D1C2] hover:text-white transition"
              >
                D&ouml;lj
              </button>
            </div>
            <nav aria-label="Enkätsektioner" className="flex flex-col gap-1.5">
              <a
                href="/b2b#oversikt"
                className="px-3 py-2 rounded-xl text-xs font-medium transition border bg-[#3A4837] text-[#E6ECE2] border-white/10 hover:bg-[#465742]"
              >
                &Ouml;versikt
              </a>
              <a
                href="/enkatverktyg"
                className="px-3 py-2 rounded-xl text-xs font-medium transition border bg-[#B5C4AE] text-[#1C211B] border-[#B5C4AE] font-semibold"
              >
                Skapa enk&auml;t
              </a>
              <a
                href="/b2b#matningar"
                className="px-3 py-2 rounded-xl text-xs font-medium transition border bg-[#3A4837] text-[#E6ECE2] border-white/10 hover:bg-[#465742]"
              >
                Mina enk&auml;ter &amp; resultat
              </a>
              <a
                href="/b2b#samtal"
                className="px-3 py-2 rounded-xl text-xs font-medium transition border bg-[#3A4837] text-[#E6ECE2] border-white/10 hover:bg-[#465742]"
              >
                &Aring;tg&auml;rdsplaner &amp; samtal
              </a>
              <a
                href="/b2b#organisation"
                className="px-3 py-2 rounded-xl text-xs font-medium transition border bg-[#3A4837] text-[#E6ECE2] border-white/10 hover:bg-[#465742]"
              >
                Organisation &amp; integritet
              </a>
            </nav>
            <div className="text-[11px] text-[#C7D1C2] pt-3 border-t border-white/15 space-y-1.5">
              <div>
                Aktiv vy: <strong className="text-white">/enkatverktyg</strong>
              </div>
              <a href="/b2b" className="block underline hover:text-white transition">
                Tillbaka till B2B-portalen
              </a>
            </div>
          </aside>
        )}
        <div className="w-full max-w-none px-4 sm:px-7 py-6 space-y-5">
          {/* Stegindikator enligt skapad/bygg/inställningar/förhandsgranska/publicera */}
          <div className="rounded-2xl bg-[#FAF6EE] border border-[#3D4A3A]/15 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 sm:gap-4">
              {(
                [
                  { id: "info", step: "1", label: "Grundinfo" },
                  { id: "build", step: "2", label: "Bygg enkät" },
                  { id: "settings", step: "3", label: "Inställningar" },
                  { id: "preview", step: "4", label: "Förhandsgranska" },
                  { id: "publish", step: "5", label: "Publicera" },
                ] as const
              ).map((s) => {
                const active = builderStep === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setBuilderStep(s.id)}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition ${
                      active
                        ? "bg-[#B86B43] text-white"
                        : "bg-[#F4EFE6] text-[#4E5C4B] hover:bg-[#E7DEC8]"
                    }`}
                  >
                    <span className="font-semibold">{s.step}</span>
                    <span>{s.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewDevice((d) => (d === "mobile" ? "desktop" : "mobile"))}
                className="px-3 py-1.5 rounded-xl border border-[#3D4A3A]/20 bg-[#F4EFE6] text-xs font-medium text-[#1C211B] hover:bg-[#E7DEC8] transition"
              >
                F&ouml;rhandsgranskning: {previewDevice === "mobile" ? "Mobil" : "Skrivbord"}
              </button>
            </div>
          </div>

          <div className="space-y-6">
            
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#F7F2E8] border border-[#4E5C4B]/20 px-5 py-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#4E5C4B]">
                  FALK Enk&auml;tverktyg
                </p>
                <h1 className="text-xl font-semibold text-[#1C211B] mt-0.5">
                  Bygg och anpassa enk&auml;ter
                </h1>
                <p className="text-xs text-[#4E5C4B] mt-1">
                  Fullst&auml;ndiga fr&aring;getyper, f&auml;rdiga mallar, kvalitetsgranskning och bollplank med FALK.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href="/b2b"
                  className="px-3.5 py-2 rounded-xl text-xs font-medium border border-[#4E5C4B]/25 bg-white/80 text-[#1C211B] hover:bg-[#E8DCC4]/60 transition"
                >
                  &Ouml;ppna B2B-portalen
                </a>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-[1.65fr_1fr]">
              <div className="space-y-6">
            <div className="rounded-2xl border border-black/10 bg-white/85 p-5 shadow-sm space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="survey-title-input" className="block text-xs font-bold uppercase tracking-wide text-[#3E5C3A]">
                    Enkättitel
                  </label>
                  <input
                    id="survey-title-input"
                    type="text"
                    value={surveyTitle}
                    onChange={(e) => setSurveyTitle(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-black/15 bg-white px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="survey-track-select" className="block text-xs font-bold uppercase tracking-wide text-[#3E5C3A]">
                    Enkätspår
                  </label>
                  <select
                    id="survey-track-select"
                    value={surveyTrack}
                    onChange={(e) =>
                      setSurveyTrack(e.target.value as "combined" | "safety" | "work_env")
                    }
                    className="mt-1.5 w-full rounded-xl border border-black/15 bg-white px-3.5 py-2 text-sm"
                  >
                    <option value="combined">Sammanslagen (Trygghet + Arbetsmiljö)</option>
                    <option value="safety">Trygghetsenkät</option>
                    <option value="work_env">Arbetsmiljöenkät</option>
                  </select>
                </div>
              </div>

              <div>
                <h2 className="text-sm font-bold">Lägg till frågetyp (Viktiga frågealternativ)</h2>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {QUESTION_CATALOG.map((item) => (
                    <button
                      key={item.kind}
                      type="button"
                      onClick={() => handleAddQuestion(item.kind)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#3E5C3A]/30 bg-[#3E5C3A]/10 px-3 py-1.5 text-xs font-semibold text-[#2F3B2D] transition hover:bg-[#3E5C3A]/20"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

                        <div className="rounded-2xl bg-[#FAF6EE] border border-[#3D4A3A]/15 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#1C211B]">
                    Publicera svarslänk, anonymitet &amp; samtycke
                  </h2>
                  <p className="text-xs text-[#4E5C4B] mt-0.5">
                    Skapa en svarslänk till medarbetare och kollegor med k-anonymitet (minst {ANONYMITY_THRESHOLD} svar för gruppresultat) och samtycke.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Enkätstatus"
                    value={surveyStatus}
                    onChange={(e) => setSurveyStatus(e.target.value as SurveyStatus)}
                    className="rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
                  >
                    <option value="active">Aktiv (öppen för svar)</option>
                    <option value="draft">Utkast</option>
                    <option value="closed">Stängd</option>
                  </select>
                  <button
                    type="button"
                    onClick={handlePublishSurvey}
                    className="px-4 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
                  >
                    Publicera &amp; skapa länk
                  </button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-[#1C211B]">Anonymitetsläge</span>
                  <select
                    value={anonymityMode}
                    onChange={(e) => setAnonymityMode(e.target.value as AnonymityMode)}
                    className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
                  >
                    <option value="anonymous_group">
                      Grupp-anonym (tröskel k ≥ {ANONYMITY_THRESHOLD}, ingen identitet i svar)
                    </option>
                    <option value="identified_with_consent">
                      Identifierad med uttryckligt samtycke (GDPR)
                    </option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-[#1C211B]">Samtyckes- &amp; integritetstext</span>
                  <input
                    type="text"
                    value={consentText}
                    onChange={(e) => setConsentText(e.target.value)}
                    className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
                  />
                </label>
              </div>

              {shareLink && (
                <div className="rounded-xl bg-white/90 border border-[#4E5C4B]/20 p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs break-all">
                    <span className="font-semibold text-[#1C211B]">Svarslänk: </span>
                    <a href={`/enkat/${publishedSurveyId}`} className="underline text-[#4E5C4B]">
                      {shareLink}
                    </a>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof navigator !== "undefined" && navigator.clipboard) {
                          navigator.clipboard.writeText(shareLink).catch(() => {});
                        }
                        setCopiedLink(true);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#4E5C4B]/25 bg-[#F7F2E8] text-xs font-medium text-[#1C211B]"
                    >
                      {copiedLink ? "Kopierad" : "Kopiera länk"}
                    </button>
                    <a
                      href={`/enkat/${publishedSurveyId}`}
                      className="px-3 py-1.5 rounded-lg bg-[#3D4A3A] text-white text-xs font-medium"
                    >
                      Öppna svarsvy
                    </a>
                  </div>
                </div>
              )}
            </div>

<div className="space-y-4">
              {questions.map((q, idx) => {
                const meta = catalogByKind.get(q.kind);
                return (
                  <div
                    key={q.id}
                    className="rounded-2xl border border-black/10 bg-white/85 p-5 shadow-sm space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="inline-block rounded-full bg-[#3E5C3A]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#2F3B2D]">
                          Fråga {idx + 1} · {meta?.label || q.kind}
                        </span>
                        {meta && (
                          <p className="mt-1 text-[11px] text-[#4A5248]">
                            <strong>När den passar bäst:</strong> {meta.bestFor} · <strong>Tänk på:</strong> {meta.guidance}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveQuestion(q.id)}
                        aria-label={`Ta bort fråga ${idx + 1}`}
                        className="rounded-lg p-1.5 text-[#5A6258] hover:bg-black/5 hover:text-black"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <input
                      type="text"
                      value={q.prompt}
                      onChange={(e) => handleUpdateQuestion(q.id, { prompt: e.target.value })}
                      className="w-full rounded-xl border border-black/15 bg-white px-3.5 py-2 text-sm font-medium"
                    />

                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={q.required}
                          onChange={(e) => handleUpdateQuestion(q.id, { required: e.target.checked })}
                        />
                        <span>Obligatorisk</span>
                      </label>

                      {(q.kind === "single_choice" || q.kind === "multi_choice" || q.kind === "ranking") && (
                        <label className="flex-1 min-w-[220px]">
                          <span className="sr-only">Svarsalternativ</span>
                          <input
                            type="text"
                            value={q.options.join(" | ")}
                            onChange={(e) =>
                              handleUpdateQuestion(q.id, {
                                options: e.target.value
                                  .split("|")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="Alternativ separerade med |"
                            className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </label>
                      )}

                      {q.kind === "single_choice" && (
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={Boolean(q.allowOther)}
                            onChange={(e) =>
                              handleUpdateQuestion(q.id, { allowOther: e.target.checked })
                            }
                          />
                          <span>Annat (ange)</span>
                        </label>
                      )}

                      {q.kind === "multi_choice" && (
                        <label className="inline-flex items-center gap-1.5">
                          <span>Maxval:</span>
                          <input
                            type="number"
                            min={1}
                            max={10}
                            value={q.maxSelections ?? 3}
                            onChange={(e) =>
                              handleUpdateQuestion(q.id, {
                                maxSelections: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            className="w-16 rounded-lg border border-black/15 bg-white px-2 py-1 text-xs"
                          />
                        </label>
                      )}

                      {q.kind === "scale" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <span>Skala:</span>
                          <input
                            type="number"
                            value={q.scaleMin ?? 0}
                            onChange={(e) =>
                              handleUpdateQuestion(q.id, { scaleMin: Number(e.target.value) || 0 })
                            }
                            className="w-16 rounded-lg border border-black/15 bg-white px-2 py-1 text-xs"
                          />
                          <span>till</span>
                          <input
                            type="number"
                            value={q.scaleMax ?? 10}
                            onChange={(e) =>
                              handleUpdateQuestion(q.id, { scaleMax: Number(e.target.value) || 5 })
                            }
                            className="w-16 rounded-lg border border-black/15 bg-white px-2 py-1 text-xs"
                          />
                        </div>
                      )}

                      {q.kind === "matrix" && (
                        <label className="flex-1 min-w-[220px]">
                          <input
                            type="text"
                            value={q.rows.join(" | ")}
                            onChange={(e) =>
                              handleUpdateQuestion(q.id, {
                                rows: e.target.value
                                  .split("|")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="Matrisrader separerade med |"
                            className="w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </label>
                      )}

                      {q.kind === "open_text" && (
                        <select
                          value={q.textLength || "lång"}
                          onChange={(e) =>
                            handleUpdateQuestion(q.id, {
                              textLength: e.target.value as "kort" | "lång",
                            })
                          }
                          className="rounded-lg border border-black/15 bg-white px-2.5 py-1 text-xs"
                        >
                          <option value="kort">Kort fritext</option>
                          <option value="lång">Lång fritext</option>
                        </select>
                      )}

                      {q.kind === "date_time_contact" && (
                        <select
                          value={q.fieldFormat || "datum"}
                          onChange={(e) =>
                            handleUpdateQuestion(q.id, {
                              fieldFormat: e.target.value as
                                | "valfritt"
                                | "datum"
                                | "tid"
                                | "epost"
                                | "nummer"
                                | "intervall",
                            })
                          }
                          className="rounded-lg border border-black/15 bg-white px-2.5 py-1 text-xs"
                        >
                          <option value="datum">Datum</option>
                          <option value="tid">Tid</option>
                          <option value="epost">E-post</option>
                          <option value="nummer">Nummer</option>
                          <option value="intervall">Intervall (min–max)</option>
                          <option value="valfritt">Format: Valfritt</option>
                        </select>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>


                        </div>

              <aside className="rounded-2xl bg-[#FAF6EE] border border-[#3D4A3A]/15 p-5 h-fit space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[#1C211B]">
                      FALK
                    </h2>
                    <p className="text-xs text-[#4E5C4B] mt-0.5">
                      Nollst&auml;lls n&auml;r du l&auml;mnar enk&auml;tverktyget.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleResetEphemeralChat}
                    className="px-3 py-1.5 rounded-xl text-xs font-medium border border-[#4E5C4B]/25 bg-white/80 text-[#1C211B] hover:bg-[#E8DCC4]/60 transition shrink-0"
                  >
                    Nollst&auml;ll
                  </button>
                </div>

                <div className="space-y-2.5 min-h-[450px] max-h-[640px] overflow-y-auto flex-1 pr-1">
                  {chatMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        msg.role === "assistant"
                          ? "bg-white/90 text-[#1C211B] border border-[#4E5C4B]/15"
                          : "bg-[#3D4A3A] text-white ml-6"
                      }`}
                    >
                      {msg.text}
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleFalkCommand(chatInput);
                    setChatInput("");
                  }}
                  className="flex items-center gap-2 pt-2 border-t border-[#4E5C4B]/15"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Be FALK skapa mall, granska enkäten eller justera..."
                    className="flex-1 rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B] focus:outline-none focus:border-[#4E5C4B]"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[#3D4A3A] text-white hover:bg-[#2D382B] transition shrink-0"
                  >
                    Skicka
                  </button>
                </form>
              {/* LIVE_SURVEY_PREVIEW_CARD: Förhandsgranskning + Svarstid/Påminnelser */}
              <section className="rounded-2xl bg-[#FAF6EE] border border-[#3D4A3A]/15 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#3D4A3A]/10 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#1C211B]">
                      F&ouml;rhandsgranskning &amp; utskicksinst&auml;llningar
                    </h2>
                    <p className="text-xs text-[#4E5C4B]">
                      Visar hur {surveyTitle || "enkäten"} ser ut f&ouml;r deltagare samt tidsplan och p&aring;minnelser.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <label className="inline-flex items-center gap-1.5 bg-[#F4EFE6] px-2.5 py-1.5 rounded-xl border border-[#3D4A3A]/15">
                      <span>Start:</span>
                      <input
                        type="date"
                        value={surveyStartDate}
                        onChange={(e) => setSurveyStartDate(e.target.value)}
                        className="bg-transparent text-xs text-[#1C211B]"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 bg-[#F4EFE6] px-2.5 py-1.5 rounded-xl border border-[#3D4A3A]/15">
                      <span>Slut:</span>
                      <input
                        type="date"
                        value={surveyEndDate}
                        onChange={(e) => setSurveyEndDate(e.target.value)}
                        className="bg-transparent text-xs text-[#1C211B]"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 bg-[#F4EFE6] px-2.5 py-1.5 rounded-xl border border-[#3D4A3A]/15 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={remindersEnabled}
                        onChange={(e) => setRemindersEnabled(e.target.checked)}
                      />
                      <span>P&aring;minnelse ({reminderCadence})</span>
                    </label>
                    <select
                      aria-label="Påminnelseintervall"
                      value={reminderCadence}
                      onChange={(e) => setReminderCadence(e.target.value)}
                      className="rounded-xl border border-[#3D4A3A]/20 bg-white px-2.5 py-1.5 text-xs text-[#1C211B]"
                    >
                      <option value="Efter 3 dagar">Efter 3 dagar</option>
                      <option value="Efter 5 dagar">Efter 5 dagar</option>
                      <option value="Efter 7 dagar">Efter 7 dagar</option>
                    </select>
                    <label className="inline-flex items-center gap-1.5 bg-[#F4EFE6] px-2.5 py-1.5 rounded-xl border border-[#3D4A3A]/15 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={roleSummaryEnabled}
                        onChange={(e) => setRoleSummaryEnabled(e.target.checked)}
                      />
                      <span>Rollresultat</span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  <div className="lg:col-span-7 space-y-2.5">
                    {questions.map((q, i) => (
                      <div
                        key={q.id}
                        className="rounded-xl bg-[#F4EFE6] border border-[#3D4A3A]/15 p-3.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#4E5C4B]">
                          <span className="font-semibold text-[#1C211B]">
                            Fr&aring;ga {i + 1}: {q.prompt || "Utan frågetext"}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[#FAF6EE] border border-[#3D4A3A]/15">
                            {catalogByKind.get(q.kind)?.label || q.kind}
                          </span>
                        </div>
                        {q.kind === "scale" && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {Array.from({ length: Math.max(2, (q.scaleMax ?? 5) - (q.scaleMin ?? 1) + 1) }, (_, idx) => (q.scaleMin ?? 1) + idx).map((val) => (
                              <span
                                key={val}
                                className="px-2.5 py-1 rounded-lg bg-[#FAF6EE] border border-[#3D4A3A]/20 text-xs text-[#1C211B]"
                              >
                                {val}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="lg:col-span-5 flex justify-center">
                    <div
                      className={`rounded-3xl bg-[#FAF6EE] border-2 border-[#3D4A3A]/30 p-4 space-y-3 transition-all ${
                        previewDevice === "mobile" ? "w-full max-w-xs" : "w-full"
                      }`}
                    >
                      <div className="text-center border-b border-[#3D4A3A]/15 pb-2.5">
                        <div className="font-serif text-base tracking-[0.12em] text-[#1C211B]">FALK</div>
                        <div className="text-xs font-semibold text-[#1C211B] mt-1">
                          {surveyTitle || "Enkät"}
                        </div>
                        <div className="text-[11px] text-[#4E5C4B]">
                          {anonymityMode === "anonymous_group"
                            ? "Grupp-anonym (k ≥ 5)"
                            : anonymityMode === "identified_with_consent"
                              ? "Namngiven med samtycke"
                              : "Helt anonym"}
                        </div>
                      </div>
                      <p className="text-[11px] text-[#4E5C4B] leading-relaxed">
                        {consentText}
                      </p>
                      <div className="space-y-2">
                        {questions.slice(0, 3).map((q, idx) => (
                          <div key={q.id} className="rounded-xl bg-[#F4EFE6] p-2.5 text-xs">
                            <div className="font-medium text-[#1C211B]">
                              {idx + 1}. {q.prompt}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="pt-1 text-center">
                        <span className="inline-block w-full py-2 rounded-xl bg-[#B86B43] text-white text-xs font-semibold">
                          Skicka svar
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
              </aside>
            </div>

          </div>
        </div>
      </main>
    </div>
  );
}
