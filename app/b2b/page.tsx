"use client";

import React, { useEffect, useMemo, useState, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { publishDispatchReminder } from "@/lib/b2bReminderBridge";
import B2bFloatingAssistant from "@/components/B2bFloatingAssistant";

type NavKey =
  | "oversikt"
  | "enkater"
  | "skapa-enkat"
  | "samtal"
  | "resultat-analys"
  | "atgarder-uppfoljning"
  | "organisation"
  | "installningar"
  | "hjalp-support";

type SurveyCategory =
  | "Trygghetsenkät"
  | "Arbetsmiljöenkät"
  | "Psykosocialenkät"
  | "Ledarskap";

type QuestionType =
  | "flerval_ett"
  | "flerval_flera"
  | "skala"
  | "matris"
  | "ranking"
  | "fritext"
  | "datum_tid_kontakt";

type ConversationType = "Medarbetarsamtal" | "Pulssamtal" | "Lönesamtal";
type OrgRole =
  | "Admin"
  | "HR / Arbetsmiljö"
  | "Chef / Teamledare"
  | "Moderator"
  | "Medarbetare";
type SurveyStatus = "Aktiv" | "Utkast" | "Avslutad";

interface SurveyQuestionItem {
  id: string;
  type: QuestionType;
  prompt: string;
  required: boolean;
  options: string[];
  matrixRows: string[];
  scaleMinLabel: string;
  scaleMaxLabel: string;
  maxSelections?: number;
  consentNote?: string;
}

interface B2BSurvey {
  id: string;
  title: string;
  category: SurveyCategory;
  department: string;
  periodLabel: string;
  responseRate: number;
  responsesCount: number;
  targetCount: number;
  status: SurveyStatus;
  accent: "olive" | "sage" | "terracotta";
  iconKind: "shield" | "leaf" | "users";
  questions: SurveyQuestionItem[];
  lastDispatchedAt?: string;
  shareToken?: string;
}

interface B2BConversation {
  id: string;
  type: ConversationType;
  topic: string;
  department: string;
  participantRole: string;
  facilitator: string;
  dateLabel: string;
  status: "Planerat" | "Pågår" | "Genomfört";
  prepChecklist: string[];
  summary: string;
}

interface B2BActionItem {
  id: string;
  title: string;
  department: string;
  sourceArea: string;
  owner: string;
  dueDate: string;
  progress: number;
  expectedLift: string;
  status: "Pågående" | "Planerad" | "Klar";
  checkInNote: string;
}

interface InviteCodeItem {
  id: string;
  code: string;
  department: string;
  role: OrgRole;
  createdAt: string;
  expiresLabel: string;
  usesCount: number;
  maxUses: number;
  active: boolean;
}

interface OrgMemberRoleItem {
  id: string;
  name: string;
  department: string;
  role: OrgRole;
  lastActive: string;
}

interface FalkAssistantMessage {
  id: string;
  role: "falk" | "user";
  text: string;
  suggestedQuestion?: {
    type: QuestionType;
    prompt: string;
    options?: string[];
    matrixRows?: string[];
  };
  followUpQuestions?: string[];
}

interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  event: string;
  privacyNote: string;
}

interface PersistedB2BState {
  periodKey: "12m" | "6m" | "3m";
  surveys: B2BSurvey[];
  conversations: B2BConversation[];
  actions: B2BActionItem[];
  inviteCodes: InviteCodeItem[];
  members: OrgMemberRoleItem[];
  auditLogs: AuditLogEntry[];
  orgName: string;
  anonymityThreshold: number;
  autoReminders: boolean;
  currentUserRole: OrgRole;
}

interface SupabaseAuthState {
  userId: string | null;
  email: string | null;
  hasActiveSeat: boolean;
  orgMemberFound: boolean;
  syncStatus: "Initierar" | "Synkad (Supabase)" | "Lokal fallback";
}

const STORAGE_KEY = "falk_b2b_portal_production_v2";

const B2B_API_CONTRACT = {
  join: "/api/b2b/join",
  analytics: "/api/b2b/org/analytics",
  pulseDispatch: "/api/b2b/org/pulse-dispatch",
  safetySurveyDispatch: "/api/b2b/org/safety-survey-dispatch",
  oneOnOneDispatch: "/api/b2b/org/one-on-one-dispatch",
  followupDispatch: "/api/b2b/org/followup-dispatch",
  members: "/api/b2b/org/members",
  surveyResponse: "/api/b2b/survey-response",
  moderatorSession: "/moderator?context=b2b",
  seatCheckRpc: "user_has_active_b2b_seat",
} as const;

const DEPARTMENTS = [
  "Produkt & Teknik",
  "Kundframgång & Leverans",
  "HR & Arbetsmiljö",
  "Försäljning & Marknad",
  "Ledningsgrupp",
] as const;

const QUESTION_TYPE_META: Record<
  QuestionType,
  {
    label: string;
    shortLabel: string;
    bestFor: string;
    tip: string;
  }
> = {
  flerval_ett: {
    label: "Flerval (ett svar)",
    shortLabel: "Flerval (1 svar)",
    bestFor:
      "Demografi, tydliga kategorier eller val mellan ömsesidigt uteslutande alternativ.",
    tip: 'Lägg ofta till "Annat (ange)" och undvik överlappande svarsalternativ.',
  },
  flerval_flera: {
    label: "Flerval (flera svar)",
    shortLabel: "Flerval (flera)",
    bestFor:
      "Funktioner användare gillar, kanaler de använder eller behov som kan gälla samtidigt.",
    tip: "Ange tydligt om de kan välja flera (eller sätt ett maxantal).",
  },
  skala: {
    label: "Skalor (Likert, NPS, betyg)",
    shortLabel: "Skala / NPS",
    bestFor:
      "Attityder, nöjdhet, kundlojalitet (NPS) eller upplevd svårighetsgrad.",
    tip: "Håll skalan konsekvent genom enkäten och definiera ytterpunkterna tydligt.",
  },
  matris: {
    label: "Matris / Rutnät",
    shortLabel: "Matris / Rutnät",
    bestFor:
      "Flera påståenden mot samma skala för att spara plats och tid.",
    tip: "Begränsa antalet rader så att respondenter inte fastnar eller kryssar slentrianmässigt.",
  },
  ranking: {
    label: "Ranking / Prioritering",
    shortLabel: "Ranking",
    bestFor:
      "Att tvinga fram en ordning mellan alternativ (1:a, 2:a, 3:e plats).",
    tip: "Funkar bäst med få alternativ (cirka 3–6), annars blir det tungt.",
  },
  fritext: {
    label: "Öppen fritext (kort/lång)",
    shortLabel: "Fritext",
    bestFor:
      "Fördjupning, förbättringsförslag eller oväntade insikter.",
    tip: "Använd sparsamt och helst som uppföljning på en kvantitativ fråga.",
  },
  datum_tid_kontakt: {
    label: "Datum, tid & kontaktfält",
    shortLabel: "Datum / Kontakt",
    bestFor:
      "Bokningar, uppföljningar eller segmentering med e-post/ID.",
    tip: "Ha tydlig datavalidering och informerande samtycke vid personuppgifter.",
  },
};

const CATEGORY_STARTER_QUESTIONS: Record<SurveyCategory, SurveyQuestionItem[]> = {
  Trygghetsenkät: [
    {
      id: "q-trygg-1",
      type: "skala",
      prompt:
        "Hur trygg känner du dig med att säga ifrån eller lyfta svåra frågor i ditt team?",
      required: true,
      options: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
      matrixRows: [],
      scaleMinLabel: "1 = Inte alls trygg",
      scaleMaxLabel: "10 = Helt trygg",
    },
    {
      id: "q-trygg-2",
      type: "matris",
      prompt: "Bedöm följande påståenden om psykologisk trygghet i din vardag:",
      required: true,
      options: [
        "Instämmer inte alls",
        "Delvis",
        "Instämmer till stor del",
        "Instämmer helt",
      ],
      matrixRows: [
        "Misstag hanteras som lärande snarare än skuld",
        "Jag vågar be om hjälp när arbetsbelastningen blir hög",
        "Olika åsikter välkomnas i möten och beslut",
      ],
      scaleMinLabel: "Lågt",
      scaleMaxLabel: "Högt",
    },
    {
      id: "q-trygg-3",
      type: "flerval_ett",
      prompt:
        "Vilken kanal föredrar du i första hand när du vill ta upp en trygghets- eller samarbetsfråga?",
      required: false,
      options: [
        "Direkt med närmaste chef",
        "Via team- eller pulssamtal",
        "Via anonym kanal / HR",
        "Annat (ange)",
      ],
      matrixRows: [],
      scaleMinLabel: "",
      scaleMaxLabel: "",
    },
    {
      id: "q-trygg-4",
      type: "fritext",
      prompt:
        "Vad skulle göra att du och ditt team känner ännu större trygghet kommande kvartal?",
      required: false,
      options: [],
      matrixRows: [],
      scaleMinLabel: "",
      scaleMaxLabel: "",
    },
  ],
  Arbetsmiljöenkät: [
    {
      id: "q-arb-1",
      type: "skala",
      prompt:
        "Hur väl fungerar din fysiska och digitala arbetsmiljö för att utföra ditt arbete?",
      required: true,
      options: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
      matrixRows: [],
      scaleMinLabel: "1 = Bristfällig",
      scaleMaxLabel: "10 = Mycket god",
    },
    {
      id: "q-arb-2",
      type: "flerval_flera",
      prompt:
        "Vilka arbetsmiljöfaktorer påverkar ditt fokus mest just nu? (Välj upp till 3)",
      required: true,
      options: [
        "Mötestäthet & avbrott",
        "Ergonomi & arbetsplatsutrustning",
        "Verktyg & systemflöden",
        "Buller & lokalmiljö",
        "Otydliga prioriteringar",
      ],
      matrixRows: [],
      scaleMinLabel: "",
      scaleMaxLabel: "",
      maxSelections: 3,
    },
    {
      id: "q-arb-3",
      type: "ranking",
      prompt:
        "Prioritera de tre viktigaste förbättringarna för er arbetsmiljö (1:a viktigast):",
      required: false,
      options: [
        "Fler fokustimmar utan möten",
        "Bättre digitala verktyg & integrationer",
        "Tydligare arbetsfördelning vid toppar",
      ],
      matrixRows: [],
      scaleMinLabel: "",
      scaleMaxLabel: "",
    },
    {
      id: "q-arb-4",
      type: "datum_tid_kontakt",
      prompt:
        "Önskat datum och tid för eventuell arbetsmiljögenomgång (frivilligt med samtycke):",
      required: false,
      options: [],
      matrixRows: [],
      scaleMinLabel: "",
      scaleMaxLabel: "",
      consentNote:
        "Varning: Kontaktfält/e-post bryter anonymiteten i enkäten. Används endast vid aktivt samtycke för uppföljning.",
    },
  ],
  Psykosocialenkät: [
    {
      id: "q-psyk-1",
      type: "skala",
      prompt:
        "Hur god är din balans mellan arbetskrav och återhämtning under en vanlig arbetsvecka?",
      required: true,
      options: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
      matrixRows: [],
      scaleMinLabel: "1 = Mycket obalans / stress",
      scaleMaxLabel: "10 = God balans & återhämtning",
    },
    {
      id: "q-psyk-2",
      type: "matris",
      prompt:
        "Hur ofta stämmer följande påståenden om den psykosociala arbetsmiljön?",
      required: true,
      options: ["Sällan", "Ibland", "Ofta", "Nästan alltid"],
      matrixRows: [
        "Jag hinner återhämta mig mellan intensiva perioder",
        "Jag får det stöd jag behöver när kraven ökar",
        "Arbetsbelastningen är rimlig över tid",
      ],
      scaleMinLabel: "Sällan",
      scaleMaxLabel: "Nästan alltid",
    },
    {
      id: "q-psyk-3",
      type: "flerval_flera",
      prompt: "Vad stärker din återhämtning och psykosociala hälsa på jobbet?",
      required: false,
      options: [
        "Flexibel start/slut eller plats",
        "Tydliga avgränsningar efter arbetstid",
        "Stöttande kollegor & teamgemenskap",
        "Möjlighet till pauser och rörelse",
      ],
      matrixRows: [],
      scaleMinLabel: "",
      scaleMaxLabel: "",
      maxSelections: 4,
    },
    {
      id: "q-psyk-4",
      type: "fritext",
      prompt:
        "Finns det någon signal kring stress eller återhämtning som ledningen bör uppmärksamma?",
      required: false,
      options: [],
      matrixRows: [],
      scaleMinLabel: "",
      scaleMaxLabel: "",
    },
  ],
  Ledarskap: [
    {
      id: "q-led-1",
      type: "skala",
      prompt:
        "Hur tydliga är mål, riktning och förväntningar i ditt närmaste ledarskap?",
      required: true,
      options: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
      matrixRows: [],
      scaleMinLabel: "1 = Otydligt",
      scaleMaxLabel: "10 = Mycket tydligt",
    },
    {
      id: "q-led-2",
      type: "flerval_ett",
      prompt: "Vad uppskattar du mest i ledarskapet just nu?",
      required: true,
      options: [
        "Tydlig kommunikation & riktning",
        "Coachande stöd & mandat i vardagen",
        "Snabb återkoppling & beslutsförmåga",
        "Annat (ange)",
      ],
      matrixRows: [],
      scaleMinLabel: "",
      scaleMaxLabel: "",
    },
    {
      id: "q-led-3",
      type: "ranking",
      prompt:
        "Rangordna vad som ger mest värde i ledarskapet framåt (1:a viktigast):",
      required: false,
      options: [
        "Tydligare prioriteringar när resurser är begränsade",
        "Mer regelbunden 1-on-1- och teamdialog",
        "Större mandat att fatta egna beslut",
      ],
      matrixRows: [],
      scaleMinLabel: "",
      scaleMaxLabel: "",
    },
    {
      id: "q-led-4",
      type: "fritext",
      prompt: "Ett konkret råd till ledarskapet inför nästa period:",
      required: false,
      options: [],
      matrixRows: [],
      scaleMinLabel: "",
      scaleMaxLabel: "",
    },
  ],
};

const PERIOD_SERIES: Record<
  "12m" | "6m" | "3m",
  {
    label: string;
    months: string[];
    safety: number[];
    workEnv: number[];
  }
> = {
  "12m": {
    label: "Senaste 12 månaderna",
    months: [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "Maj",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Okt",
      "Nov",
    ],
    safety: [7.3, 7.8, 8.0, 8.0, 8.3, 8.6, 8.4, 8.8, 8.7, 9.0, 8.9],
    workEnv: [6.7, 7.0, 7.1, 7.1, 7.3, 7.6, 7.5, 7.8, 8.0, 8.2, 8.2],
  },
  "6m": {
    label: "Senaste 6 månaderna",
    months: ["Jun", "Jul", "Aug", "Sep", "Okt", "Nov"],
    safety: [8.6, 8.4, 8.8, 8.7, 9.0, 8.9],
    workEnv: [7.6, 7.5, 7.8, 8.0, 8.2, 8.2],
  },
  "3m": {
    label: "Senaste 3 månaderna",
    months: ["Sep", "Okt", "Nov"],
    safety: [8.7, 9.0, 8.9],
    workEnv: [8.0, 8.2, 8.2],
  },
};

const INITIAL_SURVEYS: B2BSurvey[] = [
  {
    id: "srv-1",
    title: "Trygghetsenkät Q4",
    category: "Trygghetsenkät",
    department: "Produkt & Teknik",
    periodLabel: "Pågår till 31 dec 2026",
    responseRate: 92,
    responsesCount: 184,
    targetCount: 200,
    status: "Aktiv",
    accent: "olive",
    iconKind: "shield",
    questions: CATEGORY_STARTER_QUESTIONS.Trygghetsenkät,
    shareToken: "FALK-TRYGG-Q4-2026",
  },
  {
    id: "srv-2",
    title: "Arbetsmiljöenkät Q4",
    category: "Arbetsmiljöenkät",
    department: "Kundframgång & Leverans",
    periodLabel: "Pågår till 31 dec 2026",
    responseRate: 86,
    responsesCount: 172,
    targetCount: 200,
    status: "Aktiv",
    accent: "sage",
    iconKind: "leaf",
    questions: CATEGORY_STARTER_QUESTIONS.Arbetsmiljöenkät,
    shareToken: "FALK-ARBM-Q4-2026",
  },
  {
    id: "srv-3",
    title: "Psykosocialenkät",
    category: "Psykosocialenkät",
    department: "Försäljning & Marknad",
    periodLabel: "Pågår till 15 dec 2026",
    responseRate: 83,
    responsesCount: 166,
    targetCount: 200,
    status: "Aktiv",
    accent: "terracotta",
    iconKind: "users",
    questions: CATEGORY_STARTER_QUESTIONS.Psykosocialenkät,
    shareToken: "FALK-PSYK-Q4-2026",
  },
];

const INITIAL_CONVERSATIONS: B2BConversation[] = [
  {
    id: "conv-1",
    type: "Medarbetarsamtal",
    topic: "Utvecklingsplan, rolltydlighet och psykologisk trygghet",
    department: "Produkt & Teknik",
    participantRole: "Senior utvecklare & Teamledare",
    facilitator: "Jessica Lind",
    dateLabel: "14 dec 2026 · 10:00",
    status: "Planerat",
    prepChecklist: [
      "Granska senaste trygghets- och arbetsmiljöindex på teamnivå (anonymiserat)",
      "Lista 2–3 konkreta utvecklingsmål och kompetensbehov",
      "Identifiera eventuella hinder i vardagens arbetsflöde",
    ],
    summary:
      "Strukturerad dialog kring utveckling, ansvar, förväntningar och återhämtning.",
  },
  {
    id: "conv-2",
    type: "Pulssamtal",
    topic: "Pulskoll belastning, sprinttempo och återhämtning",
    department: "Kundframgång & Leverans",
    participantRole: "Teamledare & medarbetare (sammanlagd puls)",
    facilitator: "Henrik Berg",
    dateLabel: "11 dec 2026 · 13:30",
    status: "Pågår",
    prepChecklist: [
      "Följ upp veckans pulsmätning och köläge i kundsupport",
      "Stäm av mötesfria tidsblock och återhämtning efter toppar",
    ],
    summary:
      "Kort och konkret pulssamtal för tidig signalhantering och avlastning.",
  },
  {
    id: "conv-3",
    type: "Lönesamtal",
    topic: "Löneöversyn, bidrag och kriterier för resultat",
    department: "Ledningsgrupp",
    participantRole: "Chef & medarbetare",
    facilitator: "Jessica Lind",
    dateLabel: "18 dec 2026 · 09:00",
    status: "Genomfört",
    prepChecklist: [
      "Stäm av tydliga lönekriterier och rollnivå i organisationen",
      "Dokumentera konkreta leveranser, ansvarstagande och nästa nivå",
    ],
    summary:
      "Transparent och strukturerat lönesamtal kopplat till tydliga kriterier och ansvar.",
  },
];

const INITIAL_ACTIONS: B2BActionItem[] = [
  {
    id: "act-1",
    title: "Införa gemensam check-in för återhämtning och mötesfri förmiddag",
    department: "Kundframgång & Leverans",
    sourceArea: "Psykosocialenkät & Pulssamtal",
    owner: "Henrik Berg",
    dueDate: "20 dec 2026",
    progress: 75,
    expectedLift: "+0,5 på återhämtningsindex",
    status: "Pågående",
    checkInNote: "Tisdagar 08:30–11:30 är nu bokade som ostörd fokustid.",
  },
  {
    id: "act-2",
    title: "Tydliggöra eskalationsvägar, prioriteringar och rollmandat",
    department: "Produkt & Teknik",
    sourceArea: "Trygghetsenkät Q4",
    owner: "Jessica Lind",
    dueDate: "15 jan 2027",
    progress: 45,
    expectedLift: "+0,4 i trygghetsindex",
    status: "Planerad",
    checkInNote:
      "Utkast till beslutsmatris granskas med teamledare denna vecka.",
  },
  {
    id: "act-3",
    title:
      "Publicera sammanfattning av trygghetsmätningen till alla avdelningar",
    department: "HR & Arbetsmiljö",
    sourceArea: "Resultat & analys",
    owner: "HR & Arbetsmiljö",
    dueDate: "05 dec 2026",
    progress: 100,
    expectedLift: "100% transparens kring kollektivt utfall",
    status: "Klar",
    checkInNote:
      "Sammanfattning publicerad med.",
  },
];

const INITIAL_INVITE_CODES: InviteCodeItem[] = [
  {
    id: "inv-1",
    code: "FALK-PROD-2026",
    department: "Produkt & Teknik",
    role: "Medarbetare",
    createdAt: "2026-11-15",
    expiresLabel: "2027-03-31",
    usesCount: 48,
    maxUses: 80,
    active: true,
  },
  {
    id: "inv-2",
    code: "FALK-CHEF-LEVERANS",
    department: "Kundframgång & Leverans",
    role: "Chef / Teamledare",
    createdAt: "2026-11-20",
    expiresLabel: "2027-02-28",
    usesCount: 4,
    maxUses: 6,
    active: true,
  },
  {
    id: "inv-3",
    code: "FALK-MOD-Q3-OLD",
    department: "Försäljning & Marknad",
    role: "Moderator",
    createdAt: "2026-08-01",
    expiresLabel: "2026-10-31",
    usesCount: 3,
    maxUses: 5,
    active: false,
  },
];

const INITIAL_MEMBERS: OrgMemberRoleItem[] = [
  {
    id: "mem-1",
    name: "Jessica Lind",
    department: "HR & Arbetsmiljö",
    role: "Admin",
    lastActive: "Idag",
  },
  {
    id: "mem-2",
    name: "Henrik Berg",
    department: "Kundframgång & Leverans",
    role: "Chef / Teamledare",
    lastActive: "Idag",
  },
  {
    id: "mem-3",
    name: "Astrid Nyström",
    department: "Produkt & Teknik",
    role: "Moderator",
    lastActive: "Igår",
  },
  {
    id: "mem-4",
    name: "Marcus Holm",
    department: "Försäljning & Marknad",
    role: "HR / Arbetsmiljö",
    lastActive: "2 dagar sedan",
  },
];

const INITIAL_AUDIT_LOGS: AuditLogEntry[] = [
  {
    id: "log-1",
    timestamp: "2026-12-10 18:10",
    actor: "Jessica Lind (Admin)",
    event: "Sammanlagd analys visad för samtliga avdelningar",
    privacyNote:
      "Ingen individdata exponeras; tröskel ≥ 5 svar tillämpad.",
  },
  {
    id: "log-2",
    timestamp: "2026-12-09 14:25",
    actor: "Henrik Berg (Chef / Teamledare)",
    event: "Pulssamtal uppdaterat för Kundframgång & Leverans",
    privacyNote:
      "Anteckningar samlar endast teamövergripande fokusområden.",
  },
];

const BASE_DEPT_METRICS = [
  {
    department: "Produkt & Teknik",
    baseAccounts: 62,
    baseWellbeing: 8.3,
    baseSafety: 8.7,
    baseWorkEnv: 8.1,
    basePsych: 7.9,
    baseLeadership: 8.5,
    baseConvRate: 90,
    collectiveNote:
      "Hög teknisk trygghet och starkt ledarskap; enstaka önskemål om lugnare sprintavslut.",
  },
  {
    department: "Kundframgång & Leverans",
    baseAccounts: 79,
    baseWellbeing: 7.5,
    baseSafety: 8.0,
    baseWorkEnv: 7.4,
    basePsych: 7.1,
    baseLeadership: 7.8,
    baseConvRate: 84,
    collectiveNote:
      "Högt kundtryck under eftermiddagar; mötesfri förmiddag pågår som aktiv åtgärd.",
  },
  {
    department: "Försäljning & Marknad",
    baseAccounts: 44,
    baseWellbeing: 7.2,
    baseSafety: 7.8,
    baseWorkEnv: 7.1,
    basePsych: 6.8,
    baseLeadership: 7.6,
    baseConvRate: 77,
    collectiveNote:
      "Återhämtning efter kampanjperioder lyfts i kollektiva svar – planerat pulssamtal rekommenderas.",
  },
  {
    department: "HR & Arbetsmiljö",
    baseAccounts: 14,
    baseWellbeing: 8.6,
    baseSafety: 8.9,
    baseWorkEnv: 8.5,
    basePsych: 8.4,
    baseLeadership: 8.6,
    baseConvRate: 93,
    collectiveNote:
      "Stabil balans och god samtalstakt med tydlig uppföljning.",
  },
] as const;

function isOrgAdminRole(role: OrgRole): boolean {
  return role === "Admin";
}

function isDepartmentScopedRole(role: OrgRole): boolean {
  return (
    role === "HR / Arbetsmiljö" ||
    role === "Chef / Teamledare" ||
    role === "Moderator"
  );
}

function canManageOrgAndRoles(role: OrgRole): boolean {
  return isOrgAdminRole(role);
}

function canInviteRole(actorRole: OrgRole, targetRole: OrgRole): boolean {
  if (actorRole === "Admin") return true;
  if (
    actorRole === "HR / Arbetsmiljö" ||
    actorRole === "Chef / Teamledare" ||
    actorRole === "Moderator"
  ) {
    return targetRole === "Medarbetare" || targetRole === "Moderator";
  }
  return false;
}

function canRunSurveysAndActions(role: OrgRole): boolean {
  return (
    role === "Admin" ||
    role === "HR / Arbetsmiljö" ||
    role === "Chef / Teamledare"
  );
}

async function syncRowToSupabaseTable(
  table: string,
  row: Record<string, unknown>
): Promise<boolean> {
  try {
    const { error } = await supabase.from(table).upsert(row);
    return !error;
  } catch {
    return false;
  }
}

function FalkCompassLogo() {
  return (
    <div className="select-none">
      <img
        src="/falk-logo-light.png"
        alt="FALK kompass och logotyp"
        className="h-12 w-auto max-w-full object-contain"
        style={{
          filter:
            "brightness(0) saturate(100%) invert(94%) sepia(9%) saturate(260%) hue-rotate(355deg) brightness(98%) contrast(94%)",
        }}
      />
      <p className="mt-2.5 text-[12.5px] font-normal tracking-[0.02em] text-[#C8D0C2]">
        En kompass med perspektiv
      </p>
    </div>
  );
}

function SurveyRowIcon({ kind }: { kind: B2BSurvey["iconKind"] }) {
  const cls = "h-4 w-4";
  if (kind === "shield") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.45"
        className={cls}
      >
        <path d="M12 3l7 3v6c0 5-3.2 8-7 9-3.8-1-7-4-7-9V6l7-3Z" />
      </svg>
    );
  }
  if (kind === "leaf") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.45"
        className={cls}
      >
        <path d="M6 18C6 10 12 5 19 5c0 7-4 13-13 13Z" />
        <path d="M6 18l6-6" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      className={cls}
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="3.5" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    </svg>
  );
}

function MenuIcon({ name }: { name: NavKey }) {
  const cls = "h-4 w-4 shrink-0";
  switch (name) {
    case "oversikt":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5Z" />
        </svg>
      );
    case "enkater":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <rect x="5" y="3" width="14" height="18" rx="2" />
          <path d="M9 8h6M9 12h6M9 16h4" />
        </svg>
      );
    case "skapa-enkat":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <path d="M12 8v8M8 12h8" />
        </svg>
      );
    case "samtal":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <path d="M21 12a8 8 0 0 1-8 8H7l-4 2 1.5-4.5A8 8 0 1 1 21 12Z" />
          <path d="M8.5 11.5h7M8.5 15h4.5" />
        </svg>
      );
    case "atgarder-uppfoljning":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <circle cx="12" cy="12" r="8" />
          <circle cx="12" cy="12" r="3.5" />
          <circle cx="12" cy="12" r="1" fill="currentColor" />
        </svg>
      );
    case "resultat-analys":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <path d="M4 19V5M10 19v-8M16 19V8M22 19v-5" />
        </svg>
      );
    case "organisation":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      );
    case "installningar":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
        </svg>
      );
    default:
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <circle cx="12" cy="12" r="8" />
        </svg>
      );
    case "resultat-analys":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <path d="M6 20V11M12 20V5M18 20v-6" />
        </svg>
      );
    case "atgarder-uppfoljning":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <circle cx="12" cy="12" r="8" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
    case "organisation":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="3.5" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a3.5 3.5 0 0 1 0 6.75" />
        </svg>
      );
    case "installningar":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
        </svg>
      );
    case "hjalp-support":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className={cls}
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M9.5 9a2.5 2.5 0 0 1 4.6 1.3c0 1.7-2.1 2.2-2.1 3.7" />
          <circle cx="12" cy="17.2" r="0.8" fill="currentColor" />
        </svg>
      );
  }
}

