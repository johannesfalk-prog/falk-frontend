'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Brain,
  CheckCircle2,
  Compass,
  Lightbulb,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  COMPASS_FOUR,
  DEVELOPMENT_AREAS,
  GoalItem,
  JournalChapterItem,
  LoopFollowupStatus,
  MemoryItem,
  computeCompassFromAreas,
} from '../lib/types';

export interface CalibrationSnapshot {
  id: string;
  scores: Record<string, number>;
  created_at: string;
}

export interface DashboardInsightPreview {
  id: string;
  content: string;
  type?: string;
  created_at?: string;
}

interface DashboardViewProps {
  backendUrl: string;
  getAuthHeaders: () => Promise<Record<string, string>>;
  darkMode: boolean;
  savedCompassScores: Record<string, number> | null;
  insights: DashboardInsightPreview[];
  onOpenCalibration: () => void;
  onStartReflection: (promptText: string) => void;
  onBackToChat: () => void;
  onSyncLatestScores?: (scores: Record<string, number>) => void;
}

function extractCompassValues(
  scores: Record<string, number> | null
): Record<'Personlig' | 'Relation' | 'Arbete' | 'Liv', number> | null {
  if (!scores || typeof scores !== 'object') return null;

  const hasAreaKeys = DEVELOPMENT_AREAS.some(
    (a) => typeof scores[a.name] === 'number'
  );
  if (hasAreaKeys) {
    const computed = computeCompassFromAreas(scores);
    return {
      Personlig: Number.isFinite(computed.Personlig) ? computed.Personlig : 0,
      Relation: Number.isFinite(computed.Relation) ? computed.Relation : 0,
      Arbete: Number.isFinite(computed.Arbete) ? computed.Arbete : 0,
      Liv: Number.isFinite(computed.Liv) ? computed.Liv : 0,
    };
  }

  const p = scores.Personlig ?? scores.personal;
  const r = scores.Relation ?? scores.relation;
  const w = scores.Arbete ?? scores.work;
  const l = scores.Liv ?? scores.life;

  if ([p, r, w, l].some((v) => typeof v === 'number' && Number.isFinite(v))) {
    return {
      Personlig: typeof p === 'number' && Number.isFinite(p) ? p : 0,
      Relation: typeof r === 'number' && Number.isFinite(r) ? r : 0,
      Arbete: typeof w === 'number' && Number.isFinite(w) ? w : 0,
      Liv: typeof l === 'number' && Number.isFinite(l) ? l : 0,
    };
  }

  return null;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' });
}

