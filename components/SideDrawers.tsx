'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  MessageSquare,
  BookOpen,
  Compass,
  Plus,
  ArrowUpDown,
  Pin,
  MoreVertical,
  Trash2,
  FileText,
  Settings,
  LogIn,
  LogOut,
  Lock,
  Users,
  Lightbulb,
  Clock,
  ExternalLink,
} from 'lucide-react';

export type MainView = 'chat' | 'library' | 'dashboard' | 'checklists';

export interface DrawerConversation {
  id: string;
  title: string;
  is_pinned?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface DrawerInsight {
  id: string;
  type?: string;
  content: string;
  is_pinned?: boolean;
  reminder_at?: string | null;
  created_at?: string;
  session_id?: string | null;
  source_context?: string | null;
}

export interface DrawerReminder {
  id: string;
  content: string;
  frequency?: string | null;
  reminder_at?: string | null;
  remind_at?: string | null;
  deadline_at?: string | null;
  due_at?: string | null;
  is_active?: boolean;
  created_at?: string;
}

interface SideDrawersProps {
  isLeftOpen: boolean;
  onCloseLeft: () => void;
  isRightOpen: boolean;
  onCloseRight: () => void;
  activeView: MainView;
  onSelectView: (view: MainView) => void;
  isLoggedIn: boolean;
  isGuest: boolean;
  isPremium: boolean;
  isDarkMode?: boolean;
  conversations: DrawerConversation[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onTogglePinConversation: (id: string, nextPinned: boolean) => void;
  onDeleteConversation: (id: string) => void;
  onDeleteConversations?: (ids: string[]) => void;
  onExportSessionPdf: (id: string) => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  onOpenSettings: () => void;
  onOpenPaywall: (reason: string) => void;
  insights: DrawerInsight[];
  reminders: DrawerReminder[];
  onDeleteInsight: (id: string) => void;
  onDeleteReminder: (id: string) => void;
  onOpenCreateReminder: (initialContent?: string) => void;
  onJumpToSession?: (sessionId: string) => void;
  onSubmitSurveyResponse?: (payload: {
    reminderId: string;
    surveyTitle: string;
    surveyType: string;
    questions: string[];
    answers: string[];
  }) => Promise<void> | void;
}

interface ParsedSurveyQuestion {
  prompt: string;
  kind: 'text' | 'quick' | 'multi';
  options: string[];
  required: boolean;
}

interface ParsedSurveyReminder {
  isSurvey: boolean;
  isInvite: boolean;
  surveyType: string;
  surveyTitle: string;
  questions: string[];
  parsedQuestions: ParsedSurveyQuestion[];
  deadlineIso: string | null;
  rawBody: string;
}

function parseSurveyQuestionToken(rawToken: string): ParsedSurveyQuestion {
  let token = rawToken.trim();
  let required = false;
  if (token.startsWith('*')) {
    required = true;
    token = token.slice(1).trim();
  }
  const kindMatch = token.match(/^(.*?)\[(snabbval|flerval|fritext):([^\]]+)\]\s*$/i);
  if (kindMatch) {
    const prompt = (kindMatch[1] || '').trim() || 'Fråga';
    const rawKind = kindMatch[2].toLowerCase();
    const opts = kindMatch[3]
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
    if (rawKind === 'snabbval' && opts.length > 0) {
      return { prompt, kind: 'quick', options: opts, required };
    }
    if (rawKind === 'flerval' && opts.length > 0) {
      return { prompt, kind: 'multi', options: opts, required };
    }
    return { prompt, kind: 'text', options: [], required };
  }
  const lower = token.toLowerCase();
  if (lower.includes('snabbval') || lower.includes('1-5') || lower.includes('skala')) {
    return {
      prompt: token,
      kind: 'quick',
      options: ['1 – Låg', '2', '3 – Medel', '4', '5 – Hög'],
      required,
    };
  }
  return { prompt: token, kind: 'text', options: [], required };
}

function parseSurveyReminderContent(content?: string | null, rem?: DrawerReminder | null): ParsedSurveyReminder {
  const raw = String(content || '').trim();
  const match = raw.match(/^\[([^:\]]+):\s*([^\]]+)\]\s*(.*)$/);
  const explicitDeadline = rem?.deadline_at || rem?.due_at || null;
  if (!match) {
    return {
      isSurvey: false,
      isInvite: false,
      surveyType: '',
      surveyTitle: '',
      questions: [],
      parsedQuestions: [],
      deadlineIso: explicitDeadline,
      rawBody: raw,
    };
  }
  const surveyType = match[1].trim();
  const surveyTitle = match[2].trim();
  let body = (match[3] || '').trim();
  let deadlineIso: string | null = explicitDeadline;
  const deadlineMatch = body.match(/\{\{deadline:([^}]+)\}\}/i);
  if (deadlineMatch) {
    deadlineIso = deadlineMatch[1].trim() || deadlineIso;
    body = body.replace(deadlineMatch[0], '').trim();
  }
  const rawParts = body
    ? body
        .split('|')
        .map((q) => q.trim())
        .filter(Boolean)
    : [];
  const parsedQuestions =
    rawParts.length > 0
      ? rawParts.map(parseSurveyQuestionToken)
      : [parseSurveyQuestionToken('Dela dina tankar och svar:')];
  const questions = parsedQuestions.map((pq) => pq.prompt);
  const isInvite = /kallelse|möte|samtal/i.test(surveyType) || /kallelse/i.test(surveyTitle);
  return {
    isSurvey: true,
    isInvite,
    surveyType,
    surveyTitle,
    questions,
    parsedQuestions,
    deadlineIso,
    rawBody: body,
  };
}

