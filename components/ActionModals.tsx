'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Lock,
  Sparkles,
  CheckCircle2,
  Bell,
  Pin,
  Target,
  ThumbsUp,
  ThumbsDown,
  Download,
  Trash2,
  CreditCard,
  ShieldCheck,
  Sun,
  Moon,
  ExternalLink,
  AlertTriangle,
  User,
  Volume2,
  Square,
} from 'lucide-react';
import { supabase, getAuthHeaders, setSessionPersistence } from '@/lib/supabase';
import { DEVELOPMENT_AREAS } from '@/lib/types';

export type ActiveModalType =
  | null
  | 'paywall'
  | 'auth'
  | 'feedback'
  | 'reminder'
  | 'insight'
  | 'goal'
  | 'settings'
  | 'consultation';

interface ActionModalsProps {
  activeModal: ActiveModalType;
  onClose: () => void;
  // Användar- & auth-tillstånd
  isGuest: boolean;
  isPremium: boolean;
  userEmail: string;
  displayName: string;
  onAuthSuccess: () => Promise<void>;
  onSignOut: () => Promise<void>;
  // Tema
  darkMode: boolean;
  onToggleDarkMode: () => void;
  // Kontext från valt FALK-meddelande (vid klick på svarsikoner)
  selectedMessageContent?: string;
  selectedMessageId?: string;
  currentSessionId?: string | null;
  feedbackSentiment?: 'positive' | 'negative';
  paywallReason?: string;
  // Återställning av lösenord via e-postlänk
  isPasswordRecovery?: boolean;
  onPasswordRecoveryComplete?: () => void;
  // Callbacks för att uppdatera listor efter sparande
  onDataSaved?: () => Promise<void>;
}

