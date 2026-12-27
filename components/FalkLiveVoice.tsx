'use client';

import { getFalkVoice } from '../lib/falkVoice';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Headphones, LoaderCircle } from 'lucide-react';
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
      const selectedVoice = getFalkVoice();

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
          sessionData.code === 'VOICE_ELIGIBILITY_REQUIRED'
            ? 'Röstsamtalet kunde inte startas.'
            : sessionData.message || 'Kunde inte skapa röstsamtalet.'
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
        if (peer?.connectionState === 'connected') {
          setStatus('connected');
        }

        if (
          peer?.connectionState === 'failed' ||
          peer?.connectionState === 'closed'
        ) {
          stopVoice();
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

      // FALK: sessionsspecifik avslutshantering.
      let endState: 'idle' | 'requested' | 'awaiting' | 'closing' = 'idle';
      let confirmationResponseId: string | null = null;
      let farewellResponseId: string | null = null;
      let confirmationPlayed = false;
      let affirmative = false;
      let confirmationItemId: string | null = null;
      let transcriptionReceived = false;
      let pendingConfirm: string | null = null;
      let confirmationDeadline = 0;
      const responseTurns = new Map<string, string>();
      let responsePurpose: 'question' | 'farewell' | null = null;
      const handledCalls = new Set<string>();
      const completedResponses = new Set<string>();
      const stoppedResponses = new Set<string>();

      const resetEndState = () => {
        endState = 'idle';
        confirmationResponseId = null;
        farewellResponseId = null;
        confirmationPlayed = false;
        affirmative = false;
        confirmationItemId = null;
        transcriptionReceived = false;
        pendingConfirm = null;
        confirmationDeadline = 0;
        responseTurns.clear();
        responsePurpose = null;
      };

      const sendEvent = (payload: Record<string, unknown>) => {
        if (isCurrentAttempt() && dataChannel.readyState === 'open') {
          dataChannel.send(JSON.stringify(payload));
        }
      };

      const checkPlayback = (responseId: string) => {
        if (!completedResponses.has(responseId) ||
            !stoppedResponses.has(responseId)) return;

        if (endState === 'requested' &&
            responseId === confirmationResponseId) {
          confirmationPlayed = true;
          confirmationDeadline = Date.now() + 30000;
          endState = 'awaiting';
        }

        if (endState === 'closing' &&
            responseId === farewellResponseId) {
          stopVoice();
        }
      };

      const resolveConfirmation = (callId: string, accepted: boolean) => {
        pendingConfirm = null;
        const instruction = accepted
          ? 'Säg en kort varm avskedsfras utan följdfrågor.'
          : 'Avslut nekades. Fortsätt samtalet utan att avsluta.';

        if (accepted) {
          endState = 'closing';
          affirmative = false;
          responsePurpose = 'farewell';
        } else {
          resetEndState();
        }

        sendEvent({
          type: 'conversation.item.create',
          item: {
            type: 'function_call_output',
            call_id: callId,
            output: JSON.stringify({ accepted, instruction }),
          },
        });

        sendEvent({
          type: 'response.create',
          response: {
            instructions: instruction,
            tool_choice: 'none',
          },
        });
      };

      dataChannel.onmessage = (event) => {
        if (!isCurrentAttempt()) return;

        try {
          const payload = JSON.parse(event.data);

          if (payload.type === 'error') {
            console.error('FALK Voice event error:', payload.type);
            resetEndState();
            return;
          }

          if (payload.type === 'input_audio_buffer.speech_started') {
            affirmative = false;

            if (pendingConfirm) {
              sendEvent({
                type: 'conversation.item.create',
                item: {
                  type: 'function_call_output',
                  call_id: pendingConfirm,
                  output: JSON.stringify({ accepted: false }),
                },
              });
              pendingConfirm = null;
            }

            if (endState === 'closing' ||
                endState === 'requested' ||
                (endState === 'awaiting' &&
                 Date.now() > confirmationDeadline)) {
              resetEndState();
            } else if (endState === 'awaiting') {
              confirmationItemId =
                typeof payload.item_id === 'string'
                  ? payload.item_id
                  : null;
              transcriptionReceived = false;
              responseTurns.clear();
            }
          }

          if (
            payload.type ===
              'conversation.item.input_audio_transcription.completed' &&
            endState === 'awaiting' &&
            confirmationPlayed &&
            confirmationItemId !== null &&
            payload.item_id === confirmationItemId &&
            !transcriptionReceived
          ) {
            transcriptionReceived = true;
            const transcript = String(payload.transcript || '')
              .toLocaleLowerCase('sv-SE')
              .replace(/[.,!?]/g, '')
              .replace(/\\s+/g, ' ')
              .trim();

            affirmative = /^(ja|ja tack|japp|absolut|ja avsluta|ja avsluta sessionen|ja avsluta samtalet|ja det vill jag|ja gärna|ja gör det|ja det kan du göra)$/.test(transcript);

            if (pendingConfirm) {
              resolveConfirmation(
                pendingConfirm,
                affirmative && Date.now() <= confirmationDeadline
              );
            } else if (!affirmative) {
              resetEndState();
            }
          }

          if (payload.type === 'response.created') {
            const responseId = payload.response?.id;

            if (typeof responseId === 'string') {
              if (endState === 'awaiting' && confirmationItemId) {
                responseTurns.set(responseId, confirmationItemId);
              }
              if (responsePurpose === 'question' &&
                  endState === 'requested') {
                confirmationResponseId = responseId;
                responsePurpose = null;
              } else if (responsePurpose === 'farewell' &&
                         endState === 'closing') {
                farewellResponseId = responseId;
                responsePurpose = null;
              }
            }
          }

          if (payload.type === 'output_audio_buffer.cleared') {
            if (endState !== 'idle') resetEndState();
          }

          if (payload.type === 'output_audio_buffer.stopped' &&
              typeof payload.response_id === 'string') {
            stoppedResponses.add(payload.response_id);
            checkPlayback(payload.response_id);
          }

          if (payload.type !== 'response.done') return;

          const response = payload.response;
          const responseId = response?.id;

          if (typeof responseId !== 'string') return;

          if (response.status !== 'completed') {
            if (responseId === confirmationResponseId ||
                responseId === farewellResponseId) {
              resetEndState();
            }
            return;
          }

          completedResponses.add(responseId);
          checkPlayback(responseId);

          if (!isCurrentAttempt()) return;

          const calls = Array.isArray(response.output)
            ? response.output.filter(
                (item: any) =>
                  item.type === 'function_call' &&
                  item.name === 'falk_session_end' &&
                  typeof item.call_id === 'string' &&
                  !handledCalls.has(item.call_id)
              )
            : [];

          for (const call of calls) {
            handledCalls.add(call.call_id);

            let action = '';
            try {
              action = JSON.parse(call.arguments || '{}').action;
            } catch {
              // Ogiltiga argument godkänns aldrig.
            }

            let accepted = false;
            let instruction = 'Fortsätt samtalet utan att avsluta.';

            if (calls.length === 1 && action === 'request' &&
                endState !== 'closing') {
              resetEndState();
              endState = 'requested';
              responsePurpose = 'question';
              accepted = true;
              instruction =
                'Säg endast: Vill du att jag avslutar vår livesession?';
            } else if (calls.length === 1 && action === 'confirm' &&
                       endState === 'awaiting' &&
                       confirmationPlayed &&
                       confirmationItemId !== null &&
                       responseTurns.get(responseId) === confirmationItemId &&
                       Date.now() <= confirmationDeadline) {
              if (transcriptionReceived) {
                resolveConfirmation(call.call_id, affirmative);
              } else {
                pendingConfirm = call.call_id;
                const waitingCall = call.call_id;
                window.setTimeout(() => {
                  if (isCurrentAttempt() &&
                      pendingConfirm === waitingCall) {
                    resolveConfirmation(waitingCall, false);
                  }
                }, 5000);
              }
              continue;
            } else if (action === 'cancel') {
              resetEndState();
              accepted = true;
            } else if (action === 'confirm') {
              resetEndState();
              instruction =
                'Avslut nekades. Fråga på nytt vid tydlig avslutsavsikt.';
            }

            sendEvent({
              type: 'conversation.item.create',
              item: {
                type: 'function_call_output',
                call_id: call.call_id,
                output: JSON.stringify({ accepted, instruction }),
              },
            });

            if (calls.length === 1) {
              sendEvent({
                type: 'response.create',
                response: {
                  instructions: instruction,
                  tool_choice: 'none',
                },
              });
            }
          }
        } catch {
          resetEndState();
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

      if (peer.connectionState === 'connected') {
        setStatus('connected');
      }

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
          status === 'connected'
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
            ? 'text-[#16A34A]'
            : status === 'connecting'
              ? 'text-[#C57B57]'
              : darkMode
                ? 'text-[#B8B0A2] hover:bg-[#32302B]'
                : 'text-[#5A544B] hover:bg-[#F2ECE0]'
        } disabled:opacity-40`}
      >
        {status === 'connecting' ? (
          <LoaderCircle className="w-5 h-5 animate-spin" />
        ) : (
          <Headphones className="w-5 h-5" />
        )}
      </button>

      <audio ref={audioRef} autoPlay playsInline />

      {status !== 'idle' && (
        <span
          role="status"
          aria-live="polite"
          className="sr-only"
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
