'use client';

import { useCallback, useEffect, useState } from 'react';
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

const BACKEND_BASE = (
  process.env.NEXT_PUBLIC_BACKEND_URL || 'https://falk-backend-2026.onrender.com'
).replace(/\/+$/, '');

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

  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackRating, setFeedbackRating] = useState<'up' | 'down'>('up');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [feedbackStatus, setFeedbackStatus] = useState<string | null>(null);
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

  async function handleSendFeedback(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = feedbackText.trim();
    if (!trimmed || !userId || !accessToken) return;

    setSubmittingFeedback(true);
    setFeedbackStatus(null);
    try {
      const { error } = await supabase.from('message_feedback').insert({
        user_id: userId,
        message_id: 'leadership-freeform',
        rating: feedbackRating,
        feedback_text: trimmed,
      });

      if (error) {
        setFeedbackStatus(`Kunde inte spara feedback: ${error.message}`);
      } else {
        setFeedbackText('');
        setFeedbackStatus('Feedback sparad och synlig i Wayjs ledningsvy.');
        await loadLeadershipData(accessToken, days);
      }
    } catch {
      setFeedbackStatus('Ett fel uppstod vid sparande av feedback.');
    } finally {
      setSubmittingFeedback(false);
    }
  }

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
          <div className="rounded-xl border border-[#1F241D]/15 bg-white/65 p-5 space-y-4">
            <h2 className="text-base font-semibold">Skicka feedback med egna ord</h2>
            <p className="text-xs opacity-75">
              Din fritext sparas i message_feedback och blir synlig för dig och Wayjs ledning.
            </p>
            <form onSubmit={handleSendFeedback} className="space-y-3">
              <div className="flex items-center gap-3 text-xs">
                <label className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="rating"
                    checked={feedbackRating === 'up'}
                    onChange={() => setFeedbackRating('up')}
                  />
                  Positiv (up)
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="rating"
                    checked={feedbackRating === 'down'}
                    onChange={() => setFeedbackRating('down')}
                  />
                  Förbättring / negativ (down)
                </label>
              </div>
              <textarea
                rows={4}
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="Skriv med egna ord hur FALK hjälper eller var det kan bli bättre..."
                className="w-full rounded-lg border border-[#1F241D]/25 bg-white/85 p-3 text-sm"
              />
              <button
                type="submit"
                disabled={submittingFeedback || !feedbackText.trim()}
                className="rounded-lg bg-[#1F241D] text-[#E8DCC4] px-4 py-2 text-sm disabled:opacity-40"
              >
                {submittingFeedback ? 'Skickar...' : 'Skicka fritextfeedback'}
              </button>
              {feedbackStatus && <p className="text-xs opacity-85">{feedbackStatus}</p>}
            </form>
          </div>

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
                          Betyg: {item.rating === 'up' ? 'Positiv (upp)' : item.rating === 'down' ? 'Förbättring / negativ (down)' : item.rating || 'ej angivet'}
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
                        <div className="mt-2 pt-2 border-t border-[#1F241D]/15 text-[11px] space-y-1 opacity-85">
                          {item.id && <p>Ticket-ID: {item.id}</p>}
                          {item.message_id && <p>Meddelande-ID: {item.message_id}</p>}
                          {item.session_id && <p>Samtal / Session: {item.session_id}</p>}
                          {item.context_mode && <p>Kontextläge: {item.context_mode}</p>}
                          {item.message_excerpt && (
                            <p className="whitespace-pre-wrap">Utdrag: {item.message_excerpt}</p>
                          )}
                          {!item.id && !item.message_id && !item.session_id && !item.message_excerpt && (
                            <p>Ingen ytterligare teknisk kontext lagrad på denna post.</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