export default function FalkB2BPortalPage() {
  const [b2bHelpInput, setB2bHelpInput] = useState("");
  const [b2bHelpMessages, setB2bHelpMessages] = useState<Array<{ role: "user" | "assistant"; text: string }>>([]);

  type B2bDocCategory =
    | "Arkiverad rapport"
    | "Arkiverad enkät"
    | "Arbetsmiljöpolicy"
    | "Personalhandbok"
    | "Övrig dokumentation";

  type B2bOrgDocument = {
    id: string;
    title: string;
    category: B2bDocCategory;
    department: string;
    updatedAt: string;
    tags: string[];
    content: string;
  };

  const INITIAL_B2B_DOCUMENTS: B2bOrgDocument[] = [
    {
      id: "doc-arbetsmiljopolicy",
      title: "Arbetsmiljöpolicy & OSA-rutiner",
      category: "Arbetsmiljöpolicy",
      department: "Alla",
      updatedAt: "2026-10-12",
      tags: ["arbetsmiljö", "osa", "belastning", "återhämtning", "skyddsrond"],
      content:
        "Arbetsmiljöpolicyn anger att organisatorisk och social arbetsmiljö ska följas upp kvartalsvis. Högt tempo eller otydlig prioritering ska fångas upp i teamavstämningar och ledas till konkreta åtgärder med tydlig ägare. Återhämtning, rimlig arbetsbelastning och psykologisk trygghet är centrala krav för alla avdelningar.",
    },
    {
      id: "doc-personalhandbok",
      title: "Personalhandbok – Roller, Onboarding & Uppföljning",
      category: "Personalhandbok",
      department: "Alla",
      updatedAt: "2026-11-04",
      tags: ["personalhandbok", "roller", "introduktion", "samtal", "ansvar"],
      content:
        "Personalhandboken beskriver ansvar mellan Admin, HR/Arbetsmiljö, Chef/Teamledare, Moderator och Medarbetare. Nya medarbetare ska få tydlig introduktion och inbjudningskod kopplad till rätt avdelning och roll. Samtalsunderlag och enkätresultat ska användas konstruktivt i dialog och följas upp med små, mätbara steg.",
    },
    {
      id: "doc-arkiverad-rapport-q3",
      title: "Arkiverad rapport – Q3 Organisation & Samtalssignaler",
      category: "Arkiverad rapport",
      department: "Alla",
      updatedAt: "2026-09-28",
      tags: ["rapport", "q3", "flaskhalsar", "uppföljning", "samtal"],
      content:
        "Sammanställning av Q3-insikter visar att dialogen kring mål och prioriteringar är stark i flera grupper, men att överlämningar mellan avdelningar och uppföljning av pågående åtgärder ibland tappar fart när flera initiativ pågår samtidigt.",
    },
    {
      id: "doc-arkiverad-enkat-2026",
      title: "Arkiverad enkät – Puls & Arbetsvardag 2026",
      category: "Arkiverad enkät",
      department: "Alla",
      updatedAt: "2026-10-20",
      tags: ["enkät", "puls", "anonymitet", "tydlighet", "stöd"],
      content:
        "Arkiverad enkätomgång mätte tydlighet i förväntningar, upplevt stöd från närmaste chef, anonymitetstrygghet och arbetsbelastning. Resultatet pekar på att anonymitet i återkoppling skapar högre ärlighet, men att avdelningar med lägre svarsfrekvens eller otydlig uppföljning riskerar dolda behov.",
    },
  ];

  const [orgSubTab, setOrgSubTab] = useState<"roller" | "dokument">("roller");
  const [b2bDocuments, setB2bDocuments] = useState<B2bOrgDocument[]>(INITIAL_B2B_DOCUMENTS);
  const [docSearchQuery, setDocSearchQuery] = useState("");
  const [docCategoryFilter, setDocCategoryFilter] = useState<"Alla" | B2bDocCategory>("Alla");
  const [docDeptFilter, setDocDeptFilter] = useState<string>("Alla");
  const [newDocTitle, setNewDocTitle] = useState("");
  const [newDocCategory, setNewDocCategory] = useState<B2bDocCategory>("Arbetsmiljöpolicy");
  const [newDocDept, setNewDocDept] = useState<string>("Alla");
  const [newDocTags, setNewDocTags] = useState("");
  const [newDocContent, setNewDocContent] = useState("");
  const [docImportNotice, setDocImportNotice] = useState<string | null>(null);
  const [docImportError, setDocImportError] = useState<string | null>(null);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editDocTitle, setEditDocTitle] = useState("");
  const [editDocCategory, setEditDocCategory] = useState<B2bDocCategory>("Arbetsmiljöpolicy");
  const [editDocDept, setEditDocDept] = useState("Alla");
  const [editDocTags, setEditDocTags] = useState("");
  const [editDocContent, setEditDocContent] = useState("");
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);
  const [lastDeletedDoc, setLastDeletedDoc] = useState<B2bOrgDocument | null>(null);

  const isManagedDocument = (docId: string) => b2bDocuments.some((d) => d.id === docId);

  const startEditingDocument = (doc: B2bOrgDocument) => {
    setDocImportError(null);
    setDocImportNotice(null);
    setConfirmDeleteDocId(null);
    setEditingDocId(doc.id);
    setEditDocTitle(doc.title);
    setEditDocCategory(doc.category);
    setEditDocDept(doc.department || "Alla");
    setEditDocTags(doc.tags.join(", "));
    setEditDocContent(doc.content);
  };

  const handleSaveEditedDocument = (docId: string) => {
    setDocImportError(null);
    setDocImportNotice(null);
    const check = validateSafeTextDocument(editDocTitle, editDocContent);
    if (!check.ok) {
      setDocImportError(check.error);
      return;
    }
    const parsedTags = editDocTags
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 8);
    const updatedFields = {
      title: check.cleanTitle,
      category: editDocCategory,
      department: editDocDept || "Alla",
      updatedAt: new Date().toISOString().slice(0, 10),
      tags: parsedTags.length > 0 ? parsedTags : [editDocCategory.toLowerCase()],
      content: check.cleanContent,
    };

    if (isManagedDocument(docId)) {
      setB2bDocuments((prev) =>
        prev.map((d) => (d.id === docId ? { ...d, ...updatedFields } : d))
      );
      setDocImportNotice(`Dokumentet "${check.cleanTitle}" har uppdaterats.`);
    } else {
      const sourceDoc = allB2bDocuments.find((d) => d.id === docId);
      if (!sourceDoc) return;
      const cloned: B2bOrgDocument = {
        ...sourceDoc,
        ...updatedFields,
        id: `doc-copy-${Date.now()}`,
      };
      setB2bDocuments((prev) => [cloned, ...prev]);
      setSelectedDocId(cloned.id);
      setDocImportNotice(`Sparade en redigerad kopia som "${cloned.title}" i dokumentbanken.`);
    }
    setEditingDocId(null);
  };

  const handleMoveDocument = (docId: string, direction: "up" | "down") => {
    setDocImportError(null);
    setDocImportNotice(null);
    setB2bDocuments((prev) => {
      const idx = prev.findIndex((d) => d.id === docId);
      if (idx === -1) return prev;
      const targetIdx = direction === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
  };

  const handleQuickRelocateDocument = (
    doc: B2bOrgDocument,
    nextCategory: B2bDocCategory,
    nextDepartment: string
  ) => {
    setDocImportError(null);
    setDocImportNotice(null);
    const check = validateSafeTextDocument(doc.title, doc.content);
    if (!check.ok) {
      setDocImportError(check.error);
      return;
    }
    const updatedAt = new Date().toISOString().slice(0, 10);
    if (isManagedDocument(doc.id)) {
      setB2bDocuments((prev) =>
        prev.map((d) =>
          d.id === doc.id
            ? {
                ...d,
                category: nextCategory,
                department: nextDepartment || "Alla",
                updatedAt,
              }
            : d
        )
      );
      setDocImportNotice(
        `Flyttade "${doc.title}" till ${nextCategory} · ${nextDepartment || "Alla"}.`
      );
    } else {
      const cloned: B2bOrgDocument = {
        ...doc,
        id: `doc-moved-${Date.now()}`,
        category: nextCategory,
        department: nextDepartment || "Alla",
        updatedAt,
      };
      setB2bDocuments((prev) => [cloned, ...prev]);
      setSelectedDocId(cloned.id);
      setDocImportNotice(
        `Flyttade en redigerbar version av "${doc.title}" till ${nextCategory} · ${nextDepartment || "Alla"}.`
      );
    }
  };

  const handleDeleteDocument = (docId: string) => {
    setDocImportError(null);
    setDocImportNotice(null);
    const target = b2bDocuments.find((d) => d.id === docId);
    if (!target) {
      setDocImportError("Systemgenererade arkivposter kan inte raderas direkt – redigera eller spara en egen kopia i stället.");
      setConfirmDeleteDocId(null);
      return;
    }
    setLastDeletedDoc(target);
    setB2bDocuments((prev) => prev.filter((d) => d.id !== docId));
    if (selectedDocId === docId) setSelectedDocId(null);
    if (editingDocId === docId) setEditingDocId(null);
    setConfirmDeleteDocId(null);
    setDocImportNotice(`Dokumentet "${target.title}" raderades.`);
  };

  const handleUndoDeleteDocument = () => {
    if (!lastDeletedDoc) return;
    const restored = lastDeletedDoc;
    setLastDeletedDoc(null);
    setDocImportError(null);
    setB2bDocuments((prev) => [restored, ...prev]);
    setDocImportNotice(`Återställde dokumentet "${restored.title}".`);
  };

  const validateSafeTextDocument = (title: string, content: string): { ok: true; cleanTitle: string; cleanContent: string } | { ok: false; error: string } => {
    const cleanTitle = title.trim();
    const cleanContent = content.replace(/\r\n/g, "\n").trim();
    if (!cleanTitle || !cleanContent) {
      return { ok: false, error: "Ange både titel och textinnehåll för dokumentet." };
    }
    if (cleanTitle.length > 140) {
      return { ok: false, error: "Titeln får vara högst 140 tecken." };
    }
    if (cleanContent.length > 50000) {
      return { ok: false, error: "Textinnehållet överstiger maxgränsen på 50 000 tecken." };
    }
    if (cleanContent.includes("\u0000")) {
      return { ok: false, error: "Binärt eller ogiltigt teckeninnehåll avvisades av säkerhetskontrollen." };
    }
    const harmfulPatterns = [
      /<script\b/i,
      /<\/script>/i,
      /javascript:/i,
      /on(load|error|click|mouseover|focus|submit)\s*=/i,
      /document\.(cookie|write)/i,
      /eval\s*\(/i,
    ];
    if (harmfulPatterns.some((rx) => rx.test(`${cleanTitle}\n${cleanContent}`))) {
      return { ok: false, error: "Dokumentet avvisades eftersom det innehåller potentiellt skadlig skript- eller kodsyntax." };
    }
    return { ok: true, cleanTitle, cleanContent };
  };

  const handleAddB2bDocument = () => {
    setDocImportError(null);
    setDocImportNotice(null);
    const check = validateSafeTextDocument(newDocTitle, newDocContent);
    if (!check.ok) {
      setDocImportError(check.error);
      return;
    }
    const parsedTags = newDocTags
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 8);
    const created: B2bOrgDocument = {
      id: `doc-${Date.now()}`,
      title: check.cleanTitle,
      category: newDocCategory,
      department: newDocDept || "Alla",
      updatedAt: new Date().toISOString().slice(0, 10),
      tags: parsedTags.length > 0 ? parsedTags : [newDocCategory.toLowerCase()],
      content: check.cleanContent,
    };
    setB2bDocuments((prev) => [created, ...prev]);
    setNewDocTitle("");
    setNewDocTags("");
    setNewDocContent("");
    setDocImportNotice(`Dokumentet "${created.title}" har lagts till i organisationens dokumentbank.`);
  };

  const extractTextFromPdfBuffer = (buffer: ArrayBuffer): string => {
    const bytes = new Uint8Array(buffer);
    const header = new TextDecoder("latin1").decode(bytes.slice(0, 8));
    if (!header.startsWith("%PDF-")) {
      throw new Error("Filen verkar inte vara en giltig PDF.");
    }
    const rawLatin = new TextDecoder("latin1").decode(bytes);
    const chunks: string[] = [];

    const decodePdfEscapes = (str: string) =>
      str
        .replace(/\\\(/g, "(")
        .replace(/\\\)/g, ")")
        .replace(/\\\\/g, "\\")
        .replace(/\\r/g, "\n")
        .replace(/\\n/g, "\n")
        .replace(/\\t/g, " ");

    const btEtRegex = /BT([\s\S]*?)ET/g;
    let btMatch: RegExpExecArray | null;
    while ((btMatch = btEtRegex.exec(rawLatin)) !== null) {
      const block = btMatch[1];
      const parenRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
      let pMatch: RegExpExecArray | null;
      while ((pMatch = parenRegex.exec(block)) !== null) {
        const cleaned = decodePdfEscapes(pMatch[1]).trim();
        if (cleaned) chunks.push(cleaned);
      }
      const hexRegex = /<([0-9A-Fa-f\s]{4,})>/g;
      let hMatch: RegExpExecArray | null;
      while ((hMatch = hexRegex.exec(block)) !== null) {
        const hex = hMatch[1].replace(/\s+/g, "");
        if (hex.length % 2 === 0) {
          let decoded = "";
          for (let i = 0; i < hex.length; i += 2) {
            const code = parseInt(hex.slice(i, i + 2), 16);
            if (code >= 32 && code <= 126) {
              decoded += String.fromCharCode(code);
            }
          }
          if (decoded.trim().length >= 2) chunks.push(decoded.trim());
        }
      }
    }

    if (chunks.length === 0) {
      const fallbackRegex = /\(([A-Za-zÅÄÖåäö0-9 .,;:!?\-\/()]{4,})\)/g;
      let fMatch: RegExpExecArray | null;
      while ((fMatch = fallbackRegex.exec(rawLatin)) !== null) {
        const candidate = fMatch[1].trim();
        if (/[A-Za-zÅÄÖåäö]{2,}/.test(candidate)) {
          chunks.push(candidate);
        }
      }
    }

    return chunks
      .join(" ")
      .replace(/\s{2,}/g, " ")
      .trim();
  };

  const handleDocumentFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setDocImportError(null);
    setDocImportNotice(null);
    const allowedTextExts = [".txt", ".md", ".markdown", ".csv", ".json", ".log"];
    const lowerName = file.name.toLowerCase();
    const isPdf = lowerName.endsWith(".pdf") || file.type === "application/pdf";
    const isAllowedText =
      allowedTextExts.some((ext) => lowerName.endsWith(ext)) || file.type.startsWith("text/");

    if (!isPdf && !isAllowedText) {
      setDocImportError("Endast PDF (max 5 MB) och säkra textformat (.txt, .md, .csv, .json, .log) tillåts.");
      return;
    }

    if (isPdf) {
      const maxPdfBytes = 5 * 1024 * 1024;
      if (file.size > maxPdfBytes) {
        setDocImportError("PDF-filen får vara högst 5 MB.");
        return;
      }
      try {
        const buf = await file.arrayBuffer();
        const extractedText = extractTextFromPdfBuffer(buf);
        if (!extractedText || extractedText.length < 15) {
          setDocImportError("Kunde inte utvinna läsbar text ur PDF-filen (kontrollera att PDF:en har ett textlager och inte bara är en bild).");
          return;
        }
        const inferredTitle = newDocTitle.trim() || file.name.replace(/\.pdf$/i, "");
        const check = validateSafeTextDocument(inferredTitle, extractedText);
        if (!check.ok) {
          setDocImportError(check.error);
          return;
        }
        const created: B2bOrgDocument = {
          id: `doc-${Date.now()}`,
          title: check.cleanTitle,
          category: newDocCategory,
          department: newDocDept || "Alla",
          updatedAt: new Date().toISOString().slice(0, 10),
          tags: [newDocCategory.toLowerCase(), "pdf", "uppladdad fil"],
          content: check.cleanContent,
        };
        setB2bDocuments((prev) => [created, ...prev]);
        setNewDocTitle("");
        setDocImportNotice(`PDF-filen "${file.name}" (${(file.size / (1024 * 1024)).toFixed(2)} MB) lästes in och lades till under "${created.title}". FALK-Assistent kan nu analysera innehållet.`);
      } catch (err) {
        setDocImportError(err instanceof Error ? err.message : "Kunde inte läsa PDF-filen.");
      }
      return;
    }

    if (file.size > 200 * 1024) {
      setDocImportError("Filen är större än maxgränsen på 200 KB för textdokument.");
      return;
    }
    const rawText = await file.text();
    const inferredTitle = newDocTitle.trim() || file.name.replace(/\.[^.]+$/, "");
    const check = validateSafeTextDocument(inferredTitle, rawText);
    if (!check.ok) {
      setDocImportError(check.error);
      return;
    }
    const created: B2bOrgDocument = {
      id: `doc-${Date.now()}`,
      title: check.cleanTitle,
      category: newDocCategory,
      department: newDocDept || "Alla",
      updatedAt: new Date().toISOString().slice(0, 10),
      tags: [newDocCategory.toLowerCase(), "uppladdad fil"],
      content: check.cleanContent,
    };
    setB2bDocuments((prev) => [created, ...prev]);
    setNewDocTitle("");
    setDocImportNotice(`Filen "${file.name}" granskades och lades till under "${created.title}".`);
  };


  type B2bSetupDraft = {
    departmentName: string | null;
    focusArea: string | null;
    followUpMode: string | null;
    surveyTitle: string;
    awaitingConfirm: boolean;
  };
  const [b2bPendingOptimization, setB2bPendingOptimization] = useState<B2bSetupDraft | null>(null);
  const [b2bHelpBusy, setB2bHelpBusy] = useState(false);

  const isAffirmativeReply = (raw: string) =>
    /^(ja|jaa|yes|kör|gör det|utför|bekräfta|ok|okej|absolut|gärna)\b/i.test(raw.trim());

  const isDeclineReply = (raw: string) =>
    /^(nej|avbryt|stopp|vänta|skippa|ingen kod)\b/i.test(raw.trim());

  type B2bPendingEmployeeInvite = {
    employees: Array<{ name: string; department: string | null; role: OrgRole | null; email: string | null }>;
    codeDecision: "ask" | "use_existing" | "create_new" | "skip";
    codeDepartment: string | null;
    codeMaxUses: number | null;
    codeExpiryRule: string | null;
    awaitingConfirm: boolean;
  };

  const [b2bPendingEmployeeInvite, setB2bPendingEmployeeInvite] =
    useState<B2bPendingEmployeeInvite | null>(null);
  type B2bPendingDelete =
    | { kind: "department"; name: string }
    | { kind: "member"; id: string; name: string; department: string }
    | { kind: "inviteCode"; id: string; code: string; department: string };
  const [b2bPendingDelete, setB2bPendingDelete] = useState<B2bPendingDelete | null>(null);
  const [highlightedPulseId, setHighlightedPulseId] = useState<string | null>(null);
  const [customDepartments, setCustomDepartments] = useState<string[]>([]);
  const [removedDepartments, setRemovedDepartments] = useState<string[]>([]);
  const availableDepartments = useMemo(() => {
    const merged = Array.from(new Set([...DEPARTMENTS, ...customDepartments]));
    return merged.filter((d) => !removedDepartments.includes(d));
  }, [customDepartments, removedDepartments]);

  const b2bCommandRunnerRef = useRef<((rawText: string) => { handled: boolean; reply?: string }) | null>(null);

  const sanitizeAssistantReply = (text: string): string =>
    text.replace(/\blintänk(?:en|et|ar|arna|tänk)?\b/gi, "arbetssätt").replace(/lintänk/gi, "arbetssätt");

  const getAllDepartments = (): string[] => availableDepartments;

  const cleanDepartmentCandidate = (rawName: string): string =>
    rawName
      .replace(/^(?:som\s+heter|heter|med\s+namnet|namn|ny\s+avdelning|avdelning(?:en)?|team(?:et)?|enhet(?:en)?)\s+/i, "")
      .replace(/\s+(?:med|fokus|och|som|för|så\s+länge|jag\s+kan).*$/i, "")
      .replace(/^[\s\-–—:."\x27]+|[\s\-–—:."\x27]+$/g, "")
      .trim();

  const extractDepartmentName = (raw: string): string | null => {
    const allDepts = getAllDepartments();
    for (const dept of allDepts) {
      if (raw.toLowerCase().includes(dept.toLowerCase())) return dept;
    }
    const match = raw.match(/(?:avdelning(?:en)?|team(?:et)?|enhet(?:en)?)\s+(.+)$/i);
    if (!match) return null;
    const candidate = cleanDepartmentCandidate(match[1]);
    if (candidate.length < 2) return null;
    const matchedDept = allDepts.find((d) => d.toLowerCase().includes(candidate.toLowerCase()));
    return matchedDept ?? candidate;
  };

  const extractDepartmentsList = (raw: string): string[] => {
    const found: string[] = [];
    for (const dept of getAllDepartments()) {
      if (raw.toLowerCase().includes(dept.toLowerCase()) && !found.includes(dept)) {
        found.push(dept);
      }
    }
    return found;
  };

  const extractRoleFromText = (raw: string): OrgRole | null => {
    const low = raw.toLowerCase();
    if (low.includes("admin")) return "Admin";
    if (low.includes("hr") || low.includes("arbetsmiljö")) return "HR / Arbetsmiljö";
    if (low.includes("chef") || low.includes("teamledare")) return "Chef / Teamledare";
    if (low.includes("moderator")) return "Moderator";
    if (low.includes("medarbetare")) return "Medarbetare";
    return null;
  };

  const extractEmailsFromText = (raw: string): string[] => {
    const matches = raw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi);
    return matches ? matches.map((m) => m.trim()) : [];
  };

  const extractNamesFromEmployeeCommand = (raw: string): string[] => {
    const afterHeter = raw.match(/(?:som\s+heter|heter|namnet|namn)\s+([A-ZÅÄÖa-zåäö\s\-]{2,60}?)(?:\s+(?:på|i|till|med|som|som\s+roll|roll|och\s+(?:skapa|ta\s+bort|ändra|byt))|$)/i);
    if (afterHeter && afterHeter[1]) {
      const singleCandidate = afterHeter[1]
        .replace(/\b(?:medarbetare|anställd|person|avdelning|team|enhet)\b/gi, "")
        .trim();
      if (singleCandidate.length >= 2) {
        return [singleCandidate];
      }
    }

    let cleaned = raw
      .replace(/^(?:skapa\s+(?:en\s+)?(?:ny\s+)?(?:avdelning|team|enhet)\s+[a-zåäöA-ZÅÄÖ0-9 &\-/]+?\s+)?(?:med\s+)?(?:en\s+|fler\s+|flera\s+)?(?:ny(?:a)?\s+)?(?:medarbetare|anställda|personer|person)\s*/i, "")
      .replace(/^(?:lägg till|lägga till|bjud in|bjuda in)\s+(?:en\s+|fler\s+|flera\s+)?(?:ny(?:a)?\s+)?(?:medarbetare|anställda|personer|person)\s*/i, "")
      .replace(/^(?:som\s+heter|heter)\s+/i, "")
      .replace(/\b(?:på|i|till)\s+(?:avdelning(?:en)?|team(?:et)?|enhet(?:en)?)\b.*$/i, "")
      .replace(/\b(?:med roll(?:en)?|som roll|roll)\s+(?:admin|hr(?:\s*\/\s*arbetsmiljö)?|chef(?:\s*\/\s*teamledare)?|moderator|medarbetare)\b.*$/i, "")
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "");

    for (const dept of getAllDepartments()) {
      cleaned = cleaned.replace(new RegExp(dept.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
    }

    const parts = cleaned
      .split(/,|;|\boch\b|\bsamt\b|\n/i)
      .map((p) =>
        p
          .replace(/\b(?:skapa|avdelning|medarbetare|anställd|person|som\s+heter|heter)\b/gi, " ")
          .replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, "")
          .trim()
      )
      .filter((p) => p.length >= 2 && !/^\d+$/.test(p));

    return Array.from(new Set(parts));
  };

  const extractFocusArea = (raw: string): string | null => {
    const low = raw.toLowerCase();
    if (low.includes("trygghet")) return "Trygghet";
    if (low.includes("arbetsmiljö")) return "Arbetsmiljö";
    if (low.includes("puls")) return "Puls";
    if (low.includes("ledarskap")) return "Ledarskap";
    return null;
  };

  const extractFollowUpMode = (raw: string): string | null => {
    const low = raw.toLowerCase();
    if (low.includes("vecko")) return "Veckovis uppföljning";
    if (low.includes("månad")) return "Månadsvis uppföljning";
    if (low.includes("puls")) return "Kort pulsuppföljning";
    if (low.includes("samtal")) return "Samtalsbaserad uppföljning";
    return null;
  };

  const buildSetupReply = (draft: B2bSetupDraft): string => {
    const questions: string[] = [];
    if (!draft.focusArea) {
      questions.push("vilket fokusområde ni vill börja med (till exempel Trygghet, Arbetsmiljö, Puls eller Ledarskap)");
    }
    if (!draft.followUpMode) {
      questions.push("hur ni vill följa upp (till exempel veckovis, månadsvis eller via samtal)");
    }

    const deptText = draft.departmentName ? ` för ${draft.departmentName}` : "";

    if (questions.length > 0) {
      return `Jag hjälper gärna till att sätta upp ett upplägg${deptText}. Om du vill ta det vidare nu – säg gärna ${questions.join(" och ")}. Vill du hellre ordna det själv senare så säg bara till så släpper vi det.`;
    }

    const focusLabel = draft.focusArea ?? "valt fokusområde";
    const followUpLabel = (draft.followUpMode ?? "uppföljning").toLowerCase();
    return `Det låter som ett tydligt upplägg${deptText}: fokus på ${focusLabel}, arbetsnamn "${draft.surveyTitle}" och ${followUpLabel}. Säg "Ja" om du vill att jag skapar det nu.`;
  };

  const handleApplyB2bOptimization = async (plan: B2bSetupDraft) => {
    if (!plan.departmentName || !plan.focusArea || !plan.followUpMode) return;
    setB2bHelpBusy(true);
    try {
      const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const token = sessData?.session?.access_token;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch("/api/b2b/setup/apply", {
        method: "POST",
        headers,
        body: JSON.stringify({
          departmentName: plan.departmentName,
          focusArea: plan.focusArea,
          followUpMode: plan.followUpMode,
          surveyTitle: plan.surveyTitle,
        }),
      }).catch(() => null);

      let apiNote = "Förslaget är sparat i din aktuella B2B-session.";
      if (res && res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.message && typeof data.message === "string") {
          apiNote = data.message;
        }
      }

      setB2bPendingOptimization(null);
      setB2bHelpMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: sanitizeAssistantReply(
            `Klart — startkonfiguration skapad för ${plan.departmentName} (fokus: ${plan.focusArea}, uppföljning: ${plan.followUpMode}) med utkastet "${plan.surveyTitle}". ${apiNote}`
          ),
        },
      ]);
    } finally {
      setB2bHelpBusy(false);
    }
  };

  const handleB2bHelpSubmit = async (customQuestion?: string) => {
    const promptText = (customQuestion ?? b2bHelpInput).trim();
    console.debug("[B2B FALK-Assistent submit]", { customQuestion, promptText, b2bHelpBusy });
    if (!promptText || b2bHelpBusy) return;

    setB2bHelpMessages((prev) => [...prev, { role: "user", text: promptText }]);
    if (!customQuestion) setB2bHelpInput("");

    if (b2bCommandRunnerRef.current) {
      const cmdResult = b2bCommandRunnerRef.current(promptText);
      if (cmdResult.handled && cmdResult.reply) {
        setB2bHelpMessages((prev) => [
          ...prev,
          { role: "assistant", text: sanitizeAssistantReply(cmdResult.reply!) },
        ]);
        return;
      }
    }

    if (b2bPendingOptimization?.awaitingConfirm && isAffirmativeReply(promptText)) {
      await handleApplyB2bOptimization(b2bPendingOptimization);
      return;
    }

    const lower = promptText.toLowerCase();
    const userWantsSelfOrSkip =
      lower.includes("inget av det") ||
      lower.includes("göra det själv") ||
      lower.includes("gör det själv") ||
      lower.includes("skapa bara") ||
      lower.includes("avbryt") ||
      lower.includes("strunt i") ||
      isDeclineReply(promptText);

    const asksGeneralQuestion =
      lower.startsWith("hur ") ||
      lower.startsWith("vad ") ||
      lower.startsWith("varför ") ||
      lower.includes("anonymitet");

    if (b2bPendingOptimization && (userWantsSelfOrSkip || asksGeneralQuestion)) {
      setB2bPendingOptimization(null);
      if (userWantsSelfOrSkip && !asksGeneralQuestion) {
        setB2bHelpMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            text: sanitizeAssistantReply(
              "Helt okej, då låter vi resten vara tills vidare. Säg till när du vill ta nästa steg eller om du vill kika på något annat."
            ),
          },
        ]);
        return;
      }
    }

    const wantsSetup =
      (!userWantsSelfOrSkip &&
        !asksGeneralQuestion &&
        Boolean(b2bPendingOptimization)) ||
      lower.includes("ställ in") ||
      lower.includes("ställa in") ||
      lower.includes("optimera") ||
      lower.includes("nytt företag") ||
      lower.includes("onboarding") ||
      lower.includes("alternativ") ||
      lower.includes("rekommend");

    if (wantsSetup) {
      const prevDraft = b2bPendingOptimization;
      const departmentName = extractDepartmentName(promptText) ?? prevDraft?.departmentName ?? null;
      const focusArea = extractFocusArea(promptText) ?? prevDraft?.focusArea ?? null;
      const followUpMode = extractFollowUpMode(promptText) ?? prevDraft?.followUpMode ?? null;
      const surveyTitle =
        departmentName && focusArea
          ? `Pulsenkät – ${departmentName} (${focusArea})`
          : prevDraft?.surveyTitle ?? "Pulsenkät – B2B-start";
      const awaitingConfirm = Boolean(departmentName && focusArea && followUpMode);

      const nextDraft: B2bSetupDraft = {
        departmentName,
        focusArea,
        followUpMode,
        surveyTitle,
        awaitingConfirm,
      };
      setB2bPendingOptimization(nextDraft);
      setB2bHelpMessages((prev) => [
        ...prev,
        { role: "assistant", text: sanitizeAssistantReply(buildSetupReply(nextDraft)) },
      ]);
      return;
    }

    const buildHumanB2bReply = (q: string): string => {
      const docIntelReply = buildDocumentAndOrgIntelligenceReply(q);
      if (docIntelReply) {
        return docIntelReply;
      }
      const t = q.toLowerCase();
      const repeatCount = b2bHelpMessages.filter(
        (m) => m.role === "user" && m.text.trim().toLowerCase() === t
      ).length;
      const turnSeed = repeatCount * 3 + b2bHelpMessages.length;

      const pick = (variants: string[]) => variants[turnSeed % variants.length];

      if (t.includes("anonym") || t.includes("resultat")) {
        return pick([
          "När det känns tryggt att svara anonymt brukar man få ärliga signaler direkt, utan att folk håller tillbaka. Hur ser grupperna ut hos er idag?",
          "Om vi håller det enkelt: skydda individen ordentligt och låt utfallet bli ett underlag för samtal, inte en dom över enskilda. Vilken grupp funderar du över just nu?",
          "Vi har redan nuddat vid anonymiteten, så en tanke vidare är att se till att vägen från resultat till en liten åtgärd är kort. Hinner ni prata ihop er kring det som kommer fram?",
          "Ibland räcker det att backa ett steg och fråga vad ni faktiskt behöver veta i det här läget – ju färre onödiga detaljer, desto lättare att värna anonymiteten."
        ]);
      }

      if (t.includes("enkät") || t.includes("utskick")) {
        return pick([
          "Börja litet och känn efter hur det landar. En kort enkät och ett avgränsat utskick ger dig snabbare lärdom än att försöka fånga allt på en gång. Vem vänder ni er till i första vändan?",
          "Det brukar vara lättare att komma i mål när utskicket har en tydlig poäng här och nu och ett bestämt datum för uppföljning. Hur ser tidsplanen ut för er?",
          "Eftersom vi varit inne på utskick förut: testa hellre en liten runda och justera efter vad ni ser, än att fila i veckor på en stor enkät. Vad vill ni helst få koll på först?",
          "Ett kort utskick är snällt mot både mottagarna och er egen tid – ni slipper drunkna i underlag innan ni hunnit agera på något."
        ]);
      }

      if (t.includes("roll") || t.includes("kod") || t.includes("inbjud")) {
        return pick([
          "Håll roller och koder så avskalade som möjligt i början. När det är tydligt vem som ansvarar för vad och vem som ska in slipper man onödigt trassel.",
          "Det är lätt att överkomplicera behörigheter i startskedet. Börja med den grupp som ska testa först och låt resten vänta tills rutinen sitter.",
          "Om koder och roller är lätta att följa upp blir det mindre spring för dig som administrerar. Vad är det som känns rörigast kring åtkomsten just nu?",
          "Ta det i takt med att gruppen växer – det som fungerar för ett litet startgäng behöver inte byggas ut i förtid."
        ]);
      }

      if (t.includes("samtal") || t.includes("puls") || t.includes("medarbetar")) {
        return pick([
          "Korta, återkommande samtal med låg tröskel brukar leva längre i vardagen än stora avstämningar som lätt blir uppskjutna. Hur brukar ni få till dem idag?",
          "Det kan räcka med ett par konkreta frågor och en sak att testa till nästa gång. Då blir samtalet levande snarare än ännu en punkt på att-göra-listan.",
          "När uppföljningen sker nära inpå tappar man inte tråden från samtalet. Är det pulskollen eller själva samtalen ni vill få bättre snurr på?",
          "Ibland är det mest hjälpsamt att hålla samtalet enkelt och lyssnande – låt det som faktiskt händer i arbetet styra vad ni tar upp."
        ]);
      }

      return pick([
        "Jag finns här som ett bollplank – vi kan ta det i lugn takt och se vad som faktiskt behöver hända härnäst utan att krångla till det.",
        "Vi behöver inte lösa allt på en gång. Berätta gärna vad ni står i just nu så kan vi ringa in ett litet, rimligt nästa steg.",
        "Om du vill kan vi jämföra ett par enkla vägar framåt – till exempel ett litet enkätutkast, ett pulssamtal eller en avgränsad start – och stämma av innan vi ändrar något.",
        "Säg gärna fritt vad ni funderar på nu, så tar vi det därifrån."
      ]);
    };

    setB2bHelpMessages((prev) => [
      ...prev,
      {
        role: "assistant",
        text: sanitizeAssistantReply(buildHumanB2bReply(promptText)),
      },
    ]);
  };

  const chatListRef = useRef<HTMLDivElement | null>(null);

  const [hydrated, setHydrated] = useState(false);
  const [activeNav, setActiveNav] = useState<NavKey>("oversikt");
  const [periodKey, setPeriodKey] = useState<"12m" | "6m" | "3m">("12m");
  const [surveys, setSurveys] = useState<B2BSurvey[]>([]);
  const [conversations, setConversations] =
    useState<B2BConversation[]>([]);
  const [actions, setActions] = useState<B2BActionItem[]>([]);
  const [inviteCodes, setInviteCodes] =
    useState<InviteCodeItem[]>([]);
  const [members, setMembers] = useState<OrgMemberRoleItem[]>(INITIAL_MEMBERS);
  const [auditLogs, setAuditLogs] =
    useState<AuditLogEntry[]>(INITIAL_AUDIT_LOGS);

  const [currentUserRole, setCurrentUserRole] = useState<OrgRole>("Admin");

  useEffect(() => {
    b2bCommandRunnerRef.current = (rawText: string) => {
      const trimmed = rawText.trim();
      const low = trimmed.toLowerCase();

      // 0. Bekräfta eller avbryt väntande borttagning
      if (b2bPendingDelete) {
        if (isDeclineReply(trimmed)) {
          setB2bPendingDelete(null);
          return {
            handled: true,
            reply: "Okej, jag har avbrutit borttagningen så inget togs bort.",
          };
        }
        if (isAffirmativeReply(trimmed)) {
          const target = b2bPendingDelete;
          setB2bPendingDelete(null);

          if (target.kind === "department") {
            setCustomDepartments((prev) => prev.filter((d) => d !== target.name));
            setRemovedDepartments((prev) => Array.from(new Set([...prev, target.name])));
            setB2bPendingEmployeeInvite((prev) =>
              prev && prev.employees.some((e) => (e.department ?? "").toLowerCase() === target.name.toLowerCase())
                ? null
                : prev
            );
            setAuditLogs((prev) => [
              {
                id: `aud-del-dept-${Date.now()}`,
                timestamp: "Nyss",
                actor: currentUserRole,
                event: `Tog bort avdelningen "${target.name}" via FALK-Assistent`,
                privacyNote: "Avdelningslistan uppdaterades i aktiv B2B-organisation.",
              },
              ...prev,
            ]);
            setActiveNav("organisation");
            return {
              handled: true,
              reply: `Klart, jag har tagit bort avdelningen "${target.name}" från organisationens avdelningslista.`,
            };
          }

          if (target.kind === "member") {
            setMembers((prev) => prev.filter((m) => m.id !== target.id));
            setAuditLogs((prev) => [
              {
                id: `aud-del-mem-${Date.now()}`,
                timestamp: "Nyss",
                actor: currentUserRole,
                event: `Tog bort medarbetaren ${target.name} (${target.department}) via FALK-Assistent`,
                privacyNote: "Medlemslistan uppdaterades i aktiv B2B-organisation.",
              },
              ...prev,
            ]);
            setActiveNav("organisation");
            return {
              handled: true,
              reply: `Klart, ${target.name} har tagits bort från organisationen.`,
            };
          }

          if (target.kind === "inviteCode") {
            setInviteCodes((prev) => prev.filter((c) => c.id !== target.id));
            setAuditLogs((prev) => [
              {
                id: `aud-del-inv-${Date.now()}`,
                timestamp: "Nyss",
                actor: currentUserRole,
                event: `Tog bort inbjudningskod ${target.code} (${target.department}) via FALK-Assistent`,
                privacyNote: "Inbjudningskoder uppdaterades i aktiv B2B-organisation.",
              },
              ...prev,
            ]);
            setActiveNav("organisation");
            return {
              handled: true,
              reply: `Klart, inbjudningskoden ${target.code} har tagits bort.`,
            };
          }
        }
      }

      // 0b. Ta bort (avdelning, medarbetare eller inbjudningskod)
      const wantsDelete =
        low.includes("ta bort") ||
        low.includes("radera") ||
        low.includes("avlägsna") ||
        low.includes("säg upp");

      if (wantsDelete) {
        const codeMatch = trimmed.match(/\b([A-Z0-9]{3,12}-[A-Z0-9]{2,12}|FALK-[A-Z0-9]+)\b/i);
        if (codeMatch || low.includes("inbjudningskod") || low.includes("kampanjkod") || low.includes("promocode")) {
          const codeQuery = (codeMatch?.[1] ?? "").toLowerCase();
          const foundCode =
            (codeQuery ? inviteCodes.find((c) => c.code.toLowerCase() === codeQuery) : null) ??
            inviteCodes[0] ??
            null;
          if (!foundCode) {
            return {
              handled: true,
              reply: "Jag hittade ingen inbjudningskod att ta bort. Vilken kod vill du radera?",
            };
          }
          setB2bPendingDelete({
            kind: "inviteCode",
            id: foundCode.id,
            code: foundCode.code,
            department: foundCode.department,
          });
          return {
            handled: true,
            reply: `Ska jag ta bort inbjudningskoden ${foundCode.code} (${foundCode.department}, ${foundCode.usesCount}/${foundCode.maxUses} nyttjanden)? Svara "Ja" för att bekräfta.`,
          };
        }

        const foundMember = members.find((m) => low.includes(m.name.toLowerCase()));
        if (foundMember || low.includes("medarbetare") || low.includes("anställd")) {
          if (!foundMember) {
            return {
              handled: true,
              reply: `Vilken medarbetare vill du ta bort? (${members.map((m) => m.name).join(", ")})`,
            };
          }
          setB2bPendingDelete({
            kind: "member",
            id: foundMember.id,
            name: foundMember.name,
            department: foundMember.department,
          });
          return {
            handled: true,
            reply: `Ska jag ta bort ${foundMember.name} från ${foundMember.department}? Svara "Ja" för att bekräfta.`,
          };
        }

        const deptCandidate = extractDepartmentName(trimmed);
        if (deptCandidate || low.includes("avdelning") || low.includes("team") || low.includes("enhet")) {
          const matchDept =
            availableDepartments.find((d) => d.toLowerCase() === (deptCandidate ?? "").toLowerCase()) ??
            availableDepartments.find((d) => low.includes(d.toLowerCase())) ??
            deptCandidate;
          if (!matchDept) {
            return {
              handled: true,
              reply: `Vilken avdelning vill du ta bort? (${availableDepartments.join(", ")})`,
            };
          }
          setB2bPendingDelete({ kind: "department", name: matchDept });
          return {
            handled: true,
            reply: `Ska jag ta bort avdelningen "${matchDept}" från organisationens avdelningslista? Svara "Ja" för att bekräfta.`,
          };
        }
      }

      // 0c. Editera / ändra (avdelning, medarbetare eller inbjudningskod)
      const wantsEdit =
        low.includes("editera") ||
        low.includes("redigera") ||
        low.includes("ändra") ||
        low.includes("byt namn") ||
        low.includes("byta namn") ||
        low.includes("flytta") ||
        low.includes("aktivera") ||
        low.includes("inaktivera");

      if (wantsEdit && !low.includes("organisation")) {
        const foundMember = members.find((m) => low.includes(m.name.toLowerCase()));
        if (foundMember) {
          const nextRole = extractRoleFromText(trimmed);
          const mentionedDepts = extractDepartmentsList(trimmed);
          const moveMatch = trimmed.match(/\b(?:till|avdelning(?:en)?|team(?:et)?)\s+([a-zåäöA-ZÅÄÖ0-9 &\-/]{2,40})$/i);
          const targetDept =
            mentionedDepts[0] ??
            (moveMatch ? cleanDepartmentCandidate(moveMatch[1]) : null);

          if (!nextRole && !targetDept) {
            return {
              handled: true,
              reply: `Vad vill du ändra för ${foundMember.name} (nu i ${foundMember.department} som ${foundMember.role}) – ny avdelning eller ny roll?`,
            };
          }

          const updatedRole = nextRole ?? foundMember.role;
          const updatedDept = targetDept ?? foundMember.department;
          if (targetDept && !availableDepartments.some((d) => d.toLowerCase() === targetDept.toLowerCase())) {
            setCustomDepartments((prev) => [...prev, targetDept]);
          }

          setMembers((prev) =>
            prev.map((m) =>
              m.id === foundMember.id ? { ...m, role: updatedRole, department: updatedDept, lastActive: "Just nu" } : m
            )
          );
          setAuditLogs((prev) => [
            {
              id: `aud-edit-mem-${Date.now()}`,
              timestamp: "Nyss",
              actor: currentUserRole,
              event: `Uppdaterade ${foundMember.name} -> avdelning: ${updatedDept}, roll: ${updatedRole}`,
              privacyNote: "Medlemsuppgifter uppdaterade i aktiv B2B-organisation.",
            },
            ...prev,
          ]);
          setActiveNav("organisation");
          return {
            handled: true,
            reply: `Klart, jag har uppdaterat ${foundMember.name} till avdelningen ${updatedDept} med rollen ${updatedRole}.`,
          };
        }

        const codeMatch = trimmed.match(/\b([A-Z0-9]{3,12}-[A-Z0-9]{2,12}|FALK-[A-Z0-9]+)\b/i);
        if (codeMatch || low.includes("inbjudningskod") || low.includes("kod")) {
          const codeQuery = (codeMatch?.[1] ?? "").toLowerCase();
          const targetCode =
            (codeQuery ? inviteCodes.find((c) => c.code.toLowerCase() === codeQuery) : null) ??
            inviteCodes[0] ??
            null;
          if (targetCode) {
            const maxUsesMatch = trimmed.match(/(?:max(?:imalt)?\s*(\d+)|(\d+)\s*(?:gånger|nyttjanden|platser))/i);
            const nextMaxUses = maxUsesMatch ? Number(maxUsesMatch[1] ?? maxUsesMatch[2]) : targetCode.maxUses;
            const nextActive = low.includes("inaktivera")
              ? false
              : low.includes("aktivera")
                ? true
                : targetCode.active;
            const nextDept = extractDepartmentName(trimmed) ?? targetCode.department;

            setInviteCodes((prev) =>
              prev.map((c) =>
                c.id === targetCode.id
                  ? { ...c, maxUses: nextMaxUses, active: nextActive, department: nextDept }
                  : c
              )
            );
            setActiveNav("organisation");
            return {
              handled: true,
              reply: `Klart, koden ${targetCode.code} är nu uppdaterad (${nextDept}, max ${nextMaxUses} nyttjanden, status: ${nextActive ? "Aktiv" : "Inaktiv"}).`,
            };
          }
        }

        const renameMatch = trimmed.match(/(?:avdelning(?:en)?|team(?:et)?|enhet(?:en)?)\s+([a-zåäöA-ZÅÄÖ0-9 &\-/]{2,40}?)\s+(?:till|heter)\s+([a-zåäöA-ZÅÄÖ0-9 &\-/]{2,40})$/i);
        if (renameMatch) {
          const oldNameCandidate = cleanDepartmentCandidate(renameMatch[1]);
          const newNameCandidate = cleanDepartmentCandidate(renameMatch[2]);
          const existingDept =
            availableDepartments.find((d) => d.toLowerCase() === oldNameCandidate.toLowerCase()) ??
            oldNameCandidate;

          if (existingDept && newNameCandidate) {
            setCustomDepartments((prev) =>
              Array.from(new Set([...prev.filter((d) => d.toLowerCase() !== existingDept.toLowerCase()), newNameCandidate]))
            );
            if (!DEPARTMENTS.some((d) => d.toLowerCase() === existingDept.toLowerCase())) {
              setRemovedDepartments((prev) => Array.from(new Set([...prev, existingDept])));
            }
            setMembers((prev) =>
              prev.map((m) => (m.department.toLowerCase() === existingDept.toLowerCase() ? { ...m, department: newNameCandidate } : m))
            );
            setAuditLogs((prev) => [
              {
                id: `aud-ren-dept-${Date.now()}`,
                timestamp: "Nyss",
                actor: currentUserRole,
                event: `Bytte namn på avdelning "${existingDept}" till "${newNameCandidate}"`,
                privacyNote: "Avdelningsnamn uppdaterat i aktiv B2B-organisation.",
              },
              ...prev,
            ]);
            setActiveNav("organisation");
            return {
              handled: true,
              reply: `Klart, avdelningen "${existingDept}" har bytt namn till "${newNameCandidate}" i organisationen.`,
            };
          }
        }
      }

      // 1. Organisationsbyte måste göras aktivt och manuellt av användaren
      if (
        (low.includes("byt") || low.includes("byta") || low.includes("växla") || low.includes("ändra")) &&
        (low.includes("organisation") || low.includes("bolag") || low.includes("företag"))
      ) {
        return {
          handled: true,
          reply:
            "Jag kan inte byta aktiv organisation åt dig. Organisationsbyte måste du aktivt och manuellt göra själv via organisationsväljaren/kontot i portalen.",
        };
      }

      // 2. Visa / ta till senast inplanerade pulssamtal
      if (
        (low.includes("pulssamtal") || low.includes("puls-samtal")) &&
        (low.includes("visa") || low.includes("ta mig") || low.includes("gå till") || low.includes("öppna") || low.includes("senast") || low.includes("inplanerad"))
      ) {
        const pulseItems = conversations.filter((c) => c.type === "Pulssamtal");
        const plannedOrActive =
          pulseItems.find((c) => c.status === "Planerat" || c.status === "Pågår") ??
          pulseItems[pulseItems.length - 1] ??
          null;

        setActiveNav("samtal");
        setActiveConvType("Pulssamtal");
        if (plannedOrActive) {
          setHighlightedPulseId(plannedOrActive.id);
          return {
            handled: true,
            reply: `Jag har öppnat Samtal och valt Pulssamtal. Senast aktuella/inplanerade pulssamtal är "${plannedOrActive.topic}" (${plannedOrActive.department}, ${plannedOrActive.dateLabel}, status: ${plannedOrActive.status}) med ${plannedOrActive.facilitator}.`,
          };
        }
        return {
          handled: true,
          reply: "Jag har öppnat Samtal och bytt till Pulssamtal, men hittade inget inplanerat pulssamtal i listan just nu.",
        };
      }

      // 2b. Skapa ny avdelning direkt på begäran (utan att tvinga fram enkät/uppföljning)
      const wantsCreateDepartment =
        (low.includes("skapa") || low.includes("ny avdelning") || low.includes("nytt team") || low.includes("ny enhet")) &&
        (low.includes("avdelning") || low.includes("team") || low.includes("enhet") || low.startsWith("skapa bara "));

      if (wantsCreateDepartment) {
        const deptBeforeMed = trimmed.split(/\b(?:med\s+(?:en\s+|fler\s+|flera\s+)?(?:medarbetare|anställd|person)|och\s+lägg\s+till)\b/i)[0];
        const extractedDept = extractDepartmentName(deptBeforeMed);
        const fallbackDept = cleanDepartmentCandidate(
          deptBeforeMed.replace(/^(skapa(?:\s+en\s+ny|\s+ny|\s+bara)?\s+(?:avdelning|team|enhet)?)/i, "")
        );
        const deptName = extractedDept || (fallbackDept.length >= 2 ? fallbackDept : null);

        if (!deptName && !low.includes("medarbetare") && !low.includes("anställd")) {
          return {
            handled: true,
            reply: "Vad ska den nya avdelningen heta? Säg namnet så lägger jag in den direkt.",
          };
        }

        let finalDeptName: string | null = null;
        let alreadyExists = false;
        if (deptName) {
          const existingDepts = getAllDepartments();
          alreadyExists = existingDepts.some((d) => d.toLowerCase() === deptName.toLowerCase());
          finalDeptName = existingDepts.find((d) => d.toLowerCase() === deptName.toLowerCase()) ?? deptName;

          if (!alreadyExists) {
            setCustomDepartments((prev) => [...prev, finalDeptName!]);
            setRemovedDepartments((prev) => prev.filter((d) => d.toLowerCase() !== finalDeptName!.toLowerCase()));
            setAuditLogs((prev) => [
              {
                id: `aud-dept-${Date.now()}`,
                timestamp: "Nyss",
                actor: currentUserRole,
                event: `Skapade avdelning "${finalDeptName}" via FALK-Assistent`,
                privacyNote: "Avdelningslista uppdaterad i aktiv B2B-organisation.",
              },
              ...prev,
            ]);
          }
        }

        const chainedNames = extractNamesFromEmployeeCommand(trimmed);
        if (chainedNames.length > 0 || low.includes("medarbetare") || low.includes("anställd")) {
          const role = extractRoleFromText(trimmed);
          const emails = extractEmailsFromText(trimmed);
          const initialEmployees = (chainedNames.length > 0 ? chainedNames : ["Ny medarbetare"]).map((name, idx) => ({
            name,
            department: finalDeptName ?? extractDepartmentsList(trimmed)[0] ?? null,
            role,
            email: emails[idx] ?? emails[0] ?? null,
          }));

          const activeDeptForCheck = initialEmployees[0]?.department ?? availableDepartments[0] ?? DEPARTMENTS[0];
          const activeCodesForDept = inviteCodes.filter((c) => c.active && c.department === activeDeptForCheck);
          const missing: string[] = [];
          if (!role) {
            missing.push(`• Vilken roll ska ${initialEmployees.map((e) => e.name).join(", ")} ha? (Admin, HR / Arbetsmiljö, Chef / Teamledare, Moderator eller Medarbetare)`);
          }
          missing.push(
            activeCodesForDept.length > 0
              ? `• Ska vi skicka ut befintlig aktiv inbjudningskod (${activeCodesForDept.map((c) => c.code).join(", ")}) för ${activeDeptForCheck}, eller skapa en ny kod?`
              : `• Vill du skapa en ny inbjudningskod för ${activeDeptForCheck} (ingen befintlig aktiv kod finns för avdelningen)? Om ny: ange avdelning, max antal nyttjanden och när/hur koden blir inaktiv.`
          );

          setB2bPendingEmployeeInvite({
            employees: initialEmployees,
            codeDecision: "ask",
            codeDepartment: initialEmployees[0]?.department ?? null,
            codeMaxUses: null,
            codeExpiryRule: null,
            awaitingConfirm: false,
          });
          setActiveNav("organisation");

          const deptIntro = finalDeptName
            ? alreadyExists
              ? `Avdelningen "${finalDeptName}" finns redan i listan`
              : `Jag har skapat avdelningen "${finalDeptName}" och lagt till den i organisationens avdelningslista`
            : "Jag förbereder medarbetartillägget";

          return {
            handled: true,
            reply: `${deptIntro} och förbereder nu ${initialEmployees.map((e) => `${e.name}${e.department ? ` (${e.department})` : ""}`).join(", ")}. Innan jag slutför behöver vi stämma av:\n${missing.join("\n")}`,
          };
        }

        setActiveNav("organisation");
        return {
          handled: true,
          reply: alreadyExists
            ? `Avdelningen "${finalDeptName}" finns redan i organisationen – jag har öppnat Organisation så du ser den.`
            : `Klart, jag har lagt till avdelningen "${finalDeptName}" i organisationen och öppnat Organisation. Hur vill du gå vidare härifrån?`,
        };
      }

      // 3. Pågående medarbetar- och inbjudningskodsflöde
      if (b2bPendingEmployeeInvite) {
        const pending = b2bPendingEmployeeInvite;

        if (isDeclineReply(trimmed)) {
          setB2bPendingEmployeeInvite(null);
          return {
            handled: true,
            reply: "Okej, jag har avbrutit registreringen av medarbetare och inbjudningskod. Säg till om du vill börja om.",
          };
        }

        if (pending.awaitingConfirm && isAffirmativeReply(trimmed)) {
          const timestampLabel = "Just nu";
          const createdMembers: OrgMemberRoleItem[] = pending.employees.map((emp, idx) => ({
            id: `mem-${Date.now()}-${idx}`,
            name: emp.name,
            department: emp.department ?? DEPARTMENTS[0],
            role: emp.role ?? "Medarbetare",
            lastActive: timestampLabel,
          }));

          setMembers((prev) => [...createdMembers, ...prev]);

          let codeSummary = "Ingen inbjudningskod skickades.";
          if (pending.codeDecision === "use_existing") {
            const targetDept = pending.codeDepartment ?? createdMembers[0]?.department ?? DEPARTMENTS[0];
            const existing =
              inviteCodes.find((c) => c.active && c.department === targetDept) ??
              inviteCodes.find((c) => c.active) ??
              null;
            if (existing) {
              codeSummary = `Befintlig aktiv kod ${existing.code} för ${existing.department} markerades för utskick till ${createdMembers.map((m) => m.name).join(", ")}.`;
            } else {
              codeSummary = `Ingen befintlig aktiv kod hittades för ${targetDept} – ingen kod skickades ut.`;
            }
          } else if (pending.codeDecision === "create_new") {
            const targetDept = pending.codeDepartment ?? createdMembers[0]?.department ?? DEPARTMENTS[0];
            const maxUses = pending.codeMaxUses ?? Math.max(1, createdMembers.length);
            const expiryLabel = pending.codeExpiryRule ?? "Inaktiv vid utgånget datum eller uppnått nyttjandetak";
            const newCodeStr = `FALK-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
            const newCodeItem: InviteCodeItem = {
              id: `inv-${Date.now()}`,
              code: newCodeStr,
              department: targetDept,
              role: createdMembers[0]?.role ?? "Medarbetare",
              createdAt: "Idag",
              expiresLabel: expiryLabel,
              usesCount: 0,
              maxUses,
              active: true,
            };
            setInviteCodes((prev) => [newCodeItem, ...prev]);
            codeSummary = `Ny aktiv inbjudningskod ${newCodeStr} skapades för ${targetDept} (max ${maxUses} nyttjanden, ${expiryLabel}) och markerades för utskick till ${createdMembers.map((m) => m.name).join(", ")}.`;
          }

          const newAudit: AuditLogEntry = {
            id: `aud-${Date.now()}`,
            timestamp: "Nyss",
            actor: currentUserRole,
            event: `Lade till ${createdMembers.map((m) => `${m.name} (${m.department})`).join(", ")} via FALK-Assistent`,
            privacyNote: "Behörighet och organisationskontext kontrollerad.",
          };
          setAuditLogs((prev) => [newAudit, ...prev]);
          setActiveNav("organisation");
          setB2bPendingEmployeeInvite(null);

          return {
            handled: true,
            reply: `Klart! Jag har lagt till ${createdMembers
              .map((m) => `${m.name} i ${m.department} som ${m.role}`)
              .join(", ")}. ${codeSummary}`,
          };
        }

        // Uppdatera väntande uppgifter från användarens svar
        const extraDepts = extractDepartmentsList(trimmed);
        const extraRole = extractRoleFromText(trimmed);
        const extraEmails = extractEmailsFromText(trimmed);
        const maxUsesMatch = trimmed.match(/(?:max(?:imalt)?\s*(\d+)|(\d+)\s*(?:gånger|nyttjanden|platser))/i);
        const parsedMaxUses = maxUsesMatch ? Number(maxUsesMatch[1] ?? maxUsesMatch[2]) : null;

        let nextCodeDecision = pending.codeDecision;
        let nextCodeDept = pending.codeDepartment;
        let nextMaxUses = pending.codeMaxUses;
        let nextExpiry = pending.codeExpiryRule;

        if (
          low.includes("befintlig") ||
          low.includes("aktiv kod") ||
          low.includes("skicka befintlig") ||
          low.includes("använd befintlig")
        ) {
          nextCodeDecision = "use_existing";
        } else if (
          low.includes("ny kod") ||
          low.includes("skapa kod") ||
          low.includes("skapa en ny") ||
          parsedMaxUses !== null ||
          low.includes("inaktiv") ||
          low.includes("giltig") ||
          low.includes("datum") ||
          low.includes("löper ut")
        ) {
          nextCodeDecision = "create_new";
        } else if (low.includes("ingen kod") || low.includes("utan kod") || low.includes("skicka inte kod")) {
          nextCodeDecision = "skip";
        }

        if (extraDepts.length > 0 && pending.codeDecision === "create_new" && !pending.codeDepartment) {
          nextCodeDept = extraDepts[0];
        } else if (extraDepts.length > 0 && !nextCodeDept) {
          nextCodeDept = extraDepts[0];
        }

        if (parsedMaxUses !== null && parsedMaxUses > 0) {
          nextMaxUses = parsedMaxUses;
        }

        if (
          low.includes("inaktiv") ||
          low.includes("giltig") ||
          low.includes("datum") ||
          low.includes("efter") ||
          low.includes("när") ||
          low.includes("202")
        ) {
          nextExpiry = trimmed;
        }

        const updatedEmployees = pending.employees.map((emp, idx) => {
          const assignedDept =
            emp.department ??
            (extraDepts.length === pending.employees.length
              ? extraDepts[idx]
              : extraDepts[0] ?? null);
          return {
            ...emp,
            department: assignedDept,
            role: emp.role ?? extraRole ?? "Medarbetare",
            email: emp.email ?? extraEmails[idx] ?? extraEmails[0] ?? null,
          };
        });

        // Kontrollera vad som fortfarande behöver klargöras
        const missingItems: string[] = [];
        const missingDeptEmployees = updatedEmployees.filter((e) => !e.department);
        if (missingDeptEmployees.length > 0) {
          missingItems.push(
            `• Vilken avdelning ska ${missingDeptEmployees.map((e) => e.name).join(", ")} tillhöra? (${DEPARTMENTS.join(", ")})`
          );
        }

        if (nextCodeDecision === "ask") {
          const primaryDept = updatedEmployees[0]?.department ?? DEPARTMENTS[0];
          const matchingActiveCodes = inviteCodes.filter((c) => c.active && c.department === primaryDept);
          missingItems.push(
            matchingActiveCodes.length > 0
              ? `• Ska vi skicka ut befintlig aktiv inbjudningskod (${matchingActiveCodes.map((c) => c.code).join(", ")}) för ${primaryDept}, eller ska vi skapa en ny kod?`
              : `• Ska vi skapa en ny inbjudningskod för ${primaryDept} (ingen befintlig aktiv kod hittades för avdelningen), eller hoppa över kodutskick?`
          );
        } else if (nextCodeDecision === "create_new") {
          if (!nextCodeDept) {
            missingItems.push(`• Vilken avdelning ska den nya inbjudningskoden gälla för? (${DEPARTMENTS.join(", ")})`);
          }
          if (!nextMaxUses) {
            missingItems.push("• Hur många gånger ska den nya koden kunna nyttjas (max antal nyttjanden)?");
          }
          if (!nextExpiry) {
            missingItems.push("• När eller hur ska koden bli inaktiv (t.ex. ett visst datum eller när max antal nyttjanden nåtts)?");
          }
        }

        if (missingItems.length > 0) {
          setB2bPendingEmployeeInvite({
            employees: updatedEmployees,
            codeDecision: nextCodeDecision,
            codeDepartment: nextCodeDept,
            codeMaxUses: nextMaxUses,
            codeExpiryRule: nextExpiry,
            awaitingConfirm: false,
          });
          return {
            handled: true,
            reply: `Tack, jag har noterat det. För att få allt rätt behöver jag klargöra:\n${missingItems.join("\n")}`,
          };
        }

        setB2bPendingEmployeeInvite({
          employees: updatedEmployees,
          codeDecision: nextCodeDecision,
          codeDepartment: nextCodeDept,
          codeMaxUses: nextMaxUses,
          codeExpiryRule: nextExpiry,
          awaitingConfirm: true,
        });

        const empLines = updatedEmployees
          .map((e) => `• ${e.name} — avdelning: ${e.department}, roll: ${e.role ?? "Medarbetare"}${e.email ? `, e-post: ${e.email}` : ""}`)
          .join("\n");
        const codeLine =
          nextCodeDecision === "use_existing"
            ? `• Inbjudningskod: Skicka befintlig aktiv kod för ${nextCodeDept ?? updatedEmployees[0]?.department ?? DEPARTMENTS[0]}`
            : nextCodeDecision === "create_new"
              ? `• Inbjudningskod: Skapa ny kod för ${nextCodeDept}, max ${nextMaxUses} nyttjanden, inaktiv: ${nextExpiry}`
              : "• Inbjudningskod: Ingen kod skickas ut";

        return {
          handled: true,
          reply: `Här är sammanställningen innan jag utför ändringen:\n${empLines}\n${codeLine}\n\nSvara "Ja" för att bekräfta och skicka ut till berörda medarbetare.`,
        };
      }

      // 4. Starta flöde för att lägga till en eller flera medarbetare
      const wantsAddEmployee =
        (low.includes("lägg till") || low.includes("lägga till") || low.includes("bjud in") || low.includes("bjuda in")) &&
        (low.includes("medarbetare") || low.includes("anställd") || low.includes("person") || extractNamesFromEmployeeCommand(trimmed).length > 0);

      if (wantsAddEmployee) {
        const names = extractNamesFromEmployeeCommand(trimmed);
        if (names.length === 0) {
          return {
            handled: true,
            reply:
              "Vilken eller vilka medarbetare vill du lägga till, och på vilken eller vilka avdelningar? Du kan ange en eller flera medarbetare samtidigt.",
          };
        }

        const depts = extractDepartmentsList(trimmed);
        const role = extractRoleFromText(trimmed);
        const emails = extractEmailsFromText(trimmed);

        const initialEmployees = names.map((name, idx) => ({
          name,
          department:
            depts.length === names.length
              ? depts[idx]
              : depts.length === 1
                ? depts[0]
                : null,
          role,
          email: emails[idx] ?? emails[0] ?? null,
        }));

        const missing: string[] = [];
        const unassigned = initialEmployees.filter((e) => !e.department);
        if (unassigned.length > 0) {
          missing.push(
            `• Vilken avdelning ska ${unassigned.map((e) => e.name).join(", ")} tillhöra? (${DEPARTMENTS.join(", ")})`
          );
        }

        const firstDept = initialEmployees[0]?.department ?? DEPARTMENTS[0];
        const activeCodesForDept = inviteCodes.filter((c) => c.active && c.department === firstDept);
        missing.push(
          activeCodesForDept.length > 0
            ? `• Vill du skicka ut befintlig aktiv inbjudningskod (${activeCodesForDept.map((c) => c.code).join(", ")}) för ${firstDept}, eller skapa en ny kod?`
            : `• Vill du skapa en ny inbjudningskod för ${firstDept} (ingen befintlig aktiv kod finns för den avdelningen)? Om ny: ange vilken avdelning koden ska gälla, max antal nyttjanden och när/hur den blir inaktiv.`
        );

        setB2bPendingEmployeeInvite({
          employees: initialEmployees,
          codeDecision: "ask",
          codeDepartment: depts[0] ?? null,
          codeMaxUses: null,
          codeExpiryRule: null,
          awaitingConfirm: false,
        });

        return {
          handled: true,
          reply: `Jag förbereder tillägg av ${initialEmployees
            .map((e) => `${e.name}${e.department ? ` (${e.department})` : ""}`)
            .join(", ")}. Innan jag genomför detta behöver jag klargöra:\n${missing.join("\n")}`,
        };
      }

      return { handled: false };
    };
  }, [
    b2bPendingEmployeeInvite,
    b2bPendingDelete,
    conversations,
    inviteCodes,
    members,
    availableDepartments,
    currentUserRole,
  ]);
  const [supabaseAuth, setSupabaseAuth] = useState<SupabaseAuthState>({
    userId: null,
    email: null,
    hasActiveSeat: false,
    orgMemberFound: false,
    syncStatus: "Initierar",
  });

  const [openMenuSurveyId, setOpenMenuSurveyId] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [b2bLoginOpen, setB2bLoginOpen] = useState(false);
  const [b2bLoginEmail, setB2bLoginEmail] = useState("");
  const [b2bLoginPassword, setB2bLoginPassword] = useState("");
  const [b2bLoginLoading, setB2bLoginLoading] = useState(false);
  const [b2bAuthRefreshKey, setB2bAuthRefreshKey] = useState(0);
  const [b2bOrgChoices, setB2bOrgChoices] = useState<Array<{ id: string; name: string; role: OrgRole }>>([]);
  const [b2bLoginError, setB2bLoginError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // Skapa enkät + inline-redigering + FALK-assistent
  const [builderCategory, setBuilderCategory] =
    useState<SurveyCategory>("Trygghetsenkät");
  const [builderDepartment, setBuilderDepartment] = useState<string>(
    DEPARTMENTS[0]
  );
  const [builderTitle, setBuilderTitle] = useState("Trygghetsenkät – Q1");
  const [builderDeadline, setBuilderDeadline] = useState("2027-02-28");
  const [builderTarget, setBuilderTarget] = useState<number>(64);
  const [builderQuestions, setBuilderQuestions] = useState<SurveyQuestionItem[]>(
    CATEGORY_STARTER_QUESTIONS.Trygghetsenkät
  );
  const [builderTab, setBuilderTab] = useState<
    "bygg" | "forhandsgranska" | "utskick"
  >("bygg");

  // Inline-redigering av befintlig fråga
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [editQPrompt, setEditQPrompt] = useState("");
  const [editQRequired, setEditQRequired] = useState(true);
  const [editQOptionsText, setEditQOptionsText] = useState("");
  const [editQMatrixRowsText, setEditQMatrixRowsText] = useState("");

  // Ny fråga-formulär enligt frågetypsmatris
  const [newQType, setNewQType] = useState<QuestionType>("skala");
  const [newQPrompt, setNewQPrompt] = useState("");
  const [newQRequired, setNewQRequired] = useState(true);
  const [newQOptionsText, setNewQOptionsText] = useState(
    "Alternativ 1\nAlternativ 2\nAlternativ 3\nAnnat (ange)"
  );
  const [newQMatrixRowsText, setNewQMatrixRowsText] = useState(
    "Påstående 1 i matrisen\nPåstående 2 i matrisen"
  );
  const [newQScaleMin, setNewQScaleMin] = useState("1 = Lågt / Instämmer inte");
  const [newQScaleMax, setNewQScaleMax] = useState("10 = Högt / Instämmer helt");
  const [newQMaxSelections, setNewQMaxSelections] = useState<number>(3);
  const [newQConsentNote, setNewQConsentNote] = useState(
    "OBS: Kontaktfält bryter anonymitet. Används endast med aktivt samtycke enligt GDPR."
  );

  // FALK assistent i Skapa enkät
  const [falkInput, setFalkInput] = useState("");
  const [falkMessages, setFalkMessages] = useState<FalkAssistantMessage[]>([
    {
      id: "falk-init-1",
      role: "falk",
      text: "Hej! Jag är FALK och hjälper dig bygga, bolla och optimera din enkät för vald avdelning. Du kan ge mig direkta kommandon (t.ex. 'lägg till matrisfråga om återhämtning', 'skärp ledarskapsfrågorna' eller 'optimera enkäten') eller svara på mina fördjupningsfrågor.",
      followUpQuestions: [
        "Vill du att enkäten fokuserar mest på en tidig signal (kort pulskoll) eller en djupare kvartalsanalys?",
        "Finns det ett specifikt team- eller ledarskapsfokus vi bör förtydliga i frågorna?",
      ],
    },
  ]);
  useEffect(() => {
    const el = chatListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [falkMessages.length]);


  // Samtal (Medarbetarsamtal, Pulssamtal, Lönesamtal) + Moderator
  const [activeConvType, setActiveConvType] =
    useState<ConversationType>("Medarbetarsamtal");
  const [moderatorOpen, setModeratorOpen] = useState(false);
  const [moderatorDept, setModeratorDept] = useState<string>(DEPARTMENTS[0]);
  const [moderatorPromptInput, setModeratorPromptInput] = useState("");
  const [moderatorNotes, setModeratorNotes] = useState<string[]>([
    "Inled med anonymitetsram och trygga samtalsspelregler – inga enskilda svar eller citat som kan härledas.",
    "Lyft först vad som fungerar väl i gruppen innan ni utforskar flaskhalsar och nästa steg.",
  ]);
  const [convTopic, setConvTopic] = useState("");
  const [convDept, setConvDept] = useState<string>(DEPARTMENTS[0]);
  const [convParticipantRole, setConvParticipantRole] = useState(
    "Medarbetare & närmaste chef"
  );
  const [convFacilitator, setConvFacilitator] = useState("");
  const [convDateLabel, setConvDateLabel] = useState("19 dec 2026 · 10:00");
  const [convSummary, setConvSummary] = useState("");

  // Resultat & analys
  const [selectedAnalysisDept, setSelectedAnalysisDept] = useState<string>("Alla");

  // Åtgärder & uppföljning
  const [newActionTitle, setNewActionTitle] = useState("");
  const [newActionDept, setNewActionDept] = useState<string>(DEPARTMENTS[1]);
  const [newActionOwner, setNewActionOwner] = useState("Henrik Berg");
  const [newActionDueDate, setNewActionDueDate] = useState("2027-02-15");
  const [newActionLift, setNewActionLift] = useState("+0,4 i berört index");

  // Organisation (inbjudningskoder + roller + kodinlösen)
  const [inviteDept, setInviteDept] = useState<string>(DEPARTMENTS[0]);
  const [inviteRole, setInviteRole] = useState<OrgRole>("Medarbetare");
  const [inviteMaxUses, setInviteMaxUses] = useState<number>(25);
  const [inviteExpiresLabel, setInviteExpiresLabel] = useState("2027-06-30");
  const [inviteFilter, setInviteFilter] = useState<
    "alla" | "aktiva" | "inaktiva"
  >("alla");
  const [redeemCodeInput, setRedeemCodeInput] = useState("");

  // Inställningar
  const [orgName, setOrgName] = useState("Nordisk Perspektiv AB");
  const [anonymityThreshold, setAnonymityThreshold] = useState(5);
  const [autoReminders, setAutoReminders] = useState(true);

  const triggerBanner = (msg: string) => {
    setStatusBanner(msg);
    window.setTimeout(() => {
      setStatusBanner((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const appendAuditLog = (event: string, privacyNote: string) => {
    const entry: AuditLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString().slice(0, 16).replace("T", " "),
      actor: `Användare (${currentUserRole})`,
      event,
      privacyNote,
    };
    setAuditLogs((prev) => [entry, ...prev.slice(0, 29)]);
  };

  useEffect(() => {
    let active = true;
    let restoredFromLocal = false;

    let parsedLocal: Partial<PersistedB2BState> | null = null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        parsedLocal = JSON.parse(raw) as Partial<PersistedB2BState>;
        if (parsedLocal.periodKey) setPeriodKey(parsedLocal.periodKey);
        if (typeof parsedLocal.anonymityThreshold === "number")
          setAnonymityThreshold(parsedLocal.anonymityThreshold);
        if (typeof parsedLocal.autoReminders === "boolean")
          setAutoReminders(parsedLocal.autoReminders);
      }
    } catch {
      // Ignorera korrupt lokal cache
    }

    async function hydrateFromSupabase() {
      try {
        const { data: userRes } = await supabase.auth.getUser();
        let user = userRes?.user ?? null;
        if (!user) {
          const { data: sessRes } = await supabase.auth.getSession();
          user = sessRes?.session?.user ?? null;
        }

        if (!active) return;

        if (!user) {
          setOrgName("");
          setSurveys([]);
          setConversations([]);
          setActions([]);
          setInviteCodes([]);
          setMembers([]);
          setAuditLogs([]);
          setSupabaseAuth({
            userId: null,
            email: null,
            hasActiveSeat: false,
            orgMemberFound: false,
            syncStatus: "Initierar",
          });
          setHydrated(true);
          return;
        }

        let memberFound = false;
        let detectedRole: OrgRole | null = null;
        const collectedOrgs: Array<{ id: string; name: string; role: OrgRole }> = [];
        const mapRawRole = (raw: unknown): OrgRole => {
          const r = String(raw || "").toLowerCase();
          if (r.includes("admin")) return "Admin";
          if (r.includes("hr")) return "HR / Arbetsmiljö";
          if (r.includes("chef") || r.includes("manager")) return "Chef / Teamledare";
          if (r.includes("mod")) return "Moderator";
          return "Medarbetare";
        };

        const { data: orgRows, error: orgErr } = await supabase
          .from("org_members")
          .select("*")
          .eq("user_id", user.id)
          .limit(20);

        if (!orgErr && Array.isArray(orgRows) && orgRows.length > 0) {
          for (const rawRow of orgRows as Array<Record<string, unknown>>) {
            const st = String(rawRow?.status || "active").toLowerCase();
            if (st === "revoked" || st === "inactive") continue;
            const roleMapped = mapRawRole(rawRow.role);
            const orgIdVal = String(rawRow.org_id || rawRow.organization_id || rawRow.id || "").trim();
            const directName = String(
              rawRow.org_name || rawRow.organization_name || rawRow.orgName || rawRow.organizationName || rawRow.name || ""
            ).trim();
            const labelName = directName || (orgIdVal ? `Organisation (${orgIdVal.slice(0, 6)})` : "Organisation");
            if (!collectedOrgs.some((o: { id: string; name: string; role: OrgRole }) => o.name === labelName && o.id === orgIdVal)) {
              collectedOrgs.push({ id: orgIdVal || labelName, name: labelName, role: roleMapped });
            }
          }
          if (collectedOrgs.length > 0) {
            memberFound = true;
            detectedRole = collectedOrgs[0].role;
          }
        }

        if (collectedOrgs.length === 0) {
          const { data: altRows, error: altErr } = await supabase
            .from("organization_members")
            .select("*")
            .eq("user_id", user.id)
            .limit(20);
          if (!altErr && Array.isArray(altRows) && altRows.length > 0) {
            for (const rawAlt of altRows as Array<Record<string, unknown>>) {
              const st = String(rawAlt?.status || "active").toLowerCase();
              if (st === "revoked" || st === "inactive") continue;
              const roleMapped = mapRawRole(rawAlt.role);
              const orgIdVal = String(rawAlt.org_id || rawAlt.organization_id || rawAlt.id || "").trim();
              const directName = String(
                rawAlt.org_name || rawAlt.organization_name || rawAlt.orgName || rawAlt.organizationName || rawAlt.name || ""
              ).trim();
              const labelName = directName || (orgIdVal ? `Organisation (${orgIdVal.slice(0, 6)})` : "Organisation");
              if (!collectedOrgs.some((o: { id: string; name: string; role: OrgRole }) => o.name === labelName && o.id === orgIdVal)) {
                collectedOrgs.push({ id: orgIdVal || labelName, name: labelName, role: roleMapped });
              }
            }
            if (collectedOrgs.length > 0) {
              memberFound = true;
              detectedRole = collectedOrgs[0].role;
            }
          }
        }
        const idsNeedingName = collectedOrgs
          .filter((item: { id: string; name: string; role: OrgRole }) => item.name.startsWith("Organisation (") || item.name === "Organisation")
          .map((item: { id: string; name: string; role: OrgRole }) => item.id)
          .filter(Boolean);

        if (idsNeedingName.length > 0) {
          const nameById = new Map<string, string>();
          for (const tbl of ["organizations", "orgs"]) {
            try {
              const { data: orgDictRows, error: orgDictErr } = await supabase
                .from(tbl)
                .select("*")
                .in("id", idsNeedingName)
                .limit(20);
              if (!orgDictErr && Array.isArray(orgDictRows)) {
                for (const dRow of orgDictRows as Array<Record<string, unknown>>) {
                  const did = String(dRow.id || "").trim();
                  const dname = String(
                    dRow.name || dRow.org_name || dRow.organization_name || dRow.title || ""
                  ).trim();
                  if (did && dname) nameById.set(did, dname);
                }
              }
            } catch {
              // Ignorera om tabellen inte finns
            }
          }
          if (nameById.size > 0) {
            for (const item of collectedOrgs) {
              const resolved = nameById.get(item.id);
              if (resolved) item.name = resolved;
            }
          }
        }

        setB2bOrgChoices(collectedOrgs);

        if (!memberFound) {
          setOrgName("");
          setSurveys([]);
          setConversations([]);
          setActions([]);
          setInviteCodes([]);
          setMembers([]);
          setAuditLogs([]);
          setSupabaseAuth({
            userId: user.id,
            email: user.email ?? null,
            hasActiveSeat: false,
            orgMemberFound: false,
            syncStatus: "Initierar",
          });
          setHydrated(true);
          return;
        }

        if (parsedLocal) {
          if (Array.isArray(parsedLocal.surveys)) setSurveys(parsedLocal.surveys);
          if (Array.isArray(parsedLocal.conversations))
            setConversations(parsedLocal.conversations);
          if (Array.isArray(parsedLocal.actions)) setActions(parsedLocal.actions);
          if (Array.isArray(parsedLocal.inviteCodes))
            setInviteCodes(parsedLocal.inviteCodes);
          if (Array.isArray(parsedLocal.members)) setMembers(parsedLocal.members);
          if (Array.isArray(parsedLocal.auditLogs)) setAuditLogs(parsedLocal.auditLogs);
          if (typeof parsedLocal.orgName === "string" && parsedLocal.orgName.trim())
            setOrgName(parsedLocal.orgName);
          if (parsedLocal.currentUserRole) setCurrentUserRole(parsedLocal.currentUserRole);
          restoredFromLocal = true;
        }
        if (detectedRole) {
          setCurrentUserRole(detectedRole);
        }

        let hasPremiumSeat = memberFound;
        try {
          const { data: seatRpc, error: seatErr } = await supabase.rpc(
            "user_has_active_b2b_seat",
            { p_user_id: user.id }
          );
          if (!seatErr && typeof seatRpc === "boolean") {
            hasPremiumSeat = seatRpc;
          }
        } catch {
          // Behåll medlemsstatus om RPC inte är tillgänglig
        }
        const seatActive = Boolean(memberFound && hasPremiumSeat);

        // Försök läsa ev. sparade enkäter från b2b_surveys om tabellen finns
        let remoteSynced = false;
        try {
          const { data: srvRows, error: srvErr } = await supabase
            .from("b2b_surveys")
            .select("*")
            .limit(25);
          if (!srvErr && Array.isArray(srvRows) && srvRows.length > 0) {
            const mapped: B2BSurvey[] = srvRows.map(
              (r: Record<string, unknown>, idx: number) => ({
                id: String(r.id || `sb-srv-${idx}`),
                title: String(r.title || "Enkät"),
                category: (r.category as SurveyCategory) || "Trygghetsenkät",
                department: String(r.department || DEPARTMENTS[0]),
                periodLabel: String(r.period_label || "Aktiv enkät"),
                responseRate: Number(r.response_rate ?? 80),
                responsesCount: Number(r.responses_count ?? 16),
                targetCount: Number(r.target_count ?? 20),
                status: (r.status as SurveyStatus) || "Aktiv",
                accent: idx === 1 ? "sage" : idx === 2 ? "terracotta" : "olive",
                iconKind: idx === 1 ? "leaf" : idx === 2 ? "users" : "shield",
                questions: Array.isArray(r.questions)
                  ? (r.questions as SurveyQuestionItem[])
                  : CATEGORY_STARTER_QUESTIONS.Trygghetsenkät,
                lastDispatchedAt: r.last_dispatched_at
                  ? String(r.last_dispatched_at)
                  : undefined,
                shareToken: r.share_token ? String(r.share_token) : undefined,
              })
            );
            if (active && mapped.length > 0) {
              setSurveys(mapped);
              remoteSynced = true;
            }
          }
        } catch {
          // Tabell ej skapad ännu – använd lokal data
        }

        if (!active) return;

        if (detectedRole) {
          setCurrentUserRole(detectedRole);
        }

        setSupabaseAuth({
          userId: user.id,
          email: user.email ?? null,
          hasActiveSeat: seatActive,
          orgMemberFound: memberFound,
          syncStatus: remoteSynced ? "Synkad (Supabase)" : "Lokal fallback",
        });
      } catch {
        if (active) {
          setSupabaseAuth({
            userId: null,
            email: null,
            hasActiveSeat: false,
            orgMemberFound: false,
            syncStatus: "Lokal fallback",
          });
        }
      } finally {
        if (active) setHydrated(true);
      }
    }

    hydrateFromSupabase();

    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (b2bAuthRefreshKey === 0) return;
    let active = true;
    (async () => {
      try {
        const { data: userRes } = await supabase.auth.getUser();
        let user = userRes?.user ?? null;
        if (!user) {
          const { data: sessRes } = await supabase.auth.getSession();
          user = sessRes?.session?.user ?? null;
        }
        if (!active) return;
        if (!user) {
          setSupabaseAuth({
            userId: null,
            email: null,
            hasActiveSeat: false,
            orgMemberFound: false,
            syncStatus: "Initierar",
          });
          return;
        }
        let memberFound = false;
        let detectedRole: OrgRole | null = null;
        const { data: orgRows, error: orgErr } = await supabase
          .from("org_members")
          .select("*")
          .eq("user_id", user.id)
          .limit(20);
        if (!orgErr && Array.isArray(orgRows) && orgRows.length > 0) {
          const activeRow = orgRows.find((r: Record<string, unknown>) => {
            const st = String(r?.status || "active").toLowerCase();
            return st !== "revoked" && st !== "inactive";
          });
          if (activeRow) {
            memberFound = true;
            const rawRole = String(activeRow.role || "").toLowerCase();
            if (rawRole.includes("admin")) detectedRole = "Admin";
            else if (rawRole.includes("hr")) detectedRole = "HR / Arbetsmiljö";
            else if (rawRole.includes("chef") || rawRole.includes("manager"))
              detectedRole = "Chef / Teamledare";
            else if (rawRole.includes("mod")) detectedRole = "Moderator";
            else detectedRole = "Medarbetare";
          }
        }
        if (!memberFound) {
          const { data: altRows, error: altErr } = await supabase
            .from("organization_members")
            .select("id, status, role")
            .eq("user_id", user.id)
            .limit(5);
          if (!altErr && Array.isArray(altRows) && altRows.length > 0) {
            const activeAlt = altRows.find((r: Record<string, unknown>) => {
              const st = String(r?.status || "active").toLowerCase();
              return st !== "revoked" && st !== "inactive";
            });
            if (activeAlt) {
              memberFound = true;
              const rawRole = String(activeAlt.role || "").toLowerCase();
              if (rawRole.includes("admin")) detectedRole = "Admin";
              else if (rawRole.includes("hr")) detectedRole = "HR / Arbetsmiljö";
              else if (rawRole.includes("chef") || rawRole.includes("manager"))
                detectedRole = "Chef / Teamledare";
              else if (rawRole.includes("mod")) detectedRole = "Moderator";
              else detectedRole = "Medarbetare";
            }
          }
        }
        let hasPremiumSeat = memberFound;
        try {
          const { data: seatRpc, error: seatErr } = await supabase.rpc(
            "user_has_active_b2b_seat",
            { p_user_id: user.id }
          );
          if (!seatErr && typeof seatRpc === "boolean") {
            hasPremiumSeat = seatRpc;
          }
        } catch {
          // Behåll medlemsstatus om RPC inte är tillgänglig
        }
        if (!active) return;
        if (detectedRole) setCurrentUserRole(detectedRole);
        setSupabaseAuth({
          userId: user.id,
          email: user.email ?? null,
          hasActiveSeat: Boolean(memberFound && hasPremiumSeat),
          orgMemberFound: memberFound,
          syncStatus: "Initierar",
        });
      } catch {
        // Ignorera refresh-fel
      }
    })();
    return () => {
      active = false;
    };
  }, [b2bAuthRefreshKey]);


  useEffect(() => {
    if (!hydrated) return;
    try {
      const payload: PersistedB2BState = {
        periodKey,
        surveys,
        conversations,
        actions,
        inviteCodes,
        members,
        auditLogs,
        orgName,
        anonymityThreshold,
        autoReminders,
        currentUserRole,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignorera kvotfel
    }
  }, [
    hydrated,
    periodKey,
    surveys,
    conversations,
    actions,
    inviteCodes,
    members,
    auditLogs,
    orgName,
    anonymityThreshold,
    autoReminders,
    currentUserRole,
  ]);

  const [isDemoMode, setIsDemoMode] = useState<boolean>(false);

  const DEMO_DEPT_ROWS = useMemo(
    () => [
      {
        department: "Produkt & Teknik",
        linkedAccounts: 106,
        wellbeingScore: 8.3,
        safetyIndex: 8.7,
        workEnvIndex: 8.2,
        psychScore: 7.9,
        leadershipScore: 8.5,
        conversationRate: 90,
        riskLevel: "Låg" as const,
        collectiveNote:
          "Hög teknisk trygghet och starkt ledarskap; enstaka önskemål om lugnare sprintavslut.",
        surveysCount: 1,
        actionsCount: 1,
      },
      {
        department: "Kundframgång & Leverans",
        linkedAccounts: 79,
        wellbeingScore: 7.6,
        safetyIndex: 8.1,
        workEnvIndex: 7.4,
        psychScore: 7.1,
        leadershipScore: 7.8,
        conversationRate: 84,
        riskLevel: "Låg" as const,
        collectiveNote:
          "Högt kundtryck under eftermiddagar; mötesfri förmiddag pågår som aktiv åtgärd.",
        surveysCount: 1,
        actionsCount: 1,
      },
      {
        department: "Försäljning & Marknad",
        linkedAccounts: 44,
        wellbeingScore: 7.3,
        safetyIndex: 7.8,
        workEnvIndex: 7.1,
        psychScore: 6.8,
        leadershipScore: 7.6,
        conversationRate: 77,
        riskLevel: "Medel" as const,
        collectiveNote:
          "Återhämtning efter kampanjperioder lyfts i kollektiva svar – planerat pulssamtal rekommenderas.",
        surveysCount: 1,
        actionsCount: 0,
      },
      {
        department: "HR & Arbetsmiljö",
        linkedAccounts: 14,
        wellbeingScore: 8.6,
        safetyIndex: 9.0,
        workEnvIndex: 8.5,
        psychScore: 8.4,
        leadershipScore: 8.7,
        conversationRate: 93,
        riskLevel: "Låg" as const,
        collectiveNote:
          "Stabil balans och god samtalstakt med tydlig uppföljning.",
        surveysCount: 1,
        actionsCount: 1,
      },
    ],
    []
  );

  // Dynamisk beräkning av avdelningsanalys: strikt noll-start för nya företag, eller tydligt åtskilt demoläge
  const dynamicDeptAnalysis = useMemo(() => {
    if (isDemoMode) {
      return DEMO_DEPT_ROWS;
    }

    return BASE_DEPT_METRICS.map((dept) => {
      const deptSurveys = surveys.filter((s) => s.department === dept.department);
      const deptConversations = conversations.filter(
        (c) => c.department === dept.department
      );
      const deptActions = actions.filter((a) => a.department === dept.department);
      const redeemedExtra = inviteCodes
        .filter((inv) => inv.department === dept.department)
        .reduce((acc, inv) => acc + Math.max(0, inv.usesCount), 0);

      const hasRealData =
        deptSurveys.length > 0 ||
        deptConversations.length > 0 ||
        deptActions.length > 0 ||
        redeemedExtra > 0;

      if (!hasRealData) {
        return {
          department: dept.department,
          linkedAccounts: 0,
          wellbeingScore: 0,
          safetyIndex: 0,
          workEnvIndex: 0,
          psychScore: 0,
          leadershipScore: 0,
          conversationRate: 0,
          riskLevel: "Låg" as const,
          collectiveNote:
            "Inget kollektivt underlag registrerat ännu för denna avdelning.",
          surveysCount: 0,
          actionsCount: 0,
        };
      }

      const clampScore = (v: number) =>
        Number(Math.min(9.9, Math.max(0, v)).toFixed(1));

      const avgSurveyScore =
        deptSurveys.length > 0
          ? deptSurveys.reduce(
              (acc, s) =>
                acc +
                (Number(s.responsesCount || 0) > 0
                  ? 6.0 +
                    Math.min(
                      3.5,
                      (Number(s.responsesCount || 0) /
                        Math.max(1, Number(s.targetCount || 1))) *
                        3.5
                    )
                  : 0),
              0
            ) / deptSurveys.length
          : 0;
      const avgActionProgress =
        deptActions.length > 0
          ? deptActions.reduce((acc, a) => acc + Number(a.progress || 0), 0) /
            (deptActions.length * 100)
          : 0;

      const baseSignal =
        avgSurveyScore > 0
          ? avgSurveyScore
          : Math.min(9.5, 6.0 + deptConversations.length * 0.4 + avgActionProgress * 1.5);

      const safetyIndex = clampScore(baseSignal + avgActionProgress * 0.4);
      const workEnvIndex = clampScore(baseSignal + avgActionProgress * 0.5);
      const psychScore = clampScore(baseSignal + Math.min(1.0, deptConversations.length * 0.15));
      const leadershipScore = clampScore(baseSignal + Math.min(1.0, deptActions.length * 0.15));
      const wellbeingScore = clampScore(
        (safetyIndex + workEnvIndex + psychScore + leadershipScore) / 4
      );

      const linkedAccounts = Math.max(0, redeemedExtra);
      const conversationRate =
        deptConversations.length === 0
          ? 0
          : Math.min(100, Math.round((deptConversations.length / Math.max(1, deptConversations.length + deptSurveys.length)) * 100));

      const riskLevel: "Låg" | "Medel" =
        wellbeingScore > 0 && (wellbeingScore < 7.6 || psychScore < 7.2) ? "Medel" : "Låg";

      return {
        department: dept.department,
        linkedAccounts,
        wellbeingScore,
        safetyIndex,
        workEnvIndex,
        psychScore,
        leadershipScore,
        conversationRate,
        riskLevel,
        collectiveNote: `Baserat på ${deptSurveys.length} enkät(er), ${deptConversations.length} samtal och ${deptActions.length} åtgärd(er) i avdelningen.`,
        surveysCount: deptSurveys.length,
        actionsCount: deptActions.length,
      };
    });
  }, [isDemoMode, DEMO_DEPT_ROWS, surveys, conversations, actions, inviteCodes]);

  const activeSurveysCount = useMemo(
    () => surveys.filter((s) => s.status === "Aktiv").length,
    [surveys]
  );

  const overallResponseRate = useMemo(() => {
    if (isDemoMode && surveys.length === 0 && conversations.length === 0) {
      return 87;
    }
    if (surveys.length === 0) return 0;
    const totalResp = surveys.reduce((acc, s) => acc + s.responsesCount, 0);
    const totalTarget = surveys.reduce(
      (acc, s) => acc + Math.max(1, s.targetCount),
      0
    );
    return Math.round((totalResp / totalTarget) * 100);
  }, [isDemoMode, surveys, conversations]);

  const dynamicSafetyIndex = useMemo(() => {
    const activeRows = dynamicDeptAnalysis.filter((r) => r.safetyIndex > 0);
    if (activeRows.length === 0) return 0;
    const avg =
      activeRows.reduce((acc, r) => acc + r.safetyIndex, 0) / activeRows.length;
    return Number(avg.toFixed(1));
  }, [dynamicDeptAnalysis]);

  const dynamicWorkEnvScore = useMemo(() => {
    const activeRows = dynamicDeptAnalysis.filter((r) => r.workEnvIndex > 0);
    if (activeRows.length === 0) return 0;
    const avg =
      activeRows.reduce((acc, r) => acc + r.workEnvIndex, 0) / activeRows.length;
    return Number(avg.toFixed(1));
  }, [dynamicDeptAnalysis]);

  const filteredAnalysisRows = useMemo(() => {
    if (selectedAnalysisDept === "Alla") return dynamicDeptAnalysis;
    return dynamicDeptAnalysis.filter(
      (r) => r.department === selectedAnalysisDept
    );
  }, [dynamicDeptAnalysis, selectedAnalysisDept]);

  const collectiveWellbeingAvg = useMemo(() => {
    const activeRows = dynamicDeptAnalysis.filter((r) => r.wellbeingScore > 0);
    if (activeRows.length === 0) return "0,0";
    const sum = activeRows.reduce((a, b) => a + b.wellbeingScore, 0);
    return (sum / activeRows.length)
      .toFixed(1)
      .replace(".", ",");
  }, [dynamicDeptAnalysis]);

  const canAccessDemoMode = useMemo(() => {
    const normalizedOrg = String(orgName ?? "").trim().toLowerCase();
    return normalizedOrg === "wayjs-demo";
  }, [orgName]);

  useEffect(() => {
    if (!canAccessDemoMode && isDemoMode) {
      setIsDemoMode(false);
    }
  }, [canAccessDemoMode, isDemoMode]);

  const primaryMenuItems = useMemo(
    () => [
      { key: "oversikt" as NavKey, label: "Översikt" },
      { key: "enkater" as NavKey, label: "Enkäter" },
      { key: "skapa-enkat" as NavKey, label: "Skapa enkät" },
      { key: "samtal" as NavKey, label: "Samtal" },
      { key: "resultat-analys" as NavKey, label: "Resultat & analys" },
      { key: "atgarder-uppfoljning" as NavKey, label: "Åtgärder & uppföljning" },
      { key: "organisation" as NavKey, label: "Organisation" },
      { key: "installningar" as NavKey, label: "Inställningar" },
    ],
    []
  );

  const dynamicWorkEnvLabel = useMemo(() => {
    if (dynamicWorkEnvScore <= 0) return "Inget underlag";
    if (dynamicWorkEnvScore >= 8.0) return "Starkt";
    if (dynamicWorkEnvScore >= 6.5) return "Stabilt";
    return "Behöver uppmärksamhet";
  }, [dynamicWorkEnvScore]);

  const allB2bDocuments = useMemo<B2bOrgDocument[]>(() => {
    const surveyArchiveDocs: B2bOrgDocument[] = surveys.map((s) => ({
      id: `survey-doc-${s.id}`,
      title: `Enkätunderlag: ${s.title}`,
      category: "Arkiverad enkät",
      department: s.department || "Alla",
      updatedAt: (s as { createdAt?: string; updatedAt?: string }).updatedAt || "2026-11-15",
      tags: ["enkät", (s.department || "alla").toLowerCase(), String(s.status || "aktiv").toLowerCase()],
      content: `Enkät "${s.title}" kopplad till avdelning "${s.department || "Alla"}" (status: ${s.status || "aktiv"}, svarsfrekvens: ${s.responseRate ?? "ej angiven"}%). Används för att följa upp arbetsvardag, trygghet och utveckling.`,
    }));
    const convArchiveDocs: B2bOrgDocument[] = conversations.slice(0, 8).map((c, idx) => {
      const convMeta = c as { topic?: string; title?: string; date?: string; createdAt?: string };
      const convLabel = convMeta.topic || convMeta.title || c.department || `Samtal ${idx + 1}`;
      const convDate = convMeta.date || convMeta.createdAt || "2026-11-10";
      return {
        id: `conv-doc-${c.id || idx}`,
        title: `Samtalsanteckning: ${convLabel}`,
        category: "Arkiverad rapport",
        department: c.department || "Alla",
        updatedAt: convDate,
        tags: ["samtal", (c.department || "alla").toLowerCase()],
        content: `Samtal i avdelning "${c.department || "Alla"}" (${convLabel}). Fokus på att omsätta insikter och behov till konkreta nästa steg.`,
      };
    });
    return [...b2bDocuments, ...surveyArchiveDocs, ...convArchiveDocs];
  }, [b2bDocuments, surveys, conversations]);

  const filteredB2bDocuments = useMemo(() => {
    const q = docSearchQuery.trim().toLowerCase();
    return allB2bDocuments.filter((doc) => {
      const catMatch = docCategoryFilter === "Alla" || doc.category === docCategoryFilter;
      const deptMatch =
        docDeptFilter === "Alla" ||
        doc.department.toLowerCase() === docDeptFilter.toLowerCase() ||
        doc.department === "Alla";
      if (!catMatch || !deptMatch) return false;
      if (!q) return true;
      const hay = `${doc.title} ${doc.category} ${doc.department} ${doc.tags.join(" ")} ${doc.content}`.toLowerCase();
      return q.split(/\s+/).every((term) => hay.includes(term));
    });
  }, [allB2bDocuments, docSearchQuery, docCategoryFilter, docDeptFilter]);

  const buildDocumentAndOrgIntelligenceReply = (rawQuestion: string): string | null => {
    const q = rawQuestion.trim();
    const lowQ = q.toLowerCase();
    const isDocSearchCommand =
      lowQ.includes("sök i") ||
      lowQ.includes("sok i") ||
      lowQ.includes("leta i") ||
      lowQ.includes("vad står i") ||
      lowQ.includes("vad star i") ||
      lowQ.includes("hitta i") ||
      lowQ.includes("dokument") ||
      lowQ.includes("personalhandbok") ||
      lowQ.includes("arbetsmiljöpolicy") ||
      lowQ.includes("policy");

    const isCrossAnalysisCommand =
      lowQ.includes("blind") ||
      lowQ.includes("flaskhals") ||
      lowQ.includes("optimera") ||
      lowQ.includes("nästa steg") ||
      lowQ.includes("nasta steg") ||
      lowQ.includes("utvärdera") ||
      lowQ.includes("utvardera") ||
      lowQ.includes("analysera");

    if (!isDocSearchCommand && !isCrossAnalysisCommand) {
      return null;
    }

    const stopWords = new Set([
      "sök", "sok", "i", "på", "pa", "om", "efter", "vad", "står", "star", "det", "den", "de", "en", "ett",
      "och", "eller", "för", "for", "med", "som", "har", "vi", "din", "dina", "vår", "vara", "våra",
      "dokument", "dokumentet", "dokumenten", "handbok", "personalhandboken", "arbetsmiljöpolicyn", "policyn",
      "rapport", "rapporten", "enkät", "enkäten", "blinda", "fläckar", "flackar", "flaskhalsar", "nästa", "steg",
      "optimera", "utvärdera", "analysera", "organisationen", "organisation",
    ]);

    const terms = lowQ
      .replace(/[^a-zåäö0-9\s-]/gi, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !stopWords.has(w));

    const matchedDocs = allB2bDocuments
      .map((doc) => {
        const hay = `${doc.title} ${doc.category} ${doc.department} ${doc.tags.join(" ")} ${doc.content}`.toLowerCase();
        const score = terms.reduce((acc, term) => acc + (hay.includes(term) ? 1 : 0), 0);
        return { doc, score };
      })
      .filter((item) => item.score > 0 || terms.length === 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    const openActionsCount = actions.filter((a) => a.status !== "Klar").length;
    const deptNames = availableDepartments;

    if (isDocSearchCommand && !isCrossAnalysisCommand) {
      if (matchedDocs.length === 0) {
        return `Jag sökte igenom ${allB2bDocuments.length} dokument i organisationens dokumentbank men hittade ingen exakt träff för "${q}". Testa ett annat nyckelord eller öppna Organisation → Dokument för att filtrera på kategori eller avdelning.`;
      }
      const lines = matchedDocs.map(({ doc }) => {
        const snippet = doc.content.length > 190 ? `${doc.content.slice(0, 190).trim()}…` : doc.content;
        return `• **${doc.title}** (${doc.category}, ${doc.department}): ${snippet}`;
      });
      return `Här är vad jag hittade i organisationens dokumentation för "${q}":
${lines.join("\n")}`;
    }

    const blindSpots: string[] = [];
    if (openActionsCount > 0) {
      blindSpots.push(`${openActionsCount} pågående/ej klara åtgärder i B2B-portalen som riskerar att stanna utan tät uppföljning i samtal.`);
    }
    if (surveys.length === 0) {
      blindSpots.push("Få eller inga nyregistrerade enkätomgångar i aktivt läge – arkiverade enkäter behöver kompletteras med aktuell puls.");
    } else {
      blindSpots.push(`${surveys.length} enkät(er) och ${conversations.length} samtal registrerade; jämför avdelningar med lägre aktivitet mot policyn för att upptäcka dolda avvikelser.`);
    }

    const bottlenecks: string[] = [];
    bottlenecks.push(`Avdelningsstruktur (${deptNames.join(", ")}) och roller behöver tydliga ägare så att policykrav (t.ex. OSA, introduktion och uppföljning) omsätts i praktiken.`);
    bottlenecks.push(`Dokumentation och operativa flöden i moduler, enkäter och samtal bör knytas ihop så att insikter inte blir liggande utan nästa steg.`);

    const docRefs = matchedDocs.length > 0
      ? matchedDocs.map(({ doc }) => `${doc.title} (${doc.category})`).join(", ")
      : allB2bDocuments.slice(0, 2).map((d) => d.title).join(", ");

    return [
      `Här är en samlad B2B- och dokumentanalys baserad på ${allB2bDocuments.length} dokument (${docRefs}), ${surveys.length} enkäter, ${conversations.length} samtal, ${actions.length} åtgärder och ${deptNames.length} avdelningar:`,
      `• **Blinda fläckar:** ${blindSpots.join(" ")}`,
      `• **Möjliga flaskhalsar:** ${bottlenecks.join(" ")}`,
      `• **Rekommenderade nästa steg:** 1) Kontrollera aktuella policys och personalhandbok under *Organisation → Dokument*, 2) Prioritera de viktigaste flaskhalsarna i *Åtgärder* och *Samtal*, och 3) Följ upp med en riktad pulsenkät i berörd avdelning.`,
    ].join("\n");
  };

  const chartW = 520;
  const chartH = 190;
  const padL = 36;
  const mapY = (val: number) => {
    const clamped = Math.min(10, Math.max(0, val));
    const usableH = chartH - 36;
    return chartH - 22 - (clamped / 10) * usableH;
  };
  const mapX = (idx: number, total: number) => {
    const usableW = chartW - padL - 18;
    if (total <= 1) return padL;
    return padL + (idx / (total - 1)) * usableW;
  };

  const series = useMemo(() => {
    const months =
      periodKey === "3m"
        ? ["Okt", "Nov", "Dec"]
        : periodKey === "6m"
        ? ["Jul", "Aug", "Sep", "Okt", "Nov", "Dec"]
        : ["Jan", "Feb", "Mar", "Apr", "Maj", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dec"];
    const baseS = isDemoMode ? 8.3 : dynamicSafetyIndex;
    const baseW = isDemoMode ? 7.9 : dynamicWorkEnvScore;
    const safety = months.map((_, i) =>
      Number((baseS * (baseS > 0 ? 0.96 + (i / Math.max(1, months.length - 1)) * 0.04 : 0)).toFixed(1))
    );
    const workEnv = months.map((_, i) =>
      Number((baseW * (baseW > 0 ? 0.95 + (i / Math.max(1, months.length - 1)) * 0.05 : 0)).toFixed(1))
    );
    return { months, safety, workEnv };
  }, [periodKey, isDemoMode, dynamicSafetyIndex, dynamicWorkEnvScore]);

  const safetyPoints = useMemo(
    () =>
      series.safety
        .map((v, idx) => `${mapX(idx, series.months.length)},${mapY(v)}`)
        .join(" "),
    [series]
  );

  const workEnvPoints = useMemo(
    () =>
      series.workEnv
        .map((v, idx) => `${mapX(idx, series.months.length)},${mapY(v)}`)
        .join(" "),
    [series]
  );

  const safetyAreaPath = useMemo(() => {
    if (series.safety.length === 0) return "";
    const firstX = mapX(0, series.months.length);
    const lastX = mapX(series.safety.length - 1, series.months.length);
    const baseY = chartH - 22;
    return `M ${firstX} ${baseY} L ${series.safety
      .map((v, idx) => `${mapX(idx, series.months.length)} ${mapY(v)}`)
      .join(" L ")} L ${lastX} ${baseY} Z`;
  }, [series]);

  const workEnvAreaPath = useMemo(() => {
    if (series.workEnv.length === 0) return "";
    const firstX = mapX(0, series.months.length);
    const lastX = mapX(series.workEnv.length - 1, series.months.length);
    const baseY = chartH - 22;
    return `M ${firstX} ${baseY} L ${series.workEnv
      .map((v, idx) => `${mapX(idx, series.months.length)} ${mapY(v)}`)
      .join(" L ")} L ${lastX} ${baseY} Z`;
  }, [series]);

  const circumference = 2 * Math.PI * 34;
  const activeArcLength =
    (Math.min(100, Math.max(0, overallResponseRate)) / 100) * circumference;

  const filteredInvites = useMemo(() => {
    if (inviteFilter === "alla") return inviteCodes;
    if (inviteFilter === "aktiva") return inviteCodes.filter((i) => i.active);
    return inviteCodes.filter((i) => !i.active);
  }, [inviteCodes, inviteFilter]);

  const handleExportReport = () => {
    setStatusBanner(
      isDemoMode && canAccessDemoMode
        ? "Rapportunderlag förberett i demoläge (påverkar ej skarp organisationsdata)."
        : "Anonymiserat rapportunderlag sammanställt för vald avdelning."
    );
  };

  const handleToggleSurveyStatus = (surveyId: string) => {
    setSurveys((prev) =>
      prev.map((s) =>
        s.id === surveyId
          ? { ...s, status: s.status === "Aktiv" ? "Avslutad" : "Aktiv" }
          : s
      )
    );
  };

  const handleCopyShareLink = (survey: B2BSurvey) => {
    const token = survey.shareToken || survey.id;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(`https://app.wayj.se/s/${token}`).catch(() => {});
    }
    setStatusBanner(`Delningslänk kopierad för "${survey.title}".`);
  };

  const handleSelectCategoryTemplate = (cat: SurveyCategory) => {
    setBuilderCategory(cat);
    const starter = CATEGORY_STARTER_QUESTIONS[cat];
    if (starter) {
      setBuilderQuestions(starter);
    }
  };

  const handleAddQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQPrompt.trim()) return;
    const parsedMatrixRows = newQMatrixRowsText
      .split("\n")
      .map((r) => r.trim())
      .filter(Boolean);
    const nextItem: SurveyQuestionItem = {
      id: `q-${Date.now()}`,
      type: newQType,
      prompt: newQPrompt.trim(),
      required: newQRequired,
      options: newQOptionsText
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean),
      matrixRows: parsedMatrixRows,
      scaleMinLabel: newQScaleMin,
      scaleMaxLabel: newQScaleMax,
    };
    setBuilderQuestions((prev) => [...prev, nextItem]);
    setNewQPrompt("");
  };

  const handleDispatchSurveyToDepartment = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const newSurvey: B2BSurvey = {
      id: `srv-${Date.now()}`,
      title: builderTitle.trim() || `${builderCategory} – ${builderDepartment}`,
      category: builderCategory,
      department: builderDepartment,
      periodLabel: builderDeadline || "2027-Q1",
      responseRate: 0,
      responsesCount: 0,
      targetCount: Math.max(1, Number(builderTarget) || 1),
      status: "Aktiv",
      accent: "olive",
      iconKind: "shield",
      questions: builderQuestions,
      lastDispatchedAt: "Nyss",
      shareToken: Math.random().toString(36).slice(2, 10),
    };
    setSurveys((prev) => [newSurvey, ...prev]);
    setStatusBanner(`Enkäten "${newSurvey.title}" skickades till ${builderDepartment}.`);
  };

  const startInlineEditQuestion = (q: SurveyQuestionItem) => {
    setEditingQuestionId(q.id);
    setEditQPrompt(q.prompt);
    setEditQRequired(Boolean(q.required));
    setEditQOptionsText((q.options ?? []).join(", "));
  };

  const handleMoveBuilderQuestion = (idx: number, delta: number) => {
    setBuilderQuestions((prev) => {
      const targetIdx = idx + delta;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, moved);
      return copy;
    });
  };

  const handleRemoveBuilderQuestion = (qId: string) => {
    setBuilderQuestions((prev) => prev.filter((q) => q.id !== qId));
  };

  const saveInlineEditQuestion = (qId: string) => {
    setBuilderQuestions((prev) =>
      prev.map((q) =>
        q.id === qId
          ? {
              ...q,
              prompt: editQPrompt.trim() || q.prompt,
              required: editQRequired,
              options: editQOptionsText
                .split(",")
                .map((o) => o.trim())
                .filter(Boolean),
            }
          : q
      )
    );
    setEditingQuestionId(null);
  };

  const handleApplyFalkSuggestedQuestion = (suggestion?: FalkAssistantMessage["suggestedQuestion"]) => {
    if (!suggestion) return;
    setBuilderQuestions((prev) => [
      ...prev,
      {
        id: `q-falk-${Date.now()}`,
        type: suggestion.type,
        prompt: suggestion.prompt,
        required: true,
        options: suggestion.options ?? [],
        matrixRows: [],
        scaleMinLabel: newQScaleMin,
        scaleMaxLabel: newQScaleMax,
      },
    ]);
  };

  const [pendingPlatformSetup, setPendingPlatformSetup] = useState<{
    department: string;
    focusTheme: string;
    surveyTitle: string;
    conversationTopic: string;
    actionTitle: string;
  } | null>(null);

  const syncB2bOrgOperations = async (params: {
    department: string;
    conversationTopic: string;
    actionTitle: string;
  }) => {
    try {
      const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const token = sessData?.session?.access_token;
      if (!token) return;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      };
      const chosenOrgId = b2bOrgChoices[0]?.id;
      const orgBody: Record<string, unknown> = {};
      if (chosenOrgId && !chosenOrgId.includes(" ")) {
        orgBody.org_id = chosenOrgId;
      }

      const oneOnOneRes = await fetch(B2B_API_CONTRACT.oneOnOneDispatch, {
        method: "POST",
        headers,
        body: JSON.stringify({
          ...orgBody,
          title: `Samtal: ${params.conversationTopic}`.slice(0, 120),
          questions: [
            `Hur fungerar ${params.conversationTopic.toLowerCase()} i ${params.department}?`,
            "Vilket nästa steg ger tydligast effekt utan onödigt slöseri?",
          ],
        }),
      }).catch(() => null);

      const followupRes = await fetch(B2B_API_CONTRACT.followupDispatch, {
        method: "POST",
        headers,
        body: JSON.stringify({
          ...orgBody,
          title: `Uppföljning: ${params.actionTitle}`.slice(0, 120),
          questions: [
            `Vilken framdrift har åtgärden "${params.actionTitle}" i ${params.department}?`,
          ],
        }),
      }).catch(() => null);

      if (
        (oneOnOneRes && (oneOnOneRes.status === 401 || oneOnOneRes.status === 403)) ||
        (followupRes && (followupRes.status === 401 || followupRes.status === 403))
      ) {
        return;
      }

      const membersUrl = orgBody.org_id
        ? `${B2B_API_CONTRACT.members}?org_id=${encodeURIComponent(String(orgBody.org_id))}`
        : B2B_API_CONTRACT.members;
      const membersRes = await fetch(membersUrl, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      }).catch(() => null);

      if (membersRes && membersRes.ok) {
        const mJson = await membersRes.json().catch(() => null);
        const rawList = Array.isArray(mJson?.members) ? mJson.members : [];
        if (rawList.length > 0) {
          const mapped: OrgMemberRoleItem[] = rawList.slice(0, 30).map((item: Record<string, unknown>, i: number) => {
            const rawRole = String(item?.role || "").toLowerCase();
            const role: OrgRole =
              rawRole.includes("admin") || rawRole.includes("hr") ? "Admin" : "Medarbetare";
            const rawDept = String(item?.department || params.department || "Organisation");
            const dept = (["Ledning", "HR", "Försäljning", "Produkt & Tech", "Leverans"].includes(rawDept)
              ? rawDept
              : "Leverans") as OrgMemberRoleItem["department"];
            return {
              id: String(item?.id || `srv-mem-${i}`),
              name: `Medlem ${i + 1}`,
              email: `medlem-${i + 1}@organisation.se`,
              role,
              department: dept,
              status: String(item?.status || "active") === "active" ? "Aktiv" : "Inbjuden",
              lastActive: String(item?.status || "active") === "active" ? "Synkad" : "Väntar",
            };
          });
          setMembers(mapped);
        }
      }
    } catch {}
  };

  const handleFalkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = falkInput.trim();
    if (!raw) return;

    const userMsg: FalkAssistantMessage = {
      id: `msg-u-${Date.now()}`,
      role: "user",
      text: raw,
    };
    setFalkInput("");

    const isYes = /^(ja|jaa|yes|kör|gör det|utför|bekräfta|ok|okej|absolut|gärna)\b/i.test(raw);

    if (pendingPlatformSetup && isYes) {
      const plan = pendingPlatformSetup;
      setPendingPlatformSetup(null);

      try {
        const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
        const token = sessData?.session?.access_token;
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (token) headers.Authorization = `Bearer ${token}`;

        const isSafety =
          plan.focusTheme.toLowerCase().includes("trygg") ||
          plan.focusTheme.toLowerCase().includes("arbetsmilj");
        const endpoint = isSafety
          ? B2B_API_CONTRACT.safetySurveyDispatch
          : B2B_API_CONTRACT.pulseDispatch;
        const chosenOrgId = b2bOrgChoices[0]?.id;
        const payload: Record<string, unknown> = {
          title: plan.surveyTitle,
          questions: [
            `Hur upplever ni ${plan.focusTheme.toLowerCase()} i ${plan.department} (skala 1-10)?`,
            `Vilken konkret åtgärd minskar friktion eller slöseri i ${plan.department}?`,
          ],
        };
        if (chosenOrgId && !chosenOrgId.includes(" ")) {
          payload.org_id = chosenOrgId;
        }

        await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        }).catch(() => null);
      } catch {}

      setConversations((prev) => [
        {
          id: `conv-${Date.now()}`,
          type: "Pulssamtal",
          topic: plan.conversationTopic,
          department: plan.department,
          participantRole: "Medarbetare & chef",
          facilitator: "FALK & ansvarig chef",
          dateLabel: "Nästa vecka",
          status: "Planerat",
          prepChecklist: ["Bekräfta gruppunderlag", "Sätt gemensam agenda"],
          summary: `Automatiskt uppsatt av FALK för ${plan.department} (${plan.focusTheme}).`,
        },
        ...prev,
      ]);

      void syncB2bOrgOperations({
        department: plan.department,
        conversationTopic: plan.conversationTopic,
        actionTitle: plan.actionTitle,
      });

      setActions((prev) => [
        {
          id: `act-${Date.now()}`,
          title: plan.actionTitle,
          department: plan.department,
          sourceArea: "FALK-optimering",
          owner: "Avdelningsansvarig",
          dueDate: "2027-03-15",
          progress: 0,
          expectedLift: "+0,3 i berört index",
          status: "Planerad",
          checkInNote: "Skapad automatiskt av FALK efter bekräftelse.",
        },
        ...prev,
      ]);

      const doneMsg: FalkAssistantMessage = {
        id: `msg-f-${Date.now() + 1}`,
        role: "falk",
        text: `Klart! Jag har utfört inställningarna för ${plan.department} (fokus: ${plan.focusTheme}):\n• Förberett enkätkonfiguration: "${plan.surveyTitle}"\n• Skapat planerat samtal: "${plan.conversationTopic}"\n• Lagt till uppföljningsåtgärd: "${plan.actionTitle}"\nDu slipper klicka runt—allt är nu upplagt i flödet.`,
      };
      setFalkMessages((prev) => [...prev, userMsg, doneMsg]);
      return;
    }

    const lower = raw.toLowerCase();
    const wantsOptimization =
      lower.includes("optimera") ||
      lower.includes("ställa in") ||
      lower.includes("ställ in") ||
      lower.includes("organisation") ||
      lower.includes("verksamhet") ||
      lower.includes("avdelning");

    if (wantsOptimization) {
      const deptMatch = raw.match(/avdelning(?:en)?\s+([a-zåäöA-ZÅÄÖ0-9 &\-\/]+)/i);
      const department = deptMatch ? deptMatch[1].trim() : "hela verksamheten / vald avdelning";
      const focusTheme =
        lower.includes("ledarskap")
          ? "Ledarskap & tydlighet"
          : lower.includes("arbetsmiljö") || lower.includes("återhämtning") || lower.includes("trygg")
          ? "Trygghet, arbetsmiljö & återhämtning"
          : "Arbetsmiljö, kommunikation & återhämtning";

      const plan = {
        department,
        focusTheme,
        surveyTitle: `Startenkät – ${department} (${focusTheme})`,
        conversationTopic: `Uppstartssamtal: ${focusTheme}`,
        actionTitle: `Följ upp ${focusTheme.toLowerCase()} i ${department}`,
      };
      setPendingPlatformSetup(plan);

      const proposalMsg: FalkAssistantMessage = {
        id: `msg-f-${Date.now() + 1}`,
        role: "falk",
        text: `Jag kan ställa in plattformen åt er direkt. Här är mitt förslag för ${department}:\n1. Enkätupplägg: "${plan.surveyTitle}" med fokus på ${plan.focusTheme} .\n2. Samtal: Lägga upp "${plan.conversationTopic}" under Samtal.\n3. Uppföljning: Skapa åtgärden "${plan.actionTitle}" under Åtgärder & uppföljning.\n\nSvara "Ja" så utför jag alla dessa inställningar åt dig.`,
        suggestedQuestion: {
          type: "skala",
          prompt: "Hur upplever du arbetsbelastning och återhämtning i din grupp just nu?",
        },
      };
      setFalkMessages((prev) => [...prev, userMsg, proposalMsg]);
      return;
    }

    const replyMsg: FalkAssistantMessage = {
      id: `msg-f-${Date.now() + 1}`,
      role: "falk",
      text: "Jag har tagit fram ett förslag på kollektiv fråga utifrån ditt tema.",
      suggestedQuestion: {
        type: "skala",
        prompt: "Hur upplever du arbetsbelastning och återhämtning i din grupp just nu?",
      },
    };
    setFalkMessages((prev) => [...prev, userMsg, replyMsg]);
  };

  const handleOpenModerator = (dept: string) => {
    setModeratorDept(dept);
    setModeratorOpen(true);
  };

  const handleAddModeratorPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!moderatorPromptInput.trim()) return;
    setModeratorNotes((prev) => [...prev, moderatorPromptInput.trim()]);
    setModeratorPromptInput("");
  };

  const handleAdvanceConversationStatus = (convId: string) => {
    const order: B2BConversation["status"][] = ["Planerat", "Pågår", "Genomfört"];
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== convId) return c;
        const nextIdx = (order.indexOf(c.status) + 1) % order.length;
        return { ...c, status: order[nextIdx] };
      })
    );
  };

  const handleCreateConversation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!convTopic.trim()) return;
    const created: B2BConversation = {
      id: `conv-${Date.now()}`,
      type: activeConvType,
      topic: convTopic.trim(),
      department: convDept,
      participantRole: convParticipantRole || "Medarbetare & chef",
      facilitator: convFacilitator || "Facilitator",
      dateLabel: convDateLabel || "Kommande tillfälle",
      status: "Planerat",
      prepChecklist: ["Sätt gemensam ram", "Bekräfta gruppunderlag"],
      summary: convSummary.trim() || "Planerat kollektivt samtal.",
    };
    setConversations((prev) => [created, ...prev]);
    setConvTopic("");
    setConvSummary("");
  };

  const handleAddActionItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newActionTitle.trim()) return;
    const item: B2BActionItem = {
      id: `act-${Date.now()}`,
      title: newActionTitle.trim(),
      department: newActionDept,
      sourceArea: "Resultat & analys",
      owner: newActionOwner || "Ansvarig",
      dueDate: newActionDueDate || "2027-03-01",
      progress: 0,
      expectedLift: newActionLift || "+0,3 i berört index",
      status: "Planerad",
      checkInNote: "Ny åtgärd registrerad.",
    };
    setActions((prev) => [item, ...prev]);
    setNewActionTitle("");
  };

  const isOrgAdmin = currentUserRole === "Admin";

  const handleCreateInviteCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOrgAdmin) {
      setStatusBanner("Endast org_admin kan skapa promocodes för premium och organisationsmedlemskap.");
      return;
    }
    const generated: InviteCodeItem = {
      id: `inv-${Date.now()}`,
      code: `PROMO-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
      department: inviteDept,
      role: inviteRole,
      createdAt: "Idag",
      expiresLabel: inviteExpiresLabel || "2027-06-30",
      usesCount: 0,
      maxUses: Math.max(1, Number(inviteMaxUses) || 10),
      active: true,
    };
    setInviteCodes((prev) => [generated, ...prev]);
    setStatusBanner(`Promocode ${generated.code} skapad för ${orgName || "organisationen"} (premium + medlemskap).`);
  };

  const handleRedeemInviteCode = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = redeemCodeInput.trim().toUpperCase();
    if (!clean) return;
    const matched = inviteCodes.find(
      (inv) => inv.code.toUpperCase() === clean && inv.active && inv.usesCount < inv.maxUses
    );
    if (!matched) {
      setStatusBanner("Koden är ogiltig, inaktiv eller har nått max antal platser.");
      return;
    }
    const nextUses = matched.usesCount + 1;
    setInviteCodes((prev) =>
      prev.map((inv) =>
        inv.id === matched.id
          ? { ...inv, usesCount: nextUses, active: nextUses < inv.maxUses }
          : inv
      )
    );
    const ownerOrg = orgName.trim() || "Aktiv organisation";
    const memberEmail =
      supabaseAuth.email || `medarbetare+${Date.now().toString().slice(-4)}@organisation.se`;
    const memberName = memberEmail.split("@")[0] || "Ny medarbetare";
    setMembers((prev) => [
      {
        id: `mem-${Date.now()}`,
        name: memberName,
        email: memberEmail,
        department: matched.department,
        role: matched.role,
        status: "Aktiv (Premium)",
        lastActive: "Nyss",
      },
      ...prev,
    ]);
    setOrgName(ownerOrg);
    setSupabaseAuth((prev) => ({
      ...prev,
      hasActiveSeat: true,
      orgMemberFound: true,
    }));
    setRedeemCodeInput("");
    setStatusBanner(`Kod ${matched.code} inlöst: premium aktiverat och medlemskap tilldelat i ${ownerOrg}.`);
  };

  const handleToggleInviteCodeActive = (invId: string) => {
    setInviteCodes((prev) =>
      prev.map((inv) => (inv.id === invId ? { ...inv, active: !inv.active } : inv))
    );
  };

  const handleChangeMemberRole = (memberId: string, nextRole: OrgRole) => {
    setMembers((prev) =>
      prev.map((m) => (m.id === memberId ? { ...m, role: nextRole } : m))
    );
  };

  if (!Boolean(supabaseAuth.userId && supabaseAuth.orgMemberFound && supabaseAuth.hasActiveSeat)) {
    const authReason = !supabaseAuth.userId
      ? "Logga in med ditt B2B-konto för att fortsätta till B2B-portalen."
      : !supabaseAuth.orgMemberFound && !supabaseAuth.hasActiveSeat
        ? "Kontot saknar både aktivt premium-konto och koppling till en organisation för B2B."
        : !supabaseAuth.orgMemberFound
          ? "Du har ett premium-konto, men är inte kopplad till en organisation. Organisationskoppling krävs för B2B."
          : "Giltigt premium-konto samt organisationskoppling krävs för att komma in på B2B.";

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#E8DCC4] px-4 py-10 text-[#1D241C]">
        <div className="w-full max-w-md rounded-2xl bg-[#FAF7F0] border border-[#DFD5C3] p-6 sm:p-7 shadow-lg space-y-5">
          <div className="space-y-1.5">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#5A6756]">
              B2B-portal · Åtkomstkontroll
            </p>
            <h1 className="text-xl font-semibold text-[#1D241C]">
              Logga in på B2B
            </h1>
            <p className="text-xs text-[#4C5649] leading-relaxed">
              {authReason}
            </p>
            {supabaseAuth.userId && (
              <div className="rounded-xl bg-[#F3EDE0] border border-[#DFD5C3] px-3 py-2 text-[11px] text-[#3A4437] space-y-0.5">
                <div><strong>Konto:</strong> {supabaseAuth.email || supabaseAuth.userId}</div>
                <div><strong>Org-medlemskap (orgMemberFound):</strong> {supabaseAuth.orgMemberFound ? "Ja" : "Nej"}</div>
                <div><strong>Aktivt säte/premium (hasActiveSeat):</strong> {supabaseAuth.hasActiveSeat ? "Ja" : "Nej"}</div>
              </div>
            )}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setB2bLoginError(null);
              if (!b2bLoginEmail.trim() || !b2bLoginPassword) {
                setB2bLoginError("Ange både e-postadress och lösenord.");
                return;
              }
              setB2bLoginLoading(true);
              try {
                const { error } = await supabase.auth.signInWithPassword({
                  email: b2bLoginEmail.trim(),
                  password: b2bLoginPassword,
                });
                if (error) {
                  setB2bLoginError(error.message || "Kunde inte logga in på B2B.");
                } else {
                  setB2bLoginPassword("");
                  setB2bAuthRefreshKey((k) => k + 1);
                }
              } catch {
                setB2bLoginError("Nätverksfel vid inloggning på B2B.");
              } finally {
                setB2bLoginLoading(false);
              }
            }}
            className="space-y-3.5"
          >
            <div>
              <label className="block text-xs font-medium text-[#2A3328] mb-1">
                E-post
              </label>
              <input
                type="email"
                autoComplete="email"
                value={b2bLoginEmail}
                onChange={(e) => setB2bLoginEmail(e.target.value)}
                placeholder="namn@foretag.se"
                className="w-full rounded-xl border border-[#D8CEBA] bg-white px-3.5 py-2 text-xs text-[#1D241C] focus:outline-none focus:ring-2 focus:ring-[#495E45]/30"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#2A3328] mb-1">
                Lösenord
              </label>
              <input
                type="password"
                autoComplete="current-password"
                value={b2bLoginPassword}
                onChange={(e) => setB2bLoginPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-[#D8CEBA] bg-white px-3.5 py-2 text-xs text-[#1D241C] focus:outline-none focus:ring-2 focus:ring-[#495E45]/30"
              />
            </div>
            {b2bLoginError && (
              <p className="text-xs text-[#9E2A2B]">{b2bLoginError}</p>
            )}
            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="submit"
                disabled={b2bLoginLoading}
                className="w-full rounded-xl bg-[#495E45] hover:bg-[#3B4E38] disabled:opacity-60 text-white px-4 py-2.5 text-xs font-medium transition"
              >
                {b2bLoginLoading ? "Loggar in..." : "Logga in på B2B"}
              </button>
            </div>
          </form>

          {supabaseAuth.userId && (
            <div className="pt-3 border-t border-[#E6DEC8] flex items-center justify-between gap-2 text-[11px] text-[#535E50]">
              <span className="truncate">Inloggad som {supabaseAuth.email || supabaseAuth.userId}</span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await supabase.auth.signOut();
                  } catch {
                    // Ignorera signOut-fel
                  }
                  setSupabaseAuth({
                    userId: null,
                    email: null,
                    hasActiveSeat: false,
                    orgMemberFound: false,
                    syncStatus: "Initierar",
                  });
                }}
                className="underline font-medium text-[#2A3328] shrink-0"
              >
                Logga ut
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#E8DCC4] text-[#1D241C]">
      {/* Vänster sidopanel i mörk olivgrön ton */}
      <aside className="w-full lg:fixed lg:inset-y-0 lg:left-0 lg:w-[238px] lg:overflow-y-auto z-20 shrink-0 bg-gradient-to-b from-[#42523D] via-[#3B4A37] to-[#2F3C2C] text-[#F2EFE7] flex flex-col justify-between shadow-[4px_0_24px_-12px_rgba(24,32,22,0.35)]">
        <div className="p-5 relative z-10">
          <button
            type="button"
            onClick={() => setActiveNav("oversikt")}
            className="text-left focus:outline-none group"
          >
            <FalkCompassLogo />
          </button>

          <nav aria-label="Huvudmeny B2B" className="mt-7 space-y-1">
            {primaryMenuItems.map((item) => {
              const isActive = activeNav === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveNav(item.key)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13.5px] transition text-left ${
                    isActive
                      ? "bg-gradient-to-r from-[#65765E] to-[#586852] text-white font-medium shadow-[0_2px_8px_rgba(18,24,16,0.28)] ring-1 ring-inset ring-white/15"
                      : "text-[#DCE2D6] hover:bg-[#495944]/85 hover:text-white"
                  }`}
                >
                  <MenuIcon name={item.key} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-5 pt-2 relative z-10 border-t border-white/10">
          <button
            type="button"
            onClick={() => setActiveNav("hjalp-support")}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13.5px] transition text-left ${
              activeNav === "hjalp-support"
                ? "bg-[#5E6D58] text-white font-medium"
                : "text-[#DCE2D6] hover:bg-[#495944] hover:text-white"
            }`}
          >
            <MenuIcon name="hjalp-support" />
            <span>Hjälp &amp; support</span>
          </button>
        </div>

        <svg
          viewBox="0 0 240 150"
          className="pointer-events-none select-none absolute bottom-0 left-0 w-full h-32 opacity-20"
          aria-hidden="true"
        >
          <path
            d="M-10 155 C25 105, 60 72, 105 38 C75 80, 55 112, 42 155 Z"
            fill="#1E281C"
          />
          <path
            d="M15 155 C45 118, 95 90, 150 74 C105 102, 75 124, 55 155 Z"
            fill="#1E281C"
          />
        </svg>
      </aside>

      {/* Huvudyta */}
      <main className="flex-1 min-w-0 lg:pl-[270px] bg-[#E8DCC4] px-5 sm:px-8 py-6">
        {!supabaseAuth.userId && (
          <div className="mb-3 rounded-xl bg-[#FBEAE3] border border-[#E5B8A5] px-4 py-2.5 text-xs text-[#7E3416] flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Inloggning krävs:</strong> Logga in direkt på B2B med ditt konto kopplat till organisationen för att hantera B2B.
            </span>
            <button
              type="button"
              onClick={() => {
                setB2bLoginError(null);
                setB2bLoginOpen((prev) => !prev);
              }}
              className="underline font-semibold cursor-pointer"
            >
              {b2bLoginOpen ? "Stäng inloggning" : "Logga in på B2B"}
            </button>
          </div>
        )}
        {!supabaseAuth.userId && b2bLoginOpen && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setB2bLoginError(null);
              if (!b2bLoginEmail.trim() || !b2bLoginPassword) {
                setB2bLoginError("Ange både e-postadress och lösenord.");
                return;
              }
              setB2bLoginLoading(true);
              try {
                const { error } = await supabase.auth.signInWithPassword({
                  email: b2bLoginEmail.trim(),
                  password: b2bLoginPassword,
                });
                if (error) {
                  setB2bLoginError(error.message || "Kunde inte logga in på B2B.");
                } else {
                  setB2bLoginPassword("");
                  setB2bLoginOpen(false);
                }
              } catch {
                setB2bLoginError("Nätverksfel vid inloggning på B2B.");
              } finally {
                setB2bLoginLoading(false);
              }
            }}
            className="mb-4 rounded-2xl bg-[#FAF7F0] border border-[#DFD5C3] p-4 shadow-sm"
          >
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[200px]">
                <label className="block text-[11px] font-medium text-[#3A4437] mb-1">
                  E-post (B2B)
                </label>
                <input
                  type="email"
                  autoComplete="email"
                  value={b2bLoginEmail}
                  onChange={(e) => setB2bLoginEmail(e.target.value)}
                  placeholder="namn@foretag.se"
                  className="w-full rounded-xl border border-[#D8CEBA] bg-white px-3 py-2 text-xs text-[#1D241C] focus:outline-none focus:ring-2 focus:ring-[#495E45]/30"
                />
              </div>
              <div className="flex-1 min-w-[200px]">
                <label className="block text-[11px] font-medium text-[#3A4437] mb-1">
                  Lösenord
                </label>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={b2bLoginPassword}
                  onChange={(e) => setB2bLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-[#D8CEBA] bg-white px-3 py-2 text-xs text-[#1D241C] focus:outline-none focus:ring-2 focus:ring-[#495E45]/30"
                />
              </div>
              <button
                type="submit"
                disabled={b2bLoginLoading}
                className="rounded-xl bg-[#495E45] hover:bg-[#3B4E38] disabled:opacity-60 text-white px-4 py-2 text-xs font-medium transition"
              >
                {b2bLoginLoading ? "Loggar in..." : "Logga in"}
              </button>
            </div>
            {b2bLoginError && (
              <p className="mt-2 text-xs text-[#9E2A2B]">{b2bLoginError}</p>
            )}
          </form>
        )}
        {supabaseAuth.userId && isDepartmentScopedRole(currentUserRole) && (
          <div className="mb-3 rounded-xl bg-[#EFE6D5] border border-[#D8CCB4] px-4 py-2.5 text-xs text-[#3A4437]">
            <strong>Avdelningsläge ({currentUserRole}):</strong> Du arbetar avgränsat mot din avdelning och kan inte bjuda in till chef eller organisationsadmin.
          </div>
        )}
        <header className="flex items-center justify-between gap-4 pb-2">
          <div className="flex flex-wrap items-center gap-2">
            {statusBanner && (
              <div className="inline-flex items-center gap-2 rounded-full bg-[#3B4A37] text-[#F5F1E8] px-3.5 py-1 text-xs font-medium shadow-sm">
                <span>{statusBanner}</span>
              </div>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F5EFE3] border border-[#D8CEBA] px-3 py-1 text-[11px] text-[#3F4A3C]">
              <span>{supabaseAuth.syncStatus}</span>
              {supabaseAuth.hasActiveSeat && (
                <span className="font-semibold text-[#2E432A]">
                  · B2B-säte aktivt
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center gap-3 relative">
            <button
              type="button"
              onClick={() => {
                setNotificationsOpen((o) => !o);
                setProfileMenuOpen(false);
              }}
              aria-label="Notiser"
              className="relative h-9 w-9 rounded-full bg-[#F5EFE3] hover:bg-[#EAE1CE] border border-[#D8CEBA] shadow-[0_2px_6px_rgba(35,42,32,0.06)] flex items-center justify-center text-[#283126] transition"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                className="h-4 w-4"
              >
                <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
              <span className="absolute top-1.5 right-2 h-2 w-2 rounded-full bg-[#C46B43]" />
            </button>

            <span className="h-5 w-px bg-[#D7CCB7]" />

            {canAccessDemoMode && (
              <button
                type="button"
                role="switch"
                aria-checked={isDemoMode}
                aria-label="Växla demoläge"
                onClick={() => setIsDemoMode((prev) => !prev)}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition shadow-2xs ${
                  isDemoMode
                    ? "border-[#3B4E38] bg-[#495E45] text-white"
                    : "border-[#D8CEBA] bg-[#F5EFE3] hover:bg-[#EAE1CE] text-[#1D241C]"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full transition ${
                    isDemoMode ? "bg-[#CFE3C7]" : "bg-[#8A9485]"
                  }`}
                />
                <span>{isDemoMode ? "Demoläge: På" : "Demo"}</span>
              </button>
            )}
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen((o) => !o);
                  setNotificationsOpen(false);
                }}
              className="inline-flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2.5 hover:bg-[#EAE1D0]/80 transition"
            >
              {(() => {
                const displayLabel = supabaseAuth.email
                  ? supabaseAuth.email.split("@")[0]
                  : supabaseAuth.userId
                    ? "Konto"
                    : "Ej inloggad";
                const initials = displayLabel
                  .split(/[._\s-]+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((part) => part[0]?.toUpperCase() || "")
                  .join("") || "–";
                return (
                  <>
                    <span className="h-8 w-8 rounded-full bg-gradient-to-b from-[#495A45] to-[#344231] text-[#F5F1E8] text-xs font-semibold flex items-center justify-center shadow-xs">
                      {initials}
                    </span>
                    <span className="text-sm font-medium text-[#1D241C]">
                      {displayLabel}
                    </span>
                  </>
                );
              })()}
              <svg
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                className="h-4 w-4 text-[#4B5648]"
              >
                <path d="M5 7.5l5 5 5-5" />
              </svg>
            </button>

            {notificationsOpen && (
              <div className="absolute right-28 top-11 z-30 w-72 rounded-2xl bg-[#FAF7F0] border border-[#DFD5C3] shadow-xl p-4 space-y-2.5 text-xs">
                <div className="font-semibold text-[#1D241C]">Senaste notiser</div>
                <p className="text-[#4E594B]">
                  {surveys[0]
                    ? `${surveys[0].title} har ${surveys[0].responseRate}% svarsfrekvens.`
                    : "Inga registrerade enkäter eller notiser ännu."}
                </p>
                <p className="text-[#4E594B]">
                  Status: <strong>{supabaseAuth.syncStatus}</strong>
                  {supabaseAuth.orgMemberFound ? ` · Roll: ${currentUserRole}` : ""}
                </p>
              </div>
            )}

            {profileMenuOpen && (
              <div className="absolute right-0 top-11 z-30 w-64 rounded-2xl bg-[#FAF7F0] border border-[#DFD5C3] shadow-xl p-2 text-xs space-y-1">
                <div className="px-3 py-1.5 text-[#5D685A] border-b border-[#EAE2D3]">
                  {supabaseAuth.email ? (
                    <>
                      Inloggad som <strong>{supabaseAuth.email}</strong>
                      {orgName ? ` · ${orgName}` : ""}
                    </>
                  ) : (
                    <>Inte inloggad i Supabase</>
                  )}
                </div>
                {b2bOrgChoices.length > 0 && (
                  <div className="py-1.5 border-b border-[#EAE2D3] space-y-1">
                    <div className="px-3 text-[10px] font-semibold uppercase tracking-wider text-[#6C7768]">
                      {b2bOrgChoices.length > 1
                        ? `Välj organisation (${b2bOrgChoices.length})`
                        : "Aktiv organisation"}
                    </div>
                    {b2bOrgChoices.map((orgItem) => {
                      const isCurrentOrg = orgName === orgItem.name;
                      return (
                        <button
                          key={`${orgItem.id}-${orgItem.name}`}
                          type="button"
                          onClick={() => {
                            setOrgName(orgItem.name);
                            setCurrentUserRole(orgItem.role);
                            setProfileMenuOpen(false);
                            setStatusBanner(`Aktiv organisation ändrad till ${orgItem.name} (${orgItem.role}).`);
                          }}
                          className={`w-full text-left px-3 py-1.5 rounded-lg flex items-center justify-between gap-2 transition ${
                            isCurrentOrg
                              ? "bg-[#E6EFE3] text-[#1F331E] font-semibold"
                              : "hover:bg-[#EFE8DA] text-[#1D241C]"
                          }`}
                        >
                          <span className="truncate">{orgItem.name}</span>
                          <span className="text-[10px] text-[#5D685A] shrink-0">{orgItem.role}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveNav("organisation");
                    setProfileMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#EFE8DA] text-[#1D241C]"
                >
                  Organisation &amp; roller
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveNav("installningar");
                    setProfileMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#EFE8DA] text-[#1D241C]"
                >
                  Portalinställningar &amp; logg
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setProfileMenuOpen(false);
                    try {
                      await supabase.auth.signOut();
                    } catch {
                      // Ignorera signOut-fel och rensa lokal state
                    }
                    try {
                      window.localStorage.removeItem(STORAGE_KEY);
                    } catch {
                      // Ignorera lagringsfel
                    }
                    setOrgName("");
                    setSurveys([]);
                    setConversations([]);
                    setActions([]);
                    setInviteCodes([]);
                    setMembers([]);
                    setAuditLogs([]);
                    setSupabaseAuth({
                      userId: null,
                      email: null,
                      hasActiveSeat: false,
                      orgMemberFound: false,
                      syncStatus: "Initierar",
                    });
                    setB2bLoginOpen(true);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#FBEAE3] text-[#8A2E12] font-medium border-t border-[#EAE2D3] mt-1 pt-2"
                >
                  Logga ut
                </button>
              </div>
            )}
          </div>
        </header>

        <div className="mt-2 flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="mt-1 font-serif text-2xl sm:text-[32px] leading-[1.18] font-normal text-[#1B221A] max-w-2xl">
              Insikter som skapar tryggare människor och starkare arbetsmiljöer.
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleExportReport}
              className="inline-flex items-center gap-2 rounded-xl border border-[#C9BEA8] bg-gradient-to-b from-[#FFFDF9] to-[#F5EFE2] hover:from-[#F9F3E7] hover:to-[#EFE6D5] px-4 py-2.5 text-sm font-medium text-[#222B21] shadow-[0_2px_8px_rgba(35,42,32,0.06)] transition"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                className="h-4 w-4"
              >
                <path d="M12 3v12m0 0l-4-4m4 4l4-4" />
                <path d="M5 20h14" />
              </svg>
              <span>Exportera rapport</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveNav("skapa-enkat")}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-b from-[#465742] to-[#354332] hover:from-[#3D4C39] hover:to-[#2C382A] text-white px-4 py-2.5 text-sm font-medium shadow-[0_4px_12px_rgba(35,46,32,0.22)] ring-1 ring-inset ring-white/15 transition"
            >
              <span className="text-base leading-none">+</span>
              <span>Skapa ny enkät</span>
            </button>
          </div>
        </div>

        {/* VY 1: ÖVERSIKT */}
        {activeNav === "oversikt" && (
          <div className="mt-6 space-y-5">
            <section
              aria-label="Nyckeltal"
              className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
            >
              <button
                type="button"
                onClick={() => setActiveNav("enkater")}
                className="text-left rounded-2xl bg-gradient-to-br from-[#F5EDE0] via-[#F0E6D3] to-[#E6D9C2] hover:brightness-[0.99] border border-[#DECFA8] ring-1 ring-inset ring-white/65 shadow-[0_6px_18px_-6px_rgba(68,56,38,0.14),0_2px_5px_-2px_rgba(68,56,38,0.08)] px-5 py-4 transition flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="h-11 w-11 rounded-full bg-gradient-to-b from-[#EFE4CF] to-[#E1D2B7] text-[#9E8868] shadow-[inset_0_1px_1px_rgba(255,255,255,0.75),0_2px_4px_rgba(68,56,38,0.08)] flex items-center justify-center shrink-0">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.35"
                      className="h-5 w-5"
                    >
                      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                      <circle cx="9" cy="7" r="3.5" />
                      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-[#5B5446] truncate">
                      Aktiva enkäter
                    </div>
                    <div className="mt-1.5 text-[32px] font-semibold leading-none tracking-[-0.02em] text-[#1E241C]">
                      {activeSurveysCount}
                    </div>
                  </div>
                </div>
                <span className="h-6 w-6 rounded-full bg-white/45 border border-[#B9AA8F] text-[#5B5446] flex items-center justify-center text-xs shrink-0 shadow-2xs">
                  ›
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveNav("resultat-analys")}
                className="text-left rounded-2xl bg-gradient-to-br from-[#D1DBC8] via-[#C6D1BC] to-[#B7C4AC] hover:brightness-[0.99] border border-[#AFC0A2] ring-1 ring-inset ring-white/55 shadow-[0_6px_18px_-6px_rgba(45,62,40,0.16),0_2px_5px_-2px_rgba(45,62,40,0.08)] px-5 py-4 transition flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="h-11 w-11 rounded-full bg-gradient-to-b from-[#C6D2BC] to-[#B2C1A4] text-[#4B6047] shadow-[inset_0_1px_1px_rgba(255,255,255,0.65),0_2px_4px_rgba(45,62,40,0.1)] flex items-center justify-center shrink-0">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.35"
                      className="h-5 w-5"
                    >
                      <path d="M21 12a8 8 0 0 1-8 8H7l-4 2 1.5-4.5A8 8 0 1 1 21 12Z" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-[#354432] truncate">
                      Svarsfrekvens
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2 leading-none">
                      <span className="text-[32px] font-semibold tracking-[-0.02em] text-[#1A2418]">
                        {overallResponseRate}%
                      </span>
                      {overallResponseRate > 0 && (
                        <span className="text-[11px] font-medium text-[#4D6149] translate-y-1">
                          +4 %-enheter
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <span className="h-6 w-6 rounded-full bg-white/40 border border-[#7D8E75] text-[#2F3D2C] flex items-center justify-center text-xs shrink-0 shadow-2xs">
                  ›
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveNav("resultat-analys")}
                className="text-left rounded-2xl bg-gradient-to-br from-[#CF855E] via-[#C37750] to-[#B0643F] hover:brightness-[1.02] border border-[#A85B36] ring-1 ring-inset ring-white/25 text-white shadow-[0_8px_20px_-6px_rgba(146,68,32,0.34),0_2px_6px_-2px_rgba(146,68,32,0.16)] px-5 py-4 transition flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="h-11 w-11 rounded-full bg-gradient-to-b from-[#DC9875] to-[#C87D57] text-white/95 shadow-[inset_0_1px_1px_rgba(255,255,255,0.35),0_2px_6px_rgba(92,38,14,0.22)] flex items-center justify-center shrink-0">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.35"
                      className="h-5 w-5"
                    >
                      <path d="M12 3l7 3v6c0 5-3.2 8-7 9-3.8-1-7-4-7-9V6l7-3Z" />
                      <path d="M9.5 12l1.8 1.8 3.4-3.6" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-white/90 truncate">
                      Trygghetsindex
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-1.5 leading-none">
                      <span className="text-[32px] font-semibold tracking-[-0.02em]">
                        {dynamicSafetyIndex.toFixed(1).replace(".", ",")}
                      </span>
                      <span className="text-xs font-normal text-white/75">
                        /10
                      </span>
                      {dynamicSafetyIndex > 0 && (
                        <span className="text-[11px] font-normal text-white/85 translate-y-1 ml-1">
                          +0,6
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <span className="h-6 w-6 rounded-full bg-white/12 border border-white/55 text-white flex items-center justify-center text-xs shrink-0">
                  ›
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveNav("atgarder-uppfoljning")}
                className="text-left rounded-2xl bg-gradient-to-br from-[#475843] via-[#3C4B38] to-[#2E3B2B] hover:brightness-[1.03] border border-[#293527] ring-1 ring-inset ring-white/15 text-white shadow-[0_8px_20px_-6px_rgba(25,35,23,0.38),0_2px_6px_-2px_rgba(25,35,23,0.18)] px-5 py-4 transition flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="h-11 w-11 rounded-full bg-gradient-to-b from-[#596B54] to-[#465642] text-[#DCE6D6] shadow-[inset_0_1px_1px_rgba(255,255,255,0.22),0_2px_6px_rgba(15,22,14,0.28)] flex items-center justify-center shrink-0">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.35"
                      className="h-5 w-5"
                    >
                      <path d="M6 18C6 10 12 5 19 5c0 7-4 13-13 13Z" />
                      <path d="M6 18l6-6" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-[#DCE3D8] truncate">
                      Arbetsmiljöstatus
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2 leading-none">
                      <span className="text-[32px] font-semibold tracking-[-0.02em]">
                        {dynamicWorkEnvLabel}
                      </span>
                      <span className="text-[11px] text-[#C7D1C2] translate-y-0.5">
                        ({dynamicWorkEnvScore} / 100)
                      </span>
                    </div>
                  </div>
                </div>
                <span className="h-6 w-6 rounded-full bg-white/12 border border-white/40 text-white flex items-center justify-center text-xs shrink-0">
                  ›
                </span>
              </button>
            </section>

            {/* Mellanrad: Linjediagram + Svarsfrekvens per enkät */}
            <section className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <div className="xl:col-span-7 rounded-2xl bg-gradient-to-b from-[#FCF9F2] to-[#F7F2E7] border border-[#E2D7C3] ring-1 ring-inset ring-white/70 shadow-[0_8px_22px_-10px_rgba(52,58,48,0.14)] p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-serif text-lg font-medium text-[#1D241C]">
                      Utveckling över tid
                    </h2>
                    <p className="text-xs text-[#6B7467]">
                      Trygghet och arbetsmiljö (index 0–10)
                    </p>
                  </div>
                  <select
                    aria-label="Välj tidsperiod"
                    value={periodKey}
                    onChange={(e) =>
                      setPeriodKey(e.target.value as "12m" | "6m" | "3m")
                    }
                    className="rounded-lg border border-[#D8CEBA] bg-gradient-to-b from-white to-[#FAF6EE] px-3 py-1.5 text-xs font-medium text-[#222B21] shadow-2xs focus:outline-none"
                  >
                    <option value="12m">Senaste 12 månaderna</option>
                    <option value="6m">Senaste 6 månaderna</option>
                    <option value="3m">Senaste 3 månaderna</option>
                  </select>
                </div>

                <div className="mt-3 overflow-x-auto">
                  <svg
                    viewBox={`0 0 ${chartW} ${chartH}`}
                    className="w-full h-44 min-w-[420px]"
                    role="img"
                    aria-label="Utveckling över tid för trygghetsindex och arbetsmiljöindex"
                  >
                    <defs>
                      <linearGradient
                        id="falkSafetyGrad"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="0%"
                          stopColor="#465742"
                          stopOpacity="0.06"
                        />
                        <stop
                          offset="100%"
                          stopColor="#465742"
                          stopOpacity="0.0"
                        />
                      </linearGradient>
                      <linearGradient
                        id="falkWorkGrad"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="0%"
                          stopColor="#C27852"
                          stopOpacity="0.05"
                        />
                        <stop
                          offset="100%"
                          stopColor="#C27852"
                          stopOpacity="0.0"
                        />
                      </linearGradient>
                    </defs>

                    {[10, 9, 8, 7, 6].map((tick) => {
                      const y = mapY(tick);
                      return (
                        <g key={tick}>
                          <line
                            x1={padL}
                            y1={y}
                            x2={chartW - 6}
                            y2={y}
                            stroke="#ECE4D5"
                            strokeWidth="1"
                          />
                          <text
                            x={padL - 8}
                            y={y + 4}
                            textAnchor="end"
                            fontSize="10"
                            fill="#8E968A"
                          >
                            {tick},0
                          </text>
                        </g>
                      );
                    })}

                    {safetyAreaPath && (
                      <path d={safetyAreaPath} fill="url(#falkSafetyGrad)" />
                    )}
                    {workEnvAreaPath && (
                      <path d={workEnvAreaPath} fill="url(#falkWorkGrad)" />
                    )}

                    <polyline
                      fill="none"
                      stroke="#3F4E3B"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={safetyPoints}
                    />

                    <polyline
                      fill="none"
                      stroke="#C27852"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={workEnvPoints}
                    />

                    {series.months.map((m, idx) => (
                      <text
                        key={m}
                        x={mapX(idx, series.months.length)}
                        y={chartH - 6}
                        textAnchor="middle"
                        fontSize="10"
                        fill="#5A6356"
                      >
                        {m}
                      </text>
                    ))}
                  </svg>
                </div>

                <div className="mt-2 flex items-center justify-center gap-6 text-xs text-[#434D40]">
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#3F4E3B]" />
                    Trygghetsindex
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#C27852]" />
                    Arbetsmiljöindex
                  </span>
                </div>
              </div>

              <div className="xl:col-span-5 rounded-2xl bg-gradient-to-b from-[#FCF9F2] to-[#F7F2E7] border border-[#E2D7C3] ring-1 ring-inset ring-white/70 shadow-[0_8px_22px_-10px_rgba(52,58,48,0.14)] p-5 flex flex-col justify-between">
                <h2 className="font-serif text-lg font-medium text-[#1D241C]">
                  Svarsfrekvens per enkät
                </h2>

                <div className="mt-4 flex flex-col sm:flex-row items-center gap-6">
                  <div className="relative h-36 w-36 shrink-0 flex items-center justify-center">
                    <svg
                      viewBox="0 0 100 100"
                      className="h-full w-full drop-shadow-[0_3px_8px_rgba(45,58,42,0.12)]"
                    >
                      <circle
                        cx="50"
                        cy="50"
                        r="36"
                        fill="none"
                        stroke="#EFE6D4"
                        strokeWidth="18"
                      />
                      <circle
                        cx="50"
                        cy="50"
                        r="36"
                        fill="none"
                        stroke="#3E4E3A"
                        strokeWidth="18"
                        strokeDasharray={`${activeArcLength} ${circumference}`}
                        transform="rotate(-118 50 50)"
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                      <span className="text-xl font-semibold text-[#1D241C]">
                        {overallResponseRate}%
                      </span>
                      <span className="text-[11px] text-[#7A8276]">Totalt</span>
                    </div>
                  </div>

                  <div className="flex-1 w-full divide-y divide-[#ECE3D3] text-xs">
                    {surveys.slice(0, 3).map((item, idx) => {
                      const dotColor =
                        idx === 0
                          ? "bg-[#3E4E3A]"
                          : idx === 1
                          ? "bg-[#9BAE8E]"
                          : "bg-[#C27852]";
                      return (
                        <div
                          key={item.id}
                          className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                        >
                          <span className="inline-flex items-center gap-2 text-[#273025] truncate">
                            <span
                              className={`h-2.5 w-2.5 rounded-full shrink-0 ${dotColor}`}
                            />
                            <span className="truncate">{item.title}</span>
                          </span>
                          <span className="font-semibold text-[#1D241C] shrink-0">
                            {item.responseRate} %
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* Nedersta rad: Aktiva enkäter + Huvudinsikter */}
            <section className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <div className="xl:col-span-6 rounded-2xl bg-gradient-to-b from-[#FCF9F2] to-[#F7F2E7] border border-[#E2D7C3] ring-1 ring-inset ring-white/70 shadow-[0_8px_22px_-10px_rgba(52,58,48,0.14)] p-5">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-serif text-lg font-medium text-[#1D241C]">
                    Aktiva enkäter
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveNav("enkater")}
                    className="text-xs font-medium text-[#3D4C39] hover:underline inline-flex items-center gap-1"
                  >
                    <span>Visa alla</span>
                    <span aria-hidden="true">→</span>
                  </button>
                </div>

                <div className="space-y-3.5">
                  {surveys.slice(0, 3).map((s) => {
                    const barColor =
                      s.accent === "olive"
                        ? "bg-gradient-to-r from-[#4A5C46] to-[#364433]"
                        : s.accent === "sage"
                        ? "bg-gradient-to-r from-[#A8BA9B] to-[#8FA381]"
                        : "bg-gradient-to-r from-[#CF855E] to-[#B86C46]";
                    return (
                      <div
                        key={s.id}
                        className="rounded-xl bg-[#FDFBF6] border border-[#EAE0CE] shadow-[0_2px_8px_-4px_rgba(52,58,48,0.08)] px-4 py-3 flex items-center justify-between gap-3 relative"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="h-9 w-9 rounded-full bg-gradient-to-b from-[#F6ECDB] to-[#EBDDC5] text-[#8B7656] flex items-center justify-center shrink-0">
                            <SurveyRowIcon kind={s.iconKind} />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[#1D241C] truncate">
                              {s.title}
                            </div>
                            <div className="text-[11px] text-[#6D7669] truncate">
                              {s.department} · {s.periodLabel}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="w-24 sm:w-32 h-1.5 rounded-full bg-[#EAE2D3] overflow-hidden shadow-inner">
                            <div
                              className={`h-full rounded-full ${barColor}`}
                              style={{
                                width: `${Math.min(100, s.responseRate)}%`,
                              }}
                            />
                          </div>
                          <span className="text-xs font-semibold text-[#1D241C] w-10 text-right">
                            {s.responseRate} %
                          </span>
                          <button
                            type="button"
                            aria-label={`Alternativ för ${s.title}`}
                            onClick={() =>
                              setOpenMenuSurveyId((prev) =>
                                prev === s.id ? null : s.id
                              )
                            }
                            className="h-7 w-7 rounded-lg hover:bg-[#EFE8DA] flex items-center justify-center text-[#5A6457]"
                          >
                            ⋮
                          </button>
                        </div>

                        {openMenuSurveyId === s.id && (
                          <div className="absolute right-3 top-12 z-20 w-44 rounded-xl bg-white border border-[#DFD5C3] shadow-lg p-1.5 text-xs">
                            <button
                              type="button"
                              onClick={() => handleToggleSurveyStatus(s.id)}
                              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[#F3ECE0] text-[#1D241C]"
                            >
                              Växla status ({s.status})
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuSurveyId(null);
                                setActiveNav("resultat-analys");
                              }}
                              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[#F3ECE0] text-[#1D241C]"
                            >
                              Öppna resultat
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="xl:col-span-6 rounded-2xl bg-gradient-to-b from-[#FCF9F2] to-[#F7F2E7] border border-[#E2D7C3] ring-1 ring-inset ring-white/70 shadow-[0_8px_22px_-10px_rgba(52,58,48,0.14)] p-5">
                <h2 className="font-serif text-lg font-medium text-[#1D241C] mb-4">
                  Huvudinsikter
                </h2>

                <div className="divide-y divide-[#ECE3D3]">
                  <div className="py-3 first:pt-0 flex items-start gap-3.5">
                    <div className="h-9 w-9 rounded-full bg-gradient-to-b from-[#F7EEDD] to-[#ECDDC4] text-[#B36A44] flex items-center justify-center shrink-0 text-sm font-semibold shadow-2xs">
                      ↗
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-[#1D241C]">
                        {dynamicSafetyIndex > 0 ? "Trygghetsläge" : "Inget trygghetsunderlag"}
                      </div>
                      <p className="text-xs text-[#596356] mt-0.5">
                        {dynamicSafetyIndex > 0
                          ? `Trygghetsindex ligger på ${dynamicSafetyIndex.toFixed(1).replace(".", ",")} / 10 i registrerat underlag.`
                          : "Inga enkät- eller samtalsresultat registrerade för trygghetsindex ännu."}
                      </p>
                    </div>
                  </div>

                  <div className="py-3 flex items-start gap-3.5">
                    <div className="h-9 w-9 rounded-full bg-gradient-to-b from-[#EDF3E7] to-[#DDE7D3] text-[#4C6344] flex items-center justify-center shrink-0 text-sm font-semibold shadow-2xs">
                      ✦
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-[#1D241C]">
                        {dynamicWorkEnvScore > 0 ? "Arbetsmiljöunderlag" : "Inget arbetsmiljöunderlag"}
                      </div>
                      <p className="text-xs text-[#596356] mt-0.5">
                        Arbetsmiljöstatus är {dynamicWorkEnvLabel.toLowerCase()}{" "}
                        ({dynamicWorkEnvScore} / 100) med{" "}
                        {actions.filter((a) => a.status === "Klar").length}{" "}
                        slutförda uppföljningsåtgärder.
                      </p>
                    </div>
                  </div>

                  <div className="py-3 last:pb-0 flex items-start gap-3.5">
                    <div className="h-9 w-9 rounded-full bg-gradient-to-b from-[#FAF0E8] to-[#F0DFD1] text-[#C27852] flex items-center justify-center shrink-0 text-sm font-semibold shadow-2xs">
                      ◎
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-[#1D241C]">
                        Fokusområde
                      </div>
                      <p className="text-xs text-[#596356] mt-0.5">
                        Kommunikation och återhämtning lyfts som viktiga
                        utvecklingsområden i team och samtal.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          
          {/* FALK B2B SOLUTIONS & MENTOR (ALTERNATIV D1) */}
          <section
            aria-label="FALK B2B Solutions och mentorstöd"
            className="rounded-2xl bg-gradient-to-b from-[#FCF9F2] to-[#F7F2E7] border border-[#E2D7C3] ring-1 ring-inset ring-white/70 shadow-[0_8px_22px_-10px_rgba(52,58,48,0.14)] p-5 space-y-5"
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#E8DEC9] pb-4">
              <div>
                <div className="text-[11px] uppercase tracking-wider font-semibold text-[#5A6756]">
                  FALK ·  B2B-mentor
                </div>
                <h2 className="font-serif text-xl font-medium text-[#1D241C] mt-0.5">
                  Business Solutions: onboarding, setup, rekommendationer &amp; alternativ
                </h2>
                <p className="text-xs text-[#5C6658] mt-1">
                  Minimalt slöseri och tydliga vägval — FALK prövar antaganden, sorterar bort onödiga steg och håller fast vid individskydd.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setBuilderTab("bygg");
                    setActiveNav("skapa-enkat");
                    triggerBanner("Öppnade enkätsetup i Bygg & redigera.");
                  }}
                  className="rounded-xl bg-[#3D4C39] hover:bg-[#313E2E] text-white px-3.5 py-2 text-xs font-medium transition"
                >
                  Starta enkätsetup
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveNav("organisation");
                    triggerBanner("Öppnade Organisation för onboarding, koder och roller.");
                  }}
                  className="rounded-xl border border-[#D4C9B3] bg-white hover:bg-[#F3ECE0] text-[#1D241C] px-3.5 py-2 text-xs font-medium transition"
                >
                  Onboarding &amp; roller
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* Del 1:  Solution-översikt */}
              <div className="xl:col-span-6 rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-serif text-base font-medium text-[#1D241C]">
                    1.  Solution-översikt
                  </h3>
                  <span className="rounded-full bg-[#E8EFE1] text-[#33432F] px-2.5 py-0.5 text-[11px] font-medium">
                    Noll onödigt brus
                  </span>
                </div>
                <p className="text-xs text-[#545E51] leading-relaxed">
                  FALK rekommenderar bara det som flyttar ett verkligt behov framåt: börja med en avgränsad mätning eller ett samtal med tydlig ägare innan ni bygger bredare flöden.
                </p>
                <div className="space-y-2.5 text-xs">
                  <div className="rounded-lg bg-[#F7F2E7] p-3 space-y-1.5">
                    <div className="font-semibold text-[#1D241C]">
                      Rekommendation: Snabb signal &amp; fokuserad åtgärd
                    </div>
                    <p className="text-[#4C5649]">
                      Bäst när ett team behöver prioritera arbetsmiljö, trygghet eller återhämtning utan tunga processer. Alternativ: full avdelningsenkät eller enbart strukturerat samtal.
                    </p>
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setBuilderTab("bygg");
                          setActiveNav("skapa-enkat");
                          triggerBanner("FALK-rekommendation: snabb signal via Enkätbyggare.");
                        }}
                        className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#EFE8DA] px-2.5 py-1 text-[11px] font-medium text-[#1D241C]"
                      >
                        Gå till enkät
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveConvType("Pulssamtal");
                          setActiveNav("samtal");
                          triggerBanner("Alternativ valt: Pulssamtal under Samtal.");
                        }}
                        className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#EFE8DA] px-2.5 py-1 text-[11px] font-medium text-[#1D241C]"
                      >
                        Alternativ: Pulssamtal
                      </button>
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F7F2E7] p-3 space-y-1.5">
                    <div className="font-semibold text-[#1D241C]">
                      Rekommendation: Avgränsad roll- &amp; kod-onboarding
                    </div>
                    <p className="text-[#4C5649]">
                      Ge enbart de roller som behövs i startfasen och sätt tydlig giltighetstid och tak på koder. Alternativ: manuell tilldelning eller bredare utrullning i etapper.
                    </p>
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveNav("organisation");
                          triggerBanner("FALK-rekommendation: granska roller och koder i Organisation.");
                        }}
                        className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#EFE8DA] px-2.5 py-1 text-[11px] font-medium text-[#1D241C]"
                      >
                        Öppna Organisation
                      </button>
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F7F2E7] p-3 space-y-1.5">
                    <div className="font-semibold text-[#1D241C]">
                      Rekommendation: Sammanlagd revision före nästa steg
                    </div>
                    <p className="text-[#4C5649]">
                      Följ upp utfall och åtgärder först när anonymitetskravet är uppfyllt (≥ {anonymityThreshold} svar). Alternativ: skjut upp analys tills underlaget är tillräckligt.
                    </p>
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAnalysisDept("Alla");
                          setActiveNav("resultat-analys");
                          triggerBanner("Öppnade Resultat & analys för sammanlagd revision.");
                        }}
                        className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#EFE8DA] px-2.5 py-1 text-[11px] font-medium text-[#1D241C]"
                      >
                        Granska resultat
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveNav("atgarder-uppfoljning");
                          triggerBanner("Öppnade Åtgärder & uppföljning.");
                        }}
                        className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#EFE8DA] px-2.5 py-1 text-[11px] font-medium text-[#1D241C]"
                      >
                        Följ upp åtgärder
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Del 2: Stegvis Setup/Revisions-guide */}
              <div className="xl:col-span-6 rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-serif text-base font-medium text-[#1D241C]">
                    2. Stegvis Setup- &amp; Revisionsguide
                  </h3>
                  <span className="rounded-full bg-[#EFE6D5] text-[#4C5548] px-2.5 py-0.5 text-[11px] font-medium">
                    4 kontrolldrag
                  </span>
                </div>
                <ol className="space-y-2.5 text-xs">
                  <li className="rounded-lg border border-[#ECE3D3] bg-white p-3 flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="font-semibold text-[#1D241C]">
                        Steg 1 · Onboarding &amp; behörigheter
                      </div>
                      <p className="text-[#545E51]">
                        Verifiera organisation, rollfördelning och aktiva inbjudningskoder under Organisation.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveNav("organisation");
                        triggerBanner("Steg 1: Onboarding & behörigheter.");
                      }}
                      className="rounded-lg border border-[#D4C9B3] bg-[#FDFBF6] hover:bg-[#F3ECE0] px-2.5 py-1 text-[11px] font-medium text-[#1D241C] shrink-0"
                    >
                      Gå till Steg 1
                    </button>
                  </li>
                  <li className="rounded-lg border border-[#ECE3D3] bg-white p-3 flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="font-semibold text-[#1D241C]">
                        Steg 2 · Val av alternativ &amp; setup
                      </div>
                      <p className="text-[#545E51]">
                        Välj enkät, samtal eller kombination med kort frågelängd och tydlig mottagare.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBuilderTab("bygg");
                        setActiveNav("skapa-enkat");
                        triggerBanner("Steg 2: Val av alternativ & enkätsetup.");
                      }}
                      className="rounded-lg border border-[#D4C9B3] bg-[#FDFBF6] hover:bg-[#F3ECE0] px-2.5 py-1 text-[11px] font-medium text-[#1D241C] shrink-0"
                    >
                      Gå till Steg 2
                    </button>
                  </li>
                  <li className="rounded-lg border border-[#ECE3D3] bg-white p-3 flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="font-semibold text-[#1D241C]">
                        Steg 3 · Utskick &amp; samtalsspelregler
                      </div>
                      <p className="text-[#545E51]">
                        Sätt slutdatum, påminnelser och anonymitetsram innan utskick eller samtal startar.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBuilderTab("utskick");
                        setActiveNav("skapa-enkat");
                        triggerBanner("Steg 3: Utskick & förberedelser.");
                      }}
                      className="rounded-lg border border-[#D4C9B3] bg-[#FDFBF6] hover:bg-[#F3ECE0] px-2.5 py-1 text-[11px] font-medium text-[#1D241C] shrink-0"
                    >
                      Gå till Steg 3
                    </button>
                  </li>
                  <li className="rounded-lg border border-[#ECE3D3] bg-white p-3 flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="font-semibold text-[#1D241C]">
                        Steg 4 · Revision &amp; effektuppföljning
                      </div>
                      <p className="text-[#545E51]">
                        Granska sammanlagt utfall i Resultat &amp; analys, lås 1–2 konkreta åtgärder och revidera utfallet.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveNav("atgarder-uppfoljning");
                        triggerBanner("Steg 4: Revision & effektuppföljning.");
                      }}
                      className="rounded-lg border border-[#D4C9B3] bg-[#FDFBF6] hover:bg-[#F3ECE0] px-2.5 py-1 text-[11px] font-medium text-[#1D241C] shrink-0"
                    >
                      Gå till Steg 4
                    </button>
                  </li>
                </ol>
              </div>
            </div>
          </section>
</div>
        )}

        {/* VY 2: ENKÄTER */}
        {activeNav === "enkater" && (
          <div className="mt-6 rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-xl font-medium text-[#1D241C]">
                  Alla enkäter &amp; utskick
                </h2>
                <p className="text-xs text-[#5C6658]">
                  Utskickade och aktiva enkäter per avdelning, status och
                  svarslänk.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveNav("skapa-enkat")}
                className="rounded-xl bg-[#3D4C39] text-white px-4 py-2 text-xs font-medium hover:bg-[#313E2E]"
              >
                + Skapa ny enkät
              </button>
            </div>

            <div className="space-y-3">
              {surveys.map((s) => (
                <div
                  key={s.id}
                  className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#1D241C]">
                        {s.title}
                      </span>
                      <span className="rounded-full px-2.5 py-0.5 text-[11px] font-medium bg-[#E8EFE1] text-[#33432F]">
                        {s.status}
                      </span>
                      <span className="rounded-full px-2.5 py-0.5 text-[11px] font-medium bg-[#EFE6D5] text-[#4C5548]">
                        {s.category}
                      </span>
                      <span className="rounded-full px-2.5 py-0.5 text-[11px] font-medium bg-[#E7ECE4] text-[#2C3A29]">
                        Avdelning: {s.department}
                      </span>
                    </div>
                    <p className="text-xs text-[#646E60]">
                      {s.periodLabel} · {s.questions.length} frågor ·{" "}
                      {s.responsesCount}/{s.targetCount} svar
                      {s.lastDispatchedAt
                        ? ` · Utskickad ${s.lastDispatchedAt}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <span className="text-sm font-semibold text-[#1D241C] mr-1">
                      {s.responseRate} %
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyShareLink(s)}
                      className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#F3ECE0] px-3 py-1.5 text-xs font-medium text-[#1D241C]"
                    >
                      Kopiera länk
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleSurveyStatus(s.id)}
                      className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#F3ECE0] px-3 py-1.5 text-xs font-medium text-[#1D241C]"
                    >
                      Ändra status
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* VY 3: SKAPA ENKÄT */}
        {activeNav === "skapa-enkat" && (
          <div className="mt-6 space-y-5">
            <div className="rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-xl font-medium text-[#1D241C]">
                    Enkätbyggare &amp; utskick
                  </h2>
                  <p className="text-xs text-[#5C6658]">
                    Bygg Trygghetsenkät, Arbetsmiljöenkät, Psykosocialenkät
                    eller Ledarskap med alla 7 frågetyper och skicka till vald
                    avdelning.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {(
                    [
                      ["bygg", "Bygg & redigera"],
                      ["forhandsgranska", "Förhandsgranska"],
                      ["utskick", "Skicka till avdelning"],
                    ] as const
                  ).map(([tabKey, tabLabel]) => (
                    <button
                      key={tabKey}
                      type="button"
                      onClick={() => setBuilderTab(tabKey)}
                      className={`rounded-xl px-3.5 py-2 text-xs font-medium transition ${
                        builderTab === tabKey
                          ? "bg-[#3D4C39] text-white"
                          : "bg-white border border-[#D6CCB8] text-[#263024] hover:bg-[#F2ECE0]"
                      }`}
                    >
                      {tabLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {(
                  [
                    "Trygghetsenkät",
                    "Arbetsmiljöenkät",
                    "Psykosocialenkät",
                    "Ledarskap",
                  ] as SurveyCategory[]
                ).map((cat) => {
                  const selected = builderCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleSelectCategoryTemplate(cat)}
                      className={`text-left rounded-xl p-3.5 border transition ${
                        selected
                          ? "bg-[#3D4C39] text-white border-[#2E3B2B] shadow-sm"
                          : "bg-[#FDFBF6] text-[#1D241C] border-[#E4DAC7] hover:bg-[#F4EEE2]"
                      }`}
                    >
                      <div className="text-sm font-semibold">{cat}</div>
                      <div
                        className={`text-[11px] mt-0.5 ${
                          selected ? "text-[#DCE4D8]" : "text-[#636D5F]"
                        }`}
                      >
                        {CATEGORY_STARTER_QUESTIONS[cat].length} startfrågor
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-1">
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Enkättitel
                  </label>
                  <input
                    type="text"
                    value={builderTitle}
                    onChange={(e) => setBuilderTitle(e.target.value)}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Mottagande avdelning
                  </label>
                  <select
                    value={builderDepartment}
                    onChange={(e) => {
                      const dept = e.target.value;
                      setBuilderDepartment(dept);
                      setBuilderTitle(`${builderCategory} – ${dept}`);
                    }}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  >
                    {availableDepartments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Slutdatum
                  </label>
                  <input
                    type="date"
                    value={builderDeadline}
                    onChange={(e) => setBuilderDeadline(e.target.value)}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Antal mottagare i avdelning
                  </label>
                  <input
                    type="number"
                    min={anonymityThreshold}
                    max={5000}
                    value={builderTarget}
                    onChange={(e) => setBuilderTarget(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  />
                </div>
              </div>
            </div>

            {builderTab === "bygg" && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                <div className="xl:col-span-7 space-y-5">
                  <form
                    onSubmit={handleAddQuestion}
                    className="rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-5 space-y-4"
                  >
                    <div>
                      <h3 className="font-serif text-lg font-medium text-[#1D241C]">
                        Lägg till fråga enligt frågetyp
                      </h3>
                      <p className="text-xs text-[#5C6658] mt-0.5">
                        {QUESTION_TYPE_META[newQType].bestFor}
                      </p>
                      <div className="mt-2 rounded-xl bg-[#EFE6D5] border border-[#DFD2BA] px-3 py-2 text-[11px] text-[#3E493B]">
                        <strong>Att tänka på:</strong>{" "}
                        {QUESTION_TYPE_META[newQType].tip}
                      </div>
                      {newQType === "datum_tid_kontakt" && (
                        <div className="mt-2 rounded-xl bg-[#FBEAE3] border border-[#E5B8A5] px-3 py-2 text-[11px] text-[#8E3C1A]">
                          <strong>Anonymitetsvarning:</strong> Kontaktuppgifter
                          kan kopplas till individ och bryter anonymiteten i
                          kollektiva enkätsvar.
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#2A3328] mb-1.5">
                        Frågetyp
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {(Object.keys(QUESTION_TYPE_META) as QuestionType[]).map(
                          (qt) => (
                            <button
                              key={qt}
                              type="button"
                              onClick={() => setNewQType(qt)}
                              className={`rounded-lg px-2.5 py-1.5 text-[11px] font-medium border transition ${
                                newQType === qt
                                  ? "bg-[#3D4C39] text-white border-[#2F3C2C]"
                                  : "bg-white text-[#242D22] border-[#D7CCB8] hover:bg-[#F3ECE0]"
                              }`}
                            >
                              {QUESTION_TYPE_META[qt].shortLabel}
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#2A3328] mb-1">
                        Frågetext / påstående
                      </label>
                      <input
                        type="text"
                        required
                        value={newQPrompt}
                        onChange={(e) => setNewQPrompt(e.target.value)}
                        placeholder={`Skriv fråga (${QUESTION_TYPE_META[newQType].label})...`}
                        className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3.5 py-2 text-xs text-[#1D241C]"
                      />
                    </div>

                    {(newQType === "flerval_ett" ||
                      newQType === "flerval_flera" ||
                      newQType === "ranking" ||
                      newQType === "matris") && (
                      <div>
                        <label className="block text-xs font-medium text-[#2A3328] mb-1">
                          {newQType === "matris"
                            ? "Skalkolumner / svarssteg (en per rad)"
                            : "Svarsalternativ (ett per rad)"}
                        </label>
                        <textarea
                          rows={3}
                          value={newQOptionsText}
                          onChange={(e) => setNewQOptionsText(e.target.value)}
                          className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                        />
                      </div>
                    )}

                    {newQType === "matris" && (
                      <div>
                        <label className="block text-xs font-medium text-[#2A3328] mb-1">
                          Matrisrader / påståenden (håll få för att undvika
                          trötthet)
                        </label>
                        <textarea
                          rows={3}
                          value={newQMatrixRowsText}
                          onChange={(e) =>
                            setNewQMatrixRowsText(e.target.value)
                          }
                          className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                        />
                      </div>
                    )}

                    {newQType === "skala" && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-[#2A3328] mb-1">
                            Lägsta etikett
                          </label>
                          <input
                            type="text"
                            value={newQScaleMin}
                            onChange={(e) => setNewQScaleMin(e.target.value)}
                            className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-1.5 text-xs text-[#1D241C]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#2A3328] mb-1">
                            Högsta etikett
                          </label>
                          <input
                            type="text"
                            value={newQScaleMax}
                            onChange={(e) => setNewQScaleMax(e.target.value)}
                            className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-1.5 text-xs text-[#1D241C]"
                          />
                        </div>
                      </div>
                    )}

                    {newQType === "flerval_flera" && (
                      <div>
                        <label className="block text-xs font-medium text-[#2A3328] mb-1">
                          Max antal valbara alternativ
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={15}
                          value={newQMaxSelections}
                          onChange={(e) =>
                            setNewQMaxSelections(Number(e.target.value))
                          }
                          className="w-28 rounded-xl border border-[#D6CCB8] bg-white px-3 py-1.5 text-xs text-[#1D241C]"
                        />
                      </div>
                    )}

                    {newQType === "datum_tid_kontakt" && (
                      <div>
                        <label className="block text-xs font-medium text-[#2A3328] mb-1">
                          Samtyckes- &amp; datavalideringstext
                        </label>
                        <input
                          type="text"
                          value={newQConsentNote}
                          onChange={(e) => setNewQConsentNote(e.target.value)}
                          className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-1.5 text-xs text-[#1D241C]"
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs text-[#263024]">
                        <input
                          type="checkbox"
                          checked={newQRequired}
                          onChange={(e) => setNewQRequired(e.target.checked)}
                          className="rounded border-[#C9BEA8]"
                        />
                        <span>Obligatorisk fråga</span>
                      </label>

                      <button
                        type="submit"
                        className="rounded-xl bg-[#3D4C39] hover:bg-[#313E2E] text-white px-4 py-2 text-xs font-medium"
                      >
                        + Lägg till fråga i enkät
                      </button>
                    </div>
                  </form>

                  <div className="rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="font-serif text-lg font-medium text-[#1D241C]">
                        Frågor i enkäten ({builderQuestions.length})
                      </h3>
                      <button
                        type="button"
                        onClick={() => handleDispatchSurveyToDepartment()}
                        className="rounded-xl bg-[#C27852] hover:bg-[#AE6642] text-white px-4 py-2 text-xs font-medium"
                      >
                        Skicka ut till {builderDepartment}
                      </button>
                    </div>

                    {builderQuestions.map((q, idx) => {
                      const isEditing = editingQuestionId === q.id;
                      return (
                        <div
                          key={q.id}
                          className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-3.5 space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1 flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-[#3D4C39]">
                                  #{idx + 1}
                                </span>
                                <span className="rounded-md bg-[#EFE6D5] px-2 py-0.5 text-[10px] font-medium text-[#444E40]">
                                  {QUESTION_TYPE_META[q.type].label}
                                </span>
                                {q.required && (
                                  <span className="text-[10px] text-[#B36A44] font-medium">
                                    Obligatorisk
                                  </span>
                                )}
                              </div>
                              {!isEditing && (
                                <>
                                  <div className="text-xs font-medium text-[#1D241C]">
                                    {q.prompt}
                                  </div>
                                  {q.options.length > 0 && (
                                    <div className="text-[11px] text-[#667062]">
                                      Alternativ: {q.options.join(" · ")}
                                    </div>
                                  )}
                                  {q.matrixRows.length > 0 && (
                                    <div className="text-[11px] text-[#667062]">
                                      Rader ({q.matrixRows.length}):{" "}
                                      {q.matrixRows.join(" | ")}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                aria-label="Redigera fråga"
                                onClick={() =>
                                  isEditing
                                    ? setEditingQuestionId(null)
                                    : startInlineEditQuestion(q)
                                }
                                className="h-7 px-2 rounded-lg border border-[#DDD3C0] bg-white hover:bg-[#F3ECE0] text-[11px] font-medium"
                              >
                                {isEditing ? "Avbryt" : "Redigera"}
                              </button>
                              <button
                                type="button"
                                aria-label="Flytta upp"
                                onClick={() => handleMoveBuilderQuestion(idx, -1)}
                                className="h-7 w-7 rounded-lg border border-[#DDD3C0] bg-white hover:bg-[#F3ECE0] text-xs"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                aria-label="Flytta ned"
                                onClick={() => handleMoveBuilderQuestion(idx, 1)}
                                className="h-7 w-7 rounded-lg border border-[#DDD3C0] bg-white hover:bg-[#F3ECE0] text-xs"
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                aria-label="Ta bort fråga"
                                onClick={() =>
                                  handleRemoveBuilderQuestion(q.id)
                                }
                                className="h-7 w-7 rounded-lg border border-[#E5C6B8] bg-[#FFF8F5] hover:bg-[#FBEAE3] text-xs text-[#A84D28]"
                              >
                                ✕
                              </button>
                            </div>
                          </div>

                          {isEditing && (
                            <div className="pt-2 border-t border-[#EAE0CE] space-y-2.5">
                              <div>
                                <label className="block text-[11px] font-medium text-[#2A3328] mb-1">
                                  Frågetext
                                </label>
                                <input
                                  type="text"
                                  value={editQPrompt}
                                  onChange={(e) => setEditQPrompt(e.target.value)}
                                  className="w-full rounded-lg border border-[#D6CCB8] bg-white px-3 py-1.5 text-xs"
                                />
                              </div>
                              {q.type !== "skala" &&
                                q.type !== "fritext" &&
                                q.type !== "datum_tid_kontakt" && (
                                  <div>
                                    <label className="block text-[11px] font-medium text-[#2A3328] mb-1">
                                      Alternativ / kolumner (en per rad)
                                    </label>
                                    <textarea
                                      rows={2}
                                      value={editQOptionsText}
                                      onChange={(e) =>
                                        setEditQOptionsText(e.target.value)
                                      }
                                      className="w-full rounded-lg border border-[#D6CCB8] bg-white px-3 py-1.5 text-xs"
                                    />
                                  </div>
                                )}
                              {q.type === "matris" && (
                                <div>
                                  <label className="block text-[11px] font-medium text-[#2A3328] mb-1">
                                    Matrisrader (en per rad)
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={editQMatrixRowsText}
                                    onChange={(e) =>
                                      setEditQMatrixRowsText(e.target.value)
                                    }
                                    className="w-full rounded-lg border border-[#D6CCB8] bg-white px-3 py-1.5 text-xs"
                                  />
                                </div>
                              )}
                              <div className="flex items-center justify-between">
                                <label className="inline-flex items-center gap-2 text-xs">
                                  <input
                                    type="checkbox"
                                    checked={editQRequired}
                                    onChange={(e) =>
                                      setEditQRequired(e.target.checked)
                                    }
                                  />
                                  <span>Obligatorisk</span>
                                </label>
                                <button
                                  type="button"
                                  onClick={() => saveInlineEditQuestion(q.id)}
                                  className="rounded-lg bg-[#3D4C39] text-white px-3 py-1.5 text-xs font-medium"
                                >
                                  Spara fråga
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Höger: FALK-assistent */}
                <div className="xl:col-span-5 self-start rounded-2xl bg-gradient-to-b from-[#3F4F3B] to-[#313E2E] text-[#F4F0E6] border border-[#2A3628] p-4 flex flex-col gap-2.5">
                  <div className="flex flex-col space-y-2 min-h-0">
                    <div className="flex items-center justify-between border-b border-white/15 pb-3">
                      <div>
                        <div className="text-xs uppercase tracking-wider text-[#C7D2C1]">
                          FALK · Enkätpartner
                        </div>
                        <h3 className="font-serif text-lg font-medium text-white">
                          Bygg, bolla &amp; optimera
                        </h3>
                      </div>
                      <span className="rounded-full bg-white/12 px-2.5 py-1 text-[11px] text-[#E6ECE2]">
                        {builderDepartment}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {[
                        "Lägg till matrisfråga om återhämtning",
                        "Skärp ledarskapsfrågorna",
                        "Optimera enkäten",
                      ].map((cmd) => (
                        <button
                          key={cmd}
                          type="button"
                          onClick={() => setFalkInput(cmd)}
                          className="rounded-lg bg-white/10 hover:bg-white/18 px-2.5 py-1 text-[11px] text-[#EAEFE6] transition"
                        >
                          {cmd}
                        </button>
                      ))}
                    </div>

                    <div ref={chatListRef} className="min-h-[300px] max-h-[300px] overflow-y-auto space-y-2 pr-1">
                      {falkMessages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`rounded-xl p-3 text-xs space-y-2 ${
                            msg.role === "falk"
                              ? "bg-white/14 text-white border border-white/15"
                              : "bg-[#C27852] text-white ml-6"
                          }`}
                        >
                          <p className="leading-relaxed">{msg.text}</p>

                          {msg.suggestedQuestion && (
                            <div className="rounded-lg bg-[#243022]/85 border border-white/15 p-2.5 space-y-1.5">
                              <div className="text-[10px] uppercase tracking-wide text-[#E4EDE0]">
                                Förslag (
                                {
                                  QUESTION_TYPE_META[msg.suggestedQuestion.type]
                                    .shortLabel
                                }
                                )
                              </div>
                              <div className="font-medium text-white">
                                {msg.suggestedQuestion.prompt}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  handleApplyFalkSuggestedQuestion(
                                    msg.suggestedQuestion!
                                  )
                                }
                                className="rounded-lg bg-[#DCE4D7] hover:bg-white text-[#1E271C] px-2.5 py-1 text-[11px] font-semibold transition"
                              >
                                + Lägg in i enkäten
                              </button>
                            </div>
                          )}

                          {msg.followUpQuestions &&
                            msg.followUpQuestions.length > 0 && (
                              <div className="space-y-1 pt-1 border-t border-white/10">
                                <div className="text-[10px] text-[#E4EDE0] font-medium">
                                  FALK frågar för att optimera:
                                </div>
                                {msg.followUpQuestions.map((fq) => (
                                  <button
                                    key={fq}
                                    type="button"
                                    onClick={() => setFalkInput(fq)}
                                    className="block w-full text-left text-[11px] text-[#F5F8F3] hover:text-white underline-offset-2 hover:underline"
                                  >
                                    • {fq}
                                  </button>
                                ))}
                              </div>
                            )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <form
                    onSubmit={handleFalkSubmit}
                    className="flex items-center gap-2 pt-2 border-t border-white/15"
                  >
                    <input
                      type="text"
                      value={falkInput}
                      onChange={(e) => setFalkInput(e.target.value)}
                      placeholder="Ge FALK ett kommando eller bolla en fråga..."
                      className="flex-1 rounded-xl bg-white/15 border border-white/25 px-3 py-2 text-xs text-white placeholder:text-[#EDF3E9] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-xl bg-[#C27852] hover:bg-[#B06743] text-white px-3.5 py-2 text-xs font-medium shrink-0"
                    >
                      Skicka
                    </button>
                  </form>
                </div>
              </div>
            )}

            {builderTab === "forhandsgranska" && (
              <div className="rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DCC8] pb-3">
                  <div>
                    <span className="text-[11px] uppercase tracking-wider text-[#5C6658]">
                      Förhandsgranskning · {builderCategory} ·{" "}
                      {builderDepartment}
                    </span>
                    <h3 className="font-serif text-xl font-medium text-[#1D241C]">
                      {builderTitle}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBuilderTab("utskick")}
                    className="rounded-xl bg-[#3D4C39] text-white px-4 py-2 text-xs font-medium"
                  >
                    Gå till utskick →
                  </button>
                </div>

                <div className="space-y-3">
                  {builderQuestions.map((q, idx) => (
                    <div
                      key={q.id}
                      className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4 space-y-2"
                    >
                      <div className="text-xs font-semibold text-[#1D241C]">
                        {idx + 1}. {q.prompt}{" "}
                        {q.required && (
                          <span className="text-[#B36A44]">*</span>
                        )}
                      </div>
                      {q.type === "skala" && (
                        <div className="space-y-1">
                          <div className="flex flex-wrap gap-1.5">
                            {q.options.map((o) => (
                              <span
                                key={o}
                                className="h-7 w-7 rounded-lg border border-[#D4C9B3] bg-white flex items-center justify-center text-xs"
                              >
                                {o}
                              </span>
                            ))}
                          </div>
                          <div className="flex justify-between text-[11px] text-[#6A7366]">
                            <span>{q.scaleMinLabel}</span>
                            <span>{q.scaleMaxLabel}</span>
                          </div>
                        </div>
                      )}
                      {(q.type === "flerval_ett" ||
                        q.type === "flerval_flera" ||
                        q.type === "ranking") && (
                        <div className="space-y-1">
                          {q.maxSelections && (
                            <div className="text-[11px] text-[#5C6658]">
                              Max {q.maxSelections} val
                            </div>
                          )}
                          {q.options.map((opt, oIdx) => (
                            <div
                              key={opt}
                              className="text-xs text-[#2A3328]"
                            >
                              {q.type === "ranking" ? `[${oIdx + 1}] ` : "○ "}
                              {opt}
                            </div>
                          ))}
                        </div>
                      )}
                      {q.type === "matris" && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-[#E5DCC9] text-[#5C6658]">
                                <th className="py-1.5 pr-3">Påstående</th>
                                {q.options.map((col) => (
                                  <th
                                    key={col}
                                    className="py-1.5 px-2 text-center"
                                  >
                                    {col}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {q.matrixRows.map((row) => (
                                <tr
                                  key={row}
                                  className="border-b border-[#EFE8DA]"
                                >
                                  <td className="py-2 pr-3 text-[#1D241C]">
                                    {row}
                                  </td>
                                  {q.options.map((col) => (
                                    <td
                                      key={col}
                                      className="py-2 px-2 text-center text-[#7A8376]"
                                    >
                                      ○
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {q.type === "fritext" && (
                        <div className="rounded-lg border border-dashed border-[#CFC4AE] bg-white p-2.5 text-xs text-[#7D8679]">
                          Fritextsvar...
                        </div>
                      )}
                      {q.type === "datum_tid_kontakt" && (
                        <div className="space-y-1.5 text-xs text-[#4C5649]">
                          <div className="flex flex-wrap gap-2">
                            <span className="rounded-lg border border-[#D4C9B3] bg-white px-3 py-1.5">
                              YYYY-MM-DD / HH:MM
                            </span>
                            <span className="rounded-lg border border-[#D4C9B3] bg-white px-3 py-1.5">
                              E-post / ID
                            </span>
                          </div>
                          {q.consentNote && (
                            <p className="text-[11px] text-[#8E3C1A]">
                              {q.consentNote}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {builderTab === "utskick" && (
              <form
                onSubmit={handleDispatchSurveyToDepartment}
                className="rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 max-w-2xl space-y-4"
              >
                <h3 className="font-serif text-xl font-medium text-[#1D241C]">
                  Skicka ut enkät till medarbetare i {builderDepartment}
                </h3>
                <div className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4 text-xs space-y-1.5 text-[#3B4538]">
                  <div>
                    <strong>Enkät:</strong> {builderTitle} ({builderCategory})
                  </div>
                  <div>
                    <strong>Målavdelning:</strong> {builderDepartment} (
                    {builderTarget} mottagare)
                  </div>
                  <div>
                    <strong>Antal frågor:</strong> {builderQuestions.length} ·{" "}
                    <strong>Slutdatum:</strong> {builderDeadline}
                  </div>
                  <div>
                    <strong>Anonymitetsskydd:</strong> Resultat visas först vid
                    minst {anonymityThreshold} svar.
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    className="rounded-xl bg-[#3D4C39] hover:bg-[#313E2E] text-white px-5 py-2.5 text-sm font-medium"
                  >
                    Skicka ut till {builderDepartment}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBuilderTab("bygg")}
                    className="rounded-xl border border-[#D4C9B3] bg-white px-4 py-2.5 text-sm font-medium text-[#2A3328]"
                  >
                    Tillbaka till byggaren
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* VY 4: SAMTAL */}
        {activeNav === "samtal" && (
          <div className="mt-6 space-y-5">
            <div className="rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="font-serif text-xl font-medium text-[#1D241C]">
                  Samtalsmoduler &amp; Moderator
                </h2>
                <p className="text-xs text-[#5C6658]">
                  Strukturerat stöd för Medarbetarsamtal, Pulssamtal och
                  Lönesamtal samt moderering för organisation och team.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    "Medarbetarsamtal",
                    "Pulssamtal",
                    "Lönesamtal",
                  ] as ConversationType[]
                ).map((cType) => (
                  <button
                    key={cType}
                    type="button"
                    onClick={() => setActiveConvType(cType)}
                    className={`rounded-xl px-3.5 py-2 text-xs font-medium transition ${
                      activeConvType === cType
                        ? "bg-[#3D4C39] text-white"
                        : "bg-white border border-[#D6CCB8] text-[#222B21] hover:bg-[#F2ECE0]"
                    }`}
                  >
                    {cType}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => handleOpenModerator(moderatorDept)}
                  className="rounded-xl bg-[#C27852] hover:bg-[#AE6642] text-white px-4 py-2 text-xs font-medium shadow-xs"
                >
                  Öppna Moderator (Org / Team)
                </button>

                <a
                  href="/moderator?context=b2b"
                  className="rounded-xl border border-[#C9BEA8] bg-white hover:bg-[#F3ECE0] text-[#1D241C] px-3.5 py-2 text-xs font-medium"
                >
                  Live-rum (/moderator)
                </a>
              </div>
            </div>

            {moderatorOpen && (
              <div className="rounded-2xl bg-gradient-to-br from-[#3E4E3A] to-[#2E3B2B] text-[#F6F3EB] border border-[#283426] p-6 space-y-4 shadow-md">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-3">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-[#C7D2C1]">
                      Aktiv Moderatorsvy · Organisation &amp; Team
                    </div>
                    <h3 className="font-serif text-xl font-medium text-white">
                      Moderator: {moderatorDept}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Välj avdelning för moderator"
                      value={moderatorDept}
                      onChange={(e) => setModeratorDept(e.target.value)}
                      className="rounded-lg bg-white/12 border border-white/20 px-3 py-1.5 text-xs text-white"
                    >
                      {availableDepartments.map((d) => (
                        <option key={d} value={d} className="text-[#1D241C]">
                          {d}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setModeratorOpen(false)}
                      className="rounded-lg bg-white/12 hover:bg-white/20 px-3 py-1.5 text-xs text-white"
                    >
                      Stäng moderator
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-7 space-y-2.5">
                    <div className="text-xs font-semibold text-[#DCE4D8]">
                      Moderatorsprotokoll &amp; samtalspunkter ({moderatorDept})
                    </div>
                    {moderatorNotes.map((note, i) => (
                      <div
                        key={`${note}-${i}`}
                        className="rounded-xl bg-white/10 border border-white/10 p-3 text-xs text-[#F4F0E6]"
                      >
                        {i + 1}. {note}
                      </div>
                    ))}
                  </div>

                  <form
                    onSubmit={handleAddModeratorPrompt}
                    className="lg:col-span-5 rounded-xl bg-white/8 border border-white/15 p-4 space-y-3 h-fit"
                  >
                    <div className="text-xs font-semibold text-white">
                      Lägg till samtalspunkt / moderatorstöd
                    </div>
                    <input
                      type="text"
                      value={moderatorPromptInput}
                      onChange={(e) => setModeratorPromptInput(e.target.value)}
                      placeholder="Exempel: Hur balanserar vi leverans och återhämtning?"
                      className="w-full rounded-xl bg-white/12 border border-white/20 px-3 py-2 text-xs text-white placeholder:text-[#C4CFC0]"
                    />
                    <button
                      type="submit"
                      className="w-full rounded-xl bg-[#DCE4D7] hover:bg-white text-[#1E271C] py-2 text-xs font-semibold"
                    >
                      Lägg till i moderatorsprotokoll
                    </button>
                  </form>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-serif text-lg font-medium text-[#1D241C]">
                    {activeConvType} – aktiva &amp; planerade samtal
                  </h3>
                  <span className="text-xs text-[#5C6658]">
                    {
                      conversations.filter((c) => c.type === activeConvType)
                        .length
                    }{" "}
                    i {activeConvType.toLowerCase()}
                  </span>
                </div>

                <div className="space-y-3">
                  {conversations
                    .filter((c) => c.type === activeConvType)
                    .concat(conversations.filter((c) => c.type !== activeConvType))
                    .map((conv) => (
                      <div
                        key={conv.id}
                        className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded-md bg-[#E8EFE1] px-2 py-0.5 text-[11px] font-medium text-[#31412D]">
                              {conv.type}
                            </span>
                            <span className="text-sm font-semibold text-[#1D241C]">
                              {conv.topic}
                            </span>
                          </div>
                          <span className="rounded-full bg-[#EFE6D5] text-[#4B5547] px-2.5 py-0.5 text-[11px] font-medium">
                            {conv.status}
                          </span>
                        </div>

                        <p className="text-xs text-[#545E51]">{conv.summary}</p>

                        <div className="rounded-lg bg-[#F7F2E7] px-3 py-2 text-[11px] text-[#454F42] space-y-1">
                          <div className="font-semibold">Förberedelsekort:</div>
                          {conv.prepChecklist.map((step) => (
                            <div key={step}>• {step}</div>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#687264]">
                          <span>
                            Avdelning:{" "}
                            <strong className="font-medium text-[#263024]">
                              {conv.department}
                            </strong>{" "}
                            · Roll: {conv.participantRole} · Samtalsledare:{" "}
                            {conv.facilitator} · {conv.dateLabel}
                          </span>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenModerator(conv.department)}
                              className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#F3ECE0] px-2.5 py-1 text-[11px] font-medium text-[#1D241C]"
                            >
                              Moderator
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleAdvanceConversationStatus(conv.id)
                              }
                              className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#F3ECE0] px-2.5 py-1 text-[11px] font-medium text-[#1D241C]"
                            >
                              Nästa status
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              </div>

              <form
                onSubmit={handleCreateConversation}
                className="lg:col-span-5 rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-3.5 h-fit"
              >
                <h3 className="font-serif text-lg font-medium text-[#1D241C]">
                  Schemalägg {activeConvType.toLowerCase()}
                </h3>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Samtalstyp
                  </label>
                  <select
                    value={activeConvType}
                    onChange={(e) =>
                      setActiveConvType(e.target.value as ConversationType)
                    }
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  >
                    <option value="Medarbetarsamtal">Medarbetarsamtal</option>
                    <option value="Pulssamtal">Pulssamtal</option>
                    <option value="Lönesamtal">Lönesamtal</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Samtalsämne
                  </label>
                  <input
                    type="text"
                    required
                    value={convTopic}
                    onChange={(e) => setConvTopic(e.target.value)}
                    placeholder={`Exempel: ${activeConvType} kring mål och balans`}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Avdelning
                  </label>
                  <select
                    value={convDept}
                    onChange={(e) => setConvDept(e.target.value)}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  >
                    {availableDepartments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Roll / deltagarperspektiv
                  </label>
                  <input
                    type="text"
                    value={convParticipantRole}
                    onChange={(e) => setConvParticipantRole(e.target.value)}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Samtalsledare &amp; tidpunkt
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={convFacilitator}
                      onChange={(e) => setConvFacilitator(e.target.value)}
                      className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                    />
                    <input
                      type="text"
                      value={convDateLabel}
                      onChange={(e) => setConvDateLabel(e.target.value)}
                      className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Syfte &amp; fokus
                  </label>
                  <textarea
                    rows={2}
                    value={convSummary}
                    onChange={(e) => setConvSummary(e.target.value)}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full rounded-xl bg-[#3D4C39] hover:bg-[#313E2E] text-white py-2.5 text-xs font-medium"
                >
                  Spara {activeConvType.toLowerCase()}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* VY 5: RESULTAT & ANALYS */}
      {activeNav === "resultat-analys" && (
        <div className="mt-5">
          <div className="rounded-2xl bg-[#FAF7F0] border border-[#E6DEC9] p-5 sm:p-6 space-y-5 shadow-[0_6px_20px_-12px_rgba(45,54,42,0.12)]">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-serif text-[22px] font-medium text-[#1B221A] leading-tight">
                    Resultat &amp; analys
                  </h2>
                  {isDemoMode && canAccessDemoMode && (
                    <span className="rounded-full bg-[#EFE6D2] border border-[#DCCEA9] px-2.5 py-0.5 text-[11px] font-medium text-[#43583F]">
                      Wayj lednings-demo (påverkar ej skarp data)
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#646E60] mt-1">
                  Anonymiserad helhetsbild · Sammantaget mående via anslutna medarbetarkonton samt kollektiva resultat från enkäter och samtal – strikt sammanlagt utan individidentifiering (tröskel ≥ {anonymityThreshold} svar).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {canAccessDemoMode && (
                  <button
                    type="button"
                    onClick={() => setIsDemoMode((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
                      isDemoMode
                        ? "border-[#495E45] bg-[#E9F0E2] text-[#1D241C]"
                        : "border-[#DDD3BE] bg-white hover:bg-[#F3ECE0] text-[#1D241C]"
                    }`}
                  >
                    <span>{isDemoMode ? "Avsluta demoläge" : "Visa demo-exempel"}</span>
                  </button>
                )}
                <select
                  aria-label="Filtrera analys per avdelning"
                  value={selectedAnalysisDept}
                  onChange={(e) => setSelectedAnalysisDept(e.target.value)}
                  className="rounded-xl border border-[#DDD3BE] bg-white px-3.5 py-2 text-xs font-medium text-[#1D241C]"
                >
                  <option value="Alla">Alla avdelningar</option>
                  {availableDepartments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExportReport}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#DDD3BE] bg-white hover:bg-[#F3ECE0] px-4 py-2 text-xs font-medium text-[#1D241C] transition"
                >
                  <span aria-hidden="true">↓</span>
                  <span>Exportera rapport</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-4 rounded-xl bg-[#FDFBF7] border border-[#EBE3D1] p-4 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-[28px] leading-none font-semibold text-[#1B221A]">
                        {collectiveWellbeingAvg}
                      </span>
                      <span className="text-xs text-[#7A8376]">/ 10</span>
                      {isDemoMode && (
                        <span className="ml-1 rounded-full bg-[#E8EFE1] px-2 py-0.5 text-[11px] font-medium text-[#3E523A]">
                          ↗ +0.2
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-medium text-[#2A3328] mt-1.5">
                      Sammantaget kontomående (sammanlagt)
                    </div>
                  </div>
                  <div className="flex items-end gap-1 h-9 pt-1.5 shrink-0" aria-hidden="true">
                    <span className="w-1.5 h-3 rounded-xs bg-[#E2EAD9]" />
                    <span className="w-1.5 h-4 rounded-xs bg-[#C9D6BE]" />
                    <span className="w-1.5 h-5.5 rounded-xs bg-[#B0C2A4]" />
                    <span className="w-1.5 h-7 rounded-xs bg-[#8DA382]" />
                    <span className="w-1.5 h-9 rounded-xs bg-[#4D6249]" />
                  </div>
                </div>
                <div className="text-[11px] text-[#6B7467] pt-2.5 border-t border-[#F0E9DA]">
                  Baserat på{" "}
                  {dynamicDeptAnalysis.reduce((a, b) => a + b.linkedAccounts, 0)}{" "}
                  anslutna konton i kollektiva grupper
                </div>
              </div>

              <div className="lg:col-span-4 rounded-xl bg-[#FDFBF7] border border-[#EBE3D1] p-4 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="relative h-14 w-14 shrink-0 flex items-center justify-center">
                      <svg viewBox="0 0 48 48" className="h-14 w-14 -rotate-90" aria-hidden="true">
                        <circle
                          cx="24"
                          cy="24"
                          r="18"
                          fill="none"
                          stroke="#ECE4D3"
                          strokeWidth="6"
                        />
                        <circle
                          cx="24"
                          cy="24"
                          r="18"
                          fill="none"
                          stroke="#495E45"
                          strokeWidth="6"
                          strokeDasharray={`${(Math.min(100, Math.max(0, overallResponseRate)) / 100) * (2 * Math.PI * 18)} ${2 * Math.PI * 18}`}
                        />
                      </svg>
                      <span className="absolute text-xs font-semibold text-[#1B221A]">
                        {overallResponseRate}%
                      </span>
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#1B221A] truncate">
                        Svarsfrekvens
                      </div>
                      <div className="text-[11px] text-[#646E60] truncate">
                        Kollektivt enkät- &amp; samtalsutfall
                      </div>
                    </div>
                  </div>
                  <svg viewBox="0 0 64 24" className="w-14 h-6 shrink-0 text-[#495E45]" fill="none" aria-hidden="true">
                    <polyline
                      points="2,18 16,14 30,15 44,8 62,4"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
                <div className="text-[11px] text-[#6B7467] pt-2.5 border-t border-[#F0E9DA]">
                  {isDemoMode && surveys.length === 0 && conversations.length === 0
                    ? "3 enkäter · 3 registrerade samtal"
                    : `${surveys.length} enkäter · ${conversations.length} registrerade samtal`}
                </div>
              </div>

              <div className="lg:col-span-4 rounded-xl bg-[#FDFBF7] border border-[#EBE3D1] p-4 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="h-9 w-9 rounded-lg bg-[#E9F0E2] text-[#4A6146] flex items-center justify-center shrink-0" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4">
                        <path d="M12 3l7 3v6c0 5-3.2 8-7 9-3.8-1-7-4-7-9V6l7-3z" />
                        <path d="M9.5 12.2l1.8 1.8 3.4-3.6" />
                      </svg>
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#1B221A] truncate">
                        100% sammanlagt
                      </div>
                      <div className="text-[11px] text-[#646E60] truncate">
                        Individskydd &amp; anonymitet
                      </div>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#F4EFE4] border border-[#E4DAC6] px-2.5 py-1 text-[10px] font-medium text-[#5A6356] shrink-0">
                    <span aria-hidden="true">🛡</span>
                    <span>Security badge</span>
                  </span>
                </div>
                <div className="text-[11px] text-[#6B7467] pt-2.5 border-t border-[#F0E9DA]">
                  Inga enskilda personprofiler eller råa svar visas i analysen
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {filteredAnalysisRows.slice(0, 4).map((row) => {
                const meetsThreshold = row.linkedAccounts >= anonymityThreshold;
                const ringCirc = 2 * Math.PI * 14;
                const ringDash = (Math.min(100, Math.max(0, row.conversationRate)) / 100) * ringCirc;
                const rowSafetyValue = isDemoMode ? row.safetyIndex : dynamicSafetyIndex;
                return (
                  <div
                    key={row.department}
                    className="rounded-xl bg-[#FDFBF7] border border-[#EBE3D1] p-4 sm:p-5 space-y-3.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-[#1B221A]">
                          {row.department}
                        </h3>
                        <div className="text-xs text-[#6B7467]">
                          {row.linkedAccounts} anslutna konton
                        </div>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium shrink-0 ${
                          row.riskLevel === "Medel"
                            ? "bg-[#FBECE3] text-[#B05A32]"
                            : "bg-[#E9F0E2] text-[#43583F]"
                        }`}
                      >
                        {row.riskLevel === "Medel" ? "⚠ " : ""}OSA-signal: {row.riskLevel}
                      </span>
                    </div>

                    {meetsThreshold ? (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-center">
                          <div className="sm:col-span-4 flex items-center gap-3">
                            <svg viewBox="0 0 44 44" className="h-10 w-10 -rotate-90 shrink-0" aria-hidden="true">
                              <circle cx="22" cy="22" r="16" fill="none" stroke="#ECE4D3" strokeWidth="6" />
                              <circle
                                cx="22"
                                cy="22"
                                r="16"
                                fill="none"
                                stroke="#495E45"
                                strokeWidth="6"
                                strokeDasharray={`${(Math.min(10, Math.max(0, row.wellbeingScore)) / 10) * (2 * Math.PI * 16)} ${2 * Math.PI * 16}`}
                              />
                            </svg>
                            <div>
                              <div className="flex items-baseline gap-1">
                                <span className="text-xl font-semibold text-[#1B221A]">
                                  {row.wellbeingScore.toFixed(1).replace(".", ",")}
                                </span>
                                <span className="text-xs text-[#7A8376]">/ 10</span>
                              </div>
                              <div className="text-[11px] text-[#646E60]">
                                Sammantaget mående
                              </div>
                            </div>
                          </div>

                          <div className="sm:col-span-8 grid grid-cols-2 gap-2.5 text-xs">
                            <div className="rounded-lg bg-[#F7F2E7] px-3 py-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#5C6658]">Trygghet</span>
                                <span className="font-semibold text-[#1B221A]">
                                  {rowSafetyValue.toFixed(1).replace(".", ",")}
                                </span>
                              </div>
                              <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#E6DEC9] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#495E45]"
                                  style={{ width: `${Math.min(100, Math.max(0, rowSafetyValue * 10))}%` }}
                                />
                              </div>
                            </div>

                            <div className="rounded-lg bg-[#F7F2E7] px-3 py-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#5C6658]">Arbetsmiljö</span>
                                <span className="font-semibold text-[#1B221A]">
                                  {row.workEnvIndex.toFixed(1).replace(".", ",")}
                                </span>
                              </div>
                              <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#E6DEC9] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#495E45]"
                                  style={{ width: `${Math.min(100, Math.max(0, row.workEnvIndex * 10))}%` }}
                                />
                              </div>
                            </div>

                            <div className="rounded-lg bg-[#F7F2E7] px-3 py-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#5C6658]">Psykosocialt</span>
                                <span className="font-semibold text-[#1B221A]">
                                  {row.psychScore.toFixed(1).replace(".", ",")}
                                </span>
                              </div>
                              <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#E6DEC9] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#C27852]"
                                  style={{ width: `${Math.min(100, Math.max(0, row.psychScore * 10))}%` }}
                                />
                              </div>
                            </div>

                            <div className="rounded-lg bg-[#F7F2E7] px-3 py-2 flex items-center justify-between gap-2">
                              <div>
                                <div className="text-[#5C6658]">Samtalstakt</div>
                                <div className="font-semibold text-[#1B221A]">
                                  {row.conversationRate}%
                                </div>
                              </div>
                              <svg viewBox="0 0 36 36" className="h-7 w-7 -rotate-90 shrink-0" aria-hidden="true">
                                <circle cx="18" cy="18" r="14" fill="none" stroke="#E6DEC9" strokeWidth="4" />
                                <circle
                                  cx="18"
                                  cy="18"
                                  r="14"
                                  fill="none"
                                  stroke="#495E45"
                                  strokeWidth="4"
                                  strokeDasharray={`${ringDash} ${ringCirc}`}
                                />
                              </svg>
                            </div>
                          </div>
                        </div>

                        <p className="text-xs text-[#545E51] pt-2.5 border-t border-[#F0E9DA]">
                          <span className="font-semibold text-[#495E45] mr-1.5">99</span>
                          {row.collectiveNote}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-[#6B7467] pt-2 border-t border-[#F0E9DA]">
                        Underlaget saknar tillräckligt underlag ännu ({row.linkedAccounts} anslutna konton).
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* VY 6: ÅTGÄRDER & UPPFÖLJNING */}
        {activeNav === "atgarder-uppfoljning" && (
          <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8 rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-4">
              <div>
                <h2 className="font-serif text-xl font-medium text-[#1D241C]">
                  Åtgärder &amp; uppföljning
                </h2>
                <p className="text-xs text-[#5C6658]">
                  Handlingsplaner, OSA-åtgärdsmallar och effektuppföljning
                  kopplad till avdelningarnas resultat.
                </p>
              </div>

              <div className="space-y-3">
                {actions.map((act) => (
                  <div
                    key={act.id}
                    className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4 space-y-2"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#1D241C]">
                            {act.title}
                          </span>
                          <span className="rounded-full bg-[#EFE6D5] px-2.5 py-0.5 text-[11px] font-medium text-[#454F42]">
                            {act.department}
                          </span>
                        </div>
                        <div className="text-xs text-[#646E60]">
                          Källa: {act.sourceArea} · Ansvarig: {act.owner} ·
                          Deadline: {act.dueDate} · Förväntad effekt:{" "}
                          <strong>{act.expectedLift}</strong>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="w-28 h-2 rounded-full bg-[#EAE2D3] overflow-hidden">
                          <div
                            className="h-full bg-[#3D4C39]"
                            style={{ width: `${act.progress}%` }}
                          />
                        </div>
                        <span className="text-xs font-semibold text-[#1D241C] w-9 text-right">
                          {act.progress}%
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            let updatedAct: B2BActionItem | null = null;
                            setActions((prev) =>
                              prev.map((item) => {
                                if (item.id !== act.id) return item;
                                const nextProg =
                                  item.progress >= 100
                                    ? 25
                                    : Math.min(100, item.progress + 25);
                                updatedAct = {
                                  ...item,
                                  progress: nextProg,
                                  status: nextProg >= 100 ? "Klar" : "Pågående",
                                };
                                return updatedAct;
                              })
                            );
                            if (updatedAct) {
                              const u = updatedAct as B2BActionItem;
                              await syncRowToSupabaseTable("b2b_actions", {
                                id: u.id,
                                progress: u.progress,
                                status: u.status,
                              });
                            }
                            triggerBanner(
                              "Åtgärdens uppföljningssteg uppdaterades."
                            );
                          }}
                          className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#F3ECE0] px-2.5 py-1 text-xs font-medium text-[#1D241C]"
                        >
                          +25%
                        </button>
                      </div>
                    </div>
                    <div className="text-[11px] text-[#535D50] bg-[#F7F2E7] rounded-lg px-3 py-1.5">
                      Uppföljningsnotering ({act.status}): {act.checkInNote}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <form
              onSubmit={handleAddActionItem}
              className="lg:col-span-4 rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-3.5 h-fit"
            >
              <h3 className="font-serif text-lg font-medium text-[#1D241C]">
                Ny uppföljningsåtgärd
              </h3>
              <div>
                <label className="block text-xs font-medium text-[#2A3328] mb-1">
                  Åtgärd
                </label>
                <input
                  type="text"
                  required
                  value={newActionTitle}
                  onChange={(e) => setNewActionTitle(e.target.value)}
                  placeholder="Exempel: Veckovis check-in på återhämtning"
                  className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#2A3328] mb-1">
                  Avdelning
                </label>
                <select
                  value={newActionDept}
                  onChange={(e) => setNewActionDept(e.target.value)}
                  className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                >
                  {availableDepartments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#2A3328] mb-1">
                  Ansvarig
                </label>
                <input
                  type="text"
                  value={newActionOwner}
                  onChange={(e) => setNewActionOwner(e.target.value)}
                  className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#2A3328] mb-1">
                  Deadline &amp; förväntad effekt
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={newActionDueDate}
                    onChange={(e) => setNewActionDueDate(e.target.value)}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-2.5 py-2 text-xs text-[#1D241C]"
                  />
                  <input
                    type="text"
                    value={newActionLift}
                    onChange={(e) => setNewActionLift(e.target.value)}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-2.5 py-2 text-xs text-[#1D241C]"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full rounded-xl bg-[#3D4C39] hover:bg-[#313E2E] text-white py-2.5 text-xs font-medium"
              >
                Lägg till åtgärd
              </button>
            </form>
          </div>
        )}

        {/* VY 7: ORGANISATION */}
        {activeNav === "organisation" && (
          <div className="mt-6 space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setOrgSubTab("roller")}
                className={
                  orgSubTab === "roller"
                    ? "rounded-xl bg-[#354331] text-white px-4 py-2 text-xs font-medium shadow-sm"
                    : "rounded-xl bg-[#F9F5EC] hover:bg-[#EFE7D6] text-[#263024] border border-[#DFD4BE] px-4 py-2 text-xs font-medium"
                }
              >
                Organisation &amp; roller
              </button>
              <button
                type="button"
                onClick={() => setOrgSubTab("dokument")}
                className={
                  orgSubTab === "dokument"
                    ? "rounded-xl bg-[#354331] text-white px-4 py-2 text-xs font-medium shadow-sm"
                    : "rounded-xl bg-[#F9F5EC] hover:bg-[#EFE7D6] text-[#263024] border border-[#DFD4BE] px-4 py-2 text-xs font-medium"
                }
              >
                Dokument ({allB2bDocuments.length})
              </button>
            </div>

            {orgSubTab === "dokument" && (
              <div className="space-y-5">
                <div className="rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-serif text-xl font-medium text-[#1D241C]">
                        Dokument – Arkiv, Policy, Handbok &amp; Sök
                      </h2>
                      <p className="text-xs text-[#5C6658] mt-1">
                        Samla arkiverade rapporter, enkäter, arbetsmiljöpolicy, personalhandbok och annan säker textdokumentation. FALK-Assistent kan läsa dokumenten tillsammans med B2B-data.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <input
                      type="text"
                      value={docSearchQuery}
                      onChange={(e) => setDocSearchQuery(e.target.value)}
                      placeholder="Sök i titel, taggar eller innehåll..."
                      className="rounded-xl bg-white border border-[#D8CCB6] px-3 py-2 text-xs text-[#1D241C]"
                    />
                    <select
                      value={docCategoryFilter}
                      onChange={(e) => setDocCategoryFilter(e.target.value as "Alla" | B2bDocCategory)}
                      className="rounded-xl bg-white border border-[#D8CCB6] px-3 py-2 text-xs text-[#1D241C]"
                    >
                      <option value="Alla">Alla kategorier</option>
                      <option value="Arkiverad rapport">Arkiverad rapport</option>
                      <option value="Arkiverad enkät">Arkiverad enkät</option>
                      <option value="Arbetsmiljöpolicy">Arbetsmiljöpolicy</option>
                      <option value="Personalhandbok">Personalhandbok</option>
                      <option value="Övrig dokumentation">Övrig dokumentation</option>
                    </select>
                    <select
                      value={docDeptFilter}
                      onChange={(e) => setDocDeptFilter(e.target.value)}
                      className="rounded-xl bg-white border border-[#D8CCB6] px-3 py-2 text-xs text-[#1D241C]"
                    >
                      <option value="Alla">Alla avdelningar</option>
                      {availableDepartments.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="border-t border-[#E4DAC7] pt-4 space-y-3">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#4F5B4C]">
                      Lägg till säkert textdokument
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <input
                        type="text"
                        value={newDocTitle}
                        onChange={(e) => setNewDocTitle(e.target.value)}
                        placeholder="Dokumenttitel (t.ex. Arbetsmiljöpolicy 2026)"
                        className="rounded-xl bg-white border border-[#D8CCB6] px-3 py-2 text-xs text-[#1D241C]"
                      />
                      <select
                        value={newDocCategory}
                        onChange={(e) => setNewDocCategory(e.target.value as B2bDocCategory)}
                        className="rounded-xl bg-white border border-[#D8CCB6] px-3 py-2 text-xs text-[#1D241C]"
                      >
                        <option value="Arbetsmiljöpolicy">Arbetsmiljöpolicy</option>
                        <option value="Personalhandbok">Personalhandbok</option>
                        <option value="Arkiverad rapport">Arkiverad rapport</option>
                        <option value="Arkiverad enkät">Arkiverad enkät</option>
                        <option value="Övrig dokumentation">Övrig dokumentation</option>
                      </select>
                      <select
                        value={newDocDept}
                        onChange={(e) => setNewDocDept(e.target.value)}
                        className="rounded-xl bg-white border border-[#D8CCB6] px-3 py-2 text-xs text-[#1D241C]"
                      >
                        <option value="Alla">Alla avdelningar</option>
                        {availableDepartments.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={newDocTags}
                        onChange={(e) => setNewDocTags(e.target.value)}
                        placeholder="Taggar kommaseparerade (t.ex. osa, rehab, onboarding)"
                        className="rounded-xl bg-white border border-[#D8CCB6] px-3 py-2 text-xs text-[#1D241C]"
                      />
                      <label className="flex items-center justify-between rounded-xl bg-white border border-dashed border-[#CBBFA8] px-3 py-2 text-xs text-[#3C4639] cursor-pointer">
                        <span>Ladda upp PDF (max 5 MB) eller textfil (.txt, .md, .csv, .json, .log)</span>
                        <input
                          type="file"
                          accept=".pdf,application/pdf,.txt,.md,.markdown,.csv,.json,.log,text/plain"
                          onChange={(e) => void handleDocumentFileUpload(e.target.files?.[0])}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <textarea
                      rows={4}
                      value={newDocContent}
                      onChange={(e) => setNewDocContent(e.target.value)}
                      placeholder="Klistra in text från arbetsmiljöpolicy, personalhandbok, arkiverad rapport eller annan organisationsdokumentation..."
                      className="w-full rounded-xl bg-white border border-[#D8CCB6] p-3 text-xs text-[#1D241C]"
                    />
                    {docImportError && (
                      <div className="rounded-xl bg-[#FBEAE3] border border-[#E5B8A6] px-3 py-2 text-xs text-[#8A2E12]">
                        {docImportError}
                      </div>
                    )}
                    {docImportNotice && (
                      <div className="rounded-xl bg-[#EBF2E8] border border-[#BFD2B8] px-3 py-2 text-xs text-[#253522]">
                        {docImportNotice}
                      </div>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleAddB2bDocument}
                        className="rounded-xl bg-[#354331] hover:bg-[#2B3728] text-white px-4 py-2 text-xs font-medium"
                      >
                        Spara dokument
                      </button>
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  {lastDeletedDoc && (
                    <div className="rounded-xl bg-[#FDFBF6] border border-[#DFD4BE] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#2E382C]">
                      <span>Senast raderat dokument: <strong>{lastDeletedDoc.title}</strong></span>
                      <button
                        type="button"
                        onClick={handleUndoDeleteDocument}
                        className="rounded-lg bg-[#354331] text-white px-3 py-1 text-xs font-medium hover:bg-[#2B3728]"
                      >
                        Ångra radering
                      </button>
                    </div>
                  )}

                  {(() => {
                    const activeOpenedDoc = allB2bDocuments.find((d) => d.id === selectedDocId) || null;
                    if (!activeOpenedDoc) return null;
                    return (
                      <div className="rounded-2xl bg-[#FDFBF6] border border-[#CBBFA8] p-5 space-y-3 shadow-sm">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E8DEC9] pb-3">
                          <div>
                            <div className="text-[11px] font-medium uppercase tracking-wider text-[#5C6658]">
                              Öppnat dokument · {activeOpenedDoc.category} · {activeOpenedDoc.department} · {activeOpenedDoc.updatedAt}
                            </div>
                            <h3 className="font-serif text-lg font-medium text-[#1D241C] mt-0.5">
                              {activeOpenedDoc.title}
                            </h3>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startEditingDocument(activeOpenedDoc)}
                              className="rounded-lg bg-[#354331] text-white px-3 py-1.5 text-xs font-medium hover:bg-[#2B3728]"
                            >
                              Editera
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedDocId(null)}
                              className="rounded-lg bg-[#EFE7D6] text-[#263024] border border-[#D8CCB6] px-3 py-1.5 text-xs font-medium hover:bg-[#E5DCC8]"
                            >
                              Stäng läsvy
                            </button>
                          </div>
                        </div>
                        <div className="text-xs text-[#252E23] leading-relaxed whitespace-pre-line max-h-80 overflow-y-auto pr-1">
                          {activeOpenedDoc.content}
                        </div>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {activeOpenedDoc.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-md bg-[#EFE7D6] px-2 py-0.5 text-[11px] text-[#3F4A3D]"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  <div className="rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] divide-y divide-[#E8DEC9]">
                    {filteredB2bDocuments.map((doc, index) => {
                      const canReorder = isManagedDocument(doc.id);
                      const isEditing = editingDocId === doc.id;
                      const isConfirmingDelete = confirmDeleteDocId === doc.id;
                      const excerpt =
                        doc.content.length > 170
                          ? `${doc.content.slice(0, 170).trim()}…`
                          : doc.content;

                      return (
                        <div key={doc.id} className="p-4 space-y-3">
                          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-[#5C6658]">
                                <span>{doc.category}</span>
                                <span>·</span>
                                <span>{doc.department}</span>
                                <span>·</span>
                                <span>{doc.updatedAt}</span>
                                {!canReorder && (
                                  <span className="rounded bg-[#EFE7D6] px-1.5 py-0.5 text-[10px] text-[#4B5648] normal-case">
                                    Systemarkiv
                                  </span>
                                )}
                              </div>
                              <h3 className="font-serif text-base font-medium text-[#1D241C] truncate">
                                {doc.title}
                              </h3>
                              <p className="text-xs text-[#3B4538] leading-relaxed">
                                {excerpt}
                              </p>
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {doc.tags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="rounded-md bg-[#EFE7D6] px-2 py-0.5 text-[11px] text-[#3F4A3D]"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => setSelectedDocId(doc.id)}
                                className="rounded-lg bg-[#EFE7D6] hover:bg-[#E4DAC7] text-[#1D241C] border border-[#D8CCB6] px-3 py-1.5 text-xs font-medium"
                              >
                                Öppna
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditingDocument(doc)}
                                className="rounded-lg bg-white hover:bg-[#F3ECE0] text-[#1D241C] border border-[#D8CCB6] px-3 py-1.5 text-xs font-medium"
                              >
                                Editera
                              </button>

                              <select
                                aria-label={`Flytta kategori för ${doc.title}`}
                                value={doc.category}
                                onChange={(e) =>
                                  handleQuickRelocateDocument(
                                    doc,
                                    e.target.value as B2bDocCategory,
                                    doc.department
                                  )
                                }
                                className="rounded-lg bg-white border border-[#D8CCB6] px-2.5 py-1.5 text-xs text-[#1D241C]"
                              >
                                <option value="Arbetsmiljöpolicy">Flytta: Arbetsmiljöpolicy</option>
                                <option value="Personalhandbok">Flytta: Personalhandbok</option>
                                <option value="Arkiverad rapport">Flytta: Arkiverad rapport</option>
                                <option value="Arkiverad enkät">Flytta: Arkiverad enkät</option>
                                <option value="Övrig dokumentation">Flytta: Övrig dokumentation</option>
                              </select>

                              <select
                                aria-label={`Flytta avdelning för ${doc.title}`}
                                value={doc.department}
                                onChange={(e) =>
                                  handleQuickRelocateDocument(doc, doc.category, e.target.value)
                                }
                                className="rounded-lg bg-white border border-[#D8CCB6] px-2.5 py-1.5 text-xs text-[#1D241C]"
                              >
                                <option value="Alla">Avd: Alla</option>
                                {availableDepartments.map((d) => (
                                  <option key={d} value={d}>
                                    Avd: {d}
                                  </option>
                                ))}
                              </select>

                              {canReorder && (
                                <>
                                  <button
                                    type="button"
                                    disabled={index === 0}
                                    onClick={() => handleMoveDocument(doc.id, "up")}
                                    className="rounded-lg bg-white disabled:opacity-40 hover:bg-[#F3ECE0] text-[#1D241C] border border-[#D8CCB6] px-2.5 py-1.5 text-xs font-medium"
                                    title="Flytta upp"
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    disabled={index === filteredB2bDocuments.length - 1}
                                    onClick={() => handleMoveDocument(doc.id, "down")}
                                    className="rounded-lg bg-white disabled:opacity-40 hover:bg-[#F3ECE0] text-[#1D241C] border border-[#D8CCB6] px-2.5 py-1.5 text-xs font-medium"
                                    title="Flytta ner"
                                  >
                                    ↓
                                  </button>
                                  {!isConfirmingDelete ? (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteDocId(doc.id)}
                                      className="rounded-lg bg-[#FBEAE3] hover:bg-[#F5D6C9] text-[#8A2E12] border border-[#E5B8A6] px-3 py-1.5 text-xs font-medium"
                                    >
                                      Radera
                                    </button>
                                  ) : (
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteDocument(doc.id)}
                                        className="rounded-lg bg-[#8A2E12] text-white px-2.5 py-1.5 text-xs font-medium"
                                      >
                                        Bekräfta radera
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteDocId(null)}
                                        className="rounded-lg bg-white border border-[#D8CCB6] px-2.5 py-1.5 text-xs text-[#1D241C]"
                                      >
                                        Avbryt
                                      </button>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          </div>

                          {isEditing && (
                            <div className="rounded-xl bg-[#FDFBF6] border border-[#D8CCB6] p-4 space-y-3">
                              <div className="text-xs font-semibold text-[#1D241C]">
                                {canReorder ? "Redigera dokument" : "Redigera som ny kopia i dokumentbanken"}
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                                <input
                                  type="text"
                                  value={editDocTitle}
                                  onChange={(e) => setEditDocTitle(e.target.value)}
                                  placeholder="Titel"
                                  className="rounded-lg bg-white border border-[#D8CCB6] px-3 py-1.5 text-xs text-[#1D241C]"
                                />
                                <select
                                  value={editDocCategory}
                                  onChange={(e) => setEditDocCategory(e.target.value as B2bDocCategory)}
                                  className="rounded-lg bg-white border border-[#D8CCB6] px-3 py-1.5 text-xs text-[#1D241C]"
                                >
                                  <option value="Arbetsmiljöpolicy">Arbetsmiljöpolicy</option>
                                  <option value="Personalhandbok">Personalhandbok</option>
                                  <option value="Arkiverad rapport">Arkiverad rapport</option>
                                  <option value="Arkiverad enkät">Arkiverad enkät</option>
                                  <option value="Övrig dokumentation">Övrig dokumentation</option>
                                </select>
                                <select
                                  value={editDocDept}
                                  onChange={(e) => setEditDocDept(e.target.value)}
                                  className="rounded-lg bg-white border border-[#D8CCB6] px-3 py-1.5 text-xs text-[#1D241C]"
                                >
                                  <option value="Alla">Alla avdelningar</option>
                                  {availableDepartments.map((d) => (
                                    <option key={d} value={d}>
                                      {d}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <input
                                type="text"
                                value={editDocTags}
                                onChange={(e) => setEditDocTags(e.target.value)}
                                placeholder="Taggar kommaseparerade"
                                className="w-full rounded-lg bg-white border border-[#D8CCB6] px-3 py-1.5 text-xs text-[#1D241C]"
                              />
                              <textarea
                                rows={5}
                                value={editDocContent}
                                onChange={(e) => setEditDocContent(e.target.value)}
                                className="w-full rounded-lg bg-white border border-[#D8CCB6] p-3 text-xs text-[#1D241C]"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingDocId(null)}
                                  className="rounded-lg bg-white border border-[#D8CCB6] px-3 py-1.5 text-xs text-[#1D241C]"
                                >
                                  Avbryt
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveEditedDocument(doc.id)}
                                  className="rounded-lg bg-[#354331] hover:bg-[#2B3728] text-white px-3.5 py-1.5 text-xs font-medium"
                                >
                                  Spara ändringar
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {filteredB2bDocuments.length === 0 && (
                      <div className="p-6 text-xs text-[#5C6658]">
                        Inga dokument matchade nuvarande sökning eller filter.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {orgSubTab === "roller" && (
            <div className="space-y-5">
            <div className="rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-xl font-medium text-[#1D241C]">
                    Organisation – Inbjudningskoder &amp; Roller
                  </h2>
                  <p className="text-xs text-[#5C6658]">
                    Skapa inbjudningskoder för att knyta användare till{" "}
                    {orgName}, hantera aktiva/inaktiva koder och tilldela
                    roller. Aktiv behörighetsroll:{" "}
                    <strong>{currentUserRole}</strong>.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[#4A5547] mb-1">
                      Aktiv behörighetsroll
                    </label>
                    <select
                      aria-label="Aktiv behörighetsroll"
                      value={currentUserRole}
                      onChange={(e) =>
                        setCurrentUserRole(e.target.value as OrgRole)
                      }
                      className="rounded-xl border border-[#D6CCB8] bg-white px-3 py-1.5 text-xs font-medium text-[#1D241C]"
                    >
                      <option value="Admin">Admin</option>
                      <option value="HR / Arbetsmiljö">
                        HR / Arbetsmiljö
                      </option>
                      <option value="Chef / Teamledare">
                        Chef / Teamledare
                      </option>
                      <option value="Moderator">Moderator</option>
                      <option value="Medarbetare">Medarbetare</option>
                    </select>
                  </div>
                  <div className="w-56">
                    <label className="block text-[11px] font-medium text-[#4A5547] mb-1">
                      Organisationsnamn
                    </label>
                    <input
                      type="text"
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-1.5 text-xs text-[#1D241C]"
                    />
                  </div>
                </div>
              </div>

              <form
                onSubmit={handleCreateInviteCode}
                className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Avdelning
                  </label>
                  <select
                    value={inviteDept}
                    onChange={(e) => setInviteDept(e.target.value)}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  >
                    {availableDepartments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Roll vid anslutning
                  </label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as OrgRole)}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  >
                    <option value="Medarbetare">Medarbetare</option>
                    <option value="Chef / Teamledare">Chef / Teamledare</option>
                    <option value="Moderator">Moderator</option>
                    <option value="HR / Arbetsmiljö">HR / Arbetsmiljö</option>
                    <option value="Admin">Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Max antal platser
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={inviteMaxUses}
                    onChange={(e) => setInviteMaxUses(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A3328] mb-1">
                    Giltig till
                  </label>
                  <input
                    type="date"
                    value={inviteExpiresLabel}
                    onChange={(e) => setInviteExpiresLabel(e.target.value)}
                    className="w-full rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!isOrgAdmin}
                  title={!isOrgAdmin ? "Endast org_admin kan skapa promocodes" : undefined}
                  className="rounded-xl bg-[#3D4C39] hover:bg-[#313E2E] disabled:opacity-50 text-white px-4 py-2 text-xs font-medium h-[34px]"
                >
                  + Skapa promocode
                </button>
              </form>

              <form
                onSubmit={handleRedeemInviteCode}
                className="rounded-xl bg-[#F6F1E6] border border-[#E2D7C3] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="text-xs text-[#3D463A]">
                  <strong>Verifiera / lös in kod:</strong> Testar kvot (
                  <code className="bg-white px-1.5 py-0.5 rounded">
                    usesCount/maxUses
                  </code>
                  ) och inaktiverar koden automatiskt om taket nås.
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={redeemCodeInput}
                    onChange={(e) => setRedeemCodeInput(e.target.value)}
                    placeholder="Ex: FALK-PROD-2026"
                    className="rounded-lg border border-[#D4C9B3] bg-white px-3 py-1.5 text-xs text-[#1D241C]"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-[#3D4C39] hover:bg-[#313E2E] text-white px-3 py-1.5 text-xs font-medium"
                  >
                    Lös in kod
                  </button>
                </div>
              </form>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-serif text-base font-medium text-[#1D241C]">
                    Inbjudningskoder ({filteredInvites.length})
                  </h3>
                  <div className="flex items-center gap-1.5 text-xs">
                    {(
                      [
                        ["alla", `Alla (${inviteCodes.length})`],
                        [
                          "aktiva",
                          `Aktiva (${inviteCodes.filter((i) => i.active).length})`,
                        ],
                        [
                          "inaktiva",
                          `Inaktiva (${
                            inviteCodes.filter((i) => !i.active).length
                          })`,
                        ],
                      ] as const
                    ).map(([fk, fl]) => (
                      <button
                        key={fk}
                        type="button"
                        onClick={() => setInviteFilter(fk)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                          inviteFilter === fk
                            ? "bg-[#3D4C39] text-white"
                            : "bg-white border border-[#D6CCB8] text-[#283126]"
                        }`}
                      >
                        {fl}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredInvites.map((inv) => (
                  <div
                    key={inv.id}
                    className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded-md bg-[#EFE6D5] px-2.5 py-0.5 text-xs font-semibold text-[#1D241C]">
                          {inv.code}
                        </code>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                            inv.active
                              ? "bg-[#E6EFE0] text-[#2F422B]"
                              : "bg-[#EFEAE2] text-[#6E766B]"
                          }`}
                        >
                          {inv.active ? "Aktiv" : "Inaktiv"}
                        </span>
                        <span className="text-xs font-medium text-[#2A3328]">
                          Roll: {inv.role}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#646E60]">
                        Avdelning: {inv.department} · Använd: {inv.usesCount}/
                        {inv.maxUses} · Giltig till {inv.expiresLabel}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleInviteCodeActive(inv.id)}
                      className="rounded-lg border border-[#D4C9B3] bg-white hover:bg-[#F3ECE0] px-3 py-1.5 text-xs font-medium text-[#1D241C]"
                    >
                      {inv.active ? "Inaktivera" : "Aktivera"}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-3">
              <h3 className="font-serif text-lg font-medium text-[#1D241C]">
                Roller &amp; behörigheter i organisationen
              </h3>
              <div className="space-y-2.5">
                {members.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#1D241C]">
                        {m.name}
                      </div>
                      <div className="text-xs text-[#646E60]">
                        {m.department} · Senast aktiv: {m.lastActive}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="text-xs text-[#545E51]">Roll:</label>
                      <select
                        aria-label={`Roll för ${m.name}`}
                        value={m.role}
                        onChange={(e) =>
                          handleChangeMemberRole(m.id, e.target.value as OrgRole)
                        }
                        className="rounded-lg border border-[#D4C9B3] bg-white px-3 py-1.5 text-xs font-medium text-[#1D241C]"
                      >
                        <option value="Admin">Admin</option>
                        <option value="HR / Arbetsmiljö">
                          HR / Arbetsmiljö
                        </option>
                        <option value="Chef / Teamledare">
                          Chef / Teamledare
                        </option>
                        <option value="Moderator">Moderator</option>
                        <option value="Medarbetare">Medarbetare</option>
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            </div>
            )}
          </div>
        )}

        {/* VY 8: INSTÄLLNINGAR & INTEGRITETSLOGG */}
        {activeNav === "installningar" && (
          <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-4 h-fit">
              <h2 className="font-serif text-xl font-medium text-[#1D241C]">
                Inställningar &amp; Supabase-status
              </h2>
              <div className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-3.5 text-xs space-y-1 text-[#3B4538]">
                <div>
                  <strong>Synkläge:</strong> {supabaseAuth.syncStatus}
                </div>
                <div>
                  <strong>Aktivt B2B-säte (RPC):</strong>{" "}
                  {supabaseAuth.hasActiveSeat ? "Ja" : "Nej / ej verifierat"}
                </div>
                <div>
                  <strong>Session:</strong>{" "}
                  {supabaseAuth.email ?? "Ingen aktiv användarsession i klienten"}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#2A3328] mb-1">
                  Anonymitetströskel (minsta antal svar per grupp)
                </label>
                <input
                  type="number"
                  min={3}
                  max={25}
                  value={anonymityThreshold}
                  onChange={(e) =>
                    setAnonymityThreshold(Number(e.target.value))
                  }
                  className="w-32 rounded-xl border border-[#D6CCB8] bg-white px-3 py-2 text-xs text-[#1D241C]"
                />
              </div>
              <label className="flex items-center gap-2.5 text-xs text-[#1D241C]">
                <input
                  type="checkbox"
                  checked={autoReminders}
                  onChange={(e) => setAutoReminders(e.target.checked)}
                  className="rounded border-[#C9BEA8]"
                />
                <span>Skicka automatiska påminnelser inför enkätslut</span>
              </label>
              <button
                type="button"
                onClick={() =>
                  triggerBanner("Portalinställningar sparade lokalt.")
                }
                className="rounded-xl bg-[#3D4C39] text-white px-4 py-2 text-xs font-medium hover:bg-[#313E2E]"
              >
                Spara inställningar
              </button>
            </div>

            <div className="lg:col-span-6 rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-3">
              <h3 className="font-serif text-lg font-medium text-[#1D241C]">
                Revisions- &amp; anonymitetslogg
              </h3>
              <div className="space-y-2.5">
                {auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px] text-[#667062]">
                      <span>{log.timestamp}</span>
                      <span>{log.actor}</span>
                    </div>
                    <div className="font-medium text-[#1D241C]">{log.event}</div>
                    <div className="text-[11px] text-[#4C5649]">
                      {log.privacyNote}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* VY 9: HJÄLP & SUPPORT */}
        {activeNav === "hjalp-support" && (
          <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-5 max-w-5xl">
            <div className="lg:col-span-7 rounded-2xl bg-[#354331] text-white border border-[#2A3627] p-5 gap-3 shadow-sm flex flex-col min-h-[460px] lg:h-[calc(100dvh-16rem)] mb-6">
              <div className="text-[10px] uppercase tracking-widest text-[#D5E1CE] font-semibold shrink-0">
                FALK-Assistent
              </div>
              <p className="text-xs text-[#F2F6EE] leading-relaxed shrink-0">
                FALK kan hjälpa dig med frågor om enkäter, samtal, resultat organisationer, roller och inbjudningskoder.
              </p>
              <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1">
                {b2bHelpMessages.map((m, idx) => (
                  <div
                    key={idx}
                    className={m.role === "user"
                      ? "rounded-xl bg-[#C97A4B] text-[#F9F6F0] px-3 py-2 text-sm whitespace-pre-line ml-auto max-w-[85%]"
                      : "rounded-xl bg-[#293527]/90 text-[#F4F0E6] border border-[#475943] px-3 py-2 text-sm whitespace-pre-line"}
                  >
                    {m.text}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5 shrink-0">
                {[
                  "Hur fungerar enkäter och utskick?",
                  "Hur skyddas anonymitet i resultat?",
                  "Hur hanterar jag roller och koder?",
                ].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void handleB2bHelpSubmit(q)}
                    className="rounded-lg bg-white/15 hover:bg-white/25 px-2.5 py-1 text-[11px] text-white transition"
                  >
                    {q}
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => { e.preventDefault(); void handleB2bHelpSubmit(); }}
                className="flex items-center gap-2 pt-2 border-t border-white/15 mt-auto shrink-0"
              >
                <input
                  type="text"
                  value={b2bHelpInput}
                  onChange={(e) => setB2bHelpInput(e.target.value)}
                  placeholder="Ställ en fråga till FALK om B2B..."
                  className="flex-1 rounded-xl bg-white/15 border border-white/25 px-3 py-2 text-xs text-white placeholder:text-[#EDF3E9] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={b2bHelpBusy}
                  className="rounded-xl bg-[#C27852] hover:bg-[#B06743] text-white px-3.5 py-2 text-xs font-medium shrink-0"
                >
                  Fråga FALK
                </button>
              </form>
            </div>

            <div className="lg:col-span-5 rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-5 space-y-3 self-start">
              <h2 className="font-serif text-xl font-medium text-[#1D241C]">
                Hjälp utan FALK
              </h2>
              <p className="text-xs text-[#3D463A] leading-relaxed">
                Vill du ha hjälp utan att blanda in FALK kan du kontakta supporten på{" "}
                <a
                  href="mailto:supprt@wayjs.com"
                  className="font-semibold underline text-[#1F331E]"
                >
                  supprt@wayjs.com
                </a>
                .
              </p>
              <p className="text-xs text-[#545E51]">
                Snabböversikt över portalen moduler och integrationer:
              </p>
              <ul className="list-disc pl-5 text-xs text-[#3D463A] space-y-1">
                <li>
                  Skapa enkäter, trygghetsenkät, arbetsmiljöenkät, psykosocialenkät eller ledarskap.
                </li>
                <li>
                  Hantera medarbetarsamtal, pulssamtal och lönesamtal eller ta hjälp av moderatorn.
                </li>
                <li>
                  Följ sammanlagt mående i organisationen, enkäter och samtal.
                </li>
                <li>
                  Skapa, lös in och hantera aktiva/inaktiva inbjudningskoder och roller.
                </li>
              </ul>
              <p className="text-xs text-[#3D463A] leading-relaxed">
                Fråga eller säg till FALK vad du önskar att få hjälp med.
              </p>
            </div>
          </div>
        )}
      </main>

      <B2bFloatingAssistant
        messages={b2bHelpMessages}
        input={b2bHelpInput}
        busy={b2bHelpBusy}
        isAuthenticated={true}
        quickPrompts={[
          "Hur fungerar enkäter och utskick?",
          "Hur skyddas anonymitet i resultat?",
          "Hur hanterar jag roller och koder?",
        ]}
        onQuickPrompt={(q) => void handleB2bHelpSubmit(q)}
        onInputChange={setB2bHelpInput}
        onSubmit={handleB2bHelpSubmit}
        onResetChat={() => setB2bHelpMessages([])}
      />
    </div>
  );
}
