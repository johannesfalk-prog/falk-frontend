"use client";

import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { publishDispatchReminder } from "@/lib/b2bReminderBridge";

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
  overview: "/api/b2b/v2/overview",
  surveys: "/api/b2b/v2/surveys",
  dispatchSurvey: "/api/b2b/v2/surveys/dispatch",
  conversations: "/api/b2b/v2/conversations",
  moderatorSession: "/moderator?context=b2b",
  seatCheckRpc: "user_has_active_b2b_seat",
  analytics: "/api/b2b/v2/analytics/aggregated",
  actions: "/api/b2b/v2/actions",
  organizationInvites: "/api/b2b/v2/organization/invites",
  organizationRoles: "/api/b2b/v2/organization/roles",
  exportReport: "/api/b2b/v2/reports/export",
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
    participantRole: "Teamledare & medarbetare (aggregerad puls)",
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
      "Sammanfattning publicerad med anonymitetströskel ≥ 5 svar.",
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
    event: "Aggregerad analys visad för samtliga avdelningar",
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

        const { data: orgRows, error: orgErr } = await supabase
          .from("org_members")
          .select("id, status, role")
          .eq("user_id", user.id)
          .limit(5);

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
            if (activeAlt) memberFound = true;
          }
        }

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

        let seatActive = memberFound;
        try {
          const { data: seatRpc, error: seatErr } = await supabase.rpc(
            "user_has_active_b2b_seat",
            { p_user_id: user.id }
          );
          if (!seatErr && seatRpc === true) {
            seatActive = true;
          }
        } catch {
          // Behåll medlemsstatus om RPC inte är tillgänglig
        }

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

  // Dynamisk beräkning av avdelningsanalys kopplad till enkäter, samtal, åtgärder och inlösta koder
  const dynamicDeptAnalysis = useMemo(() => {
    return BASE_DEPT_METRICS.map((dept) => {
      const deptSurveys = surveys.filter((s) => s.department === dept.department);
      const deptConversations = conversations.filter(
        (c) => c.department === dept.department
      );
      const deptActions = actions.filter((a) => a.department === dept.department);
      const redeemedExtra = inviteCodes
        .filter((inv) => inv.department === dept.department)
        .reduce((acc, inv) => acc + Math.max(0, inv.usesCount - 4), 0);

      const actionLift =
        deptActions.reduce((acc, a) => acc + a.progress / 100, 0) * 0.12;
      const surveyLift = Math.max(0, deptSurveys.length - 1) * 0.08;
      const convLift = Math.max(0, deptConversations.length - 1) * 0.06;

      const clampScore = (v: number) =>
        Number(Math.min(9.9, Math.max(1.0, v)).toFixed(1));

      const safetyIndex = clampScore(
        dept.baseSafety + actionLift * 0.7 + surveyLift
      );
      const workEnvIndex = clampScore(
        dept.baseWorkEnv + actionLift + surveyLift * 0.6
      );
      const psychScore = clampScore(
        dept.basePsych + actionLift * 0.9 + convLift
      );
      const leadershipScore = clampScore(
        dept.baseLeadership + convLift * 0.8 + actionLift * 0.4
      );
      const wellbeingScore = clampScore(
        (safetyIndex + workEnvIndex + psychScore + leadershipScore) / 4
      );

      const linkedAccounts = Math.max(1, dept.baseAccounts + redeemedExtra);
      const conversationRate = Math.min(
        100,
        dept.baseConvRate + Math.max(0, deptConversations.length - 1) * 3
      );

      const riskLevel: "Låg" | "Medel" =
        wellbeingScore < 7.6 || psychScore < 7.2 ? "Medel" : "Låg";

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
        collectiveNote: dept.collectiveNote,
        surveysCount: deptSurveys.length,
        actionsCount: deptActions.length,
      };
    });
  }, [surveys, conversations, actions, inviteCodes]);

  const activeSurveysCount = useMemo(
    () => surveys.filter((s) => s.status === "Aktiv").length,
    [surveys]
  );

  const overallResponseRate = useMemo(() => {
    if (surveys.length === 0) return 0;
    const totalResp = surveys.reduce((acc, s) => acc + s.responsesCount, 0);
    const totalTarget = surveys.reduce(
      (acc, s) => acc + Math.max(1, s.targetCount),
      0
    );
    return Math.round((totalResp / totalTarget) * 100);
  }, [surveys]);

  const dynamicSafetyIndex = useMemo(() => {
    const avg =
      dynamicDeptAnalysis.reduce((acc, r) => acc + r.safetyIndex, 0) /
      Math.max(1, dynamicDeptAnalysis.length);
    return Number(avg.toFixed(1));
  }, [dynamicDeptAnalysis]);

  const dynamicWorkEnvScore = useMemo(() => {
    const avg =
      dynamicDeptAnalysis.reduce((acc, r) => acc + r.workEnvIndex, 0) /
      Math.max(1, dynamicDeptAnalysis.length);
    return Math.round(avg * 10);
  }, [dynamicDeptAnalysis]);

  const dynamicWorkEnvLabel = useMemo(() => {
    if (dynamicWorkEnvScore >= 75) return "God";
    if (dynamicWorkEnvScore >= 60) return "Stabil";
    return "Behöver stöd";
  }, [dynamicWorkEnvScore]);

  const series = PERIOD_SERIES[periodKey];

  const handleSelectCategoryTemplate = (cat: SurveyCategory) => {
    setBuilderCategory(cat);
    setBuilderTitle(`${cat} – ${builderDepartment}`);
    setBuilderQuestions(CATEGORY_STARTER_QUESTIONS[cat].map((q) => ({ ...q })));
    setEditingQuestionId(null);
    triggerBanner(`Laddade frågemall för ${cat}.`);
  };

  const buildQuestionFromInput = (
    type: QuestionType,
    prompt: string,
    optionsList: string[],
    matrixList: string[]
  ): SurveyQuestionItem => {
    return {
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      prompt: prompt.trim(),
      required: true,
      options:
        type === "flerval_ett" ||
        type === "flerval_flera" ||
        type === "ranking"
          ? optionsList.length > 0
            ? optionsList
            : ["Alternativ 1", "Alternativ 2", "Annat (ange)"]
          : type === "matris"
          ? optionsList.length > 0
            ? optionsList
            : ["Instämmer inte", "Delvis", "Instämmer helt"]
          : type === "skala"
          ? ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]
          : [],
      matrixRows:
        type === "matris"
          ? matrixList.length > 0
            ? matrixList
            : ["Påstående 1", "Påstående 2"]
          : [],
      scaleMinLabel: newQScaleMin || "1 = Lågt",
      scaleMaxLabel: newQScaleMax || "10 = Högt",
      maxSelections:
        type === "flerval_flera" ? Math.max(1, newQMaxSelections) : undefined,
      consentNote: type === "datum_tid_kontakt" ? newQConsentNote : undefined,
    };
  };

  const handleAddQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQPrompt.trim()) return;
    const opts = newQOptionsText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const rows = newQMatrixRowsText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const created = buildQuestionFromInput(newQType, newQPrompt, opts, rows);
    setBuilderQuestions((prev) => [...prev, created]);
    setNewQPrompt("");
    triggerBanner(`Fråga tillagd (${QUESTION_TYPE_META[newQType].shortLabel}).`);
  };

  const startInlineEditQuestion = (q: SurveyQuestionItem) => {
    setEditingQuestionId(q.id);
    setEditQPrompt(q.prompt);
    setEditQRequired(q.required);
    setEditQOptionsText(q.options.join("\n"));
    setEditQMatrixRowsText(q.matrixRows.join("\n"));
  };

  const saveInlineEditQuestion = (qId: string) => {
    if (!editQPrompt.trim()) return;
    const nextOpts = editQOptionsText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const nextRows = editQMatrixRowsText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    setBuilderQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== qId) return q;
        return {
          ...q,
          prompt: editQPrompt.trim(),
          required: editQRequired,
          options: q.type === "skala" ? q.options : nextOpts,
          matrixRows: q.type === "matris" ? nextRows : q.matrixRows,
        };
      })
    );
    setEditingQuestionId(null);
    triggerBanner("Frågan uppdaterades i utkastet.");
  };

  const handleRemoveBuilderQuestion = (qId: string) => {
    if (editingQuestionId === qId) setEditingQuestionId(null);
    setBuilderQuestions((prev) => prev.filter((q) => q.id !== qId));
  };

  const handleMoveBuilderQuestion = (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= builderQuestions.length) return;
    setBuilderQuestions((prev) => {
      const next = [...prev];
      const temp = next[idx];
      next[idx] = next[targetIdx];
      next[targetIdx] = temp;
      return next;
    });
  };

  const handleApplyFalkSuggestedQuestion = (
    sug: NonNullable<FalkAssistantMessage["suggestedQuestion"]>
  ) => {
    const item = buildQuestionFromInput(
      sug.type,
      sug.prompt,
      sug.options ?? [
        "Instämmer inte alls",
        "Delvis",
        "Instämmer till stor del",
        "Instämmer helt",
      ],
      sug.matrixRows ?? [
        "Vi har utrymme för återhämtning efter intensiva leveranser",
        "Vi får tydlig feedback och stöd i vardagen",
      ]
    );
    setBuilderQuestions((prev) => [...prev, item]);
    triggerBanner(`FALK lade till frågan i ${builderCategory}.`);
  };

  const handleFalkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = falkInput.trim();
    if (!raw) return;

    const lower = raw.toLowerCase();
    const userMsg: FalkAssistantMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: raw,
    };

    let replyText = "";
    let suggested: FalkAssistantMessage["suggestedQuestion"] | undefined;
    let followUps: string[] = [];

    if (
      lower.includes("matris") ||
      lower.includes("rutnät") ||
      lower.includes("återhämtning")
    ) {
      replyText = `För ${builderDepartment} inom ${builderCategory} rekommenderar jag en kompakt matrisfråga (max 2–3 rader så respondenter inte kryssar slentrianmässigt). Jag har tagit fram ett förslag du kan lägga till direkt.`;
      suggested = {
        type: "matris",
        prompt: `Hur väl stämmer följande påståenden för ${builderDepartment}?`,
        options: ["Sällan", "Ibland", "Ofta", "Alltid"],
        matrixRows: [
          "Jag får tillräcklig återhämtning mellan arbetsinsatser",
          "Vi har rimliga tidsramar för våra uppdrag",
        ],
      };
      followUps = [
        "Ska vi även lägga till en kort fritextfråga sist som frågar vad som skulle avlasta mest?",
        "Vill du rikta frågan mot en specifik period eller ett kommande projekt?",
      ];
    } else if (
      lower.includes("ledarskap") ||
      lower.includes("chef") ||
      lower.includes("skärp")
    ) {
      replyText = `För att skärpa ledarskapsdimensionen i "${builderTitle}" föreslår jag en 1–10-skala med tydliga ytterpunkter och en prioritering (ranking) av vad medarbetarna behöver mest från ledarskapet.`;
      suggested = {
        type: "skala",
        prompt: `Hur tydligt är stödet och förväntningarna från ledarskapet i ${builderDepartment} just nu?`,
      };
      followUps = [
        "Ska vi koppla detta direkt till ett kommande medarbetarsamtal eller pulssamtal?",
        "Vilket beteende i ledarskapet är viktigast att följa upp först?",
      ];
    } else if (
      lower.includes("optimera") ||
      lower.includes("granska") ||
      lower.includes("förbättra")
    ) {
      const qCount = builderQuestions.length;
      const hasOpen = builderQuestions.some((q) => q.type === "fritext");
      replyText = `Jag har granskat ditt utkast (${qCount} frågor för ${builderDepartment}). ${
        qCount > 7
          ? "Enkäten börjar bli ganska lång – överväg att slå ihop liknande frågor för högre svarsfrekvens."
          : "Längden är väl avvägd för god svarsfrekvens."
      } ${
        hasOpen
          ? "Bra att fritext finns med som fördjupning."
          : "Tips: lägg gärna till en kort fritextfråga sist för oväntade insikter."
      }`;
      suggested = {
        type: "fritext",
        prompt: `Vad är det viktigaste vi bör förbättra i ${builderDepartment} under kommande månad?`,
      };
      followUps = [
        "Är alla svarsalternativ ömsesidigt uteslutande utan överlapp?",
        "Behöver någon fråga ha ett datum/tid-fält för frivillig uppföljning?",
      ];
    } else {
      replyText = `Jag bollar gärna vidare kring "${raw}" för ${builderDepartment} (${builderCategory}). Här är ett konkret frågeförslag som du kan skicka in i byggaren med ett klick:`;
      suggested = {
        type: "flerval_ett",
        prompt: `Hur upplever du ${raw.slice(0, 70)} i ${builderDepartment}?`,
        options: [
          "Fungerar mycket bra",
          "Fungerar okej men kan förbättras",
          "Behöver åtgärdas",
          "Annat (ange)",
        ],
      };
      followUps = [
        "Ska frågan vara obligatorisk eller frivillig för respondenterna?",
        "Vill du skicka ut enkäten till hela avdelningen eller starta med ett pilotteam?",
      ];
    }

    const falkMsg: FalkAssistantMessage = {
      id: `f-${Date.now() + 1}`,
      role: "falk",
      text: replyText,
      suggestedQuestion: suggested,
      followUpQuestions: followUps,
    };

    setFalkMessages((prev) => [...prev, userMsg, falkMsg]);
    setFalkInput("");
  };

  const handleDispatchSurveyToDepartment = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!canRunSurveysAndActions(currentUserRole)) {
      triggerBanner(
        `Din roll (${currentUserRole}) saknar behörighet att skicka ut enkäter. Växla roll under Organisation eller Inställningar.`
      );
      return;
    }

    const cleanTitle =
      builderTitle.trim() || `${builderCategory} – ${builderDepartment}`;
    const validQuestions =
      builderQuestions.length > 0
        ? builderQuestions
        : CATEGORY_STARTER_QUESTIONS[builderCategory];

    const accentMap: Record<SurveyCategory, B2BSurvey["accent"]> = {
      Trygghetsenkät: "olive",
      Arbetsmiljöenkät: "sage",
      Psykosocialenkät: "terracotta",
      Ledarskap: "olive",
    };
    const iconMap: Record<SurveyCategory, B2BSurvey["iconKind"]> = {
      Trygghetsenkät: "shield",
      Arbetsmiljöenkät: "leaf",
      Psykosocialenkät: "users",
      Ledarskap: "shield",
    };

    const targetNum = Math.max(anonymityThreshold, Number(builderTarget) || 25);
    const initialResponses = Math.max(
      anonymityThreshold,
      Math.round(targetNum * 0.15)
    );
    const rate = Math.min(100, Math.round((initialResponses / targetNum) * 100));
    const nowLabel = new Date().toISOString().slice(0, 16).replace("T", " ");
    const token = `FALK-${builderCategory.slice(0, 4).toUpperCase()}-${Math.random()
      .toString(36)
      .slice(2, 7)
      .toUpperCase()}`;

    const created: B2BSurvey = {
      id: `srv-${Date.now()}`,
      title: cleanTitle,
      category: builderCategory,
      department: builderDepartment,
      periodLabel: `Utskickad till ${builderDepartment} · Slutdatum ${builderDeadline}`,
      responseRate: rate,
      responsesCount: initialResponses,
      targetCount: targetNum,
      status: "Aktiv",
      accent: accentMap[builderCategory],
      iconKind: iconMap[builderCategory],
      questions: validQuestions,
      lastDispatchedAt: nowLabel,
      shareToken: token,
    };

    const synced = await syncRowToSupabaseTable("b2b_surveys", {
      id: created.id,
      title: created.title,
      category: created.category,
      department: created.department,
      period_label: created.periodLabel,
      response_rate: created.responseRate,
      responses_count: created.responsesCount,
      target_count: created.targetCount,
      status: created.status,
      questions: created.questions,
      last_dispatched_at: created.lastDispatchedAt,
      share_token: created.shareToken,
      created_by: supabaseAuth.userId,
    });

    if (synced) {
      setSupabaseAuth((prev) => ({ ...prev, syncStatus: "Synkad (Supabase)" }));
    }

    await publishDispatchReminder({
      id: `rem-srv-${created.id}`,
      kind: "survey",
      title: created.title,
      summary: `${created.category} (${created.questions.length} frågor) · Svarstid till ${builderDeadline}`,
      department: builderDepartment,
      senderLabel: `${orgName} (${currentUserRole})`,
      targetUrl: `/enkat/${token}`,
      deadlineIso: builderDeadline ? `${builderDeadline}T23:59:59` : null,
      createdAt: new Date().toISOString(),
    });

    setSurveys((prev) => [created, ...prev]);
    appendAuditLog(
      `Enkäten "${created.title}" skickades ut till avdelningen ${builderDepartment}${
        synced ? " (synkad till Supabase)" : " (lokalt sparad)"
      }`,
      `Påminnelse skapad med länk /enkat/${token}; anonymitetströskel ≥ ${anonymityThreshold} svar aktiv.`
    );
    setActiveNav("enkater");
    triggerBanner(
      `Enkäten "${created.title}" skickades ut till ${builderDepartment} och lades i påminnelser!`
    );
  };

  const handleCopyShareLink = (survey: B2BSurvey) => {
    const code = survey.shareToken || `FALK-${survey.id.toUpperCase()}`;
    const origin =
      typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "";
    const linkText = `${origin}/enkat/${code}`;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(linkText).catch(() => {});
    }
    triggerBanner(`Svarslänk kopierad: ${linkText}`);
  };

  const handleToggleSurveyStatus = async (id: string) => {
    let updatedSurvey: B2BSurvey | null = null;
    setSurveys((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const nextStatus: SurveyStatus =
          s.status === "Aktiv"
            ? "Avslutad"
            : s.status === "Avslutad"
            ? "Utkast"
            : "Aktiv";
        updatedSurvey = { ...s, status: nextStatus };
        return updatedSurvey;
      })
    );
    setOpenMenuSurveyId(null);
    if (updatedSurvey) {
      const u = updatedSurvey as B2BSurvey;
      await syncRowToSupabaseTable("b2b_surveys", {
        id: u.id,
        status: u.status,
      });
    }
    triggerBanner("Enkätstatus uppdaterad.");
  };

  const handleCreateConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convTopic.trim()) return;
    const defaultChecklistByType: Record<ConversationType, string[]> = {
      Medarbetarsamtal: [
        "Gå igenom rolltydlighet, ansvar och långsiktig utveckling",
        "Stäm av arbetsbelastning och stöd i vardagen",
      ],
      Pulssamtal: [
        "Följ upp aktuellt pulsläge och kortsiktiga hinder",
        "Bestäm 1–2 konkreta justeringar till nästa vecka",
      ],
      Lönesamtal: [
        "Utgå från tydliga lönekriterier, ansvar och bidrag",
        "Dokumentera överenskomna förväntningar och uppföljningsdatum",
      ],
    };

    const created: B2BConversation = {
      id: `conv-${Date.now()}`,
      type: activeConvType,
      topic: convTopic.trim(),
      department: convDept,
      participantRole: convParticipantRole.trim() || "Medarbetare & chef",
      facilitator: convFacilitator.trim() || "Jessica Lind",
      dateLabel: convDateLabel.trim() || "Snart",
      status: "Planerat",
      prepChecklist: defaultChecklistByType[activeConvType],
      summary:
        convSummary.trim() ||
        `${activeConvType} planerat för ${convDept} med fokus på struktur, tydlighet och uppföljning.`,
    };

    const synced = await syncRowToSupabaseTable("b2b_conversations", {
      id: created.id,
      type: created.type,
      topic: created.topic,
      department: created.department,
      participant_role: created.participantRole,
      facilitator: created.facilitator,
      date_label: created.dateLabel,
      status: created.status,
      summary: created.summary,
      created_by: supabaseAuth.userId,
    });

    await publishDispatchReminder({
      id: `rem-conv-${created.id}`,
      kind: "conversation_invite",
      title: `${activeConvType}: ${created.topic}`,
      summary: `${created.summary} · Tid: ${created.dateLabel} · Samtalsledare: ${created.facilitator}`,
      department: convDept,
      senderLabel: `${orgName} (${currentUserRole})`,
      targetUrl: `/moderator?context=b2b&conversation=${encodeURIComponent(created.id)}`,
      createdAt: new Date().toISOString(),
    });

    setConversations((prev) => [created, ...prev]);
    setConvTopic("");
    setConvSummary("");
    appendAuditLog(
      `${activeConvType} "${created.topic}" skapades för ${convDept}${
        synced ? " (synkad till Supabase)" : ""
      }`,
      "Kallelse skickad till påminnelser med länk till samtals-/moderatorrum."
    );
    triggerBanner(`${activeConvType} tillagt för ${convDept} och skickat till påminnelser.`);
  };

  const handleAdvanceConversationStatus = async (id: string) => {
    let nextItem: B2BConversation | null = null;
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const next: B2BConversation["status"] =
          c.status === "Planerat"
            ? "Pågår"
            : c.status === "Pågår"
            ? "Genomfört"
            : "Planerat";
        nextItem = { ...c, status: next };
        return nextItem;
      })
    );
    if (nextItem) {
      const n = nextItem as B2BConversation;
      await syncRowToSupabaseTable("b2b_conversations", {
        id: n.id,
        status: n.status,
      });
    }
    triggerBanner("Samtalsstatus uppdaterad.");
  };

  const handleOpenModerator = (dept?: string) => {
    if (dept) setModeratorDept(dept);
    setModeratorOpen(true);
    setActiveNav("samtal");
  };

  const handleAddModeratorPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!moderatorPromptInput.trim()) return;
    setModeratorNotes((prev) => [moderatorPromptInput.trim(), ...prev]);
    setModeratorPromptInput("");
    triggerBanner("Moderatorsfråga tillagd i aktiv session.");
  };

  const handleAddActionItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newActionTitle.trim()) return;
    const created: B2BActionItem = {
      id: `act-${Date.now()}`,
      title: newActionTitle.trim(),
      department: newActionDept,
      sourceArea: "B2B Resultat & uppföljning",
      owner: newActionOwner.trim() || supabaseAuth.email || "Ej tilldelad",
      dueDate: newActionDueDate || "2027-02-15",
      progress: 15,
      expectedLift: newActionLift.trim() || "+0,3 i berört index",
      status: "Pågående",
      checkInNote: "Åtgärd skapad och kopplad till avdelningens uppföljning.",
    };

    await syncRowToSupabaseTable("b2b_actions", {
      id: created.id,
      title: created.title,
      department: created.department,
      source_area: created.sourceArea,
      owner: created.owner,
      due_date: created.dueDate,
      progress: created.progress,
      expected_lift: created.expectedLift,
      status: created.status,
      check_in_note: created.checkInNote,
      created_by: supabaseAuth.userId,
    });

    setActions((prev) => [created, ...prev]);
    setNewActionTitle("");
    triggerBanner(`Ny åtgärd skapad för ${newActionDept}.`);
  };

  const handleCreateInviteCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canInviteRole(currentUserRole, inviteRole)) {
      triggerBanner(
        `Rollen ${currentUserRole} får inte bjuda in till ${inviteRole}. Endast organisationsadmin kan bjuda in till chef eller admin.`
      );
      return;
    }
    const effectiveInviteDept = isOrgAdminRole(currentUserRole)
      ? inviteDept
      : convDept || DEPARTMENTS[0];

    const deptSlug = inviteDept
      .replace(/[^A-Za-zÅÄÖåäö]/g, "")
      .slice(0, 4)
      .toUpperCase()
      .replace("Å", "A")
      .replace("Ä", "A")
      .replace("Ö", "O");
    const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    const codeStr = `FALK-${deptSlug || "ORG"}-${rand}`;
    const created: InviteCodeItem = {
      id: `inv-${Date.now()}`,
      code: codeStr,
      department: effectiveInviteDept,
      role: inviteRole,
      createdAt: new Date().toISOString().slice(0, 10),
      expiresLabel: inviteExpiresLabel || "2027-06-30",
      usesCount: 0,
      maxUses: Math.max(1, Number(inviteMaxUses) || 10),
      active: true,
    };

    await syncRowToSupabaseTable("b2b_invite_codes", {
      id: created.id,
      code: created.code,
      department: created.department,
      role: created.role,
      expires_label: created.expiresLabel,
      uses_count: created.usesCount,
      max_uses: created.maxUses,
      active: created.active,
      created_by: supabaseAuth.userId,
    });

    setInviteCodes((prev) => [created, ...prev]);
    appendAuditLog(
      `Skapade inbjudningskod ${codeStr} (${inviteRole}, ${inviteDept})`,
      "Koden kopplar nya användare till organisationen utan att exponera känslig data."
    );
    triggerBanner(`Inbjudningskod ${codeStr} skapad och aktiv.`);
  };

  const handleToggleInviteCodeActive = async (id: string) => {
    if (!canManageOrgAndRoles(currentUserRole)) {
      triggerBanner(
        `Endast Admin eller HR / Arbetsmiljö kan ändra kodstatus (nuvarande roll: ${currentUserRole}).`
      );
      return;
    }
    let updatedInv: InviteCodeItem | null = null;
    setInviteCodes((prev) =>
      prev.map((inv) => {
        if (inv.id !== id) return inv;
        if (!inv.active && inv.usesCount >= inv.maxUses) {
          triggerBanner(
            `Koden ${inv.code} har nått max antal platser (${inv.maxUses}).`
          );
          return inv;
        }
        updatedInv = { ...inv, active: !inv.active };
        return updatedInv;
      })
    );
    if (updatedInv) {
      const u = updatedInv as InviteCodeItem;
      await syncRowToSupabaseTable("b2b_invite_codes", {
        id: u.id,
        active: u.active,
      });
    }
    triggerBanner("Status för inbjudningskod uppdaterad.");
  };

  const handleRedeemInviteCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const needle = redeemCodeInput.trim().toUpperCase();
    if (!needle) return;

    const target = inviteCodes.find((c) => c.code.toUpperCase() === needle);
    if (!target) {
      triggerBanner(`Ingen inbjudningskod hittades för "${needle}".`);
      return;
    }
    if (!target.active) {
      triggerBanner(`Inbjudningskoden ${target.code} är inaktiv.`);
      return;
    }
    if (target.usesCount >= target.maxUses) {
      setInviteCodes((prev) =>
        prev.map((c) => (c.id === target.id ? { ...c, active: false } : c))
      );
      await syncRowToSupabaseTable("b2b_invite_codes", {
        id: target.id,
        active: false,
      });
      triggerBanner(`Koden ${target.code} är fullbelagd och har inaktiverats.`);
      return;
    }

    const nextUses = target.usesCount + 1;
    const stillActive = nextUses < target.maxUses;

    setInviteCodes((prev) =>
      prev.map((c) =>
        c.id === target.id ? { ...c, usesCount: nextUses, active: stillActive } : c
      )
    );
    await syncRowToSupabaseTable("b2b_invite_codes", {
      id: target.id,
      uses_count: nextUses,
      active: stillActive,
    });
    setRedeemCodeInput("");
    appendAuditLog(
      `Inbjudningskod ${target.code} användes (${nextUses}/${target.maxUses}) för ${target.department}`,
      stillActive
        ? "Koden är fortsatt aktiv."
        : "Koden nådde maxtak och inaktiverades automatiskt."
    );
    triggerBanner(
      `Kod ${target.code} registrerad (${nextUses}/${target.maxUses} platser)${
        stillActive ? "." : " – koden är nu fullbelagd och inaktiverad."
      }`
    );
  };

  const handleChangeMemberRole = async (memberId: string, nextRole: OrgRole) => {
    if (!canManageOrgAndRoles(currentUserRole)) {
      triggerBanner(
        `Endast Admin eller HR / Arbetsmiljö kan ändra medlemsroller (nuvarande roll: ${currentUserRole}).`
      );
      return;
    }
    setMembers((prev) =>
      prev.map((m) => (m.id === memberId ? { ...m, role: nextRole } : m))
    );
    await syncRowToSupabaseTable("org_members", {
      id: memberId,
      role: nextRole,
    });
    const target = members.find((m) => m.id === memberId);
    if (target) {
      appendAuditLog(
        `Uppdaterade roll för ${target.name} till ${nextRole}`,
        "Rolländring loggad i organisationshistoriken."
      );
    }
    triggerBanner("Roll uppdaterad i organisationen.");
  };

  const handleExportReport = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      portal: "FALK B2B – En kompass med perspektiv",
      organization: orgName,
      actorRole: currentUserRole,
      supabaseSession: {
        userId: supabaseAuth.userId,
        hasActiveSeat: supabaseAuth.hasActiveSeat,
        syncStatus: supabaseAuth.syncStatus,
      },
      privacyGuarantee: `Aggregerad data; anonymitetströskel ≥ ${anonymityThreshold} svar`,
      period: series.label,
      kpis: {
        activeSurveys: activeSurveysCount,
        responseRatePercent: overallResponseRate,
        safetyIndex: dynamicSafetyIndex,
        workEnvStatus: `${dynamicWorkEnvLabel} (${dynamicWorkEnvScore} / 100)`,
      },
      surveys,
      conversations,
      actions,
      aggregatedWellbeing: dynamicDeptAnalysis,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `falk-b2b-rapport-${periodKey}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    triggerBanner(`Rapport exporterad (${series.label}).`);
  };

  // Linjediagram-beräkningar
  const chartW = 540;
  const chartH = 175;
  const padL = 34;
  const padR = 36;
  const padT = 14;
  const padB = 26;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const baseLineY = padT + plotH;

  const mapY = (val: number) => {
    const clamped = Math.max(6, Math.min(10, val));
    return padT + ((10 - clamped) / 4) * plotH;
  };

  const mapX = (idx: number, total: number) => {
    if (total <= 1) return padL + plotW / 2;
    return padL + (idx / (total - 1)) * plotW;
  };

  const lastSafety = series.safety[series.safety.length - 1] ?? 8.9;
  const extSafetyVal = Math.min(9.6, Number((lastSafety + 0.2).toFixed(1)));
  const safetyCoords = [
    ...series.safety.map((v, i) => ({
      x: mapX(i, series.safety.length),
      y: mapY(v),
    })),
    { x: chartW - 6, y: mapY(extSafetyVal) },
  ];
  const safetyPoints = safetyCoords.map((p) => `${p.x},${p.y}`).join(" ");
  const safetyAreaPath =
    safetyCoords.length > 0
      ? `M ${safetyCoords[0].x},${baseLineY} ` +
        safetyCoords.map((p) => `L ${p.x},${p.y}`).join(" ") +
        ` L ${safetyCoords[safetyCoords.length - 1].x},${baseLineY} Z`
      : "";

  const lastWorkEnv = series.workEnv[series.workEnv.length - 1] ?? 8.2;
  const extWorkEnvVal = Math.min(9.2, Number((lastWorkEnv + 0.15).toFixed(2)));
  const workEnvCoords = [
    ...series.workEnv.map((v, i) => ({
      x: mapX(i, series.workEnv.length),
      y: mapY(v),
    })),
    { x: chartW - 6, y: mapY(extWorkEnvVal) },
  ];
  const workEnvPoints = workEnvCoords.map((p) => `${p.x},${p.y}`).join(" ");
  const workEnvAreaPath =
    workEnvCoords.length > 0
      ? `M ${workEnvCoords[0].x},${baseLineY} ` +
        workEnvCoords.map((p) => `L ${p.x},${p.y}`).join(" ") +
        ` L ${workEnvCoords[workEnvCoords.length - 1].x},${baseLineY} Z`
      : "";

  const primaryMenuItems: { key: NavKey; label: string }[] = [
    { key: "oversikt", label: "Översikt" },
    { key: "enkater", label: "Enkäter" },
    { key: "skapa-enkat", label: "Skapa enkät" },
    { key: "samtal", label: "Samtal" },
    { key: "resultat-analys", label: "Resultat & analys" },
    { key: "atgarder-uppfoljning", label: "Åtgärder & uppföljning" },
    { key: "organisation", label: "Organisation" },
    { key: "installningar", label: "Inställningar" },
  ];

  const circumference = 2 * Math.PI * 36;
  const activeArcLength = (overallResponseRate / 100) * circumference;

  const filteredInvites = useMemo(() => {
    if (inviteFilter === "aktiva") return inviteCodes.filter((i) => i.active);
    if (inviteFilter === "inaktiva")
      return inviteCodes.filter((i) => !i.active);
    return inviteCodes;
  }, [inviteCodes, inviteFilter]);

  const filteredAnalysisRows = useMemo(() => {
    if (selectedAnalysisDept === "Alla") return dynamicDeptAnalysis;
    return dynamicDeptAnalysis.filter(
      (r) => r.department === selectedAnalysisDept
    );
  }, [dynamicDeptAnalysis, selectedAnalysisDept]);

  const collectiveWellbeingAvg = useMemo(() => {
    const sum = dynamicDeptAnalysis.reduce((a, b) => a + b.wellbeingScore, 0);
    return (sum / Math.max(1, dynamicDeptAnalysis.length))
      .toFixed(1)
      .replace(".", ",");
  }, [dynamicDeptAnalysis]);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F2ECE1] text-[#1D241C]">
      {/* Vänster sidopanel i mörk olivgrön ton */}
      <aside className="w-full lg:w-[238px] shrink-0 bg-gradient-to-b from-[#42523D] via-[#3B4A37] to-[#2F3C2C] text-[#E6E2D8] flex flex-col justify-between relative overflow-hidden shadow-[4px_0_24px_-12px_rgba(24,32,22,0.35)]">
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
      <main className="flex-1 min-w-0 bg-[radial-gradient(circle_at_top_right,#FBF8F1_0%,#F3EDE0_48%,#E9DFCC_100%)] px-5 sm:px-8 py-6">
        {!supabaseAuth.userId && (
          <div className="mb-3 rounded-xl bg-[#FBEAE3] border border-[#E5B8A5] px-4 py-2.5 text-xs text-[#7E3416] flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Inloggning krävs:</strong> Logga in med ditt FALK-konto kopplat till organisationen i Supabase för att hantera B2B.
            </span>
            <a href="/" className="underline font-semibold">
              Gå till inloggning
            </a>
          </div>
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
                    window.location.assign("/");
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
            <p className="text-sm text-[#4A5547]">
              {supabaseAuth.email
                ? `Inloggad som ${supabaseAuth.email}${orgName ? ` · ${orgName}` : ""}`
                : "Ingen aktiv session eller registrerad organisation"}
            </p>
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
                      <span className="text-[11px] font-medium text-[#4D6149] translate-y-1">
                        +4 %-enheter
                      </span>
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
                      <span className="text-[11px] font-normal text-white/85 translate-y-1 ml-1">
                        +0,6
                      </span>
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
                        Ökad trygghet
                      </div>
                      <p className="text-xs text-[#596356] mt-0.5">
                        Trygghetsindex ligger på{" "}
                        {dynamicSafetyIndex.toFixed(1).replace(".", ",")} / 10
                        med positiv utveckling över perioden.
                      </p>
                    </div>
                  </div>

                  <div className="py-3 flex items-start gap-3.5">
                    <div className="h-9 w-9 rounded-full bg-gradient-to-b from-[#EDF3E7] to-[#DDE7D3] text-[#4C6344] flex items-center justify-center shrink-0 text-sm font-semibold shadow-2xs">
                      ✦
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-[#1D241C]">
                        Stabil arbetsmiljö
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
                    {DEPARTMENTS.map((d) => (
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
                <div className="xl:col-span-5 rounded-2xl bg-gradient-to-b from-[#3F4F3B] to-[#313E2E] text-[#F4F0E6] border border-[#2A3628] p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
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

                    <div className="max-h-[430px] overflow-y-auto space-y-3 pr-1">
                      {falkMessages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`rounded-xl p-3 text-xs space-y-2 ${
                            msg.role === "falk"
                              ? "bg-white/10 text-[#F5F2EA] border border-white/10"
                              : "bg-[#C27852] text-white ml-6"
                          }`}
                        >
                          <p className="leading-relaxed">{msg.text}</p>

                          {msg.suggestedQuestion && (
                            <div className="rounded-lg bg-[#243022]/85 border border-white/15 p-2.5 space-y-1.5">
                              <div className="text-[10px] uppercase tracking-wide text-[#C4D0BE]">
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
                                <div className="text-[10px] text-[#C4D0BE] font-medium">
                                  FALK frågar för att optimera:
                                </div>
                                {msg.followUpQuestions.map((fq) => (
                                  <button
                                    key={fq}
                                    type="button"
                                    onClick={() => setFalkInput(fq)}
                                    className="block w-full text-left text-[11px] text-[#E6ECE2] hover:text-white underline-offset-2 hover:underline"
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
                      className="flex-1 rounded-xl bg-white/12 border border-white/20 px-3 py-2 text-xs text-white placeholder:text-[#C4CFC0] focus:outline-none"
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
                      {DEPARTMENTS.map((d) => (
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
                    {DEPARTMENTS.map((d) => (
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
          <div className="mt-6 rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-xl font-medium text-[#1D241C]">
                  Resultat &amp; analys (Anonymiserad helhetsbild)
                </h2>
                <p className="text-xs text-[#5C6658]">
                  Sammantaget mående via anslutna medarbetarkonton samt
                  kollektiva resultat från enkäter och samtal – strikt
                  aggregerat utan individidentifiering (tröskel ≥{" "}
                  {anonymityThreshold} svar).
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <select
                  aria-label="Filtrera analys per avdelning"
                  value={selectedAnalysisDept}
                  onChange={(e) => setSelectedAnalysisDept(e.target.value)}
                  className="rounded-xl border border-[#D4C9B3] bg-white px-3 py-2 text-xs font-medium text-[#1D241C]"
                >
                  <option value="Alla">Alla avdelningar</option>
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExportReport}
                  className="rounded-xl border border-[#C9BEA8] bg-white hover:bg-[#F3ECE0] px-4 py-2 text-xs font-medium text-[#1D241C]"
                >
                  Exportera analys
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4">
                <div className="text-xs text-[#646E60]">
                  Sammantaget kontomående (aggregerat)
                </div>
                <div className="mt-1 text-2xl font-semibold text-[#1D241C]">
                  {collectiveWellbeingAvg} / 10
                </div>
                <div className="text-[11px] text-[#5C6658] mt-0.5">
                  Baserat på{" "}
                  {dynamicDeptAnalysis.reduce(
                    (a, b) => a + b.linkedAccounts,
                    0
                  )}{" "}
                  anslutna konton i kollektiva grupper
                </div>
              </div>
              <div className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4">
                <div className="text-xs text-[#646E60]">
                  Kollektivt enkät- &amp; samtalsutfall
                </div>
                <div className="mt-1 text-2xl font-semibold text-[#1D241C]">
                  {overallResponseRate}% svarsfrekvens
                </div>
                <div className="text-[11px] text-[#5C6658] mt-0.5">
                  {surveys.length} enkäter · {conversations.length} registrerade
                  samtal
                </div>
              </div>
              <div className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4">
                <div className="text-xs text-[#646E60]">
                  Individskydd &amp; anonymitet
                </div>
                <div className="mt-1 text-2xl font-semibold text-[#3D4C39]">
                  100% aggregerat
                </div>
                <div className="text-[11px] text-[#5C6658] mt-0.5">
                  Inga enskilda personprofiler eller råa svar visas i analysen
                </div>
              </div>
            </div>

            <div className="space-y-3">
              {filteredAnalysisRows.map((row) => {
                const meetsThreshold = row.linkedAccounts >= anonymityThreshold;
                return (
                  <div
                    key={row.department}
                    className="rounded-xl bg-[#FDFBF6] border border-[#E8DEC9] p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="text-sm font-semibold text-[#1D241C]">
                          {row.department}
                        </span>
                        <span className="rounded-full bg-[#E8EFE1] px-2.5 py-0.5 text-[11px] font-medium text-[#2F3E2C]">
                          {row.linkedAccounts} anslutna konton
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                            row.riskLevel === "Medel"
                              ? "bg-[#F9E7DC] text-[#A8532B]"
                              : "bg-[#E8EFE1] text-[#354632]"
                          }`}
                        >
                          OSA-signal: {row.riskLevel}
                        </span>
                      </div>

                      <div className="text-sm font-semibold text-[#1D241C]">
                        Sammantaget mående:{" "}
                        {meetsThreshold
                          ? `${row.wellbeingScore
                              .toFixed(1)
                              .replace(".", ",")} / 10`
                          : "Dolt (< tröskel)"}
                      </div>
                    </div>

                    {meetsThreshold ? (
                      <>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div className="rounded-lg bg-[#F7F2E7] px-3 py-2">
                            <span className="text-[#636D5F]">Trygghet:</span>{" "}
                            <strong>
                              {row.safetyIndex.toFixed(1).replace(".", ",")}
                            </strong>
                          </div>
                          <div className="rounded-lg bg-[#F7F2E7] px-3 py-2">
                            <span className="text-[#636D5F]">Arbetsmiljö:</span>{" "}
                            <strong>
                              {row.workEnvIndex.toFixed(1).replace(".", ",")}
                            </strong>
                          </div>
                          <div className="rounded-lg bg-[#F7F2E7] px-3 py-2">
                            <span className="text-[#636D5F]">
                              Psykosocialt:
                            </span>{" "}
                            <strong>
                              {row.psychScore.toFixed(1).replace(".", ",")}
                            </strong>
                          </div>
                          <div className="rounded-lg bg-[#F7F2E7] px-3 py-2">
                            <span className="text-[#636D5F]">Samtalstakt:</span>{" "}
                            <strong>{row.conversationRate}%</strong>
                          </div>
                        </div>
                        <p className="text-xs text-[#545E51]">
                          {row.collectiveNote}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-[#6B7467]">
                        Underlaget är lägre än anonymitetströskeln (
                        {anonymityThreshold}) och visas därför inte.
                      </p>
                    )}
                  </div>
                );
              })}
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
                  {DEPARTMENTS.map((d) => (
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
                    {DEPARTMENTS.map((d) => (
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
                  className="rounded-xl bg-[#3D4C39] hover:bg-[#313E2E] text-white px-4 py-2 text-xs font-medium h-[34px]"
                >
                  + Skapa kod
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
          <div className="mt-6 rounded-2xl bg-[#F9F5EC] border border-[#E4DAC7] p-6 max-w-2xl space-y-3">
            <h2 className="font-serif text-xl font-medium text-[#1D241C]">
              Hjälp &amp; support
            </h2>
            <p className="text-xs text-[#545E51]">
              Snabböversikt över B2B-portalens moduler och integrationer:
            </p>
            <ul className="list-disc pl-5 text-xs text-[#3D463A] space-y-1">
              <li>
                <strong>Skapa enkät:</strong> Bygg Trygghetsenkät,
                Arbetsmiljöenkät, Psykosocialenkät eller Ledarskap med alla 7
                frågetyper, inline-redigering och FALK-assistent, och skicka
                till vald avdelning.
              </li>
              <li>
                <strong>Samtal:</strong> Hantera Medarbetarsamtal, Pulssamtal
                och Lönesamtal samt öppna Moderatorn eller{" "}
                <code>/moderator?context=b2b</code>.
              </li>
              <li>
                <strong>Resultat &amp; analys:</strong> Följ aggregerat mående
                från konton, enkäter och samtal utan individidentifiering.
              </li>
              <li>
                <strong>Organisation:</strong> Skapa, lös in och hantera
                aktiva/inaktiva inbjudningskoder samt roller.
              </li>
            </ul>
            <div className="pt-2 text-[11px] text-[#646E60]">
              Kontrakt &amp; vägar: {Object.values(B2B_API_CONTRACT).join(" · ")}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
