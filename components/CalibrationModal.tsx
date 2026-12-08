"use client";

import React, { useState, useEffect } from "react";
import { Compass, X, Check, ArrowRight, Sparkles } from "lucide-react";
import {
  COMPASS_FOUR,
  DEVELOPMENT_AREAS,
  B2B_COMPASS_FOUR,
  B2B_DEVELOPMENT_AREAS,
  UserTier,
  computeCompassFromAreas,
  computeB2bCompassFromAreas,
  CalibrationExploreData,
} from "../lib/types";
import { getAuthHeaders } from "../lib/supabase";

interface CalibrationModalProps {
  isOpen: boolean;
  initialView?: "wizard" | "overview";
  onClose: () => void;
  userTier: UserTier;
  backendUrl: string;
  darkMode: boolean;
  savedScores: Record<string, number> | null;
  onSaved: (scores: Record<string, number>) => void;
  onExploreWithFalk: (data: CalibrationExploreData) => void;
  segment?: "b2c" | "b2b";
}

const QUICK_LEVELS = [
  { value: 20, label: "Behöver omsorg" },
  { value: 40, label: "I rörelse" },
  { value: 60, label: "Stabil grund" },
  { value: 80, label: "Stark riktning" },
  { value: 100, label: "I full balans" },
];

export default function CalibrationModal({
  isOpen,
  initialView = "wizard",
  onClose,
  userTier,
  backendUrl,
  darkMode,
  savedScores,
  onSaved,
  onExploreWithFalk,
  segment = "b2c",
}: CalibrationModalProps) {
  const isB2b = segment === "b2b";
  const activeAreas = isB2b ? B2B_DEVELOPMENT_AREAS : DEVELOPMENT_AREAS;
  const activeCompasses = isB2b ? B2B_COMPASS_FOUR : COMPASS_FOUR;

  const [view, setView] = useState<"wizard" | "overview">(initialView);
  const [areaScores, setAreaScores] = useState<Record<string, number>>(() => {
    const base: Record<string, number> = {};
    activeAreas.forEach((a) => {
      base[a.name] = savedScores?.[a.name] ?? 60;
    });
    return base;
  });
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setView(initialView);
    setStatusMsg(null);
    const next: Record<string, number> = {};
    activeAreas.forEach((a) => {
      next[a.name] = typeof savedScores?.[a.name] === "number" ? savedScores[a.name] : 60;
    });
    setAreaScores(next);
  }, [isOpen, initialView, savedScores, isB2b]);

  if (!isOpen) return null;

  const computed: Record<string, number> = isB2b
    ? computeB2bCompassFromAreas(areaScores)
    : computeCompassFromAreas(areaScores);

  const handleSave = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const storageKey = isB2b ? "falk_latest_b2b_calibration" : "falk_latest_calibration";
      if (typeof window !== "undefined") {
        localStorage.setItem(storageKey, JSON.stringify(computed));
      }
      if (userTier !== "guest") {
        const headers = await getAuthHeaders();
        const endpoint = isB2b
          ? `${backendUrl}/api/calibration?segment=b2b`
          : `${backendUrl}/api/calibration`;
        const payload = isB2b
          ? { scores: computed, area_scores: areaScores, segment: "b2b" }
          : { scores: computed };
        const res = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          throw new Error("Kunde inte spara kalibreringen i databasen.");
        }
      }
      onSaved(computed);
      setView("overview");
      setStatusMsg(
        isB2b
          ? userTier === "guest"
            ? "B2B-kalibrering sparad för din session. Logga in med ditt företagskonto för att spara i organisationens underlag."
            : "Din B2B-kompasskalibrering är sparad i din arbetsprofil."
          : userTier === "guest"
          ? "Kalibrering sparad för din session. Logga in för att spara historik över tid."
          : "Din kompasskalibrering är sparad i din utvecklingsprofil."
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Ett fel uppstod vid sparning.");
    } finally {
      setSaving(false);
    }
  };

  const handleExplore = () => {
    onClose();
    onExploreWithFalk({
      compassScores: computed,
      areaScores: { ...areaScores },
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div
        className={`w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border/80 overflow-hidden ${
          darkMode
            ? "bg-[#22211E] text-[#F5EFE6] border-[#3A3832]"
            : "bg-[#F7F2E8] text-[#1C1C1C] border-[#D4C7AF]"
        }`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between px-6 py-4 border-b ${
            darkMode ? "border-[#3A3832] bg-[#1C1B18]" : "border-[#DFD4BE] bg-[#EFE6D5]"
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-[#4E5C4B] text-white flex items-center justify-center">
              <Compass className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight">
                {isB2b ? "Arbetskompass – B2B Kalibrering™" : "Kompasskalibrering™"}
              </h2>
              <p className="text-xs opacity-75">
                {isB2b
                  ? "4 arbetskompasser · 8 fokusområden · Riktning utan prestation"
                  : "4 kompasser · 8 utvecklingsområden · Nuläge utan prestation"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-lg p-0.5 bg-black/5 dark:bg-white/5 text-xs">
              <button
                type="button"
                onClick={() => setView("wizard")}
                className={`px-3 py-1.5 rounded-md font-medium transition ${
                  view === "wizard"
                    ? "bg-[#4E5C4B] text-white shadow-sm"
                    : "opacity-75 hover:opacity-100"
                }`}
              >
                Kalibrera (8 områden)
              </button>
              <button
                type="button"
                onClick={() => setView("overview")}
                className={`px-3 py-1.5 rounded-md font-medium transition ${
                  view === "overview"
                    ? "bg-[#4E5C4B] text-white shadow-sm"
                    : "opacity-75 hover:opacity-100"
                }`}
              >
                4 Kompasser
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Stäng kompasskalibrering"
              className="p-2 rounded-lg hover:bg-black/5 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {statusMsg && (
            <div className="rounded-xl px-4 py-3 text-xs font-medium bg-[#A8BFA1]/30 border border-[#4E5C4B]/30 text-[#1C1C1C] dark:text-[#F5EFE6]">
              {statusMsg}
            </div>
          )}

          {/* Sammanfattningsrad för de 4 kompasserna */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {activeCompasses.map((c) => {
              const score = computed[c.key] ?? 60;
              const prevVal =
                typeof savedScores?.[c.key] === "number" && Number.isFinite(savedScores[c.key])
                  ? savedScores[c.key]
                  : null;
              const delta = prevVal !== null ? score - prevVal : null;
              return (
                <div
                  key={c.key}
                  className={`rounded-xl p-3.5 border ${
                    darkMode
                      ? "bg-[#2B2925] border-[#3A3832]/80"
                      : "bg-white/90 border-[#DFD4BE]/80"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-semibold text-[#4E5C4B] dark:text-[#A8BFA1]">
                      {c.label}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {delta !== null && delta !== 0 && (
                        <span
                          className={`text-[10px] font-semibold ${
                            delta > 0 ? "text-[#4E5C4B] dark:text-[#A8BFA1]" : "text-[#C57B57]"
                          }`}
                        >
                          {delta > 0 ? `+${delta}%` : `${delta}%`}
                        </span>
                      )}
                      <span className="text-sm font-bold">{score}%</span>
                    </div>
                  </div>
                  <div className="w-full h-2 rounded-full bg-black/10 overflow-hidden mb-1.5">
                    <div
                      className="h-full rounded-full bg-[#4E5C4B] transition-all duration-300"
                      style={{ width: `${score}%` }}
                    />
                  </div>
                  <p className="text-[11px] opacity-70 leading-snug">{c.question}</p>
                </div>
              );
            })}
          </div>

          {view === "wizard" ? (
            <div className="space-y-4">
              <p className="text-xs opacity-80">
                Välj det alternativ som bäst speglar ditt nuläge inom varje område. Det finns inga rätt eller fel — bara riktning.
              </p>
              {activeAreas.map((area, idx) => {
                const current = areaScores[area.name] ?? 60;
                const badgeCompass = "compassLabel" in area ? area.compassLabel : area.compass;
                const promptText = "question" in area ? area.question : area.prompt;
                return (
                  <div
                    key={area.name}
                    className={`rounded-xl p-4 border space-y-3 ${
                      darkMode
                        ? "bg-[#2B2925] border-[#3A3832]/80"
                        : "bg-white border-[#E2D8C5]/80"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-[#E8DCC4] text-[#4E5C4B]">
                            {idx + 1}. {badgeCompass}
                          </span>
                          <h3 className="text-sm font-semibold">{area.name}</h3>
                        </div>
                        <p className="text-xs opacity-75 mt-1">{promptText}</p>
                      </div>
                      <span className="text-sm font-bold text-[#C57B57] shrink-0">
                        {current}%
                      </span>
                    </div>

                    {/* Snabbvalsknappar */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                      {QUICK_LEVELS.map((lvl) => {
                        const selected = current === lvl.value;
                        return (
                          <button
                            key={lvl.value}
                            type="button"
                            onClick={() =>
                              setAreaScores((prev) => ({ ...prev, [area.name]: lvl.value }))
                            }
                            className={`px-2.5 py-2 rounded-lg text-left border text-[11px] transition ${
                              selected
                                ? "bg-[#4E5C4B] text-white border-[#4E5C4B] font-medium"
                                : darkMode
                                ? "bg-[#22211E] border-[#3A3832] hover:border-[#A8BFA1]"
                                : "bg-[#FAF6EE] border-[#E2D8C5] hover:border-[#4E5C4B]"
                            }`}
                          >
                            <div className="font-semibold">{lvl.value}%</div>
                            <div className="opacity-85 truncate">{lvl.label}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {activeCompasses.map((c) => {
                  const score = computed[c.key] ?? 60;
                  const compassAreas =
                    "areas" in c
                      ? c.areas
                      : B2B_DEVELOPMENT_AREAS.filter((a) => a.compass === c.key).map(
                          (a) => a.name
                        );
                  return (
                    <div
                      key={c.key}
                      className={`rounded-xl p-5 border space-y-3 ${
                        darkMode
                          ? "bg-[#2B2925] border-[#3A3832]/80"
                          : "bg-white border-[#E2D8C5]/80"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-base font-semibold">{c.label}</h3>
                          <p className="text-xs opacity-70">{c.question}</p>
                        </div>
                        <div className="text-2xl font-bold text-[#4E5C4B] dark:text-[#A8BFA1]">
                          {score}%
                        </div>
                      </div>

                      <div className="space-y-2 pt-2 border-t border-black/5 dark:border-white/5">
                        {compassAreas.map((areaName) => {
                          const aVal = areaScores[areaName] ?? 60;
                          return (
                            <div key={areaName} className="space-y-1">
                              <div className="flex justify-between text-xs">
                                <span>{areaName}</span>
                                <span className="font-semibold">{aVal}%</span>
                              </div>
                              <div className="w-full h-1.5 rounded-full bg-black/10 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#C57B57]"
                                  style={{ width: `${aVal}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t ${
            darkMode ? "border-[#3A3832] bg-[#1C1B18]" : "border-[#DFD4BE] bg-[#EFE6D5]"
          }`}
        >
          <button
            type="button"
            onClick={handleExplore}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-[#C57B57] text-white hover:opacity-95 transition"
          >
            <Sparkles className="w-4 h-4" />
            Utforska resultatet med Falk
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 transition"
            >
              Stäng
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-[#4E5C4B] text-white hover:opacity-95 disabled:opacity-50 transition"
            >
              <Check className="w-4 h-4" />
              {saving ? "Sparar..." : "Spara kompasskalibrering"}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