function isDeadlinePassed(deadlineIso?: string | null): boolean {
  if (!deadlineIso) return false;
  const ts = new Date(deadlineIso).getTime();
  if (Number.isNaN(ts)) return false;
  return Date.now() > ts;
}


function formatSvDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('sv-SE', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatSvDateTime(dateStr?: string | null): string {
  if (!dateStr) return 'Ingen tid angiven';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleString('sv-SE', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatFrequency(freq?: string | null): string {
  switch ((freq || '').toLowerCase()) {
    case 'daily':
    case 'dagligen':
      return 'Dagligen';
    case 'weekly':
    case 'veckovis':
      return 'Veckovis';
    case 'monthly':
    case 'månadsvis':
      return 'Månadsvis';
    default:
      return 'Engångspåminnelse';
  }
}

export default function SideDrawers({
  isLeftOpen,
  onCloseLeft,
  isRightOpen,
  onCloseRight,
  activeView,
  onSelectView,
  isLoggedIn,
  isGuest,
  isPremium,
  isDarkMode = false,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onTogglePinConversation,
  onDeleteConversation,
  onDeleteConversations,
  onExportSessionPdf,
  onOpenAuth,
  onLogout,
  onOpenSettings,
  onOpenPaywall,
  insights,
  reminders,
  onDeleteInsight,
  onDeleteReminder,
  onOpenCreateReminder,
  onJumpToSession,
  onSubmitSurveyResponse,
}: SideDrawersProps) {
  const [sortNewestFirst, setSortNewestFirst] = useState(true);
  const [openMenuConvId, setOpenMenuConvId] = useState<string | null>(null);

  useEffect(() => {
    if (!openMenuConvId) return;
    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-session-menu]')) {
        setOpenMenuConvId(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [openMenuConvId]);
  const [isSelectingSessions, setIsSelectingSessions] = useState(false);
  const [selectedConvIds, setSelectedConvIds] = useState<string[]>([]);
  const [rightFilter, setRightFilter] = useState<'all' | 'insights' | 'reminders'>('all');
  const [activeSurveyReminder, setActiveSurveyReminder] = useState<DrawerReminder | null>(null);
  const [surveyAnswers, setSurveyAnswers] = useState<string[]>([]);
  const [savedSurveyAnswersById, setSavedSurveyAnswersById] = useState<Record<string, string[]>>({});
  const [surveySubmitting, setSurveySubmitting] = useState(false);
  const [surveySubmitStatus, setSurveySubmitStatus] = useState<string | null>(null);
  const [completedSurveyIds, setCompletedSurveyIds] = useState<string[]>([]);

  const [lastOpenedMap, setLastOpenedMap] = useState<Record<string, number>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem('falk_last_opened_sessions_v1');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const recordSessionOpened = (sessionId: string) => {
    if (!sessionId) return;
    const nowMs = Date.now();
    setLastOpenedMap((prev) => {
      const next = { ...prev, [sessionId]: nowMs };
      try {
        window.localStorage.setItem('falk_last_opened_sessions_v1', JSON.stringify(next));
      } catch {
        // Ignorera lagringsfel
      }
      return next;
    });
  };

  useEffect(() => {
    if (activeConversationId) {
      recordSessionOpened(activeConversationId);
    }
  }, [activeConversationId]);

  const sortedConversations = useMemo(() => {
    const copy = [...conversations];
    const getActiveTime = (c: DrawerConversation) => {
      const openedTs = lastOpenedMap[c.id] || 0;
      const updatedTs = new Date(c.updated_at || c.created_at || 0).getTime() || 0;
      return Math.max(openedTs, updatedTs);
    };
    copy.sort((a, b) => {
      const pinA = a.is_pinned ? 1 : 0;
      const pinB = b.is_pinned ? 1 : 0;
      if (pinA !== pinB) return pinB - pinA;

      const timeA = getActiveTime(a);
      const timeB = getActiveTime(b);
      if (timeA !== timeB) {
        return sortNewestFirst ? timeB - timeA : timeA - timeB;
      }
      return a.id.localeCompare(b.id);
    });
    return copy;
  }, [conversations, sortNewestFirst, lastOpenedMap]);

  const handleNavClick = (target: MainView) => {
    if (target === 'library' && !isPremium) {
      onCloseLeft();
      onOpenPaywall('Biblioteket med 15 guidade övningar kräver FALK Premium.');
      return;
    }
    if (target === 'dashboard' && !isPremium) {
      onCloseLeft();
      onOpenPaywall('Min utveckling och dina 4 kompasser kräver FALK Premium.');
      return;
    }
    onSelectView(target);
    onCloseLeft();
  };

  const drawerSurface = isDarkMode
    ? 'bg-[#1F241E] text-[#F5EFE6] border-[#3A4338]'
    : 'bg-[#E8DCC4] text-[#1E241D] border-[#C9BC9F]';

  const cardSurface = isDarkMode
    ? 'bg-[#2A3129] border-[#3E483C] text-[#F5EFE6]'
    : 'bg-[#FAF7F2] border-[#D8CCB4] text-[#1E241D]';

  const mutedText = isDarkMode ? 'text-[#B8C2B6]' : 'text-[#5A6358]';

  return (
    <>
      {/* VÄNSTER MENY (HAMBURGERMENY) */}
      {isLeftOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
            onClick={() => {
              setOpenMenuConvId(null);
              setIsSelectingSessions(false);
              setSelectedConvIds([]);
              onCloseLeft();
            }}
          />
          <aside
            aria-label="Huvudmeny"
            className={`relative z-10 flex h-full w-80 max-w-[85vw] flex-col border-r/80 transition-transform ${drawerSurface}`}
          >
            {/* Topp */}
            <div className="flex items-start justify-between border-b border-black/10 px-5 py-4">
              <div>
                <img src="/unnamed.png" alt="FALK" className="h-11 w-auto object-contain" />
                <span className={`mt-0.5 block text-xs italic ${mutedText}`}>
                  En kompass med perspektiv
                </span>
              </div>
              <button
                type="button"
                onClick={onCloseLeft}
                aria-label="Stäng meny"
                className="rounded-lg p-1.5 transition hover:bg-black/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Primär navigation (alfabetisk ordning) */}
            <nav className="space-y-1.5 border-b border-black/10 px-3 py-3">
              {[
                {
                  key: 'library',
                  label: 'Bibliotek',
                  isActive: activeView === 'library',
                  showLock: !isPremium,
                  icon: <BookOpen className="h-4 w-4" />,
                  onClick: () => handleNavClick('library'),
                },
                {
                  key: 'chat',
                  label: 'Chatt',
                  isActive: activeView === 'chat',
                  showLock: false,
                  icon: <MessageSquare className="h-4 w-4" />,
                  onClick: () => handleNavClick('chat'),
                },
                {
                  key: 'checklists',
                  label: 'Checklistor',
                  isActive: activeView === 'checklists',
                  showLock: !isPremium,
                  icon: (
                    <svg
                      className="h-4 w-4 shrink-0"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M9 11l3 3L22 4" />
                      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                    </svg>
                  ),
                  onClick: () => handleNavClick('checklists'),
                },
                {
                  key: 'dashboard',
                  label: 'Min utveckling',
                  isActive: activeView === 'dashboard',
                  showLock: !isPremium,
                  icon: <Compass className="h-4 w-4" />,
                  onClick: () => handleNavClick('dashboard'),
                },
                {
                  key: 'survey_builder',
                  label: 'Enkätverktyg',
                  isActive: typeof window !== "undefined" && window.location.pathname === "/enkatverktyg",
                  showLock: false,
                  icon: (
                    <svg
                      className="h-4 w-4 shrink-0"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
                      <rect x="9" y="3" width="6" height="4" rx="1" />
                      <path d="M9 12h6" />
                      <path d="M9 16h4" />
                    </svg>
                  ),
                  onClick: () => {
                    onCloseLeft();
                    window.location.href = "/enkatverktyg";
                  },
                },
                {
                  key: 'moderator',
                  label: 'Samtalsrum',
                  isActive: false,
                  showLock: isGuest || !isPremium,
                  icon: <Users className="h-4 w-4" />,
                  onClick: () => {
                    if (isGuest || !isPremium) {
                      onOpenPaywall('FALK Moderator (neutral samtalsledare för relationer och team) ingår i FALK Premium.');
                      return;
                    }
                    onCloseLeft();
                    window.location.href = '/moderator';
                  },
                },
              ]
                .sort((a, b) => a.label.localeCompare(b.label, 'sv', { sensitivity: 'base' }))
                .map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={item.onClick}
                    className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition ${
                      item.key === 'moderator'
                        ? 'py-2 opacity-85 hover:opacity-100 hover:bg-black/5'
                        : item.isActive
                          ? 'bg-[#4E5C4B] text-white'
                          : 'hover:bg-black/5'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      {item.icon}
                      <span>{item.label}</span>
                    </span>
                    {item.showLock && <Lock className="h-3.5 w-3.5 text-[#C57B57]" />}
                  </button>
                ))}
            </nav>

            {/* Mitten: Sessionshistorik */}
            <div className="flex min-h-0 flex-1 flex-col px-3 py-3">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className={`text-xs font-semibold uppercase tracking-wider ${mutedText}`}>
                  Sessioner ({sortedConversations.length})
                </span>
                <div className="flex items-center gap-1">
                  {sortedConversations.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuConvId(null);
                        setIsSelectingSessions((prev) => {
                          if (prev) setSelectedConvIds([]);
                          return !prev;
                        });
                      }}
                      title={isSelectingSessions ? 'Avsluta markering' : 'Markera flera eller radera alla sessioner'}
                      className={`rounded-lg px-2 py-1 text-xs font-medium transition ${
                        isSelectingSessions
                          ? 'bg-[#C57B57] text-white'
                          : 'hover:bg-black/10'
                      }`}
                    >
                      {isSelectingSessions ? 'Klar' : 'Välj'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSortNewestFirst((prev) => !prev)}
                    title={sortNewestFirst ? 'Sortering: Senaste först' : 'Sortering: Äldsta först'}
                    className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition hover:bg-black/10"
                  >
                    <ArrowUpDown className="h-3.5 w-3.5" />
                    <span>{sortNewestFirst ? 'Senaste' : 'Första'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onNewChat();
                      onCloseLeft();
                    }}
                    title="Ny session / Startsidan"
                    aria-label="Ny session"
                    className="rounded-lg bg-[#4E5C4B] p-1.5 text-white transition hover:opacity-90"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {isSelectingSessions && sortedConversations.length > 0 && (
                <div className={`mb-2 flex flex-wrap items-center justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-xs ${cardSurface}`}>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedConvIds.length === sortedConversations.length) {
                        setSelectedConvIds([]);
                      } else {
                        setSelectedConvIds(sortedConversations.map((c) => c.id));
                      }
                    }}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {selectedConvIds.length === sortedConversations.length
                      ? 'Avmarkera alla'
                      : 'Markera alla'}
                  </button>
                  <div className="flex items-center gap-1.5">
                    {selectedConvIds.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (
                            !window.confirm(
                              `Vill du radera ${selectedConvIds.length} markerade sessioner permanent?`
                            )
                          ) {
                            return;
                          }
                          const idsToRemove = [...selectedConvIds];
                          setSelectedConvIds([]);
                          setIsSelectingSessions(false);
                          if (onDeleteConversations) {
                            await onDeleteConversations(idsToRemove);
                          } else {
                            for (const id of idsToRemove) {
                              await onDeleteConversation(id);
                            }
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-red-700"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Radera ({selectedConvIds.length})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        if (
                          !window.confirm(
                            `Vill du radera alla ${sortedConversations.length} sessioner permanent? Dina insikter, mål och din kompass påverkas inte.`
                          )
                        ) {
                          return;
                        }
                        const allIds = sortedConversations.map((c) => c.id);
                        setSelectedConvIds([]);
                        setIsSelectingSessions(false);
                        if (onDeleteConversations) {
                          await onDeleteConversations(allIds);
                        } else {
                          for (const id of allIds) {
                            await onDeleteConversation(id);
                          }
                        }
                      }}
                      className="rounded-lg border border-red-600/40 px-2 py-1 text-[11px] font-medium text-red-600 transition hover:bg-red-500/10"
                    >
                      Radera alla
                    </button>
                  </div>
                </div>
              )}

              <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
                {sortedConversations.length === 0 ? (
                  <p className={`rounded-xl border border-dashed border-black/15 p-3 text-xs ${mutedText}`}>
                    Inga sparade sessioner ännu. Starta ett samtal för att bygga din historik.
                  </p>
                ) : (
                  sortedConversations.map((conv) => {
                    const isSelected = conv.id === activeConversationId && activeView === 'chat';
                    const isMenuOpen = openMenuConvId === conv.id;

                    return (
                      <div
                        key={conv.id}
                        data-session-menu
                        className={`relative rounded-xl border transition ${
                          isSelected
                            ? 'border-[#4E5C4B] bg-[#A8BFA1]/35'
                            : `${cardSurface} hover:border-[#C57B57]/60`
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5 px-3 py-2">
                          {isSelectingSessions && (
                            <input
                              type="checkbox"
                              aria-label={`Markera session ${conv.title || 'Kompasssamtal'}`}
                              checked={selectedConvIds.includes(conv.id)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setSelectedConvIds((prev) =>
                                  checked
                                    ? Array.from(new Set([...prev, conv.id]))
                                    : prev.filter((item) => item !== conv.id)
                                );
                              }}
                              className="h-4 w-4 shrink-0 cursor-pointer accent-[#4E5C4B]"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (isSelectingSessions) {
                                setSelectedConvIds((prev) =>
                                  prev.includes(conv.id)
                                    ? prev.filter((item) => item !== conv.id)
                                    : [...prev, conv.id]
                                );
                                return;
                              }
                              setOpenMenuConvId(null);
                              recordSessionOpened(conv.id);
                              onSelectConversation(conv.id);
                              onCloseLeft();
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1.5">
                              {conv.is_pinned && (
                                <Pin className="h-3 w-3 shrink-0 text-[#C57B57]" />
                              )}
                              <span className="truncate text-xs font-semibold">
                                {conv.title || 'Kompasssamtal'}
                              </span>
                            </div>
                            <span className={`mt-0.5 block text-[11px] ${mutedText}`}>
                              {formatSvDate(conv.updated_at || conv.created_at)}
                            </span>
                          </button>

                          <button
                            type="button"
                            aria-label="Sessionsalternativ"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuConvId(isMenuOpen ? null : conv.id);
                            }}
                            className="rounded-lg p-1.5 transition hover:bg-black/10"
                          >
                            <MoreVertical className="h-4 w-4" />
                          </button>
                        </div>

                        {isMenuOpen && (
                          <div
                            className={`absolute right-2 top-11 z-20 w-44 rounded-xl border/80 p-1 ${cardSurface}`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuConvId(null);
                                onTogglePinConversation(conv.id, !conv.is_pinned);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-black/5"
                            >
                              <Pin className="h-3.5 w-3.5 text-[#C57B57]" />
                              <span>{conv.is_pinned ? 'Lossa nål' : 'Nåla överst'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuConvId(null);
                                onExportSessionPdf(conv.id);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-black/5"
                            >
                              <FileText className="h-3.5 w-3.5 text-[#4E5C4B]" />
                              <span>Dela / Spara PDF</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuConvId(null);
                                onDeleteConversation(conv.id);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-red-600 transition hover:bg-red-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Radera session</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Botten: Badge, Auth & Kugghjul */}
            <div className="space-y-2.5 border-t border-black/10 px-4 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold tracking-wider text-white/95 ${
                    isPremium ? 'bg-[#4E5C4B]' : 'bg-[#C57B57]'
                  }`}
                >
                  {isPremium ? 'PREMIUM' : 'GÄST'}
                </span>

                {isLoggedIn ? (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseLeft();
                      onLogout();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition hover:bg-black/10"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Logga ut
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseLeft();
                      onOpenAuth();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#4E5C4B] px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    Logga in
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  onCloseLeft();
                  onOpenSettings();
                }}
                className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs font-medium transition hover:border-[#4E5C4B] ${cardSurface}`}
              >
                <Settings className="h-4 w-4 text-[#4E5C4B]" />
                <span>Inställningar &amp; Integritet</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* HÖGER MENY (GLÖDLAMPA: INSIKTER & PÅMINNELSER) */}
      {isRightOpen && isPremium && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
            onClick={onCloseRight}
          />
          <aside
            aria-label="Insikter och påminnelser"
            className={`relative z-10 flex h-full w-96 max-w-[90vw] flex-col border-l/80 transition-transform ${drawerSurface}`}
          >
            {/* Topp */}
            <div className="flex items-center justify-between border-b border-black/10 px-5 py-4">
              <div className="flex items-center gap-2">
                <Lightbulb className="h-5 w-5 text-[#C57B57]" />
                <h2 className="text-base font-bold">Insikter &amp; Påminnelser</h2>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpenCreateReminder()}
                  title="Skapa ny påminnelse"
                  aria-label="Skapa ny påminnelse"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#4E5C4B] px-2.5 py-1.5 text-xs font-medium text-white transition hover:opacity-90"
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>+ Påminnelse</span>
                </button>
                <button
                  type="button"
                  onClick={onCloseRight}
                  aria-label="Stäng insiktsmeny"
                  className="rounded-lg p-1.5 transition hover:bg-black/10"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Filter */}
            <div className="grid grid-cols-3 gap-1.5 border-b border-black/10 px-4 py-2.5">
              <button
                type="button"
                onClick={() => setRightFilter('all')}
                className={`rounded-lg py-1.5 text-xs font-medium transition ${
                  rightFilter === 'all'
                    ? 'bg-[#4E5C4B] text-white'
                    : 'hover:bg-black/5'
                }`}
              >
                Visa båda ({insights.length + reminders.length})
              </button>
              <button
                type="button"
                onClick={() => setRightFilter('insights')}
                className={`rounded-lg py-1.5 text-xs font-medium transition ${
                  rightFilter === 'insights'
                    ? 'bg-[#4E5C4B] text-white'
                    : 'hover:bg-black/5'
                }`}
              >
                Insikter ({insights.length})
              </button>
              <button
                type="button"
                onClick={() => setRightFilter('reminders')}
                className={`rounded-lg py-1.5 text-xs font-medium transition ${
                  rightFilter === 'reminders'
                    ? 'bg-[#4E5C4B] text-white'
                    : 'hover:bg-black/5'
                }`}
              >
                Påminnelser ({reminders.length})
              </button>
            </div>

            {/* Lista */}
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {(rightFilter === 'all' || rightFilter === 'insights') &&
                insights.map((item) => (
                  <div
                    key={`insight-${item.id}`}
                    className={`rounded-2xl border/80 p-3.5 ${cardSurface}`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#A8BFA1]/30 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#2F3B2D]">
                        <Lightbulb className="h-3 w-3" />
                        Insikt
                      </span>
                      <div className="flex items-center gap-1">
                        {item.session_id && onJumpToSession && (
                          <button
                            type="button"
                            onClick={() => {
                              onJumpToSession(item.session_id!);
                              onCloseRight();
                            }}
                            title="Gå till ursprungssamtal"
                            className="rounded-lg p-1 text-[#4E5C4B] transition hover:bg-black/10"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenCreateReminder(item.content)}
                          title="Skapa påminnelse av insikt"
                          aria-label="Skapa påminnelse av insikt"
                          className="rounded-lg p-1 text-[#4E5C4B] transition hover:bg-black/10"
                        >
                          <Clock className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteInsight(item.id)}
                          title="Radera insikt"
                          aria-label="Radera insikt"
                          className="rounded-lg p-1 text-red-600 transition hover:bg-red-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="text-sm leading-relaxed">{item.content}</p>


                    {item.created_at && (
                      <span className={`mt-2 block text-[11px] ${mutedText}`}>
                        Sparad {formatSvDate(item.created_at)}
                      </span>
                    )}
                  </div>
                ))}

              {(rightFilter === 'all' || rightFilter === 'reminders') &&
                reminders.map((rem) => {
                  const parsed = parseSurveyReminderContent(rem.content, rem);
                  const isSubmitted = completedSurveyIds.includes(rem.id);
                  const deadlineExpired = isDeadlinePassed(parsed.deadlineIso);
                  const openSurveyModal = () => {
                    if (!parsed.isSurvey) return;
                    setActiveSurveyReminder(rem);
                    const prior = savedSurveyAnswersById[rem.id];
                    if (prior && prior.length === parsed.questions.length) {
                      setSurveyAnswers([...prior]);
                    } else {
                      setSurveyAnswers(parsed.questions.map(() => ''));
                    }
                    setSurveySubmitStatus(
                      deadlineExpired
                        ? 'Svarstiden har löpt ut – svaren är låsta.'
                        : isSubmitted
                          ? 'Redan inskickad – du kan redigera dina svar fram till svarstiden.'
                          : null
                    );
                  };
                  return (
                    <div
                      key={`reminder-${rem.id}`}
                      onClick={parsed.isSurvey ? openSurveyModal : undefined}
                      role={parsed.isSurvey ? 'button' : undefined}
                      tabIndex={parsed.isSurvey ? 0 : undefined}
                      onKeyDown={
                        parsed.isSurvey
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openSurveyModal();
                              }
                            }
                          : undefined
                      }
                      className={`rounded-2xl border/80 p-3.5 transition ${cardSurface} ${
                        parsed.isSurvey
                          ? 'cursor-pointer hover:border-[#3E5C3A]/50 hover:ring-1 hover:ring-[#3E5C3A]/20'
                          : ''
                      }`}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-md bg-[#C57B57]/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#9A5332]">
                            <Clock className="h-3 w-3" />
                            {formatFrequency(rem.frequency)}
                          </span>
                          {parsed.isSurvey && (
                            <span className="inline-flex items-center rounded-md bg-[#3E5C3A]/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#2F3B2D]">
                              {parsed.surveyType}
                            </span>
                          )}
                          {isSubmitted && (
                            <span className="inline-flex items-center rounded-md bg-emerald-700/10 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                              Inskickad · Stängd (redigerbar)
                            </span>
                          )}
                          {deadlineExpired && (
                            <span className="inline-flex items-center rounded-md bg-red-700/10 px-2 py-0.5 text-[10px] font-medium text-red-800">
                              Svarstid utgången
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteReminder(rem.id);
                          }}
                          title="Radera påminnelse"
                          aria-label="Radera påminnelse"
                          className="rounded-lg p-1 text-red-600 transition hover:bg-red-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {parsed.isSurvey ? (
                        <div>
                          <p className="text-sm font-bold leading-snug">
                            {parsed.surveyTitle}
                          </p>
                          <p className={`mt-1 line-clamp-2 text-xs leading-relaxed ${mutedText}`}>
                            {parsed.questions.join(' • ')}
                          </p>
                          <span className="mt-2 inline-block text-[11px] font-semibold text-[#3E5C3A] underline">
                            {deadlineExpired
                              ? 'Visa svar (svarstiden har löpt ut)'
                              : isSubmitted
                                ? parsed.isInvite
                                  ? 'Kallelsen är bekräftad – tryck för att ändra svar före svarstid'
                                  : 'Enkäten är inskickad – tryck för att redigera svar före svarstid'
                                : parsed.isInvite
                                  ? 'Tryck för att öppna och svara på kallelsen'
                                  : 'Tryck för att öppna och besvara enkäten'}
                          </span>
                          {parsed.deadlineIso && (
                            <span className={`mt-1 block text-[11px] ${mutedText}`}>
                              Svarstid senast: {formatSvDateTime(parsed.deadlineIso)}
                            </span>
                          )}
                        </div>
                      ) : (
                        <p className="text-sm leading-relaxed">{rem.content}</p>
                      )}

                      <span className={`mt-2 block text-[11px] font-medium ${mutedText}`}>
                        Tidpunkt: {formatSvDateTime(rem.reminder_at || rem.remind_at)}
                      </span>
                    </div>
                  );
                })}

              {((rightFilter === 'all' && insights.length === 0 && reminders.length === 0) ||
                (rightFilter === 'insights' && insights.length === 0) ||
                (rightFilter === 'reminders' && reminders.length === 0)) && (
                <div className={`rounded-2xl border border-dashed border-black/15 p-5 text-center text-xs leading-relaxed ${mutedText}`}>
                  Inga poster att visa här ännu. Använd nål- eller klockikonen under Falks svar för att spara insikter och påminnelser.
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {activeSurveyReminder && (() => {
        const parsedModal = parseSurveyReminderContent(activeSurveyReminder.content, activeSurveyReminder);
        const lockedByDeadline = isDeadlinePassed(parsedModal.deadlineIso);
        const alreadySubmitted = completedSurveyIds.includes(activeSurveyReminder.id);

        const handleSurveySubmit = async (e: React.FormEvent) => {
          e.preventDefault();
          if (lockedByDeadline) {
            setSurveySubmitStatus('Svarstiden har löpt ut och nya ändringar kan inte skickas in.');
            return;
          }
          const trimmedAnswers = surveyAnswers.map((a) => a.trim());
          for (let i = 0; i < parsedModal.parsedQuestions.length; i++) {
            if (parsedModal.parsedQuestions[i].required && !trimmedAnswers[i]) {
              setSurveySubmitStatus(`Fråga ${i + 1} är obligatorisk och behöver besvaras.`);
              return;
            }
          }
          if (!trimmedAnswers.some(Boolean)) {
            setSurveySubmitStatus('Fyll i minst ett svar innan du skickar in.');
            return;
          }
          setSurveySubmitting(true);
          setSurveySubmitStatus(null);
          try {
            if (onSubmitSurveyResponse) {
              await onSubmitSurveyResponse({
                reminderId: activeSurveyReminder.id,
                surveyTitle: parsedModal.surveyTitle || 'Enkät',
                surveyType: parsedModal.surveyType || 'Enkät',
                questions: parsedModal.questions,
                answers: trimmedAnswers,
              });
            }
            setSavedSurveyAnswersById((prev) => ({
              ...prev,
              [activeSurveyReminder.id]: trimmedAnswers,
            }));
            setCompletedSurveyIds((prev) =>
              prev.includes(activeSurveyReminder.id) ? prev : [...prev, activeSurveyReminder.id]
            );
            setActiveSurveyReminder(null);
          } catch (err: any) {
            setSurveySubmitStatus(err?.message || 'Kunde inte skicka in svaren.');
          } finally {
            setSurveySubmitting(false);
          }
        };

        return (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
            onClick={() => setActiveSurveyReminder(null)}
          >
            <div
              className={`max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-2xl border/80 p-5 ${cardSurface}`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3 flex items-start justify-between gap-3 border-b border-black/10 pb-3">
                <div>
                  <span className="inline-block rounded-full bg-[#3E5C3A]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#2F3B2D]">
                    {parsedModal.surveyType || 'Enkät'}
                  </span>
                  <h3 className="mt-1.5 text-base font-bold leading-snug">
                    {parsedModal.surveyTitle || 'Enkät'}
                  </h3>
                  {parsedModal.deadlineIso && (
                    <p className={`mt-1 text-[11px] ${mutedText}`}>
                      Svarstid senast: {formatSvDateTime(parsedModal.deadlineIso)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSurveyReminder(null)}
                  aria-label="Stäng enkät"
                  className="rounded-lg p-1.5 transition hover:bg-black/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSurveySubmit} className="space-y-3.5">
                {parsedModal.parsedQuestions.map((pq, idx) => {
                  const currentVal = surveyAnswers[idx] ?? '';
                  const selectedMulti = currentVal
                    ? currentVal
                        .split('; ')
                        .map((s) => s.trim())
                        .filter(Boolean)
                    : [];
                  return (
                    <div key={`survey-q-${idx}`} className="space-y-1.5">
                      <label
                        htmlFor={`survey-answer-${idx}`}
                        className="block text-xs font-bold leading-relaxed"
                      >
                        {idx + 1}. {pq.prompt}
                        {pq.required ? ' *' : ''}
                      </label>

                      {pq.kind === 'quick' && pq.options.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {pq.options.map((opt) => {
                            const activeOpt = currentVal === opt;
                            return (
                              <button
                                key={opt}
                                type="button"
                                disabled={lockedByDeadline}
                                onClick={() => {
                                  const next = [...surveyAnswers];
                                  next[idx] = opt;
                                  setSurveyAnswers(next);
                                }}
                                className={`rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition ${
                                  activeOpt
                                    ? 'border-[#3E5C3A] bg-[#3E5C3A] text-white'
                                    : 'border-black/15 bg-white/70 text-[#1C211B] hover:bg-black/5'
                                } disabled:opacity-60`}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {pq.kind === 'multi' && pq.options.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {pq.options.map((opt) => {
                            const isPicked = selectedMulti.includes(opt);
                            return (
                              <button
                                key={opt}
                                type="button"
                                disabled={lockedByDeadline}
                                onClick={() => {
                                  const nextSet = isPicked
                                    ? selectedMulti.filter((item) => item !== opt)
                                    : [...selectedMulti, opt];
                                  const next = [...surveyAnswers];
                                  next[idx] = nextSet.join('; ');
                                  setSurveyAnswers(next);
                                }}
                                className={`rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition ${
                                  isPicked
                                    ? 'border-[#3E5C3A] bg-[#3E5C3A] text-white'
                                    : 'border-black/15 bg-white/70 text-[#1C211B] hover:bg-black/5'
                                } disabled:opacity-60`}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <textarea
                        id={`survey-answer-${idx}`}
                        rows={2}
                        disabled={lockedByDeadline}
                        value={currentVal}
                        onChange={(e) => {
                          const next = [...surveyAnswers];
                          next[idx] = e.target.value;
                          setSurveyAnswers(next);
                        }}
                        placeholder={
                          pq.kind === 'quick' || pq.kind === 'multi'
                            ? 'Valfritt fritexttillägg eller val ovan...'
                            : 'Skriv ditt svar här...'
                        }
                        className={`w-full rounded-xl border px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#3E5C3A]/40 disabled:opacity-60 ${cardSurface}`}
                      />
                    </div>
                  );
                })}

                {surveySubmitStatus && (
                  <p className="rounded-xl bg-[#3E5C3A]/10 px-3 py-2 text-xs font-semibold text-[#2F3B2D]">
                    {surveySubmitStatus}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveSurveyReminder(null)}
                    className="rounded-xl border border-black/15 px-3.5 py-2 text-xs font-semibold transition hover:bg-black/5"
                  >
                    Stäng
                  </button>
                  {!lockedByDeadline && (
                    <button
                      type="button"
                      disabled={surveySubmitting}
                      onClick={() => {
                        if (!activeSurveyReminder) return;
                        setSavedSurveyAnswersById((prev) => ({
                          ...prev,
                          [activeSurveyReminder.id]: [...surveyAnswers],
                        }));
                        setSurveySubmitStatus("Utkast sparat – du kan fortsätta senare.");
                      }}
                      className="rounded-xl border border-[#3E5C3A]/35 bg-white/80 px-3.5 py-2 text-xs font-semibold text-[#2F3B2D] transition hover:bg-[#3E5C3A]/10 disabled:opacity-60"
                    >
                      Spara och fortsätt
                    </button>
                  )}
                  {!lockedByDeadline && (
                    <button
                      type="submit"
                      disabled={surveySubmitting}
                      className="rounded-xl bg-[#3E5C3A] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#334d30] disabled:opacity-60"
                    >
                      {surveySubmitting
                        ? 'Skickar in...'
                        : alreadySubmitted
                          ? 'Spara ändrat svar'
                          : parsedModal.isInvite
                            ? 'Skicka svar på kallelse'
                            : 'Skicka in enkät'}
                    </button>
                  )}
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </>
  );
}
