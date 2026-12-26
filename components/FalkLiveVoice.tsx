'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Headphones, PhoneOff, LoaderCircle } from 'lucide-react';
import { getAuthHeaders } from '@/lib/supabase';
import type { FocusSliders } from '@/lib/types';

interface FalkLiveVoiceProps {
  backendUrl: string;
  focusSliders: FocusSliders;
  isPremium: boolean;
  isGuest: boolean;
  darkMode: boolean;
}

type VoiceStatus = 'idle' | 'connecting' | 'connected' | 'error';

export default function FalkLiveVoice({
  backendUrl,
  focusSliders,
  isPremium,
  isGuest,
  darkMode,
}: FalkLiveVoiceProps) {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [errorMessage, setErrorMessage] = useState('');

  const peerRef = useRef<RTCPeerConnection | null>(null);
  const microphoneRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mountedRef = useRef(true);
  const attemptRef = useRef(0);

  const stopVoice = useCallback(() => {
    attemptRef.current += 1;

    microphoneRef.current?.getTracks().forEach((track) => track.stop());
    microphoneRef.current = null;

    peerRef.current?.close();
    peerRef.current = null;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
    }

    setStatus('idle');
    setErrorMessage('');
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      attemptRef.current += 1;

      microphoneRef.current?.getTracks().forEach((track) => track.stop());
      peerRef.current?.close();
      peerRef.current = null;
      microphoneRef.current = null;

      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.srcObject = null;
      }
    };
  }, []);

  const startVoice = async () => {
    if (!isPremium || isGuest || status === 'connecting') return;

    const attempt = ++attemptRef.current;

    setStatus('connecting');
    setErrorMessage('');

    let peer: RTCPeerConnection | null = null;
    let microphone: MediaStream | null = null;

    const isCurrentAttempt = () =>
      mountedRef.current && attemptRef.current === attempt;

    try {
      if (!navigator.mediaDevices?.getUserMedia ||
          typeof RTCPeerConnection === 'undefined') {
        throw new Error('Webbläsaren stöder inte Live Voice.');
      }

      // 1. Hämta autentiserad FALK-session.
      const headers = await getAuthHeaders();

      if (!headers.Authorization) {
        throw new Error('Logga in för att använda FALK Live Voice.');
      }

      // Läs samma röstval som vanlig FALK TTS använder.
      let selectedVoice = 'onyx';
      try {
        const storedVoice = window.localStorage.getItem('falk_tts_voice');
        if (storedVoice) selectedVoice = storedVoice;
      } catch {
        // Använd standardvalet om localStorage inte är tillgängligt.
      }

      // 2. Skapa FALK-session med befintlig backend.
      const sessionResponse = await fetch(
        `${backendUrl}/api/voice/session`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            focus: focusSliders,
            voice: selectedVoice,
          }),
        }
      );

      const sessionData = await sessionResponse.json();

      if (!sessionResponse.ok) {
        throw new Error(
          sessionData.message || 'Kunde inte skapa röstsamtalet.'
        );
      }

      if (!isCurrentAttempt()) return;

      const ephemeralKey = sessionData.client_secret;

      if (typeof ephemeralKey !== 'string' || !ephemeralKey) {
        throw new Error('Ogiltig röstsessionsnyckel från servern.');
      }

      // 3. Skapa WebRTC-anslutning.
      peer = new RTCPeerConnection();
      peerRef.current = peer;

      const remoteAudio = audioRef.current;

      if (!remoteAudio) {
        throw new Error('Ljuduppspelningen kunde inte initieras.');
      }

      peer.ontrack = (event) => {
        if (!isCurrentAttempt()) return;

        if (event.streams[0]) {
          remoteAudio.srcObject = event.streams[0];
          remoteAudio.play().catch(() => {
            if (isCurrentAttempt()) {
              setErrorMessage(
                'Klicka på ljuduppspelningen om ljudet blockeras.'
              );
            }
          });
        }
      };

      peer.onconnectionstatechange = () => {
        if (!isCurrentAttempt()) return;

        if (
          peer?.connectionState === 'failed' ||
          peer?.connectionState === 'closed'
        ) {
          setStatus('error');
          setErrorMessage('Röstanslutningen bröts. Försök igen.');
        }
      };

      // 4. Begär mikrofonåtkomst.
      microphone = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      if (!isCurrentAttempt()) {
        microphone.getTracks().forEach((track) => track.stop());
        peer.close();
        return;
      }

      microphoneRef.current = microphone;

      microphone.getAudioTracks().forEach((track) => {
        peer!.addTrack(track, microphone!);
      });

      // 5. Skapa OpenAI event-kanal.
      const dataChannel = peer.createDataChannel('oai-events');

      dataChannel.onmessage = (event) => {
        if (!isCurrentAttempt()) return;

        try {
          const payload = JSON.parse(event.data);

          if (payload.type === 'error') {
            console.error('FALK Voice event error:', payload.type);
          }
        } catch {
          // Ignorera ogiltiga event.
        }
      };

      // 6. Skapa SDP-erbjudande.
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);

      if (!isCurrentAttempt()) return;

      const localSdp = peer.localDescription?.sdp;

      if (!localSdp) {
        throw new Error('WebRTC kunde inte skapa SDP-erbjudandet.');
      }

      // 7. Anslut direkt till OpenAI Realtime GA.
      const realtimeResponse = await fetch(
        'https://api.openai.com/v1/realtime/calls',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ephemeralKey}`,
            'Content-Type': 'application/sdp',
          },
          body: localSdp,
        }
      );

      if (!realtimeResponse.ok) {
        throw new Error('OpenAI kunde inte etablera röstanslutningen.');
      }

      const answerSdp = await realtimeResponse.text();

      if (!isCurrentAttempt()) return;

      if (!answerSdp.trim()) {
        throw new Error('OpenAI returnerade ett tomt SDP-svar.');
      }

      // 8. Slutför WebRTC-handshake.
      await peer.setRemoteDescription({
        type: 'answer',
        sdp: answerSdp,
      });

      if (!isCurrentAttempt()) return;

      setStatus('connected');

    } catch (error) {
      microphone?.getTracks().forEach((track) => track.stop());

      if (peer && peerRef.current === peer) {
        peer.close();
        peerRef.current = null;
      }

      if (!isCurrentAttempt()) return;

      microphoneRef.current = null;

      setStatus('error');

      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Ett oväntat fel uppstod i Live Voice.'
      );
    }
  };

  const buttonClass =
    'shrink-0 p-1.5 sm:p-2 rounded-xl transition flex items-center justify-center';

  return (
    <>
      <button
        type="button"
        onClick={
          status === 'connected' || status === 'error'
            ? stopVoice
            : startVoice
        }
        disabled={!isPremium || isGuest || status === 'connecting'}
        aria-label={
          status === 'connected'
            ? 'Avsluta Live Voice'
            : 'Starta FALK Live Voice'
        }
        aria-pressed={status === 'connected'}
        title={
          !isPremium || isGuest
            ? 'Live Voice kräver Premium'
            : status === 'connected'
              ? 'Avsluta röstsamtalet'
              : 'Starta Live Voice'
        }
        className={`${buttonClass} ${
          status === 'connected'
            ? 'bg-[#C57B57] text-white'
            : status === 'connecting'
              ? 'text-[#C57B57]'
              : darkMode
                ? 'text-[#B8B0A2] hover:bg-[#32302B]'
                : 'text-[#5A544B] hover:bg-[#F2ECE0]'
        } disabled:opacity-40`}
      >
        {status === 'connecting' ? (
          <LoaderCircle className="w-5 h-5 animate-spin" />
        ) : status === 'connected' ? (
          <PhoneOff className="w-5 h-5" />
        ) : (
          <Headphones className="w-5 h-5" />
        )}
      </button>

      <audio ref={audioRef} autoPlay playsInline />

      {status !== 'idle' && (
        <span
          role="status"
          aria-live="polite"
          className="text-xs"
        >
          {status === 'connecting'
            ? 'Ansluter till FALK...'
            : status === 'connected'
              ? 'FALK Live Voice är aktivt'
              : errorMessage}
        </span>
      )}
    </>
  );
}
