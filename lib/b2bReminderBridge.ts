import { supabase } from "@/lib/supabase";

export type DispatchReminderKind = "survey" | "conversation_invite";

export interface OutboundReminderPayload {
  id: string;
  kind: DispatchReminderKind;
  title: string;
  summary: string;
  department: string;
  senderLabel: string;
  targetUrl: string;
  deadlineIso?: string | null;
  createdAt: string;
}

export const B2B_DISPATCH_REMINDERS_STORAGE_KEY =
  "falk_b2b_dispatched_reminders_v1";

export function readLocalDispatchReminders(): OutboundReminderPayload[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(B2B_DISPATCH_REMINDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OutboundReminderPayload[]) : [];
  } catch {
    return [];
  }
}

export function writeLocalDispatchReminders(
  items: OutboundReminderPayload[]
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      B2B_DISPATCH_REMINDERS_STORAGE_KEY,
      JSON.stringify(items.slice(0, 100))
    );
  } catch {
    // Ignorera lagringsfel
  }
}

export function formatOutboundReminderForDrawer(
  item: OutboundReminderPayload
): {
  id: string;
  content: string;
  frequency: string;
  deadline_at?: string | null;
  due_at?: string | null;
  targetUrl: string;
  department: string;
  senderLabel: string;
  kind: DispatchReminderKind;
} {
  const tagType =
    item.kind === "conversation_invite" ? "Samtalskallelse" : "Enkätutskick";
  const deadlineToken = item.deadlineIso
    ? ` {{deadline:${item.deadlineIso}}}`
    : "";
  const detailParts = [
    item.summary,
    `Avdelning: ${item.department}`,
    `Avsändare: ${item.senderLabel}`,
    `Länk: ${item.targetUrl}`,
  ].filter(Boolean);

  return {
    id: item.id,
    content: `[${tagType}: ${item.title}] ${detailParts.join(" | ")}${deadlineToken}`,
    frequency: "once",
    deadline_at: item.deadlineIso ?? null,
    due_at: item.deadlineIso ?? null,
    targetUrl: item.targetUrl,
    department: item.department,
    senderLabel: item.senderLabel,
    kind: item.kind,
  };
}

export async function publishDispatchReminder(
  payload: OutboundReminderPayload,
  options?: { backendUrl?: string; authHeaders?: Record<string, string> }
): Promise<{ ok: boolean; syncedRemote: boolean }> {
  const existing = readLocalDispatchReminders().filter(
    (x) => x.id !== payload.id
  );
  writeLocalDispatchReminders([payload, ...existing]);

  let syncedRemote = false;

  try {
    const { error } = await supabase.from("b2b_reminders").upsert({
      id: payload.id,
      kind: payload.kind,
      title: payload.title,
      summary: payload.summary,
      department: payload.department,
      sender_label: payload.senderLabel,
      target_url: payload.targetUrl,
      deadline_iso: payload.deadlineIso ?? null,
      created_at: payload.createdAt,
    });
    if (!error) syncedRemote = true;
  } catch {
    // Fallback till lokal/backend om tabell saknas
  }

  const backendUrl = options?.backendUrl?.trim();
  if (backendUrl) {
    try {
      const res = await fetch(`${backendUrl}/api/reminders`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(options?.authHeaders || {}),
        },
        body: JSON.stringify({
          id: payload.id,
          content: formatOutboundReminderForDrawer(payload).content,
          frequency: "once",
          deadline_at: payload.deadlineIso ?? null,
          target_url: payload.targetUrl,
          department: payload.department,
        }),
      });
      if (res.ok) syncedRemote = true;
    } catch {
      // Fallback till lokal cache
    }
  }

  return { ok: true, syncedRemote };
}
