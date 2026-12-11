'use client';

import { useCallback, useEffect, useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { supabase, enforceSessionExpiry } from '@/lib/supabase';

interface RecommendationItem {
  id: string;
  area: string;
  priority: string;
  title: string;
  observation: string;
  recommended_action: string;
}

interface DailySeriesPoint {
  day: string;
  messages_count: number;
  conversations_count: number;
  goals_created_count: number;
  insights_created_count: number;
  calibrations_count: number;
}

interface FeedbackEntry {
  id?: string;
  rating?: string | null;
  feedback_text?: string | null;
  comment?: string | null;
  message_id?: string | null;
  session_id?: string | null;
  message_excerpt?: string | null;
  context_mode?: string | null;
  created_at?: string | null;
}

interface LeadershipStatsPayload {
  window_days?: number;
  a1_value_and_utility?: {
    active_users_period?: number;
    active_users_prev_period?: number;
    returning_users_period?: number;
    goals?: {
      total_goals?: number;
      goals_period?: number;
      completed_goals?: number;
      avg_progress?: number;
    };
    insights?: {
      total_insights?: number;
      insights_period?: number;
      pinned_insights?: number;
      insights_with_reminder?: number;
    };
    calibrations?: {
      calibrations_period?: number;
      calibrated_users_period?: number;
    };
    feedback?: {
      feedback_period?: number;
      text_feedback_period?: number;
      positive_feedback?: number;
      negative_feedback?: number;
    };
  };
  a2_flow_and_dropoff?: {
    conversations_period?: number;
    messages_period?: number;
    avg_messages_per_conversation?: number;
    short_conversations_le_2_msgs?: number;
    zero_or_single_user_turn_convs?: number;
    system_logs_period?: number;
    top_system_events?: Array<{ event_type: string; cnt: number }>;
  };
  a3_trends_and_feedback?: {
    daily_series?: DailySeriesPoint[];
    recent_text_feedback?: FeedbackEntry[];
  };
}

interface LoopSummaryPayload {
  active_users_period?: number;
  returning_users_period?: number;
  goals_period?: number;
  insights_period?: number;
  calibrations_period?: number;
}

interface LeadershipPrivacyMeta {
  k_min?: number;
  cohort_size?: number;
  k_anonymity_met?: boolean;
}

const BACKEND_BASE = (
  process.env.NEXT_PUBLIC_BACKEND_URL || 'https://falk-backend-2026.onrender.com'
).replace(/\/+$/, '');


interface ConsultationAnswers {
  companyName: string;
  contactRole: string;
  teamSize: string;
  currentReadiness: number;
  targetReadiness: number;
  currentSituation: string;
  desiredGoal: string;
  focusAreas: string[];
  keyFriction: string;
}


function buildPdfBytes(lines: string[]): Uint8Array {
  const esc = (s: string) =>
    s
      .replace(/å/g, 'a')
      .replace(/ä/g, 'a')
      .replace(/ö/g, 'o')
      .replace(/Å/g, 'A')
      .replace(/Ä/g, 'A')
      .replace(/Ö/g, 'O')
      .replace(/[^ -~]/g, '-')
      .split('').map((ch) => (ch === '\\' ? '\\\\' : ch)).join('')
      .replace(/\(/g, '\(')
      .replace(/\)/g, '\)');

  const contentParts: string[] = [
    'BT',
    '/F1 10 Tf',
    '48 796 Td',
    '(FALK) Tj',
    '/F1 11 Tf',
    '0 -36 Td',
    '15 TL',
  ];
  lines.slice(0, 42).forEach((raw, i) => {
    const safe = esc(raw.slice(0, 92));
    if (i === 0) {
      contentParts.push(`/F1 15 Tf (${safe}) Tj /F1 10 Tf`);
    } else {
      contentParts.push(`T* (${safe}) Tj`);
    }
  });
  contentParts.push('ET');
  const streamText = contentParts.join('\n');

  const objects: string[] = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    `5 0 obj << /Length ${streamText.length} >> stream\n${streamText}\nendstream endobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

type FunnelTrack = 'company' | 'relationship';
type CaseStatus = 'Nytt ärende' | 'Pågående' | 'Uppföljning' | 'Klart';

interface ConsultationAnswers {
  companyName: string;
  contactRole: string;
  teamSize: string;
  currentReadiness: number;
  targetReadiness: number;
  currentSituation: string;
  desiredGoal: string;
  focusAreas: string[];
  keyFriction: string;
}

interface ConsultationCaseRecord {
  id: string;
  track: FunnelTrack;
  title: string;
  subtitle: string;
  status: CaseStatus;
  updatedAt: string;
  currentReadiness: number;
  targetReadiness: number;
  answers: ConsultationAnswers;
}

interface WayjsValueCardItem {
  id: string;
  title: string;
  detail: string;
  valueImpact: string;
  description: string;
  steps: string[];
}


const WAYJS_FOCUS_AREAS = [
  'Ledarskap & rolltydlighet',
  'Strategisk riktning & exekvering',
  'Tillit, kultur & samarbete',
  'Hållbar energi & arbetsbelastning',
  'Beslutsfart & förändringskraft',
];

const RELATIONSHIP_FOCUS_AREAS = [
  'Kommunikation & aktivt lyssnande',
  'Tillit, trygghet & sårbarhet',
  'Gemensam riktning & livsmål',
  'Tid, närvaro & vardagslogistik',
  'Konflikthantering & återhämtning',
];

const CASE_STATUSES: CaseStatus[] = ['Nytt ärende', 'Pågående', 'Uppföljning', 'Klart'];
const CASES_STORAGE_KEY = 'wayjs_consultation_cases_v1';

function buildFallbackSteps(
  title: string,
  detail: string,
  valueImpact: string,
  contextLabel: string
): { description: string; steps: string[] } {
  return {
    description: `${detail} Under konsultationen kopplas "${title}" direkt till ${contextLabel} för att säkerställa att arbetet omsätts i praktisk handling.`,
    steps: [
      `Kartlägg nuläge & friktion för "${title}" tillsammans och dokumentera utgångsläget.`,
      `Definiera tydligt målläge och gemensamma spelregler i WAYJS konsultation.`,
      `Aktivera löpande uppföljning och reflektion i FALK för att förankra förflyttningen i vardagen.`,
      `Följ upp effekten mot målet (${valueImpact.toLowerCase()}) och justera nästa steg.`,
    ],
  };
}

function buildValueItems(track: FunnelTrack, focusAreas: string[]): WayjsValueCardItem[] {
  const raw: Array<{
    id: string;
    title: string;
    detail: string;
    valueImpact: string;
    description?: string;
    steps?: string[];
  }> = [];

  if (track === 'company') {
    if (focusAreas.includes('Ledarskap & rolltydlighet')) {
      raw.push({
        id: 'leadership-clarity',
        title: 'Tydligare ledarskap & mandat i vardagen',
        detail: 'WAYJS och FALK strukturerar gemensamma ledningsprinciper, förväntningar och uppföljning mellan ledning, chefer och team.',
        valueImpact: 'Minskar otydlighet och flaskhalsar i beslut – frigör ledtid för kärnuppdraget.',
        description:
          'När roller, beslutsmandat och förväntningar är skarpa vet var och en vad som gäller utan att varje fråga måste lyftas uppåt. WAYJS hjälper ledningen att ringa in mandaten medan FALK håller samtalen och uppföljningen levande mellan möten.',
        steps: [
          'Inventera var beslut fastnar eller dröjer idag och vilka roller som berörs.',
          'Fastställ tydliga mandatgränser (vad ledning, chefer och team äger själva) i en gemensam WAYJS-session.',
          'Koppla mandat och prioriteringar till återkommande check-ins och reflektioner i FALK.',
          'Utvärdera ledtid i beslut efter 30 dagar och förfina ansvarsfördelningen.',
        ],
      });
    }
    if (focusAreas.includes('Strategisk riktning & exekvering')) {
      raw.push({
        id: 'strategy-execution',
        title: 'Från vision till konkret veckoförflyttning',
        detail: 'FALK omsätter övergripande mål till mätbara delsteg, löpande kalibreringar och tydligt ägarskap i organisationen.',
        valueImpact: 'Höjer träffsäkerheten i genomförandet och gör att strategin faktiskt lever i arbetet.',
        description:
          'Många organisationer har tydliga mål på papper men tappar fart när vardagen tar över. Genom att bryta ner målen till konkreta veckosteg och kontinuerlig kalibrering blir riktningen styrbar i praktiken.',
        steps: [
          'Bryt ner företagets önskade mål till 2–3 konkreta milstolpar för närmaste perioden.',
          'Fördela ägarskap och veckovisa delsteg så varje område har en tydlig drivkraft.',
          'Använd löpande kalibreringar och avstämningar i FALK för att upptäcka avvikelser tidigt.',
          'Följ upp framsteg mot målnivån och lås in lärdomar inför nästa cykel.',
        ],
      });
    }
    if (focusAreas.includes('Tillit, kultur & samarbete')) {
      raw.push({
        id: 'trust-culture',
        title: 'Starkare tillit och öppnare dialog över teamgränser',
        detail: 'WAYJS facilitatorstöd och FALKs reflektionsflöden synliggör spänningar tidigt och bygger gemensamt språk kring samverkan.',
        valueImpact: 'Skapar snabbare samordning, färre missförstånd och högre engagemang.',
        description:
          'Hög tillit gör det enklare att lyfta svåra frågor i tid, dela information och samarbeta utan revirbevakning. WAYJS skapar trygga ramar för samtal medan FALK stödjer kontinuerlig reflektion i vardagen.',
        steps: [
          'Identifiera gränsytor och team där friktion, tystnad eller missförstånd uppstår.',
          'Genomför en strukturerad dialog med WAYJS för att sätta gemensamma samspelsprinciper.',
          'Inför regelbundna reflektionspunkter i FALK kring samarbete och förväntningar.',
          'Följ upp hur samordning och öppenhet upplevs i teamen över tid.',
        ],
      });
    }
    if (focusAreas.includes('Hållbar energi & arbetsbelastning')) {
      raw.push({
        id: 'sustainable-energy',
        title: 'Hållbar intensitet och förebyggande dagsformskoll',
        detail: 'Genom kontinuerlig avstämning av energi, belastning och prioritering fångar FALK upp obalans innan den blir utbrändhet.',
        valueImpact: 'Stärker uthållighet, minskar sjukfrånvaro/avhopp och bevarar kvalitet över tid.',
        description:
          'Hög prestation över tid kräver balans mellan belastning, fokus och återhämtning. Med dagsformskoll och tydliga prioriteringar kan ledning och medarbetare agera förebyggande innan energin tar slut.',
        steps: [
          'Kartlägg toppar i arbetsbelastning och var återhämtning saknas i nuläget.',
          'Etablera en enkel, återkommande dagsformskoll och prioritetsrensning i vardagen.',
          'Agera på tidiga signaler om hög belastning genom att omfördela eller pausa lägre prioriterade uppgifter.',
          'Följ upp energibalans och leveranskvalitet som en naturlig del av ledningsuppföljningen.',
        ],
      });
    }
    if (focusAreas.includes('Beslutsfart & förändringskraft')) {
      raw.push({
        id: 'change-momentum',
        title: 'Tryggare förändringsresa med lägre friktion',
        detail: 'WAYJS konsultation kombineras med FALKs kontinuerliga stöd så att medarbetare och chefer bär förändringen tillsammans.',
        valueImpact: 'Förkortar omställningstiden och stärker organisationens anpassningsförmåga.',
        description:
          'Förändringar lyckas bäst när både riktning och mänskliga reaktioner tas på allvar från start. WAYJS hjälper till att forma förändringsplanen medan FALK ger löpande stöd under genomförandet.',
        steps: [
          'Tydliggör varför förändringen behövs, vad som förändras först och vad som ligger fast.',
          'Fånga upp oro, frågor och praktiska hinder tidigt i konsultationen.',
          'Stöd chefer och medarbetare löpande via FALK under övergångsfasen.',
          'Mät adoption och beslutsfart i nya arbetssätt och justera stödet där det behövs.',
        ],
      });
    }
    if (raw.length === 0) {
      raw.push({
        id: 'wayjs-falk-core',
        title: 'Samordnad förflyttning med WAYJS & FALK',
        detail: 'Kombinerar konsultativ rådgivning med kontinuerlig reflektion och måluppföljning.',
        valueImpact: 'Skapar mätbar riktning och varaktigt mervärde för hela bolaget.',
      });
    }
  } else {
    if (focusAreas.includes('Kommunikation & aktivt lyssnande')) {
      raw.push({
        id: 'rel-communication',
        title: 'Tryggare samtal där båda blir hörda utan försvar',
        detail: 'WAYJS och FALK hjälper paret att sätta enkla samtalsramar som minskar missförstånd och låsta mönster.',
        valueImpact: 'Skapar lugnare dialog, snabbare avstämning och större känslomässig närhet.',
        description:
          'När tempot är högt är det lätt att prata förbi varandra eller fastna i upprepade missförstånd. Med strukturerad reflektion i FALK och vägledning från WAYJS blir det enklare att lyssna färdigt och uttrycka behov tydligt.',
        steps: [
          'Sätt av en kort, ostörd samtalstid i veckan med tydlig turordning utan avbrott.',
          'Börja med att beskriva egna känslor och behov före slutsatser eller antaganden.',
          'Använd reflektioner i FALK för att fånga upp vad som skaver innan det växer.',
          'Följ upp hur samtalen känns efter två veckor och justera samtalsramarna tillsammans.',
        ],
      });
    }
    if (focusAreas.includes('Tillit, trygghet & sårbarhet')) {
      raw.push({
        id: 'rel-trust',
        title: 'Fördjupad tillit och känslomässig trygghet i relationen',
        detail: 'Genom ärliga avstämningar och gemensamma löften stärker WAYJS och FALK tilliten mellan parterna.',
        valueImpact: 'Bygger långsiktig trygghet, öppenhet och stabilitet i relationen.',
        description:
          'Tillit växer när ord och handling stämmer överens över tid och när det är tryggt att vara sårbar. WAYJS stöttar samtal om gränser och förväntningar medan FALK hjälper er att hålla tråden levande i vardagen.',
        steps: [
          'Prata öppet om vad som skapar trygghet respektive osäkerhet i relationen just nu.',
          'Formulera 2–3 tydliga överenskommelser kring öppenhet, gränser och löften.',
          'Gör regelbundna avstämningar i FALK kring hur tilliten upplevs i vardagen.',
          'Bekräfta små steg i rätt riktning och håll dialogen varm och nyfiken.',
        ],
      });
    }
    if (focusAreas.includes('Gemensam riktning & livsmål')) {
      raw.push({
        id: 'rel-direction',
        title: 'Gemensam kompass för framtid, drömmar och livsval',
        detail: 'FALK och WAYJS hjälper paret att förena individuella behov med en gemensam bild av vart ni vill framåt.',
        valueImpact: 'Ger tydligare prioriteringar, färre dragkamper och starkare vi-känsla.',
        description:
          'Varje individ bär egna drömmar och livsfaser. Genom att sätta ord på både det egna och det gemensamma målet blir det lättare att fatta beslut om boende, arbete, fritid och framtid tillsammans.',
        steps: [
          'Skriv ner varsin bild av nuläget och vart ni längtar på 1–3 års sikt.',
          'Jämför och hitta de gemensamma trådarna samt de individuella behoven som behöver rymmas.',
          'Bryt ner den gemensamma riktningen till konkreta steg för innevarande månad.',
          'Gör en kvartalsvis avstämning för att kalibrera riktningen när livet förändras.',
        ],
      });
    }
    if (focusAreas.includes('Tid, närvaro & vardagslogistik')) {
      raw.push({
        id: 'rel-time-logistics',
        title: 'Bättre balans mellan vardagslogistik och kvalitetstid',
        detail: 'Genom att tydliggöra ansvar och avsätta medveten tid minskar vardagspusslets press på relationen.',
        valueImpact: 'Frigör gemensam energi, minskar stress och skapar mer utrymme för varandra.',
        description:
          'När vardagslogistik och måsten tar hela utrymmet riskerar relationen att bli ett projektschema. WAYJS och FALK hjälper er att fördela ansvar rättvist och skydda stunder för riktig närvaro.',
        steps: [
          'Lista återkommande vardagsuppgifter och se var obalans eller dold stress uppstår.',
          'Fördela ansvar tydligt och skapa gemensamma rutiner för planering och avlastning.',
          'Boka in återkommande stunder utan skärmar eller logistikprat för ren närvaro.',
          'Stäm av energinivån i relationen med jämna mellanrum och justera vid behov.',
        ],
      });
    }
    if (focusAreas.includes('Konflikthantering & återhämtning')) {
      raw.push({
        id: 'rel-repair',
        title: 'Snabbare reparation och mjukare väg genom svåra lägen',
        detail: 'WAYJS och FALK ger verktyg för att varva ner, ta ansvar för sin del och hitta tillbaka till varandra efter friktion.',
        valueImpact: 'Förkortar långdragna konflikter och stärker motståndskraften i relationen.',
        description:
          'Alla par möter perioder av friktion eller stress. Det avgörande är hur snabbt och tryggt ni hittar tillbaka till kontakt, tar ansvar för er egen del och återställer värmen.',
        steps: [
          'Kom överens om en paus- och nedvarvningsregel när känslorna blir för starka.',
          'Öva på att beskriva vad som hände och vad ni behöver för att återknyta utan skuldbeläggning.',
          'Använd reflektioner i FALK för att synliggöra mönster och triggers i lugnare stunder.',
          'Bekräfta reparationen efteråt så att ni båda känner er sedda och trygga.',
        ],
      });
    }
    if (raw.length === 0) {
      raw.push({
        id: 'wayjs-falk-rel-core',
        title: 'Gemensam förflyttning för par med WAYJS & FALK',
        detail: 'Kombinerar vägledning och reflektion för att stärka relationens nuläge, riktning och närvaro.',
        valueImpact: 'Skapar djupare förståelse, trygghet och varaktigt mervärde för paret.',
      });
    }
  }

  const contextLabel = track === 'company' ? 'företagets nuläge och mål' : 'parets nuläge och önskade relation';
  return raw.map((entry) => {
    const fb = buildFallbackSteps(entry.title, entry.detail, entry.valueImpact, contextLabel);
    return {
      id: entry.id,
      title: entry.title,
      detail: entry.detail,
      valueImpact: entry.valueImpact,
      description: entry.description || fb.description,
      steps: entry.steps && entry.steps.length > 0 ? entry.steps : fb.steps,
    };
  });
}

function createDefaultForm(track: FunnelTrack): ConsultationAnswers {
  if (track === 'company') {
    return {
      companyName: '',
      contactRole: 'VD / Ledning',
      teamSize: '25–100 medarbetare',
      currentReadiness: 55,
      targetReadiness: 85,
      currentSituation: '',
      desiredGoal: '',
      focusAreas: ['Ledarskap & rolltydlighet', 'Strategisk riktning & exekvering'],
      keyFriction: '',
    };
  }
  return {
    companyName: '',
    contactRole: 'Partner 1 & Partner 2',
    teamSize: 'Parrelation',
    currentReadiness: 55,
    targetReadiness: 85,
    currentSituation: '',
    desiredGoal: '',
    focusAreas: ['Kommunikation & aktivt lyssnande', 'Gemensam riktning & livsmål'],
    keyFriction: '',
  };
}

function SingleConsultationFunnelCard({
  track,
  form,
  onChangeForm,
  onSaveCase,
  activeCaseId,
  activeCaseStatus,
  onChangeActiveCaseStatus,
  onNewCase,
}: {
  track: FunnelTrack;
  form: ConsultationAnswers;
  onChangeForm: (next: ConsultationAnswers) => void;
  onSaveCase: () => void;
  activeCaseId: string | null;
  activeCaseStatus: CaseStatus;
  onChangeActiveCaseStatus: (st: CaseStatus) => void;
  onNewCase: () => void;
}) {
  const isCompany = track === 'company';
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);

  const focusOptions = isCompany ? WAYJS_FOCUS_AREAS : RELATIONSHIP_FOCUS_AREAS;
  const gapPoints = Math.max(0, form.targetReadiness - form.currentReadiness);
  const valueItems = useMemo(() => buildValueItems(track, form.focusAreas), [track, form.focusAreas]);

  const toggleFocusArea = (area: string) => {
    const exists = form.focusAreas.includes(area);
    const next = exists ? form.focusAreas.filter((a) => a !== area) : [...form.focusAreas, area];
    onChangeForm({ ...form, focusAreas: next.length > 0 ? next : [area] });
  };

  const handleSavePdf = () => {
    const entityLabel =
      form.companyName.trim() ||
      (isCompany ? 'Företag under konsultation' : 'Par under konsultation');
    const lines: string[] = [
      isCompany
        ? 'WAYJS KONSULTATIONSRAPPORT - NULAGE, MAL & MERVARDE'
        : 'WAYJS PAR & RELATIONER RAPPORT - NULAGE, MAL & MERVARDE',
      `${isCompany ? 'Foretag' : 'Par / Relation'}: ${entityLabel} | ${isCompany ? 'Roll' : 'Konstellation'}: ${form.contactRole} | ${isCompany ? 'Storlek' : 'Typ'}: ${form.teamSize}`,
      `Status: ${activeCaseStatus} | Nulage: ${form.currentReadiness}% -> Onskat mal: ${form.targetReadiness}% (Gap: +${gapPoints} enheter)`,
      `Fokusomraden: ${form.focusAreas.join(', ') || 'Ej valt'}`,
      '--- NULAGE & DAGSLAge ---',
      form.currentSituation.trim() || 'Ej ifyllt under konsultationen.',
      '--- ONSKAT MAL ---',
      form.desiredGoal.trim() || 'Ej ifyllt under konsultationen.',
      '--- HUVUDFRIKTION ---',
      form.keyFriction.trim() || 'Ej angiven.',
      '--- VAD WAYJS & FALK BIDRAR MED OCH MERVARDE ---',
    ];
    valueItems.forEach((item, idx) => {
      lines.push(`${idx + 1}. ${item.title}`);
      lines.push(`   Insats: ${item.detail}`);
      lines.push(`   Mervarde: ${item.valueImpact}`);
      item.steps.forEach((st, sIdx) => {
        lines.push(`     Steg ${sIdx + 1}: ${st}`);
      });
    });

    const bytes = buildPdfBytes(lines);
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug =
      entityLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || (isCompany ? 'wayjs-foretag' : 'wayjs-par-relation');
    a.href = url;
    a.download = `${slug}-wayjs-rapport.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const triggerSave = () => {
    onSaveCase();
    setSavedFeedback('Sparat i ärendesystemet');
    setTimeout(() => setSavedFeedback(null), 2200);
  };

  return (
    <section
      aria-label={
        isCompany
          ? 'Dagsläge, Mål & Mervärde med WAYJS / FALK'
          : 'Dagsläge, Mål & Mervärde för Par & Relationer med WAYJS / FALK'
      }
      className="rounded-2xl border border-[#1F241D]/20 bg-white/80 p-6 space-y-6 print:border-black/30 print:bg-white print:shadow-none"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1F241D]/15 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs uppercase tracking-widest opacity-65">
              {isCompany ? 'WAYJS Konsultationsfunnel • Ärende' : 'WAYJS Par & Relationer • Ärende'}
            </p>
            {activeCaseId && (
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#1F241D]/10 text-[#1F241D]">
                Ärende #{activeCaseId}
              </span>
            )}
          </div>
          <h2 className="text-xl font-semibold mt-0.5">
            {isCompany
              ? 'Dagsläge, Mål & Mervärde med WAYJS / FALK'
              : 'Dagsläge, Mål & Mervärde för Par & Relationer med WAYJS / FALK'}
          </h2>
          <p className="text-xs opacity-75 mt-1 max-w-2xl">
            {isCompany
              ? 'Används vid konsultation för att kartlägga var företaget står idag, vart ni vill nå och exakt hur WAYJS och FALK driver förflyttningen och skapar mervärde.'
              : 'Används vid samtal och rådgivning för att kartlägga var paret/relationen står idag, vart ni vill nå och exakt hur WAYJS och FALK stöttar förflyttningen och skapar mervärde.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <select
            aria-label="Ärendestatus"
            value={activeCaseStatus}
            onChange={(e) => onChangeActiveCaseStatus(e.target.value as CaseStatus)}
            className="rounded-lg border border-[#1F241D]/25 bg-white px-2.5 py-1.5 text-xs font-medium"
          >
            {CASE_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={triggerSave}
            className="rounded-lg border border-[#4E5C4B]/40 bg-[#4E5C4B]/12 text-[#2E3B2C] px-3 py-1.5 text-xs font-semibold hover:bg-[#4E5C4B]/20 transition cursor-pointer"
          >
            {savedFeedback || (activeCaseId ? 'Uppdatera ärende' : 'Spara som ärende')}
          </button>
          <button
            type="button"
            onClick={() => {
              setStep(1);
              setSelectedCardId(null);
              onNewCase();
            }}
            className="rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs font-medium hover:bg-black/5 transition cursor-pointer"
          >
            Nytt ärende
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-lg border border-[#1F241D]/25 bg-[#E8DCC4]/70 px-3.5 py-1.5 text-xs font-semibold hover:bg-[#E8DCC4] transition cursor-pointer"
          >
            Skriv ut
          </button>
          <button
            type="button"
            onClick={handleSavePdf}
            className="rounded-lg bg-[#4E5C4B] text-white px-3.5 py-1.5 text-xs font-semibold hover:opacity-95 transition cursor-pointer"
          >
            Spara som PDF
          </button>
        </div>
      </div>

      {/* Stegindikator för konsultationsfunnel */}
      <div className="flex flex-wrap items-center gap-2 print:hidden" role="tablist" aria-label="Konsultationssteg">
        {[
          { id: 1 as const, label: isCompany ? '1. Dagsläge & Nuläge' : '1. Relationsnuläge & Dagsläge' },
          { id: 2 as const, label: isCompany ? '2. Önskat Mål & Fokus' : '2. Önskad Framtid & Fokus' },
          { id: 3 as const, label: '3. WAYJS / FALK Mervärdesrapport' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={step === tab.id}
            onClick={() => setStep(tab.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
              step === tab.id
                ? 'bg-[#4E5C4B] text-white'
                : 'bg-[#1F241D]/5 text-[#1F241D] hover:bg-[#1F241D]/10'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {step === 1 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print:hidden">
          <div className="space-y-3 rounded-xl border border-[#1F241D]/15 bg-[#E8DCC4]/35 p-4">
            <h3 className="text-sm font-semibold">
              {isCompany ? 'Företagsprofil & Nuläge' : 'Parprofil & Nuläge'}
            </h3>
            <div>
              <label className="block text-xs font-medium mb-1">
                {isCompany ? 'Företagsnamn' : 'Namn / Parbeteckning'}
              </label>
              <input
                type="text"
                value={form.companyName}
                onChange={(e) => onChangeForm({ ...form, companyName: e.target.value })}
                placeholder={isCompany ? 'Ex. Nordisk Industri AB' : 'Ex. Anna & Erik / Relationen'}
                className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isCompany ? 'Roll i konsultationen' : 'Samtalsupplägg'}
                </label>
                <input
                  type="text"
                  value={form.contactRole}
                  onChange={(e) => onChangeForm({ ...form, contactRole: e.target.value })}
                  className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isCompany ? 'Organisationens storlek' : 'Relationsfas / Typ'}
                </label>
                <input
                  type="text"
                  value={form.teamSize}
                  onChange={(e) => onChangeForm({ ...form, teamSize: e.target.value })}
                  className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
                />
              </div>
            </div>
            <div>
              <div className="flex justify-between text-xs font-medium mb-1">
                <span>{isCompany ? 'Skattat nuläge idag' : 'Skattat nuläge i relationen idag'}</span>
                <span className="font-bold">{form.currentReadiness}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={form.currentReadiness}
                onChange={(e) => onChangeForm({ ...form, currentReadiness: Number(e.target.value) })}
                className="w-full accent-[#4E5C4B]"
              />
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-[#1F241D]/15 bg-[#E8DCC4]/35 p-4">
            <h3 className="text-sm font-semibold">
              {isCompany ? 'Beskriv dagsläget' : 'Beskriv nuläget i relationen'}
            </h3>
            <div>
              <label className="block text-xs font-medium mb-1">
                {isCompany
                  ? 'Hur ser vardagen, ledarskapet och samarbetet ut idag?'
                  : 'Hur ser vardagen, kommunikationen och närheten ut mellan er idag?'}
              </label>
              <textarea
                rows={4}
                value={form.currentSituation}
                onChange={(e) => onChangeForm({ ...form, currentSituation: e.target.value })}
                placeholder={
                  isCompany
                    ? 'Skriv vad som fungerar bra nu och var ni ser mest friktion eller otydlighet...'
                    : 'Skriv vad som fungerar fint mellan er nu och var ni känner mest skav eller avstånd...'
                }
                className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {isCompany ? 'Största flaskhalsen just nu' : 'Största friktionen eller skavet just nu'}
              </label>
              <input
                type="text"
                value={form.keyFriction}
                onChange={(e) => onChangeForm({ ...form, keyFriction: e.target.value })}
                placeholder={
                  isCompany
                    ? 'Ex. Otydlig ansvarsfördelning eller hög belastning i ledningsgruppen'
                    : 'Ex. För lite ostörd tid eller missförstånd när tempot är högt'
                }
                className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="rounded-lg bg-[#4E5C4B] text-white px-4 py-1.5 text-xs font-semibold hover:opacity-95 cursor-pointer"
              >
                {isCompany ? 'Nästa: Önskat mål →' : 'Nästa: Önskad framtid →'}
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4 rounded-xl border border-[#1F241D]/15 bg-[#E8DCC4]/35 p-4 print:hidden">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">
                {isCompany ? 'Vart vill företaget nå? (Önskat läge)' : 'Vart vill ni nå tillsammans? (Önskad relation)'}
              </label>
              <textarea
                rows={4}
                value={form.desiredGoal}
                onChange={(e) => onChangeForm({ ...form, desiredGoal: e.target.value })}
                placeholder={
                  isCompany
                    ? 'Beskriv målbild, kultur, ledarskap och resultat som företaget vill uppnå...'
                    : 'Beskriv hur ni vill att relationen, samtalen och vardagen ska kännas framåt...'
                }
                className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div className="space-y-3">
              <div>
                <div className="flex justify-between text-xs font-medium mb-1">
                  <span>Målnivå för förflyttning</span>
                  <span className="font-bold">
                    {form.targetReadiness}% (+{gapPoints} enheter)
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={form.targetReadiness}
                  onChange={(e) => onChangeForm({ ...form, targetReadiness: Number(e.target.value) })}
                  className="w-full accent-[#C57B57]"
                />
              </div>
              <div>
                <p className="text-xs font-medium mb-1.5">Välj prioriterade fokusområden</p>
                <div className="flex flex-wrap gap-1.5">
                  {focusOptions.map((area) => {
                    const active = form.focusAreas.includes(area);
                    return (
                      <button
                        key={area}
                        type="button"
                        onClick={() => toggleFocusArea(area)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                          active
                            ? 'bg-[#4E5C4B] text-white border-[#4E5C4B]'
                            : 'bg-white text-[#1F241D] border-[#1F241D]/20'
                        }`}
                      >
                        {area}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="rounded-lg border border-[#1F241D]/25 bg-white px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
            >
              ← Tillbaka till dagsläge
            </button>
            <button
              type="button"
              onClick={() => setStep(3)}
              className="rounded-lg bg-[#4E5C4B] text-white px-4 py-1.5 text-xs font-semibold hover:opacity-95 cursor-pointer"
            >
              Visa WAYJS / FALK-rapport →
            </button>
          </div>
        </div>
      )}

      {/* Sammanställningsrapport (visas fullt i steg 3 samt vid utskrift) */}
      <div className={`${step === 3 ? 'block' : 'hidden'} print:block space-y-4 rounded-xl border border-[#1F241D]/15 bg-[#E8DCC4]/25 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1F241D]/15 pb-3">
          <div>
            <p className="text-[11px] uppercase tracking-wider opacity-65">
              {isCompany
                ? 'Konsultationsunderlag & Mervärdesplan'
                : 'Relationsunderlag & Mervärdesplan för Par'}
            </p>
            <h3 className="text-base font-bold">
              {form.companyName.trim() ||
                (isCompany ? 'Företag under konsultation' : 'Par under konsultation')}{' '}
              — {form.contactRole} ({form.teamSize})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-white/80 border border-[#1F241D]/15">
              {activeCaseStatus}
            </span>
            <span className="text-xs font-semibold px-3 py-1 rounded-full bg-[#4E5C4B]/15 text-[#2E3B2C]">
              Nuläge {form.currentReadiness}% → Mål {form.targetReadiness}% (+{gapPoints})
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="rounded-lg border border-[#1F241D]/15 bg-white/80 p-3.5 space-y-1.5">
            <p className="font-semibold uppercase tracking-wide text-[11px] opacity-70">
              {isCompany ? '1. Nuläge & Dagsläge' : '1. Relationsnuläge & Dagsläge'}
            </p>
            <p className="whitespace-pre-wrap leading-relaxed">
              {form.currentSituation.trim() || 'Ingen fritext angiven för dagsläget ännu.'}
            </p>
            {form.keyFriction.trim() && (
              <p className="pt-1 text-[11px] opacity-80">
                <span className="font-semibold">
                  {isCompany ? 'Huvudfriktion:' : 'Huvudskav / friktion:'}
                </span>{' '}
                {form.keyFriction}
              </p>
            )}
          </div>

          <div className="rounded-lg border border-[#1F241D]/15 bg-white/80 p-3.5 space-y-1.5">
            <p className="font-semibold uppercase tracking-wide text-[11px] opacity-70">
              {isCompany ? '2. Vart företaget vill nå' : '2. Vart ni vill nå tillsammans'}
            </p>
            <p className="whitespace-pre-wrap leading-relaxed">
              {form.desiredGoal.trim() || 'Ingen fritext angiven för önskat mål ännu.'}
            </p>
            <p className="pt-1 text-[11px] opacity-80">
              <span className="font-semibold">Valda fokusområden:</span> {form.focusAreas.join(', ')}
            </p>
          </div>
        </div>

        <div className="space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-wide opacity-75">
            {isCompany
              ? '3. Så tar WAYJS & FALK företaget från nuläge till mål — och skapar mervärde'
              : '3. Så tar WAYJS & FALK paret från nuläge till mål — och skapar mervärde'}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {valueItems.map((item) => {
              const isExpanded = selectedCardId === item.id;
              return (
                <div
                  key={item.id}
                  className={`rounded-lg border transition text-xs ${
                    isExpanded
                      ? 'md:col-span-2 border-[#4E5C4B] bg-white '
                      : 'border-[#1F241D]/15 bg-white/90 hover:border-[#4E5C4B]/60'
                  }`}
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => setSelectedCardId(isExpanded ? null : item.id)}
                    className="w-full text-left p-3.5 space-y-1.5 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-[#1F241D]">{item.title}</p>
                      <span className="shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#4E5C4B]/12 text-[#2E3B2C] print:hidden">
                        {isExpanded ? 'Dölj steg-för-steg guide' : 'Steg-för-steg guide'}
                      </span>
                    </div>
                    <p className="opacity-85 leading-relaxed">{item.detail}</p>
                    <p className="text-[11px] font-medium text-[#2E3B2C] pt-0.5">
                      Mervärde: {item.valueImpact}
                    </p>
                  </button>

                  {isExpanded && (
                    <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[#1F241D]/12 bg-[#E8DCC4]/25 space-y-2.5">
                      <div className="space-y-1">
                        <p className="text-[11px] font-bold uppercase tracking-wide opacity-70">
                          Fördjupad beskrivning
                        </p>
                        <p className="leading-relaxed opacity-90">{item.description}</p>
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-bold uppercase tracking-wide opacity-70">
                          Steg-för-steg guide för att nå målet
                        </p>
                        <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                          {item.steps.map((stepText, stepIdx) => (
                            <li key={`${item.id}-step-${stepIdx}`}>{stepText}</li>
                          ))}
                        </ol>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

function WayjsConsultationFunnelSection() {
  const [activeTrack, setActiveTrack] = useState<FunnelTrack>('company');
  const [companyForm, setCompanyForm] = useState<ConsultationAnswers>(() => createDefaultForm('company'));
  const [relationshipForm, setRelationshipForm] = useState<ConsultationAnswers>(() =>
    createDefaultForm('relationship')
  );

  const [cases, setCases] = useState<ConsultationCaseRecord[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(CASES_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [activeCaseByTrack, setActiveCaseByTrack] = useState<Record<FunnelTrack, string | null>>({
    company: null,
    relationship: null,
  });
  const [statusByTrack, setStatusByTrack] = useState<Record<FunnelTrack, CaseStatus>>({
    company: 'Nytt ärende',
    relationship: 'Nytt ärende',
  });
  const [statusFilter, setStatusFilter] = useState<'Alla' | CaseStatus>('Alla');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    try {
      window.localStorage.setItem(CASES_STORAGE_KEY, JSON.stringify(cases));
    } catch {
      // Ignorera lagringsfel i begränsat läge
    }
  }, [cases]);

  const currentForm = activeTrack === 'company' ? companyForm : relationshipForm;
  const setCurrentForm = activeTrack === 'company' ? setCompanyForm : setRelationshipForm;
  const activeCaseId = activeCaseByTrack[activeTrack];
  const activeCaseStatus = statusByTrack[activeTrack];

  const handleSaveCase = () => {
    const isCompany = activeTrack === 'company';
    const title =
      currentForm.companyName.trim() ||
      (isCompany ? 'Namnlöst företagsärende' : 'Namnlöst parärende');
    const subtitle = `${currentForm.contactRole} • ${currentForm.teamSize}`;
    const existingId = activeCaseByTrack[activeTrack];
    const nowLabel = new Date().toLocaleString('sv-SE', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    if (existingId) {
      setCases((prev) =>
        prev.map((c) =>
          c.id === existingId
            ? {
                ...c,
                track: activeTrack,
                title,
                subtitle,
                status: statusByTrack[activeTrack],
                updatedAt: nowLabel,
                currentReadiness: currentForm.currentReadiness,
                targetReadiness: currentForm.targetReadiness,
                answers: { ...currentForm },
              }
            : c
        )
      );
      return;
    }

    const newId = `W-${Math.floor(1000 + Math.random() * 9000)}`;
    const record: ConsultationCaseRecord = {
      id: newId,
      track: activeTrack,
      title,
      subtitle,
      status: statusByTrack[activeTrack],
      updatedAt: nowLabel,
      currentReadiness: currentForm.currentReadiness,
      targetReadiness: currentForm.targetReadiness,
      answers: { ...currentForm },
    };
    setCases((prev) => [record, ...prev]);
    setActiveCaseByTrack((prev) => ({ ...prev, [activeTrack]: newId }));
  };

  const handleLoadCase = (item: ConsultationCaseRecord) => {
    setActiveTrack(item.track);
    if (item.track === 'company') {
      setCompanyForm({ ...item.answers });
    } else {
      setRelationshipForm({ ...item.answers });
    }
    setActiveCaseByTrack((prev) => ({ ...prev, [item.track]: item.id }));
    setStatusByTrack((prev) => ({ ...prev, [item.track]: item.status }));
  };

  const handleUpdateCaseStatus = (caseId: string, nextStatus: CaseStatus) => {
    setCases((prev) =>
      prev.map((c) => (c.id === caseId ? { ...c, status: nextStatus } : c))
    );
    setActiveCaseByTrack((prev) => {
      if (prev.company === caseId) {
        setStatusByTrack((st) => ({ ...st, company: nextStatus }));
      }
      if (prev.relationship === caseId) {
        setStatusByTrack((st) => ({ ...st, relationship: nextStatus }));
      }
      return prev;
    });
  };

  const handleDeleteCase = (caseId: string) => {
    setCases((prev) => prev.filter((c) => c.id !== caseId));
    setActiveCaseByTrack((prev) => ({
      company: prev.company === caseId ? null : prev.company,
      relationship: prev.relationship === caseId ? null : prev.relationship,
    }));
  };

  const handleNewCaseForTrack = (track: FunnelTrack) => {
    if (track === 'company') {
      setCompanyForm(createDefaultForm('company'));
    } else {
      setRelationshipForm(createDefaultForm('relationship'));
    }
    setActiveCaseByTrack((prev) => ({ ...prev, [track]: null }));
    setStatusByTrack((prev) => ({ ...prev, [track]: 'Nytt ärende' }));
  };

  const filteredCases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cases.filter((c) => {
      const matchesStatus = statusFilter === 'Alla' || c.status === statusFilter;
      const matchesQuery =
        !q ||
        c.id.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q) ||
        (c.track === 'company' ? 'företag' : 'par relation').includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [cases, statusFilter, searchQuery]);

  return (
    <div className="space-y-4">
      {/* Spårväljare mellan Företag och Par & Relationer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1F241D]/15 bg-white/70 px-4 py-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Konsultationsspår">
          <button
            type="button"
            role="tab"
            aria-selected={activeTrack === 'company'}
            onClick={() => setActiveTrack('company')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              activeTrack === 'company'
                ? 'bg-[#4E5C4B] text-white'
                : 'bg-[#1F241D]/5 text-[#1F241D] hover:bg-[#1F241D]/10'
            }`}
          >
            Företag (Dagsläge, Mål &amp; Mervärde)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTrack === 'relationship'}
            onClick={() => setActiveTrack('relationship')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              activeTrack === 'relationship'
                ? 'bg-[#4E5C4B] text-white'
                : 'bg-[#1F241D]/5 text-[#1F241D] hover:bg-[#1F241D]/10'
            }`}
          >
            Par &amp; Relationer (Kopia)
          </button>
        </div>
        <p className="text-xs opacity-75">
          Ärendesystem • Totalt {cases.length} sparade {cases.length === 1 ? 'ärende' : 'ärenden'}
        </p>
      </div>

      {/* Huvudmodul till vänster + Ärendehanteringsmodul till höger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          <SingleConsultationFunnelCard
            track={activeTrack}
            form={currentForm}
            onChangeForm={setCurrentForm}
            onSaveCase={handleSaveCase}
            activeCaseId={activeCaseId}
            activeCaseStatus={activeCaseStatus}
            onChangeActiveCaseStatus={(st) =>
              setStatusByTrack((prev) => ({ ...prev, [activeTrack]: st }))
            }
            onNewCase={() => handleNewCaseForTrack(activeTrack)}
          />
        </div>

        {/* Modul till höger: Ärendehantering */}
        <aside
          aria-label="Ärendehanteringsmodul"
          className="lg:col-span-4 rounded-2xl border border-[#1F241D]/20 bg-white/80 p-5 space-y-4 print:hidden"
        >
          <div className="border-b border-[#1F241D]/15 pb-3">
            <p className="text-xs uppercase tracking-widest opacity-65">Ärendehantering</p>
            <h3 className="text-base font-semibold mt-0.5">Konsultationsärenden</h3>
            <p className="text-xs opacity-75 mt-0.5">
              Öppna, statushantera och följ upp både företags- och parärenden på ett ställe.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg border border-[#1F241D]/12 bg-[#E8DCC4]/40 p-2">
              <p className="text-[10px] uppercase opacity-70">Totalt</p>
              <p className="text-sm font-bold">{cases.length}</p>
            </div>
            <div className="rounded-lg border border-[#1F241D]/12 bg-[#E8DCC4]/40 p-2">
              <p className="text-[10px] uppercase opacity-70">Pågående</p>
              <p className="text-sm font-bold">
                {cases.filter((c) => c.status === 'Pågående' || c.status === 'Nytt ärende').length}
              </p>
            </div>
            <div className="rounded-lg border border-[#1F241D]/12 bg-[#E8DCC4]/40 p-2">
              <p className="text-[10px] uppercase opacity-70">Klart</p>
              <p className="text-sm font-bold">{cases.filter((c) => c.status === 'Klart').length}</p>
            </div>
          </div>

          <div className="space-y-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Sök ärende, företag, par eller ID..."
              aria-label="Sök ärende"
              className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
            />
            <select
              aria-label="Filtrera ärenden på status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'Alla' | CaseStatus)}
              className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
            >
              <option value="Alla">Alla statusar</option>
              {CASE_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
            {filteredCases.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#1F241D]/20 bg-[#E8DCC4]/25 p-4 text-xs opacity-75 text-center leading-relaxed">
                Inga sparade ärenden matchar filtret ännu. Fyll i dagsläge och mål till vänster och klicka på{' '}
                <span className="font-semibold">Spara som ärende</span>.
              </div>
            ) : (
              filteredCases.map((item) => {
                const isSelected = activeCaseByTrack[item.track] === item.id;
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-3 space-y-2 text-xs transition ${
                      isSelected
                        ? 'border-[#4E5C4B] bg-[#4E5C4B]/10'
                        : 'border-[#1F241D]/15 bg-[#E8DCC4]/35'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-[#1F241D]/15">
                            {item.id}
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#4E5C4B]/15 text-[#2E3B2C]">
                            {item.track === 'company' ? 'Företag' : 'Par & Relationer'}
                          </span>
                        </div>
                        <p className="font-semibold text-[#1F241D] mt-1">{item.title}</p>
                        <p className="text-[11px] opacity-75">{item.subtitle}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteCase(item.id)}
                        aria-label={`Ta bort ärende ${item.id}`}
                        className="text-[11px] opacity-65 hover:opacity-100 underline cursor-pointer"
                      >
                        Ta bort
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] opacity-75">
                      <span>
                        {item.currentReadiness}% → {item.targetReadiness}%
                      </span>
                      <span>{item.updatedAt}</span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <select
                        aria-label={`Status för ärende ${item.id}`}
                        value={item.status}
                        onChange={(e) => handleUpdateCaseStatus(item.id, e.target.value as CaseStatus)}
                        className="rounded-lg border border-[#1F241D]/20 bg-white px-2 py-1 text-[11px]"
                      >
                        {CASE_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleLoadCase(item)}
                        className="rounded-lg bg-[#4E5C4B] text-white px-2.5 py-1 text-[11px] font-semibold hover:opacity-95 cursor-pointer"
                      >
                        {isSelected ? 'Aktivt ärende' : 'Öppna ärende'}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function FeedbackCaseManagementAside({
  feedbackList,
  selectedTicketKey,
  onSelectTicketKey,
  copiedId,
  onCopyId,
}: {
  feedbackList: Array<{
    id?: string | number | null;
    rating?: string | null;
    feedback_text?: string | null;
    comment?: string | null;
    message_excerpt?: string | null;
    message_id?: string | null;
    session_id?: string | null;
    context_mode?: string | null;
    created_at?: string | null;
  }>;
  selectedTicketKey: string | null;
  onSelectTicketKey: (key: string | null) => void;
  copiedId: string | null;
  onCopyId: (idVal: string) => void;
}) {
  const storageKey = 'wayjs_feedback_cases_v1';
  const notesStorageKey = 'wayjs_feedback_case_notes_v1';

  const [statusMap, setStatusMap] = useState<Record<string, CaseStatus>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const [notesMap, setNotesMap] = useState<
    Record<string, { doneNotes: string; remainingNotes: string }>
  >(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(notesStorageKey);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const [activeTab, setActiveTab] = useState<'Aktiva' | 'Avslutat'>('Aktiva');
  const [statusFilter, setStatusFilter] = useState<'Alla' | CaseStatus>('Alla');
  const [searchQuery, setSearchQuery] = useState('');
  const [doneDraft, setDoneDraft] = useState('');
  const [remainingDraft, setRemainingDraft] = useState('');

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(statusMap));
    } catch {
      // Ignorera lagringsfel
    }
  }, [statusMap]);

  useEffect(() => {
    try {
      window.localStorage.setItem(notesStorageKey, JSON.stringify(notesMap));
    } catch {
      // Ignorera lagringsfel
    }
  }, [notesMap]);

  const entries = useMemo(() => {
    return feedbackList.map((item, idx) => {
      const key = item.id ? String(item.id) : `fb-${idx}`;
      const ratingLabel =
        item.rating === 'up'
          ? 'Positiv'
          : item.rating === 'down'
            ? 'Förbättring'
            : item.rating || 'ej angivet';
      const text = item.feedback_text || item.comment || 'Ingen fritext angiven.';
      const dateLabel = item.created_at ? new Date(item.created_at).toLocaleString('sv-SE') : '';
      const status: CaseStatus = statusMap[key] || 'Nytt ärende';
      const noteObj = notesMap[key] || { doneNotes: '', remainingNotes: '' };
      return {
        key,
        rawId: item.id ? String(item.id) : null,
        ratingLabel,
        text,
        excerpt: item.message_excerpt || null,
        messageId: item.message_id || null,
        sessionId: item.session_id || null,
        contextMode: item.context_mode || null,
        dateLabel,
        status,
        isArchived: status === 'Klart',
        doneNotes: noteObj.doneNotes,
        remainingNotes: noteObj.remainingNotes,
      };
    });
  }, [feedbackList, statusMap, notesMap]);

  const archivedEntries = useMemo(() => entries.filter((e) => e.isArchived), [entries]);
  const activePoolEntries = useMemo(() => entries.filter((e) => !e.isArchived), [entries]);

  const tabBaseEntries = activeTab === 'Avslutat' ? archivedEntries : activePoolEntries;

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tabBaseEntries.filter((entry) => {
      const matchesStatus =
        activeTab === 'Avslutat' || statusFilter === 'Alla' || entry.status === statusFilter;
      const matchesQuery =
        !q ||
        entry.key.toLowerCase().includes(q) ||
        entry.text.toLowerCase().includes(q) ||
        entry.ratingLabel.toLowerCase().includes(q) ||
        entry.doneNotes.toLowerCase().includes(q) ||
        entry.remainingNotes.toLowerCase().includes(q) ||
        (entry.contextMode ? entry.contextMode.toLowerCase().includes(q) : false);
      return matchesStatus && matchesQuery;
    });
  }, [tabBaseEntries, activeTab, statusFilter, searchQuery]);

  const activeEntry = useMemo(() => {
    if (!selectedTicketKey) return filteredEntries[0] || tabBaseEntries[0] || entries[0] || null;
    return (
      entries.find((e) => e.key === selectedTicketKey) ||
      filteredEntries[0] ||
      tabBaseEntries[0] ||
      entries[0] ||
      null
    );
  }, [entries, filteredEntries, tabBaseEntries, selectedTicketKey]);

  useEffect(() => {
    if (!activeEntry) {
      setDoneDraft('');
      setRemainingDraft('');
      return;
    }
    setDoneDraft(activeEntry.doneNotes || '');
    setRemainingDraft(activeEntry.remainingNotes || '');
  }, [activeEntry?.key, activeEntry?.doneNotes, activeEntry?.remainingNotes]);

  const handleSetStatus = (key: string, nextStatus: CaseStatus) => {
    setStatusMap((prev) => ({ ...prev, [key]: nextStatus }));
    if (nextStatus === 'Klart') {
      setActiveTab('Avslutat');
    } else if (activeTab === 'Avslutat') {
      setActiveTab('Aktiva');
    }
  };

  const handleSaveNotes = (key: string) => {
    setNotesMap((prev) => ({
      ...prev,
      [key]: {
        doneNotes: doneDraft.trim(),
        remainingNotes: remainingDraft.trim(),
      },
    }));
  };

  return (
    <aside
      aria-label="Ärendehantering – Feedbackärenden"
      className="lg:col-span-5 rounded-2xl border border-[#1F241D]/20 bg-white/80 p-5 space-y-4 "
    >
      <div className="border-b border-[#1F241D]/15 pb-3">
        <p className="text-xs uppercase tracking-widest opacity-65">Ärendehantering</p>
        <h3 className="text-base font-semibold mt-0.5">Feedbackärenden</h3>
        <p className="text-xs opacity-75 mt-0.5">
          Öppna, kommentera, statushantera och arkivera fritextfeedback till ledningen.
        </p>
      </div>

      <div className="flex items-center gap-2" role="tablist" aria-label="Feedbackflikar">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'Aktiva'}
          onClick={() => setActiveTab('Aktiva')}
          className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
            activeTab === 'Aktiva'
              ? 'bg-[#4E5C4B] text-white'
              : 'border border-[#1F241D]/15 bg-[#E8DCC4]/40 text-[#1F241D] hover:bg-[#E8DCC4]/70'
          }`}
        >
          Aktiva ({activePoolEntries.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'Avslutat'}
          onClick={() => setActiveTab('Avslutat')}
          className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
            activeTab === 'Avslutat'
              ? 'bg-[#4E5C4B] text-white'
              : 'border border-[#1F241D]/15 bg-[#E8DCC4]/40 text-[#1F241D] hover:bg-[#E8DCC4]/70'
          }`}
        >
          Avslutat ({archivedEntries.length})
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg border border-[#1F241D]/12 bg-[#E8DCC4]/40 p-2">
          <p className="text-[10px] uppercase opacity-70">Totalt</p>
          <p className="text-sm font-bold">{entries.length}</p>
        </div>
        <div className="rounded-lg border border-[#1F241D]/12 bg-[#E8DCC4]/40 p-2">
          <p className="text-[10px] uppercase opacity-70">Pågående</p>
          <p className="text-sm font-bold">{activePoolEntries.length}</p>
        </div>
        <div className="rounded-lg border border-[#1F241D]/12 bg-[#E8DCC4]/40 p-2">
          <p className="text-[10px] uppercase opacity-70">Avslutat</p>
          <p className="text-sm font-bold">{archivedEntries.length}</p>
        </div>
      </div>

      <div className="space-y-2">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Sök feedback, kommentar, betyg eller ID..."
          aria-label="Sök feedbackärende"
          className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
        />
        {activeTab === 'Aktiva' && (
          <select
            aria-label="Filtrera feedbackärenden på status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'Alla' | CaseStatus)}
            className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
          >
            <option value="Alla">Alla aktiva statusar</option>
            {CASE_STATUSES.filter((st) => st !== 'Klart').map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        )}
      </div>

      {activeEntry && (
        <div className="rounded-xl border border-[#4E5C4B]/40 bg-[#4E5C4B]/10 p-3 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2 text-[11px] opacity-80">
            <span className="font-semibold">Aktivt feedbackärende • {activeEntry.ratingLabel}</span>
            <span>{activeEntry.status === 'Klart' ? 'Avslutat' : activeEntry.status}</span>
          </div>
          <p className="whitespace-pre-wrap leading-relaxed">{activeEntry.text}</p>
          {activeEntry.excerpt && (
            <p className="text-[11px] opacity-80 rounded bg-white/70 p-2">
              <span className="font-semibold">FALKs svar:</span> {activeEntry.excerpt}
            </p>
          )}

          {/* Kommentarer: vad som gjorts och vad som återstår */}
          <div className="space-y-2 pt-1 border-t border-[#1F241D]/10">
            <div>
              <label className="block text-[11px] font-semibold mb-1">
                Vad som har gjorts
              </label>
              <textarea
                rows={2}
                value={doneDraft}
                onChange={(e) => setDoneDraft(e.target.value)}
                placeholder="Dokumentera utförda åtgärder..."
                className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">
                Vad som inte är gjort / återstår
              </label>
              <textarea
                rows={2}
                value={remainingDraft}
                onChange={(e) => setRemainingDraft(e.target.value)}
                placeholder="Dokumentera kvarstående punkter eller nästa steg..."
                className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleSaveNotes(activeEntry.key)}
                className="rounded-lg border border-[#1F241D]/20 bg-white px-2.5 py-1 text-[11px] font-semibold hover:bg-black/5 cursor-pointer"
              >
                Spara kommentarer
              </button>
              <button
                type="button"
                onClick={() =>
                  handleSetStatus(
                    activeEntry.key,
                    activeEntry.status === 'Klart' ? 'Pågående' : 'Klart'
                  )
                }
                className="rounded-lg bg-[#4E5C4B] text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
              >
                {activeEntry.status === 'Klart' ? 'Flytta till Aktiva' : 'Markera som Avslutat'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
            {activeEntry.rawId ? (
              <button
                type="button"
                onClick={() => onCopyId(activeEntry.rawId!)}
                className="underline font-medium cursor-pointer"
              >
                {copiedId === activeEntry.rawId ? 'ID kopierat' : `Kopiera ID (${activeEntry.rawId})`}
              </button>
            ) : (
              <span className="opacity-70">Post #{activeEntry.key}</span>
            )}
            <button
              type="button"
              onClick={() =>
                onSelectTicketKey(selectedTicketKey === activeEntry.key ? null : activeEntry.key)
              }
              className="rounded-lg border border-[#1F241D]/20 bg-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
            >
              {selectedTicketKey === activeEntry.key ? 'Dölj kontext' : 'Öppna kontext'}
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
        {filteredEntries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#1F241D]/20 bg-[#E8DCC4]/25 p-4 text-xs opacity-75 text-center leading-relaxed">
            {activeTab === 'Avslutat'
              ? 'Inga avslutade feedbackärenden ännu.'
              : 'Inga aktiva feedbackärenden matchar filtret.'}
          </div>
        ) : (
          filteredEntries.map((entry) => {
            const isSelected = selectedTicketKey === entry.key;
            return (
              <div
                key={entry.key}
                className={`rounded-xl border p-3 space-y-2 text-xs transition ${
                  isSelected
                    ? 'border-[#4E5C4B] bg-[#4E5C4B]/10'
                    : 'border-[#1F241D]/15 bg-[#E8DCC4]/35'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-[#1F241D]/15">
                        {entry.ratingLabel}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#4E5C4B]/15 text-[#2E3B2C]">
                        {entry.status === 'Klart' ? 'Avslutat' : entry.status}
                      </span>
                    </div>
                    <p className="font-semibold text-[#1F241D] mt-1 line-clamp-2">{entry.text}</p>
                    {entry.dateLabel && <p className="text-[11px] opacity-75">{entry.dateLabel}</p>}
                    {(entry.doneNotes || entry.remainingNotes) && (
                      <div className="mt-1.5 rounded bg-white/75 p-2 text-[11px] space-y-0.5">
                        {entry.doneNotes && (
                          <p>
                            <span className="font-semibold">Gjort:</span> {entry.doneNotes}
                          </p>
                        )}
                        {entry.remainingNotes && (
                          <p>
                            <span className="font-semibold">Återstår:</span> {entry.remainingNotes}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <select
                    aria-label={`Status för feedbackärende ${entry.key}`}
                    value={entry.status}
                    onChange={(e) => handleSetStatus(entry.key, e.target.value as CaseStatus)}
                    className="rounded-lg border border-[#1F241D]/20 bg-white px-2 py-1 text-[11px]"
                  >
                    {CASE_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st === 'Klart' ? 'Avslutat' : st}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onSelectTicketKey(isSelected ? null : entry.key)}
                    className="rounded-lg bg-[#4E5C4B] text-white px-2.5 py-1 text-[11px] font-semibold hover:opacity-95 cursor-pointer"
                  >
                    {isSelected ? 'Valt ärende' : 'Öppna ärende'}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

export default function WayjsLeadershipPage() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [days, setDays] = useState<number>(30);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);

  const [stats, setStats] = useState<LeadershipStatsPayload | null>(null);
  const [recommendations, setRecommendations] = useState<RecommendationItem[]>([]);
  const [feedbackList, setFeedbackList] = useState<FeedbackEntry[]>([]);
  const [loopSummary, setLoopSummary] = useState<LoopSummaryPayload | null>(null);
  const [privacyMeta, setPrivacyMeta] = useState<LeadershipPrivacyMeta | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [selectedTicketKey, setSelectedTicketKey] = useState<string | null>(null);
  const [activePortalTab, setActivePortalTab] = useState<'oversikt' | 'organisationer' | 'feedback' | 'konsultation'>('oversikt');
  const [cohortSearch, setCohortSearch] = useState('');
  const [comparePrevYear, setComparePrevYear] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authFormError, setAuthFormError] = useState<string | null>(null);
  const [requiresLoginModule, setRequiresLoginModule] = useState(false);

  const loadLeadershipData = useCallback(async (token: string, selectedDays: number) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `${BACKEND_BASE}/api/admin/wayjs-leadership?days=${encodeURIComponent(String(selectedDays))}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (res.status === 401 || res.status === 403) {
        router.replace('/');
        return;
      }

      const data = await res.json();
      if (!res.ok || data.status !== 'success') {
        setErrorMsg(data.error || 'Kunde inte hämta ledningsdata.');
        setLoading(false);
        return;
      }

      setAuthorized(true);
      setStats(data.stats || null);
      setRecommendations(Array.isArray(data.recommendations) ? data.recommendations : []);
      setFeedbackList(
        Array.isArray(data.recent_text_feedback) ? data.recent_text_feedback : []
      );
      setLoopSummary(data.loop_summary && typeof data.loop_summary === 'object' ? data.loop_summary : null);
      setPrivacyMeta(data.privacy && typeof data.privacy === 'object' ? data.privacy : null);
      setLastSyncedAt(new Date().toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch (err) {
      const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
      setErrorMsg(`Nätverksfel vid hämtning av ledningsdata mot ${BACKEND_BASE}${detail}.`);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    let active = true;

    async function init() {
      try {
        await enforceSessionExpiry();
        const {
          data: { session },
        } = await supabase.auth.getSession();

        let user = session?.user ?? null;
        let token = session?.access_token ?? null;

        if (!user) {
          const {
            data: { user: fetchedUser },
            error,
          } = await supabase.auth.getUser();
          if (!error && fetchedUser) {
            user = fetchedUser;
          }
        }

        if (!user || !token) {
          if (active) {
            setRequiresLoginModule(true);
            setLoading(false);
          }
          return;
        }

        if (active) {
          setRequiresLoginModule(false);
          setUserId(user.id);
          setAccessToken(token);
          await loadLeadershipData(token, days);
        }
      } catch {
        if (active) {
          setRequiresLoginModule(true);
          setLoading(false);
        }
      }
    }

    init();
    return () => {
      active = false;
    };
  }, [days, loadLeadershipData, router]);


  if (!authorized && loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#E8DCC4] text-[#1F241D]">
        <p className="text-sm tracking-wide opacity-80">Verifierar Wayjs ledningsbehörighet...</p>
      </div>
    );
  }

  if (!authorized && requiresLoginModule) {
    return (
      <div className="min-h-screen bg-[radial-gradient(circle_at_top_right,#FBF8F1_0%,#F3EDE0_48%,#E9DFCC_100%)] text-[#1F241D] px-4 py-10 flex items-center justify-center">
        <div className="w-full max-w-lg rounded-2xl border border-[#D8CEBA] bg-[#F5EFE3] p-6 sm:p-7 shadow-sm space-y-5">
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-[0.14em] text-[#5B6756]">Wayjs Ledningsportal</p>
            <h1 className="font-serif text-2xl text-[#1F241D]">Logga in</h1>
            <p className="text-xs text-[#3F4A3C]">
              Åtkomst kontrolleras mot Wayjs ledningsbehörighet.
            </p>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setAuthFormError(null);
              setAuthSubmitting(true);
              try {
                const { data, error } = await supabase.auth.signInWithPassword({
                  email: authEmail.trim(),
                  password: authPassword,
                });
                if (error || !data.session?.access_token || !data.session?.user) {
                  setAuthFormError(error?.message || 'Kunde inte logga in med angivna uppgifter.');
                  setAuthSubmitting(false);
                  return;
                }
                setRequiresLoginModule(false);
                setUserId(data.session.user.id);
                setAccessToken(data.session.access_token);
                await loadLeadershipData(data.session.access_token, days);
              } catch {
                setAuthFormError('Nätverksfel vid inloggning.');
              } finally {
                setAuthSubmitting(false);
              }
            }}
            className="space-y-3.5"
          >
            <div>
              <label htmlFor="leadership-login-email" className="block text-xs font-medium text-[#1F241D] mb-1">
                E-postadress
              </label>
              <input
                id="leadership-login-email"
                type="email"
                required
                autoComplete="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="namn@wayjs.com"
                className="w-full rounded-xl border border-[#D8CEBA] bg-white/90 px-3.5 py-2 text-sm text-[#1F241D] focus:outline-none focus:ring-2 focus:ring-[#3B4A37]/30"
              />
            </div>

            <div>
              <label htmlFor="leadership-login-password" className="block text-xs font-medium text-[#1F241D] mb-1">
                Lösenord
              </label>
              <input
                id="leadership-login-password"
                type="password"
                required
                autoComplete="current-password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-[#D8CEBA] bg-white/90 px-3.5 py-2 text-sm text-[#1F241D] focus:outline-none focus:ring-2 focus:ring-[#3B4A37]/30"
              />
            </div>

            {(authFormError || errorMsg) && (
              <div className="rounded-xl bg-[#FBEAE3] border border-[#E5B8A5] px-3.5 py-2.5 text-xs text-[#7E3416]">
                {authFormError || errorMsg}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="submit"
                disabled={authSubmitting}
                className="rounded-xl bg-[#3B4A37] hover:bg-[#2F3C2C] disabled:opacity-60 text-[#F5F1E8] px-4 py-2 text-xs font-semibold transition cursor-pointer"
              >
                {authSubmitting ? 'Loggar in...' : 'Logga in'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

const activePeriodLabel = days === 365 ? '1 år' : `${days} dagar`;
  const a1 = stats?.a1_value_and_utility || {};
  const a2 = stats?.a2_flow_and_dropoff || {};
  const a3 = stats?.a3_trends_and_feedback || {};
  const series = Array.isArray(a3.daily_series) ? a3.daily_series : [];
  const maxMsgs = Math.max(1, ...series.map((p) => Number(p.messages_count || 0)));
  const maxOutcomes = Math.max(
    1,
    ...series.map(
      (p) =>
        Number(p.goals_created_count || 0) +
        Number(p.insights_created_count || 0) +
        Number(p.calibrations_count || 0)
    )
  );
  const activeCurr = Number(a1.active_users_period ?? 0);
  const activePrev = Number(a1.active_users_prev_period ?? 0);
  const activeDelta = activeCurr - activePrev;
  const returningUsers = Number(a1.returning_users_period ?? 0);
  const returnRatePct = activeCurr > 0 ? Math.min(100, Math.round((returningUsers / activeCurr) * 100)) : 0;
  const utilitySignalsPeriod =
    Number(a1.insights?.insights_period ?? 0) +
    Number(a1.calibrations?.calibrations_period ?? 0) +
    Number(a1.goals?.goals_period ?? 0);
  const signalsPerActiveUser = activeCurr > 0 ? (utilitySignalsPeriod / activeCurr).toFixed(1) : '0.0';
  const totalConvsPeriod = Number(a2.conversations_period ?? 0);
  const shortConvsPeriod = Number(a2.short_conversations_le_2_msgs ?? 0);
  const shortConvSharePct = totalConvsPeriod > 0 ? Math.round((shortConvsPeriod / totalConvsPeriod) * 100) : 0;
  return (
    <div className="w-full min-h-screen max-w-none m-0 p-0 overflow-x-clip">
      <div className="w-full min-h-screen flex flex-col lg:flex-row bg-[#F2ECE1] text-[#1D241C]">
          {/* B2B-inspirerad vänster sidopanel för Wayjs ledning */}
          <aside className="w-full lg:w-[248px] shrink-0 bg-gradient-to-b from-[#42523D] via-[#3B4A37] to-[#2F3C2C] text-[#E6E2D8] flex flex-col justify-between p-5 shadow-[4px_0_24px_-12px_rgba(24,32,22,0.35)]">
            <div className="space-y-6">
              <div>
                <p className="text-[11px] uppercase tracking-[0.14em] text-[#C8D0C2]">Wayjs Ledningsportal</p>
                <p className="mt-1 font-serif text-lg text-white leading-snug">FALK Effekt &amp; Utvärdering</p>
                <p className="mt-1 text-xs text-[#C8D0C2]">Endast behörig ledning</p>
              </div>

              <nav aria-label="Ledningsportalens vyer" className="space-y-1">
                {[
                  { key: 'oversikt', label: 'Översikt & Effektbevis' },
                  { key: 'organisationer', label: 'Organisationer & Jämförelse' },
                  { key: 'feedback', label: 'Feedback & Åtgärder' },
                  { key: 'konsultation', label: 'Konsultation & Mervärde' },
                ].map((tab) => {
                  const active = activePortalTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setActivePortalTab(tab.key as typeof activePortalTab)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-[13.5px] transition cursor-pointer ${
                        active
                          ? 'bg-gradient-to-r from-[#65765E] to-[#586852] text-white font-medium ring-1 ring-inset ring-white/15'
                          : 'text-[#DCE2D6] hover:bg-[#495944]/85 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </nav>

              <div className="rounded-xl bg-white/10 border border-white/10 p-3.5 text-xs space-y-1.5">
                <div className="font-semibold text-white">Integritet &amp; Kohort (k-anonymitet)</div>
                <div className="text-[#DCE2D6]">
                  Tröskel (k_min): <strong>{privacyMeta?.k_min ?? 5}</strong>
                </div>
                <div className="text-[#DCE2D6]">
                  Kohortstorlek: <strong>{privacyMeta?.cohort_size ?? (a1.active_users_period ?? 0)}</strong>
                </div>
                <div className="text-[#DCE2D6]">
                  Status: <strong>{privacyMeta?.k_anonymity_met === false ? 'Begränsad (< k_min)' : 'Aktiv / Aggregerad'}</strong>
                </div>
              </div>
            </div>

            <div className="pt-4 mt-6 border-t border-white/10 space-y-2 text-xs">
              {userId && <div className="text-[#C8D0C2] truncate">Verifierat konto aktivt</div>}
              <button
                type="button"
                onClick={() => router.push('/')}
                className="w-full rounded-xl border border-white/20 bg-white/10 hover:bg-white/15 px-3 py-2 text-left text-white font-medium transition cursor-pointer"
              >
                Tillbaka till FALK
              </button>
            </div>
          </aside>

          {/* Huvudyta */}
          <main className="flex-1 min-w-0 bg-[radial-gradient(circle_at_top_right,#FBF8F1_0%,#F3EDE0_48%,#E9DFCC_100%)] px-5 sm:px-8 py-6 space-y-6">
            <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1F241D]/15 pb-5">
              <div>
                <p className="text-xs uppercase tracking-widest opacity-65">Wayjs Ledningsstyrning</p>
                <h1 className="text-2xl font-serif font-semibold mt-0.5">
                  FALK Effekt, Utvärdering &amp; Organisationsjämförelse
                </h1>
                <p className="text-xs opacity-75 mt-1">
                  Följer upp om FALK fungerar, skapar faktisk nytta och hjälper användare och organisationer över{' '}
                  {days === 365 ? '1 år' : `${days} dagar`}
                  {comparePrevYear
                    ? ` • Jämför med föregående år (${days === 365 ? '1 år' : `${days} dagar`})`
                    : ''}.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  aria-label="Tidsperiod"
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="rounded-lg border border-[#1F241D]/25 bg-white/80 px-3 py-1.5 text-xs font-medium"
                >
                  <option value={7}>7 dagar</option>
                  <option value={30}>30 dagar</option>
                  <option value={90}>90 dagar</option>
                  <option value={365}>1 år</option>
                </select>
                <button
                  type="button"
                  onClick={() => setComparePrevYear((prev) => !prev)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    comparePrevYear
                      ? 'border-[#3B4A37] bg-[#3B4A37] text-[#F5F1E8]'
                      : 'border-[#1F241D]/25 bg-white/80 hover:bg-white text-[#1F241D]'
                  }`}
                >
                  {comparePrevYear
                    ? `Föregående år (${days === 365 ? '1 år' : `${days} dagar`}): På`
                    : `Jämför föregående år (${days === 365 ? '1 år' : `${days} dagar`})`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const exportPayload = {
                      exported_at: new Date().toISOString(),
                      days,
                      privacy: privacyMeta,
                      loop_summary: loopSummary,
                      stats,
                      recommendations,
                      feedback_count: feedbackList.length,
                    };
                    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], {
                      type: 'application/json; charset=utf-8',
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `wayjs-leadership-${days}d.json`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    URL.revokeObjectURL(url);
                  }}
                  className="rounded-lg border border-[#1F241D]/25 bg-white/80 hover:bg-white px-3 py-1.5 text-xs font-semibold transition cursor-pointer"
                >
                  Exportera JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const csvRows = [
                      ['period_days', 'active_users_current', 'active_users_previous', 'returning_users', 'goals_period', 'insights_period', 'calibrations_period', 'conversations_period', 'avg_messages_per_conversation', 'short_conversations_le_2', 'k_min', 'last_synced_at'],
                      [
                        String(days),
                        String(activeCurr),
                        String(activePrev),
                        String(returningUsers),
                        String(a1.goals?.goals_period ?? 0),
                        String(a1.insights?.insights_period ?? 0),
                        String(a1.calibrations?.calibrations_period ?? 0),
                        String(a2.conversations_period ?? 0),
                        String(a2.avg_messages_per_conversation ?? 0),
                        String(a2.short_conversations_le_2_msgs ?? 0),
                        String(privacyMeta?.k_min ?? 5),
                        lastSyncedAt ?? '',
                      ],
                    ];
                    const csvContent = csvRows
                      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(';'))
                      .join('\n');
                    const blob = new Blob([csvContent], { type: 'text/csv; charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `wayjs-leadership-${days}d.csv`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    URL.revokeObjectURL(url);
                  }}
                  className="rounded-lg border border-[#1F241D]/25 bg-white/80 hover:bg-white px-3 py-1.5 text-xs font-semibold transition cursor-pointer"
                >
                  Exportera CSV
                </button>
              </div>
            </header>

            {errorMsg && (
              <div className="rounded-xl border border-red-800/30 bg-red-900/10 p-4 text-sm flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="font-medium">{errorMsg}</p>
                  <p className="text-xs opacity-75">
                    Endpoint: <code className="font-mono">{BACKEND_BASE}/api/admin/wayjs-leadership</code>
                    {lastSyncedAt ? ` • Senaste synk: ${lastSyncedAt}` : ''}
                  </p>
                </div>
                {accessToken && (
                  <button
                    type="button"
                    onClick={() => loadLeadershipData(accessToken, days)}
                    className="rounded-lg border border-[#1F241D]/25 bg-white/85 hover:bg-white px-3 py-1.5 text-xs font-semibold transition cursor-pointer"
                  >
                    Försök igen
                  </button>
                )}
              </div>
            )}

            {activePortalTab === 'oversikt' && (
              <div className="space-y-6">
                <section aria-label="Nyckeltal" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  <div className="rounded-[20px] border border-[#1F241D]/10 bg-[#EEDEC9] text-[#1F241D] px-4 py-3.5 shadow-[0_2px_10px_-6px_rgba(31,36,29,0.2)] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span className="h-11 w-11 shrink-0 rounded-full bg-[#E3CEB2]/80 border border-[#1F241D]/8 flex items-center justify-center text-[#7A654E]" aria-hidden="true">
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                          <circle cx="9" cy="7" r="4" />
                          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                        </svg>
                      </span>
                      <div className="min-w-0">
                        <p className="text-[12px] font-medium text-[#1F241D]/70 truncate">Aktiva användare (A1)</p>
                        <div className="flex items-baseline gap-2 mt-0.5">
                          <span className="text-[28px] font-bold tracking-tight leading-none">{activeCurr}</span>
                          <span className="text-[11px] font-medium text-[#1F241D]/60 truncate">
                            {activeDelta >= 0 ? `+${activeDelta}` : activeDelta} vs föreg.
                          </span>
                        </div>
                      </div>
                    </div>
                    <span className="h-6 w-6 shrink-0 rounded-full bg-[#F7EFE4]/60 border border-[#1F241D]/15 flex items-center justify-center text-xs text-[#1F241D]/70" aria-hidden="true">
                      &rsaquo;
                    </span>
                  </div>

                  <div className="rounded-[20px] border border-[#1F241D]/10 bg-[#C5D5C1] text-[#1F241D] px-4 py-3.5 shadow-[0_2px_10px_-6px_rgba(31,36,29,0.2)] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span className="h-11 w-11 shrink-0 rounded-full bg-[#B4C6B0]/80 border border-[#1F241D]/8 flex items-center justify-center text-[#455A41]" aria-hidden="true">
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                          <circle cx="12" cy="12" r="9" />
                          <circle cx="12" cy="12" r="4" />
                          <path d="M12 3v3m0 12v3M3 12h3m12 0h3" />
                        </svg>
                      </span>
                      <div className="min-w-0">
                        <p className="text-[12px] font-medium text-[#1F241D]/70 truncate">Mål &amp; Framsteg (A1)</p>
                        <div className="flex items-baseline gap-2 mt-0.5">
                          <span className="text-[28px] font-bold tracking-tight leading-none">{a1.goals?.goals_period ?? 0} nya</span>
                          <span className="text-[11px] font-medium text-[#1F241D]/60 truncate">
                            {a1.goals?.avg_progress ?? 0}% snitt
                          </span>
                        </div>
                      </div>
                    </div>
                    <span className="h-6 w-6 shrink-0 rounded-full bg-[#E6EFE4]/60 border border-[#1F241D]/15 flex items-center justify-center text-xs text-[#1F241D]/70" aria-hidden="true">
                      &rsaquo;
                    </span>
                  </div>

                  <div className="rounded-[20px] border border-white/15 bg-[#C46A44] text-[#FBF7F2] px-4 py-3.5 shadow-[0_4px_14px_-6px_rgba(120,45,16,0.35)] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span className="h-11 w-11 shrink-0 rounded-full bg-[#B85E39] border border-white/15 flex items-center justify-center text-[#FBF7F2]" aria-hidden="true">
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                          <path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z" />
                        </svg>
                      </span>
                      <div className="min-w-0">
                        <p className="text-[12px] font-medium text-[#FBF7F2]/85 truncate">Insikter &amp; Kompass (A1)</p>
                        <div className="flex items-baseline gap-2 mt-0.5">
                          <span className="text-[28px] font-bold tracking-tight leading-none">{utilitySignalsPeriod}</span>
                          <span className="text-[11px] font-medium text-[#FBF7F2]/75 truncate">
                            {a1.insights?.insights_period ?? 0} insikter
                          </span>
                        </div>
                      </div>
                    </div>
                    <span className="h-6 w-6 shrink-0 rounded-full bg-transparent border border-white/30 flex items-center justify-center text-xs text-[#FBF7F2]/90" aria-hidden="true">
                      &rsaquo;
                    </span>
                  </div>

                  <div className="rounded-[20px] border border-white/15 bg-[#3B4E37] text-[#F2EFE9] px-4 py-3.5 shadow-[0_4px_14px_-6px_rgba(20,28,18,0.4)] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span className="h-11 w-11 shrink-0 rounded-full bg-[#334430] border border-white/12 flex items-center justify-center text-[#E6E2D8]" aria-hidden="true">
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                        </svg>
                      </span>
                      <div className="min-w-0">
                        <p className="text-[12px] font-medium text-[#F2EFE9]/80 truncate">Samtal &amp; Drop-off (A2)</p>
                        <div className="flex items-baseline gap-2 mt-0.5">
                          <span className="text-[28px] font-bold tracking-tight leading-none">{a2.conversations_period ?? 0}</span>
                          <span className="text-[11px] font-medium text-[#F2EFE9]/70 truncate">
                            {a2.avg_messages_per_conversation ?? 0} snitt
                          </span>
                        </div>
                      </div>
                    </div>
                    <span className="h-6 w-6 shrink-0 rounded-full bg-transparent border border-white/25 flex items-center justify-center text-xs text-[#F2EFE9]/85" aria-hidden="true">
                      &rsaquo;
                    </span>
                  </div>
                </section>

                {/* Effekt- & nyttosammanfattning för ledningen */}
                <section aria-label="Effektbevis och nyttoindikatorer" className="rounded-xl border border-[#1F241D]/15 bg-white/75 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold">Effekt- &amp; nyttoutvärdering: Hjälper FALK användarna?</h2>
                      <p className="text-xs opacity-70">
                        Härledda effektmått från verifierad periodstatistik (A1/A2) för att bedöma faktisk nytta och friktion.
                      </p>
                    </div>
                    <span className="rounded-full bg-[#4E5C4B]/15 text-[#2E3B2C] px-3 py-1 text-xs font-semibold">
                      Återkomstgrad: {returnRatePct}%
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                    <div className="rounded-lg border border-[#1F241D]/12 bg-[#E8DCC4]/35 p-3.5 space-y-1">
                      <p className="font-semibold opacity-75">Nyttosignaler per aktiv användare</p>
                      <p className="text-xl font-bold">{signalsPerActiveUser}</p>
                      <p className="opacity-75">Mål + insikter + kalibreringar dividerat med aktiva användare i perioden.</p>
                    </div>
                    <div className="rounded-lg border border-[#1F241D]/12 bg-[#E8DCC4]/35 p-3.5 space-y-1">
                      <p className="font-semibold opacity-75">Korta samtal / tidig drop-off (≤2 medd)</p>
                      <p className="text-xl font-bold">{shortConvSharePct}%</p>
                      <p className="opacity-75">{a2.short_conversations_le_2_msgs ?? 0} av {a2.conversations_period ?? 0} samtal i perioden.</p>
                    </div>
                    <div className="rounded-lg border border-[#1F241D]/12 bg-[#E8DCC4]/35 p-3.5 space-y-1">
                      <p className="font-semibold opacity-75">Feedbackbalans (Positiv / Förbättring)</p>
                      <p className="text-xl font-bold">
                        {a1.feedback?.positive_feedback ?? 0} / {a1.feedback?.negative_feedback ?? 0}
                      </p>
                      <p className="opacity-75">Totalt {a1.feedback?.feedback_period ?? 0} registrerade feedbackmarkeringar i perioden.</p>
                    </div>
                  </div>
                </section>

                <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="rounded-xl border border-[#1F241D]/15 bg-white/60 p-5 space-y-3">
                    <h2 className="text-base font-semibold">Daglig samtalsaktivitet (A2 / A3)</h2>
                    <p className="text-xs opacity-70">Antal meddelanden per dag över vald period.</p>
                    <div className="h-44 flex items-end gap-1 pt-3 overflow-x-auto">
                      {series.map((pt) => {
                        const hPct = Math.max(4, Math.round((Number(pt.messages_count || 0) / maxMsgs) * 100));
                        return (
                          <div
                            key={pt.day}
                            title={`${pt.day}: ${pt.messages_count} meddelanden, ${pt.conversations_count} samtal`}
                            className="flex-1 min-w-[6px] flex flex-col items-center justify-end h-full"
                          >
                            <div
                              style={{ height: `${hPct}%` }}
                              className="w-full rounded-t bg-[#1F241D]/80"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#1F241D]/15 bg-white/60 p-5 space-y-3">
                    <h2 className="text-base font-semibold">Daglig nytta: Mål, Insikter &amp; Kalibrering (A1 / A3)</h2>
                    <p className="text-xs opacity-70">
                      Nya mål + insikter + kompasskalibreringar per dag.
                    </p>
                    <div className="h-44 flex items-end gap-1 pt-3 overflow-x-auto">
                      {series.map((pt) => {
                        const totalOut =
                          Number(pt.goals_created_count || 0) +
                          Number(pt.insights_created_count || 0) +
                          Number(pt.calibrations_count || 0);
                        const hPct = Math.max(4, Math.round((totalOut / maxOutcomes) * 100));
                        return (
                          <div
                            key={pt.day}
                            title={`${pt.day}: ${totalOut} nyttosignaler (mål ${pt.goals_created_count}, insikter ${pt.insights_created_count}, kalibrering ${pt.calibrations_count})`}
                            className="flex-1 min-w-[6px] flex flex-col items-center justify-end h-full"
                          >
                            <div
                              style={{ height: `${hPct}%` }}
                              className="w-full rounded-t bg-[#3B5B45]"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>
              </div>
            )}

            {activePortalTab === 'organisationer' && (
              <section aria-label="Organisationer och kohortjämförelse" className="rounded-2xl border border-[#1F241D]/12 bg-white/80 p-5 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1F241D]/12 pb-3">
                  <div>
                    <h2 className="text-base font-semibold">Organisationer &amp; Kohortjämförelse</h2>
                    <p className="text-xs opacity-70">
                      Jämför periodkohorter, effektindikatorer (A1–A3) och integritetströskel (k &ge; {privacyMeta?.k_min ?? 5}) med full transparens.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={cohortSearch}
                      onChange={(e) => setCohortSearch(e.target.value)}
                      placeholder="Sök kohort eller signal..."
                      aria-label="Sök kohort eller signal"
                      className="rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
                    />
                    {accessToken && (
                      <button
                        type="button"
                        onClick={() => loadLeadershipData(accessToken, days)}
                        className="rounded-lg border border-[#1F241D]/20 bg-[#F2ECE1] hover:bg-[#E8DCC4] px-3 py-1.5 text-xs font-semibold transition cursor-pointer"
                      >
                        Synka nu{lastSyncedAt ? ` (${lastSyncedAt})` : ''}
                      </button>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-[#1F241D]/12 bg-[#E8DCC4]/35 p-3.5 text-xs space-y-1">
                  <p className="font-semibold">Datakälla, GDPR &amp; k-anonymitet (k = {privacyMeta?.k_min ?? 5})</p>
                  <p className="opacity-80">
                    RPC <code className="font-mono">get_wayjs_leadership_stats</code> levererar aggregerad plattforms-/periodsstatistik (A1–A3) utan enskilda personuppgifter. Kohorter under tröskeln <code className="font-mono">k &lt; {privacyMeta?.k_min ?? 5}</code> maskeras automatiskt för att förhindra baklängesidentifiering.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  <div className="rounded-xl border border-[#1F241D]/12 bg-[#F7F3EA] p-4">
                    <p className="text-[11px] uppercase tracking-wider opacity-65">Effektsignal / Aktiv (A1)</p>
                    <p className="text-xl font-bold mt-1">{signalsPerActiveUser}</p>
                    <p className="text-xs opacity-70 mt-0.5">Mål + insikter + kalibreringar per aktiv användare</p>
                  </div>
                  <div className="rounded-xl border border-[#1F241D]/12 bg-[#F7F3EA] p-4">
                    <p className="text-[11px] uppercase tracking-wider opacity-65">Korta samtal &le; 2 medd (A2)</p>
                    <p className="text-xl font-bold mt-1">{shortConvSharePct}%</p>
                    <p className="text-xs opacity-70 mt-0.5">{shortConvsPeriod} av {totalConvsPeriod} samtal i vald period</p>
                  </div>
                  <div className="rounded-xl border border-[#1F241D]/12 bg-[#F7F3EA] p-4">
                    <p className="text-[11px] uppercase tracking-wider opacity-65">Behörighets- &amp; integritetsläge</p>
                    <p className="text-xl font-bold mt-1">k &ge; {privacyMeta?.k_min ?? 5}</p>
                    <p className="text-xs opacity-70 mt-0.5">Endast verifierad Wayjs ledning ({userId ? 'session aktiv' : 'verifierad'})</p>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-[#1F241D]/12">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#EFE9DC] border-b border-[#1F241D]/12 text-[#1F241D]/75">
                        <th className="py-2.5 px-3 font-semibold">Kohort / Segment</th>
                        <th className="py-2.5 px-3 font-semibold">Aktiva (A1)</th>
                        <th className="py-2.5 px-3 font-semibold">Samtal (A2)</th>
                        <th className="py-2.5 px-3 font-semibold">Nyttosignaler</th>
                        <th className="py-2.5 px-3 font-semibold">k-anonymitet</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1F241D]/10 bg-white/60">
                      {[
                        {
                          name: `Föregående år (${days === 365 ? '1 år' : `${days} dagar`}) — Samma tidsperiod`,
                          kMet: activePrev >= (privacyMeta?.k_min ?? 5),
                          activeVal: activePrev >= (privacyMeta?.k_min ?? 5) ? String(activePrev) : `Maskerad (k < ${privacyMeta?.k_min ?? 5})`,
                          convVal: comparePrevYear ? `Jämförelse aktiv (${days === 365 ? '1 år' : `${days} dagar`})` : 'Jämförelsebas',
                          sigVal: `${activeDelta >= 0 ? `+${activeDelta}` : activeDelta} aktiva vs bas`,
                        },
                        {
                          name: `Aktiv period (${days === 365 ? '1 år' : `${days} dagar`}) — Aggregerad plattform`,
                          kMet: activeCurr >= (privacyMeta?.k_min ?? 5),
                          activeVal: activeCurr >= (privacyMeta?.k_min ?? 5) ? String(activeCurr) : `Maskerad (k < ${privacyMeta?.k_min ?? 5})`,
                          convVal: activeCurr >= (privacyMeta?.k_min ?? 5) ? String(totalConvsPeriod) : '—',
                          sigVal: activeCurr >= (privacyMeta?.k_min ?? 5) ? String(utilitySignalsPeriod) : '—',
                        },
                        {
                          name: `Föregående period (${days === 365 ? '1 år' : `${days} dagar`}) — Jämförelsebas`,
                          kMet: activePrev >= (privacyMeta?.k_min ?? 5),
                          activeVal: activePrev >= (privacyMeta?.k_min ?? 5) ? String(activePrev) : `Maskerad (k < ${privacyMeta?.k_min ?? 5})`,
                          convVal: 'Jämförelsebas',
                          sigVal: `${activeDelta >= 0 ? `+${activeDelta}` : activeDelta} aktiva`,
                        },
                        {
                          name: 'Organisationsspecifik uppdelning (per kund/skola)',
                          kMet: false,
                          activeVal: 'Ej i RPC-payload',
                          convVal: '—',
                          sigVal: 'Kräver k >= 5 segment',
                        },
                      ]
                        .filter((row) =>
                          !cohortSearch.trim()
                            ? true
                            : `${row.name} ${row.activeVal} ${row.convVal} ${row.sigVal}`
                                .toLowerCase()
                                .includes(cohortSearch.trim().toLowerCase())
                        )
                        .map((row) => (
                          <tr key={row.name}>
                            <td className="py-2.5 px-3 font-medium">{row.name}</td>
                            <td className="py-2.5 px-3">{row.activeVal}</td>
                            <td className="py-2.5 px-3">{row.convVal}</td>
                            <td className="py-2.5 px-3">{row.sigVal}</td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                  row.kMet
                                    ? 'bg-[#C5D5C1] text-[#1F241D]'
                                    : 'bg-[#EEDEC9] text-[#5A4732]'
                                }`}
                              >
                                {row.kMet ? `k ≥ ${privacyMeta?.k_min ?? 5} OK` : `k < ${privacyMeta?.k_min ?? 5} / Avvaktar`}
                              </span>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {activePortalTab === 'feedback' && (
              <div className="space-y-6">
                <section className="rounded-xl border border-[#1F241D]/15 bg-white/65 p-5 space-y-4">
                  <h2 className="text-base font-semibold">Konkreta förbättringsförslag på åtgärder</h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {recommendations.map((rec) => (
                      <div
                        key={rec.id}
                        className="rounded-lg border border-[#1F241D]/15 bg-[#E8DCC4]/45 p-4 space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-xs opacity-75">
                          <span>{rec.area}</span>
                          <span className="uppercase font-medium">Prioritet: {rec.priority}</span>
                        </div>
                        <h3 className="font-semibold text-sm">{rec.title}</h3>
                        <p className="text-xs opacity-85">Observation: {rec.observation}</p>
                        <p className="text-xs font-medium">Åtgärd: {rec.recommended_action}</p>
                      </div>
                    ))}
                  </div>
                </section>

                <section
                  aria-label="Senaste fritextfeedback till ledningen – ärendesystem"
                  className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
                >
                  {/* Vänster: Senaste fritextfeedback till ledningen */}
                  <div className="lg:col-span-7 rounded-xl border border-[#1F241D]/15 bg-white/65 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-base font-semibold">Senaste fritextfeedback till ledningen</h2>
                      <span className="text-xs font-medium opacity-75">
                        {feedbackList.length} {feedbackList.length === 1 ? 'post' : 'poster'}
                      </span>
                    </div>

                    <div className="space-y-2.5 max-h-[28rem] overflow-y-auto pr-1">
                      {feedbackList.length === 0 ? (
                        <p className="text-xs opacity-70">Ingen fritextfeedback registrerad ännu.</p>
                      ) : (
                        feedbackList.map((item, idx) => {
                          const ticketKey = item.id || `${idx}`;
                          const isOpen = selectedTicketKey === ticketKey;
                          const summaryText = item.feedback_text || item.comment || '';
                          return (
                            <div
                              key={ticketKey}
                              role="button"
                              tabIndex={0}
                              onClick={() => setSelectedTicketKey(isOpen ? null : ticketKey)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedTicketKey(isOpen ? null : ticketKey);
                                }
                              }}
                              className={`rounded-lg border transition p-3 space-y-1.5 cursor-pointer ${
                                isOpen
                                  ? 'border-[#4E5C4B] bg-[#E8DCC4]/75'
                                  : 'border-[#1F241D]/15 bg-[#E8DCC4]/40 hover:bg-[#E8DCC4]/65'
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] opacity-70">
                                <span>
                                  Betyg:{' '}
                                  {item.rating === 'up'
                                    ? 'Positiv'
                                    : item.rating === 'down'
                                      ? 'Förbättring'
                                      : item.rating || 'ej angivet'}
                                </span>
                                <span>
                                  {item.created_at
                                    ? new Date(item.created_at).toLocaleString('sv-SE')
                                    : ''}
                                </span>
                              </div>
                              <p className="text-xs whitespace-pre-wrap">{summaryText}</p>
                              <p className="text-[11px] underline opacity-75">
                                {isOpen ? 'Dölj ticket-kontext' : 'Visa ticket-kontext'}
                              </p>
                              {isOpen && (
                                <div
                                  className="mt-2 pt-2 border-t border-[#1F241D]/15 text-[11px] space-y-2 opacity-90"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {item.message_excerpt ? (
                                    <div className="rounded-lg bg-[#1F241D]/[0.04] px-2.5 py-2 space-y-1">
                                      <p className="font-semibold text-[11px]">FALKs svar som feedbacken gäller:</p>
                                      <p className="whitespace-pre-wrap leading-relaxed">{item.message_excerpt}</p>
                                    </div>
                                  ) : (
                                    <p className="italic opacity-75">
                                      Inget FALK-svar bifogat som kontext på denna feedbackpost.
                                    </p>
                                  )}

                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] opacity-80">
                                    <div className="space-y-0.5">
                                      {item.id && (
                                        <div className="flex items-center gap-2">
                                          <span>Ticket-ID: {item.id}</span>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              navigator.clipboard?.writeText(String(item.id));
                                              setCopiedId(String(item.id));
                                              setTimeout(() => setCopiedId(null), 1500);
                                            }}
                                            className="underline hover:opacity-100"
                                          >
                                            {copiedId === String(item.id) ? 'Kopierat' : 'Kopiera'}
                                          </button>
                                        </div>
                                      )}
                                      {item.message_id && <p>Meddelande-ID: {item.message_id}</p>}
                                      {item.session_id && <p>Samtal / Session: {item.session_id}</p>}
                                      {item.context_mode && <p>Kontextläge: {item.context_mode}</p>}
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Höger: Ärendehantering för Feedback */}
                  <FeedbackCaseManagementAside
                    feedbackList={feedbackList}
                    selectedTicketKey={selectedTicketKey}
                    onSelectTicketKey={setSelectedTicketKey}
                    copiedId={copiedId}
                    onCopyId={(idVal) => {
                      navigator.clipboard?.writeText(idVal);
                      setCopiedId(idVal);
                      setTimeout(() => setCopiedId(null), 1500);
                    }}
                  />
                </section>
              </div>
            )}

            {activePortalTab === 'konsultation' && <WayjsConsultationFunnelSection />}
          </main>
        </div>
      </div>
  );
}
