"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, getAuthHeaders } from "@/lib/supabase";
import B2BSuiteTools from "@/components/B2BSuiteTools";
import {
  DEFAULT_CONSENT_TEXT,
  listPublishedSurveys,
  saveAndPublishSurvey,
  type AnonymityMode,
  type StoredQuestionKind,
  type SurveyRecord,
  type SurveyStatus,
  type SurveyTrackId,
} from "@/lib/surveyStore";

const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL ||
  (typeof window !== "undefined" &&
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
    ? "http://127.0.0.1:5001"
    : "https://falk-backend.onrender.com");

interface OrgSummary {
  id: string;
  name: string;
  org_type?: string;
  seat_limit?: number;
  active_seats?: number;
  available_seats?: number | null;
}

interface OrgMember {
  id: string;
  user_id: string;
  email: string | null;
  role: "org_admin" | "hr_viewer" | "member" | string;
  department: string | null;
  status: "active" | "revoked" | string;
  joined_at: string | null;
  revoked_at: string | null;
}

interface OrgInvite {
  id: string;
  invite_code: string;
  email: string | null;
  role: string;
  department: string | null;
  max_uses: number;
  used_count: number;
  is_active: boolean;
  expires_at: string | null;
  created_at: string;
}

const LABELS_SV: Record<string, string> = {
  personlig: "Personliga kompassen",
  personal: "Personliga kompassen",
  relation: "Relationskompassen",
  relations: "Relationskompassen",
  arbete: "Arbetskompassen",
  work: "Arbetskompassen",
  liv: "Livskompassen",
  life: "Livskompassen",
  halsa: "Hälsa & träning",
  health: "Hälsa & träning",
  karriar: "Jobb & karriär",
  career: "Jobb & karriär",
  familj: "Familj",
  family: "Familj",
  agodelar: "Ägodelar & miljö",
  personlig_utveckling: "Personlig utveckling",
  intim_relation: "Intim relation",
  spiritualitet: "Spiritualitet & mening",
  finans: "Finans & trygghet",
  finance: "Finans & trygghet",
  overall: "Övergripande kompassindex",
  b2b_self_leadership: "Självledarskap & Rollklarhet",
  b2b_team_trust: "Samarbete & Psykologisk Trygghet",
  b2b_sustainable_energy: "Hållbar Energi & Belastningsbalans",
  b2b_direction_culture: "Strategisk Riktning & Gemensam Kompass",
};

