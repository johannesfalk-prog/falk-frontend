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

const WAYJS_FOCUS_AREAS = [
  'Ledarskap & rolltydlighet',
  'Strategisk riktning & exekvering',
  'Tillit, kultur & samarbete',
  'Hållbar energi & arbetsbelastning',
  'Beslutsfart & förändringskraft',
];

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

  const contentParts: string[] = ['BT', '/F1 11 Tf', '48 760 Td', '15 TL'];
  lines.slice(0, 44).forEach((raw, i) => {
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

function WayjsConsultationFunnelSection() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [form, setForm] = useState<ConsultationAnswers>({
    companyName: '',
    contactRole: 'VD / Ledning',
    teamSize: '25–100 medarbetare',
    currentReadiness: 55,
    targetReadiness: 85,
    currentSituation: '',
    desiredGoal: '',
    focusAreas: ['Ledarskap & rolltydlighet', 'Strategisk riktning & exekvering'],
    keyFriction: '',
  });

  const gapPoints = Math.max(0, form.targetReadiness - form.currentReadiness);

  const toggleFocusArea = (area: string) => {
    setForm((prev) => {
      const exists = prev.focusAreas.includes(area);
      const next = exists ? prev.focusAreas.filter((a) => a !== area) : [...prev.focusAreas, area];
      return { ...prev, focusAreas: next.length > 0 ? next : [area] };
    });
  };

  interface WayjsValueCardItem {
    id: string;
    title: string;
    detail: string;
    valueImpact: string;
    description: string;
    steps: string[];
  }

  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);

  const buildFallbackSteps = (title: string, detail: string, valueImpact: string): { description: string; steps: string[] } => ({
    description: `${detail} Under konsultationen kopplas "${title}" direkt till företagets nuläge och mål för att säkerställa att arbetet omsätts i praktisk handling.`,
    steps: [
      `Kartlägg nuläge & friktion för "${title}" tillsammans med berörda roller och dokumentera utgångsläget.`,
      `Definiera tydligt målläge och gemensamma spelregler i WAYJS konsultation.`,
      `Aktivera löpande uppföljning och reflektion i FALK för att förankra förflyttningen i vardagen.`,
      `Följ upp effekten mot målet (${valueImpact.toLowerCase()}) och justera nästa steg.`,
    ],
  });

  const wayjsValueItems = useMemo<WayjsValueCardItem[]>(() => {
    const raw: Array<{
      id: string;
      title: string;
      detail: string;
      valueImpact: string;
      description?: string;
      steps?: string[];
    }> = [];

    if (form.focusAreas.includes('Ledarskap & rolltydlighet')) {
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
    if (form.focusAreas.includes('Strategisk riktning & exekvering')) {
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
    if (form.focusAreas.includes('Tillit, kultur & samarbete')) {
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
    if (form.focusAreas.includes('Hållbar energi & arbetsbelastning')) {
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
    if (form.focusAreas.includes('Beslutsfart & förändringskraft')) {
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

    return raw.map((entry) => {
      const fb = buildFallbackSteps(entry.title, entry.detail, entry.valueImpact);
      return {
        id: entry.id,
        title: entry.title,
        detail: entry.detail,
        valueImpact: entry.valueImpact,
        description: entry.description || fb.description,
        steps: entry.steps && entry.steps.length > 0 ? entry.steps : fb.steps,
      };
    });
  }, [form.focusAreas]);

  const handleSavePdf = () => {
    const companyLabel = form.companyName.trim() || 'Företag under konsultation';
    const lines: string[] = [
      'WAYJS KONSULTATIONSRAPPORT - NULAGE, MAL & MERVARDE',
      `Foretag: ${companyLabel} | Roll: ${form.contactRole} | Storlek: ${form.teamSize}`,
      `Nulage: ${form.currentReadiness}% -> Onskat mal: ${form.targetReadiness}% (Gap: +${gapPoints} enheter)`,
      `Fokusomraden: ${form.focusAreas.join(', ') || 'Ej valt'}`,
      '--- NULAGE & DAGSLAGE ---',
      form.currentSituation.trim() || 'Ej ifyllt under konsultationen.',
      '--- ONSKAT MAL ---',
      form.desiredGoal.trim() || 'Ej ifyllt under konsultationen.',
      '--- HUVUDFRIKTION ---',
      form.keyFriction.trim() || 'Ej angiven.',
      '--- VAD WAYJS & FALK BIDRAR MED OCH MERVARDE ---',
    ];
    wayjsValueItems.forEach((item, idx) => {
      lines.push(`${idx + 1}. ${item.title}`);
      lines.push(`   Insats: ${item.detail}`);
      lines.push(`   Mervarde: ${item.valueImpact}`);
    });

    const bytes = buildPdfBytes(lines);
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = companyLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'wayjs-konsultation';
    a.href = url;
    a.download = `${slug}-wayjs-rapport.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  return (
    <section
      aria-label="WAYJS Konsultationsfunnel och rapport"
      className="rounded-2xl border border-[#1F241D]/20 bg-white/80 p-6 space-y-6 shadow-xs print:border-black/30 print:bg-white print:shadow-none"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1F241D]/15 pb-4">
        <div>
          <p className="text-xs uppercase tracking-widest opacity-65">WAYJS Konsultationsfunnel</p>
          <h2 className="text-xl font-semibold mt-0.5">
            Dagsläge, Mål &amp; Mervärde med WAYJS / FALK
          </h2>
          <p className="text-xs opacity-75 mt-1 max-w-2xl">
            Används vid konsultation för att kartlägga var företaget står idag, vart ni vill nå och exakt hur WAYJS och FALK driver förflyttningen och skapar mervärde.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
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
          { id: 1 as const, label: '1. Dagsläge & Nuläge' },
          { id: 2 as const, label: '2. Önskat Mål & Fokus' },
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
            <h3 className="text-sm font-semibold">Företagsprofil &amp; Nuläge</h3>
            <div>
              <label className="block text-xs font-medium mb-1">Företagsnamn</label>
              <input
                type="text"
                value={form.companyName}
                onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                placeholder="Ex. Nordisk Industri AB"
                className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium mb-1">Roll i konsultationen</label>
                <input
                  type="text"
                  value={form.contactRole}
                  onChange={(e) => setForm({ ...form, contactRole: e.target.value })}
                  className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Organisationens storlek</label>
                <input
                  type="text"
                  value={form.teamSize}
                  onChange={(e) => setForm({ ...form, teamSize: e.target.value })}
                  className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
                />
              </div>
            </div>
            <div>
              <div className="flex justify-between text-xs font-medium mb-1">
                <span>Skattat nuläge idag</span>
                <span className="font-bold">{form.currentReadiness}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={form.currentReadiness}
                onChange={(e) => setForm({ ...form, currentReadiness: Number(e.target.value) })}
                className="w-full accent-[#4E5C4B]"
              />
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-[#1F241D]/15 bg-[#E8DCC4]/35 p-4">
            <h3 className="text-sm font-semibold">Beskriv dagsläget</h3>
            <div>
              <label className="block text-xs font-medium mb-1">Hur ser vardagen, ledarskapet och samarbetet ut idag?</label>
              <textarea
                rows={4}
                value={form.currentSituation}
                onChange={(e) => setForm({ ...form, currentSituation: e.target.value })}
                placeholder="Skriv vad som fungerar bra nu och var ni ser mest friktion eller otydlighet..."
                className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Största flaskhalsen just nu</label>
              <input
                type="text"
                value={form.keyFriction}
                onChange={(e) => setForm({ ...form, keyFriction: e.target.value })}
                placeholder="Ex. Otydlig ansvarsfördelning eller hög belastning i ledningsgruppen"
                className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="rounded-lg bg-[#4E5C4B] text-white px-4 py-1.5 text-xs font-semibold hover:opacity-95 cursor-pointer"
              >
                Nästa: Önskat mål →
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4 rounded-xl border border-[#1F241D]/15 bg-[#E8DCC4]/35 p-4 print:hidden">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Vart vill företaget nå? (Önskat läge)</label>
              <textarea
                rows={4}
                value={form.desiredGoal}
                onChange={(e) => setForm({ ...form, desiredGoal: e.target.value })}
                placeholder="Beskriv målbild, kultur, ledarskap och resultat som företaget vill uppnå..."
                className="w-full rounded-lg border border-[#1F241D]/20 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div className="space-y-3">
              <div>
                <div className="flex justify-between text-xs font-medium mb-1">
                  <span>Målnivå för förflyttning</span>
                  <span className="font-bold">{form.targetReadiness}% (+{gapPoints} enheter)</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={form.targetReadiness}
                  onChange={(e) => setForm({ ...form, targetReadiness: Number(e.target.value) })}
                  className="w-full accent-[#C57B57]"
                />
              </div>
              <div>
                <p className="text-xs font-medium mb-1.5">Välj prioriterade fokusområden</p>
                <div className="flex flex-wrap gap-1.5">
                  {WAYJS_FOCUS_AREAS.map((area) => {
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
            <p className="text-[11px] uppercase tracking-wider opacity-65">Konsultationsunderlag &amp; Mervärdesplan</p>
            <h3 className="text-base font-bold">
              {form.companyName.trim() || 'Företag under konsultation'} — {form.contactRole} ({form.teamSize})
            </h3>
          </div>
          <div className="text-xs font-semibold px-3 py-1 rounded-full bg-[#4E5C4B]/15 text-[#2E3B2C]">
            Nuläge {form.currentReadiness}% → Mål {form.targetReadiness}% (+{gapPoints})
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="rounded-lg border border-[#1F241D]/15 bg-white/80 p-3.5 space-y-1.5">
            <p className="font-semibold uppercase tracking-wide text-[11px] opacity-70">1. Nuläge &amp; Dagsläge</p>
            <p className="whitespace-pre-wrap leading-relaxed">
              {form.currentSituation.trim() || 'Ingen fritext angiven för dagsläget ännu.'}
            </p>
            {form.keyFriction.trim() && (
              <p className="pt-1 text-[11px] opacity-80">
                <span className="font-semibold">Huvudfriktion:</span> {form.keyFriction}
              </p>
            )}
          </div>

          <div className="rounded-lg border border-[#1F241D]/15 bg-white/80 p-3.5 space-y-1.5">
            <p className="font-semibold uppercase tracking-wide text-[11px] opacity-70">2. Vart företaget vill nå</p>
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
            3. Så tar WAYJS &amp; FALK företaget från nuläge till mål — och skapar mervärde
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {wayjsValueItems.map((item) => {
              const isExpanded = selectedCardId === item.id;
              return (
                <div
                  key={item.id}
                  className={`rounded-lg border transition text-xs ${
                    isExpanded
                      ? 'md:col-span-2 border-[#4E5C4B] bg-white shadow-xs'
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
    } catch {
      setErrorMsg('Nätverksfel vid hämtning av ledningsdata.');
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
          if (active) router.replace('/');
          return;
        }

        if (active) {
          setUserId(user.id);
          setAccessToken(token);
          await loadLeadershipData(token, days);
        }
      } catch {
        if (active) router.replace('/');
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

  return (
    <div className="min-h-screen bg-[#E8DCC4] text-[#1F241D] px-6 py-8">
      <div className="max-w-6xl mx-auto space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1F241D]/15 pb-5">
          <div>
            <p className="text-xs uppercase tracking-widest opacity-65">Wayjs Ledningsstyrning</p>
            <h1 className="text-2xl font-semibold">FALK Effekt, Statistik & Förbättringsåtgärder</h1>
          </div>
          <div className="flex items-center gap-3">
            <select
              aria-label="Tidsperiod"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="rounded-lg border border-[#1F241D]/25 bg-white/70 px-3 py-1.5 text-sm"
            >
              <option value={7}>Senaste 7 dagarna</option>
              <option value={30}>Senaste 30 dagarna</option>
              <option value={90}>Senaste 90 dagarna</option>
            </select>
            <button
              type="button"
              onClick={() => router.push('/')}
              className="rounded-lg border border-[#1F241D]/25 px-3 py-1.5 text-sm hover:bg-black/5"
            >
              Tillbaka till FALK
            </button>
          </div>
        </header>

        {errorMsg && (
          <div className="rounded-xl border border-red-800/30 bg-red-900/10 p-4 text-sm">
            {errorMsg}
          </div>
        )}

        <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="rounded-xl border border-[#1F241D]/15 bg-white/60 p-4">
            <p className="text-xs opacity-70">Aktiva användare (A1)</p>
            <p className="text-2xl font-semibold mt-1">{a1.active_users_period ?? 0}</p>
            <p className="text-xs opacity-65 mt-1">
              Föregående period: {a1.active_users_prev_period ?? 0} • Återkommande:{' '}
              {a1.returning_users_period ?? 0}
            </p>
          </div>

          <div className="rounded-xl border border-[#1F241D]/15 bg-white/60 p-4">
            <p className="text-xs opacity-70">Mål & Framsteg (A1)</p>
            <p className="text-2xl font-semibold mt-1">{a1.goals?.goals_period ?? 0} nya</p>
            <p className="text-xs opacity-65 mt-1">
              Snittframsteg: {a1.goals?.avg_progress ?? 0}% • Slutförda: {a1.goals?.completed_goals ?? 0}
            </p>
          </div>

          <div className="rounded-xl border border-[#1F241D]/15 bg-white/60 p-4">
            <p className="text-xs opacity-70">Insikter & Kompass (A1)</p>
            <p className="text-2xl font-semibold mt-1">
              {(a1.insights?.insights_period ?? 0) + (a1.calibrations?.calibrations_period ?? 0)}
            </p>
            <p className="text-xs opacity-65 mt-1">
              Insikter: {a1.insights?.insights_period ?? 0} • Kalibreringar:{' '}
              {a1.calibrations?.calibrations_period ?? 0}
            </p>
          </div>

          <div className="rounded-xl border border-[#1F241D]/15 bg-white/60 p-4">
            <p className="text-xs opacity-70">Samtal & Drop-off (A2)</p>
            <p className="text-2xl font-semibold mt-1">{a2.conversations_period ?? 0} samtal</p>
            <p className="text-xs opacity-65 mt-1">
              Snitt: {a2.avg_messages_per_conversation ?? 0} medd • Korta (≤2):{' '}
              {a2.short_conversations_le_2_msgs ?? 0}
            </p>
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
            <h2 className="text-base font-semibold">Daglig nytta: Mål, Insikter & Kalibrering (A1 / A3)</h2>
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

        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-[#1F241D]/15 bg-white/65 p-5 space-y-3">
            <h2 className="text-base font-semibold">Senaste fritextfeedback till ledningen</h2>
            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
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
                      className="rounded-lg border border-[#1F241D]/15 bg-[#E8DCC4]/40 hover:bg-[#E8DCC4]/65 transition p-3 space-y-1.5 cursor-pointer"
                    >
                      <div className="flex items-center justify-between text-[11px] opacity-70">
                        <span>
                          Betyg: {item.rating === 'up' ? 'Positiv' : item.rating === 'down' ? 'Förbättring' : item.rating || 'ej angivet'}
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
        </section>

        <WayjsConsultationFunnelSection />
      </div>
    </div>
  );
}
