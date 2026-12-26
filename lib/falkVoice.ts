export const FALK_DEFAULT_VOICE = 'sage';

export const FALK_VOICE_STORAGE_KEY = 'falk_tts_voice';

export const FALK_VOICES = [
  { id: 'sage', label: 'Sage – Eftertänksam & varm (Standard)' },
  { id: 'alloy', label: 'Alloy – Avskalad & saklig' },
  { id: 'ash', label: 'Ash – Klar & stadig' },
  { id: 'ballad', label: 'Ballad' },
  { id: 'coral', label: 'Coral – Vänlig & tydlig' },
  { id: 'echo', label: 'Echo – Balanserad & neutral' },
  { id: 'shimmer', label: 'Shimmer – Ljus & stillsam' },
  { id: 'verse', label: 'Verse' },
  { id: 'marin', label: 'Marin' },
  { id: 'cedar', label: 'Cedar' },
] as const;

export type FalkVoice = typeof FALK_VOICES[number]['id'];

export function normalizeFalkVoice(value: unknown): FalkVoice {
  const voice = typeof value === 'string'
    ? value.trim().toLowerCase()
    : '';

  return FALK_VOICES.find(item => item.id === voice)?.id
    ?? FALK_DEFAULT_VOICE;
}

export function getFalkVoice(): FalkVoice {
  if (typeof window === 'undefined') {
    return FALK_DEFAULT_VOICE;
  }

  try {
    return normalizeFalkVoice(
      window.localStorage.getItem(FALK_VOICE_STORAGE_KEY)
    );
  } catch {
    return FALK_DEFAULT_VOICE;
  }
}

export function saveFalkVoice(value: unknown): FalkVoice {
  const voice = normalizeFalkVoice(value);

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(FALK_VOICE_STORAGE_KEY, voice);
    } catch {
      // Ignore unavailable browser storage.
    }
  }

  return voice;
}
