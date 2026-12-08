'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';

export interface ChecklistGoalRef {
  id: string | number;
  title: string;
  area?: string;
  progress?: number;
  status?: string;
}

export interface ChecklistItemRecord {
  id: string;
  checklist_id: string;
  title: string;
  note?: string | null;
  due_label?: string | null;
  is_completed: boolean;
  completed_at?: string | null;
  sort_order?: number;
}

export interface GoalChecklistRecord {
  id: string;
  user_id?: string;
  goal_id?: string | null;
  title: string;
  area?: string;
  sync_goal_progress?: boolean;
  sort_order?: number;
  items: ChecklistItemRecord[];
  completed_count?: number;
  total_count?: number;
  completion_percent?: number;
}

interface ChecklistViewProps {
  backendUrl: string;
  getAuthHeaders: () => Promise<Record<string, string>>;
  goals: ChecklistGoalRef[];
  darkMode: boolean;
  onGoalProgressUpdated?: (goalId: string, progress: number, status?: string) => void;
  onOpenChatWithPrompt?: (prompt: string) => void;
}

const STARTER_TEMPLATES: { label: string; items: string[] }[] = [
  {
    label: 'Veckoplan & milstolpar',
    items: [
      'Definiera veckans tydligaste delmål',
      'Avsätt två fokuserade pass i kalendern',
      'Följ upp hinder och justera nästa steg',
    ],
  },
  {
    label: 'Vanebyggande & rutin',
    items: [
      'Koppla rutinen till en befintlig trigger',
      'Förbered miljön kvällen innan',
      'Logga utförande utan perfektionskrav',
    ],
  },
];