export default function ActionModals({
  activeModal,
  onClose,
  isGuest,
  isPremium,
  userEmail,
  displayName,
  onAuthSuccess,
  onSignOut,
  darkMode,
  onToggleDarkMode,
  selectedMessageContent = '',
  selectedMessageId = '',
  currentSessionId = null,
  feedbackSentiment = 'positive',
  paywallReason = 'Lås upp hela FALK med ett Premium-medlemskap.',
  isPasswordRecovery = false,
  onPasswordRecoveryComplete,
  onDataSaved,
}: ActionModalsProps) {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://127.0.0.1:5001';

  // Gemensam status
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Konsultationsformulär (Punkt 8 - utan synlig köparprofil i UI)
  const [consultName, setConsultName] = useState('');
  const [consultEmail, setConsultEmail] = useState('');
  const [consultPhone, setConsultPhone] = useState('');
  const [consultContactWay, setConsultContactWay] = useState<'email' | 'phone'>('email');
  const [consultFormat, setConsultFormat] = useState<'1-on-1' | 'Par' | 'Grupp'>('1-on-1');
  const [consultSummary, setConsultSummary] = useState('');
  const [consultOther, setConsultOther] = useState('');

  // Auth / Paywall state
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'forgot' | 'recovery'>('register');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [isAdultConfirmed, setIsAdultConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showLegalDoc, setShowLegalDoc] = useState<'terms' | 'privacy' | null>(null);
  const [promoCode, setPromoCode] = useState('');
  const [keepLoggedIn, setKeepLoggedIn] = useState(false);
  const [hasB2bSeat, setHasB2bSeat] = useState(false);

  const FALK_TTS_VOICES = [
    { id: 'onyx', label: 'Onyx – Djup & lugn (Standard)' },
    { id: 'sage', label: 'Sage – Eftertänksam & varm' },
    { id: 'ash', label: 'Ash – Klar & stadig' },
    { id: 'nova', label: 'Nova – Mjuk & närvarande' },
    { id: 'echo', label: 'Echo – Balanserad & neutral' },
    { id: 'coral', label: 'Coral – Vänlig & tydlig' },
    { id: 'fable', label: 'Fable – Berättande & rofylld' },
    { id: 'alloy', label: 'Alloy – Avskalad & saklig' },
    { id: 'shimmer', label: 'Shimmer – Ljus & stillsam' },
  ] as const;

  const [selectedVoice, setSelectedVoice] = useState<string>('onyx');
  const [isPreviewingVoice, setIsPreviewingVoice] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const stopVoicePreview = () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.src = '';
      previewAudioRef.current = null;
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setIsPreviewingVoice(false);
  };

  useEffect(() => {
    if (activeModal === 'consultation') {
      setConsultName(displayName || '');
      setConsultEmail(userEmail || '');
      setConsultPhone('');
      setConsultContactWay(userEmail ? 'email' : 'phone');
      setConsultFormat('1-on-1');
      setConsultSummary(selectedMessageContent ? selectedMessageContent.trim().slice(0, 600) : '');
      setConsultOther('');
    }
    if (activeModal === 'settings') {
      try {
        const saved = window.localStorage.getItem('falk_tts_voice');
        if (saved && FALK_TTS_VOICES.some((v) => v.id === saved)) {
          setSelectedVoice(saved);
        }
      } catch {
        // Ignorera storage-fel
      }
    } else {
      stopVoicePreview();
    }
    return () => {
      stopVoicePreview();
    };
  }, [activeModal]);

  const handleVoiceChange = (voiceId: string) => {
    setSelectedVoice(voiceId);
    stopVoicePreview();
    try {
      window.localStorage.setItem('falk_tts_voice', voiceId);
    } catch {
      // Ignorera storage-fel
    }
  };

  const handlePreviewVoice = async () => {
    if (isPreviewingVoice) {
      stopVoicePreview();
      return;
    }
    if (!isPremium || isGuest) return;
    setErrorMsg(null);
    setIsPreviewingVoice(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/tts`, {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: 'Hej. Jag är Falk. Ta ett lugnt andetag – var vill du börja idag?',
          voice: selectedVoice,
        }),
      });
      if (!res.ok) {
        let detail = 'Kunde inte spela upp röstprov just nu.';
        try {
          const errData = await res.json();
          if (errData?.error) detail = errData.error;
        } catch {
          // Ignorera JSON-parsningsfel
        }
        throw new Error(detail);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      audio.onended = () => stopVoicePreview();
      audio.onerror = () => {
        stopVoicePreview();
        setErrorMsg('Uppspelningen av röstprovet avbröts.');
      };
      await audio.play();
    } catch (err) {
      stopVoicePreview();
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte spela upp röstprov.');
    }
  };

  useEffect(() => {
    if (activeModal !== 'settings' || !isPremium || isGuest) {
      setHasB2bSeat(false);
      return;
    }
    let active = true;
    (async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user || !active) return;
        const { data: seatActive } = await supabase.rpc('user_has_active_b2b_seat', {
          p_user_id: user.id,
        });
        if (active) setHasB2bSeat(seatActive === true);
      } catch {
        if (active) setHasB2bSeat(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeModal, isPremium, isGuest]);

  // Feedback state
  const [feedbackComment, setFeedbackComment] = useState('');
  const [includeContext, setIncludeContext] = useState(true);
  const [selectedFeedbackRating, setSelectedFeedbackRating] = useState<'up' | 'down'>(
    feedbackSentiment === 'negative' ? 'down' : 'up'
  );

  // Reminder state
  const [reminderContent, setReminderContent] = useState('');
  const [reminderFrequency, setReminderFrequency] = useState<'once' | 'daily' | 'weekly' | 'monthly'>('once');
  const [reminderDateTime, setReminderDateTime] = useState('');
  const [alsoSaveAsInsight, setAlsoSaveAsInsight] = useState(false);

  // Insight state
  const [insightContent, setInsightContent] = useState('');
  const [alsoSetReminder, setAlsoSetReminder] = useState(false);
  const [insightReminderDateTime, setInsightReminderDateTime] = useState('');

  // Goal state
  const [goalTitle, setGoalTitle] = useState('');
  const [goalArea, setGoalArea] = useState<string>(DEVELOPMENT_AREAS[4]?.name || 'Personlig utveckling');
  const [goalTargetDate, setGoalTargetDate] = useState('');

  // Settings / GDPR state
  const [settingsName, setSettingsName] = useState(displayName);
  const [settingsEmail, setSettingsEmail] = useState(userEmail);
  const [settingsNewPassword, setSettingsNewPassword] = useState('');
  const [settingsConfirmPassword, setSettingsConfirmPassword] = useState('');
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [dailyMoodPopupEnabled, setDailyMoodPopupEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem('falk_daily_mood_popup_enabled') !== 'false';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setErrorMsg(null);
        setSuccessMsg(null);
        setNewPasswordInput('');
        setConfirmPasswordInput('');
        setAuthMode('recovery');
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // Synka fält när modal öppnas
  useEffect(() => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setLoading(false);

    if (activeModal === 'paywall' || activeModal === 'auth') {
      if (isPasswordRecovery) {
        setAuthMode('recovery');
        setNewPasswordInput('');
        setConfirmPasswordInput('');
      } else {
        setAuthMode(activeModal === 'auth' ? 'login' : 'register');
      }
      setShowLegalDoc(null);
      setKeepLoggedIn(false);
    }
    if (activeModal === 'feedback') {
      setFeedbackComment('');
      setSelectedFeedbackRating(feedbackSentiment === 'negative' ? 'down' : 'up');
    }
    if (activeModal === 'reminder') {
      setReminderContent(selectedMessageContent.slice(0, 500));
      setReminderFrequency('once');
      setAlsoSaveAsInsight(false);
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      setReminderDateTime(tomorrow.toISOString().slice(0, 16));
    }
    if (activeModal === 'insight') {
      setInsightContent(selectedMessageContent.slice(0, 800));
      setAlsoSetReminder(false);
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      setInsightReminderDateTime(tomorrow.toISOString().slice(0, 16));
    }
    if (activeModal === 'goal') {
      const firstSentence = selectedMessageContent.split(/[.!?\n]/)[0]?.trim() || '';
      setGoalTitle(firstSentence.slice(0, 120));
      setGoalTargetDate('');
    }
    if (activeModal === 'settings') {
      setSettingsName(displayName);
      setSettingsEmail(userEmail);
      setSettingsNewPassword('');
      setSettingsConfirmPassword('');
      setShowDeleteConfirm(false);
      setDeleteConfirmText('');
      setShowLegalDoc(null);
    }
  }, [activeModal, selectedMessageContent, displayName, userEmail, isPasswordRecovery]);

  if (!activeModal) return null;

  const cardBg = darkMode
    ? 'bg-[#1E241D] text-[#E8DCC4] border-[#4E5C4B]'
    : 'bg-[#FBF8F3] text-[#2C332B] border-[#D8CCB8]';
  const inputBg = darkMode
    ? 'bg-[#141813] border-[#4E5C4B] text-[#E8DCC4] placeholder-[#8A9488]'
    : 'bg-white border-[#D8CCB8] text-[#2C332B] placeholder-[#8C8272]';
  const subText = darkMode ? 'text-[#A8BFA1]' : 'text-[#5C5346]';

  // --- HANDLERS ---

  const startStripeCheckout = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/checkout`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          success_url: `${window.location.origin}/?checkout=success`,
          cancel_url: `${window.location.origin}/?checkout=cancel`,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Kunde inte starta betalningssession.');
      }
      window.location.href = data.url;
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Ett fel uppstod vid betalning.');
      setLoading(false);
    }
  };

  const redeemPromoCode = async (rawCode: string) => {
    const trimmed = rawCode.trim();
    if (!trimmed) {
      setErrorMsg('Ange en giltig rabattkod.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/billing/redeem-promo`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ code: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Ogiltig eller inaktiv rabattkod.');
      }
      setPromoCode('');
      try {
        window.localStorage.removeItem('falk_pending_promo');
        window.sessionStorage.removeItem('falk_pending_promo');
      } catch {}
      setSuccessMsg(data.message || 'Premium har aktiverats!');
      await onAuthSuccess();
      setTimeout(() => onClose(), 900);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte aktivera rabattkoden.');
    } finally {
      setLoading(false);
    }
  };

  const openBillingPortal = async () => {
    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/billing/portal`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          return_url: window.location.origin,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        const rawErr = String(data.error || data.message || '').toLowerCase();
        const isNoStripeCustomer =
          res.status === 400 ||
          res.status === 404 ||
          rawErr.includes('stripe') ||
          rawErr.includes('customer') ||
          rawErr.includes('kund') ||
          rawErr.includes('subscription') ||
          rawErr.includes('prenumeration') ||
          rawErr.includes('saknas');
        if (isNoStripeCustomer) {
          setSuccessMsg(
            'Ditt Premium-medlemskap är aktiverat via VIP-/kampanjkod utan kopplat betalkort i Stripe. Du behöver inte hantera någon betalningsmetod.'
          );
          setLoading(false);
          return;
        }
        throw new Error(data.error || 'Kunde inte öppna kundportalen.');
      }
      window.location.href = data.url;
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte öppna betalningshantering.');
      setLoading(false);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!emailInput.trim() || !passwordInput.trim()) {
      setErrorMsg('Fyll i både e-postadress och lösenord.');
      return;
    }

    if (authMode === 'register') {
      if (!isAdultConfirmed) {
        setErrorMsg('Du måste bekräfta att du är minst 18 år för att skapa konto.');
        return;
      }
      if (!termsAccepted) {
        setErrorMsg('Du måste godkänna Användarvillkoren och Integritetspolicyn.');
        return;
      }
    }

    setLoading(true);
    setSessionPersistence(keepLoggedIn);
    try {
      if (authMode === 'login') {
        const { data: signInData, error } = await supabase.auth.signInWithPassword({
          email: emailInput.trim(),
          password: passwordInput,
        });
        if (error) throw error;

        if (signInData.user) {
          const meta = (signInData.user.user_metadata || {}) as Record<string, unknown>;
          const adultOk = Boolean(meta.is_adult_confirmed || meta.age_verified_18_plus);
          const termsAt =
            typeof meta.terms_accepted_at === 'string'
              ? meta.terms_accepted_at
              : meta.terms_accepted
              ? new Date().toISOString()
              : null;
          if (adultOk && termsAt) {
            const { error: profileSyncError } = await supabase.from('user_profiles').upsert(
              {
                id: signInData.user.id,
                user_id: signInData.user.id,
                email: signInData.user.email || emailInput.trim(),
                display_name:
                  (typeof meta.display_name === 'string' && meta.display_name.trim()) ||
                  emailInput.split('@')[0],
                is_adult_confirmed: true,
                terms_accepted_at: termsAt,
                privacy_accepted_at:
                  typeof meta.privacy_accepted_at === 'string' ? meta.privacy_accepted_at : termsAt,
              },
              { onConflict: 'id' }
            );
            if (profileSyncError) {
              console.error('Kunde inte synka användarprofil vid inloggning:', profileSyncError);
            }
          }
        }

        await onAuthSuccess();

        let pendingPromo = promoCode.trim();
        if (!pendingPromo) {
          try {
            pendingPromo = (
              window.localStorage.getItem('falk_pending_promo') ||
              window.sessionStorage.getItem('falk_pending_promo') ||
              ''
            ).trim();
          } catch {}
        }

        if (pendingPromo) {
          setPromoCode(pendingPromo);
          await redeemPromoCode(pendingPromo);
        } else {
          setSuccessMsg('Inloggad!');
          setTimeout(() => onClose(), 500);
        }
      } else {
        const nowIso = new Date().toISOString();
        const { data: signUpData, error } = await supabase.auth.signUp({
          email: emailInput.trim(),
          password: passwordInput,
          options: {
            emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
            data: {
              display_name: nameInput.trim() || emailInput.split('@')[0],
              is_adult_confirmed: true,
              terms_accepted_at: nowIso,
              privacy_accepted_at: nowIso,
            },
          },
        });
        if (error) throw error;

        if (signUpData.user && signUpData.session) {
          const { error: signUpProfileError } = await supabase.from('user_profiles').upsert(
            {
              id: signUpData.user.id,
              user_id: signUpData.user.id,
              email: emailInput.trim(),
              display_name: nameInput.trim() || emailInput.split('@')[0],
              is_adult_confirmed: true,
              terms_accepted_at: nowIso,
              privacy_accepted_at: nowIso,
            },
            { onConflict: 'id' }
          );
          if (signUpProfileError) {
            console.error('Kunde inte skapa användarprofil vid registrering:', signUpProfileError);
          }
        }

        if (!signUpData.session) {
          const trimmedPromo = promoCode.trim();
          if (trimmedPromo) {
            try {
              window.localStorage.setItem('falk_pending_promo', trimmedPromo);
            } catch {}
          }
          setAuthMode('login');
          setSuccessMsg(
            trimmedPromo
              ? 'Konto skapat! Bekräfta din e-postadress via länken vi skickat och logga sedan in nedan för att aktivera din rabattkod.'
              : activeModal === 'paywall'
              ? 'Konto skapat! Bekräfta din e-postadress via länken vi skickat och logga sedan in nedan för att aktivera Premium.'
              : 'Konto skapat! Kontrollera din e-post och bekräfta ditt konto innan du loggar in nedan.'
          );
          return;
        }

        await onAuthSuccess();
        if (promoCode.trim()) {
          await redeemPromoCode(promoCode);
        } else if (activeModal === 'paywall') {
          await startStripeCheckout();
        } else {
          setSuccessMsg('Konto skapat!');
          setTimeout(() => onClose(), 900);
        }
      }
    } catch (err: unknown) {
      setSessionPersistence(false);
      setErrorMsg(err instanceof Error ? err.message : 'Autentisering misslyckades.');
    } finally {
      setLoading(false);
    }
  };

  const handleFeedbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/feedback`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message_id: selectedMessageId || null,
          session_id: currentSessionId,
          rating: selectedFeedbackRating,
          sentiment: selectedFeedbackRating === 'up' ? 'positive' : 'negative',
          comment: feedbackComment.trim(),
          include_context: includeContext,
          message_excerpt: includeContext ? selectedMessageContent.slice(0, 300) : '',
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Kunde inte skicka feedback.');
      }
      setSuccessMsg('Tack för din återkoppling till FALK.');
      setTimeout(() => onClose(), 700);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Fel vid sändning av feedback.');
    } finally {
      setLoading(false);
    }
  };

  const handleReminderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!reminderContent.trim()) {
      setErrorMsg('Skriv vad påminnelsen gäller.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const isoDate = reminderDateTime ? new Date(reminderDateTime).toISOString() : null;

      const res = await fetch(`${backendUrl}/api/reminders`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          content: reminderContent.trim(),
          frequency: reminderFrequency,
          reminder_at: isoDate,
          remind_at: isoDate,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Kunde inte spara påminnelse.');
      }

      if (alsoSaveAsInsight) {
        await fetch(`${backendUrl}/api/insights`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            content: reminderContent.trim(),
            type: 'reflection',
            session_id: currentSessionId,
            source_context: selectedMessageContent.slice(0, 400),
            reminder_at: isoDate,
          }),
        });
      }

      if (onDataSaved) await onDataSaved();
      setSuccessMsg('Påminnelse sparad.');
      setTimeout(() => onClose(), 650);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte spara påminnelse.');
    } finally {
      setLoading(false);
    }
  };

  const handleInsightSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!insightContent.trim()) {
      setErrorMsg('Insikten kan inte vara tom.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const isoDate =
        alsoSetReminder && insightReminderDateTime
          ? new Date(insightReminderDateTime).toISOString()
          : null;

      const res = await fetch(`${backendUrl}/api/insights`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          content: insightContent.trim(),
          type: 'insight',
          is_pinned: true,
          session_id: currentSessionId,
          source_context: selectedMessageContent.slice(0, 500),
          reminder_at: isoDate,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Kunde inte spara insikt.');
      }

      if (alsoSetReminder && isoDate) {
        await fetch(`${backendUrl}/api/reminders`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            content: insightContent.trim().slice(0, 300),
            frequency: 'once',
            reminder_at: isoDate,
            remind_at: isoDate,
          }),
        });
      }

      if (onDataSaved) await onDataSaved();
      setSuccessMsg('Insikt sparad i din högra meny.');
      setTimeout(() => onClose(), 650);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte spara insikt.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalTitle.trim()) {
      setErrorMsg('Ange en titel för ditt mål.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/goals`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: goalTitle.trim(),
          area: goalArea,
          target_date: goalTargetDate || null,
          progress: 0,
          status: 'active',
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Kunde inte spara mål.');
      }

      if (onDataSaved) await onDataSaved();
      setSuccessMsg('Mål sparat under Min utveckling.');
      setTimeout(() => onClose(), 650);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte spara mål.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const cleanEmail = emailInput.trim();
    if (!cleanEmail) {
      setErrorMsg('Fyll i din e-postadress för att återställa lösenordet.');
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
      });
      if (error) throw error;
      setSuccessMsg(
        'Om det finns ett konto kopplat till adressen har vi skickat en återställningslänk. Kontrollera din inkorg och skräppost.'
      );
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Kunde inte skicka återställningslänk just nu.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (newPasswordInput.length < 6) {
      setErrorMsg('Det nya lösenordet måste vara minst 6 tecken.');
      return;
    }
    if (newPasswordInput !== confirmPasswordInput) {
      setErrorMsg('Lösenorden matchar inte. Kontrollera båda fälten.');
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({
        password: newPasswordInput,
      });
      if (error) throw error;
      setNewPasswordInput('');
      setConfirmPasswordInput('');
      onPasswordRecoveryComplete?.();
      await onAuthSuccess();
      setSuccessMsg('Ditt lösenord har uppdaterats!');
      setTimeout(() => onClose(), 900);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Kunde inte uppdatera lösenordet. Begär en ny länk.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const wantsPasswordChange = Boolean(settingsNewPassword || settingsConfirmPassword);
    if (wantsPasswordChange) {
      if (settingsNewPassword.length < 6) {
        setErrorMsg('Nytt lösenord måste innehålla minst 6 tecken.');
        return;
      }
      if (settingsNewPassword !== settingsConfirmPassword) {
        setErrorMsg('Lösenorden matchar inte. Kontrollera båda lösenordsfälten.');
        return;
      }
    }

    setLoading(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('Ingen aktiv session.');

      const updates: string[] = [];

      if (settingsName.trim() !== displayName) {
        const { error: profErr } = await supabase
          .from('user_profiles')
          .update({ display_name: settingsName.trim() })
          .eq('user_id', user.id);
        if (profErr) throw profErr;
        updates.push('Användarnamn uppdaterat.');
      }

      if (settingsEmail.trim() && settingsEmail.trim() !== userEmail) {
        const { error: emailErr } = await supabase.auth.updateUser(
          { email: settingsEmail.trim() },
          {
            emailRedirectTo:
              typeof window !== 'undefined' ? window.location.origin : undefined,
          }
        );
        if (emailErr) throw emailErr;
        updates.push(
          'Bekräftelselänk för ny e-postadress har skickats till din inkorg (kontrollera även skräppost) – öppna länken för att slutföra bytet.'
        );
      }

      if (wantsPasswordChange) {
        const { error: passErr } = await supabase.auth.updateUser({
          password: settingsNewPassword,
        });
        if (passErr) throw passErr;
        setSettingsNewPassword('');
        setSettingsConfirmPassword('');
        updates.push('Lösenordet har ändrats.');
      }

      await onAuthSuccess();
      setSuccessMsg(
        updates.length > 0 ? updates.join(' ') : 'Inga ändringar att spara.'
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Kunde inte uppdatera profil.');
    } finally {
      setLoading(false);
    }
  };

  const handleExportGdprData = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/user/export`, {
        method: 'GET',
        headers,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Kunde inte exportera data.');
      }
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `falk-gdpr-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setSuccessMsg('Komplett dataexport nedladdad.');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Fel vid dataexport.');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText !== 'RADERA') {
      setErrorMsg('Skriv RADERA med versaler för att bekräfta permanent radering.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`${backendUrl}/api/user/delete`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Kunde inte radera konto.');
      }
      await onSignOut();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Fel vid kontoradering.');
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className={`relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border/80 p-6 ${cardBg}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          aria-label="Stäng"
          className="absolute right-4 top-4 rounded-full p-1.5 opacity-70 hover:opacity-100 transition"
        >
          <X className="h-5 w-5" />
        </button>

        {errorMsg && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-400/50 bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-[#4E5C4B]/40 bg-[#A8BFA1]/25 p-3 text-sm text-[#2C332B] dark:text-[#E8DCC4]">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4E5C4B]" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* 1. PAYWALL & AUTH MODAL */}
        {(activeModal === 'paywall' || activeModal === 'auth') && (
          <div>
            <div className="mb-4 flex items-center gap-2">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#C57B57]/15 text-[#C57B57]">
                {authMode === 'recovery' || authMode === 'forgot' ? (
                  <Lock className="h-5 w-5" />
                ) : activeModal === 'paywall' ? (
                  <Lock className="h-5 w-5" />
                ) : (
                  <Sparkles className="h-5 w-5" />
                )}
              </div>
              <div>
                <h2 className="text-lg font-semibold">
                  {authMode === 'recovery'
                    ? 'Välj nytt lösenord'
                    : authMode === 'forgot'
                    ? 'Återställ lösenord'
                    : activeModal === 'paywall'
                    ? 'Fortsätt din resa med FALK'
                    : 'Ditt FALK-konto'}
                </h2>
                <p className={`text-xs ${subText}`}>
                  {authMode === 'recovery'
                    ? 'Ange ett nytt lösenord för ditt FALK-konto (minst 6 tecken).'
                    : authMode === 'forgot'
                    ? 'Ange din e-postadress så skickar vi en återställningslänk.'
                    : activeModal === 'paywall'
                    ? paywallReason
                    : 'Logga in eller skapa ett konto (18+).'}
                </p>
              </div>
            </div>

            {authMode === 'recovery' ? (
              <form onSubmit={handlePasswordRecoverySubmit} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">Nytt lösenord</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={newPasswordInput}
                    onChange={(e) => setNewPasswordInput(e.target.value)}
                    placeholder="Minst 6 tecken"
                    className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium">Bekräfta nytt lösenord</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={confirmPasswordInput}
                    onChange={(e) => setConfirmPasswordInput(e.target.value)}
                    placeholder="Upprepa lösenordet"
                    className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-2 w-full rounded-xl bg-[#4E5C4B] py-2.5 text-sm font-medium text-white hover:bg-[#3f4b3c] transition disabled:opacity-50"
                >
                  {loading ? 'Sparar...' : 'Spara nytt lösenord'}
                </button>
              </form>
            ) : authMode === 'forgot' ? (
              <form onSubmit={handlePasswordResetRequest} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">E-postadress</label>
                  <input
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="namn@exempel.se"
                    className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-2 w-full rounded-xl bg-[#4E5C4B] py-2.5 text-sm font-medium text-white hover:bg-[#3f4b3c] transition disabled:opacity-50"
                >
                  {loading ? 'Skickar...' : 'Skicka återställningslänk'}
                </button>

                <div className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setSuccessMsg(null);
                      setAuthMode('login');
                    }}
                    className="text-xs font-medium underline underline-offset-2 opacity-80 hover:opacity-100"
                  >
                    ← Tillbaka till inloggning
                  </button>
                </div>
              </form>
            ) : !isGuest && !isPremium ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-[#C57B57]/40 bg-[#C57B57]/10 p-4 text-sm">
                  <p className="font-medium mb-1">Du är inloggad som {userEmail}</p>
                  <p className={subText}>
                    Aktivera FALK Premium för obegränsade samtal, Biblioteket (15 övningskort),
                    Min utveckling (4 kompasser &amp; 8 områden), insikter, påminnelser och mål.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={startStripeCheckout}
                  className="w-full rounded-xl bg-[#C57B57] py-3 font-medium text-white hover:bg-[#b56d4a] transition disabled:opacity-50"
                >
                  {loading ? 'Öppnar Stripe...' : 'Uppgradera till FALK Premium →'}
                </button>

                <div className="pt-2 border-t border-[#D8CCB8]/60">
                  <label className={`block text-xs font-medium mb-1.5 ${subText}`}>
                    Har du en rabattkod eller VIP-kod?
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={promoCode}
                      onChange={(e) => setPromoCode(e.target.value)}
                      placeholder="Ange kod"
                      maxLength={64}
                      className={`flex-1 rounded-xl border px-3 py-2 text-sm uppercase tracking-wider ${inputBg}`}
                    />
                    <button
                      type="button"
                      disabled={loading || !promoCode.trim()}
                      onClick={() => redeemPromoCode(promoCode)}
                      className="rounded-xl bg-[#4E5C4B] px-4 py-2 text-sm font-medium text-white hover:bg-[#3f4b3c] transition disabled:opacity-50"
                    >
                      Aktivera
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-4 grid grid-cols-2 rounded-xl bg-black/5 p-1 text-sm">
                  <button
                    type="button"
                    onClick={() => setAuthMode('register')}
                    className={`rounded-lg py-1.5 font-medium transition ${
                      authMode === 'register'
                        ? 'bg-[#4E5C4B] text-white shadow-xs'
                        : 'opacity-70 hover:opacity-100'
                    }`}
                  >
                    Skapa konto (18+)
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMode('login')}
                    className={`rounded-lg py-1.5 font-medium transition ${
                      authMode === 'login'
                        ? 'bg-[#4E5C4B] text-white shadow-xs'
                        : 'opacity-70 hover:opacity-100'
                    }`}
                  >
                    Logga in
                  </button>
                </div>

                <form onSubmit={handleAuthSubmit} className="space-y-3">
                  {authMode === 'register' && (
                    <div>
                      <label className="mb-1 block text-xs font-medium">Namn (valfritt)</label>
                      <input
                        type="text"
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        placeholder="Ditt förnamn"
                        className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-medium">E-postadress</label>
                    <input
                      type="email"
                      required
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="namn@exempel.se"
                      className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="block text-xs font-medium">Lösenord</label>
                      {authMode === 'login' && (
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg(null);
                            setSuccessMsg(null);
                            setAuthMode('forgot');
                          }}
                          className="text-xs font-medium text-[#C57B57] underline underline-offset-2 hover:opacity-80"
                        >
                          Glömt lösenord?
                        </button>
                      )}
                    </div>
                    <div className="relative flex items-center">
                      <input
                        type={showPassword ? "text" : "password"}
                        required
                        minLength={6}
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        placeholder="Minst 6 tecken"
                        className={`w-full rounded-xl border px-3 py-2 pr-14 text-sm outline-none ${inputBg}`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? "Dölj lösenord" : "Visa lösenord"}
                        className="absolute right-2.5 text-xs font-medium opacity-75 hover:opacity-100"
                      >
                        {showPassword ? "Dölj" : "Visa"}
                      </button>
                    </div>
                  </div>

                  <label className="flex items-start gap-2 pt-0.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={keepLoggedIn}
                      onChange={(e) => setKeepLoggedIn(e.target.checked)}
                      className="mt-0.5 rounded border-[#4E5C4B]"
                    />
                    <span>Håll mig inloggad (upp till 2 dagar)</span>
                  </label>

                  {authMode === 'register' && (
                    <div className="space-y-2 pt-1 text-xs">
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isAdultConfirmed}
                          onChange={(e) => setIsAdultConfirmed(e.target.checked)}
                          className="mt-0.5 rounded border-[#4E5C4B]"
                        />
                        <span>Jag bekräftar att jag är <strong>18 år eller äldre</strong>.</span>
                      </label>

                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={termsAccepted}
                          onChange={(e) => setTermsAccepted(e.target.checked)}
                          className="mt-0.5 rounded border-[#4E5C4B]"
                        />
                        <span>
                          Jag godkänner{' '}
                          <button
                            type="button"
                            onClick={() => setShowLegalDoc(showLegalDoc === 'terms' ? null : 'terms')}
                            className="underline font-medium text-[#C57B57]"
                          >
                            Användarvillkoren
                          </button>{' '}
                          och{' '}
                          <button
                            type="button"
                            onClick={() => setShowLegalDoc(showLegalDoc === 'privacy' ? null : 'privacy')}
                            className="underline font-medium text-[#C57B57]"
                          >
                            Integritetspolicyn (GDPR)
                          </button>
                          .
                        </span>
                      </label>

                      {showLegalDoc && (
                        <div className="max-h-44 overflow-y-auto rounded-xl border border-[#D8CCB8] bg-black/5 p-3 text-[11px] leading-relaxed space-y-2">
                          {showLegalDoc === 'terms' ? (
                            <>
                              <p className="font-semibold">Användarvillkor v2.5 (WAYJS / FALK)</p>
                              <p>
                                <strong>1. Tjänstens syfte &amp; avgränsning:</strong> FALK är en digital
                                mentor för strukturerad självreflektion, självledarskap och personlig
                                utveckling. FALK är inte hälso- och sjukvård, psykoterapi, medicinsk
                                rådgivning eller juridisk/finansiell rådgivning. Vid akut kris eller
                                vårdbehov ska legitimerad vård eller akuta hjälplinjer kontaktas.
                              </p>
                              <p>
                                <strong>2. Åldersgräns &amp; konto:</strong> Gästläget kan provas utan
                                konto (begränsat till 6 meddelanden/dygn). För att skapa konto och
                                teckna Premium-medlemskap krävs att du har fyllt 18 år.
                              </p>
                              <p>
                                <strong>3. Medlemskap &amp; eget ansvar:</strong> Premium hanteras
                                löpande via Stripe och kan avslutas när som helst under Inställningar.
                                Du äger alltid dina egna val, beslut och handlingar.
                              </p>
                            </>
                          ) : (
                            <>
                              <p className="font-semibold">Integritetspolicy (GDPR) v2.5 (WAYJS / FALK)</p>
                              <p>
                                <strong>1. Dataminimering:</strong> Vi behandlar endast uppgifter som
                                behövs för att leverera tjänsten och följa din utveckling: kontouppgifter,
                                samtalsmeddelanden, kompassvärden, sparade insikter, påminnelser och mål.
                              </p>
                              <p>
                                <strong>2. Säkerhet &amp; RLS:</strong> All användardata lagras
                                krypterat i EU/EES med strikt radnivåsäkerhet (Row Level Security) så
                                att enbart ditt konto har åtkomst till din historik. Betalningar
                                hanteras säkert av Stripe.
                              </p>
                              <p>
                                <strong>3. Dina GDPR-rättigheter:</strong> Du kan när som helst ladda
                                ner ett komplett registerutdrag i JSON-format (inklusive Dashboard-data)
                                eller permanents radera ditt konto och all associerad data under
                                Inställningar &amp; Integritet.
                              </p>
                            </>
                          )}
                        </div>
                      )}

                      <div className="pt-1">
                        <label className={`block text-xs font-medium mb-1 ${subText}`}>
                          Rabattkod / VIP-kod (valfritt)
                        </label>
                        <input
                          type="text"
                          value={promoCode}
                          onChange={(e) => setPromoCode(e.target.value)}
                          placeholder="Ange kod om du har en"
                          maxLength={64}
                          className={`w-full rounded-xl border px-3 py-2 text-sm uppercase tracking-wider ${inputBg}`}
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="mt-2 w-full rounded-xl bg-[#4E5C4B] py-2.5 text-sm font-medium text-white hover:bg-[#3f4b3c] transition disabled:opacity-50"
                  >
                    {loading
                      ? 'Bearbetar...'
                      : authMode === 'login'
                      ? 'Logga in'
                      : promoCode.trim()
                      ? 'Skapa konto & aktivera kod'
                      : activeModal === 'paywall'
                      ? 'Skapa konto & fortsätt till betalning'
                      : 'Skapa konto'}
                  </button>
                </form>
              </>
            )}

            <p className={`pt-2 text-center text-xs ${subText}`}>
              Behöver du hjälp?{' '}
              <a
                href="mailto:support@wayjs.com"
                className="font-medium underline underline-offset-2 hover:opacity-80"
              >
                Kontakta support (support@wayjs.com)
              </a>
            </p>
          </div>
        )}

        {/* 2. FEEDBACK MODAL */}
        {activeModal === 'feedback' && (
          <form onSubmit={handleFeedbackSubmit} className="space-y-4">
            <div className="flex items-center gap-2">
              {selectedFeedbackRating === 'up' ? (
                <ThumbsUp className="h-5 w-5 text-[#4E5C4B]" />
              ) : (
                <ThumbsDown className="h-5 w-5 text-[#C57B57]" />
              )}
              <h2 className="text-lg font-semibold">
                {selectedFeedbackRating === 'up'
                  ? 'Vad var hjälpsamt i svaret?'
                  : 'Rapportera eller ge feedback'}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="falk_feedback_rating"
                  checked={selectedFeedbackRating === 'up'}
                  onChange={() => setSelectedFeedbackRating('up')}
                />
                <span>Positiv</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="falk_feedback_rating"
                  checked={selectedFeedbackRating === 'down'}
                  onChange={() => setSelectedFeedbackRating('down')}
                />
                <span>Förbättring</span>
              </label>
            </div>

            <p className={`text-xs ${subText}`}>
              Din återkoppling hjälper oss att kvalitetssäkra FALK enligt Wayjs principer.
            </p>

            {selectedMessageContent.trim() && (
              <div className={`rounded-lg border px-3 py-2 text-xs space-y-1.5 ${
                darkMode ? 'bg-white/[0.03] border-white/10' : 'bg-[#F3ECE0] border-[#1F241D]/15'
              }`}>
                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeContext}
                    onChange={(e) => setIncludeContext(e.target.checked)}
                    className="mt-0.5 rounded"
                  />
                  <span>
                    <span className="font-medium block">Ta med FALKs svar som kontext</span>
                    <span className="opacity-70 block">
                      Gör det lättare att förstå svaret som feedbacken gäller.
                    </span>
                  </span>
                </label>
                {includeContext && (
                  <p className="text-[11px] opacity-75 line-clamp-3 pl-5 whitespace-pre-wrap">
                    “{selectedMessageContent.trim()}”
                  </p>
                )}
              </div>
            )}

            <textarea
              rows={3}
              value={feedbackComment}
              onChange={(e) => setFeedbackComment(e.target.value)}
              placeholder="Valfri kommentar..."
              className={`w-full rounded-xl border p-3 text-sm outline-none ${inputBg}`}
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-sm opacity-75 hover:opacity-100"
              >
                Avbryt
              </button>
              <button
                type="submit"
                disabled={loading}
                className="rounded-xl bg-[#4E5C4B] px-5 py-2 text-sm font-medium text-white hover:bg-[#3f4b3c] disabled:opacity-50"
              >
                {loading ? 'Skickar...' : 'Skicka feedback'}
              </button>
            </div>
          </form>
        )}

        {/* 3. PÅMINNELSE MODAL */}
        {activeModal === 'reminder' && (
          <form onSubmit={handleReminderSubmit} className="space-y-4">
            <div className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-[#C57B57]" />
              <h2 className="text-lg font-semibold">Ställ in påminnelse</h2>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Kontext / Påminnelsetext</label>
              <textarea
                rows={3}
                required
                value={reminderContent}
                onChange={(e) => setReminderContent(e.target.value)}
                className={`w-full rounded-xl border p-3 text-sm outline-none ${inputBg}`}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium">Frekvens</label>
                <select
                  value={reminderFrequency}
                  onChange={(e) =>
                    setReminderFrequency(e.target.value as 'once' | 'daily' | 'weekly' | 'monthly')
                  }
                  className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                >
                  <option value="once">En gång</option>
                  <option value="daily">Dagligen</option>
                  <option value="weekly">Veckovis</option>
                  <option value="monthly">Månadsvis</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Tidpunkt</label>
                <input
                  type="datetime-local"
                  value={reminderDateTime}
                  onChange={(e) => setReminderDateTime(e.target.value)}
                  className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={alsoSaveAsInsight}
                onChange={(e) => setAlsoSaveAsInsight(e.target.checked)}
                className="rounded border-[#4E5C4B]"
              />
              <span>Spara även detta som en Insikt i högra menyn</span>
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-sm opacity-75 hover:opacity-100"
              >
                Avbryt
              </button>
              <button
                type="submit"
                disabled={loading}
                className="rounded-xl bg-[#4E5C4B] px-5 py-2 text-sm font-medium text-white hover:bg-[#3f4b3c] disabled:opacity-50"
              >
                {loading ? 'Sparar...' : 'Spara påminnelse'}
              </button>
            </div>
          </form>
        )}

        {/* 4. INSIKT / PIN MODAL */}
        {activeModal === 'insight' && (
          <form onSubmit={handleInsightSubmit} className="space-y-4">
            <div className="flex items-center gap-2">
              <Pin className="h-5 w-5 text-[#C57B57]" />
              <h2 className="text-lg font-semibold">Spara som Insikt</h2>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Insikt (redigerbar)</label>
              <textarea
                rows={4}
                required
                value={insightContent}
                onChange={(e) => setInsightContent(e.target.value)}
                className={`w-full rounded-xl border p-3 text-sm outline-none ${inputBg}`}
              />
              <p className={`mt-1 text-[11px] ${subText}`}>
                Länk tillbaka till ursprungskontexten i detta samtal sparas automatiskt.
              </p>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={alsoSetReminder}
                onChange={(e) => setAlsoSetReminder(e.target.checked)}
                className="rounded border-[#4E5C4B]"
              />
              <span>Sätt även en påminnelse för denna insikt</span>
            </label>

            {alsoSetReminder && (
              <div>
                <label className="mb-1 block text-xs font-medium">Påminnelsetidpunkt</label>
                <input
                  type="datetime-local"
                  value={insightReminderDateTime}
                  onChange={(e) => setInsightReminderDateTime(e.target.value)}
                  className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-sm opacity-75 hover:opacity-100"
              >
                Avbryt
              </button>
              <button
                type="submit"
                disabled={loading}
                className="rounded-xl bg-[#4E5C4B] px-5 py-2 text-sm font-medium text-white hover:bg-[#3f4b3c] disabled:opacity-50"
              >
                {loading ? 'Sparar...' : 'Spara insikt'}
              </button>
            </div>
          </form>
        )}

        {/* 5. MÅLTAVLA / MÅL MODAL */}
        {activeModal === 'goal' && (
          <form onSubmit={handleGoalSubmit} className="space-y-4">
            <div className="flex items-center gap-2">
              <Target className="h-5 w-5 text-[#C57B57]" />
              <h2 className="text-lg font-semibold">Skapa nytt Mål</h2>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Målformulering</label>
              <input
                type="text"
                required
                value={goalTitle}
                onChange={(e) => setGoalTitle(e.target.value)}
                placeholder="T.ex. Skapa 30 min återhämtning varje kväll"
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium">Utvecklingsområde</label>
                <select
                  value={goalArea}
                  onChange={(e) => setGoalArea(e.target.value)}
                  className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                >
                  {DEVELOPMENT_AREAS.map((area) => (
                    <option key={area.name} value={area.name}>
                      {area.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Måldatum (valfritt)</label>
                <input
                  type="date"
                  value={goalTargetDate}
                  onChange={(e) => setGoalTargetDate(e.target.value)}
                  className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-sm opacity-75 hover:opacity-100"
              >
                Avbryt
              </button>
              <button
                type="submit"
                disabled={loading}
                className="rounded-xl bg-[#4E5C4B] px-5 py-2 text-sm font-medium text-white hover:bg-[#3f4b3c] disabled:opacity-50"
              >
                {loading ? 'Sparar...' : 'Spara mål i Dashboard'}
              </button>
            </div>
          </form>
        )}

        {/* 6. INSTÄLLNINGAR & INTEGRITET (GDPR) */}
        {activeModal === 'settings' && (
          <div className="space-y-5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#4E5C4B]" />
              <h2 className="text-lg font-semibold">Inställningar &amp; Integritet</h2>
            </div>

            {/* Daglig dagsformspopup (valbar under Inställningar & Integritet) */}
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[#D8CCB8]/40 p-3">
              <div>
                <p className="text-sm font-medium">Daglig dagsformspopup</p>
                <p className={`text-xs ${subText}`}>
                  {dailyMoodPopupEnabled
                    ? 'Aktiverad — visar en kort dagsformscheck (5 val) högst en gång per dag kopplad till kompasskalibreringen.'
                    : 'Avstängd — aktivera om du vill få en kort dagsformscheck en gång per dag.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={dailyMoodPopupEnabled}
                onClick={() => {
                  const next = !dailyMoodPopupEnabled;
                  setDailyMoodPopupEnabled(next);
                  try {
                    if (typeof window !== 'undefined') {
                      window.localStorage.setItem('falk_daily_mood_popup_enabled', String(next));
                      window.dispatchEvent(
                        new CustomEvent('falk:daily-mood-toggle', { detail: { enabled: next } })
                      );
                    }
                  } catch {
                    // ignore storage errors
                  }
                }}
                className={`shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                  dailyMoodPopupEnabled
                    ? 'bg-[#4E5C4B] text-white'
                    : 'border border-[#D8CCB8] hover:bg-black/5'
                }`}
              >
                {dailyMoodPopupEnabled ? 'På' : 'Av'}
              </button>
            </div>

            {/* Vy / Tema */}
            <div className="flex items-center justify-between rounded-xl border border-[#D8CCB8]/40 p-3">
              <div>
                <p className="text-sm font-medium">Utseende / Vy</p>
                <p className={`text-xs ${subText}`}>
                  {darkMode ? 'Mörkt läge aktivt' : 'Standardläge (#E8DCC4) aktivt'}
                </p>
              </div>
              <button
                type="button"
                onClick={onToggleDarkMode}
                className="flex items-center gap-2 rounded-xl border border-[#4E5C4B]/40 px-3 py-1.5 text-xs font-medium hover:bg-[#4E5C4B]/10 transition"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                {darkMode ? 'Byt till Standard' : 'Byt till Mörk vy'}
              </button>
            </div>

            {/* FALKs Röst (endast Premium / B2B) */}
            <div className="rounded-xl border border-[#D8CCB8]/40 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  <Volume2 className="h-4 w-4 text-[#4E5C4B]" />
                  <span>FALKs röst</span>
                </div>
                {(!isPremium || isGuest) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#C57B57]/15 px-2 py-0.5 text-[10px] font-semibold text-[#C57B57]">
                    <Lock className="h-3 w-3" />
                    PREMIUM
                  </span>
                )}
              </div>

              {isPremium && !isGuest ? (
                <>
                  <p className={`text-xs ${subText}`}>
                    Välj vilken röst FALK använder vid högläsning i chatten och moderatorn.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={selectedVoice}
                      onChange={(e) => handleVoiceChange(e.target.value)}
                      aria-label="Välj röst för FALK"
                      className={`flex-1 rounded-xl border px-3 py-1.5 text-xs font-medium outline-none ${inputBg}`}
                    >
                      {FALK_TTS_VOICES.map((voice) => (
                        <option key={voice.id} value={voice.id}>
                          {voice.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handlePreviewVoice}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#4E5C4B]/40 px-3 py-1.5 text-xs font-medium hover:bg-[#4E5C4B]/10 transition"
                    >
                      {isPreviewingVoice ? (
                        <>
                          <Square className="h-3.5 w-3.5" />
                          <span>Stoppa</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>Provlyssna</span>
                        </>
                      )}
                    </button>
                  </div>
                </>
              ) : (
                <p className={`text-xs ${subText}`}>
                  Röstbyte med naturliga AI-röster ingår i Premium. Som gäst används enhetens standardröst vid högläsning.
                </p>
              )}
            </div>

            {/* Profil (enbart inloggad) */}
            {!isGuest && (
              <form onSubmit={handleUpdateProfile} className="space-y-3 rounded-xl border border-[#D8CCB8]/40 p-3">
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  <User className="h-4 w-4 text-[#4E5C4B]" />
                  <span>Profil &amp; Inloggning</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={settingsName}
                    onChange={(e) => setSettingsName(e.target.value)}
                    placeholder="Användarnamn"
                    className={`rounded-xl border px-3 py-1.5 text-sm outline-none ${inputBg}`}
                  />
                  <input
                    type="email"
                    value={settingsEmail}
                    onChange={(e) => setSettingsEmail(e.target.value)}
                    placeholder="E-postadress"
                    className={`rounded-xl border px-3 py-1.5 text-sm outline-none ${inputBg}`}
                  />
                </div>
                <p className={`text-[11px] ${subText}`}>
                  Vid ändring av e-postadress skickas en bekräftelselänk till inkorgen innan adressen byts.
                </p>
                <div className="pt-1 border-t border-[#D8CCB8]/40 space-y-2">
                  <p className={`text-xs font-medium ${subText}`}>Byt lösenord (valfritt)</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="password"
                      minLength={6}
                      autoComplete="new-password"
                      value={settingsNewPassword}
                      onChange={(e) => setSettingsNewPassword(e.target.value)}
                      placeholder="Nytt lösenord (minst 6 tecken)"
                      className={`rounded-xl border px-3 py-1.5 text-sm outline-none ${inputBg}`}
                    />
                    <input
                      type="password"
                      minLength={6}
                      autoComplete="new-password"
                      value={settingsConfirmPassword}
                      onChange={(e) => setSettingsConfirmPassword(e.target.value)}
                      placeholder="Bekräfta nytt lösenord"
                      className={`rounded-xl border px-3 py-1.5 text-sm outline-none ${inputBg}`}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="rounded-xl bg-[#4E5C4B] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3f4b3c] disabled:opacity-50"
                >
                  {loading ? 'Sparar...' : 'Spara ändringar'}
                </button>
              </form>
            )}

            {/* Medlemskap & Betalmetod */}
            <div className="rounded-xl border border-[#D8CCB8]/40 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  <CreditCard className="h-4 w-4 text-[#C57B57]" />
                  <span>Medlemskap</span>
                </div>
                <span className="rounded-full bg-[#4E5C4B] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                  {isPremium ? 'PREMIUM' : 'GÄST'}
                </span>
              </div>

              {isPremium ? (
                hasB2bSeat ? (
                  <p className="text-xs opacity-80">
                    Ditt Premium-medlemskap är aktivt utan privat kortdebitering.
                  </p>
                ) : (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={openBillingPortal}
                    className="flex items-center gap-1.5 rounded-xl border border-[#4E5C4B]/40 px-3 py-2 text-xs font-medium hover:bg-[#4E5C4B]/10 transition"
                  >
                    <span>Hantera medlemskap &amp; betalningsmetod</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                )
              ) : (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => (isGuest ? setAuthMode('register') : startStripeCheckout())}
                  className="rounded-xl bg-[#C57B57] px-3 py-2 text-xs font-medium text-white hover:bg-[#b56d4a] transition"
                >
                  {isGuest ? 'Skapa konto för Premium' : 'Uppgradera till Premium'}
                </button>
              )}
            </div>

            {/* Juridiska dokument (v2.5) */}
            <div className="rounded-xl border border-[#D8CCB8]/40 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">Villkor &amp; Integritetspolicy</p>
                <span className="text-[11px] font-medium opacity-70">
                  Version 2.5
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowLegalDoc(showLegalDoc === 'terms' ? null : 'terms')}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    showLegalDoc === 'terms'
                      ? 'border-[#4E5C4B] bg-[#4E5C4B] text-white'
                      : 'border-[#D8CCB8] hover:bg-black/5'
                  }`}
                >
                  Användarvillkor v2.5
                </button>
                <button
                  type="button"
                  onClick={() => setShowLegalDoc(showLegalDoc === 'privacy' ? null : 'privacy')}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    showLegalDoc === 'privacy'
                      ? 'border-[#4E5C4B] bg-[#4E5C4B] text-white'
                      : 'border-[#D8CCB8] hover:bg-black/5'
                  }`}
                >
                  Integritetspolicy v2.5
                </button>
              </div>
              {showLegalDoc && (
                <div className="max-h-[45vh] overflow-y-auto rounded-lg border border-[#D8CCB8]/60 bg-black/5 p-3 text-xs leading-relaxed space-y-2.5">
                  {showLegalDoc === 'terms' ? (
                    <>
                      <p className="font-semibold">Användarvillkor v2.5 – WAYJS / FALK (Gällande 2026)</p>
                      <p>
                        <strong>1. Tjänstens omfattning:</strong> FALK är en digital mentor byggd på
                        Wayjs metodik för självreflektion, omdöme och självledarskap. Tjänsten
                        utgör inte hälso- och sjukvård, psykologisk behandling, terapi eller
                        juridisk/finansiell rådgivning. Vid akut kris eller behov av professionell
                        vård ska legitimerad vårdgivare eller akuta resurser kontaktas.
                      </p>
                      <p>
                        <strong>2. Ålderskrav &amp; kontonivåer:</strong> Gästläget kan användas utan
                        registrering med en begränsning på 6 meddelanden och svar per dygn.
                        Kontoregistrering och Premium-medlemskap kräver att användaren är minst 18 år.
                      </p>
                      <p>
                        <strong>3. Prenumeration &amp; betalning:</strong> Premium debiteras löpande
                        via Stripe. Du kan när som helst administrera betalningsmetod eller säga upp
                        ditt medlemskap under <em>Hantera medlemskap &amp; betalningsmetod</em> ovan.
                      </p>
                      <p>
                        <strong>4. Användarens självbestämmande:</strong> FALK ger perspektiv och
                        reflektionsfrågor, men du äger alltid fullt ansvar för dina egna beslut,
                        prioriteringar och handlingar.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-semibold">Integritetspolicy (GDPR) v2.5 – WAYJS / FALK (Gällande 2026)</p>
                      <p>
                        <strong>1. Personuppgifter som behandlas:</strong> Vi tillämpar strikt
                        dataminimering och lagrar enbart uppgifter som krävs för tjänsten:
                        e-postadress, visningsnamn, konversationshistorik, kompasskalibreringar,
                        sparade insikter, påminnelser, mål samt prenumerationsstatus.
                      </p>
                      <p>
                        <strong>2. Lagring, kryptering &amp; åtkomstkontroll:</strong> All data
                        skyddas med kryptering och radnivåsäkerhet (Row Level Security / RLS),
                        vilket säkerställer att endast ditt autentiserade konto kommer åt dina
                        uppgifter. Dina samtal säljs aldrig vidare till tredje part.
                      </p>
                      <p>
                        <strong>3. Betalningar &amp; underbiträden:</strong> Betalningsuppgifter
                        hanteras uteslutande av PCI-certifierade Stripe. AI-generering sker via
                        krypterade API-anrop med dataskyddsavtal.
                      </p>
                      <p>
                        <strong>4. Rätt till registerutdrag &amp; radering (GDPR art. 15 &amp; 17):</strong>{' '}
                        Du har full rätt att när som helst exportera all din lagrade data i
                        maskinläsbart JSON-format (inklusive Dashboard-historik) samt att
                        omedelbart och permanent radera ditt konto, all din data och eventuellt
                        aktivt medlemskap via knapparna nedan.
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* GDPR: Export & Radering (för inloggade) */}
            {!isGuest && (
              <div className="rounded-xl border border-[#D8CCB8]/40 p-3 space-y-3">
                <p className="text-sm font-medium">Dina GDPR-rättigheter</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleExportGdprData}
                    className="flex items-center gap-1.5 rounded-xl border border-[#4E5C4B] px-3 py-2 text-xs font-medium hover:bg-[#4E5C4B]/10 transition"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Exportera all data (inkl. Dashboard)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirm(!showDeleteConfirm)}
                    className="flex items-center gap-1.5 rounded-xl border border-red-500/50 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Radera konto och all data</span>
                  </button>
                </div>

                {showDeleteConfirm && (
                  <div className="rounded-xl border border-red-500/40 bg-red-500/5 p-3 space-y-2 text-xs">
                    <p className="font-medium text-red-700 dark:text-red-300">
                      Varning: Detta raderar permanent ditt konto, alla samtal, kompassvärden,
                      insikter, påminnelser, mål och avslutar eventuellt medlemskap.
                    </p>
                    <input
                      type="text"
                      value={deleteConfirmText}
                      onChange={(e) => setDeleteConfirmText(e.target.value)}
                      placeholder="Skriv RADERA för att bekräfta"
                      className={`w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none ${inputBg}`}
                    />
                    <button
                      type="button"
                      disabled={loading || deleteConfirmText !== 'RADERA'}
                      onClick={handleDeleteAccount}
                      className="rounded-lg bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-700 disabled:opacity-40"
                    >
                      {loading ? 'Raderar...' : 'Bekräfta permanent radering'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* KONSULTATIONSFORMULÄR */}
        {activeModal === 'consultation' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setErrorMsg(null);
              setSuccessMsg(null);
              const trimmedName = consultName.trim();
              const trimmedEmail = consultEmail.trim();
              const trimmedPhone = consultPhone.trim();

              if (!trimmedName) {
                setErrorMsg('Namn är obligatoriskt.');
                return;
              }
              if (!trimmedEmail && !trimmedPhone) {
                setErrorMsg('Ange minst e-postadress eller telefonnummer.');
                return;
              }
              if (consultContactWay === 'phone' && !trimmedPhone) {
                setErrorMsg('Telefonnummer är obligatoriskt när du väljer telefon som kontaktväg.');
                return;
              }

              setLoading(true);
              try {
                const headers = await getAuthHeaders();
                const res = await fetch(`${backendUrl}/api/consultation`, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    ...headers,
                  },
                  body: JSON.stringify({
                    name: trimmedName,
                    email: trimmedEmail,
                    phone: trimmedPhone,
                    preferred_contact: consultContactWay,
                    coaching_format: consultFormat,
                    session_summary: consultSummary.trim(),
                    other_notes: consultOther.trim(),
                    session_id: currentSessionId || undefined,
                  }),
                });
                const payload = await res.json().catch(() => ({}));
                if (!res.ok || payload.status === 'error') {
                  setErrorMsg(payload.message || 'Kunde inte skicka konsultationsförfrågan.');
                } else {
                  setSuccessMsg(payload.message || 'Din konsultationsförfrågan har skickats till support@wayjs.com.');
                }
              } catch {
                setErrorMsg('Nätverksfel vid utskick. Försök igen.');
              } finally {
                setLoading(false);
              }
            }}
            className="space-y-4"
          >
            <div>
              <h2 className="text-lg font-semibold">Konsultationsformulär</h2>
              <p className={`text-xs mt-1 ${subText}`}>
                Vill du fortsätta tillsammans med en människa? Fyll i dina uppgifter så har vi av oss så snart som möjligt.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium">Önskat format</label>
              <div className="grid grid-cols-3 gap-2">
                {(['1-on-1', 'Par', 'Grupp'] as const).map((fmt) => {
                  const active = consultFormat === fmt;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setConsultFormat(fmt)}
                      className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                        active
                          ? 'border-[#4E5C4B] bg-[#4E5C4B] text-white'
                          : `${inputBg} hover:opacity-85`
                      }`}
                    >
                      {fmt}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium">Namn *</label>
              <input
                type="text"
                required
                value={consultName}
                onChange={(e) => setConsultName(e.target.value)}
                placeholder="Ditt namn"
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium">
                  E-post {consultContactWay === 'email' && !consultPhone.trim() ? '*' : '(valfri om telefon anges)'}
                </label>
                <input
                  type="email"
                  value={consultEmail}
                  onChange={(e) => setConsultEmail(e.target.value)}
                  placeholder="namn@exempel.se"
                  className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium">
                  Telefon {consultContactWay === 'phone' ? '*' : '(valfri om e-post anges)'}
                </label>
                <input
                  type="tel"
                  required={consultContactWay === 'phone'}
                  value={consultPhone}
                  onChange={(e) => setConsultPhone(e.target.value)}
                  placeholder="+46 70 123 45 67"
                  className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium">Hur vill du helst bli kontaktad? *</label>
              <div className="flex gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="consult_contact_way"
                    checked={consultContactWay === 'email'}
                    onChange={() => setConsultContactWay('email')}
                  />
                  <span>E-post</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="consult_contact_way"
                    checked={consultContactWay === 'phone'}
                    onChange={() => setConsultContactWay('phone')}
                  />
                  <span>Telefon (kräver telefonnummer)</span>
                </label>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium">
                Sammanfattning från sessionen (valfri – du kan granska och ändra innan utskick)
              </label>
              <textarea
                rows={3}
                value={consultSummary}
                onChange={(e) => setConsultSummary(e.target.value)}
                placeholder="Granska eller redigera en kort sammanfattning av vad du utforskat i sessionen..."
                className={`w-full rounded-xl border px-3 py-2 text-xs outline-none ${inputBg}`}
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium">
                Övrigt – är det någonting annat du vill berätta?
              </label>
              <textarea
                rows={2}
                value={consultOther}
                onChange={(e) => setConsultOther(e.target.value)}
                placeholder="Skriv fritt om det är något annat du vill dela med dig av..."
                className={`w-full rounded-xl border px-3 py-2 text-xs outline-none ${inputBg}`}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#4E5C4B] py-2.5 text-sm font-medium text-white hover:bg-[#3f4b3c] transition disabled:opacity-50"
            >
              {loading ? 'Skickar...' : 'Skicka konsultationsförfrågan'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
