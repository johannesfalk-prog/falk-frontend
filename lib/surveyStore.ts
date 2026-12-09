export type SurveyTrackId = "combined" | "safety" | "work_env";
export type SurveyStatus = "draft" | "active" | "closed";
export type AnonymityMode = "anonymous_group" | "identified_with_consent";

export type StoredQuestionKind =
  | "single_choice"
  | "multiple_choice"
  | "scale"
  | "matrix"
  | "ranking"
  | "open_text"
  | "date_contact";

export interface StoredSurveyQuestion {
  id: string;
  kind: StoredQuestionKind;
  prompt: string;
  required: boolean;
  options?: string[];
  includeOther?: boolean;
  scaleMin?: number;
  scaleMax?: number;
  matrixRows?: string[];
  matrixColumns?: string[];
  textLength?: "short" | "long";
  contactFormat?: "any" | "email" | "number" | "range";
}

export interface SurveyRecord {
  id: string;
  title: string;
  track: SurveyTrackId;
  status: SurveyStatus;
  anonymityMode: AnonymityMode;
  minGroupSize: number;
  consentText: string;
  questions: StoredSurveyQuestion[];
  updatedAt: string;
}

export interface SurveyResponseRecord {
  id: string;
  surveyId: string;
  consentAccepted: boolean;
  respondentContact?: string;
  answers: Record<string, string | string[]>;
  submittedAt: string;
}

export const ANONYMITY_THRESHOLD = 5;

export const DEFAULT_CONSENT_TEXT =
  "Svaren samlas in för organisations- och arbetsmiljöuppföljning. Vid grupp-/teamresultat visas aggregerade utfall först när minst 5 respondenter har svarat (k-anonymitet) så enskilda individer inte kan identifieras. Du kan begära radering enligt GDPR.";

const SURVEYS_STORAGE_KEY = "falk_b2b_published_surveys_v1";
const RESPONSES_STORAGE_KEY = "falk_b2b_survey_responses_v1";

let localSeq = 0;
function nextLocalId(prefix: string): string {
  localSeq += 1;
  return `${prefix}-${localSeq}`;
}

function readLocalSurveys(): Record<string, SurveyRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SURVEYS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalSurveys(map: Record<string, SurveyRecord>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SURVEYS_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

function readLocalResponses(): SurveyResponseRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RESPONSES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalResponses(items: SurveyResponseRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RESPONSES_STORAGE_KEY, JSON.stringify(items));
  } catch {}
}

async function getSupabaseClientSafe() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  try {
    const { createClient } = await import("@supabase/supabase-js");
    return createClient(url, key);
  } catch {
    return null;
  }
}

export function buildSurveySlug(title: string, existingId?: string): string {
  if (existingId && existingId.trim().length > 0) return existingId.trim();
  const base = title
    .toLowerCase()
    .replace(/[åä]/g, "a")
    .replace(/ö/g, "o")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36) || "enkat";
  return `${base}-${nextLocalId("s")}`;
}

export async function saveAndPublishSurvey(
  input: Omit<SurveyRecord, "id" | "updatedAt"> & { id?: string }
): Promise<SurveyRecord> {
  const id = buildSurveySlug(input.title, input.id);
  const record: SurveyRecord = {
    ...input,
    id,
    minGroupSize: Math.max(ANONYMITY_THRESHOLD, Number(input.minGroupSize) || ANONYMITY_THRESHOLD),
    consentText: input.consentText.trim() || DEFAULT_CONSENT_TEXT,
    updatedAt: "Sparad nu",
  };

  const localMap = readLocalSurveys();
  localMap[id] = record;
  writeLocalSurveys(localMap);

  const sb = await getSupabaseClientSafe();
  if (sb) {
    try {
      await sb.from("b2b_surveys").upsert({
        id: record.id,
        title: record.title,
        track: record.track,
        status: record.status,
        anonymity_mode: record.anonymityMode,
        min_group_size: record.minGroupSize,
        consent_text: record.consentText,
        questions: record.questions,
      });
    } catch {
      // Lokal lagring fungerar även innan SQL-tabellen skapats i Supabase
    }
  }

  return record;
}