function formatLabel(key: string): string {
  const normalized = key.toLowerCase().trim();
  if (LABELS_SV[normalized]) return LABELS_SV[normalized];
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatRole(role: string): string {
  if (role === "org_admin") return "Organisationsadmin";
  if (role === "hr_viewer") return "HR-analytiker";
  return "Medarbetare / Deltagare";
}

function formatOrgType(orgType?: string): string {
  if (orgType === "insurance") return "Försäkring & Hälsa";
  if (orgType === "enterprise") return "Företag & Organisation";
  return orgType || "Organisation";
}

export default function B2BPortalPage() {
  const [authChecking, setAuthChecking] = useState(true);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [callerRole, setCallerRole] = useState<string | null>(null);

  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState("");

  const [orgInfo, setOrgInfo] = useState<OrgSummary | null>(null);
  const [analytics, setAnalytics] = useState<Record<string, any> | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState<string>("");
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [invites, setInvites] = useState<OrgInvite[]>([]);

  const [loadingData, setLoadingData] = useState(false);
  const [accessDeniedMsg, setAccessDeniedMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [redeemCode, setRedeemCode] = useState("");
  const [redeemLoading, setRedeemLoading] = useState(false);

  const [inviteRole, setInviteRole] = useState<"member" | "hr_viewer" | "org_admin">("member");
  const [inviteDepartment, setInviteDepartment] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteMaxUses, setInviteMaxUses] = useState(10);
  const [inviteExpiresDays, setInviteExpiresDays] = useState(30);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editRole, setEditRole] = useState<string>("member");
  const [editDepartment, setEditDepartment] = useState<string>("");
  const [savingMember, setSavingMember] = useState(false);
  const [revokingMemberId, setRevokingMemberId] = useState<string | null>(null);
  const [pulseTitle, setPulseTitle] = useState("Veckans Team- & Riktningpuls");
  const [pulseQuestions, setPulseQuestions] = useState<string[]>([
    "Hur tydlig är prioriteringen och riktningen i ditt arbete just nu?",
    "Hur upplever du balansen mellan tempo, fokus och återhämtning?",
    "Vad behöver vi förtydliga eller justera tillsammans kommande vecka?",
  ]);
  const [newPulseQuestion, setNewPulseQuestion] = useState("");
  const [pulseFrequency, setPulseFrequency] = useState<"once" | "weekly" | "daily">("once");
  const [pulseRemindAt, setPulseRemindAt] = useState("");
  const [pulseTargetAll, setPulseTargetAll] = useState(true);
  const [selectedPulseMemberIds, setSelectedPulseMemberIds] = useState<string[]>([]);
  const [dispatchingPulse, setDispatchingPulse] = useState(false);
  const [jointPulseOpen, setJointPulseOpen] = useState(false);
  const [jointPulseAnswers, setJointPulseAnswers] = useState<Record<number, string>>({});
  const [jointPulseNotes, setJointPulseNotes] = useState("");
  const [jointPulseSummary, setJointPulseSummary] = useState("");

  // Gemensamt enkätverktyg: Trygghetsenkät & Arbetsmiljöenkät (redigerbara frågor + utskick till Påminnelser)
  const defaultSafetyQuestions = [
    "Hur tryggt känns det att ta upp misstag, tveksamheter eller avvikande åsikter i teamet?",
    "Hur upplever du öppenhet, respekt och stöd när arbetsbelastningen eller tempot ökar?",
    "Vad skulle göra det ännu enklare att be om hjälp eller lyfta risker tidigt?",
  ];
  const defaultWorkEnvQuestions = [
    "Hur upplever du arbetsbelastning och återhämtning i din nuvarande roll?",
    "Hur tydliga är rollförväntningar, mandat och arbetsflöden i vardagen?",
    "Vilken konkret arbetsmiljöförbättring skulle ge störst effekt den närmaste månaden?",
  ];
  const [surveyTrack, setSurveyTrack] = useState<"safety" | "work_env" | "both">("both");
  const [safetyTitle, setSafetyTitle] = useState("Trygghets- & arbetsmiljöenkät");
  const [safetyQuestions, setSafetyQuestions] = useState<string[]>(defaultSafetyQuestions);
  const [workEnvQuestions, setWorkEnvQuestions] = useState<string[]>(defaultWorkEnvQuestions);
  const [surveyValidationRules, setSurveyValidationRules] = useState<
    Record<number, { required: boolean; format: "none" | "email" | "number" | "range"; minVal?: string; maxVal?: string }>
  >({});
  const [surveyDraftAnswers, setSurveyDraftAnswers] = useState<Record<number, string>>({});
  const [safetyFrequency, setSafetyFrequency] = useState<"once" | "weekly" | "monthly">("once");
  const [safetyRemindAt, setSafetyRemindAt] = useState("");
  const [safetyTargetAll, setSafetyTargetAll] = useState(true);
  const [selectedSafetyMemberIds, setSelectedSafetyMemberIds] = useState<string[]>([]);
  const [safetyDispatching, setSafetyDispatching] = useState(false);
  const [safetyStatusMsg, setSafetyStatusMsg] = useState<string | null>(null);

  // Medarbetarsamtal (redigerbara frågor + utskick till Påminnelser + gemensamt genomförande)
  const defaultOneOnOneQuestions = [
    "Vad har gett dig mest energi och tydligast riktning i rollen på sistone?",
    "Vilka resultat eller situationer vill du lyfta fram från perioden som gått?",
    "Vad behöver du mest av i stöd, mandat eller prioriteringar framåt?",
  ];
  const [oneOnOneTitle, setOneOnOneTitle] = useState("Medarbetarsamtal");
  const [oneOnOneQuestions, setOneOnOneQuestions] = useState<string[]>(defaultOneOnOneQuestions);
  const [oneOnOneFrequency, setOneOnOneFrequency] = useState<"once" | "weekly" | "monthly">("once");
  const [oneOnOneRemindAt, setOneOnOneRemindAt] = useState("");
  const [oneOnOneTargetAll, setOneOnOneTargetAll] = useState(true);
  const [selectedOneOnOneMemberIds, setSelectedOneOnOneMemberIds] = useState<string[]>([]);
  const [oneOnOneDispatching, setOneOnOneDispatching] = useState(false);
  const [oneOnOneStatusMsg, setOneOnOneStatusMsg] = useState<string | null>(null);
  const [jointOneOnOneOpen, setJointOneOnOneOpen] = useState(false);
  const [jointOneOnOneAnswers, setJointOneOnOneAnswers] = useState<Record<number, string>>({});
  const [jointOneOnOneNotes, setJointOneOnOneNotes] = useState("");
  const [jointOneOnOneSummary, setJointOneOnOneSummary] = useState("");
  const [copiedOneOnOneSummary, setCopiedOneOnOneSummary] = useState(false);

  // 1. Uppföljning & Åtgärdsflöden (mallbibliotek + handlingspunkter)
  const [b2bActionItems, setB2bActionItems] = useState<
    Array<{ id: string; source: string; text: string; ownerLabel: string; done: boolean }>
  >([
    {
      id: "act-1",
      source: "Medarbetarsamtal",
      text: "Följ upp prioriteringar och mandat vid nästa 1-på-1-avstämning",
      ownerLabel: "Chef & medarbetare",
      done: false,
    },
    {
      id: "act-2",
      source: "Trygghetsenkät",
      text: "Skapa tydlig rutin för att lyfta tidiga risker utan prestige",
      ownerLabel: "Teamet",
      done: false,
    },
  ]);
  const [newActionText, setNewActionText] = useState("");
  const [newActionSource, setNewActionSource] = useState("Medarbetarsamtal");
  const [followupStatusMsg, setFollowupStatusMsg] = useState<string | null>(null);
  const [followupDispatching, setFollowupDispatching] = useState(false);

  // 2. Ledarskaps- & Chefstöd i Vardagen (situationsguider + 30-90 dagars onboarding)
  const leaderGuides: Array<{
    id: string;
    title: string;
    situation: string;
    prompts: string[];
  }> = [
    {
      id: "feedback",
      title: "Konstruktiv feedback & riktning",
      situation: "När du vill ge tydlig, stärkande eller korrigerande feedback",
      prompts: [
        "Beskriv konkret vad som hände i situationen utan värderande etiketter.",
        "Förklara vilken effekt det fick på teamets arbete, kvalitet eller trygghet.",
        "Fråga hur medarbetaren ser på läget och vad som behövs framåt.",
      ],
    },
    {
      id: "load",
      title: "Belastning, tempo & återhämtning",
      situation: "När arbetstempot är högt eller energin sviktar",
      prompts: [
        "Vad tar mest energi just nu och vad kan pausas, skjutas upp eller delegeras?",
        "Hur ser återhämtningen ut mellan perioder med högt tryck?",
        "Vilken konkret avlastning eller prioritering enas vi om denna vecka?",
      ],
    },
    {
      id: "expectations",
      title: "Förväntningar & rolltydlighet",
      situation: "Vid ny roll, otydliga gränser eller nya mål",
      prompts: [
        "Vad betyder framgång i rollen om 30, 60 och 90 dagar?",
        "Vilka beslut har medarbetaren eget mandat att fatta?",
        "Var behöver vi stämma av löpande så att inget hänger i luften?",
      ],
    },
  ];
  const [selectedGuideId, setSelectedGuideId] = useState<string>("feedback");
  const [guideNotes, setGuideNotes] = useState<Record<string, string>>({});
  const [onboardingStage, setOnboardingStage] = useState<"30d" | "60d" | "90d">("30d");

  // 3. Organisation, Rollstruktur & Administration (team/avdelning + översikt)
  const [selectedTeamFilter, setSelectedTeamFilter] = useState<string>("Alla team");
  const [memberTeams, setMemberTeams] = useState<Record<string, string>>({});

  // 4. Integritet, Förtroende & Rapportering (minst 5 personer + export)
  const [reportFormatMsg, setReportFormatMsg] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [b2bNavTab, setB2bNavTab] = useState<
    "alla" | "oversikt" | "enkater" | "enkatverktyg" | "verktyg" | "matningar" | "samtal" | "organisation" | "arkiv"
  >("oversikt");
  const [b2bHelpOpen, setB2bHelpOpen] = useState(false);
  const [archiveTab, setArchiveTab] = useState<"templates" | "surveys" | "sessions">("templates");
  const [surveyTemplates, setSurveyTemplates] = useState<
    Array<{ id: string; title: string; questions: string[]; savedAt: string }>
  >(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem("falk_b2b_survey_templates_v1");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [archivedSurveys, setArchivedSurveys] = useState<
    Array<{ id: string; title: string; questionsCount: number; deadline?: string; archivedAt: string }>
  >(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem("falk_b2b_archived_surveys_v1");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [archivedSessions, setArchivedSessions] = useState<
    Array<{ id: string; title: string; summary: string; savedAt: string }>
  >(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem("falk_b2b_archived_sessions_v1");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [b2bHelpInput, setB2bHelpInput] = useState("");
  const [b2bHelpMessages, setB2bHelpMessages] = useState<
    Array<{ role: "falk" | "user"; text: string; suggestPersonalSession?: boolean }>
  >([
    {
      role: "falk",
      text: "Hej! Jag är FALK:s B2B-guide. Fråga mig om hur delarna i B2B-portalen fungerar (enkäter, kallelser, svarsstatistik, moderator eller roller). Rör det en personlig/privat session utanför B2B hänvisar jag dig till en ny session på ditt eget konto.",
    },
  ]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const applyHashTab = () => {
      const h = window.location.hash.replace("#", "").toLowerCase();
      if (h === "enkater") setB2bNavTab("enkater");
      else if (h === "enkatverktyg" || h === "skapa-enkat") setB2bNavTab("enkatverktyg");
      else if (h === "verktyg") setB2bNavTab("verktyg");
      else if (h === "matningar" || h === "resultat") setB2bNavTab("matningar");
      else if (h === "samtal") setB2bNavTab("samtal");
      else if (h === "organisation") setB2bNavTab("organisation");
      else if (h === "arkiv") setB2bNavTab("arkiv");
      else if (h === "alla") setB2bNavTab("alla");
      else if (h === "oversikt") setB2bNavTab("oversikt");
    };
    applyHashTab();
    window.addEventListener("hashchange", applyHashTab);
    return () => window.removeEventListener("hashchange", applyHashTab);
  }, []);

  const handleSelectB2bTab = (
    tab: "alla" | "oversikt" | "enkater" | "enkatverktyg" | "verktyg" | "matningar" | "samtal" | "organisation" | "arkiv"
  ) => {
    setB2bNavTab(tab);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `#${tab}`);
    }
  };
  const [salaryRole, setSalaryRole] = useState<"employer" | "employee">("employer");
  const [salaryQuestions, setSalaryQuestions] = useState<{
    employer: string[];
    employee: string[];
  }>({
    employer: [
      "Hur tydligt har medarbetarens leverans, ansvar och bidrag till helheten varit under perioden?",
      "Hur förhåller sig nuvarande lön och ersättningsstruktur till rollens ansvar, marknadsläge och intern balans?",
      "Vilka konkreta förväntningar, mål eller utvecklingssteg behöver vara tydliga inför nästa period?",
    ],
    employee: [
      "Vilka konkreta resultat, ansvarstaganden och bidrag vill jag lyfta fram från perioden som gått?",
      "Hur har min roll och mitt ansvar utvecklats i förhållande till min nuvarande lön och villkor?",
      "Vilka förväntningar, mandat eller utvecklingsmål driver min riktning och motivation framåt?",
    ],
  });
  const [newSalaryQuestion, setNewSalaryQuestion] = useState("");
  const [salaryAnswers, setSalaryAnswers] = useState<{
    employer: Record<number, string>;
    employee: Record<number, string>;
  }>({
    employer: {},
    employee: {},
  });
  const [salarySummary, setSalarySummary] = useState("");
  const [copiedSalarySummary, setCopiedSalarySummary] = useState(false);

  const loadOrganizationData = useCallback(
    async (dept: string = "") => {
      setLoadingData(true);
      setErrorMsg("");
      setAccessDeniedMsg("");

      try {
        const headers = await getAuthHeaders();
        const analyticsUrl = new URL(`${BACKEND_URL}/api/b2b/org/analytics`);
        if (dept.trim()) {
          analyticsUrl.searchParams.set("department", dept.trim());
        }

        const [analyticsRes, membersRes] = await Promise.all([
          fetch(analyticsUrl.toString(), { method: "GET", headers }),
          fetch(`${BACKEND_URL}/api/b2b/org/members`, { method: "GET", headers }),
        ]);

        const analyticsJson = await analyticsRes.json().catch(() => ({}));
        const membersJson = await membersRes.json().catch(() => ({}));

        if (analyticsRes.status === 401 || membersRes.status === 401) {
          setSessionEmail(null);
          setSessionUserId(null);
          setCallerRole(null);
          return;
        }

        if (analyticsRes.status === 403 || membersRes.status === 403) {
          setAccessDeniedMsg(
            analyticsJson.message ||
              membersJson.message ||
              "Ditt konto saknar behörighet som HR- eller organisationsadministratör."
          );
          setOrgInfo(null);
          setAnalytics(null);
          setMembers([]);
          setInvites([]);
          setCallerRole(null);
          return;
        }

        if (!analyticsRes.ok) {
          throw new Error(analyticsJson.message || "Kunde inte hämta organisationsanalys.");
        }
        if (!membersRes.ok) {
          throw new Error(membersJson.message || "Kunde inte hämta organisationsmedlemmar.");
        }

        setOrgInfo({
          ...(analyticsJson.organization || {}),
          ...(membersJson.organization || {}),
        });
        setAnalytics(analyticsJson.analytics || {});
        setMembers(Array.isArray(membersJson.members) ? membersJson.members : []);
        setInvites(Array.isArray(membersJson.invites) ? membersJson.invites : []);
        const resolvedRole =
          membersJson.caller_role ||
          membersJson.current_user_role ||
          analyticsJson.caller_role ||
          analyticsJson.role ||
          null;
        if (resolvedRole) {
          setCallerRole(resolvedRole);
        }
      } catch (err: any) {
        const rawMsg = err?.message || "";
        setErrorMsg(
          rawMsg === "Failed to fetch"
            ? `Kunde inte nå backend (${BACKEND_URL}). Kontrollera att API-servern är igång och nåbar.`
            : rawMsg || "Ett oväntat fel uppstod vid hämtning av organisationsdata."
        );
      } finally {
        setLoadingData(false);
      }
    },
    []
  );

  useEffect(() => {
    let mounted = true;
    async function initAuth() {
      if (!supabase) {
        if (mounted) setAuthChecking(false);
        return;
      }
      const { data } = await supabase.auth.getSession();
      const user = data?.session?.user || null;
      const email = user?.email || null;
      const uid = user?.id || null;
      if (email && mounted) {
        setSessionUserId(uid);
        await loadOrganizationData("");
      }
      if (mounted) {
        setSessionUserId(uid);
        setSessionEmail(email);
        setAuthChecking(false);
      }
    }
    initAuth();
    return () => {
      mounted = false;
    };
  }, [loadOrganizationData]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setLoginLoading(true);
    setLoginError("");
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: loginEmail.trim(),
        password: loginPassword,
      });
      if (error) throw error;
      const email = data?.user?.email || loginEmail.trim();
      const uid = data?.user?.id || null;
      setSessionUserId(uid);
      setLoginPassword("");
      await loadOrganizationData(departmentFilter);
      setSessionEmail(email);
    } catch (err: any) {
      setLoginError(err?.message || "Inloggningen misslyckades. Kontrollera e-post och lösenord.");
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    setSessionEmail(null);
    setSessionUserId(null);
    setCallerRole(null);
    setOrgInfo(null);
    setAnalytics(null);
    setMembers([]);
    setInvites([]);
    setAccessDeniedMsg("");
    setSuccessMsg("");
    setErrorMsg("");
  };

  const handleRedeemOrgCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!redeemCode.trim()) return;
    setRedeemLoading(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${BACKEND_URL}/api/b2b/join`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ invite_code: redeemCode.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Koden kunde inte aktiveras.");
      }
      setRedeemCode("");
      setSuccessMsg(data.message || "Organisationskoden har aktiverats.");
      await loadOrganizationData(departmentFilter);
    } catch (err: any) {
      setErrorMsg(err?.message || "Fel vid aktivering av organisationskod.");
    } finally {
      setRedeemLoading(false);
    }
  };

  const handleDepartmentChange = async (newDept: string) => {
    setDepartmentFilter(newDept);
    await loadOrganizationData(newDept);
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingInvite(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${BACKEND_URL}/api/b2b/org/members`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_invite",
          org_id: orgInfo?.id,
          role: inviteRole,
          department: inviteDepartment.trim() || null,
          email: inviteEmail.trim() || null,
          max_uses: Number(inviteMaxUses) || 1,
          expires_in_days: Number(inviteExpiresDays) || 30,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Kunde inte skapa inbjudningskod.");
      }
      setInviteDepartment("");
      setInviteEmail("");
      setSuccessMsg(
        data?.invite?.invite_code
          ? `Ny inbjudningskod skapad: ${data.invite.invite_code}`
          : "Ny inbjudningskod skapad."
      );
      await loadOrganizationData(departmentFilter);
    } catch (err: any) {
      setErrorMsg(err?.message || "Fel vid skapande av inbjudningskod.");
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCopyCode = (code: string) => {
    navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2500);
  };

  const startEditMember = (m: OrgMember) => {
    setEditingMemberId(m.id);
    setEditRole(m.role);
    setEditDepartment(m.department || "");
  };

  const handleSaveMember = async (memberId: string) => {
    setSavingMember(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${BACKEND_URL}/api/b2b/org/members`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_member",
          org_id: orgInfo?.id,
          member_id: memberId,
          role: editRole,
          department: editDepartment.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Kunde inte uppdatera medlem.");
      }
      setEditingMemberId(null);
      setSuccessMsg("Medlemmens roll och avdelning har uppdaterats.");
      await loadOrganizationData(departmentFilter);
    } catch (err: any) {
      setErrorMsg(err?.message || "Fel vid uppdatering av medlem.");
    } finally {
      setSavingMember(false);
    }
  };

  const handleAddPulseQuestion = () => {
    const trimmed = newPulseQuestion.trim();
    if (!trimmed) return;
    setPulseQuestions((prev) => [...prev, trimmed]);
    setNewPulseQuestion("");
  };

  const handleUpdatePulseQuestion = (idx: number, val: string) => {
    setPulseQuestions((prev) => prev.map((q, i) => (i === idx ? val : q)));
  };

  const handleRemovePulseQuestion = (idx: number) => {
    setPulseQuestions((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  };

  const handleDispatchPulseToReminders = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispatchingPulse(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const cleanQs = pulseQuestions.map((q) => q.trim()).filter(Boolean);
      if (cleanQs.length === 0) {
        throw new Error("Lägg till minst en pulsmätningsfråga.");
      }
      const headers = await getAuthHeaders();
      const res = await fetch(`${BACKEND_URL}/api/b2b/org/pulse-dispatch`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          org_id: orgInfo?.id,
          title: pulseTitle.trim() || "Team-pulsmätning",
          questions: cleanQs,
          frequency: pulseFrequency,
          remind_at: pulseRemindAt ? new Date(pulseRemindAt).toISOString() : null,
          member_ids: pulseTargetAll ? null : selectedPulseMemberIds,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Kunde inte skicka ut pulsmätningen till Påminnelser.");
      }
      setSuccessMsg(
        `Pulsmätningen skickades till Påminnelser (${data.dispatched_count ?? 0} mottagare).`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Fel vid utskick av pulsmätning.");
    } finally {
      setDispatchingPulse(false);
    }
  };

  const handleAddSalaryQuestion = () => {
    const trimmed = newSalaryQuestion.trim();
    if (!trimmed) return;
    setSalaryQuestions((prev) => ({
      ...prev,
      [salaryRole]: [...prev[salaryRole], trimmed],
    }));
    setNewSalaryQuestion("");
  };

  const handleUpdateSalaryQuestion = (idx: number, val: string) => {
    setSalaryQuestions((prev) => ({
      ...prev,
      [salaryRole]: prev[salaryRole].map((q, i) => (i === idx ? val : q)),
    }));
  };

  const handleRemoveSalaryQuestion = (idx: number) => {
    setSalaryQuestions((prev) => {
      if (prev[salaryRole].length <= 1) return prev;
      return {
        ...prev,
        [salaryRole]: prev[salaryRole].filter((_, i) => i !== idx),
      };
    });
  };

  const handleResetSalaryQuestions = () => {
    setSalaryQuestions((prev) => ({
      ...prev,
      [salaryRole]:
        salaryRole === "employer"
          ? [
              "Hur tydligt har medarbetarens leverans, ansvar och bidrag till helheten varit under perioden?",
              "Hur förhåller sig nuvarande lön och ersättningsstruktur till rollens ansvar, marknadsläge och intern balans?",
              "Vilka konkreta förväntningar, mål eller utvecklingssteg behöver vara tydliga inför nästa period?",
            ]
          : [
              "Vilka konkreta resultat, ansvarstaganden och bidrag vill jag lyfta fram från perioden som gått?",
              "Hur har min roll och mitt ansvar utvecklats i förhållande till min nuvarande lön och villkor?",
              "Vilka förväntningar, mandat eller utvecklingsmål driver min riktning och motivation framåt?",
            ],
    }));
  };

  const handleGenerateSalarySummary = () => {
    const roleLabel = salaryRole === "employer" ? "Arbetsgivare / Chef" : "Medarbetare";
    const qs = salaryQuestions[salaryRole].map((q) => q.trim()).filter(Boolean);
    const ansMap = salaryAnswers[salaryRole] || {};
    const items = qs.map((q, idx) => {
      const note = (ansMap[idx] || "").trim() || "Ingen anteckning ifylld ännu";
      return `${idx + 1}. ${q}
   Notering: ${note}`;
    });
    setSalarySummary(`Lönesamtalsunderlag (${roleLabel}):

` + items.join("\n\n"));
    setCopiedSalarySummary(false);
  };

  const handleCopySalarySummary = () => {
    if (!salarySummary) return;
    navigator.clipboard?.writeText(salarySummary);
    setCopiedSalarySummary(true);
    setTimeout(() => setCopiedSalarySummary(false), 2500);
  };

  const handleGenerateJointPulseSummary = () => {
    const cleanQs = pulseQuestions.map((q) => q.trim()).filter(Boolean);
    const lines = cleanQs.map((q, idx) => {
      const ans = (jointPulseAnswers[idx] || "").trim() || "Ingen gemensam notering angiven";
      return `- ${q}: ${ans}`;
    });
    if (jointPulseNotes.trim()) {
      lines.push(`- Gemensamt nästa steg / överenskommelse: ${jointPulseNotes.trim()}`);
    }
    setJointPulseSummary(
      `Gemensam pulssession (${pulseTitle.trim() || "Pulsmätning"}):
` + lines.join("\n")
    );
  };

  const handleDispatchSafetySurvey = async (e: React.FormEvent) => {
    e.preventDefault();
    setSafetyStatusMsg(null);
    const activeQs =
      surveyTrack === "safety"
        ? safetyQuestions
        : surveyTrack === "work_env"
          ? workEnvQuestions
          : [...safetyQuestions, ...workEnvQuestions];
    const cleanQs = activeQs.map((q) => q.trim()).filter(Boolean);
    if (cleanQs.length === 0) {
      setSafetyStatusMsg("Lägg till minst en fråga till enkäten.");
      return;
    }
    setSafetyDispatching(true);
    try {
      const headers = await getAuthHeaders();
      const trackPrefix =
        surveyTrack === "work_env"
          ? "[Arbetsmiljöenkät]"
          : surveyTrack === "both"
            ? "[Trygghet & Arbetsmiljö]"
            : "[Trygghetsenkät]";
      const rawTitle = safetyTitle.trim() || "Trygghets- & arbetsmiljöenkät";
      const dispatchTitle = rawTitle.startsWith("[") ? rawTitle : `${trackPrefix} ${rawTitle}`;
      const res = await fetch(`${BACKEND_URL}/api/b2b/org/safety-survey-dispatch`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          org_id: orgInfo?.id,
          title: dispatchTitle,
          survey_track: surveyTrack,
          questions: cleanQs,
          frequency: safetyFrequency,
          remind_at: safetyRemindAt ? new Date(safetyRemindAt).toISOString() : null,
          member_ids: safetyTargetAll ? null : selectedSafetyMemberIds,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Kunde inte skicka ut trygghetsenkäten till Påminnelser.");
      }
      setSafetyStatusMsg(
        `Trygghetsenkäten skickades till Påminnelser för ${data.dispatched_count ?? "valda"} medarbetare.`
      );
    } catch (err: any) {
      setSafetyStatusMsg(err?.message || "Kunde inte skicka ut trygghetsenkäten.");
    } finally {
      setSafetyDispatching(false);
    }
  };

  const handleDispatchOneOnOne = async (e: React.FormEvent) => {
    e.preventDefault();
    setOneOnOneStatusMsg(null);
    const cleanQs = oneOnOneQuestions.map((q) => q.trim()).filter(Boolean);
    if (cleanQs.length === 0) {
      setOneOnOneStatusMsg("Lägg till minst en fråga till medarbetarsamtalet.");
      return;
    }
    setOneOnOneDispatching(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${BACKEND_URL}/api/b2b/org/one-on-one-dispatch`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          org_id: orgInfo?.id,
          title: oneOnOneTitle.trim() || "Medarbetarsamtal",
          questions: cleanQs,
          frequency: oneOnOneFrequency,
          remind_at: oneOnOneRemindAt ? new Date(oneOnOneRemindAt).toISOString() : null,
          member_ids: oneOnOneTargetAll ? null : selectedOneOnOneMemberIds,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Kunde inte skicka ut medarbetarsamtalet till Påminnelser.");
      }
      setOneOnOneStatusMsg(
        `Underlag för medarbetarsamtal skickades till Påminnelser för ${data.dispatched_count ?? "valda"} medarbetare.`
      );
    } catch (err: any) {
      setOneOnOneStatusMsg(err?.message || "Kunde inte skicka ut medarbetarsamtalet.");
    } finally {
      setOneOnOneDispatching(false);
    }
  };

  const handleGenerateJointOneOnOneSummary = () => {
    const cleanQs = oneOnOneQuestions.map((q) => q.trim()).filter(Boolean);
    const lines = cleanQs.map((q, idx) => {
      const ans = (jointOneOnOneAnswers[idx] || "").trim() || "Ingen notering angiven";
      return `- ${q}: ${ans}`;
    });
    if (jointOneOnOneNotes.trim()) {
      lines.push(`- Gemensam överenskommelse / nästa steg: ${jointOneOnOneNotes.trim()}`);
    }
    setJointOneOnOneSummary(
      `Sammanfattning medarbetarsamtal (${oneOnOneTitle.trim() || "Medarbetarsamtal"}):\n` +
        lines.join("\n")
    );
    setCopiedOneOnOneSummary(false);
  };

  const handleCopyOneOnOneSummary = async () => {
    if (!jointOneOnOneSummary) return;
    try {
      await navigator.clipboard.writeText(jointOneOnOneSummary);
      setCopiedOneOnOneSummary(true);
      setTimeout(() => setCopiedOneOnOneSummary(false), 2500);
    } catch {
      setOneOnOneStatusMsg("Kunde inte kopiera sammanfattningen automatiskt.");
    }
  };

  const handleApplyTemplateToPulse = (questions: string[], title: string) => {
    setPulseTitle(title);
    setPulseQuestions(questions);
  };

  const handleApplyTemplateToSafety = (questions: string[], title: string) => {
    setSafetyTitle(title);
    setSafetyQuestions(questions);
  };

  const handleApplyTemplateToOneOnOne = (questions: string[], title: string) => {
    setOneOnOneTitle(title);
    setOneOnOneQuestions(questions);
  };

  const handleAddActionItem = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newActionText.trim();
    if (!clean) return;
    setB2bActionItems((prev) => [
      ...prev,
      {
        id: `act-${Date.now()}`,
        source: newActionSource,
        text: clean,
        ownerLabel: "Chef & medarbetare",
        done: false,
      },
    ]);
    setNewActionText("");
  };

  const handleDispatchFollowupReminders = async () => {
    setFollowupStatusMsg(null);
    const openItems = b2bActionItems.filter((a) => !a.done).map((a) => `${a.text} (${a.source})`);
    const itemsToSend = openItems.length > 0 ? openItems : b2bActionItems.map((a) => a.text);
    if (itemsToSend.length === 0) {
      setFollowupStatusMsg("Lägg till minst en handlingspunkt innan du skickar uppföljning.");
      return;
    }
    setFollowupDispatching(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${BACKEND_URL}/api/b2b/org/followup-dispatch`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          org_id: orgInfo?.id,
          title: "Uppföljning av samtal & handlingspunkter",
          questions: itemsToSend.slice(0, 8),
          frequency: "once",
          member_ids: null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Kunde inte skicka uppföljningspåminnelser.");
      }
      setFollowupStatusMsg(
        `Uppföljningspåminnelser skickades till Påminnelser för ${data.dispatched_count ?? "aktiva"} medlemmar.`
      );
    } catch (err: any) {
      setFollowupStatusMsg(err?.message || "Kunde inte skicka uppföljningspåminnelser.");
    } finally {
      setFollowupDispatching(false);
    }
  };

  const activeMembersList = members.filter((m) => m.status === "active");
  const activeMemberCount = activeMembersList.length;
  const kAnonymityMet = activeMemberCount >= 5;

  const buildExecutiveReportText = () => {
    const openActs = b2bActionItems.filter((a) => !a.done);
    return [
      `FALK B2B – Samlat arbetsgivarunderlag (${orgInfo?.name || "Organisation"})`,
      `Aktiva medlemmar: ${activeMemberCount} | Anonymitetströskel (minst 5 personer): ${kAnonymityMet ? "Uppfylld (minst 5)" : "Ej uppfylld – små teaminsikter döljs"}`,
      `Aktivt teamfilter: ${selectedTeamFilter}`,
      `Öppna handlingspunkter (${openActs.length}):`,
      ...(openActs.length > 0 ? openActs.map((a) => `- [${a.source}] ${a.text}`) : ["- Inga öppna handlingspunkter"]),
      jointOneOnOneSummary ? `\n${jointOneOnOneSummary}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  };

  const handleCopyReportText = async () => {
    try {
      await navigator.clipboard.writeText(buildExecutiveReportText());
      setReportFormatMsg("Samlat B2B-underlag kopierat till urklipp.");
      setTimeout(() => setReportFormatMsg(null), 2500);
    } catch {
      setReportFormatMsg("Kunde inte kopiera underlaget automatiskt.");
    }
  };

  const handleDownloadReportJson = () => {
    try {
      const payload = {
        organization: orgInfo?.name || "Organisation",
        generated_at: new Date().toISOString(),
        active_members: activeMemberCount,
        k_anonymity_min_5_met: kAnonymityMet,
        team_filter: selectedTeamFilter,
        action_items: b2bActionItems,
        one_on_one_summary: jointOneOnOneSummary || null,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "falk-b2b-underlag.json";
      link.click();
      URL.revokeObjectURL(url);
      setReportFormatMsg("JSON-underlag (falk-b2b-underlag.json) nedladdat.");
      setTimeout(() => setReportFormatMsg(null), 2500);
    } catch {
      setReportFormatMsg("Kunde inte ladda ner JSON-underlaget.");
    }
  };

  const handleRevokeMember = async (member: OrgMember) => {
    const label = member.email || member.user_id;
    if (!window.confirm(`Vill du återkalla organisationssätet för ${label}?`)) {
      return;
    }
    setRevokingMemberId(member.id);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const headers = await getAuthHeaders();
      const url = new URL(`${BACKEND_URL}/api/b2b/org/members`);
      url.searchParams.set("member_id", member.id);
      if (orgInfo?.id) url.searchParams.set("org_id", orgInfo.id);

      const res = await fetch(url.toString(), {
        method: "DELETE",
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Kunde inte återkalla organisationssätet.");
      }
      setSuccessMsg(data.message || "Organisationssätet har återkallats.");
      await loadOrganizationData(departmentFilter);
    } catch (err: any) {
      setErrorMsg(err?.message || "Fel vid återkallande av säte.");
    } finally {
      setRevokingMemberId(null);
    }
  };

  const availableDepartments = useMemo(() => {
    const set = new Set<string>();
    members.forEach((m) => {
      if (m.department && m.department.trim()) set.add(m.department.trim());
    });
    invites.forEach((i) => {
      if (i.department && i.department.trim()) set.add(i.department.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "sv"));
  }, [members, invites]);

  const effectiveRole = useMemo(() => {
    if (callerRole) return callerRole;
    const me = members.find(
      (m) =>
        m.status === "active" &&
        ((sessionUserId && m.user_id === sessionUserId) ||
          (sessionEmail && m.email && m.email.toLowerCase() === sessionEmail.toLowerCase()))
    );
    return me?.role || "member";
  }, [callerRole, members, sessionUserId, sessionEmail]);

  const [surveyFilterTab, setSurveyFilterTab] = useState<"alla" | "active" | "draft" | "archived">("alla");
  const [portalSurveys, setPortalSurveys] = useState<SurveyRecord[]>([]);
  const [b2bSurveyTitle, setB2bSurveyTitle] = useState<string>("Sammanslagen Trygghets- & Arbetsmiljöenkät");
  const [b2bSurveyTrack, setB2bSurveyTrack] = useState<SurveyTrackId>("combined");
  const [b2bSurveyStatus, setB2bSurveyStatus] = useState<SurveyStatus>("active");
  const [b2bAnonymityMode, setB2bAnonymityMode] = useState<AnonymityMode>("anonymous_group");
  const [b2bConsentText, setB2bConsentText] = useState<string>(DEFAULT_CONSENT_TEXT);
  const [b2bSurveyQuestions, setB2bSurveyQuestions] = useState<LocalSurveyQuestion[]>(() => buildDefaultQuestionsForTrack("combined"));
  const [b2bPublishedLink, setB2bPublishedLink] = useState<string>("");
  const [b2bSurveyMsg, setB2bSurveyMsg] = useState<string>("");
  const [b2bNewQuestionKind, setB2bNewQuestionKind] = useState<StoredQuestionKind>("scale");

  useEffect(() => {
    if (!sessionEmail) return;
    let active = true;
    listPublishedSurveys().then((list: SurveyRecord[]) => {
      if (active) setPortalSurveys(list);
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [sessionEmail]);

  const handlePublishB2bSurvey = async () => {
    try {
      const saved = await saveAndPublishSurvey({
        title: b2bSurveyTitle.trim() || "Enkät",
        track: b2bSurveyTrack,
        status: b2bSurveyStatus,
        anonymityMode: b2bAnonymityMode,
        minGroupSize: 5,
        consentText: b2bConsentText,
        questions: b2bSurveyQuestions,
      });
      const baseOrigin = typeof window !== "undefined" ? window.location.origin : "https://ai.wayjs.com";
      setB2bPublishedLink(`${baseOrigin}/enkat/${saved.id}`);
      setPortalSurveys((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)]);
      setB2bSurveyMsg(`Enkäten "${saved.title}" sparades (${saved.status}) med svarslänk.`);
    } catch {
      setB2bSurveyMsg("Kunde inte spara enkäten just nu.");
    }
  };

type LocalSurveyQuestion = {
  id: string;
  kind: StoredQuestionKind;
  prompt: string;
  required: boolean;
  scaleMin?: number;
  scaleMax?: number;
  options?: string[];
  answerFormat?: string;
};

function buildDefaultQuestionsForTrack(track: SurveyTrackId): LocalSurveyQuestion[] {
  if (track === "safety") {
    return [
      {
        id: "q-safety-1",
        kind: "scale",
        prompt: "Hur trygg känner du dig att uttrycka åsikter och farhågor i gruppen?",
        required: true,
        scaleMin: 1,
        scaleMax: 5,
        options: [],
        answerFormat: "any",
      },
    ];
  }
  if (track === "work_env") {
    return [
      {
        id: "q-work-1",
        kind: "scale",
        prompt: "Hur upplever du arbetsbelastning, tydlighet och återhämtning i vardagen?",
        required: true,
        scaleMin: 1,
        scaleMax: 5,
        options: [],
        answerFormat: "any",
      },
    ];
  }
  return [
    {
      id: "q-safety-1",
      kind: "scale",
      prompt: "Hur upplever du den psykologiska tryggheten i teamet?",
      required: true,
      scaleMin: 1,
      scaleMax: 5,
      options: [],
      answerFormat: "any",
    },
    {
      id: "q-work-1",
      kind: "scale",
      prompt: "Hur upplever du balans mellan arbetsbelastning och återhämtning?",
      required: true,
      scaleMin: 1,
      scaleMax: 5,
      options: [],
      answerFormat: "any",
    },
  ];
}

const isOrgAdmin = effectiveRole === "org_admin";

  const activeAdminCount = useMemo(
    () => members.filter((m) => m.status === "active" && m.role === "org_admin").length,
    [members]
  );

  const isSelfMember = useCallback(
    (m: OrgMember) =>
      Boolean(
        (sessionUserId && m.user_id === sessionUserId) ||
          (sessionEmail && m.email && m.email.toLowerCase() === sessionEmail.toLowerCase())
      ),
    [sessionUserId, sessionEmail]
  );

  const parsedMetrics = useMemo(() => {
    if (!analytics || typeof analytics !== "object") {
      return {
        kThresholdMet: false,
        participantCount: 0,
        minK: 5,
        metrics: [] as Array<{ key: string; label: string; value: number }>,
      };
    }

    const kThresholdMet = Boolean(
      analytics.k_threshold_met ?? analytics.k_anonymity_met ?? analytics.has_enough_data ?? false
    );
    const participantCount = Number(
      analytics.active_participants ??
        analytics.participant_count ??
        analytics.sample_size ??
        analytics.calibrated_members ??
        0
    );
    const minK = Number(analytics.k_threshold ?? analytics.min_participants ?? 5);

    const entries: Array<{ key: string; label: string; value: number }> = [];
    const nestedSources = [
      analytics.compass_averages,
      analytics.dimension_averages,
      analytics.averages,
      analytics.scores,
    ];

    for (const src of nestedSources) {
      if (src && typeof src === "object" && !Array.isArray(src)) {
        Object.entries(src).forEach(([k, v]) => {
          if (typeof v === "number" && !Number.isNaN(v)) {
            entries.push({ key: k, label: formatLabel(k), value: v });
          }
        });
      } else if (Array.isArray(src)) {
        src.forEach((item: any) => {
          const k = String(item?.dimension || item?.area || item?.name || item?.key || "");
          const val = Number(item?.average ?? item?.score ?? item?.value);
          if (k && !Number.isNaN(val)) {
            entries.push({ key: k, label: formatLabel(k), value: val });
          }
        });
      }
    }

    if (entries.length === 0) {
      const ignoredKeys = new Set([
        "k_threshold",
        "min_participants",
        "participant_count",
        "active_participants",
        "active_members",
        "total_members",
        "sample_size",
        "calibrated_members",
      ]);
      Object.entries(analytics).forEach(([k, v]) => {
        if (!ignoredKeys.has(k) && typeof v === "number" && !Number.isNaN(v)) {
          entries.push({ key: k, label: formatLabel(k), value: v });
        }
      });
    }

    return { kThresholdMet, participantCount, minK, metrics: entries };
  }, [analytics]);

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#F4EFE6] text-[#1C211B] flex items-center justify-center p-6">
        <p className="text-sm tracking-wide text-[#4E5C4B] font-medium">
          Verifierar organisationsbehörighet...
        </p>
      </div>
    );
  }

  if (!sessionEmail) {
    return (
      <div className="min-h-screen bg-[#F4EFE6] text-[#1C211B] flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-8 ">
          <div className="mb-4">
            <a
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4E5C4B] hover:text-[#1C211B] transition"
            >
              <span>&larr;</span>
              <span>Tillbaka till FALK</span>
            </a>
          </div>
          <div className="mb-6">
            <p className="text-xs uppercase tracking-[0.2em] text-[#4E5C4B] font-semibold">
              FALK ORGANISATION &amp; HR
            </p>
            <h1 className="text-2xl font-semibold text-[#1C211B] mt-1">
              Organisationsportal
            </h1>
            <p className="text-sm text-[#4E5C4B] mt-2 leading-relaxed">
              Logga in med ditt administratörskonto för att hantera teamplatser och se
              anonymiserad kompassutveckling.
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#4E5C4B] mb-1">
                E-postadress
              </label>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="namn@organisation.se"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#4E5C4B]/25 text-sm text-[#1C211B] focus:outline-none focus:border-[#4E5C4B]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4E5C4B] mb-1">
                Lösenord
              </label>
              <div className="relative flex items-center">
                <input
                  type={showLoginPassword ? "text" : "password"}
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 pr-16 rounded-xl bg-white border border-[#4E5C4B]/25 text-sm text-[#1C211B] focus:outline-none focus:border-[#4E5C4B]"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword((prev) => !prev)}
                  aria-label={showLoginPassword ? "Dölj lösenord" : "Visa lösenord"}
                  className="absolute right-3 text-xs font-medium text-[#4E5C4B] hover:opacity-80"
                >
                  {showLoginPassword ? "Dölj" : "Visa"}
                </button>
              </div>
            </div>

            {loginError && (
              <p className="text-xs text-[#A34224] bg-[#C57B57]/15 px-3 py-2 rounded-lg">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full py-2.5 px-4 rounded-xl bg-[#3D4A3A] text-white text-sm font-medium hover:bg-[#2D382B] transition disabled:opacity-60"
            >
              {loginLoading ? "Loggar in..." : "Logga in i portalen"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4EFE6] text-[#1C211B]">
      {/* Toppmeny med hamburgarmeny, FALK-kompasslogotyp & B2B-session */}
      <header className="border-b border-[#3D4A3A]/15 bg-[#F4EFE6]/95 fixed top-0 left-0 right-0 z-30 backdrop-blur-sm">
        <div className="w-full px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Växla vänstermeny"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen((prev) => !prev)}
              className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-[#3D4A3A]/25 bg-[#FAF6EE] text-[#2F3B2C] hover:bg-[#E7DEC8] transition"
            >
              <span className="flex flex-col gap-1 w-4" aria-hidden="true">
                <span className="block h-0.5 w-full bg-current rounded" />
                <span className="block h-0.5 w-full bg-current rounded" />
                <span className="block h-0.5 w-full bg-current rounded" />
              </span>
            </button>

            <a href="/" className="flex items-center gap-2.5 group">
              <svg
                viewBox="0 0 48 48"
                className="w-9 h-9 text-[#1C211B] shrink-0"
                fill="none"
                aria-hidden="true"
              >
                <circle cx="24" cy="24" r="20" stroke="currentColor" strokeWidth="1.6" />
                <circle cx="24" cy="24" r="16.5" stroke="currentColor" strokeWidth="1.1" />
                <polygon points="24,5 27,21 24,24 21,21" fill="#3D4A3A" stroke="currentColor" strokeWidth="1.1" />
                <polygon points="24,43 27,27 24,24 21,27" fill="#FAF6EE" stroke="currentColor" strokeWidth="1.1" />
                <polygon points="43,24 27,27 24,24 27,21" fill="#B86B43" stroke="currentColor" strokeWidth="1.1" />
                <polygon points="5,24 21,27 24,24 21,21" fill="#FAF6EE" stroke="currentColor" strokeWidth="1.1" />
                <circle cx="24" cy="24" r="2.2" fill="currentColor" />
              </svg>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-serif text-xl tracking-[0.14em] text-[#1C211B] font-normal">
                    FALK
                  </span>
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#3D4A3A] text-[#FAF6EE] font-medium">
                    {orgInfo ? formatOrgType(orgInfo.org_type) : "Organisationsvy"}
                  </span>
                </div>
                <p className="text-[11px] italic text-[#4E5C4B] leading-tight">
                  En kompass med perspektiv
                </p>
              </div>
            </a>

            <a
              href="/"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#3D4A3A]/25 bg-[#FAF6EE] text-xs font-medium text-[#1C211B] hover:bg-[#E7DEC8] transition ml-2"
            >
              <span>&larr;</span>
              <span>Startsida</span>
            </a>
          </div>

          <div className="flex items-center gap-3">
            {accessDeniedMsg && (
              <span className="text-xs font-medium text-[#8F3519] bg-[#B86B43]/15 px-2.5 py-1 rounded-full">
                {accessDeniedMsg}
              </span>
            )}
            <span className="text-xs text-[#4E5C4B] hidden sm:inline">
              {orgInfo?.name ? `${orgInfo.name} · ` : ""}
              {sessionEmail}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="px-3.5 py-1.5 rounded-lg border border-[#3D4A3A]/30 bg-[#FAF6EE] text-xs font-medium text-[#1C211B] hover:bg-[#E7DEC8] transition"
            >
              Logga ut
            </button>
          </div>
        </div>
      </header>

      <main className={`min-h-screen pt-[68px] bg-[#F4EFE6] transition-all duration-200 ${sidebarOpen ? "lg:pl-60" : "lg:pl-0"}`}>
        {sidebarOpen && (
          <aside
            aria-label="B2B-filtermeny"
            className="mb-6 lg:mb-0 lg:fixed lg:left-0 lg:top-[68px] lg:bottom-0 lg:w-60 lg:overflow-y-auto bg-[#2F3B2C] text-[#F4EFE6] border-b lg:border-b-0 lg:border-r border-[#1F281D] p-4 space-y-4 z-20"
          >
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#C7D1C2]">
                Filtermeny
              </div>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="text-[11px] text-[#C7D1C2] hover:text-white transition"
              >
                Dölj
              </button>
            </div>
            <nav aria-label="B2B-sektioner" className="flex flex-col gap-1.5">
              <a
                href="/enkatverktyg"
                className="px-3 py-2 rounded-xl text-xs font-medium transition border bg-[#B86B43] text-white border-[#B86B43] hover:bg-[#A45C37]"
              >
                Enk&auml;tverktyg
              </a>
              {(
                [
                  { id: "alla", label: "Alla delar", href: "#alla" },
                  { id: "oversikt", label: "Översikt & Uppföljning", href: "#oversikt" },
                  { id: "matningar", label: "Mätningar & Enkäter", href: "#matningar" },
                  { id: "samtal", label: "Samtal & Ledarskap", href: "#samtal" },
                  { id: "organisation", label: "Organisation & Integritet", href: "#organisation" },
                  { id: "arkiv", label: "Arkiv", href: "#arkiv" },
                ] as const
              ).map((item) => {
                const active = b2bNavTab === item.id;
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    onClick={() => handleSelectB2bTab(item.id)}
                    className={`px-3 py-2 rounded-xl text-xs font-medium transition border ${
                      active
                        ? "bg-[#5B6E54] text-white border-[#778C6F]"
                        : "bg-[#3A4837] text-[#E6ECE2] border-white/10 hover:bg-[#465742]"
                    }`}
                  >
                    {item.label}
                  </a>
                );
              })}
            </nav>
            <div className="text-[11px] text-[#C7D1C2] pt-3 border-t border-white/15 space-y-1.5">
              <div>
                Aktiv vy: <strong className="text-white">/b2b#{b2bNavTab}</strong>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== "undefined") {
                    navigator.clipboard?.writeText(window.location.href).catch(() => {});
                  }
                }}
                className="text-left underline hover:text-white transition"
              >
                Kopiera l&auml;nk till denna vy
              </button>
            </div>
          </aside>
        )}
        <div className="w-full max-w-none px-4 sm:px-7 py-6 space-y-6">
          {/* Tematisk översiktsbanner i stil med referensbilderna */}
          <section className="rounded-2xl bg-[#FAF6EE] border border-[#3D4A3A]/15 p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <p className="text-xs text-[#4E5C4B] font-medium">
                V&auml;lkommen till FALK B2B{orgInfo?.name ? ` · ${orgInfo.name}` : ""}
              </p>
              <h1 className="font-serif text-2xl sm:text-3xl text-[#1C211B] mt-0.5">
                Insikter som skapar tryggare m&auml;nniskor och starkare arbetsmilj&ouml;er.
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => handleSelectB2bTab("matningar")}
                className="px-4 py-2 rounded-xl border border-[#3D4A3A]/25 bg-[#F4EFE6] text-xs font-medium text-[#1C211B] hover:bg-[#E7DEC8] transition"
              >
                M&auml;tningar &amp; analys
              </button>
              <a
                href="/enkatverktyg"
                className="px-4 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2E382C] transition"
              >
                + Skapa ny enk&auml;t
              </a>
            </div>
          </section>

          <div className="min-w-0 space-y-8">

        {!accessDeniedMsg && (
          <section
            aria-label="Snabbstart och nästa steg"
            className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-5 space-y-4 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#4E5C4B]">
                  Snabbstart · Nästa steg
                </p>
                <h2 className="text-base font-semibold text-[#1C211B]">
                  Välj arbetsflöde för {orgInfo?.name || "organisationen"}
                </h2>
              </div>
              <span className="text-[11px] px-2.5 py-1 rounded-full bg-[#F4EFE6] text-[#1C211B] font-medium shrink-0">
                k-anonymitet ≥ 5
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 min-w-0">
              <div className="rounded-xl border border-[#3D4A3A]/12 bg-white/85 p-4 flex flex-col justify-between gap-3 min-w-0">
                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-semibold text-[#1C211B]">
                    1. Skicka puls eller trygghetsenkät
                  </div>
                  <p className="text-xs text-[#4E5C4B] leading-relaxed">
                    Bygg frågor, sätt svarsfrist och skicka utskick till teamet.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectB2bTab("matningar")}
                  className="self-start px-3 py-1.5 rounded-lg bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition shrink-0"
                >
                  Öppna mätningar &amp; enkäter
                </button>
              </div>

              <div className="rounded-xl border border-[#3D4A3A]/12 bg-white/85 p-4 flex flex-col justify-between gap-3 min-w-0">
                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-semibold text-[#1C211B]">
                    2. Följ upp teamåtgärder
                  </div>
                  <p className="text-xs text-[#4E5C4B] leading-relaxed">
                    Granska handlingsplaner, ansvariga roller och uppföljningsdatum.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectB2bTab("oversikt")}
                  className="self-start px-3 py-1.5 rounded-lg bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition shrink-0"
                >
                  Öppna översikt &amp; uppföljning
                </button>
              </div>

              <div className="rounded-xl border border-[#3D4A3A]/12 bg-white/85 p-4 flex flex-col justify-between gap-3 min-w-0">
                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-semibold text-[#1C211B]">
                    3. Logga OSA / SAM-risk
                  </div>
                  <p className="text-xs text-[#4E5C4B] leading-relaxed">
                    Dokumentera arbetsbelastning, förebyggande åtgärder och uppföljning.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectB2bTab("organisation")}
                  className="self-start px-3 py-1.5 rounded-lg bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition shrink-0"
                >
                  Öppna organisation &amp; OSA/SAM
                </button>
              </div>
            </div>
          </section>
        )}

                  {(b2bNavTab === "enkater" || b2bNavTab === "alla") && (
            <section id="enkater" className="rounded-2xl bg-[#FAF6EE] border border-[#3D4A3A]/15 p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#3D4A3A]/10 pb-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.15em] text-[#4E5C4B] font-semibold">
                    ENKÄTER · ÖVERSIKT
                  </p>
                  <h2 className="text-base font-semibold text-[#1C211B]">
                    Enkäter (Aktiva, Utkast &amp; Arkiverade)
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "alla", label: "Alla" },
                      { id: "active", label: "Aktiva" },
                      { id: "draft", label: "Utkast" },
                      { id: "archived", label: "Arkiverade" },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSurveyFilterTab(f.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition ${
                        surveyFilterTab === f.id
                          ? "bg-[#3D4A3A] text-white border-[#3D4A3A]"
                          : "bg-[#F4EFE6] text-[#1C211B] border-[#3D4A3A]/20 hover:bg-[#E7DEC8]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => handleSelectB2bTab("enkatverktyg")}
                    className="px-3.5 py-1.5 rounded-xl bg-[#B86B43] text-white text-xs font-medium hover:bg-[#A15B37] transition"
                  >
                    + Skapa enkät
                  </button>
                </div>
              </div>

              {(() => {
                const combinedItems = [
                  ...portalSurveys.map((s) => ({
                    id: s.id,
                    title: s.title,
                    status: s.status,
                    questionCount: s.questions.length,
                    link: `/enkat/${s.id}`,
                  })),
                  ...(surveyTemplates || []).map((t, idx) => ({
                    id: t.id || `tpl-${idx}`,
                    title: t.title,
                    status: (idx === 0 ? "active" : idx === 1 ? "draft" : "archived") as SurveyStatus,
                    questionCount: t.questions.length,
                    link: "#enkatverktyg",
                  })),
                ].filter((item) => surveyFilterTab === "alla" || item.status === surveyFilterTab);

                return combinedItems.length === 0 ? (
                  <p className="text-xs text-[#4E5C4B] py-3">
                    Inga enkäter i vald kategori ännu. Skapa en ny enkät under <strong>Skapa enkät</strong>.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {combinedItems.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl bg-[#F4EFE6] border border-[#3D4A3A]/15 p-4 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                                item.status === "active"
                                  ? "bg-[#9FAE96]/35 text-[#273324]"
                                  : item.status === "draft"
                                    ? "bg-[#B86B43]/20 text-[#8F3519]"
                                    : "bg-[#3D4A3A]/15 text-[#3D4A3A]"
                              }`}
                            >
                              {item.status === "active"
                                ? "Aktiv"
                                : item.status === "draft"
                                  ? "Utkast"
                                  : "Arkiverad"}
                            </span>
                            <span className="text-[11px] text-[#4E5C4B]">
                              {item.questionCount} frågor
                            </span>
                          </div>
                          <h3 className="text-sm font-semibold text-[#1C211B]">{item.title}</h3>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setB2bSurveyTitle(item.title);
                              handleSelectB2bTab("enkatverktyg");
                            }}
                            className="text-xs font-medium text-[#3D4A3A] underline hover:text-[#1C211B]"
                          >
                            Öppna i enkätverktyg
                          </button>
                          {item.link.startsWith("/enkat/") && (
                            <a
                              href={item.link}
                              className="text-xs font-medium text-[#8F3519] underline hover:text-[#1C211B]"
                            >
                              Svarslänk →
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </section>
          )}

          {(b2bNavTab === "enkatverktyg" || b2bNavTab === "alla") && (
            <section id="enkatverktyg" className="rounded-2xl bg-[#FAF6EE] border border-[#3D4A3A]/15 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#3D4A3A]/10 pb-4">
                <div>
                  <p className="text-xs uppercase tracking-[0.15em] text-[#4E5C4B] font-semibold">
                    FALK ENKÄTVERKTYG · /B2B#ENKATVERKTYG
                  </p>
                  <h2 className="text-lg font-semibold text-[#1C211B] mt-0.5">
                    Skapa och anpassa enkät
                  </h2>
                  <p className="text-xs text-[#4E5C4B] mt-0.5">
                    Bygg trygghets-, arbetsmiljö- eller sammanslagna enkäter med k-anonymitet (k ≥ 5), samtycke och direkt svarslänk.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Status på enkät"
                    value={b2bSurveyStatus}
                    onChange={(e) => setB2bSurveyStatus(e.target.value as SurveyStatus)}
                    className="rounded-xl border border-[#3D4A3A]/20 bg-white px-3 py-2 text-xs text-[#1C211B]"
                  >
                    <option value="active">Aktiv (öppen för svar)</option>
                    <option value="draft">Utkast</option>
                    <option value="archived">Arkiverad</option>
                  </select>
                  <button
                    type="button"
                    onClick={handlePublishB2bSurvey}
                    className="px-4 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2E392C] transition"
                  >
                    Publicera &amp; skapa länk
                  </button>
                </div>
              </div>

              {b2bSurveyMsg && (
                <div className="rounded-xl bg-[#9FAE96]/25 border border-[#3D4A3A]/20 px-4 py-2.5 text-xs text-[#1C211B] flex flex-wrap items-center justify-between gap-2">
                  <span>{b2bSurveyMsg}</span>
                  {b2bPublishedLink && (
                    <a href={b2bPublishedLink} className="font-semibold underline text-[#2F3B2C]">
                      Öppna svarslänk →
                    </a>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#4E5C4B] mb-1">Enkättitel</label>
                  <input
                    type="text"
                    value={b2bSurveyTitle}
                    onChange={(e) => setB2bSurveyTitle(e.target.value)}
                    className="w-full rounded-xl border border-[#3D4A3A]/20 bg-white px-3.5 py-2 text-xs text-[#1C211B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#4E5C4B] mb-1">Enkätspår</label>
                  <select
                    value={b2bSurveyTrack}
                    onChange={(e) => {
                      const nextTrack = e.target.value as SurveyTrackId;
                      setB2bSurveyTrack(nextTrack);
                      setB2bSurveyQuestions(buildDefaultQuestionsForTrack(nextTrack));
                    }}
                    className="w-full rounded-xl border border-[#3D4A3A]/20 bg-white px-3.5 py-2 text-xs text-[#1C211B]"
                  >
                    <option value="combined">Sammanslagen (Trygghet + Arbetsmiljö)</option>
                    <option value="safety">Trygghetsenkät</option>
                    <option value="work_env">Arbetsmiljöenkät</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#4E5C4B] mb-1">Anonymitetsläge</label>
                  <select
                    value={b2bAnonymityMode}
                    onChange={(e) => setB2bAnonymityMode(e.target.value as AnonymityMode)}
                    className="w-full rounded-xl border border-[#3D4A3A]/20 bg-white px-3.5 py-2 text-xs text-[#1C211B]"
                  >
                    <option value="anonymous_group">Grupp-anonym (tröskel k ≥ 5)</option>
                    <option value="anonymous_strict">Helt anonym</option>
                    <option value="identified_with_consent">Namngiven med samtycke</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4E5C4B] mb-1">Samtyckes- &amp; integritetstext</label>
                <input
                  type="text"
                  value={b2bConsentText}
                  onChange={(e) => setB2bConsentText(e.target.value)}
                  className="w-full rounded-xl border border-[#3D4A3A]/20 bg-white px-3.5 py-2 text-xs text-[#1C211B]"
                />
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#1C211B]">
                    Frågor ({b2bSurveyQuestions.length})
                  </h3>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Ny frågetyp"
                      value={b2bNewQuestionKind}
                      onChange={(e) => setB2bNewQuestionKind(e.target.value as StoredQuestionKind)}
                      className="rounded-xl border border-[#3D4A3A]/20 bg-white px-3 py-1.5 text-xs text-[#1C211B]"
                    >
                      <option value="scale">Skalfråga (1–5 / 0–10)</option>
                      <option value="single_choice">Flerval (ett svar)</option>
                      <option value="multi_choice">Flerval (flera svar)</option>
                      <option value="matrix">Matris / Rutnät</option>
                      <option value="ranking">Ranking / Prioritering</option>
                      <option value="open_text">Öppen fritext</option>
                      <option value="date_time_contact">Datum, tid &amp; kontaktfält</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setB2bSurveyQuestions((prev) => [
                          ...prev,
                          {
                            id: `q-${Date.now()}-${prev.length + 1}`,
                            kind: b2bNewQuestionKind,
                            prompt: "Ny enkätfråga – anpassa formuleringen vid behov",
                            required: true,
                            scaleMin: 1,
                            scaleMax: 5,
                            options: ["Alternativ 1", "Alternativ 2", "Alternativ 3"],
                            answerFormat: "any",
                          },
                        ])
                      }
                      className="px-3.5 py-1.5 rounded-xl bg-[#B86B43] text-white text-xs font-medium hover:bg-[#A15B37] transition"
                    >
                      + Lägg till fråga
                    </button>
                  </div>
                </div>

                {b2bSurveyQuestions.map((q, idx) => (
                  <div key={q.id} className="rounded-xl bg-[#F4EFE6] border border-[#3D4A3A]/15 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#3D4A3A]">
                        Fråga {idx + 1} · {q.kind}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setB2bSurveyQuestions((prev) => prev.filter((item) => item.id !== q.id))
                        }
                        className="text-xs text-[#8F3519] hover:underline"
                      >
                        Ta bort
                      </button>
                    </div>
                    <input
                      type="text"
                      value={q.prompt}
                      onChange={(e) => {
                        const val = e.target.value;
                        setB2bSurveyQuestions((prev) =>
                          prev.map((item) => (item.id === q.id ? { ...item, prompt: val } : item))
                        );
                      }}
                      className="w-full rounded-xl border border-[#3D4A3A]/20 bg-white px-3 py-2 text-xs text-[#1C211B]"
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {(b2bNavTab === "verktyg" || b2bNavTab === "alla") && (
            <section id="verktyg" className="rounded-2xl bg-[#FAF6EE] border border-[#3D4A3A]/15 p-5 sm:p-6 space-y-3">
              <p className="text-xs uppercase tracking-[0.15em] text-[#4E5C4B] font-semibold">
                VERKTYG · PULSMÄTNING, MEDARBETARSAMTAL, LÖNESAMTAL &amp; LEDARSKAP
              </p>
              <h2 className="text-lg font-semibold text-[#1C211B]">
                Verktyg för team, samtal, lönesamtal och ledarskap
              </h2>
              <p className="text-xs text-[#4E5C4B]">
                Redigerbar pulsmätning för team &amp; medarbetare, Medarbetarsamtal, Lönesamtalsmodul för arbetsgivare &amp; medarbetare samt Ledarskaps- &amp; chefstöd i vardagen.
              </p>
            </section>
          )}

{(b2bNavTab === "oversikt" || b2bNavTab === "alla") && (
          <div id="oversikt" className="space-y-8">

        {/* Statusmeddelanden */}
        {errorMsg && (
          <div className="p-4 rounded-xl bg-[#C57B57]/20 border border-[#C57B57] text-sm text-[#6E2712]">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="p-4 rounded-xl bg-[#A8BFA1]/35 border border-[#4E5C4B]/40 text-sm text-[#1C211B]">
            {successMsg}
          </div>
        )}

        {/* Om kontot saknar HR/Admin-roll ännu */}
        {accessDeniedMsg ? (
          <div className="max-w-xl mx-auto bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-8 space-y-5">
            <h2 className="text-lg font-semibold text-[#1C211B]">
              Behörighet krävs för organisationsvyn
            </h2>
            <p className="text-sm text-[#4E5C4B] leading-relaxed">{accessDeniedMsg}</p>
            <p className="text-sm text-[#4E5C4B] leading-relaxed">
              Har du fått en administratörskod för din organisation? Aktivera den nedan för att
              koppla ditt konto.
            </p>

            <form onSubmit={handleRedeemOrgCode} className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={redeemCode}
                onChange={(e) => setRedeemCode(e.target.value.toUpperCase())}
                placeholder="t.ex. FALK-XXXXXXXX"
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-white border border-[#4E5C4B]/25 text-sm text-[#1C211B] focus:outline-none focus:border-[#4E5C4B]"
              />
              <button
                type="submit"
                disabled={redeemLoading || !redeemCode.trim()}
                className="px-5 py-2.5 rounded-xl bg-[#3D4A3A] text-white text-sm font-medium hover:bg-[#2D382B] transition disabled:opacity-50"
              >
                {redeemLoading ? "Aktiverar..." : "Aktivera kod"}
              </button>
            </form>

            <div className="pt-4 border-t border-[#3D4A3A]/12 space-y-2.5">
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#4E5C4B]">
                Dina individuella B2B-verktyg
              </p>
              <div className="flex flex-wrap gap-2">
                <a
                  href="/?segment=b2b&view=calibration"
                  className="px-3.5 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
                >
                  Kalibrera B2B-kompasser
                </a>
                <a
                  href="/?segment=b2b&view=library"
                  className="px-3.5 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
                >
                  B2B-biblioteket
                </a>
                <a
                  href="/?segment=b2b&b2b_level=individual"
                  className="px-3.5 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
                >
                  Samtala med FALK
                </a>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Integritetsgaranti */}
            <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs uppercase tracking-[0.15em] text-[#4E5C4B] font-semibold">
                  Integritet &amp; Sekretessgaranti (k-anonymitet &ge; 5)
                </p>
                <p className="text-sm text-[#1C211B]/90 leading-relaxed">
                  Enskilda medarbetares samtal, reflektioner och journalanteckningar är strikt
                  isolerade och kan aldrig läsas av arbetsgivare, HR eller försäkringsgivare.
                  Aggregerad kompassdata visas endast när minst 5 aktiva deltagare ingår i urvalet.
                </p>
              </div>
              {orgInfo && (
                <div className="shrink-0 bg-[#F4EFE6]/70 border border-[#3D4A3A]/12 rounded-xl px-4 py-3 text-right">
                  <p className="text-xs text-[#4E5C4B]">Aktiva säten</p>
                  <p className="text-xl font-semibold text-[#1C211B]">
                    {orgInfo.active_seats ?? 0}
                    {typeof orgInfo.seat_limit === "number" && orgInfo.seat_limit > 0
                      ? ` / ${orgInfo.seat_limit}`
                      : ""}
                  </p>
                </div>
              )}
            </section>

            {/* B2B-kompasser, Bibliotek & FALK på individ-, lednings- och företagsnivå */}
            <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-5">
              <div className="border-b border-[#4E5C4B]/10 pb-4">
                <p className="text-xs uppercase tracking-[0.15em] text-[#4E5C4B] font-semibold">
                  Wayjs Workplace Navigation
                </p>
                <h2 className="text-lg font-semibold text-[#1C211B] mt-1">
                  B2B-kompasser, Bibliotek &amp; Samtal med FALK
                </h2>
                <p className="text-xs text-[#4E5C4B] mt-0.5">
                  Riktning före tempo – arbeta med självledarskap, kommunikation, stresshantering och effektivisering på tre nivåer.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* 1. Individnivå */}
                <div className="bg-[#F4EFE6]/55 border border-[#3D4A3A]/12 rounded-xl p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-1.5">
                    <span className="inline-block text-[11px] font-semibold uppercase tracking-[0.12em] text-[#4E5C4B]">
                      Nivå 1 &middot; Individ
                    </span>
                    <h3 className="text-base font-semibold text-[#1C211B]">
                      Medarbetare &amp; Ledare
                    </h3>
                    <p className="text-xs text-[#1C211B]/85 leading-relaxed">
                      Kalibrera dina fyra B2B-kompasser, gör guidade övningar eller för ett konfidentiellt reflektionssamtal med FALK.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 pt-1">
                    <a
                      href="/?segment=b2b&view=calibration"
                      className="w-full text-center px-3.5 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
                    >
                      Kalibrera B2B-kompasser
                    </a>
                    <a
                      href="/?segment=b2b&view=library"
                      className="w-full text-center px-3.5 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#FAF6EE] transition"
                    >
                      Öppna B2B-biblioteket (8 övningar)
                    </a>
                    <a
                      href="/?segment=b2b&b2b_level=individual"
                      className="w-full text-center px-3.5 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#FAF6EE] transition"
                    >
                      Samtala med FALK (Individ)
                    </a>
                  </div>
                </div>

                {/* 2. Ledningsnivå */}
                <div className="bg-[#F4EFE6]/55 border border-[#3D4A3A]/12 rounded-xl p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-1.5">
                    <span className="inline-block text-[11px] font-semibold uppercase tracking-[0.12em] text-[#4E5C4B]">
                      Nivå 2 &middot; Ledning
                    </span>
                    <h3 className="text-base font-semibold text-[#1C211B]">
                      Chef &amp; Ledningsgrupp
                    </h3>
                    <p className="text-xs text-[#1C211B]/85 leading-relaxed">
                      Fågelperspektiv över teamdynamik, mandat och psykologisk trygghet – med full individsekretess.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 pt-1">
                    <a
                      href="/?segment=b2b&b2b_level=leadership"
                      className="w-full text-center px-3.5 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
                    >
                      Bjud in FALK till ledningssamtal
                    </a>
                    <a
                      href="/?segment=b2b&view=library"
                      className="w-full text-center px-3.5 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#FAF6EE] transition"
                    >
                      Övningar för ledarskap &amp; kommunikation
                    </a>
                    <div className="w-full space-y-1.5">
                      <a
                        href="/moderator?context=b2b&scope=relation"
                        className="block w-full text-center px-3.5 py-2 rounded-xl bg-[#C57B57] text-white text-xs font-medium hover:bg-[#B26B49] transition"
                      >
                        Moderator (relation / privat – alla medlemmar)
                      </a>
                      <a
                        href="/moderator?context=b2b&scope=team_b2b"
                        className="block w-full text-center px-3.5 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
                      >
                        Organisation – Team B2B (alla medlemmar)
                      </a>
                      <p className="text-[11px] text-[#4E5C4B] leading-snug pt-0.5">
                        Moderatorrum kräver aktivt Premium-medlemskap eller giltig rumskod (?room=).
                      </p>
                    </div>
                  </div>
                </div>

                {/* 3. Företagsnivå */}
                <div className="bg-[#F4EFE6]/55 border border-[#3D4A3A]/12 rounded-xl p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-1.5">
                    <span className="inline-block text-[11px] font-semibold uppercase tracking-[0.12em] text-[#4E5C4B]">
                      Nivå 3 &middot; Företag
                    </span>
                    <h3 className="text-base font-semibold text-[#1C211B]">
                      Organisation &amp; Kultur
                    </h3>
                    <p className="text-xs text-[#1C211B]/85 leading-relaxed">
                      Systemperspektiv på kultur, hållbar energi och gemensam kompass utifrån anonymiserat gruppunderlag.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 pt-1">
                    <a
                      href="/?segment=b2b&b2b_level=company"
                      className="w-full text-center px-3.5 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
                    >
                      Bjud in FALK till organisationssamtal
                    </a>
                    <a
                      href="/?segment=b2b&view=library"
                      className="w-full text-center px-3.5 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#FAF6EE] transition"
                    >
                      Övningar för stresshantering &amp; flöde
                    </a>
                  </div>
                </div>
              </div>
            </section>

            {/* Aggregerad kompassanalys */}
            <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#4E5C4B]/10 pb-4">
                <div>
                  <h2 className="text-lg font-semibold text-[#1C211B]">
                    Aggregerad kompassöversikt
                  </h2>
                  <p className="text-xs text-[#4E5C4B] mt-0.5">
                    Fågelperspektiv över riktning, balans och välmående på gruppnivå
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <label htmlFor="dept-filter" className="text-xs font-medium text-[#4E5C4B]">
                    Avdelning / Enhet:
                  </label>
                  <select
                    id="dept-filter"
                    value={departmentFilter}
                    onChange={(e) => handleDepartmentChange(e.target.value)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B] focus:outline-none focus:border-[#4E5C4B]"
                  >
                    <option value="">Hela organisationen</option>
                    {availableDepartments.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {loadingData ? (
                <p className="text-sm text-[#4E5C4B] py-6">Hämtar anonymiserad kompassdata...</p>
              ) : !parsedMetrics.kThresholdMet ? (
                <div className="bg-[#F4EFE6]/60 border border-[#3D4A3A]/15 rounded-xl p-6 text-center space-y-2">
                  <p className="text-sm font-semibold text-[#1C211B]">
                    Anonymitetsspärr aktiv (färre än {parsedMetrics.minK} aktiva deltagare)
                  </p>
                  <p className="text-xs text-[#4E5C4B] max-w-lg mx-auto leading-relaxed">
                    Det valda urvalet har för närvarande {parsedMetrics.participantCount} aktiva
                    deltagare. Minst {parsedMetrics.minK} deltagare krävs innan genomsnittsvärden
                    beräknas och visas.
                  </p>
                </div>
              ) : parsedMetrics.metrics.length === 0 ? (
                <div className="bg-[#F4EFE6]/60 border border-[#3D4A3A]/15 rounded-xl p-6 text-center">
                  <p className="text-sm text-[#4E5C4B]">
                    Anonymitetskravet är uppfyllt ({parsedMetrics.participantCount} aktiva
                    deltagare), men inga kompasskalibreringar har registrerats ännu.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <p className="text-xs text-[#4E5C4B]">
                    Underlag: <strong className="text-[#1C211B]">{parsedMetrics.participantCount}</strong>{" "}
                    aktiva deltagare {departmentFilter ? `inom ${departmentFilter}` : "i organisationen"}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {parsedMetrics.metrics.map((item) => {
                      const pct = Math.max(0, Math.min(100, Math.round(item.value * 10)));
                      return (
                        <div
                          key={item.key}
                          className="bg-white/80 border border-[#3D4A3A]/12 rounded-xl p-4 space-y-2"
                        >
                          <div className="flex items-center justify-between text-sm">
                            <span className="font-medium text-[#1C211B]">{item.label}</span>
                            <span className="font-semibold text-[#4E5C4B]">
                              {item.value.toFixed(1)} / 10
                            </span>
                          </div>
                          <div className="w-full h-2.5 bg-[#F4EFE6] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#4E5C4B] rounded-full transition-all duration-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          </>
        )}
          </div>
        )}

        {(b2bNavTab === "matningar" || b2bNavTab === "alla") && (
          <div id="matningar" className="space-y-8">
            {/* Redigerbar pulsmätarmodul: utskick till Påminnelser eller gemensam session */}
        <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#4E5C4B]/10 pb-4">
            <div>
              <p className="text-xs uppercase tracking-[0.15em] text-[#4E5C4B] font-semibold">
                PULSMÄTNING &amp; PÅMINNELSER
              </p>
              <h2 className="text-lg font-semibold text-[#1C211B] mt-1">
                Redigerbar pulsmätning för team &amp; medarbetare
              </h2>
              <p className="text-xs text-[#4E5C4B] mt-0.5">
                Anpassa frågorna, skicka ut till mottagarnas Påminnelser i högra menyn eller kör en gemensam pulssession direkt.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setJointPulseOpen((prev) => !prev)}
              className="px-4 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
            >
              {jointPulseOpen ? "Dölj gemensam session" : "Starta gemensam session"}
            </button>
          </div>

          <form onSubmit={handleDispatchPulseToReminders} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#4E5C4B] mb-1">
                  Rubrik på pulsmätning
                </label>
                <input
                  type="text"
                  value={pulseTitle}
                  onChange={(e) => setPulseTitle(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#4E5C4B]">
                  Frågor i pulsmätningen (redigerbara)
                </label>
                {pulseQuestions.map((q, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-[#4E5C4B] w-5">{idx + 1}.</span>
                    <input
                      type="text"
                      value={q}
                      onChange={(e) => handleUpdatePulseQuestion(idx, e.target.value)}
                      className="flex-1 px-3 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                    />
                    {pulseQuestions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemovePulseQuestion(idx)}
                        className="px-2.5 py-2 rounded-xl border border-[#C57B57]/40 text-xs text-[#8F3519] hover:bg-[#C57B57]/10"
                      >
                        Ta bort
                      </button>
                    )}
                  </div>
                ))}
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={newPulseQuestion}
                    onChange={(e) => setNewPulseQuestion(e.target.value)}
                    placeholder="Lägg till ny fråga..."
                    className="flex-1 px-3 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                  />
                  <button
                    type="button"
                    onClick={handleAddPulseQuestion}
                    className="px-3.5 py-2 rounded-xl bg-[#F4EFE6] border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/80"
                  >
                    + Lägg till fråga
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 bg-[#F4EFE6]/55 border border-[#3D4A3A]/12 rounded-xl p-4 space-y-3.5">
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#4E5C4B]">
                Utskick till Påminnelser (höger meny)
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4E5C4B] mb-1">Frekvens</label>
                  <select
                    value={pulseFrequency}
                    onChange={(e) => setPulseFrequency(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                  >
                    <option value="once">Engångsutskick</option>
                    <option value="weekly">Veckovis</option>
                    <option value="daily">Dagligen</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4E5C4B] mb-1">Påminnelsetid (valfri)</label>
                  <input
                    type="datetime-local"
                    value={pulseRemindAt}
                    onChange={(e) => setPulseRemindAt(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1C211B]">
                  <input
                    type="checkbox"
                    checked={pulseTargetAll}
                    onChange={(e) => setPulseTargetAll(e.target.checked)}
                    className="accent-[#4E5C4B]"
                  />
                  Skicka till alla aktiva medlemmar i organisationen
                </label>

                {!pulseTargetAll && (
                  <div className="max-h-28 overflow-y-auto rounded-xl bg-white/80 border border-[#3D4A3A]/15 p-2 space-y-1">
                    {members
                      .filter((m) => m.status === "active")
                      .map((m) => {
                        const uid = m.user_id;
                        const checked = selectedPulseMemberIds.includes(uid);
                        return (
                          <label key={m.id} className="flex items-center gap-2 text-xs text-[#1C211B]">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedPulseMemberIds((prev) =>
                                  e.target.checked ? [...prev, uid] : prev.filter((x) => x !== uid)
                                );
                              }}
                              className="accent-[#4E5C4B]"
                            />
                            <span className="truncate">{m.email || uid.slice(0, 8)}</span>
                          </label>
                        );
                      })}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={dispatchingPulse || !isOrgAdmin}
                className="w-full py-2.5 px-4 rounded-xl bg-[#C57B57] text-white text-xs font-semibold hover:bg-[#B26B48] transition disabled:opacity-50"
              >
                {!isOrgAdmin
                  ? "Endast Organisationsadmin kan skicka ut"
                  : dispatchingPulse
                  ? "Skickar till Påminnelser..."
                  : "Skicka ut till Påminnelser"}
              </button>
            </div>
          </form>

          {jointPulseOpen && (
            <div className="mt-4 rounded-xl border border-[#4E5C4B]/25 bg-white/85 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#1C211B]">
                  Gemensam pulsmätningssession: {pulseTitle || "Pulsmätning"}
                </h3>
                <span className="text-[11px] text-[#4E5C4B]">Tillsammans i session</span>
              </div>
              <div className="space-y-2.5">
                {pulseQuestions.map((q, idx) => (
                  <div key={idx} className="space-y-1">
                    <label className="block text-xs font-medium text-[#1C211B]">
                      {idx + 1}. {q}
                    </label>
                    <input
                      type="text"
                      value={jointPulseAnswers[idx] || ""}
                      onChange={(e) =>
                        setJointPulseAnswers((prev) => ({ ...prev, [idx]: e.target.value }))
                      }
                      placeholder="Skriv gemensam reflektion eller svar..."
                      className="w-full px-3 py-2 rounded-lg bg-[#FAF7F0] border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                    />
                  </div>
                ))}
              </div>
              <div>
                <label className="block text-xs font-medium text-[#4E5C4B] mb-1">
                  Gemensamma anteckningar / nästa steg
                </label>
                <textarea
                  rows={2}
                  value={jointPulseNotes}
                  onChange={(e) => setJointPulseNotes(e.target.value)}
                  placeholder="Vad kommer ni överens om efter denna gemensamma pulsmätning?"
                  className="w-full px-3 py-2 rounded-lg bg-[#FAF7F0] border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleGenerateJointPulseSummary}
                  className="px-4 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
                >
                  Sammanställ gemensam session
                </button>
              </div>
              {jointPulseSummary && (
                <pre className="whitespace-pre-wrap rounded-xl bg-[#F2ECE0] border border-[#3D4A3A]/15 p-3 text-xs text-[#1C211B] font-sans">
                  {jointPulseSummary}
                </pre>
              )}
            </div>
          )}
        </section>

        {/* Gemensamt enkätverktyg: Trygghetsenkät & Arbetsmiljöenkät */}
        <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 border-b border-[#4E5C4B]/10 pb-3">
            <div>
              <h2 className="text-base font-semibold text-[#1C211B]">
                Enkätverktyg · Trygghet &amp; Arbetsmiljö
              </h2>
              <p className="text-xs text-[#4E5C4B] mt-0.5">
                Samlat verktyg för trygghets- och arbetsmiljöenkät med validering, förlopp och spara/fortsätt-utkast.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "both", label: "Trygghet & Arbetsmiljö" },
                  { id: "safety", label: "Trygghetsenkät" },
                  { id: "work_env", label: "Arbetsmiljöenkät" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSurveyTrack(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                    surveyTrack === tab.id
                      ? "bg-[#3D4A3A] text-white border-[#4E5C4B]"
                      : "bg-white text-[#1C211B] border-[#4E5C4B]/25 hover:bg-[#F4EFE6]/60"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setSafetyQuestions([...defaultSafetyQuestions]);
                  setWorkEnvQuestions([...defaultWorkEnvQuestions]);
                  setSurveyValidationRules({});
                  setSurveyDraftAnswers({});
                  setSafetyStatusMsg(null);
                }}
                className="px-2.5 py-1 rounded-lg border border-[#4E5C4B]/25 bg-white text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
              >
                Återställ standard
              </button>
            </div>
          </div>

          {(() => {
            const activeList =
              surveyTrack === "safety"
                ? safetyQuestions
                : surveyTrack === "work_env"
                  ? workEnvQuestions
                  : [...safetyQuestions, ...workEnvQuestions];
            const setActiveList = (
              updater: string[] | ((prev: string[]) => string[])
            ) => {
              const resolveNext = (prev: string[]) =>
                typeof updater === "function" ? updater(prev) : updater;
              if (surveyTrack === "work_env") {
                setWorkEnvQuestions((prev) => resolveNext(prev));
              } else {
                setSafetyQuestions((prev) => resolveNext(prev));
              }
            };
            const filledCount = activeList.filter((q) => q.trim().length > 0).length;
            const progressPct =
              activeList.length > 0 ? Math.round((filledCount / activeList.length) * 100) : 0;

            const validateSample = (idx: number, val: string): string | null => {
              const rule = surveyValidationRules[idx] || { required: false, format: "none" as const };
              const trimmed = val.trim();
              if (rule.required && !trimmed) {
                return "Obligatoriskt fält saknar värde.";
              }
              if (!trimmed) return null;
              if (rule.format === "email") {
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
                  return "Ange en giltig e-postadress.";
                }
              } else if (rule.format === "number" || rule.format === "range") {
                const num = Number(trimmed.replace(",", "."));
                if (Number.isNaN(num)) {
                  return "Ange ett giltigt nummer.";
                }
                const minN = rule.minVal !== undefined && rule.minVal !== "" ? Number(rule.minVal) : null;
                const maxN = rule.maxVal !== undefined && rule.maxVal !== "" ? Number(rule.maxVal) : null;
                if (minN !== null && !Number.isNaN(minN) && num < minN) {
                  return `Värdet måste vara minst ${minN}.`;
                }
                if (maxN !== null && !Number.isNaN(maxN) && num > maxN) {
                  return `Värdet får vara högst ${maxN}.`;
                }
              }
              return null;
            };

            return (
              <form
                onSubmit={(e) => {
                  for (let i = 0; i < activeList.length; i += 1) {
                    const err = validateSample(i, surveyDraftAnswers[i] || "");
                    if (err) {
                      e.preventDefault();
                      setSafetyStatusMsg(`Fråga ${i + 1}: ${err}`);
                      return;
                    }
                  }
                  void handleDispatchSafetySurvey(e);
                }}
                className="space-y-3.5"
              >
                <div className="rounded-xl border border-[#3D4A3A]/12 bg-white/85 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="space-y-1 flex-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#1C211B]">
                        Förlopp: {filledCount}/{activeList.length} frågor klara ({progressPct}%)
                      </span>
                      <span className="text-[11px] text-[#4E5C4B]">
                        Spår: {surveyTrack === "both" ? "Trygghet + Arbetsmiljö" : surveyTrack === "work_env" ? "Arbetsmiljö" : "Trygghet"}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[#F4EFE6] overflow-hidden">
                      <div
                        className="h-full bg-[#4E5C4B] transition-all"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        window.localStorage.setItem(
                          "falk_b2b_survey_draft_v1",
                          JSON.stringify({
                            surveyTrack,
                            title: safetyTitle,
                            safetyQuestions,
                            workEnvQuestions,
                            rules: surveyValidationRules,
                            draftAnswers: surveyDraftAnswers,
                            frequency: safetyFrequency,
                            remindAt: safetyRemindAt,
                            savedAt: new Date().toISOString().slice(0, 16).replace("T", " "),
                          })
                        );
                        setSafetyStatusMsg("Utkast sparat (Spara och fortsätt). Du kan återvända när som helst.");
                      } catch {
                        setSafetyStatusMsg("Kunde inte spara utkast lokalt.");
                      }
                    }}
                    className="shrink-0 px-3 py-1.5 rounded-lg border border-[#4E5C4B]/30 bg-[#FAF6EE] text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
                  >
                    Spara och fortsätt
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#1C211B] mb-1">
                      Rubrik på enkät
                    </label>
                    <input
                      type="text"
                      value={safetyTitle}
                      onChange={(e) => setSafetyTitle(e.target.value)}
                      className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-1.5 text-xs text-[#1C211B]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#1C211B] mb-1">
                      Frekvens
                    </label>
                    <select
                      value={safetyFrequency}
                      onChange={(e) =>
                        setSafetyFrequency(e.target.value as "once" | "weekly" | "monthly")
                      }
                      className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-1.5 text-xs text-[#1C211B]"
                    >
                      <option value="once">Engångsutskick</option>
                      <option value="weekly">Varje vecka</option>
                      <option value="monthly">Varje månad</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#1C211B] mb-1">
                      Påminnelsetid (valfritt)
                    </label>
                    <input
                      type="datetime-local"
                      value={safetyRemindAt}
                      onChange={(e) => setSafetyRemindAt(e.target.value)}
                      className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-1.5 text-xs text-[#1C211B]"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#1C211B]">
                      Frågor ({activeList.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveList((prev) => [...prev, ""])}
                      className="px-2.5 py-1 rounded-lg border border-[#4E5C4B]/25 bg-white text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
                    >
                      + Lägg till fråga
                    </button>
                  </div>

                  <div className="space-y-2">
                    {activeList.map((q, idx) => {
                      const rule = surveyValidationRules[idx] || { required: false, format: "none" as const };
                      const sampleVal = surveyDraftAnswers[idx] || "";
                      const sampleErr = validateSample(idx, sampleVal);
                      return (
                        <div
                          key={idx}
                          className="rounded-xl border border-[#3D4A3A]/12 bg-white/80 p-2.5 space-y-2"
                        >
                          <div className="flex flex-wrap xl:flex-nowrap items-center gap-2 min-w-0">
                            <span className="text-[11px] font-semibold text-[#4E5C4B] w-5 shrink-0">
                              {idx + 1}.
                            </span>
                            <input
                              type="text"
                              value={q}
                              onChange={(e) => {
                                const next = [...activeList];
                                next[idx] = e.target.value;
                                setActiveList(next);
                              }}
                              placeholder="Skriv enkätfråga..."
                              className="min-w-0 flex-1 rounded-lg border border-[#4E5C4B]/25 bg-white px-2.5 py-1.5 text-xs text-[#1C211B]"
                            />
                            <select
                              aria-label={`Valideringsformat ${idx + 1}`}
                              value={rule.format}
                              onChange={(e) => {
                                const fmt = e.target.value as "none" | "email" | "number" | "range";
                                setSurveyValidationRules((prev) => ({
                                  ...prev,
                                  [idx]: { ...rule, format: fmt },
                                }));
                              }}
                              className="shrink-0 rounded-lg border border-[#4E5C4B]/25 bg-white px-2 py-1.5 text-xs text-[#1C211B]"
                            >
                              <option value="none">Format: Valfritt</option>
                              <option value="email">E-post</option>
                              <option value="number">Nummer</option>
                              <option value="range">Intervall (min–max)</option>
                            </select>
                            {rule.format === "range" && (
                              <div className="flex items-center gap-1 shrink-0">
                                <input
                                  type="text"
                                  value={rule.minVal || ""}
                                  onChange={(e) =>
                                    setSurveyValidationRules((prev) => ({
                                      ...prev,
                                      [idx]: { ...rule, minVal: e.target.value },
                                    }))
                                  }
                                  placeholder="Min"
                                  aria-label={`Minvärde fråga ${idx + 1}`}
                                  className="w-14 rounded-lg border border-[#4E5C4B]/25 bg-white px-2 py-1 text-xs text-[#1C211B]"
                                />
                                <input
                                  type="text"
                                  value={rule.maxVal || ""}
                                  onChange={(e) =>
                                    setSurveyValidationRules((prev) => ({
                                      ...prev,
                                      [idx]: { ...rule, maxVal: e.target.value },
                                    }))
                                  }
                                  placeholder="Max"
                                  aria-label={`Maxvärde fråga ${idx + 1}`}
                                  className="w-14 rounded-lg border border-[#4E5C4B]/25 bg-white px-2 py-1 text-xs text-[#1C211B]"
                                />
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                const nextReq = !rule.required;
                                setSurveyValidationRules((prev) => ({
                                  ...prev,
                                  [idx]: { ...rule, required: nextReq },
                                }));
                                setActiveList((prev) =>
                                  prev.map((item, i) => {
                                    if (i !== idx) return item;
                                    const trimmed = item.trim();
                                    if (nextReq && !trimmed.startsWith("*")) return `* ${trimmed}`;
                                    if (!nextReq && trimmed.startsWith("*")) return trimmed.replace(/^\*\s*/, "");
                                    return item;
                                  })
                                );
                              }}
                              className={`shrink-0 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
                                rule.required || q.trim().startsWith("*")
                                  ? "border-[#4E5C4B] bg-[#3D4A3A] text-white"
                                  : "border-[#4E5C4B]/25 bg-white text-[#1C211B] hover:bg-[#F4EFE6]/60"
                              }`}
                            >
                              {rule.required || q.trim().startsWith("*") ? "Obligatorisk *" : "Valfri"}
                            </button>
                            {activeList.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setActiveList((prev) => prev.filter((_, i) => i !== idx))}
                                className="shrink-0 px-2 py-1.5 rounded-lg border border-red-300 text-xs text-red-700 hover:bg-red-50 transition"
                              >
                                Ta bort
                              </button>
                            )}
                          </div>

                          {(rule.required || rule.format !== "none") && (
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2 pl-7">
                              <input
                                type="text"
                                value={sampleVal}
                                onChange={(e) =>
                                  setSurveyDraftAnswers((prev) => ({ ...prev, [idx]: e.target.value }))
                                }
                                placeholder={
                                  rule.format === "email"
                                    ? "Testa e-postformat (t.ex. namn@foretag.se)..."
                                    : rule.format === "number" || rule.format === "range"
                                      ? "Testa numeriskt värde..."
                                      : "Skriv obligatoriskt svar/anteckning..."
                                }
                                className="flex-1 rounded-lg border border-[#3D4A3A]/15 bg-[#FAF7F2] px-2.5 py-1 text-xs text-[#1C211B]"
                              />
                              {sampleErr && (
                                <span className="text-[11px] font-medium text-red-700">{sampleErr}</span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1C211B]">
                    <input
                      type="checkbox"
                      checked={safetyTargetAll}
                      onChange={(e) => setSafetyTargetAll(e.target.checked)}
                      className="rounded border-[#4E5C4B]/40"
                    />
                    Skicka till alla aktiva medlemmar i organisationen
                  </label>

                  {!safetyTargetAll && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {members
                        .filter((m) => m.status === "active")
                        .map((m) => {
                          const active = selectedSafetyMemberIds.includes(m.user_id);
                          return (
                            <button
                              key={m.user_id}
                              type="button"
                              onClick={() =>
                                setSelectedSafetyMemberIds((prev) =>
                                  active
                                    ? prev.filter((id) => id !== m.user_id)
                                    : [...prev, m.user_id]
                                )
                              }
                              className={`px-2.5 py-1 rounded-full text-xs border transition ${
                                active
                                  ? "bg-[#3D4A3A] text-white border-[#4E5C4B]"
                                  : "bg-white text-[#1C211B] border-[#4E5C4B]/25"
                              }`}
                            >
                              {m.email || m.user_id}
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>

                {safetyStatusMsg && (
                  <p className="text-xs font-medium text-[#2E5A36] bg-[#E3EFE5] border border-[#2E5A36]/20 rounded-xl px-3 py-2">
                    {safetyStatusMsg}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="submit"
                    disabled={safetyDispatching}
                    className="px-3.5 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] disabled:opacity-50 transition"
                  >
                    {safetyDispatching ? "Skickar ut..." : "Skicka ut enkät till Påminnelser"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const cleanQs = activeList.map((q) => q.trim()).filter(Boolean);
                      if (cleanQs.length === 0) return;
                      const tpl = {
                        id: `${Date.now()}`,
                        title: safetyTitle.trim() || "Enkätmall",
                        questions: cleanQs,
                        savedAt: new Date().toISOString().slice(0, 16).replace("T", " "),
                      };
                      const nextTpls = [tpl, ...surveyTemplates];
                      setSurveyTemplates(nextTpls);
                      try {
                        window.localStorage.setItem(
                          "falk_b2b_survey_templates_v1",
                          JSON.stringify(nextTpls)
                        );
                      } catch {}
                      setSafetyStatusMsg(`Sparade mallen "${tpl.title}" i Arkivet.`);
                    }}
                    className="px-3 py-2 rounded-xl border border-[#4E5C4B]/30 bg-white text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
                  >
                    Spara som mall i Arkiv
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const cleanQs = activeList.map((q) => q.trim()).filter(Boolean);
                      const entry = {
                        id: `${Date.now()}`,
                        title: safetyTitle.trim() || "Enkät",
                        questionsCount: cleanQs.length,
                        deadline: safetyRemindAt || undefined,
                        archivedAt: new Date().toISOString().slice(0, 16).replace("T", " "),
                      };
                      const nextArch = [entry, ...archivedSurveys];
                      setArchivedSurveys(nextArch);
                      try {
                        window.localStorage.setItem(
                          "falk_b2b_archived_surveys_v1",
                          JSON.stringify(nextArch)
                        );
                      } catch {}
                      setSafetyStatusMsg(`Arkiverade enkäten "${entry.title}".`);
                    }}
                    className="px-3 py-2 rounded-xl border border-[#3D4A3A]/15 bg-[#FAF6EE] text-xs font-medium text-[#4E5C4B] hover:text-[#1C211B] transition"
                  >
                    Arkivera enkät
                  </button>
                </div>
              </form>
            );
          })()}
        </section>

          </div>
        )}

        {(b2bNavTab === "samtal" || b2bNavTab === "verktyg" || b2bNavTab === "alla") && (
          <div id="samtal" className="space-y-8">
        {/* Medarbetarsamtal (redigerbara frågor + utskick till Påminnelser + gemensamt genomförande) */}
        <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#1C211B]">
                Medarbetarsamtal
              </h2>
              <p className="text-xs text-[#4E5C4B] mt-0.5">
                Anpassa frågorna, skicka ut underlag till medarbetarnas Påminnelser eller genomför medarbetarsamtalet gemensamt.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setOneOnOneQuestions([...defaultOneOnOneQuestions]);
                  setOneOnOneStatusMsg(null);
                }}
                className="px-3 py-1.5 rounded-xl border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
              >
                Återställ standardfrågor
              </button>
              <button
                type="button"
                onClick={() => setJointOneOnOneOpen((prev) => !prev)}
                className="px-3 py-1.5 rounded-xl border border-[#4E5C4B] text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/70 transition"
              >
                {jointOneOnOneOpen ? "Dölj gemensamt samtal" : "Genomför gemensamt"}
              </button>
            </div>
          </div>

          <form onSubmit={handleDispatchOneOnOne} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#1C211B] mb-1">
                  Rubrik på medarbetarsamtal
                </label>
                <input
                  type="text"
                  value={oneOnOneTitle}
                  onChange={(e) => setOneOnOneTitle(e.target.value)}
                  className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#1C211B] mb-1">
                  Frekvens
                </label>
                <select
                  value={oneOnOneFrequency}
                  onChange={(e) =>
                    setOneOnOneFrequency(e.target.value as "once" | "weekly" | "monthly")
                  }
                  className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
                >
                  <option value="once">Engångsutskick</option>
                  <option value="weekly">Varje vecka</option>
                  <option value="monthly">Varje månad</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#1C211B] mb-1">
                  Påminnelsetid (valfritt)
                </label>
                <input
                  type="datetime-local"
                  value={oneOnOneRemindAt}
                  onChange={(e) => setOneOnOneRemindAt(e.target.value)}
                  className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#1C211B]">
                  Samtalsfrågor ({oneOnOneQuestions.length})
                </span>
                <button
                  type="button"
                  onClick={() => setOneOnOneQuestions((prev) => [...prev, ""])}
                  className="px-3 py-1 rounded-lg border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
                >
                  + Lägg till fråga
                </button>
              </div>

              <div className="space-y-2">
                {oneOnOneQuestions.map((q, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-[#4E5C4B] w-5">
                      {idx + 1}.
                    </span>
                    <input
                      type="text"
                      value={q}
                      onChange={(e) => {
                        const next = [...oneOnOneQuestions];
                        next[idx] = e.target.value;
                        setOneOnOneQuestions(next);
                      }}
                      placeholder="Skriv fråga till medarbetarsamtalet..."
                      className="flex-1 rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
                    />
                    {oneOnOneQuestions.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setOneOnOneQuestions((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="px-2.5 py-2 rounded-xl border border-red-300 text-xs text-red-700 hover:bg-red-50 transition"
                      >
                        Ta bort
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1C211B]">
                <input
                  type="checkbox"
                  checked={oneOnOneTargetAll}
                  onChange={(e) => setOneOnOneTargetAll(e.target.checked)}
                  className="rounded border-[#4E5C4B]/40"
                />
                Skicka till alla aktiva medlemmar i organisationen
              </label>

              {!oneOnOneTargetAll && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {members
                    .filter((m) => m.status === "active")
                    .map((m) => {
                      const active = selectedOneOnOneMemberIds.includes(m.user_id);
                      return (
                        <button
                          key={m.user_id}
                          type="button"
                          onClick={() =>
                            setSelectedOneOnOneMemberIds((prev) =>
                              active
                                ? prev.filter((id) => id !== m.user_id)
                                : [...prev, m.user_id]
                            )
                          }
                          className={`px-3 py-1 rounded-full text-xs border transition ${
                            active
                              ? "bg-[#3D4A3A] text-white border-[#4E5C4B]"
                              : "bg-white text-[#1C211B] border-[#4E5C4B]/25"
                          }`}
                        >
                          {m.email || m.user_id}
                        </button>
                      );
                    })}
                </div>
              )}
            </div>

            {oneOnOneStatusMsg && (
              <p className="text-xs font-medium text-[#2E5A36] bg-[#E3EFE5] border border-[#2E5A36]/20 rounded-xl px-3 py-2">
                {oneOnOneStatusMsg}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={oneOnOneDispatching}
                className="px-4 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] disabled:opacity-50 transition"
              >
                {oneOnOneDispatching
                  ? "Skickar ut..."
                  : "Skicka ut medarbetarsamtal till Påminnelser"}
              </button>
            </div>
          </form>

          {jointOneOnOneOpen && (
            <div className="rounded-2xl border border-[#4E5C4B]/25 bg-white/85 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4E5C4B]">
                  Gemensamt genomförande — {oneOnOneTitle || "Medarbetarsamtal"}
                </h3>
                <button
                  type="button"
                  onClick={() => setJointOneOnOneOpen(false)}
                  className="text-xs text-[#4E5C4B] hover:underline"
                >
                  Stäng
                </button>
              </div>

              <div className="space-y-2.5">
                {oneOnOneQuestions
                  .map((q) => q.trim())
                  .filter(Boolean)
                  .map((q, idx) => (
                    <div key={idx} className="space-y-1">
                      <label className="block text-xs font-medium text-[#1C211B]">
                        {idx + 1}. {q}
                      </label>
                      <input
                        type="text"
                        value={jointOneOnOneAnswers[idx] || ""}
                        onChange={(e) =>
                          setJointOneOnOneAnswers((prev) => ({
                            ...prev,
                            [idx]: e.target.value,
                          }))
                        }
                        placeholder="Anteckna samtalspunkt eller svar gemensamt..."
                        className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-1.5 text-xs text-[#1C211B]"
                      />
                    </div>
                  ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#1C211B] mb-1">
                  Gemensam överenskommelse / nästa steg
                </label>
                <textarea
                  rows={2}
                  value={jointOneOnOneNotes}
                  onChange={(e) => setJointOneOnOneNotes(e.target.value)}
                  placeholder="Skriv överenskomna mål, stöd eller uppföljning..."
                  className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleGenerateJointOneOnOneSummary}
                  className="px-4 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
                >
                  Sammanställ medarbetarsamtal
                </button>
                {jointOneOnOneSummary && (
                  <button
                    type="button"
                    onClick={handleCopyOneOnOneSummary}
                    className="px-3.5 py-2 rounded-xl border border-[#4E5C4B]/30 text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
                  >
                    {copiedOneOnOneSummary ? "Kopierat!" : "Kopiera sammanfattning"}
                  </button>
                )}
              </div>

              {jointOneOnOneSummary && (
                <pre className="whitespace-pre-wrap rounded-xl bg-[#F2ECE0] border border-[#3D4A3A]/15 p-3 text-xs text-[#1C211B] font-sans">
                  {jointOneOnOneSummary}
                </pre>
              )}
            </div>
          )}
        </section>

        {/* 1. Uppföljning & Åtgärdsflöden: Mallbibliotek + Handlingspunkter */}
        <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-[#1C211B]">
              Mallbibliotek & uppföljningsflöde
            </h2>
            <p className="text-xs text-[#4E5C4B] mt-0.5">
              Ladda färdiga mallar in i dina moduler och följ upp konkreta handlingspunkter efter samtal och enkäter.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl border border-[#3D4A3A]/15 bg-white/80 p-3.5 space-y-2">
              <p className="text-xs font-semibold text-[#1C211B]">Kvartalsvis trygghetskoll</p>
              <p className="text-[11px] text-[#4E5C4B]">
                Fokuserar på psykologisk trygghet, öppen dialog och tidig riskhantering.
              </p>
              <button
                type="button"
                onClick={() =>
                  handleApplyTemplateToSafety(
                    [
                      "Hur tryggt känns det att lyfta invändningar eller misstag utan rädsla för repressalier?",
                      "Hur väl fungerar samarbetet och stödet när tempot skruvas upp?",
                      "Vilken förbättring skulle stärka tryggheten i teamet mest nästa kvartal?",
                    ],
                    "Kvartalsvis trygghetskoll"
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#3D4A3A] text-white text-[11px] font-medium hover:bg-[#2D382B] transition"
              >
                Använd i Trygghetsenkät
              </button>
            </div>

            <div className="rounded-xl border border-[#3D4A3A]/15 bg-white/80 p-3.5 space-y-2">
              <p className="text-xs font-semibold text-[#1C211B]">Utvecklings- & 1-på-1-mall</p>
              <p className="text-[11px] text-[#4E5C4B]">
                Ger struktur för energi, riktning, stödbehov och gemensamma nästa steg.
              </p>
              <button
                type="button"
                onClick={() =>
                  handleApplyTemplateToOneOnOne(
                    [
                      "Vad har gett dig mest energi och meningsfullhet i arbetet den senaste tiden?",
                      "Vilka resultat eller lärdomar vill du lyfta fram från perioden som gått?",
                      "Vad behöver du från mig som chef eller från teamet framåt?",
                    ],
                    "Utvecklingssamtal (1-på-1)"
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#3D4A3A] text-white text-[11px] font-medium hover:bg-[#2D382B] transition"
              >
                Använd i Medarbetarsamtal
              </button>
            </div>

            <div className="rounded-xl border border-[#3D4A3A]/15 bg-white/80 p-3.5 space-y-2">
              <p className="text-xs font-semibold text-[#1C211B]">Veckopuls: Riktning & energi</p>
              <p className="text-[11px] text-[#4E5C4B]">
                Snabb avstämning av prioriteringar och balans inför veckan.
              </p>
              <button
                type="button"
                onClick={() =>
                  handleApplyTemplateToPulse(
                    [
                      "Hur tydliga är prioriteringarna för dig just nu?",
                      "Hur känns balansen mellan belastning och återhämtning denna vecka?",
                    ],
                    "Veckopuls – Riktning & balans"
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#3D4A3A] text-white text-[11px] font-medium hover:bg-[#2D382B] transition"
              >
                Använd i Pulsmätning
              </button>
            </div>
          </div>

          <div className="border-t border-[#3D4A3A]/12 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#1C211B]">
                Handlingspunkter & uppföljning ({b2bActionItems.filter((a) => !a.done).length} öppna)
              </span>
              <span className="text-[11px] text-[#4E5C4B]">
                Aggregerad status: {activeMemberCount} aktiva medlemmar i organisationen
              </span>
            </div>

            <form onSubmit={handleAddActionItem} className="flex flex-col sm:flex-row gap-2">
              <select
                value={newActionSource}
                onChange={(e) => setNewActionSource(e.target.value)}
                className="rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
              >
                <option value="Medarbetarsamtal">Medarbetarsamtal</option>
                <option value="Trygghetsenkät">Trygghetsenkät</option>
                <option value="Lönesamtal">Lönesamtal</option>
                <option value="Pulsmätning">Pulsmätning</option>
              </select>
              <input
                type="text"
                value={newActionText}
                onChange={(e) => setNewActionText(e.target.value)}
                placeholder="Lägg till ny handlingspunkt eller uppföljningssteg..."
                className="flex-1 rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl border border-[#4E5C4B]/30 bg-white text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
              >
                + Lägg till åtgärd
              </button>
            </form>

            <div className="space-y-2">
              {b2bActionItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#3D4A3A]/12 bg-white/75 px-3 py-2"
                >
                  <label className="flex items-center gap-2.5 text-xs text-[#1C211B] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={() =>
                        setB2bActionItems((prev) =>
                          prev.map((a) => (a.id === item.id ? { ...a, done: !a.done } : a))
                        )
                      }
                      className="rounded border-[#4E5C4B]/40"
                    />
                    <span className={item.done ? "line-through text-[#4E5C4B]" : ""}>
                      {item.text}
                    </span>
                  </label>
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#EFE7D6] text-[#4E5C4B] shrink-0">
                    {item.source}
                  </span>
                </div>
              ))}
            </div>

            {followupStatusMsg && (
              <p className="text-xs font-medium text-[#2E5A36] bg-[#E3EFE5] border border-[#2E5A36]/20 rounded-xl px-3 py-2">
                {followupStatusMsg}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={followupDispatching || !isOrgAdmin}
                onClick={handleDispatchFollowupReminders}
                className="px-4 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] disabled:opacity-50 transition"
              >
                {!isOrgAdmin
                  ? "Endast org_admin kan skicka uppföljning"
                  : followupDispatching
                    ? "Skickar uppföljning..."
                    : "Skicka handlingspunkter till Påminnelser"}
              </button>
            </div>
          </div>
        </section>

        {/* 2. Ledarskaps- & Chefstöd i Vardagen: Situationsguider + 30-90 dagars onboarding */}
        <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#1C211B]">
                Ledarskaps- & chefstöd i vardagen
              </h2>
              <p className="text-xs text-[#4E5C4B] mt-0.5">
                Samtalsguider för känsliga lägen och tydlig 30–90-dagarsstruktur för nya medarbetare och roller.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {(["30d", "60d", "90d"] as const).map((stage) => (
                <button
                  key={stage}
                  type="button"
                  onClick={() => setOnboardingStage(stage)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition ${
                    onboardingStage === stage
                      ? "bg-[#3D4A3A] text-white border-[#4E5C4B]"
                      : "bg-white text-[#1C211B] border-[#4E5C4B]/25"
                  }`}
                >
                  {stage === "30d" ? "Dag 30" : stage === "60d" ? "Dag 60" : "Dag 90"}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {leaderGuides.map((guide) => (
              <button
                key={guide.id}
                type="button"
                onClick={() => setSelectedGuideId(guide.id)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-medium border transition ${
                  selectedGuideId === guide.id
                    ? "bg-[#3D4A3A] text-white border-[#4E5C4B]"
                    : "bg-white text-[#1C211B] border-[#4E5C4B]/25"
                }`}
              >
                {guide.title}
              </button>
            ))}
          </div>

          {(() => {
            const guide = leaderGuides.find((g) => g.id === selectedGuideId) || leaderGuides[0];
            return (
              <div className="rounded-xl border border-[#3D4A3A]/15 bg-white/85 p-4 space-y-3">
                <div>
                  <h3 className="text-xs font-semibold text-[#1C211B]">{guide.title}</h3>
                  <p className="text-[11px] text-[#4E5C4B]">{guide.situation}</p>
                </div>
                <ul className="space-y-1.5 text-xs text-[#1C211B] list-disc pl-5">
                  {guide.prompts.map((p, idx) => (
                    <li key={idx}>{p}</li>
                  ))}
                </ul>
                <div>
                  <label className="block text-xs font-medium text-[#1C211B] mb-1">
                    Chefanteckning för vald guide
                  </label>
                  <textarea
                    rows={2}
                    value={guideNotes[guide.id] || ""}
                    onChange={(e) =>
                      setGuideNotes((prev) => ({ ...prev, [guide.id]: e.target.value }))
                    }
                    placeholder="Skriv nyckelpunkter eller förberedelser inför samtalet..."
                    className="w-full rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
                  />
                </div>
              </div>
            );
          })()}

          <div className="rounded-xl border border-[#3D4A3A]/12 bg-[#EFE7D6]/65 p-3.5 text-xs text-[#1C211B]">
            <span className="font-semibold">
              Fokus{" "}
              {onboardingStage === "30d"
                ? "första 30 dagarna"
                : onboardingStage === "60d"
                ? "dag 31–60"
                : "dag 61–90"}
              :{" "}
            </span>
            {onboardingStage === "30d"
              ? "Tydlig introduktion, förväntningar, nyckelkontakter och trygghet att ställa frågor."
              : onboardingStage === "60d"
              ? "Ökat självständigt ansvar, återkoppling på tidiga leveranser och avstämning av arbetsbelastning."
              : "Fullt rollmandat, långsiktiga mål, utvecklingsplan och uppföljning av riktning & trivsel."}
          </div>
        </section>

          </div>
        )}

        {(b2bNavTab === "organisation" || b2bNavTab === "alla") && (
          <div id="organisation" className="space-y-8">
        {/* 3. Organisation, Rollstruktur & Administration + 4. Integritet & Rapportering */}
        <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#1C211B]">
                Organisation, teamindelning & anonymitetsgaranti
              </h2>
              <p className="text-xs text-[#4E5C4B] mt-0.5">
                Överblick av roller, teamtillhörighet och anonymitetströskel (minst 5 personer för teaminsikter).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs text-[#4E5C4B]">Teamfilter:</label>
              <select
                value={selectedTeamFilter}
                onChange={(e) => setSelectedTeamFilter(e.target.value)}
                className="rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-1.5 text-xs text-[#1C211B]"
              >
                <option value="Alla team">Alla team</option>
                <option value="Kärnteam">Kärnteam</option>
                <option value="Leverans & Produkt">Leverans & Produkt</option>
                <option value="Ledning & HR">Ledning & HR</option>
              </select>
            </div>
          </div>

          <div
            className={`rounded-xl border px-4 py-3 text-xs ${
              kAnonymityMet
                ? "bg-[#E3EFE5] border-[#2E5A36]/25 text-[#1E4427]"
                : "bg-[#FBF0DC] border-[#9A6700]/30 text-[#664300]"
            }`}
          >
            <p className="font-semibold">
              {kAnonymityMet
                ? `Anonymitetskrav uppfyllt (${activeMemberCount} aktiva medlemmar – minst 5 personer)`
                : `Anonymitetsspärr aktiv (${activeMemberCount} av minst 5 aktiva medlemmar)`}
            </p>
            <p className="mt-0.5 text-[11px]">
              {kAnonymityMet
                ? "Aggregerade teaminsikter kan visas utan att enskilda svar eller profiler kopplas till individer."
                : "Vid färre än 5 personer i ett team eller en mätning visas inga enskilda insiktsprofiler för att skydda medarbetarnas integritet (GDPR/RLS & minst 5 personer)."}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-[#3D4A3A]/12 bg-white/80 p-3">
              <p className="text-[11px] text-[#4E5C4B]">Aktiva medlemmar</p>
              <p className="text-lg font-semibold text-[#1C211B] mt-0.5">{activeMemberCount}</p>
            </div>
            <div className="rounded-xl border border-[#3D4A3A]/12 bg-white/80 p-3">
              <p className="text-[11px] text-[#4E5C4B]">Aktiva inbjudningar</p>
              <p className="text-lg font-semibold text-[#1C211B] mt-0.5">
                {invites.filter((i) => i.is_active && i.used_count < i.max_uses).length}
              </p>
            </div>
            <div className="rounded-xl border border-[#3D4A3A]/12 bg-white/80 p-3">
              <p className="text-[11px] text-[#4E5C4B]">Avslutade medlemskap</p>
              <p className="text-lg font-semibold text-[#1C211B] mt-0.5">
                {members.filter((m) => m.status !== "active").length}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[#1C211B]">Medlemmar & roller</p>
            <div className="divide-y divide-[#4E5C4B]/15 rounded-xl border border-[#3D4A3A]/12 bg-white/80">
              {members
                .filter((m) => {
                  const team = memberTeams[m.user_id] || "Kärnteam";
                  return selectedTeamFilter === "Alla team" || team === selectedTeamFilter;
                })
                .map((m) => {
                  const currentTeam = memberTeams[m.user_id] || "Kärnteam";
                  return (
                    <div
                      key={m.user_id}
                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <p className="font-medium text-[#1C211B]">{m.email || m.user_id}</p>
                        <p className="text-[11px] text-[#4E5C4B]">
                          Roll: {formatRole(m.role)} · Status: {m.status}
                        </p>
                      </div>
                      <select
                        value={currentTeam}
                        onChange={(e) =>
                          setMemberTeams((prev) => ({ ...prev, [m.user_id]: e.target.value }))
                        }
                        className="rounded-lg border border-[#4E5C4B]/25 bg-white px-2.5 py-1 text-xs text-[#1C211B]"
                      >
                        <option value="Kärnteam">Kärnteam</option>
                        <option value="Leverans & Produkt">Leverans & Produkt</option>
                        <option value="Ledning & HR">Ledning & HR</option>
                      </select>
                    </div>
                  );
                })}
            </div>
          </div>

          {reportFormatMsg && (
            <p className="text-xs font-medium text-[#2E5A36] bg-[#E3EFE5] border border-[#2E5A36]/20 rounded-xl px-3 py-2">
              {reportFormatMsg}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleCopyReportText}
              className="px-4 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
            >
              Kopiera samlat B2B-underlag
            </button>
            <button
              type="button"
              onClick={handleDownloadReportJson}
              className="px-4 py-2 rounded-xl border border-[#4E5C4B]/30 bg-white text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
            >
              Ladda ner JSON-underlag
            </button>
          </div>
        </section>

        {/* Skapa inbjudningskod & aktiva koder */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-[#1C211B]">
                    Skapa inbjudningskod
                  </h2>
                  <p className="text-xs text-[#4E5C4B] mt-0.5">
                    Dela koden med medarbetare eller HR-kollegor för aktivering
                  </p>
                </div>

                <form onSubmit={handleCreateInvite} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-[#4E5C4B] mb-1">
                      Roll
                    </label>
                    <select
                      value={inviteRole}
                      disabled={!isOrgAdmin}
                      onChange={(e) => setInviteRole(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B] disabled:opacity-60"
                    >
                      <option value="member">Medarbetare / Deltagare</option>
                      <option value="hr_viewer">HR-analytiker (läsbehörighet)</option>
                      {isOrgAdmin && (
                        <option value="org_admin">Organisationsadministratör</option>
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#4E5C4B] mb-1">
                      Avdelning / Enhet (valfritt)
                    </label>
                    <input
                      type="text"
                      value={inviteDepartment}
                      onChange={(e) => setInviteDepartment(e.target.value)}
                      placeholder="t.ex. Produktutveckling, Ledning"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#4E5C4B] mb-1">
                      Lås till specifik e-post (valfritt)
                    </label>
                    <input
                      type="email"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="Lämna tomt för gruppkod"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#4E5C4B] mb-1">
                        Antal användningar
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={inviteMaxUses}
                        onChange={(e) => setInviteMaxUses(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4E5C4B] mb-1">
                        Giltig (dagar)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={inviteExpiresDays}
                        onChange={(e) => setInviteExpiresDays(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={creatingInvite || !isOrgAdmin}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#C57B57] text-white text-xs font-semibold hover:bg-[#B26B48] transition disabled:opacity-50"
                  >
                    {!isOrgAdmin
                      ? "Endast Organisationsadmin kan skapa koder"
                      : creatingInvite
                        ? "Skapar kod..."
                        : "Generera inbjudningskod"}
                  </button>
                </form>
              </div>

              <div className="lg:col-span-7 bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-[#1C211B]">
                    Inbjudningskoder ({invites.length})
                  </h2>
                  <p className="text-xs text-[#4E5C4B] mt-0.5">
                    Klicka på en kod för att kopiera och dela med deltagare
                  </p>
                </div>

                {invites.length === 0 ? (
                  <p className="text-xs text-[#4E5C4B] py-4">
                    Inga inbjudningskoder har skapats ännu.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                    {invites.map((inv) => (
                      <div
                        key={inv.id}
                        className="bg-white/80 border border-[#3D4A3A]/12 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <code className="text-xs font-bold px-2.5 py-1 rounded-md bg-[#F4EFE6] text-[#1C211B]">
                              {inv.invite_code}
                            </code>
                            <button
                              type="button"
                              onClick={() => handleCopyCode(inv.invite_code)}
                              className="text-xs text-[#4E5C4B] underline hover:text-[#1C211B]"
                            >
                              {copiedCode === inv.invite_code ? "Kopierad" : "Kopiera"}
                            </button>
                          </div>
                          <p className="text-xs text-[#4E5C4B]">
                            {formatRole(inv.role)}
                            {inv.department ? ` • ${inv.department}` : ""}
                            {inv.email ? ` • ${inv.email}` : ""}
                          </p>
                        </div>

                        <div className="text-right text-xs text-[#4E5C4B]">
                          <p className="font-medium text-[#1C211B]">
                            {inv.used_count} / {inv.max_uses} använda
                          </p>
                          <p>
                            {inv.is_active ? "Aktiv" : "Inaktiv"}
                            {inv.expires_at
                              ? ` • Utgår ${new Date(inv.expires_at).toLocaleDateString("sv-SE")}`
                              : ""}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Medlemslista */}
            <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-[#1C211B]">
                  Organisationsmedlemmar ({members.length})
                </h2>
                <p className="text-xs text-[#4E5C4B] mt-0.5">
                  Hantera roller, avdelningstillhörighet och aktiva licenssäten
                </p>
              </div>

              {members.length === 0 ? (
                <p className="text-xs text-[#4E5C4B] py-4">
                  Inga medlemmar registrerade ännu.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#3D4A3A]/12 text-xs text-[#4E5C4B]">
                        <th className="py-2.5 pr-4 font-semibold">Deltagare</th>
                        <th className="py-2.5 px-4 font-semibold">Roll</th>
                        <th className="py-2.5 px-4 font-semibold">Avdelning</th>
                        <th className="py-2.5 px-4 font-semibold">Status</th>
                        <th className="py-2.5 pl-4 font-semibold text-right">Åtgärd</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#4E5C4B]/10 text-xs">
                      {members.map((m) => {
                        const isEditing = editingMemberId === m.id;
                        const isSelf = isSelfMember(m);
                        const isTargetAdmin = m.role === "org_admin";
                        const isLastAdmin = isTargetAdmin && activeAdminCount <= 1;
                        const roleLocked = isTargetAdmin && (isSelf || isLastAdmin);
                        const canManageRow = isOrgAdmin;
                        const canRevokeRow = isOrgAdmin && !isSelf && !isLastAdmin;

                        return (
                          <tr key={m.id} className="hover:bg-white/40">
                            <td className="py-3 pr-4">
                              <div className="flex items-center gap-2">
                                <p className="font-medium text-[#1C211B]">
                                  {m.email || `Användare ${m.user_id.slice(0, 8)}...`}
                                </p>
                                {isSelf && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#4E5C4B]/15 text-[#1C211B] font-semibold">
                                    Du
                                  </span>
                                )}
                              </div>
                              {m.joined_at && (
                                <p className="text-[11px] text-[#4E5C4B]">
                                  Ansluten {new Date(m.joined_at).toLocaleDateString("sv-SE")}
                                </p>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              {isEditing ? (
                                <div className="space-y-1">
                                  <select
                                    value={editRole}
                                    disabled={roleLocked}
                                    onChange={(e) => setEditRole(e.target.value)}
                                    className="px-2 py-1 rounded bg-white border border-[#4E5C4B]/30 text-xs disabled:opacity-60"
                                  >
                                    <option value="member">Medarbetare / Deltagare</option>
                                    <option value="hr_viewer">HR-analytiker</option>
                                    <option value="org_admin">Organisationsadmin</option>
                                  </select>
                                  {roleLocked && (
                                    <p className="text-[10px] text-[#4E5C4B]">
                                      Skyddad högsta roll
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  <span>{formatRole(m.role)}</span>
                                  {isTargetAdmin && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#4E5C4B]/10 text-[#4E5C4B] font-medium">
                                      Högsta nivå
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              {isEditing ? (
                                <input
                                  type="text"
                                  value={editDepartment}
                                  onChange={(e) => setEditDepartment(e.target.value)}
                                  placeholder="Avdelning"
                                  className="px-2 py-1 rounded bg-white border border-[#4E5C4B]/30 text-xs w-36"
                                />
                              ) : (
                                m.department || "—"
                              )}
                            </td>

                            <td className="py-3 px-4">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                  m.status === "active"
                                    ? "bg-[#A8BFA1]/45 text-[#1C211B]"
                                    : "bg-[#C57B57]/25 text-[#6E2712]"
                                }`}
                              >
                                {m.status === "active" ? "Aktiv" : "Återkallad"}
                              </span>
                            </td>

                            <td className="py-3 pl-4 text-right space-x-2">
                              {m.status === "active" && (
                                <>
                                  {!canManageRow ? (
                                    <span className="text-[11px] text-[#4E5C4B]">
                                      Läsbehörighet
                                    </span>
                                  ) : isEditing ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={savingMember}
                                        onClick={() => handleSaveMember(m.id)}
                                        className="px-2.5 py-1 rounded bg-[#3D4A3A] text-white font-medium hover:bg-[#2D382B]"
                                      >
                                        {savingMember ? "Sparar..." : "Spara"}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingMemberId(null)}
                                        className="px-2 py-1 rounded border border-[#4E5C4B]/30 text-[#4E5C4B]"
                                      >
                                        Avbryt
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => startEditMember(m)}
                                        className="px-2.5 py-1 rounded border border-[#4E5C4B]/30 text-[#1C211B] hover:bg-[#4E5C4B]/10"
                                      >
                                        Ändra
                                      </button>
                                      {canRevokeRow && (
                                        <button
                                          type="button"
                                          disabled={revokingMemberId === m.id}
                                          onClick={() => handleRevokeMember(m)}
                                          className="px-2.5 py-1 rounded border border-[#C57B57]/50 text-[#8F3519] hover:bg-[#C57B57]/15"
                                        >
                                          {revokingMemberId === m.id ? "..." : "Återkalla"}
                                        </button>
                                      )}
                                    </>
                                  )}
                                </>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
      
        {/* Rollväxlad lönesamtalsmodul med redigerbara frågor */}
        <section className="mt-8 rounded-2xl border border-[#3D4A3A]/15 bg-[#FAF6EE] p-6 space-y-5 text-[#1C211B]">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#4E5C4B]/10 pb-4">
            <div>
              <p className="text-xs uppercase tracking-[0.15em] text-[#4E5C4B] font-semibold">
                LÖNESAMTAL &amp; FÖRBEREDELSE
              </p>
              <h2 className="text-lg font-semibold text-[#1C211B] mt-1">
                Lönesamtalsmodul för arbetsgivare &amp; medarbetare
              </h2>
              <p className="text-xs text-[#4E5C4B] mt-0.5">
                Växla roll, redigera förinställda frågor, lägg till egna samtalsfrågor och förbered ett tydligt underlag inför samtalet.
              </p>
            </div>

            <div className="inline-flex rounded-xl bg-[#F4EFE6] p-1 border border-[#3D4A3A]/15">
              <button
                type="button"
                onClick={() => setSalaryRole("employer")}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition ${
                  salaryRole === "employer"
                    ? "bg-[#3D4A3A] text-white "
                    : "text-[#1C211B] hover:bg-white/50"
                }`}
              >
                Arbetsgivare / Chef
              </button>
              <button
                type="button"
                onClick={() => setSalaryRole("employee")}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition ${
                  salaryRole === "employee"
                    ? "bg-[#3D4A3A] text-white "
                    : "text-[#1C211B] hover:bg-white/50"
                }`}
              >
                Medarbetare
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[#4E5C4B]">
                Frågor &amp; reflektioner — {salaryRole === "employer" ? "Arbetsgivare / Chef" : "Medarbetare"}
              </span>
              <button
                type="button"
                onClick={handleResetSalaryQuestions}
                className="text-xs font-medium text-[#4E5C4B] underline hover:text-[#1C211B]"
              >
                Återställ förinställda frågor
              </button>
            </div>

            {salaryQuestions[salaryRole].map((q, idx) => (
              <div
                key={`${salaryRole}-${idx}`}
                className="rounded-xl border border-[#3D4A3A]/12 bg-white/80 p-3.5 space-y-2"
              >
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#4E5C4B] w-5">{idx + 1}.</span>
                  <input
                    type="text"
                    value={q}
                    onChange={(e) => handleUpdateSalaryQuestion(idx, e.target.value)}
                    aria-label={`Lönesamtalsfråga ${idx + 1}`}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B]"
                  />
                  {salaryQuestions[salaryRole].length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveSalaryQuestion(idx)}
                      className="px-2.5 py-1.5 rounded-lg border border-[#C57B57]/40 text-xs text-[#8F3519] hover:bg-[#C57B57]/10"
                    >
                      Ta bort
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={salaryAnswers[salaryRole]?.[idx] || ""}
                  onChange={(e) =>
                    setSalaryAnswers((prev) => ({
                      ...prev,
                      [salaryRole]: {
                        ...(prev[salaryRole] || {}),
                        [idx]: e.target.value,
                      },
                    }))
                  }
                  placeholder={
                    salaryRole === "employer"
                      ? "Anteckning inför lönesamtalet (chefsperspektiv)..."
                      : "Anteckning inför lönesamtalet (medarbetarperspektiv)..."
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#FAF7F0] border border-[#3D4A3A]/15 text-xs text-[#1C211B]"
                />
              </div>
            ))}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
              <input
                type="text"
                value={newSalaryQuestion}
                onChange={(e) => setNewSalaryQuestion(e.target.value)}
                placeholder={`Lägg till egen fråga för ${salaryRole === "employer" ? "arbetsgivare/chef" : "medarbetare"}...`}
                className="flex-1 px-3.5 py-2 rounded-xl bg-white border border-[#4E5C4B]/25 text-xs text-[#1C211B]"
              />
              <button
                type="button"
                onClick={handleAddSalaryQuestion}
                className="px-4 py-2 rounded-xl bg-[#F4EFE6] border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/80"
              >
                + Lägg till fråga
              </button>
              <button
                type="button"
                onClick={handleGenerateSalarySummary}
                className="px-4 py-2 rounded-xl bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition"
              >
                Skapa samtalsunderlag
              </button>
            </div>
          </div>

          {salarySummary && (
            <div className="rounded-xl bg-[#F2ECE0] border border-[#3D4A3A]/15 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[#4E5C4B]">
                  Sammanfattning inför lönesamtal
                </span>
                <button
                  type="button"
                  onClick={handleCopySalarySummary}
                  className="px-3 py-1 rounded-lg bg-white border border-[#4E5C4B]/25 text-xs font-medium text-[#1C211B] hover:bg-[#FAF7F0]"
                >
                  {copiedSalarySummary ? "Kopierad" : "Kopiera underlag"}
                </button>
              </div>
              <pre className="whitespace-pre-wrap text-xs text-[#1C211B] font-sans leading-relaxed">
                {salarySummary}
              </pre>
            </div>
          )}
        </section>

        {/* B2B LEDARSKAPS- & TEAMKOMPASS (FALK BIBLE KAP. 5 – STRIKT K-ANONYMITET) */}
        <section className="mt-8 rounded-2xl border border-[#DFD4BE] bg-[#FAF7F0] p-6 text-[#1C1C1C]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-[#C57B57]">
                WAYJS B2B • AGGREGERAD TEAMKOMPASS™
              </span>
              <h2 className="text-lg font-bold mt-0.5">
                Ledarskap &amp; Teamriktning (k-anonymiserad översikt)
              </h2>
            </div>
            <span className="text-xs px-3 py-1 rounded-full bg-[#4E5C4B]/15 text-[#4E5C4B] font-medium">
              🔒 Integritetsskyddad (k ≥ 5)
            </span>
          </div>

          <p className="text-sm text-[#4A4740] leading-relaxed mb-5">
            Visar teamets samlade rörelse över de fyra kompassområdena utan att någonsin exponera enskilda medarbetares samtal, journaler eller individuella svar.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
            {[
              { area: "Riktning", desc: "Tydlighet i syfte, prioriteringar och gemensam nordstjärna.", focus: "Strategisk klarhet" },
              { area: "Balans", desc: "Hållbart tempo, återhämtning och hantering av arbetsbelastning.", focus: "Hållbar energi" },
              { area: "Handling", desc: "Förmåga att omsätta beslut i konkreta, små steg i vardagen.", focus: "Genomförandekraft" },
              { area: "Reflektion", desc: "Psykologisk trygghet, lärande och perspektivskifte i teamet.", focus: "Lärandekultur" },
            ].map((item) => (
              <div
                key={item.area}
                className="rounded-xl border border-[#DFD4BE] bg-white/80 p-4 flex flex-col justify-between"
              >
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#4E5C4B]">
                    {item.area}
                  </div>
                  <p className="text-xs text-[#4A4740] mt-1.5 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
                <div className="mt-3 pt-2 border-t border-[#EFE7D6] text-[11px] font-medium text-[#C57B57]">
                  Fokus: {item.focus}
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-xl bg-[#F2ECE0] border border-[#DFD4BE] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-xs text-[#3A3730] leading-relaxed">
              <strong>K-anonymitetsgaranti:</strong> Teamindex aktiveras automatiskt först när minst 5 unika teammedlemmar genomfört kompasskalibrering eller veckoreflektion under perioden. Inga rådata kan härledas till individ.
            </div>
            <a
              href="/?session=stora_beslut"
              className="shrink-0 px-4 py-2 rounded-xl bg-[#4E5C4B] hover:bg-[#3F4B3D] text-white text-xs font-medium transition text-center"
            >
              Öppna Ledarskapsreflektion i FALK →
            </a>
          </div>
        </section>
          </div>
        )}
          <B2BSuiteTools
            activeTab={b2bNavTab === "arkiv" || b2bNavTab === "enkater" || b2bNavTab === "enkatverktyg" ? "matningar" : b2bNavTab === "verktyg" ? "samtal" : b2bNavTab}
            orgName={orgInfo?.name || "Organisationen"}
            currentRole={effectiveRole}
            isOrgAdmin={isOrgAdmin}
          />
          </div>

        {(b2bNavTab === "matningar" || b2bNavTab === "alla") && (
          <div className="space-y-8">
        {/* Anpassningsbar pulsmätning (snabbval, flerval, fritext & obligatorisk flagga) */}
        <section className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#1C211B]">
                Pulsmätning (anpassningsbara frågor)
              </h2>
              <p className="text-xs text-[#4E5C4B] mt-0.5">
                Anpassa pulsfrågor med snabbval, flerval, fritext och obligatorisk/valfri markering.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPulseQuestions((prev) => [...prev, ""])}
              className="px-3 py-1.5 rounded-xl border border-[#4E5C4B]/25 bg-white text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
            >
              + Lägg till pulsfråga
            </button>
          </div>
          <div className="space-y-2.5">
            {pulseQuestions.map((pq, idx) => (
              <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0">
                <span className="text-[11px] font-semibold text-[#4E5C4B] w-5 shrink-0">
                  {idx + 1}.
                </span>
                <input
                  type="text"
                  value={pq}
                  onChange={(e) =>
                    setPulseQuestions((prev) =>
                      prev.map((item, i) => (i === idx ? e.target.value : item))
                    )
                  }
                  placeholder="Skriv pulsfråga..."
                  className="min-w-0 flex-1 rounded-xl border border-[#4E5C4B]/25 bg-white px-3 py-2 text-xs text-[#1C211B]"
                />
                <select
                  aria-label={`Pulsfrågetyp ${idx + 1}`}
                  value={
                    /\[snabbval:/i.test(pq)
                      ? "snabbval"
                      : /\[flerval:/i.test(pq)
                        ? "flerval"
                        : "fritext"
                  }
                  onChange={(e) => {
                    const mode = e.target.value;
                    const cleanBase = pq
                      .replace(/\[(snabbval|flerval|fritext):[^\]]+\]/gi, "")
                      .trim();
                    const suffix =
                      mode === "snabbval"
                        ? " [snabbval:1 – Låg,2,3 – Medel,4,5 – Hög]"
                        : mode === "flerval"
                          ? " [flerval:Tempo,Riktning,Fokus,Återhämtning]"
                          : "";
                    setPulseQuestions((prev) =>
                      prev.map((item, i) => (i === idx ? `${cleanBase}${suffix}`.trim() : item))
                    );
                  }}
                  className="shrink-0 rounded-xl border border-[#4E5C4B]/25 bg-white px-2.5 py-2 text-xs text-[#1C211B]"
                >
                  <option value="fritext">Fritext</option>
                  <option value="snabbval">Snabbval (1–5)</option>
                  <option value="flerval">Flerval</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    setPulseQuestions((prev) =>
                      prev.map((item, i) => {
                        if (i !== idx) return item;
                        const trimmed = item.trim();
                        return trimmed.startsWith("*")
                          ? trimmed.replace(/^\*\s*/, "")
                          : `* ${trimmed}`;
                      })
                    )
                  }
                  className={`shrink-0 px-2.5 py-2 rounded-xl border text-xs font-medium transition ${
                    pq.trim().startsWith("*")
                      ? "border-[#4E5C4B] bg-[#3D4A3A] text-white"
                      : "border-[#4E5C4B]/25 bg-white text-[#1C211B] hover:bg-[#F4EFE6]/60"
                  }`}
                >
                  {pq.trim().startsWith("*") ? "Obligatorisk *" : "Valfri"}
                </button>
                {pulseQuestions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setPulseQuestions((prev) => prev.filter((_, i) => i !== idx))}
                    className="shrink-0 px-2.5 py-2 rounded-xl border border-red-300 text-xs text-red-700 hover:bg-red-50 transition"
                  >
                    Ta bort
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#4E5C4B]/10">
            <span className="text-[11px] text-[#4E5C4B]">
              Spara en genomförd/gemensam pulssession till Arkivet:
            </span>
            <button
              type="button"
              onClick={() => {
                const sess = {
                  id: `${Date.now()}`,
                  title: pulseTitle.trim() || "Medarbetarsession / Puls",
                  summary:
                    jointPulseSummary.trim() ||
                    pulseQuestions.map((q) => q.trim()).filter(Boolean).join(" · "),
                  savedAt: new Date().toISOString().slice(0, 16).replace("T", " "),
                };
                const nextSess = [sess, ...archivedSessions];
                setArchivedSessions(nextSess);
                try {
                  window.localStorage.setItem(
                    "falk_b2b_archived_sessions_v1",
                    JSON.stringify(nextSess)
                  );
                } catch {}
                setSuccessMsg(`Sparade sessionen "${sess.title}" i Arkivet.`);
              }}
              className="px-3 py-1.5 rounded-xl border border-[#4E5C4B]/30 bg-white text-xs font-medium text-[#1C211B] hover:bg-[#F4EFE6]/60 transition"
            >
              Spara session till Arkiv
            </button>
          </div>
        </section>
          </div>
        )}

        {/* Arkiv för enkätmallar, tidigare enkäter och sessioner med medarbetare */}
        {(b2bNavTab === "arkiv" || b2bNavTab === "alla") && (
        <section id="arkiv" className="bg-[#FAF6EE] border border-[#3D4A3A]/15 rounded-2xl p-6 space-y-4 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[#1C211B]">
                  Arkiv · Mallar, tidigare enkäter &amp; sessioner
                </h2>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F4EFE6] text-[#1C211B] font-medium shrink-0">
                  Företagsarkiv
                </span>
              </div>
              <p className="text-xs text-[#4E5C4B] mt-0.5">
                Återanvänd sparade enkätmallar, följ upp tidigare utskick och dokumentera medarbetarsessioner.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "templates", label: `Enkätmallar (${surveyTemplates.length})` },
                  { id: "surveys", label: `Tidigare enkäter (${archivedSurveys.length})` },
                  { id: "sessions", label: `Sessioner (${archivedSessions.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setArchiveTab(t.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition shrink-0 ${
                    archiveTab === t.id
                      ? "bg-[#3D4A3A] text-white border-[#4E5C4B]"
                      : "bg-white text-[#1C211B] border-[#3D4A3A]/15 hover:bg-[#F4EFE6]/60"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-xl bg-white/80 border border-[#3D4A3A]/12 px-3 py-2">
              <div className="text-[11px] text-[#4E5C4B]">Återanvändbara mallar</div>
              <div className="font-semibold text-[#1C211B] mt-0.5">{surveyTemplates.length} sparade</div>
            </div>
            <div className="rounded-xl bg-white/80 border border-[#3D4A3A]/12 px-3 py-2">
              <div className="text-[11px] text-[#4E5C4B]">Historiska mätningar</div>
              <div className="font-semibold text-[#1C211B] mt-0.5">{archivedSurveys.length} arkiverade</div>
            </div>
            <div className="rounded-xl bg-white/80 border border-[#3D4A3A]/12 px-3 py-2">
              <div className="text-[11px] text-[#4E5C4B]">Genomförda sessioner</div>
              <div className="font-semibold text-[#1C211B] mt-0.5">{archivedSessions.length} dokumenterade</div>
            </div>
          </div>

          {archiveTab === "templates" && (
            <div className="space-y-2">
              {surveyTemplates.length === 0 ? (
                <p className="text-xs text-[#4E5C4B]">
                  Inga sparade enkätmallar ännu. Klicka på &ldquo;Spara som mall i Arkiv&rdquo; i enkäten.
                </p>
              ) : (
                surveyTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/90 border border-[#3D4A3A]/12 p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#1C211B]">{tpl.title}</div>
                      <div className="text-[11px] text-[#4E5C4B]">
                        {tpl.questions.length} frågor · Sparad {tpl.savedAt}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSafetyTitle(tpl.title);
                        setSafetyQuestions(tpl.questions);
                        setSafetyStatusMsg(`Läste in mallen "${tpl.title}".`);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition shrink-0"
                    >
                      Använd mall
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {archiveTab === "surveys" && (
            <div className="space-y-2">
              {archivedSurveys.length === 0 ? (
                <div className="rounded-xl bg-white/80 border border-[#3D4A3A]/12 p-3.5 text-xs text-[#4E5C4B] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Inga arkiverade enkäter ännu. Arkivera en mätning när utskicket är avslutat för att behålla historik och uppföljningsspår.
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSelectB2bTab("matningar")}
                    className="px-3 py-1.5 rounded-lg bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition shrink-0"
                  >
                    Gå till mätningar
                  </button>
                </div>
              ) : (
                archivedSurveys.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/90 border border-[#3D4A3A]/12 p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#1C211B]">{item.title}</div>
                      <div className="text-[11px] text-[#4E5C4B]">
                        {item.questionsCount} frågor · Arkiverad {item.archivedAt}
                        {item.deadline ? ` · Svarsfrist ${item.deadline}` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSafetyTitle(`${item.title} (uppföljning)`);
                        handleSelectB2bTab("matningar");
                        setSafetyStatusMsg(`Förberedde ny uppföljningsenkät baserad på "${item.title}".`);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#4E5C4B]/30 bg-white text-[#1C211B] text-xs font-medium hover:bg-[#F4EFE6]/60 transition shrink-0"
                    >
                      Skapa uppföljning
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {archiveTab === "sessions" && (
            <div className="space-y-2">
              {archivedSessions.length === 0 ? (
                <div className="rounded-xl bg-white/80 border border-[#3D4A3A]/12 p-3.5 text-xs text-[#4E5C4B] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Inga sparade medarbetarsessioner ännu. Spara en puls- eller medarbetarsession för att bygga upp historik över samtal och beslut.
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSelectB2bTab("samtal")}
                    className="px-3 py-1.5 rounded-lg bg-[#3D4A3A] text-white text-xs font-medium hover:bg-[#2D382B] transition shrink-0"
                  >
                    Gå till samtal &amp; ledarskap
                  </button>
                </div>
              ) : (
                archivedSessions.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-xl bg-white/90 border border-[#3D4A3A]/12 p-3 text-xs space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#1C211B]">{s.title}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[#4E5C4B]">{s.savedAt}</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof navigator !== "undefined" && navigator.clipboard && s.summary) {
                              navigator.clipboard.writeText(`${s.title}
${s.summary}`).catch(() => {});
                            }
                            setSuccessMsg(`Kopierade sammanfattningen för "${s.title}".`);
                          }}
                          className="px-2.5 py-1 rounded-lg border border-[#4E5C4B]/30 bg-white text-[#1C211B] text-[11px] font-medium hover:bg-[#F4EFE6]/60 transition shrink-0"
                        >
                          Kopiera underlag
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-[#4E5C4B] whitespace-pre-line">{s.summary}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
        )}

                    {/* Liten chattbubbla i nedre högra hörnet för FALK B2B-hjälp */}
          
        </div>
      </main>
    </div>
  );
}
