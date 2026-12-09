"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  ANONYMITY_THRESHOLD,
  DEFAULT_CONSENT_TEXT,
  getSurveyById,
  submitSurveyResponse,
  type SurveyRecord,
} from "@/lib/surveyStore";

function RespondentSurveyContent() {
  const params = useParams<{ id: string }>();
  const surveyId = typeof params?.id === "string" ? params.id : "";

  const [loading, setLoading] = useState(true);
  const [survey, setSurvey] = useState<SurveyRecord | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [respondentContact, setRespondentContact] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getSurveyById(surveyId)
      .then((found) => {
        if (!active) return;
        setSurvey(found);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [surveyId]);

  const toggleMulti = (qId: string, option: string) => {
    setAnswers((prev) => {
      const current = Array.isArray(prev[qId]) ? (prev[qId] as string[]) : [];
      const exists = current.includes(option);
      const next = exists ? current.filter((x) => x !== option) : [...current, option];
      return { ...prev, [qId]: next };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!survey) return;

    if (survey.status !== "active") {
      setErrorMsg("Den här enkäten är inte aktiv för svar just nu.");
      return;
    }

    for (const q of survey.questions) {
      if (!q.required) continue;
      const val = answers[q.id];
      const empty =
        val === undefined ||
        (typeof val === "string" && val.trim().length === 0) ||
        (Array.isArray(val) && val.length === 0);
      if (empty) {
        setErrorMsg(`Besvara den obligatoriska frågan: "${q.prompt}"`);
        return;
      }
    }

    const res = await submitSurveyResponse({
      surveyId: survey.id,
      anonymityMode: survey.anonymityMode,
      consentAccepted,
      respondentContact,
      answers,
    });

    if (!res.ok) {
      setErrorMsg(res.error || "Kunde inte skicka in svaret.");
      return;
    }

    setSubmitted(true);
  };

  return (
    <div className="min-h-screen bg-[#E8DCC4] text-[#1C211B] px-4 py-10">
      <div className="max-w-2xl mx-auto rounded-2xl bg-[#F7F2E8] border border-[#4E5C4B]/20 p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between gap-3 border-b border-[#4E5C4B]/15 pb-4">
          <div>
            <span className="text-lg font-bold tracking-[0.18em] text-[#1C211B]">FALK</span>
            <span className="ml-2.5 text-xs px-2.5 py-0.5 rounded-full bg-[#4E5C4B] text-white font-medium">
              Enkätsvar
            </span>
          </div>
          <a
            href="/b2b#matningar"
            className="text-xs underline text-[#4E5C4B] hover:text-[#1C211B]"
          >
            B2B Mätningar &amp; Enkäter
          </a>
        </div>

        {loading ? (
          <p className="text-sm text-[#4E5C4B]">Hämtar enkät...</p>
        ) : !survey ? (
          <div className="space-y-3">
            <h1 className="text-xl font-semibold">Enkäten hittades inte</h1>
            <p className="text-sm text-[#4E5C4B]">
              Kontrollera att svarslänken är komplett eller skapa en ny enkät i enkätverktyget.
            </p>
            <a
              href="/enkatverktyg"
              className="inline-block px-4 py-2 rounded-xl bg-[#4E5C4B] text-white text-xs font-medium"
            >
              Öppna enkätverktyget
            </a>
          </div>
        ) : submitted ? (
          <div className="space-y-4">
            <h1 className="text-xl font-semibold text-[#1C211B]">Tack – ditt svar är registrerat</h1>
            <p className="text-sm text-[#4E5C4B] leading-relaxed">
              {survey.anonymityMode === "anonymous_group"
                ? `Ditt svar på "${survey.title}" hanteras anonymt. Aggregerade gruppresultat visas först när minst ${survey.minGroupSize || ANONYMITY_THRESHOLD} respondenter har svarat.`
                : `Ditt svar på "${survey.title}" har sparats enligt lämnat samtycke.`}
            </p>
            <button
              type="button"
              onClick={() => {
                setSubmitted(false);
                setAnswers({});
                setRespondentContact("");
              }}
              className="px-4 py-2 rounded-xl border border-[#4E5C4B]/30 bg-white text-xs font-medium text-[#1C211B]"
            >
              Skicka ytterligare ett svar
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#4E5C4B]">
                {survey.anonymityMode === "anonymous_group"
                  ? `Grupp-anonym mätning · Tröskel k ≥ ${survey.minGroupSize || ANONYMITY_THRESHOLD}`
                  : "Identifierad mätning med samtycke"}
              </p>
              <h1 className="text-2xl font-semibold text-[#1C211B] mt-1">{survey.title}</h1>
              {survey.status !== "active" && (
                <p className="mt-2 text-xs px-3 py-2 rounded-xl bg-[#E8DCC4] text-[#1C211B]">
                  Status: <strong>{survey.status}</strong>. Publicera enkäten i enkätverktyget för att öppna svarsinsamlingen.
                </p>
              )}
            </div>

            <div className="rounded-xl bg-white/80 border border-[#4E5C4B]/15 p-4 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-[#4E5C4B]">
                Anonymitet, samtycke &amp; GDPR
              </div>
              <p className="text-xs text-[#4E5C4B] leading-relaxed">
                {survey.consentText || DEFAULT_CONSENT_TEXT}
              </p>
              <label className="flex items-start gap-2.5 text-xs font-medium text-[#1C211B] pt-1">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Jag har tagit del av informationen och samtycker till att mitt svar registreras enligt ovan.
                </span>
              </label>
            </div>

            {survey.anonymityMode === "identified_with_consent" && (
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[#1C211B]">
                  Kontaktuppgift (frivillig/samtyckt e-post eller namn)
                </label>
                <input
                  type="text"
                  value={respondentContact}
                  onChange={(e) => setRespondentContact(e.target.value)}
                  placeholder="namn@organisation.se"
                  className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3.5 py-2 text-xs"
                />
              </div>
            )}

            <div className="space-y-5">
              {survey.questions.map((q, idx) => {
                const val = answers[q.id];
                return (
                  <div
                    key={q.id}
                    className="rounded-xl bg-white/90 border border-[#4E5C4B]/15 p-4 space-y-3"
                  >
                    <div className="text-sm font-medium text-[#1C211B]">
                      {idx + 1}. {q.prompt}
                      {q.required && <span className="text-[#A34224] ml-1">*</span>}
                    </div>

                    {q.kind === "single_choice" && (
                      <div className="space-y-1.5">
                        {(q.options || ["Alternativ 1", "Alternativ 2"]).map((opt) => (
                          <label key={opt} className="flex items-center gap-2 text-xs">
                            <input
                              type="radio"
                              name={q.id}
                              checked={val === opt}
                              onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                            />
                            <span>{opt}</span>
                          </label>
                        ))}
                      </div>
                    )}

                    {q.kind === "multiple_choice" && (
                      <div className="space-y-1.5">
                        {(q.options || ["Alternativ A", "Alternativ B"]).map((opt) => {
                          const list = Array.isArray(val) ? val : [];
                          return (
                            <label key={opt} className="flex items-center gap-2 text-xs">
                              <input
                                type="checkbox"
                                checked={list.includes(opt)}
                                onChange={() => toggleMulti(q.id, opt)}
                              />
                              <span>{opt}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    {q.kind === "scale" && (
                      <div className="flex flex-wrap items-center gap-2">
                        {Array.from(
                          {
                            length:
                              Math.max(1, (q.scaleMax ?? 10) - (q.scaleMin ?? 0) + 1),
                          },
                          (_, i) => (q.scaleMin ?? 0) + i
                        ).map((num) => {
                          const strNum = String(num);
                          const active = val === strNum;
                          return (
                            <button
                              type="button"
                              key={strNum}
                              onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: strNum }))}
                              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                                active
                                  ? "bg-[#4E5C4B] text-white border-[#4E5C4B]"
                                  : "bg-white text-[#1C211B] border-[#4E5C4B]/25 hover:bg-[#E8DCC4]/60"
                              }`}
                            >
                              {strNum}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {q.kind === "open_text" && q.textLength === "short" ? (
                      <input
                        type="text"
                        value={typeof val === "string" ? val : ""}
                        onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                        placeholder="Skriv ditt svar..."
                        className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3.5 py-2 text-xs"
                      />
                    ) : q.kind !== "single_choice" &&
                      q.kind !== "multiple_choice" &&
                      q.kind !== "scale" ? (
                      <textarea
                        rows={3}
                        value={typeof val === "string" ? val : ""}
                        onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                        placeholder="Skriv ditt svar här..."
                        className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3.5 py-2 text-xs"
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            {errorMsg && (
              <p className="text-xs text-[#A34224] bg-[#C57B57]/15 px-3.5 py-2.5 rounded-xl">
                {errorMsg}
              </p>
            )}

            <button
              type="submit"
              className="w-full py-3 px-4 rounded-xl bg-[#4E5C4B] text-white text-sm font-medium hover:bg-[#3F4B3C] transition"
            >
              Skicka in enkätsvar
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function RespondentSurveyPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#E8DCC4] text-[#1C211B] p-8">Laddar enkät...</div>}>
      <RespondentSurveyContent />
    </Suspense>
  );
}
