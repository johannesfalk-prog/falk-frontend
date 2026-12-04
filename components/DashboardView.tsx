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

type CompassChartViewMode = 'default' | 'circle' | 'bar' | 'line';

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
  const [chartViewMode, setChartViewMode] = useState<CompassChartViewMode>(() => {
    if (typeof window === 'undefined') return 'default';
    try {
      const saved = window.localStorage.getItem(COMPASS_CHART_STORAGE_KEY);
      if (saved === 'default' || saved === 'circle' || saved === 'bar' || saved === 'line') {
        return saved;
      }
    } catch {
      // ignorerar lagringsfel
    }
    return 'default';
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

      {/* MODUL: DAGSFORM (OVANFÖR DINA 4 KOMPASSER, EGEN RAM, FULL BREDD) */}
      <section className={`w-full rounded-2xl p-5 sm:p-6 border shadow-xs flex flex-col justify-between ${cardSurface}`}>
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
                className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#4E5C4B]/15 text-[#4E5C4B] dark:text-[#A8BFA1] hover:bg-[#4E5C4B]/25 transition cursor-pointer"
              >
                Dagsform
              </button>
            ) : (
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#4E5C4B]/15 text-[#4E5C4B] dark:text-[#A8BFA1]">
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
      <section className={`w-full rounded-2xl p-5 sm:p-6 border shadow-xs space-y-3 ${cardSurface}`}>
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wider">
            Dina 4 Kompasser
          </h3>
          <p className="text-[11px] opacity-75 mt-0.5">
            Tryck på en kompass för barometer och kalibrering
          </p>
        </div>

        <div className="space-y-3">

        <div className={`rounded-2xl p-4 sm:p-5 border shadow-xs ${cardSurface}`}>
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
            const rawScore = compassValues ? compassValues[activeCompass.key as keyof typeof compassValues] : null;
            const score = typeof rawScore === 'number' ? Math.max(0, Math.min(100, rawScore)) : null;

            return (
              <div className="mt-1 rounded-xl border border-current/15 bg-black/[0.02] dark:bg-white/[0.03] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm sm:text-base font-bold">
                      {activeCompass.label}
                    </h4>
                    <p className="text-xs opacity-75">{activeCompass.question}</p>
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
                    Områden: {activeCompass.areas.join(' · ')}
                  </span>
                  <button
                    type="button"
                    onClick={onOpenCalibration}
                    className="px-3 py-1.5 rounded-xl bg-[#4E5C4B] text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs hover:opacity-95 transition-opacity"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    <span>Kalibrera {activeCompass.label.toLowerCase()}</span>
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
        </div>
      </section>

      {/* MODUL 2: KOMPASSHJULET (EGEN RAM, FULL BREDD) */}
      <section className={`w-full rounded-2xl p-5 sm:p-6 border shadow-xs space-y-4 ${cardSurface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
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
              const order: Array<'default' | 'circle' | 'bar' | 'line'> = ['default', 'circle', 'bar', 'line'];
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
              {(['default', 'circle', 'bar', 'line'] as const).map((modeId, idx) => {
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
        <div className={`rounded-2xl p-5 sm:p-6 border shadow-xs space-y-5 ${cardSurface}`}>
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
