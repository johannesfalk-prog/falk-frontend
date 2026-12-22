'use client';

import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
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
  onWheelReflection?: (data: {
    key: 'Personlig' | 'Relation' | 'Arbete' | 'Liv';
    title: string;
    score: number;
    areas: { name: string; score: number }[];
  }) => void;
  onStartReflection: (promptText: string) => void;
  onBackToChat: () => void;
  onSyncLatestScores?: (scores: Record<string, number>) => void;
  onOpenDailyMoodPopup?: () => void;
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

const FALK_PROFILE_TOPICS = [
  'Värderingar',
  'Övertygelser',
  'Personlighet',
  'Intressen och hobby',
  'Drivkrafter',
  'Behov',
  'Erfarenheter',
  'Relationer',
  'Identitet',
  'Känsloliv',
  'Tankemönster',
  'Beteenden',
  'Drömmar och ambitioner',
  'Livsåskådning',
  'Förmågor',
] as const;

type CompassChartViewMode = 'compass4' | 'default' | 'circle' | 'bar' | 'line';

const COMPASS_CHART_STORAGE_KEY = 'falk_compass_chart_mode_v1';

const MEMORY_TAG_PALETTES = [
  'bg-[#C57B57]/15 text-[#8F4F30] dark:text-[#E5A78A] border-[#C57B57]/30',
  'bg-[#4E5C4B]/15 text-[#2E3B2C] dark:text-[#B2C9AC] border-[#4E5C4B]/30',
  'bg-[#5B7C8D]/15 text-[#2E4D5D] dark:text-[#A9C9DA] border-[#5B7C8D]/30',
  'bg-[#8C6D46]/15 text-[#5E472A] dark:text-[#DEC29B] border-[#8C6D46]/30',
  'bg-[#6D597A]/15 text-[#473752] dark:text-[#CBB8D9] border-[#6D597A]/30',
  'bg-[#3D7A68]/15 text-[#234E41] dark:text-[#9FD4C4] border-[#3D7A68]/30',
];

function getMemoryTagStyle(label: string): string {
  const key = (label || 'Kontinuitet').trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return MEMORY_TAG_PALETTES[hash % MEMORY_TAG_PALETTES.length];
}