export default function ChecklistView({
  backendUrl,
  getAuthHeaders,
  goals,
  darkMode,
  onGoalProgressUpdated,
  onOpenChatWithPrompt,
}: ChecklistViewProps) {

  const [checklists, setChecklists] = useState<GoalChecklistRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedGoalFilter, setSelectedGoalFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'completed'>('all');
  const [focusMode, setFocusMode] = useState<boolean>(false);

  const [newTitle, setNewTitle] = useState<string>('');

  const [suggestedSteps, setSuggestedSteps] = useState<string[]>([]);
    const [suggestingSteps, setSuggestingSteps] = useState(false);
  
    const buildFallbackSteps = (title: string, goalTitle?: string): string[] => {
      const cleanTitle = title.trim() || goalTitle?.trim() || "målet";
      return [
        `Definiera första konkreta steget för "${cleanTitle}" idag`,
        "Sätt av ett fokuserat 25-minuterspass i kalendern denna vecka",
        "Identifiera och undanröj största hindret på vägen",
        "Följ upp framsteget och justera nästa delsteg",
      ];
    };
  
    const handleSuggestStepsInModule = async () => {
    const bearerToken = "";
      setSuggestingSteps(true);
      try {
        const linkedGoal = goals.find((g) => String(g.id) === String(newGoalId));
        const contextTitle = newTitle.trim() || linkedGoal?.title || "mitt aktiva mål";
        const prompt = `Föreslå 4 korta, konkreta checklista-steg (en per rad, utan numrering eller inledning) för: "${contextTitle}".`;
        const res = await fetch(`${backendUrl}/api/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
          },
          body: JSON.stringify({ message: prompt, ephemeral: true }),
        });
        if (res.ok) {
          const data = await res.json();
          const rawText = String(data?.reply || data?.response || data?.message || "");
          const parsed = rawText
            .split("\n")
            .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
            .filter((line) => line.length > 2 && line.length < 140 && !line.toLowerCase().includes("startar upp"));
          if (parsed.length > 0) {
            setSuggestedSteps(parsed.slice(0, 5));
            return;
          }
        }
        setSuggestedSteps(buildFallbackSteps(newTitle, linkedGoal?.title));
      } catch {
        const linkedGoal = goals.find((g) => String(g.id) === String(newGoalId));
        setSuggestedSteps(buildFallbackSteps(newTitle, linkedGoal?.title));
      } finally {
        setSuggestingSteps(false);
      }
    };
  const [newGoalId, setNewGoalId] = useState<string>(goals[0]?.id ? String(goals[0].id) : '');
  const [newArea, setNewArea] = useState<string>(goals[0]?.area || 'Personlig utveckling');
  const [syncProgress, setSyncProgress] = useState<boolean>(true);
  const [creatingChecklist, setCreatingChecklist] = useState<boolean>(false);

  const [itemDrafts, setItemDrafts] = useState<Record<string, string>>({});
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingItemText, setEditingItemText] = useState<string>('');

  useEffect(() => {
    if (!newGoalId && goals[0]?.id) {
      setNewGoalId(String(goals[0].id));
      if (goals[0]?.area) setNewArea(String(goals[0].area));
    }
  }, [goals, newGoalId]);

  const goalMap = useMemo(() => {
    const map = new Map<string, ChecklistGoalRef>();
    for (const g of goals) {
      map.set(String(g.id), g);
    }
    return map;
  }, [goals]);

  const fetchChecklists = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/checklists`, {
        method: 'GET',
        headers,
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        throw new Error(data.message || 'Kunde inte hämta checklistor.');
      }
      setChecklists(Array.isArray(data.checklists) ? data.checklists : []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte ladda checklistor.');
    } finally {
      setLoading(false);
    }
  }, [backendUrl, getAuthHeaders]);

  useEffect(() => {
    void fetchChecklists();
  }, [fetchChecklists]);

  const applySyncedGoal = useCallback(
    (syncedGoal: unknown) => {
      if (!syncedGoal || typeof syncedGoal !== 'object') return;
      const sg = syncedGoal as Record<string, unknown>;
      if (sg.id !== undefined && typeof sg.progress === 'number' && onGoalProgressUpdated) {
        onGoalProgressUpdated(String(sg.id), sg.progress, typeof sg.status === 'string' ? sg.status : undefined);
      }
    },
    [onGoalProgressUpdated]
  );

  const handleCreateChecklist = async (e: React.FormEvent, templateItems?: string[]) => {
    e.preventDefault();
    const chosenGoal = newGoalId ? goalMap.get(newGoalId) : undefined;
    const titleToUse =
      newTitle.trim() ||
      (chosenGoal ? `Checklista: ${chosenGoal.title}` : 'Ny målchecklista');
    setCreatingChecklist(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/checklists`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: titleToUse,
          goal_id: newGoalId || null,
          area: chosenGoal?.area || newArea || 'Personlig utveckling',
          sync_goal_progress: syncProgress,
          items: templateItems ? templateItems.map((t, idx) => ({ title: t, sort_order: idx })) : [],
        }),
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        throw new Error(data.message || 'Kunde inte skapa checklista.');
      }
      if (data.checklist) {
        setChecklists((prev) => [...prev, { ...data.checklist, items: data.checklist.items || [] }]);
      }
      applySyncedGoal(data.synced_goal);
      setNewTitle('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte skapa checklista.');
    } finally {
      setCreatingChecklist(false);
    }
  };

  const handleAddItem = async (checklistId: string) => {
    const draft = (itemDrafts[checklistId] || '').trim();
    if (!draft) return;
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const targetChecklist = checklists.find((c) => c.id === checklistId);
      const nextSort = targetChecklist?.items?.length || 0;
      const res = await fetch(`${backendUrl}/api/checklists/items`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checklist_id: checklistId,
          title: draft,
          sort_order: nextSort,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        throw new Error(data.message || 'Kunde inte lägga till punkt.');
      }
      if (data.item) {
        setChecklists((prev) =>
          prev.map((c) =>
            c.id === checklistId ? { ...c, items: [...(c.items || []), data.item] } : c
          )
        );
      }
      applySyncedGoal(data.synced_goal);
      setItemDrafts((prev) => ({ ...prev, [checklistId]: '' }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte lägga till punkt.');
    }
  };

  const handleToggleItem = async (checklistId: string, item: ChecklistItemRecord) => {
    const nextCompleted = !item.is_completed;
    setChecklists((prev) =>
      prev.map((c) =>
        c.id === checklistId
          ? {
              ...c,
              items: (c.items || []).map((it) =>
                it.id === item.id ? { ...it, is_completed: nextCompleted } : it
              ),
            }
          : c
      )
    );
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/checklists/items/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, is_completed: nextCompleted }),
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        throw new Error(data.message || 'Kunde inte uppdatera punkt.');
      }
      applySyncedGoal(data.synced_goal);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte uppdatera punkt.');
      void fetchChecklists();
    }
  };

  const handleSaveItemTitle = async (checklistId: string, itemId: string) => {
    const trimmed = editingItemText.trim();
    setEditingItemId(null);
    setEditingItemText('');
    if (!trimmed) return;
    setChecklists((prev) =>
      prev.map((c) =>
        c.id === checklistId
          ? {
              ...c,
              items: (c.items || []).map((it) => (it.id === itemId ? { ...it, title: trimmed } : it)),
            }
          : c
      )
    );
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/checklists/items/${encodeURIComponent(itemId)}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: itemId, title: trimmed }),
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        throw new Error(data.message || 'Kunde inte spara punkt.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte spara punkt.');
    }
  };

  const handleDeleteItem = async (checklistId: string, itemId: string) => {
    setChecklists((prev) =>
      prev.map((c) =>
        c.id === checklistId
          ? { ...c, items: (c.items || []).filter((it) => it.id !== itemId) }
          : c
      )
    );
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/checklists/items/${encodeURIComponent(itemId)}`, {
        method: 'DELETE',
        headers,
      });
      const data = await res.json();
      if (res.ok) {
        applySyncedGoal(data?.synced_goal);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte ta bort punkt.');
    }
  };

  const handleDeleteChecklist = async (checklistId: string) => {
    setChecklists((prev) => prev.filter((c) => c.id !== checklistId));
    try {
      const headers = await getAuthHeaders();
      await fetch(`${backendUrl}/api/checklists/${encodeURIComponent(checklistId)}`, {
        method: 'DELETE',
        headers,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte radera checklista.');
    }
  };

  const visibleChecklists = useMemo(() => {
    return checklists.filter((c) => {
      if (selectedGoalFilter !== 'ALL') {
        if (selectedGoalFilter === 'UNLINKED' && c.goal_id) return false;
        if (selectedGoalFilter !== 'UNLINKED' && String(c.goal_id || '') !== selectedGoalFilter) return false;
      }
      const items = c.items || [];
      const done = items.filter((i) => i.is_completed).length;
      if (statusFilter === 'active' && items.length > 0 && done >= items.length) return false;
      if (statusFilter === 'completed' && (items.length === 0 || done < items.length)) return false;
      return true;
    });
  }, [checklists, selectedGoalFilter, statusFilter]);

  const totalStats = useMemo(() => {
    const allItems = checklists.flatMap((c) => c.items || []);
    const doneItems = allItems.filter((i) => i.is_completed).length;
    const pct = allItems.length > 0 ? Math.round((doneItems / allItems.length) * 100) : 0;
    return { doneItems, totalItems: allItems.length, pct };
  }, [checklists]);

  const surfaceClass = darkMode
    ? 'bg-[#1A1815] text-[#EFECE6] border-[#2E2A24]'
    : 'bg-[#FBF9F5] text-[#26231F] border-[#E4DAC4]';
  const cardClass = darkMode
    ? 'bg-[#221F1B] border-[#332E27]/80'
    : 'bg-white border-[#E6DEC8]/80';
  const mutedText = darkMode ? 'text-[#B5AEA2]' : 'text-[#5E574D]';

  return (
    <div className={`w-full max-w-4xl mx-auto px-4 py-6 space-y-6 ${surfaceClass} rounded-2xl border`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className={`text-xs uppercase tracking-wider font-semibold ${mutedText}`}>
            Min utveckling · Målstyrda checklistor
          </p>
          <h1 className="text-2xl font-bold mt-0.5">Interaktiva Checklistor</h1>
          <p className={`text-sm mt-1 ${mutedText}`}>
            Koppla konkreta delsteg till dina aktiva mål och låt bockade punkter driva ditt målframsteg framåt.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFocusMode((f) => !f)}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
              focusMode
                ? 'bg-[#C57B57] text-white border-[#C57B57]'
                : darkMode
                ? 'border-[#3A352E] hover:bg-[#2B2722]'
                : 'border-[#D9CEB6] hover:bg-[#F2ECE0]'
            }`}
          >
            {focusMode ? 'Fokusläge aktivt' : 'Fokusläge'}
          </button>
          <button
            type="button"
            onClick={() => void fetchChecklists()}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
              darkMode ? 'border-[#3A352E] hover:bg-[#2B2722]' : 'border-[#D9CEB6] hover:bg-[#F2ECE0]'
            }`}
          >
            Uppdatera
          </button>
        </div>
      </div>

      {/* Övergripande framsteg */}
      <div className={`p-4 rounded-xl border ${cardClass}`}>
        <div className="flex items-center justify-between text-sm mb-2">
          <span className="font-semibold">Total checklista-framdrift</span>
          <span className="font-mono text-xs">
            {totalStats.doneItems} / {totalStats.totalItems} klara ({totalStats.pct}%)
          </span>
        </div>
        <div className={`w-full h-2.5 rounded-full overflow-hidden ${darkMode ? 'bg-[#332E27]' : 'bg-[#ECE4D2]'}`}>
          <div
            className="h-full bg-[#4E6E58] transition-all duration-300"
            style={{ width: `${totalStats.pct}%` }}
          />
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl border border-[#C57B57]/50 bg-[#C57B57]/10 text-sm text-[#C57B57]">
          {errorMsg}
        </div>
      )}

      {/* Skapa ny checklista kopplad till mål */}
      <form onSubmit={(e) => void handleCreateChecklist(e)} className={`p-4 rounded-xl border space-y-3 ${cardClass}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Ny checklista kopplad till mål</h2>
          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={syncProgress}
              onChange={(e) => setSyncProgress(e.target.checked)}
              className="rounded accent-[#4E6E58]"
            />
            <span>Synka automatiskt med målets framsteg (%)</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Checklista-titel (t.ex. Veckans träningssteg)"
            className={`px-3 py-2 rounded-xl text-sm border outline-none ${
              darkMode ? 'bg-[#181613] border-[#38332B]' : 'bg-[#FCFBF8] border-[#DDD2BA]'
            }`}
          />
          <select
            value={newGoalId}
            onChange={(e) => {
              const val = e.target.value;
              setNewGoalId(val);
              const found = goalMap.get(val);
              if (found?.area) setNewArea(String(found.area));
            }}
            className={`px-3 py-2 rounded-xl text-sm border outline-none ${
              darkMode ? 'bg-[#181613] border-[#38332B]' : 'bg-[#FCFBF8] border-[#DDD2BA]'
            }`}
          >
            <option value="">Ingen mål-koppling (fristående)</option>
            {goals.map((g) => (
              <option key={String(g.id)} value={String(g.id)}>
                Mål: {g.title} ({g.progress ?? 0}%)
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={creatingChecklist}
            className="px-4 py-2 rounded-xl text-sm font-semibold bg-[#4E6E58] text-white hover:bg-[#415C49] transition cursor-pointer disabled:opacity-50"
          >
            {creatingChecklist ? 'Skapar...' : '+ Skapa checklista'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className={`text-xs ${mutedText}`}>Snabbmallar:</span>
          {STARTER_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={(e) => void handleCreateChecklist(e, tpl.items)}
              className={`px-2.5 py-1 rounded-lg text-xs border transition cursor-pointer ${
                darkMode ? 'border-[#3A352E] hover:bg-[#2B2722]' : 'border-[#DDD2BA] hover:bg-[#F3EDE0]'
              }`}
            >
              + {tpl.label}
            </button>
          ))}
          {onOpenChatWithPrompt && (
            <button
              type="button"
              onClick={() => void handleSuggestStepsInModule()}
              className="px-2.5 py-1 rounded-lg text-xs border border-[#C57B57]/50 text-[#C57B57] hover:bg-[#C57B57]/10 transition cursor-pointer"
            >
              {suggestingSteps ? 'Föreslår delsteg...' : 'Föreslå delsteg direkt här'}
            </button>
          )}
        </div>
      </form>

      {/* Filterrad */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'active', 'completed'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                statusFilter === tab
                  ? 'bg-[#26231F] text-white border-[#26231F]'
                  : darkMode
                  ? 'border-[#38332B] hover:bg-[#28241F]'
                  : 'border-[#DDD2BA] hover:bg-[#F2ECE0]'
              }`}
            >
              {tab === 'all' ? 'Alla' : tab === 'active' ? 'Aktiva' : 'Klara'}
            </button>
          ))}
        </div>

        <select
          value={selectedGoalFilter}
          onChange={(e) => setSelectedGoalFilter(e.target.value)}
          className={`w-full max-w-full sm:w-64 min-w-0 truncate px-3 py-1.5 rounded-lg text-xs border outline-none ${
            darkMode ? 'bg-[#221F1B] border-[#38332B]' : 'bg-white border-[#DDD2BA]'
          }`}
        >
          <option value="ALL">Alla mål & checklistor</option>
          <option value="UNLINKED">Utan kopplat mål</option>
          {goals.map((g) => (
            <option key={String(g.id)} value={String(g.id)}>
              Mål: {g.title}
            </option>
          ))}
        </select>
      </div>

      {/* Lista över checklistor */}
      {loading ? (
        <div className={`p-6 rounded-xl border text-center text-sm ${cardClass} ${mutedText}`}>
          Laddar checklistor...
        </div>
      ) : visibleChecklists.length === 0 ? (
        <div className={`p-6 rounded-xl border text-center text-sm ${cardClass} ${mutedText}`}>
          Inga checklistor matchar det valda filtret ännu. Skapa en ny checklista ovan för att komma igång.
        </div>
      ) : (
        <div className="space-y-4">
          {visibleChecklists.map((chk) => {
            const items = chk.items || [];
            const doneCnt = items.filter((it) => it.is_completed).length;
            const pct = items.length > 0 ? Math.round((doneCnt / items.length) * 100) : 0;
            const linkedGoal = chk.goal_id ? goalMap.get(String(chk.goal_id)) : undefined;
            const displayedItems = focusMode ? items.filter((it) => !it.is_completed) : items;

            return (
              <div key={chk.id} className={`p-4 rounded-xl border space-y-3 ${cardClass}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold">{chk.title}</h3>
                      {linkedGoal ? (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-[#4E6E58]/10 text-[#4E6E58]">
                          Mål: {linkedGoal.title} ({linkedGoal.progress ?? 0}%)
                        </span>
                      ) : (
                        <span className={`px-2 py-0.5 rounded-full text-[11px] border ${darkMode ? 'border-[#3A352E]' : 'border-[#E2D8C3]'}`}>
                          {chk.area || 'Personlig utveckling'}
                        </span>
                      )}
                    </div>
                    <p className={`text-xs mt-1 ${mutedText}`}>
                      {doneCnt} av {items.length} punkter klara ({pct}%)
                      {chk.sync_goal_progress !== false && linkedGoal ? ' · Synkad med målframsteg' : ''}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleDeleteChecklist(chk.id)}
                    className="text-xs text-[#C57B57] hover:underline cursor-pointer"
                  >
                    Ta bort
                  </button>
                </div>

                <div className={`w-full h-1.5 rounded-full overflow-hidden ${darkMode ? 'bg-[#332E27]' : 'bg-[#ECE4D2]'}`}>
                  <div
                    className="h-full bg-[#4E6E58] transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {/* Punkter */}
                <ul className="space-y-1.5">
                  {displayedItems.map((it) => {
                    const isEditingThis = editingItemId === it.id;
                    return (
                      <li
                        key={it.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border ${
                          darkMode ? 'bg-[#191714] border-[#2E2923]' : 'bg-[#FCFBF8] border-[#EAE2D0]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={Boolean(it.is_completed)}
                            onChange={() => void handleToggleItem(chk.id, it)}
                            className="h-4 w-4 rounded accent-[#4E6E58] cursor-pointer shrink-0"
                          />
                          {isEditingThis ? (
                            <input
                              type="text"
                              value={editingItemText}
                              onChange={(e) => setEditingItemText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleSaveItemTitle(chk.id, it.id);
                                if (e.key === 'Escape') {
                                  setEditingItemId(null);
                                  setEditingItemText('');
                                }
                              }}
                              onBlur={() => void handleSaveItemTitle(chk.id, it.id)}
                              autoFocus
                              className={`flex-1 px-2 py-1 rounded text-sm border outline-none ${
                                darkMode ? 'bg-[#24201B] border-[#4A4339]' : 'bg-white border-[#CFC3A8]'
                              }`}
                            />
                          ) : (
                            <span
                              onClick={() => void handleToggleItem(chk.id, it)}
                              className={`text-sm truncate cursor-pointer ${
                                it.is_completed ? `line-through ${mutedText}` : ''
                              }`}
                            >
                              {it.title}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingItemId(it.id);
                              setEditingItemText(it.title);
                            }}
                            title="Redigera punkt"
                            className={`px-2 py-0.5 rounded text-xs cursor-pointer ${
                              darkMode ? 'hover:bg-[#2B2620]' : 'hover:bg-[#EFE8D8]'
                            }`}
                          >
                            Redigera
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteItem(chk.id, it.id)}
                            title="Ta bort punkt"
                            className="px-1.5 py-0.5 rounded text-xs text-[#C57B57] hover:bg-[#C57B57]/10 cursor-pointer"
                          >
                            ×
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {/* Lägg till ny punkt */}
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={itemDrafts[chk.id] || ''}
                    onChange={(e) => setItemDrafts((prev) => ({ ...prev, [chk.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddItem(chk.id);
                      }
                    }}
                    placeholder="Lägg till nytt checklista-steg..."
                    className={`flex-1 px-3 py-1.5 rounded-lg text-sm border outline-none ${
                      darkMode ? 'bg-[#181613] border-[#38332B]' : 'bg-[#FCFBF8] border-[#DDD2BA]'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddItem(chk.id)}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#4E6E58] text-white hover:bg-[#415C49] transition cursor-pointer"
                  >
                    + Lägg till
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {suggestedSteps.length > 0 && (
        <div className={`rounded-2xl border p-4 space-y-3 ${cardClass}`}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider">Föreslagna delsteg från FALK</p>
            <button
              type="button"
              onClick={() => setSuggestedSteps([])}
              className="text-xs opacity-70 hover:opacity-100 cursor-pointer"
            >
              Stäng
            </button>
          </div>
          <div className="space-y-1.5">
            {suggestedSteps.map((step, idx) => (
              <div key={`${idx}-${step}`} className="flex items-center justify-between gap-2 text-sm">
                <span>• {step}</span>
                <button
                  type="button"
                  onClick={() => {
                    if (!newTitle.trim()) {
                      setNewTitle(step.slice(0, 48));
                    }
                    setSuggestedSteps((prev) => prev.filter((_, i) => i !== idx));
                  }}
                  className="text-xs px-2.5 py-1 rounded-lg border hover:bg-black/5 cursor-pointer"
                >
                  Använd som titel
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}


interface ChecklistTabSectionProps {
  backendUrl: string;
  getAuthHeaders: () => Promise<Record<string, string>>;
  darkMode: boolean;
  onOpenChatWithPrompt?: (prompt: string) => void;
}

export function ChecklistTabSection({
  backendUrl,
  getAuthHeaders,
  darkMode,
  onOpenChatWithPrompt,
}: ChecklistTabSectionProps) {
  const [loadedGoals, setLoadedGoals] = useState<ChecklistGoalRef[]>([]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(`${backendUrl}/api/goals`, {
          method: 'GET',
          headers,
        });
        const data = await res.json();
        if (active && res.ok && Array.isArray(data.goals)) {
          setLoadedGoals(data.goals as ChecklistGoalRef[]);
        }
      } catch {
        // Ignorera nätverksfel vid bakgrundshämtning av mål
      }
    })();
    return () => {
      active = false;
    };
  }, [backendUrl, getAuthHeaders]);

  return (
    <ChecklistView
      backendUrl={backendUrl}
      getAuthHeaders={getAuthHeaders}
      goals={loadedGoals}
      darkMode={darkMode}
      onGoalProgressUpdated={(goalId: string, nextProg: number, nextStatus?: string) => {
        setLoadedGoals((prev) =>
          prev.map((g) =>
            String(g.id) === String(goalId)
              ? { ...g, progress: nextProg, status: nextStatus || (nextProg >= 100 ? 'completed' : 'active') }
              : g
          )
        );
      }}
      onOpenChatWithPrompt={onOpenChatWithPrompt}
    />

  );
}