export default function DashboardView({
  backendUrl,
  getAuthHeaders,
  darkMode,
  savedCompassScores,
  insights,
  onOpenCalibration,
  onStartReflection,
  onBackToChat,
  onSyncLatestScores,
}: DashboardViewProps) {
  const [calibrations, setCalibrations] = useState<CalibrationSnapshot[]>([]);
  const [goals, setGoals] = useState<GoalItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Nytt mål-formulär
  const [newGoalTitle, setNewGoalTitle] = useState('');
  const [newGoalArea, setNewGoalArea] = useState<string>(
    DEVELOPMENT_AREAS[0].name
  );
  const [isAddingGoal, setIsAddingGoal] = useState(false);
  const [goalActionId, setGoalActionId] = useState<string | null>(null);
  const [newGoalMicroStep, setNewGoalMicroStep] = useState('');
  const [newGoalSourceInsightId, setNewGoalSourceInsightId] = useState<string | null>(null);

  // Compass Journal ("Livsboken") & FALKs Minne (Kontinuitet)
  const [journalChapters, setJournalChapters] = useState<JournalChapterItem[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [deletingMemoryId, setDeletingMemoryId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'journal' | 'memories'>('overview');

  const fetchDashboardData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const [calRes, goalsRes, journalRes, memoriesRes] = await Promise.all([
        fetch(`${backendUrl}/api/calibration`, { headers }),
        fetch(`${backendUrl}/api/goals`, { headers }),
        fetch(`${backendUrl}/api/journal`, { headers }),
        fetch(`${backendUrl}/api/memories`, { headers }),
      ]);

      if (calRes.ok) {
        const calJson = await calRes.json();
        const rawList = Array.isArray(calJson?.calibrations)
          ? calJson.calibrations
          : Array.isArray(calJson)
            ? calJson
            : [];
        const normalized: CalibrationSnapshot[] = rawList
          .filter(
            (item: Record<string, unknown>) =>
              item && typeof item.scores === 'object' && item.scores !== null
          )
          .map((item: Record<string, unknown>, idx: number) => ({
            id: String(item.id || `cal-${idx}`),
            scores: item.scores as Record<string, number>,
            created_at: String(item.created_at || ''),
          }));
        setCalibrations(normalized);
        if (normalized.length > 0 && onSyncLatestScores) {
          onSyncLatestScores(normalized[0].scores);
        }
      }

      if (goalsRes.ok) {
        const goalsJson = await goalsRes.json();
        const list = Array.isArray(goalsJson?.goals)
          ? goalsJson.goals
          : Array.isArray(goalsJson)
            ? goalsJson
            : [];
        setGoals(list as GoalItem[]);
      }

      if (journalRes.ok) {
        const journalJson = await journalRes.json();
        const chaptersList = Array.isArray(journalJson?.chapters)
          ? journalJson.chapters
          : [];
        setJournalChapters(chaptersList as JournalChapterItem[]);
      }

      if (memoriesRes.ok) {
        const memoriesJson = await memoriesRes.json();
        const memoriesList = Array.isArray(memoriesJson?.memories)
          ? memoriesJson.memories
          : [];
        setMemories(memoriesList as MemoryItem[]);
      }
    } catch {
      setError('Kunde inte hämta utvecklingsdata just nu.');
    } finally {
      setLoading(false);
    }
  }, [backendUrl, getAuthHeaders, onSyncLatestScores]);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  // Senaste poäng: prioritera databasens senaste rad, annars prop/localStorage
  const activeScores = useMemo(() => {
    if (calibrations.length > 0) return calibrations[0].scores;
    return savedCompassScores;
  }, [calibrations, savedCompassScores]);

  const previousScores = useMemo(() => {
    if (calibrations.length > 1) return calibrations[1].scores;
    return null;
  }, [calibrations]);

  const compassValues = useMemo(
    () => extractCompassValues(activeScores),
    [activeScores]
  );

  const averageCompassScore = useMemo(() => {
    if (!compassValues) return null;
    const sum =
      compassValues.Personlig +
      compassValues.Relation +
      compassValues.Arbete +
      compassValues.Liv;
    return Math.round(sum / 4);
  }, [compassValues]);

  // Kronologisk serie (äldst -> nyast, max 8 punkter) för utvecklingsgrafen
  const trendSeries = useMemo(() => {
    const chrono = [...calibrations].reverse().slice(-8);
    return chrono.map((snap, idx) => {
      const c = extractCompassValues(snap.scores) || {
        Personlig: 0,
        Relation: 0,
        Arbete: 0,
        Liv: 0,
      };
      const avg = Math.round((c.Personlig + c.Relation + c.Arbete + c.Liv) / 4);
      return {
        id: snap.id,
        label: formatShortDate(snap.created_at) || `#${idx + 1}`,
        avg,
        ...c,
      };
    });
  }, [calibrations]);

  // Hitta lägsta område för reflektionsförslag
  const focusSuggestion = useMemo(() => {
    if (!activeScores) return null;
    let lowestArea: string | null = null;
    let lowestVal = 101;
    for (const area of DEVELOPMENT_AREAS) {
      const val = activeScores[area.name];
      if (typeof val === 'number' && val < lowestVal) {
        lowestVal = val;
        lowestArea = area.name;
      }
    }
    if (!lowestArea) return null;
    return { area: lowestArea, score: lowestVal };
  }, [activeScores]);

  // Mål-CRUD
  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newGoalTitle.trim();
    if (!title || isAddingGoal) return;

    setIsAddingGoal(true);
    try {
      const headers = await getAuthHeaders();
      const microStepTrimmed = newGoalMicroStep.trim();
      const res = await fetch(`${backendUrl}/api/goals`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title,
          area: newGoalArea,
          progress: 0,
          status: 'active',
          micro_step: microStepTrimmed || undefined,
          source_insight_id: newGoalSourceInsightId || undefined,
          followup_status: 'aktiv' as LoopFollowupStatus,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.goal) {
          setGoals((prev) => [data.goal as GoalItem, ...prev]);
        } else {
          await fetchDashboardData();
        }
        setNewGoalTitle('');
        setNewGoalMicroStep('');
        setNewGoalSourceInsightId(null);
      }
    } finally {
      setIsAddingGoal(false);
    }
  };

  const handleUpdateGoalProgress = async (
    goal: GoalItem,
    nextProgress: number
  ) => {
    const clamped = Math.max(0, Math.min(100, nextProgress));
    const nextStatus = clamped >= 100 ? 'completed' : 'active';
      const nextFollowupStatus: LoopFollowupStatus = clamped >= 100 ? 'genomförd' : 'aktiv';
    setGoalActionId(goal.id);
    setGoals((prev) =>
      prev.map((g) =>
        g.id === goal.id ? { ...g, progress: clamped, status: nextStatus, followup_status: nextFollowupStatus } : g
      )
    );
    try {
      const headers = await getAuthHeaders();
      await fetch(`${backendUrl}/api/goals`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
            id: goal.id,
            progress: clamped,
            status: nextStatus,
            followup_status: nextFollowupStatus,
          }),
      });
    } finally {
      setGoalActionId(null);
    }
  };

  const handleDeleteGoal = async (goalId: string) => {
    setGoalActionId(goalId);
    setGoals((prev) => prev.filter((g) => g.id !== goalId));
    try {
      const headers = await getAuthHeaders();
      await fetch(
        `${backendUrl}/api/goals?id=${encodeURIComponent(goalId)}`,
        {
          method: 'DELETE',
          headers,
        }
      );
    } finally {
      setGoalActionId(null);
    }
  };

  const handleDeleteMemory = async (memoryId: string) => {
    if (!memoryId || deletingMemoryId) return;
    setDeletingMemoryId(memoryId);
    const prevMemories = memories;
    setMemories((prev) => prev.filter((m) => m.id !== memoryId));
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `${backendUrl}/api/memories/${encodeURIComponent(memoryId)}`,
        {
          method: 'DELETE',
          headers,
        }
      );
      if (!res.ok) {
        setMemories(prevMemories);
      }
    } catch {
      setMemories(prevMemories);
    } finally {
      setDeletingMemoryId(null);
    }
  };

  const cardSurface = darkMode
    ? 'bg-[#23221F] border-[#383630] text-[#F5EFE6]'
    : 'bg-[#FAF7F0] border-[#DFD4BE] text-[#1C1C1C]';

  const subtleSurface = darkMode
    ? 'bg-[#1B1A17] border-[#32302B]'
    : 'bg-[#F3ECE0] border-[#E2D7C3]';

  // SVG Radar-koordinater för de 4 kompasserna (Topp=Personlig, Höger=Relation, Botten=Arbete, Vänster=Liv)
  const radarGeometry = useMemo(() => {
    const cx = 110;
    const cy = 110;
    const maxR = 76;
    const vals = compassValues || {
      Personlig: 0,
      Relation: 0,
      Arbete: 0,
      Liv: 0,
    };
    const pTop = `${cx},${cy - ((vals.Personlig ?? 0) / 100) * maxR}`;
    const pRight = `${cx + ((vals.Relation ?? 0) / 100) * maxR},${cy}`;
    const pBottom = `${cx},${cy + ((vals.Arbete ?? 0) / 100) * maxR}`;
    const pLeft = `${cx - ((vals.Liv ?? 0) / 100) * maxR},${cy}`;
    return {
      cx,
      cy,
      maxR,
      polygonPoints: `${pTop} ${pRight} ${pBottom} ${pLeft}`,
      dots: [
        { x: cx, y: cy - ((vals.Personlig ?? 0) / 100) * maxR },
        { x: cx + ((vals.Relation ?? 0) / 100) * maxR, y: cy },
        { x: cx, y: cy + ((vals.Arbete ?? 0) / 100) * maxR },
        { x: cx - ((vals.Liv ?? 0) / 100) * maxR, y: cy },
      ],
    };
  }, [compassValues]);

  const activeGoalsCount = goals.filter((g) => g.status !== 'completed').length;

  return (
    <section className="space-y-6 pb-8">
      {/* TOPPHEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#C57B57]" />
            <span>Min utveckling</span>
          </h2>
          <p className="text-xs sm:text-sm opacity-75 mt-0.5">
            Översikt över dina 4 kompasser, 8 utvecklingsområden och aktiva mål.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBackToChat}
            className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-opacity hover:opacity-90 ${cardSurface}`}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Chatt</span>
          </button>
          <button
            type="button"
            onClick={fetchDashboardData}
            disabled={loading}
            title="Uppdatera data"
            className={`p-2 rounded-xl border text-xs transition-opacity hover:opacity-90 ${cardSurface}`}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            />
          </button>
          <button
            type="button"
            onClick={onOpenCalibration}
            className="px-3.5 py-2 rounded-xl bg-[#4E5C4B] text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm hover:opacity-95 transition-opacity"
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Kalibrera kompassen</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl px-4 py-3 text-xs bg-[#C57B57]/15 border border-[#C57B57]/40 text-[#C57B57]">
          {error}
        </div>
      )}

      {/* INTEGRERAD FLIKNAVIGERING */}
      <div
        role="tablist"
        aria-label="Utvecklingsvyer"
        className={`inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl border ${cardSurface}`}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          onClick={() => setActiveTab('overview')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
            activeTab === 'overview'
              ? 'bg-[#4E5C4B] text-white shadow-xs'
              : 'opacity-75 hover:opacity-100'
          }`}
        >
          <Compass className="w-3.5 h-3.5" />
          <span>Kompass & Mål</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'journal'}
          onClick={() => setActiveTab('journal')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
            activeTab === 'journal'
              ? 'bg-[#4E5C4B] text-white shadow-xs'
              : 'opacity-75 hover:opacity-100'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Livsboken</span>
          {journalChapters.length > 0 && (
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                activeTab === 'journal'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#C57B57]/15 text-[#C57B57]'
              }`}
            >
              {journalChapters.length}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'memories'}
          onClick={() => setActiveTab('memories')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
            activeTab === 'memories'
              ? 'bg-[#4E5C4B] text-white shadow-xs'
              : 'opacity-75 hover:opacity-100'
          }`}
        >
          <Brain className="w-3.5 h-3.5" />
          <span>Mina Minnen</span>
          {memories.length > 0 && (
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                activeTab === 'memories'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#C57B57]/15 text-[#C57B57]'
              }`}
            >
              {memories.length}
            </span>
          )}
        </button>
      </div>

      {activeTab === 'overview' && (
        <>
      {/* 4 KPI-ÖVERSIKTSKORT (RIKTIG DATA) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className={`rounded-2xl p-4 border shadow-xs ${cardSurface}`}>
          <div className="flex items-center justify-between text-xs opacity-70 mb-1">
            <span>Kompassindex</span>
            <Compass className="w-3.5 h-3.5 text-[#4E5C4B]" />
          </div>
          <div className="text-2xl font-bold text-[#4E5C4B] dark:text-[#A8BFA1]">
            {averageCompassScore !== null ? `${averageCompassScore}%` : '—'}
          </div>
          <div className="text-[11px] opacity-65 mt-0.5">
            {averageCompassScore !== null
              ? 'Snitt över 4 kompasser'
              : 'Ej kalibrerad ännu'}
          </div>
        </div>

        <div className={`rounded-2xl p-4 border shadow-xs ${cardSurface}`}>
          <div className="flex items-center justify-between text-xs opacity-70 mb-1">
            <span>Kalibreringar</span>
            <TrendingUp className="w-3.5 h-3.5 text-[#C57B57]" />
          </div>
          <div className="text-2xl font-bold">{calibrations.length}</div>
          <div className="text-[11px] opacity-65 mt-0.5">
            {calibrations[0]?.created_at
              ? `Senast ${formatShortDate(calibrations[0].created_at)}`
              : 'Gör din första mätning'}
          </div>
        </div>

        <div className={`rounded-2xl p-4 border shadow-xs ${cardSurface}`}>
          <div className="flex items-center justify-between text-xs opacity-70 mb-1">
            <span>Aktiva mål</span>
            <Target className="w-3.5 h-3.5 text-[#C57B57]" />
          </div>
          <div className="text-2xl font-bold">{activeGoalsCount}</div>
          <div className="text-[11px] opacity-65 mt-0.5">
            {goals.length} totalt sparade
          </div>
        </div>

        <div className={`rounded-2xl p-4 border shadow-xs ${cardSurface}`}>
          <div className="flex items-center justify-between text-xs opacity-70 mb-1">
            <span>Insikter</span>
            <Lightbulb className="w-3.5 h-3.5 text-[#C57B57]" />
          </div>
          <div className="text-2xl font-bold">{insights.length}</div>
          <div className="text-[11px] opacity-65 mt-0.5">
            Sparade från samtal
          </div>
        </div>
      </div>

      {/* TOMT UTGÅNGSLÄGE OM INGEN KALIBRERING FINNS */}
      {!loading && !compassValues && (
        <div className={`rounded-2xl p-5 border ${cardSurface}`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-bold uppercase tracking-wider text-[#C57B57]">
                Kompasskalibrering saknas
              </div>
              <h3 className="text-base font-bold">
                Skapa ditt nuläge över de 8 utvecklingsområdena
              </h3>
              <p className="text-xs opacity-75 max-w-xl">
                FALK mäter inte prestation eller tempo, utan riktning och
                medvetenhet. Gör en 3-minuters kalibrering för att aktivera
                ditt kompasshjul och följa din utveckling över tid.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenCalibration}
              className="shrink-0 px-4 py-2.5 rounded-xl bg-[#C57B57] text-white text-xs font-semibold hover:opacity-95 transition-opacity"
            >
              Starta Kompasskalibrering
            </button>
          </div>
        </div>
      )}

      {/* RADARHJUL + UTVECKLINGSGRAF ÖVER TID */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* KOMPASSHJULET (SVG RADAR) */}
        <div className={`rounded-2xl p-5 border shadow-xs ${cardSurface}`}>
          <div className="flex items-center justify-between mb-2">
            <div>
              <h3 className="text-sm font-bold">Kompasshjulet</h3>
              <p className="text-[11px] opacity-70">
                Balansen mellan dina 4 livskompasser
              </p>
            </div>
            {compassValues && (
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#4E5C4B]/15 text-[#4E5C4B] dark:text-[#A8BFA1]">
                Nuläge
              </span>
            )}
          </div>

          <div className="flex items-center justify-center py-1">
            <svg
              viewBox="0 0 220 220"
              className="w-52 h-52 overflow-visible"
              aria-label="Kompasshjulet"
            >
              {[0.25, 0.5, 0.75, 1].map((step) => {
                const r = radarGeometry.maxR * step;
                const pts = `${radarGeometry.cx},${radarGeometry.cy - r} ${
                  radarGeometry.cx + r
                },${radarGeometry.cy} ${radarGeometry.cx},${
                  radarGeometry.cy + r
                } ${radarGeometry.cx - r},${radarGeometry.cy}`;
                return (
                  <polygon
                    key={step}
                    points={pts}
                    fill="none"
                    stroke={darkMode ? '#3E3C35' : '#D8CCB6'}
                    strokeWidth="1"
                  />
                );
              })}
              <line
                x1={radarGeometry.cx}
                y1={radarGeometry.cy - radarGeometry.maxR}
                x2={radarGeometry.cx}
                y2={radarGeometry.cy + radarGeometry.maxR}
                stroke={darkMode ? '#3E3C35' : '#D8CCB6'}
                strokeWidth="1"
              />
              <line
                x1={radarGeometry.cx - radarGeometry.maxR}
                y1={radarGeometry.cy}
                x2={radarGeometry.cx + radarGeometry.maxR}
                y2={radarGeometry.cy}
                stroke={darkMode ? '#3E3C35' : '#D8CCB6'}
                strokeWidth="1"
              />

              {compassValues && (
                <>
                  <polygon
                    points={radarGeometry.polygonPoints}
                    fill="#4E5C4B"
                    fillOpacity="0.28"
                    stroke="#4E5C4B"
                    strokeWidth="2"
                  />
                  {radarGeometry.dots.map((pt, i) => (
                    <circle
                      key={i}
                      cx={pt.x}
                      cy={pt.y}
                      r="3.5"
                      fill="#C57B57"
                    />
                  ))}
                </>
              )}

              <text
                x={radarGeometry.cx}
                y={18}
                textAnchor="middle"
                className="text-[10px] font-semibold fill-current"
              >
                Personlig {compassValues ? `${compassValues.Personlig}%` : ''}
              </text>
              <text
                x={214}
                y={radarGeometry.cy + 3}
                textAnchor="end"
                className="text-[10px] font-semibold fill-current"
              >
                Relation {compassValues ? `${compassValues.Relation}%` : ''}
              </text>
              <text
                x={radarGeometry.cx}
                y={210}
                textAnchor="middle"
                className="text-[10px] font-semibold fill-current"
              >
                Arbete {compassValues ? `${compassValues.Arbete}%` : ''}
              </text>
              <text
                x={6}
                y={radarGeometry.cy + 3}
                textAnchor="start"
                className="text-[10px] font-semibold fill-current"
              >
                Liv {compassValues ? `${compassValues.Liv}%` : ''}
              </text>
            </svg>
          </div>
        </div>

        {/* MIN UTVECKLING ÖVER TID (SVG LINJEGRAF) */}
        <div className={`rounded-2xl p-5 border shadow-xs flex flex-col justify-between ${cardSurface}`}>
          <div>
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="text-sm font-bold">Utveckling över tid</h3>
                <p className="text-[11px] opacity-70">
                  Kompassindex per kalibreringstillfälle
                </p>
              </div>
              {trendSeries.length >= 2 && (
                <span className="text-[11px] font-semibold text-[#C57B57]">
                  {trendSeries[trendSeries.length - 1].avg -
                    trendSeries[0].avg >=
                  0
                    ? `+${
                        trendSeries[trendSeries.length - 1].avg -
                        trendSeries[0].avg
                      }%`
                    : `${
                        trendSeries[trendSeries.length - 1].avg -
                        trendSeries[0].avg
                      }%`}
                </span>
              )}
            </div>

            {trendSeries.length === 0 ? (
              <div
                className={`rounded-xl p-6 border text-center text-xs opacity-70 my-4 ${subtleSurface}`}
              >
                Dina kalibreringar ritas ut här över tid så snart du sparat din
                första kompassmätning.
              </div>
            ) : (
              <div className="pt-2">
                <svg
                  viewBox="0 0 320 155"
                  className="w-full h-40 overflow-visible"
                  aria-label="Utveckling över tid"
                >
                  {[0, 50, 100].map((val) => {
                    const y = 120 - (val / 100) * 95;
                    return (
                      <g key={val}>
                        <line
                          x1={28}
                          y1={y}
                          x2={305}
                          y2={y}
                          stroke={darkMode ? '#383630' : '#E2D7C3'}
                          strokeDasharray="3 3"
                          strokeWidth="1"
                        />
                        <text
                          x={22}
                          y={y + 3}
                          textAnchor="end"
                          className="text-[9px] opacity-60 fill-current"
                        >
                          {val}
                        </text>
                      </g>
                    );
                  })}

                  {trendSeries.length > 1 && (
                    <polyline
                      fill="none"
                      stroke="#4E5C4B"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={trendSeries
                        .map((pt, i) => {
                          const x =
                            36 +
                            (i / (trendSeries.length - 1)) * (296 - 36);
                          const y = 120 - (pt.avg / 100) * 95;
                          return `${x},${y}`;
                        })
                        .join(' ')}
                    />
                  )}

                  {trendSeries.map((pt, i) => {
                    const x =
                      trendSeries.length === 1
                        ? 166
                        : 36 + (i / (trendSeries.length - 1)) * (296 - 36);
                    const y = 120 - (pt.avg / 100) * 95;
                    return (
                      <g key={pt.id}>
                        <circle cx={x} cy={y} r="4" fill="#C57B57" />
                        <text
                          x={x}
                          y={y - 8}
                          textAnchor="middle"
                          className="text-[9px] font-bold fill-current"
                        >
                          {pt.avg}%
                        </text>
                        <text
                          x={x}
                          y={140}
                          textAnchor="middle"
                          className="text-[9px] opacity-70 fill-current"
                        >
                          {pt.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </div>

          {focusSuggestion && (
            <div
              className={`rounded-xl p-3 border text-xs flex items-center justify-between gap-2 mt-2 ${subtleSurface}`}
            >
              <span>
                Fokusområde att utforska:{' '}
                <strong>{focusSuggestion.area}</strong> ({focusSuggestion.score}
                %)
              </span>
              <button
                type="button"
                onClick={() =>
                  onStartReflection(
                    `Jag vill reflektera kring mitt utvecklingsområde "${focusSuggestion.area}" som just nu ligger på ${focusSuggestion.score}% i min kompass. Hjälp mig att sortera nuläge, mönster och ett rimligt nästa steg.`
                  )
                }
                className="shrink-0 text-[11px] font-semibold text-[#C57B57] hover:underline"
              >
                Reflektera →
              </button>
            </div>
          )}
        </div>
      </div>

      {/* DE 4 KOMPASSERNA */}
      <div className="space-y-2.5">
        <h3 className="text-sm font-bold uppercase tracking-wider opacity-75">
          Dina 4 Kompasser
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {COMPASS_FOUR.map((c) => {
            const score = compassValues ? compassValues[c.key as keyof typeof compassValues] : null;
            return (
              <div
                key={c.key}
                className={`rounded-2xl p-4 border shadow-xs ${cardSurface}`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold text-sm">{c.label}</span>
                  <span className="text-sm font-bold text-[#C57B57]">
                    {score !== null ? `${score}%` : '—'}
                  </span>
                </div>
                <p className="text-xs opacity-75 mb-2.5">{c.question}</p>
                <div className="w-full h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden mb-2">
                  <div
                    className="h-full bg-[#4E5C4B] rounded-full transition-all duration-300"
                    style={{ width: `${score ?? 0}%` }}
                  />
                </div>
                <div className="text-[11px] opacity-65">
                  Områden: {c.areas.join(' · ')}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* DE 8 UTVECKLINGSOMRÅDENA */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold uppercase tracking-wider opacity-75">
            De 8 Utvecklingsområdena
          </h3>
          <span className="text-[11px] opacity-65">
            Klicka på ett område för reflektion med FALK
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {DEVELOPMENT_AREAS.map((area) => {
            const rawVal = activeScores?.[area.name];
            const score = typeof rawVal === 'number' ? rawVal : null;
            const prevRaw = previousScores?.[area.name];
            const delta =
              score !== null && typeof prevRaw === 'number'
                ? score - prevRaw
                : null;
            const parentCompass = COMPASS_FOUR.find(
              (c) => c.key === area.compass
            );

            return (
              <div
                key={area.name}
                className={`rounded-xl p-3.5 border flex flex-col justify-between gap-2.5 ${cardSurface}`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wide opacity-60">
                      {parentCompass?.label.replace(' kompassen', '')}
                    </span>
                    {delta !== null && delta !== 0 && (
                      <span
                        className={`text-[10px] font-bold ${
                          delta > 0 ? 'text-[#4E5C4B]' : 'text-[#C57B57]'
                        }`}
                      >
                        {delta > 0 ? `+${delta}%` : `${delta}%`}
                      </span>
                    )}
                  </div>
                  <div className="font-semibold text-xs leading-snug">
                    {area.name}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-[#C57B57]">
                      {score !== null ? `${score}%` : '—'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onStartReflection(
                          `Jag vill utforska området "${area.name}"${
                            score !== null
                              ? ` (nuvarande värde ${score}%)`
                              : ''
                          }. Hjälp mig att se nuläget ur ett fågelperspektiv och hitta ett konkret nästa steg.`
                        )
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium opacity-80 hover:opacity-100 text-[#4E5C4B] dark:text-[#A8BFA1]"
                    >
                      <MessageSquare className="w-3 h-3" />
                      <span>Reflektera</span>
                    </button>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#C57B57] rounded-full transition-all"
                      style={{ width: `${score ?? 0}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* MINA MÅL + SENASTE INSIKTER */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* MINA MÅL (2 KOLUMNER) */}
        <div
          className={`lg:col-span-2 rounded-2xl p-5 border shadow-xs space-y-4 ${cardSurface}`}
        >
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <Target className="w-4 h-4 text-[#C57B57]" />
                <span>Mina mål</span>
              </h3>
              <p className="text-[11px] opacity-70">
                Mål du skapat här eller via måltavle-ikonen i chatten
              </p>
            </div>
          </div>

          {/* LÄGG TILL MÅL */}
          <form
            onSubmit={handleCreateGoal}
            className="flex flex-col sm:flex-row gap-2"
          >
            <input
              type="text"
              value={newGoalTitle}
              onChange={(e) => setNewGoalTitle(e.target.value)}
              placeholder="Skriv ett konkret mål eller nästa steg..."
              className={`flex-1 px-3 py-2 rounded-xl border text-xs outline-none ${subtleSurface}`}
            />
            <select
              value={newGoalArea}
              onChange={(e) => setNewGoalArea(e.target.value)}
              className={`px-3 py-2 rounded-xl border text-xs outline-none ${subtleSurface}`}
            >
              {DEVELOPMENT_AREAS.map((a) => (
                <option key={a.name} value={a.name}>
                  {a.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={!newGoalTitle.trim() || isAddingGoal}
              className="px-3.5 py-2 rounded-xl bg-[#4E5C4B] text-white text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50"
            >
              {isAddingGoal ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              <span>Lägg till</span>
            </button>
          </form>

          {/* MÅLLISTA */}
          {loading ? (
            <div className="py-6 flex items-center justify-center text-xs opacity-70 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Laddar mål...</span>
            </div>
          ) : goals.length === 0 ? (
            <div
              className={`rounded-xl p-5 border text-center text-xs opacity-75 ${subtleSurface}`}
            >
              Inga mål sparade ännu. Skapa ett mål ovan eller klicka på
              måltavle-ikonen under ett svar från FALK.
            </div>
          ) : (
            <div className="space-y-2.5">
              {goals.map((goal, idx) => {
                const rawProg = Number(goal.progress);
                const progress = Number.isFinite(rawProg) ? Math.max(0, Math.min(100, Math.round(rawProg))) : 0;
                const safeTitle = String(goal.title || (goal as unknown as Record<string, unknown>).content || "Namnlöst mål").trim();
                const isDone = progress >= 100 || goal.status === 'completed';
                return (
                  <div
                    key={goal.id || `goal-${idx}`}
                    className={`rounded-xl p-3.5 border space-y-2 ${subtleSurface}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          {isDone && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#4E5C4B] shrink-0" />
                          )}
                          <span
                            className={`text-xs font-semibold ${
                              isDone ? 'line-through opacity-70' : ''
                            }`}
                          >
                            {safeTitle}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {goal.area && (
                          <span className="inline-block text-[10px] px-2 py-0.5 rounded-full bg-[#C57B57]/15 text-[#C57B57] font-medium">
                            {goal.area}
                          </span>
                        )}
                        {(goal.followup_status || isDone) && (
                          <span className="inline-block text-[10px] px-2 py-0.5 rounded-full bg-[#4E5C4B]/15 text-[#4E5C4B] dark:text-[#A8BFA1] font-medium">
                            Uppföljning: {isDone ? 'genomförd' : goal.followup_status}
                          </span>
                        )}
                      </div>
                      {goal.micro_step && (
                        <p className="text-[11px] opacity-80 pt-0.5">
                          Minsta steg: {goal.micro_step}
                        </p>
                      )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-bold text-[#4E5C4B] dark:text-[#A8BFA1]">
                          {progress}%
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteGoal(goal.id)}
                          disabled={goalActionId === goal.id}
                          title="Ta bort mål"
                          className="p-1 rounded-lg opacity-60 hover:opacity-100 hover:text-red-500 transition-opacity"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={progress}
                        onChange={(e) =>
                          handleUpdateGoalProgress(goal, Number(e.target.value))
                        }
                        className="flex-1 accent-[#4E5C4B] h-1.5 cursor-pointer"
                      />
                      {!isDone && (
                        <button
                          type="button"
                          onClick={() => handleUpdateGoalProgress(goal, 100)}
                          className="text-[10px] px-2 py-1 rounded-lg bg-[#4E5C4B]/15 text-[#4E5C4B] dark:text-[#A8BFA1] font-semibold hover:opacity-90"
                        >
                          Klar
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* SENASTE INSIKTER (1 KOLUMN) */}
        <div className={`rounded-2xl p-5 border shadow-xs flex flex-col justify-between space-y-4 ${cardSurface}`}>
          <div className="space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Lightbulb className="w-4 h-4 text-[#C57B57]" />
              <span>Senaste insikter</span>
            </h3>

            {insights.length === 0 ? (
              <div
                className={`rounded-xl p-4 border text-xs opacity-75 ${subtleSurface}`}
              >
                Nålade insikter från dina samtal med FALK visas här som stöd i
                din reflektion.
              </div>
            ) : (
              <div className="space-y-2">
                {insights.slice(0, 4).map((ins) => {
                  const candidateTitle = ins.content.trim().slice(0, 96);
                  const candidateStep = `Pröva ett litet steg kring: ${ins.content.trim().slice(0, 72)}`;
                  return (
                    <div
                      key={ins.id}
                      className={`rounded-xl p-3 border text-xs leading-relaxed space-y-2 ${subtleSurface}`}
                    >
                      <p className="line-clamp-3">{ins.content}</p>
                      <div className="flex items-center justify-between gap-2 text-[10px] opacity-75">
                        <span>{ins.created_at ? formatShortDate(ins.created_at) : ''}</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setNewGoalTitle(candidateTitle);
                              setNewGoalMicroStep(candidateStep);
                              setNewGoalSourceInsightId(ins.id);
                            }}
                            className="font-semibold text-[#4E5C4B] dark:text-[#A8BFA1] hover:underline"
                          >
                            Gör till steg
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onStartReflection(
                                `Jag vill utforska insikten "${ins.content.trim()}" och se ett litet nästa steg som passar nu.`
                              )
                            }
                            className="font-semibold text-[#C57B57] hover:underline"
                          >
                            Reflektera →
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className={`rounded-xl p-3 border text-[11px] opacity-80 ${subtleSurface}`}>
            Kom ihåg: Riktning före hastighet. Framsteg, inte perfektion.
          </div>
        </div>
      </div>
        </>
      )}

      {/* FLIK 2: COMPASS JOURNAL™ – LIVSBOKEN */}
      {activeTab === 'journal' && (
        <div className={`rounded-2xl p-5 sm:p-6 border shadow-xs space-y-4 ${cardSurface}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-bold flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#C57B57]" />
                <span>Compass Journal™ – Livsboken</span>
              </h3>
              <p className="text-xs opacity-75 mt-0.5">
                Din levande utvecklingsberättelse – varje fördjupat samtal blir ett nytt kapitel.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onStartReflection(
                  'Hjälp mig utforska ett nytt kapitel i min Livsbok utifrån var jag befinner mig just nu.'
                )
              }
              className="text-xs px-3.5 py-2 rounded-xl bg-[#4E5C4B] text-white font-semibold hover:opacity-95 inline-flex items-center gap-1.5 shadow-xs"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Nytt kapitel</span>
            </button>
          </div>

          {loading ? (
            <div className="py-8 flex items-center justify-center text-xs opacity-70 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Laddar din Livsbok...</span>
            </div>
          ) : journalChapters.length === 0 ? (
            <div className={`rounded-xl p-6 border text-center text-xs opacity-80 space-y-2 ${subtleSurface}`}>
              <p className="font-semibold">Din Livsbok väntar på sitt första kapitel.</p>
              <p className="text-[11px] opacity-80 max-w-lg mx-auto">
                När du fördjupar dina samtal med FALK sammanfattas de automatiskt till kapitel som synliggör din riktning över tid.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {journalChapters.map((chapter, idx) => (
                <div
                  key={chapter.id || `chapter-${idx}`}
                  className={`rounded-xl p-4 border flex flex-col justify-between gap-3 ${subtleSurface}`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#C57B57]/15 text-[#C57B57]">
                        Kapitel {chapter.chapter_number}
                      </span>
                      {(chapter.updated_at || chapter.created_at) && (
                        <span className="text-[10px] opacity-60">
                          {new Date(
                            chapter.updated_at || chapter.created_at || ''
                          ).toLocaleDateString('sv-SE')}
                        </span>
                      )}
                    </div>
                    <h4 className="text-sm font-bold leading-snug">
                      {chapter.chapter_title}
                    </h4>
                    <p className="text-xs opacity-85 leading-relaxed">
                      {chapter.summary}
                    </p>
                  </div>

                  <div className="pt-1 border-t border-black/5 dark:border-white/5">
                    <button
                      type="button"
                      onClick={() =>
                        onStartReflection(
                          `Jag vill återvända till Kapitel ${chapter.chapter_number} ("${chapter.chapter_title}") i min Livsbok. Hjälp mig se vilket mönster eller nästa steg som är viktigast nu.`
                        )
                      }
                      className="text-[11px] font-semibold text-[#4E5C4B] dark:text-[#A8BFA1] hover:underline inline-flex items-center gap-1"
                    >
                      <MessageSquare className="w-3 h-3" />
                      <span>Reflektera vidare kring detta kapitel</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* FLIK 3: FALKS MINNE – KONTINUITET */}
      {activeTab === 'memories' && (
        <div className={`rounded-2xl p-5 sm:p-6 border shadow-xs space-y-4 ${cardSurface}`}>
          <div>
            <h3 className="text-base font-bold flex items-center gap-2">
              <Brain className="w-4 h-4 text-[#4E5C4B] dark:text-[#A8BFA1]" />
              <span>FALKs Minne – Kontinuitet</span>
            </h3>
            <p className="text-xs opacity-75 mt-0.5">
              Värderingar, mönster och riktning som FALK bär med sig mellan era samtal.
            </p>
          </div>

          {loading ? (
            <div className="py-8 flex items-center justify-center text-xs opacity-70 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Hämtar minnen...</span>
            </div>
          ) : memories.length === 0 ? (
            <div className={`rounded-xl p-6 border text-center text-xs opacity-80 leading-relaxed ${subtleSurface}`}>
              FALK sparar inte småprat, utan bara det som hjälper dig växa över tid. När viktiga värderingar, mål eller mönster framträder i era samtal visas de här.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {memories.map((mem, idx) => (
                <div
                  key={mem.id || `mem-${idx}`}
                  className={`rounded-xl p-3.5 border space-y-2 ${subtleSurface}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-[#4E5C4B]/15 text-[#4E5C4B] dark:text-[#A8BFA1]">
                      {mem.category || 'Kontinuitet'}
                    </span>
                    <div className="flex items-center gap-2">
                      {mem.created_at && (
                        <span className="text-[10px] opacity-60">
                          {new Date(mem.created_at).toLocaleDateString('sv-SE')}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteMemory(mem.id)}
                        disabled={deletingMemoryId === mem.id}
                        title="Glöm detta minne permanent"
                        className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-md opacity-70 hover:opacity-100 hover:text-red-500 transition-opacity disabled:opacity-40"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Glöm</span>
                      </button>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed opacity-90">
                    {mem.content}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className={`rounded-xl p-3 border text-[11px] opacity-80 ${subtleSurface}`}>
            Falk minns din riktning – inte ditt bagage. Klicka på Glöm för att radera ett minne permanent.
          </div>
        </div>
      )}
    </section>
  );
}