function normalizeTopicKey(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  const withoutPrefix = clean.startsWith('profil:') ? clean.slice('profil:'.length) : clean;
  return withoutPrefix
    .toLowerCase()
    .replace(/å/g, 'a')
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function resolveTopicLabel(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return 'Kontinuitet';
  const targetSlug = normalizeTopicKey(clean);
  const found = FALK_PROFILE_TOPICS.find((t) => normalizeTopicKey(t) === targetSlug);
  if (found) return found;
  if (clean.startsWith('profil:')) {
    const rawSlug = clean.slice('profil:'.length).replace(/_/g, ' ').trim();
    return rawSlug ? rawSlug.charAt(0).toUpperCase() + rawSlug.slice(1) : 'Kontinuitet';
  }
  return clean;
}

export default function DashboardView({
  backendUrl,
  getAuthHeaders,
  darkMode,
  savedCompassScores,
  insights,
  onOpenCalibration,
  onWheelReflection,
  onStartReflection,
  onBackToChat,
  onSyncLatestScores,
  onOpenDailyMoodPopup,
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
  const [wheelIndex, setWheelIndex] = useState<number | null>(null);
  const wheelId = React.useId();
  const [chartViewMode, setChartViewMode] = useState<CompassChartViewMode>(() => {
    if (typeof window === 'undefined') return 'compass4';
    try {
      const saved = window.localStorage.getItem(COMPASS_CHART_STORAGE_KEY);
      if (saved === 'compass4' || saved === 'default' || saved === 'circle' || saved === 'bar' || saved === 'line') {
        return saved;
      }
    } catch {
      // ignorerar lagringsfel
    }
    return 'compass4';
  });
  const [selectedCompassKey, setSelectedCompassKey] = useState<string | null>('Personlig');
  const [compassModuleMode, setCompassModuleMode] = useState<'grid' | 'bars'>('grid');
  const compassModuleSwipeStartXRef = useRef<number | null>(null);
  const memoryTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [selectedProfileTopic, setSelectedProfileTopic] = useState<string>(FALK_PROFILE_TOPICS[0]);
  const [profileInputText, setProfileInputText] = useState<string>('');
  const [savingProfileMemory, setSavingProfileMemory] = useState<boolean>(false);
  const [profileSaveNotice, setProfileSaveNotice] = useState<string | null>(null);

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
  useEffect(() => {
    try {
      window.localStorage.setItem(COMPASS_CHART_STORAGE_KEY, chartViewMode);
    } catch {
      // ignorerar lagringsfel
    }
  }, [chartViewMode]);

  const deduplicatedMemories = useMemo(() => {
    const ordered: MemoryItem[] = [];
    const indexByKey = new Map<string, number>();

    for (const mem of memories) {
      const normCat = normalizeTopicKey(mem.category);
      const normContent = String(mem.content || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const dedupeKey = normCat ? `topic:${normCat}` : `text:${normContent}`;
      if (!dedupeKey || dedupeKey === 'text:') continue;

      const existingIdx = indexByKey.get(dedupeKey);
      if (existingIdx === undefined) {
        indexByKey.set(dedupeKey, ordered.length);
        ordered.push({
          ...mem,
          category: resolveTopicLabel(mem.category),
        });
      } else {
        const current = ordered[existingIdx];
        const nextText = String(mem.content || '').trim();
        const currText = String(current.content || '').trim();
        let mergedContent = currText;
        if (nextText && nextText.toLowerCase() !== currText.toLowerCase()) {
          if (currText.toLowerCase().includes(nextText.toLowerCase())) {
            mergedContent = currText;
          } else if (nextText.toLowerCase().includes(currText.toLowerCase())) {
            mergedContent = nextText;
          } else {
            mergedContent = `${currText} | ${nextText}`;
          }
        }
        ordered[existingIdx] = {
          ...current,
          content: mergedContent,
          created_at: current.created_at || mem.created_at,
        };
      }
    }

    return ordered;
  }, [memories]);

  useEffect(() => {
    const match = deduplicatedMemories.find(
      (m) => normalizeTopicKey(m.category) === normalizeTopicKey(selectedProfileTopic)
    );
    setProfileInputText(match ? String(match.content || '') : '');
  }, [selectedProfileTopic, deduplicatedMemories]);

  const handleSaveProfileMemory = useCallback(async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = profileInputText.trim();
    if (!trimmed || savingProfileMemory) return;
    setSavingProfileMemory(true);
    setProfileSaveNotice(null);
    const canonicalCat = `profil:${normalizeTopicKey(selectedProfileTopic)}`;
    const displayLabel = resolveTopicLabel(selectedProfileTopic);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/memories`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          category: canonicalCat,
          topic: displayLabel,
          content: trimmed,
          merge: false,
        }),
      });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        const savedRow: MemoryItem = json?.memory || {
          id: `local-${normalizeTopicKey(selectedProfileTopic)}`,
          category: canonicalCat,
          content: trimmed,
          created_at: new Date().toISOString(),
        };
        setMemories((prev) => {
          const targetKey = normalizeTopicKey(selectedProfileTopic);
          const filtered = prev.filter((item) => normalizeTopicKey(item.category) !== targetKey);
          return [savedRow, ...filtered];
        });
        setProfileSaveNotice(`Sparat under ${displayLabel}.`);
      } else {
        setProfileSaveNotice('Kunde inte spara just nu.');
      }
    } catch {
      setProfileSaveNotice('Nätverksfel vid sparande.');
    } finally {
      setSavingProfileMemory(false);
    }
  }, [backendUrl, getAuthHeaders, profileInputText, savingProfileMemory, selectedProfileTopic]);

  // Senaste poäng: prioritera databasens senaste rad, annars prop/localStorage
  const activeScores = useMemo(() => {
    if (calibrations.length > 0) return calibrations[0].scores;
    return savedCompassScores;
  }, [calibrations, savedCompassScores]);

  const previousScores = useMemo(() => {
    if (calibrations.length > 1) return calibrations[1].scores;
    return null;
  }, [calibrations]);

  const compassValues = useMemo(() => {
    const base = extractCompassValues(activeScores);
    if (!base) return null;
    const otherAvg = Math.round((base.Personlig + base.Relation + base.Arbete) / 3);
    const falkBoost = Array.isArray(insights) && insights.length > 0
      ? Math.min(10, insights.length * 2)
      : 0;
    const aggregatedLiv = Math.max(
      0,
      Math.min(100, Math.round((base.Liv + otherAvg) / 2 + falkBoost / 2))
    );
    return {
      ...base,
      Liv: aggregatedLiv,
    };
  }, [activeScores, insights]);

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

  const chartSwipeStartXRef = useRef<number | null>(null);

  return (
    <section className="w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 space-y-6 pb-8">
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
            className="px-3.5 py-2 rounded-xl bg-[#4E5C4B] text-white text-xs font-semibold flex items-center gap-1.5 hover:opacity-95 transition-opacity"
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
              ? 'bg-[#4E5C4B] text-white'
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
              ? 'bg-[#4E5C4B] text-white'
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
              ? 'bg-[#4E5C4B] text-white'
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
        <div className={`rounded-2xl p-4 border ${cardSurface}`}>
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

        <div className={`rounded-2xl p-4 border ${cardSurface}`}>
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

        <div className={`rounded-2xl p-4 border ${cardSurface}`}>
          <div className="flex items-center justify-between text-xs opacity-70 mb-1">
            <span>Aktiva mål</span>
            <Target className="w-3.5 h-3.5 text-[#C57B57]" />
          </div>
          <div className="text-2xl font-bold">{activeGoalsCount}</div>
          <div className="text-[11px] opacity-65 mt-0.5">
            {goals.length} totalt sparade
          </div>
        </div>

        <div className={`rounded-2xl p-4 border ${cardSurface}`}>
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

      {/* MODUL: DAGSFORM (OVANFÖR DINA 4 KOMPASSER, EGEN RAM, FULL BREDD) */}
      <section className={`w-full rounded-2xl p-5 sm:p-6 border flex flex-col justify-between ${cardSurface}`}>
          <div className="flex items-start justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold">Dagsform</h3>
              <p className="text-[11px] opacity-70">
                Speglar resultaten från din dagliga dagsformscheck
              </p>
            </div>
            {onOpenDailyMoodPopup ? (
              <button
                type="button"
                onClick={onOpenDailyMoodPopup}
                className="text-[11px] font-medium text-[#4E5C4B] dark:text-[#A8BFA1] hover:underline transition cursor-pointer"
              >
                Dagsform
              </button>
            ) : (
              <span className="text-[11px] font-medium text-[#4E5C4B] dark:text-[#A8BFA1]">
                Dagsform
              </span>
            )}
          </div>

          <div className="flex-1 flex items-center justify-center py-2">
            {trendSeries.length > 0 ? (
              <svg
                viewBox="0 0 320 130"
                className="w-full max-w-md h-44 mx-auto overflow-visible"
                aria-label="Linjediagram för dagsform"
              >
                <line x1="30" y1="100" x2="306" y2="100" stroke={darkMode ? '#3E3C35' : '#D8CCB6'} strokeWidth="1" />
                <line x1="30" y1="18" x2="30" y2="100" stroke={darkMode ? '#3E3C35' : '#D8CCB6'} strokeWidth="1" />
                <polyline
                  fill="none"
                  stroke="#4E5C4B"
                  strokeWidth="2.5"
                  points={trendSeries
                    .map((pt, idx) => {
                      const x =
                        trendSeries.length === 1
                          ? 168
                          : 30 + (idx / (trendSeries.length - 1)) * 276;
                      const y = 100 - (Math.max(0, Math.min(100, pt.avg)) / 100) * 82;
                      return `${x.toFixed(1)},${y.toFixed(1)}`;
                    })
                    .join(' ')}
                />
                {trendSeries.map((pt, idx) => {
                  const x =
                    trendSeries.length === 1
                      ? 168
                      : 30 + (idx / (trendSeries.length - 1)) * 276;
                  const y = 100 - (Math.max(0, Math.min(100, pt.avg)) / 100) * 82;
                  return (
                    <g key={pt.id}>
                      <circle cx={x} cy={y} r="4" fill="#C57B57" />
                      <text x={x} y={116} textAnchor="middle" className="text-[9px] fill-current opacity-80">
                        {pt.label}
                      </text>
                      <text x={x} y={Math.max(10, y - 8)} textAnchor="middle" className="text-[9px] font-semibold fill-current">
                        {pt.avg}%
                      </text>
                    </g>
                  );
                })}
              </svg>
            ) : averageCompassScore !== null ? (
              <div className="w-full max-w-md mx-auto flex flex-col items-center justify-center gap-2 py-2">
                <svg
                  viewBox="0 0 320 110"
                  className="w-full h-32 mx-auto overflow-visible"
                  aria-label="Aktuell dagsform nuläge"
                >
                  <line x1="36" y1="84" x2="284" y2="84" stroke={darkMode ? '#3E3C35' : '#D8CCB6'} strokeWidth="1" />
                  <circle cx="160" cy={84 - (Math.max(0, Math.min(100, averageCompassScore)) / 100) * 62} r="4.5" fill="#C57B57" />
                  <text
                    x="160"
                    y={Math.max(12, 84 - (Math.max(0, Math.min(100, averageCompassScore)) / 100) * 62 - 9)}
                    textAnchor="middle"
                    className="text-[10px] font-semibold fill-current"
                  >
                    {averageCompassScore}%
                  </text>
                  <text x="160" y="102" textAnchor="middle" className="text-[9px] fill-current opacity-75">
                    Idag (nuläge)
                  </text>
                </svg>
              </div>
            ) : (
              <p className="text-xs opacity-70 text-center">
                Inga dagsformresultat registrerade ännu.
              </p>
            )}
          </div>
      </section>


      {/* MODUL 1: DINA 4 KOMPASSER (EGEN RAM, FULL BREDD) */}
      {false && (
      <section className={`w-full rounded-2xl p-5 sm:p-6 border space-y-3 ${cardSurface}`}>
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wider">
            Dina 4 Kompasser
          </h3>
          <p className="text-[11px] opacity-75 mt-0.5">
            Tryck på en kompass för barometer och kalibrering
          </p>
        </div>

        <div className="space-y-3">

        <div className={`rounded-2xl p-4 sm:p-5 border ${cardSurface}`}>
          <div className="grid grid-cols-4 gap-2 sm:gap-4 items-start">
            {COMPASS_FOUR.map((c) => {
              const rawScore = compassValues ? compassValues[c.key as keyof typeof compassValues] : null;
              const score = typeof rawScore === 'number' ? Math.max(0, Math.min(100, rawScore)) : null;
              const isSelected = selectedCompassKey === c.key;
              const needleDeg = score !== null ? Math.round((score / 100) * 180 - 90) : -35;

              return (
                <div key={c.key} className="flex flex-col items-center">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      setSelectedCompassKey((prev) => (prev === c.key ? null : c.key))
                    }
                    className="group flex flex-col items-center gap-1.5 focus:outline-none"
                  >
                    <span
                      className={`text-xs sm:text-sm font-bold transition-colors ${
                        isSelected ? 'text-[#4E5C4B]' : 'opacity-85 group-hover:opacity-100'
                      }`}
                    >
                      {c.label}
                    </span>
                    <span
                      className={`w-13 h-13 sm:w-14 sm:h-14 rounded-full border-2 flex items-center justify-center transition-all ${
                        isSelected
                          ? 'border-[#4E5C4B] bg-[#4E5C4B]/20 scale-105 shadow-sm ring-2 ring-[#4E5C4B]/30'
                          : 'border-[#4E5C4B]/45 bg-[#FAF7F0] dark:bg-[#2A2925] group-hover:border-[#4E5C4B]'
                      }`}
                    >
                      <svg
                        viewBox="0 0 48 48"
                        className="w-9 h-9 sm:w-10 sm:h-10"
                        style={{ transform: `rotate(${needleDeg}deg)` }}
                        aria-hidden="true"
                      >
                        <circle cx="24" cy="24" r="2.2" fill="currentColor" />
                        <polygon points="24,6 28,24 24,21 20,24" fill="#4E5C4B" />
                        <polygon points="24,42 27,24 24,27 21,24" fill="#C57B57" />
                      </svg>
                    </span>
                  </button>

                  <div className="h-3 flex items-center justify-center mt-0.5" aria-hidden="true">
                    {isSelected && (
                      <span className="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-b-[7px] border-b-[#4E5C4B]" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {selectedCompassKey && (() => {
            const activeCompass = COMPASS_FOUR.find((item) => item.key === selectedCompassKey);
            if (!activeCompass) return null;
            const values = compassValues;
            if (!activeCompass || !values) return null;
            const compass = activeCompass as NonNullable<typeof activeCompass>;
            const rawScore: unknown = (values as Record<string, unknown>)[compass.key];
            const numericScore = typeof rawScore === 'number' && Number.isFinite(rawScore) ? rawScore : null;
            const score = numericScore !== null ? Math.max(0, Math.min(100, Number(numericScore))) : null;

            return (
              <div className="mt-1 rounded-xl border border-current/15 bg-black/[0.02] dark:bg-white/[0.03] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm sm:text-base font-bold">
                      {compass.label}
                    </h4>
                    <p className="text-xs opacity-75">{compass.question}</p>
                  </div>
                  <span className="text-lg sm:text-xl font-bold text-[#C57B57]">
                    {score !== null ? `${score}%` : '—'}
                  </span>
                </div>

                <div className="w-full h-3 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#4E5C4B] transition-all duration-300"
                    style={{ width: `${score ?? 0}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11px] opacity-65">
                    Områden: {compass.areas.join(' · ')}
                  </span>
                  <button
                    type="button"
                    onClick={onOpenCalibration}
                    className="px-3 py-1.5 rounded-xl bg-[#4E5C4B] text-white text-xs font-semibold flex items-center gap-1.5 hover:opacity-95 transition-opacity"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    <span>Kalibrera {compass.label.toLowerCase()}</span>
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
        </div>
      </section>
      )}

      {/* MODUL 2: KOMPASSHJULET (EGEN RAM, FULL BREDD) */}
      <section className={`w-full rounded-2xl p-5 sm:p-6 border space-y-4 ${cardSurface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">Kompasshjulet</h3>
            <p className="text-[11px] opacity-70">
              Balansen mellan dina 4 livskompasser
            </p>
          </div>
          {compassValues && (
            <span className="text-[11px] font-medium text-[#4E5C4B] dark:text-[#A8BFA1]">
              Nuläge
            </span>
          )}
        </div>

          <div
            onTouchStart={(e) => {
              chartSwipeStartXRef.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              const startX = chartSwipeStartXRef.current;
              chartSwipeStartXRef.current = null;
              const endX = e.changedTouches[0]?.clientX ?? null;
              if (startX === null || endX === null) return;
              const deltaX = endX - startX;
              if (Math.abs(deltaX) < 48) return;
              const order: Array<'compass4' | 'default' | 'circle' | 'bar' | 'line'> = ['compass4', 'default', 'circle', 'bar', 'line'];
              const currentIdx = order.indexOf(chartViewMode);
              const nextIdx =
                deltaX < 0
                  ? (currentIdx + 1) % order.length
                  : (currentIdx - 1 + order.length) % order.length;
              setChartViewMode(order[nextIdx]);
            }}
            className="w-full flex flex-col items-center justify-between min-h-[270px] pt-1 select-none touch-pan-y"
          >
            <div className="w-full flex-1 flex items-center justify-center py-2">
              {chartViewMode === 'compass4' && (() => {
                const paper = darkMode ? '#202723' : '#faf7f0';
                const ink = darkMode ? '#d5dfce' : '#435342';
                const panels = [
                  {
                    title: 'Personlig Kompass',
                    description: 'Fokus på hälsa, träning, återhämtning och din inre personliga utveckling.',
                    tint: '#adc4a5', accent: '#566951',
                    icon: <><circle cx="24" cy="27" r="18" /><circle cx="24" cy="6" r="3" /><path d="M15 36l6-12 12-6-6 12zM21 24l6 6M24 13v2m0 24v2M10 27h2m24 0h2" /></>,
                  },
                  {
                    title: 'Relationskompassen',
                    description: 'Dynamiken i familjelivet, vänner, föräldraskap och intima relationer.',
                    tint: '#eadcc0', accent: '#a48858',
                    icon: <path d="M18 28C-9 1 11-5 30 18M30 20C57 47 37 53 18 30M20 18C47-9 53 11 30 30M28 30C1 57-5 37 18 18" />,
                  },
                  {
                    title: 'Arbetskompassen',
                    description: 'Ditt jobb, din karriärutveckling, ledarskap och personlig ekonomi.',
                    tint: '#dc8c66', accent: '#b46542',
                    icon: <><circle cx="24" cy="24" r="15" /><path d="M7 41l14-20L41 7 27 27zM24 1v5m0 36v5M1 24h5m36 0h5M8 8l4 4m24 24 4 4" /><circle cx="24" cy="24" r="2" /></>,
                  },
                  {
                    title: 'Livskompassen',
                    description: 'Din spiritualitet, övergripande meningsskapande och den totala livsbalansen.',
                    tint: '#788875', accent: '#45563f',
                    icon: <><ellipse cx="24" cy="24" rx="22" ry="9" transform="rotate(45 24 24)" /><ellipse cx="24" cy="24" rx="22" ry="9" transform="rotate(-45 24 24)" /><path d="M21 5l3-4 3 4m-6 38 3 4 3-4M5 21l-4 3 4 3m38-6 4 3-4 3" /></>,
                  },
                ];
                const keys = ['Personlig', 'Relation', 'Arbete', 'Liv'] as const;
                type Key = typeof keys[number];
                type Scores = Record<string, number>;
                const aliases = { Personlig: 'personal', Relation: 'relation', Arbete: 'work', Liv: 'life' };
                const valid = (value: unknown): value is number =>
                  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
                const read = (scores: Scores | null, name: string) => {
                  const value = scores?.[name];
                  return valid(value) ? value : null;
                };
                const personal = (scores: Scores) =>
                  !Object.keys(scores).some(k => k.startsWith('b2b_')) &&
                  (keys.some(k => valid(scores[k]) || valid(scores[aliases[k]])) ||
                   DEVELOPMENT_AREAS.some(a => valid(scores[a.name])));
                const history = calibrations.filter(c => personal(c.scores));
                const current = history[0]?.scores ?? (savedCompassScores && personal(savedCompassScores) ? savedCompassScores : null);
                const previous = history[1]?.scores ?? null;
                const baseScore = (scores: Scores | null, key: Key) => {
                  const direct = read(scores, key) ?? read(scores, aliases[key]);
                  if (direct !== null) return Math.round(direct);
                  const pair = COMPASS_FOUR.find(c => c.key === key)?.areas;
                  if (!pair) return null;
                  const a = read(scores, pair[0]), b = read(scores, pair[1]);
                  return a === null || b === null ? null : Math.round((a + b) / 2);
                };
                const scores = keys.map(key => {
                  const base = baseScore(current, key);
                  if (key !== 'Liv' || base === null) return base;
                  if (keys.some(k => baseScore(current, k) === null)) return null;
                  if (current === activeScores && compassValues) return compassValues.Liv;
                  const sum = keys.slice(0, 3).reduce((n,k) => n + (baseScore(current,k) ?? 0), 0);
                  return Math.min(100, Math.round((base + Math.round(sum / 3)) / 2 + Math.min(5, insights?.length ?? 0)));
                });
                const percent = (n: number | null | undefined) => valid(n) ? Math.round(n) + ' %' : '—';
                const advice: Record<string, [string, string, string]> = {
                  'Personlig utveckling': ['Välj en situation där du vill agera annorlunda. Skriv ned ett litet steg att prova.', 'Prova steget en gång och anteckna vad du lärde dig.', 'När känner du dig trygg i dina egna beslut?'],
                  'Spiritualitet': ['Välj en värdering du vill ge mer plats i vardagen.', 'Avsätt tio minuter för något som uttrycker den värderingen.', 'När kände du senast att det du gjorde var meningsfullt?'],
                  'Intim relation': ['Sätt ord på ett behov av närhet eller eget utrymme.', 'Om det känns tryggt, dela det med någon du litar på.', 'Vad hjälper dig att känna tillit?'],
                  'Familj': ['Välj en stund då du vill vara mer närvarande med någon i familjen.', 'Lägg undan skärmen och lyssna en stund utan att lösa något.', 'Vilken liten förändring skulle göra kontakten lättare?'],
                  'Jobb och karriär': ['Skriv ned en uppgift som ger energi och en som tar energi.', 'Boka en ostörd stund för det som känns viktigast.', 'Vad skulle du vilja prioritera om du fick välja?'],
                  'Finans': ['Samla dina återkommande utgifter på ett ställe.', 'Gå igenom en kostnad och fundera på om den passar dina prioriteringar.', 'Vad skulle ge dig lite bättre ekonomisk överblick?'],
                  'Hälsa och träning': ['Lägg märke till när under dagen energin sjunker.', 'Prova en kort paus, vila eller en promenad då och följ upp hur det känns.', 'Vilken sorts återhämtning fungerar för dig?'],
                  'Ägodelar': ['Välj en plats eller vardagsrutin som ofta skapar stress.', 'Avsätt tio minuter för att förenkla just den rutinen.', 'Vad skulle göra din vardag lite lugnare?'],
                };
                const toggle = (i: number) => setWheelIndex(old => old === i ? null : i);
                const renderPanel = (i: number) => {
                  const panel = panels[i], key = keys[i];
                  if (!panel || !key) return null;
                  const { title, description, tint, accent, icon } = panel;
                  const open = wheelIndex === i;
                  return (
                    <section key={key} className="fw-panel" data-open={open} id={wheelId + key}
                      style={{
                        color: darkMode ? '#f5f2e9' : '#191c19',
                        borderColor: (darkMode ? tint : accent) + (open ? 'ff' : '88'),
                        background: 'linear-gradient(' + (i % 2 ? 270 : 90) + 'deg,' + tint + (darkMode ? '42' : '80') + ',' + paper + ' 98%)',
                      }}>
                      <button type="button" className="fw-head" onClick={onOpenCalibration}
                        aria-label={'Kalibrera kompassen – ' + title + '. ' + description}>
                          <span style={{ display: 'flex', flex: 1, minWidth: 0, gap: 'inherit', flexDirection: 'inherit', alignItems: 'flex-start' }}>
                            <svg viewBox="0 0 48 48" className="fw-icon" aria-hidden="true" fill="none" stroke={darkMode ? tint : accent} strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
                            <span style={{ minWidth: 0, flex: 1, overflowWrap: 'anywhere' }}>
                              <strong style={{ color: darkMode ? '#fffaf0' : '#102535' }}>{title}</strong>
                              <span className="fw-description">{description}</span>
                            </span>
                          </span>
                      </button>
                    </section>
                  );
                };
                const renderDetail = (i: number) => {
                  const panel = panels[i], key = keys[i];
                  if (!panel || !key) return null;
                  const { title, tint, accent } = panel;
                  const meta = COMPASS_FOUR.find(c => c.key === key);
                  const areas = (meta?.areas ?? []).map(name => ({ name, score: read(current, name) }));
                  const known = areas.filter((a): a is {name: typeof a.name; score: number} => a.score !== null);
                  const [a,b] = known;
                  const focus = a && b && a.score !== b.score ? (a.score < b.score ? a : b) : null;
                  const prior = baseScore(previous, key);
                  const score = scores[i];
                  const delta = key !== 'Liv' && prior !== null && valid(score) &&
                    history[0]?.created_at && history[1]?.created_at &&
                    Date.parse(history[0].created_at) > Date.parse(history[1].created_at) &&
                    areas.every(area => area.score !== null && read(previous, area.name) !== null)
                    ? score - prior : null;
                  const tip = focus && advice[focus.name];
                  const close = () => {
                    document.getElementById(wheelId + '-sector-' + key)?.focus();
                    toggle(i);
                  };
                  return (
                    <section key={key} className="fw-detail" aria-label={title}
                      onKeyDown={e => { if (e.key === 'Escape') close(); }}
                      style={{
                        background: 'linear-gradient(115deg,' + tint + (darkMode ? '28' : '48') + ',transparent 85%)',
                        borderColor: (darkMode ? tint : accent) + '88',
                        borderTopColor: darkMode ? tint : accent,
                        color: darkMode ? '#f5f2e9' : '#172b34',
                      }}>
                      <div className="fw-row">
                        <h4>{title} <span>{percent(score)}</span></h4>
                        <button type="button" aria-label="Stäng detaljkort" onClick={close}>Stäng ×</button>
                      </div>
                      <div className="fw-columns">
                        <div>
                          <b>Dina delområden</b>
                          {areas.map(area => (
                            <div key={area.name}>
                              <div className="fw-row"><span>{area.name}</span><b>{percent(area.score)}</b></div>
                              {area.score !== null && <div className="fw-track"><div style={{width: area.score + '%', background: darkMode ? tint : accent}} /></div>}
                            </div>
                          ))}
                        </div>
                        <div>
                          <b>Din utveckling</b>
                          {delta !== null && <p>{delta > 0 ? '+' : ''}{delta} procentenhet{Math.abs(delta) === 1 ? '' : 'er'} sedan föregående kalibrering</p>}
                          {key === 'Liv' && <p>Livsvärdet väger även in övriga kompasser och insikter.</p>}
                          {known.length < 2 ? (
                            <p>Kalibrera för att få råd utifrån båda delområdena.</p>
                          ) : focus && tip ? (
                              <p><b>{focus.name}</b> har det lägre av de två sparade värdena. {tip[0]}</p>
                          ) : (
                            <p>Områdena har samma värde. Välj det som är viktigast för dig just nu.</p>
                          )}
                        </div>
                        <div>
                          <b>{known.length < 2 ? 'Inför kalibreringen' : 'Veckans fokus'}</b>
                          {focus && tip ? (
                            <><p>{tip[1]}</p><p><i>{tip[2]}</i></p></>
                          ) : (
                            <p>{meta?.question} {known.length === 2 && 'Skriv ned ett litet steg och följ upp det om en vecka.'}</p>
                          )}
                        </div>
                      </div>
                      <div className="fw-actions">
                          <button type="button" onClick={onOpenCalibration}>Kalibrera kompassen</button>
                          {onWheelReflection && valid(score) && (
                            <button type="button" className="fw-action"
                              onClick={() => onWheelReflection({ key, title, score, areas: known })}>
                              Utforska med FALK →
                            </button>
                          )}
                      </div>
                    </section>
                  );
                };
                return (
                  <div className="falk-wheel" style={{ color: ink }}>
                    <style>{`
                      .falk-wheel {container:falkWheel / inline-size;width:100%;isolation:isolate;position:relative}
                      .falk-wheel .fw-grid {position:relative;display:grid;grid-template-columns:minmax(0,1fr);gap:12px;padding:5px}
                      .falk-wheel .fw-dial {width:min(100%,360px);height:auto;grid-row:1;justify-self:center;align-self:center;pointer-events:none;z-index:1}
                      .falk-wheel .fw-side {display:contents}
                      .falk-wheel .fw-panel {display:flex;flex-direction:column;justify-content:center;min-width:0;padding:16px;border:1px solid;line-height:1.35;font-size:14px;overflow-wrap:anywhere}
                      .falk-wheel .fw-head {display:flex;width:100%;text-align:left;gap:12px;cursor:pointer}
                      .falk-wheel .fw-slot {grid-column:1/-1;order:-1;min-width:0}
                      .falk-wheel .fw-slot:empty {display:none}
                      .falk-wheel .fw-detail {display:grid;gap:18px;padding:clamp(14px,2.4cqw,32px);border:1px solid;border-top-width:3px;border-radius:12px;line-height:1.45;font-size:clamp(14px,1.4cqw,18px);overflow-wrap:anywhere}
                      .falk-wheel .fw-detail h4 {font-size:1.28em;font-weight:700;margin:0}
                      .falk-wheel .fw-detail h4 span {white-space:nowrap;margin-left:.35em}
                      .falk-wheel .fw-detail p {margin:0}
                      .falk-wheel .fw-columns {display:grid;gap:18px}
                      .falk-wheel .fw-columns>div {display:grid;align-content:start;gap:10px;min-width:0}
                      .falk-wheel .fw-actions {display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px}
                      .falk-wheel .fw-detail .fw-actions button {border:1px solid;border-radius:10px;padding:9px 16px;text-decoration:none}
                      .falk-wheel .fw-detail button:hover {opacity:.8}
                      @container falkWheel (min-width: 760px) {
                        .falk-wheel .fw-columns {grid-template-columns:repeat(3,minmax(0,1fr));gap:3cqw}
                      }
                      .falk-wheel .fw-row {display:flex;align-items:center;justify-content:space-between;gap:8px}
                      .falk-wheel .fw-row b {white-space:nowrap}
                      .falk-wheel .fw-detail button {text-decoration:underline;text-underline-offset:3px;min-height:40px;cursor:pointer}
                      .falk-wheel .fw-detail .fw-action {background:#354a36;color:white;border-radius:10px;padding:10px;text-decoration:none}
                      .falk-wheel .fw-track {margin-top:5px;height:5px;background:#8884;border-radius:6px;overflow:hidden}
                      .falk-wheel .fw-track div {height:100%}
                      .falk-wheel .fw-sector {pointer-events:all;cursor:pointer;outline:none}
                      .falk-wheel .fw-sector:is(:focus-visible,:hover,[aria-expanded=true]) {stroke:currentColor;stroke-width:3}
                      .falk-wheel button:focus-visible {outline:3px solid currentColor;outline-offset:2px}
                      @media (prefers-reduced-motion:no-preference) {
                        @keyframes falkReveal {from {opacity:0;transform:translateY(-6px)}}
                        .falk-wheel .fw-detail {animation:falkReveal .22s ease-out}
                      }
                      .falk-wheel .fw-head:is(:hover,:focus-visible) strong {text-decoration:underline;text-underline-offset:4px}
                      .falk-wheel .fw-panel strong {display:block;font-size:1.2em;line-height:1.16;letter-spacing:-.025em;margin-bottom:.45em;overflow-wrap:anywhere}
                      .falk-wheel .fw-icon {width:34px;flex:none;margin-top:-.3em}
                      @container falkWheel (min-width: 610px) {
                        .falk-wheel .fw-grid {grid-template-columns:repeat(2,minmax(0,1fr))}
                        .falk-wheel .fw-dial {grid-column:1/-1}
                      }
                      @container falkWheel (min-width: 930px) {

                        .falk-wheel .fw-grid {grid-template-columns:30% 40% 30%;gap:0;padding:4.6cqw 1.3cqw;align-items:start}
                        .falk-wheel .fw-side {display:grid;gap:2.4cqw;grid-template-columns:minmax(0,1fr)}
                        .falk-wheel .fw-dial {grid-area:1/2;width:108%;margin-block:-4.6cqw;align-self:start}
                        .falk-wheel .fw-panel {min-height:15.24cqw;padding:1.55cqw 6cqw 1.55cqw 1.55cqw;margin-right:-6cqw;border-right:0;font-size:clamp(14px,1.58cqw,24px)}
                        .falk-wheel .fw-slot {order:1;margin-top:6cqw}
                        .falk-wheel .fw-head {gap:1.3cqw}
                        .falk-wheel .fw-right .fw-panel {padding-inline:6cqw 1.55cqw;margin:0 0 0 -6cqw;border-left:0;border-right:1px solid}
                        .falk-wheel .fw-right .fw-head {flex-direction:row-reverse}
                        .falk-wheel .fw-panel strong {font-size:1.22em}
                        .falk-wheel .fw-icon {width:3.6cqw}
                        .falk-wheel .fw-description {display:block;min-height:3.96em}
                      }
                    `}</style>
                    <div className="fw-grid">
                      <div className="fw-side">{renderPanel(0)}{renderPanel(2)}</div>
                      <div className="fw-side fw-right">{renderPanel(1)}{renderPanel(3)}</div>
                      <svg className="fw-dial" viewBox="-192 -192 384 384" role="group" aria-label="Kompassros N Ö S V">
                        <defs>
                          {['#abc0a2', '#e9dbbf', '#cb7950', '#4b5c48'].map((color, i) => (
                            <radialGradient key={color} id={'falk-wheel-q' + i} gradientUnits="userSpaceOnUse" cx="0" cy="0" r="115">
                              <stop stopColor={paper} /><stop offset=".84" stopColor={color} />
                            </radialGradient>
                          ))}
                        </defs>
                        <circle r="163" fill={paper} stroke={ink} strokeWidth="1.7" />
                        <circle r="156" fill="none" stroke={ink} strokeWidth="1.5" />
                        {Array.from({ length: 180 }, (_, i) => (
                          <line key={i} transform={'rotate(' + i * 2 + ')'} x1="155.5" x2={i % 5 ? 149 : i % 15 ? 142 : 137}
                            stroke={ink} strokeWidth={i % 5 ? .85 : 1.4} opacity={i % 5 ? .55 : 1} />
                        ))}
                        {[0, 1, 3, 2].map((q, i) => (
                          <g key={q} transform={'rotate(' + i * 90 + ')'}>
                            <path className="fw-sector" role="button" tabIndex={0}
                              aria-label={panels[q]?.title + ' ' + (valid(scores[q]) ? percent(scores[q]) : 'värde saknas')}
                              id={wheelId + '-sector-' + keys[q]}
                              aria-expanded={wheelIndex === q} aria-controls={wheelId + '-detail'}
                              onClick={() => toggle(q)}
                              onKeyDown={e => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  if (!e.repeat) toggle(q);
                                }
                              }}
                              d="M-9-9H-129.69A130 130 0 0 1-9-129.69Z" fill={'url(#falk-wheel-q' + q + ')'} />
                            <text transform={'rotate(' + (-i * 90) + ' -61 -61)'} x="-61" y="-61"
                              textAnchor="middle" dy=".34em" fontSize="18" fontWeight="700"
                              fill={q === 3 ? '#fff' : '#15251c'} aria-hidden="true">{percent(scores[q])}</text>
                            <path d="M-53-9A53.76 53.76 0 0 1-9-53" fill="none" stroke={panels[q]?.accent} strokeWidth="1.3" opacity=".65" />
                            <path d="M0-163V-76M-115-115l-11-11" stroke={ink} strokeWidth="1.6" />
                            <path d="M-36-36L-7-17 0 0Z" fill="#43533e" />
                            <path d="M-36-36L-17-7 0 0Z" fill="#ede3c8" stroke="#43533e" strokeWidth="1.3" />
                          </g>
                        ))}
                        {[0, 90, 180, 270].map(angle => (
                          <g key={angle} transform={'rotate(' + angle + ')'}>
                            <path d="M0-69L-11-11 0 0Z" fill="#f3d9b8" stroke="#bd704b" strokeWidth="1.1" />
                            <path d="M0-69L11-11 0 0Z" fill="#cf7a50" />
                          </g>
                        ))}
                        <g textAnchor="middle" fill={ink} fontSize="18" fontWeight="700">
                          <text y="-171">N</text><text x="178" y="6">Ö</text>
                          <text y="184">S</text><text x="-178" y="6">V</text>
                        </g>
                      </svg>
                      <div className="fw-slot" id={wheelId + '-detail'} aria-live="polite">{wheelIndex !== null && renderDetail(wheelIndex)}</div>
                    </div>
                  </div>
                );
              })()}

              {chartViewMode === 'default' && (
                <div className="w-full flex items-center justify-center">
                  <svg
                    viewBox="0 0 220 220"
                    className="w-56 h-56 mx-auto overflow-visible"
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

                    {compassValues && (
                      <>
                        <text
                          x={radarGeometry.cx}
                          y={16}
                          textAnchor="middle"
                          className="text-[10px] font-semibold fill-current"
                        >
                          Personlig {compassValues.Personlig}%
                        </text>
                        <text
                          x={radarGeometry.cx + radarGeometry.maxR + 10}
                          y={radarGeometry.cy + 3}
                          textAnchor="start"
                          className="text-[10px] font-semibold fill-current"
                        >
                          Relation {compassValues.Relation}%
                        </text>
                        <text
                          x={radarGeometry.cx}
                          y={radarGeometry.cy + radarGeometry.maxR + 18}
                          textAnchor="middle"
                          className="text-[10px] font-semibold fill-current"
                        >
                          Arbete {compassValues.Arbete}%
                        </text>
                        <text
                          x={radarGeometry.cx - radarGeometry.maxR - 10}
                          y={radarGeometry.cy + 3}
                          textAnchor="end"
                          className="text-[10px] font-semibold fill-current"
                        >
                          Liv {compassValues.Liv}%
                        </text>
                      </>
                    )}
                  </svg>
                </div>
              )}

              {chartViewMode === 'circle' && compassValues && (
                <div className="w-full max-w-md mx-auto grid grid-cols-2 gap-3 place-items-center">
                  {COMPASS_FOUR.map((item) => {
                    const val = Math.max(0, Math.min(100, compassValues[item.key] ?? 0));
                    const radius = 22;
                    const circ = 2 * Math.PI * radius;
                    const dashOffset = circ - (val / 100) * circ;
                    return (
                      <div
                        key={item.key}
                        className={`w-full rounded-xl p-2.5 border flex flex-col items-center text-center ${subtleSurface}`}
                      >
                        <svg className="w-14 h-14 -rotate-90" viewBox="0 0 56 56" aria-label={`${item.label} ${val}%`}>
                          <circle
                            cx="28"
                            cy="28"
                            r={radius}
                            fill="none"
                            stroke={darkMode ? '#3E3C35' : '#DFD5C3'}
                            strokeWidth="5"
                          />
                          <circle
                            cx="28"
                            cy="28"
                            r={radius}
                            fill="none"
                            stroke={({ Personlig: '#C57B57', Relation: '#4E5C4B', Arbete: '#8C6D46', Liv: '#5B7C8D' }[item.key] ?? '#C57B57')}
                            strokeWidth="5"
                            strokeDasharray={circ}
                            strokeDashoffset={dashOffset}
                            strokeLinecap="round"
                          />
                        </svg>
                        <span className="text-[11px] font-semibold mt-1 truncate max-w-full">{item.label}</span>
                        <span className="text-xs font-bold opacity-85">{val}%</span>
                      </div>
                    );
                  })}
                </div>
              )}

              {chartViewMode === 'bar' && compassValues && (
                <div className="w-full max-w-md mx-auto space-y-3">
                  {COMPASS_FOUR.map((item) => {
                    const val = Math.max(0, Math.min(100, compassValues[item.key] ?? 0));
                    return (
                      <div key={item.key} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold">{item.label}</span>
                          <span className="font-bold opacity-85">{val}%</span>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${val}%`, backgroundColor: ({ Personlig: '#C57B57', Relation: '#4E5C4B', Arbete: '#8C6D46', Liv: '#5B7C8D' }[item.key] ?? '#C57B57') }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {chartViewMode === 'line' && (
                <div className="w-full max-w-md mx-auto flex items-center justify-center">
                  {trendSeries.length >= 2 ? (
                    <svg viewBox="0 0 320 110" className="w-full h-36 mx-auto overflow-visible" aria-label="Linjediagram över tid">
                      <line x1="28" y1="90" x2="308" y2="90" stroke={darkMode ? '#3E3C35' : '#D8CCB6'} strokeWidth="1" />
                      <line x1="28" y1="16" x2="28" y2="90" stroke={darkMode ? '#3E3C35' : '#D8CCB6'} strokeWidth="1" />
                      <polyline
                        fill="none"
                        stroke="#4E5C4B"
                        strokeWidth="2.5"
                        points={trendSeries
                          .map((pt, idx) => {
                            const x =
                              trendSeries.length === 1
                                ? 168
                                : 28 + (idx / (trendSeries.length - 1)) * 280;
                            const y = 90 - (Math.max(0, Math.min(100, pt.avg)) / 100) * 74;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ')}
                      />
                      {trendSeries.map((pt, idx) => {
                        const x =
                          trendSeries.length === 1
                            ? 168
                            : 28 + (idx / (trendSeries.length - 1)) * 280;
                        const y = 90 - (Math.max(0, Math.min(100, pt.avg)) / 100) * 74;
                        return (
                          <g key={pt.id}>
                            <circle cx={x} cy={y} r="3.5" fill="#C57B57" />
                            <text x={x} y={104} textAnchor="middle" className="text-[9px] fill-current opacity-75">
                              {pt.label}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  ) : compassValues ? (
                    <svg viewBox="0 0 320 110" className="w-full h-36 mx-auto overflow-visible" aria-label="Linjediagram nuläge">
                      <polyline
                        fill="none"
                        stroke="#4E5C4B"
                        strokeWidth="2.5"
                        points={COMPASS_FOUR.map((item, idx) => {
                          const x = 36 + (idx / Math.max(1, COMPASS_FOUR.length - 1)) * 248;
                          const val = Math.max(0, Math.min(100, compassValues[item.key] ?? 0));
                          const y = 84 - (val / 100) * 66;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        }).join(' ')}
                      />
                      {COMPASS_FOUR.map((item, idx) => {
                        const x = 36 + (idx / Math.max(1, COMPASS_FOUR.length - 1)) * 248;
                        const val = Math.max(0, Math.min(100, compassValues[item.key] ?? 0));
                        const y = 84 - (val / 100) * 66;
                        return (
                          <g key={item.key}>
                            <circle cx={x} cy={y} r="3.5" fill="#C57B57" />
                            <text x={x} y={102} textAnchor="middle" className="text-[9px] fill-current opacity-75">
                              {item.label} ({val}%)
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  ) : null}
                </div>
              )}
            </div>

            <div
              className="w-full flex items-center justify-center gap-2 pt-3"
              role="tablist"
              aria-label="Karusellindikator för diagram"
            >
              {(['compass4', 'default', 'circle', 'bar', 'line'] as const).map((modeId, idx) => {
                const isActive = chartViewMode === modeId;
                return (
                  <button
                    key={modeId}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-label={`Diagramvy ${idx + 1}`}
                    onClick={() => setChartViewMode(modeId)}
                    className={`h-2 rounded-full transition-all ${
                      isActive
                        ? 'w-5 bg-[#4E5C4B]'
                        : 'w-2 bg-black/20 dark:bg-white/25 hover:opacity-80'
                    }`}
                  />
                );
              })}
            </div>
        </div>
      </section>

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
          className={`lg:col-span-2 rounded-2xl p-5 border space-y-4 ${cardSurface}`}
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
        <div className={`rounded-2xl p-5 border flex flex-col justify-between space-y-4 ${cardSurface}`}>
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
        <div className={`rounded-2xl p-5 sm:p-6 border space-y-4 ${cardSurface}`}>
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
              className="text-xs px-3.5 py-2 rounded-xl bg-[#4E5C4B] text-white font-semibold hover:opacity-95 inline-flex items-center gap-1.5"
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
        <div className={`rounded-2xl p-5 sm:p-6 border space-y-5 ${cardSurface}`}>
          <div>
            <h3 className="text-base font-bold flex items-center gap-2">
              <Brain className="w-4 h-4 text-[#4E5C4B] dark:text-[#A8BFA1]" />
              <span>FALKs Minne – Kontinuitet</span>
            </h3>
            <p className="text-xs opacity-75 mt-0.5">
              Värderingar, mönster och riktning som FALK bär med sig mellan era samtal, kalibreringar och egna anteckningar.
            </p>
          </div>

          <form onSubmit={handleSaveProfileMemory} className={`rounded-xl p-4 border space-y-3 ${subtleSurface}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="falk-profile-topic-select" className="text-xs font-bold">
                Fyll i eller uppdatera minnespost
              </label>
              <span className="text-[11px] opacity-70">
                Uppdaterar befintlig post utan dubbletter
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Snabbval av område">
              {FALK_PROFILE_TOPICS.map((topic) => {
                const isSelected = selectedProfileTopic === topic;
                const hasSaved = deduplicatedMemories.some(
                  (m) => normalizeTopicKey(m.category) === normalizeTopicKey(topic)
                );
                const tagStyle = getMemoryTagStyle(topic);
                return (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => {
                      setSelectedProfileTopic(topic);
                      setProfileSaveNotice(null);
                    }}
                    className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                      isSelected
                        ? 'bg-[#4E5C4B] text-white border-[#4E5C4B]'
                        : hasSaved
                          ? `${tagStyle} ring-1 ring-inset ring-current/20`
                          : `${tagStyle} opacity-80 hover:opacity-100`
                    }`}
                  >
                    {topic}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <select
                id="falk-profile-topic-select"
                value={selectedProfileTopic}
                onChange={(e) => {
                  setSelectedProfileTopic(e.target.value);
                  setProfileSaveNotice(null);
                }}
                className={`rounded-xl px-3 py-2 text-xs border bg-transparent ${
                  darkMode ? 'border-white/15 bg-[#24231F]' : 'border-black/15 bg-white'
                }`}
              >
                {FALK_PROFILE_TOPICS.map((topic) => (
                  <option key={topic} value={topic}>
                    {topic}
                  </option>
                ))}
              </select>

              <textarea
                ref={memoryTextareaRef}
                rows={2}
                value={profileInputText}
                onChange={(e) => {
                  setProfileInputText(e.target.value);
                  const el = e.currentTarget;
                  el.style.height = 'auto';
                  el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
                }}
                onFocus={(e) => {
                  const el = e.currentTarget;
                  el.style.height = 'auto';
                  el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
                }}
                placeholder={`Skriv vad som är viktigt kring ${selectedProfileTopic.toLowerCase()}...`}
                className={`sm:col-span-2 rounded-xl px-3 py-2 text-xs border bg-transparent resize-none max-h-48 overflow-y-auto leading-relaxed ${
                  darkMode ? 'border-white/15' : 'border-black/15'
                }`}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] opacity-75">
                {profileSaveNotice || 'FALK uppdaterar och kompletterar automatiskt vid samtal och kalibreringar.'}
              </span>
              <button
                type="submit"
                disabled={savingProfileMemory || !profileInputText.trim()}
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-1.5 rounded-xl bg-[#4E5C4B] text-white hover:opacity-95 disabled:opacity-40"
              >
                {savingProfileMemory ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>Spara post</span>
              </button>
            </div>
          </form>

          {loading ? (
            <div className="py-8 flex items-center justify-center text-xs opacity-70 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Hämtar minnen...</span>
            </div>
          ) : deduplicatedMemories.length === 0 ? (
            <div className={`rounded-xl p-6 border text-center text-xs opacity-80 leading-relaxed ${subtleSurface}`}>
              FALK sparar inte småprat, utan bara det som hjälper dig växa över tid. Fyll i en post ovan eller låt insikter växa fram i era samtal och kalibreringar.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {deduplicatedMemories.map((mem, idx) => (
                <div
                  key={mem.id || `mem-${idx}`}
                  className={`rounded-xl p-3.5 border space-y-2 ${subtleSurface}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full border ${getMemoryTagStyle(mem.category || 'Kontinuitet')}`}>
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