export async function getSurveyById(id: string): Promise<SurveyRecord | null> {
  const cleanId = decodeURIComponent(id || "").trim();
  if (!cleanId) return null;

  const sb = await getSupabaseClientSafe();
  if (sb) {
    try {
      const { data, error } = await sb
        .from("b2b_surveys")
        .select("*")
        .eq("id", cleanId)
        .maybeSingle();
      if (!error && data) {
        return {
          id: String(data.id),
          title: String(data.title || "Enkät"),
          track: (data.track as SurveyTrackId) || "combined",
          status: (data.status as SurveyStatus) || "active",
          anonymityMode:
            data.anonymity_mode === "identified_with_consent"
              ? "identified_with_consent"
              : "anonymous_group",
          minGroupSize: Math.max(
            ANONYMITY_THRESHOLD,
            Number(data.min_group_size) || ANONYMITY_THRESHOLD
          ),
          consentText: String(data.consent_text || DEFAULT_CONSENT_TEXT),
          questions: Array.isArray(data.questions) ? data.questions : [],
          updatedAt: "Synkad",
        };
      }
    } catch {}
  }

  const localMap = readLocalSurveys();
  return localMap[cleanId] || null;
}

export async function listPublishedSurveys(): Promise<SurveyRecord[]> {
  const localMap = readLocalSurveys();
  const merged: Record<string, SurveyRecord> = { ...localMap };

  const sb = await getSupabaseClientSafe();
  if (sb) {
    try {
      const { data, error } = await sb
        .from("b2b_surveys")
        .select("*")
        .order("updated_at", { ascending: false });
      if (!error && Array.isArray(data)) {
        for (const row of data) {
          const item: SurveyRecord = {
            id: String(row.id),
            title: String(row.title || "Enkät"),
            track: (row.track as SurveyTrackId) || "combined",
            status: (row.status as SurveyStatus) || "active",
            anonymityMode:
              row.anonymity_mode === "identified_with_consent"
                ? "identified_with_consent"
                : "anonymous_group",
            minGroupSize: Math.max(
              ANONYMITY_THRESHOLD,
              Number(row.min_group_size) || ANONYMITY_THRESHOLD
            ),
            consentText: String(row.consent_text || DEFAULT_CONSENT_TEXT),
            questions: Array.isArray(row.questions) ? row.questions : [],
            updatedAt: "Synkad",
          };
          merged[item.id] = item;
        }
      }
    } catch {}
  }

  return Object.values(merged);
}

export async function submitSurveyResponse(params: {
  surveyId: string;
  anonymityMode: AnonymityMode;
  consentAccepted: boolean;
  respondentContact?: string;
  answers: Record<string, string | string[]>;
}): Promise<{ ok: boolean; error?: string }> {
  if (!params.consentAccepted) {
    return {
      ok: false,
      error: "Du behöver bekräfta samtyckes- och anonymitetsinformationen innan du skickar in svaret.",
    };
  }

  // Vid grupp-anonymitet lagras ingen kontaktidentitet i svaret
  const contactToStore =
    params.anonymityMode === "identified_with_consent"
      ? (params.respondentContact || "").trim() || undefined
      : undefined;

  const entry: SurveyResponseRecord = {
    id: nextLocalId("resp"),
    surveyId: params.surveyId,
    consentAccepted: true,
    respondentContact: contactToStore,
    answers: params.answers,
    submittedAt: "Inskickat",
  };

  const existing = readLocalResponses();
  existing.push(entry);
  writeLocalResponses(existing);

  const sb = await getSupabaseClientSafe();
  if (sb) {
    try {
      await sb.from("b2b_survey_responses").insert({
        id: entry.id,
        survey_id: entry.surveyId,
        consent_accepted: entry.consentAccepted,
        respondent_contact: entry.respondentContact || null,
        answers: entry.answers,
      });
    } catch {}
  }

  return { ok: true };
}

export async function getSurveyResponseStats(
  surveyId: string,
  minGroupSize = ANONYMITY_THRESHOLD
): Promise<{
  count: number;
  threshold: number;
  canShowGroupBreakdown: boolean;
}> {
  const threshold = Math.max(ANONYMITY_THRESHOLD, minGroupSize || ANONYMITY_THRESHOLD);
  let count = readLocalResponses().filter((r) => r.surveyId === surveyId).length;

  const sb = await getSupabaseClientSafe();
  if (sb) {
    try {
      const { count: dbCount, error } = await sb
        .from("b2b_survey_responses")
        .select("*", { count: "exact", head: true })
        .eq("survey_id", surveyId);
      if (!error && typeof dbCount === "number" && dbCount > count) {
        count = dbCount;
      }
    } catch {}
  }

  return {
    count,
    threshold,
    canShowGroupBreakdown: count >= threshold,
  };
}
