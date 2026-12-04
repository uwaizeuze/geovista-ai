"use client";

import { PanelGrip } from "@/components/ui/PanelGrip";
import { isUrgentSafetyIntent } from "@/lib/emergency";
import { CHAT_STREAM_TYPE, readChatResponse } from "@/lib/ai/chat-stream";
import { isDrivingPrompt, routeEndpoints } from "@/lib/ai/navigation-intent";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Sparkles, X, Loader2, MapPin, Volume2, VolumeX, Maximize2, Minimize2, PanelTopOpen, Languages } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type {
  AgentResponsePayload,
  DestinationRecord,
  MapUIAction,
  RouteResult,
} from "@/lib/types/geo";
import { cn, formatCoordinates } from "@/lib/utils";
import { AssistantMessage, type ChatTurn } from "@/components/ai/AssistantMessage";
import { AssistantInput } from "@/components/ai/AssistantInput";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const emptySubscribe = () => () => {};

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[-*_]{3,}$/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/→/g, " to ")
    .replace(/km\/h/gi, "kilometers per hour")
    .replace(/°C/g, " degrees Celsius")
    .replace(/°F/g, " degrees Fahrenheit")
    .replace(/\s+/g, " ")
    .trim();
}

export type CopilotMode = "compact" | "expanded" | "fullscreen";
const VOICE_LANGUAGES = {
  "en-IN": "English", "hi-IN": "हिन्दी", "ur-IN": "اردو", "ks-IN": "کٲشُر",
} as const;
type VoiceLanguage = keyof typeof VOICE_LANGUAGES;

interface GeoVistaAssistantProps {
  activeRoute?: RouteResult | null;
  enabledLayers?: readonly string[];
  onModeChange?: (mode: CopilotMode) => void;
  tripDestination?: { name: string; lat: number; lng: number };
  onLocateForRoute: () => Promise<{ lat: number; lng: number }>;
  open: boolean;
  citySlug: string;
  cityName: string;
  selectedDestination: DestinationRecord | null;
  viewportCoords: { lng: number; lat: number; zoom: number };
  simulateTraffic: boolean;
  externalPrompt: string | null;
  voiceStartNonce: number;
  onEmergency?: (query:string) => void;
  onClose: () => void;
  onClearExternalPrompt: () => void;
  onExecuteMapActions: (actions: MapUIAction[], route?: RouteResult | null) => void;
  onFlyToDestination: (dest: DestinationRecord) => void;
}

const SAMPLE_QUERIES = [
  "Show traffic, hotels & daily local commuter hubs around Connaught Place New Delhi.",
  "Show me an image of Dal Lake.",
  "How is the traffic around Lal Chowk?",
  "Check live traffic, stays & daily essentials in Gulmarg.",
  "Find restaurants near Nishat Garden.",
  "Plan a one-day smart sightseeing & transit route.",
  "Show me the weather in Pahalgam.",
];

export function GeoVistaAssistant({
  open,
  activeRoute,
  enabledLayers,
  onModeChange,
  citySlug,
  cityName,
  selectedDestination,
  viewportCoords,
  tripDestination,
  onLocateForRoute,
  simulateTraffic,
  externalPrompt,
  voiceStartNonce,
  onClose,
  onEmergency,
  onClearExternalPrompt,
  onExecuteMapActions,
  onFlyToDestination,
}: GeoVistaAssistantProps) {
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<CopilotMode>("compact");
  const [language, setLanguage] = useState<VoiceLanguage>("en-IN");
  const [draft, setDraft] = useState("");
  const [activity, setActivity] = useState("");
  const requestRef = useRef<AbortController | null>(null);
  const reducedMotion = useReducedMotion();

  const changeMode = (next: CopilotMode) => {
    setMode(next);
    onModeChange?.(next);
  };
  const stopRequest = useCallback(() => {
    if (!requestRef.current) return;
    requestRef.current.abort();
    requestRef.current = null;
    setDraft("");
    setActivity("");
    setBusy(false);
  }, []);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceAutoSpeak, setVoiceAutoSpeak] = useState(true);
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatTurn[]>([
    {
      id: "welcome",
      role: "assistant",
      content: "Ask about a place, a route, or what’s happening around the map.",
    },
  ]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceAutoSpeakRef = useRef(voiceAutoSpeak);
  voiceAutoSpeakRef.current = voiceAutoSpeak;

  const voiceSupported = useSyncExternalStore(
    emptySubscribe,
    () => Boolean(getSpeechRecognitionCtor()),
    () => false
  );

  const stopSpeaking = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingTurnId(null);
  }, []);

  const handleClose = useCallback(() => {
    stopRequest();
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    recognition?.abort();
    setListening(false);
    stopSpeaking();
    onClose();
  }, [onClose, stopRequest, stopSpeaking]);

  const speakTurn = useCallback(
    (turn: ChatTurn) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setVoiceNotice("Speech playback is not supported in this browser.");
        return;
      }
      if (speakingTurnId === turn.id) {
        stopSpeaking();
        return;
      }
      window.speechSynthesis.cancel();
      const spokenText = stripMarkdownForSpeech(turn.content);
      if (!spokenText) return;

      const utterance = new SpeechSynthesisUtterance(spokenText);
      utterance.lang = language;
      utterance.rate = 1.02;
      utterance.pitch = 1.0;

      const voices = window.speechSynthesis.getVoices();
      const preferred =
        voices.find((v) => v.lang.toLowerCase() === language.toLowerCase()) ??
        voices.find((v) => v.lang.split("-")[0] === language.split("-")[0]);
      if (preferred) utterance.voice = preferred;

      utterance.onend = () => setSpeakingTurnId(null);
      utterance.onerror = () => setSpeakingTurnId(null);

      setSpeakingTurnId(turn.id);
      window.speechSynthesis.speak(utterance);
    },
    [language, speakingTurnId, stopSpeaking]
  );

  useEffect(() => {
    const container = scrollRef.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [messages, draft, open]);

  useEffect(() => {
    if (!open) {
      stopRequest();
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      recognition?.abort();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    }
  }, [open, stopRequest]);

  useEffect(() => {
    return () => {
      requestRef.current?.abort();
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      recognition?.abort();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [stopRequest]);

  const sendPrompt = useCallback(
    async (
      text: string,
      speakReply = false,
      options?: { skipEmergencyRedirect?: boolean }
    ) => {
      const trimmed = text.trim();
      if (!trimmed || requestRef.current) return;
      if (
        onEmergency &&
        !options?.skipEmergencyRedirect &&
        isUrgentSafetyIntent(trimmed)
      ) {
        setInput("");
        onEmergency(trimmed);
        return;
      }
      const request = new AbortController();
      requestRef.current = request;
      const previousTurns = messagesRef.current.filter((turn) => turn.id !== "welcome").slice(-6);

      stopSpeaking();
      setDraft("");
      setActivity("Connecting to GeoVista…");
      setVoiceNotice(null);

      const userTurn: ChatTurn = {
        id: `u-${Date.now()}`,
        role: "user",
        content: trimmed,
      };
      setMessages((prev) => [...prev, userTurn]);
      setInput("");
      setBusy(true);

      try {
        const driving = isDrivingPrompt(trimmed);
        const origin = routeEndpoints(trimmed).origin;
        const userPosition = driving && (!origin || /^(?:here|my location|current location)$/i.test(origin))
          ? await onLocateForRoute().catch(() => undefined)
          : undefined;
        request.signal.throwIfAborted();
        const res = await fetch("/api/ai/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: CHAT_STREAM_TYPE },
          signal: request.signal,
          body: JSON.stringify({
            message: trimmed,
            citySlug,
            simulateTraffic,
            context: {
              selectedDestinationSlug: selectedDestination?.slug,
              selectedDestinationName: selectedDestination?.name,
              viewportName: cityName,
              viewportCenter: [viewportCoords.lng, viewportCoords.lat],
              viewportZoom: viewportCoords.zoom,
              userPosition,
              tripDestination: driving ? tripDestination : undefined,
              responseLanguage: language,
              enabledLayers,
              activeRoute: activeRoute && {
                destinationName: activeRoute.destination.name,
                distanceKm: activeRoute.distanceKm,
                durationMinutes: activeRoute.durationMinutes,
                trafficAdjustedMinutes: activeRoute.trafficAdjustedMinutes,
                incidents: activeRoute.incidents?.slice(0, 10) ?? [],
              } || undefined,
            },
            history: previousTurns.map((m) => ({
              role: m.role,
              content: m.content.slice(0, 4000),
            })),
          }),
        });

        const payload: AgentResponsePayload = await readChatResponse(res, (event) => {
          if (request.signal.aborted) return;
          if (event.type === "text") {
            setDraft((text) => text + event.text);
          } else if (event.type === "working") {
            setActivity(event.tool.replaceAll("_", " "));
          } else if (event.type === "tool") {
            setActivity(`Received data from ${event.execution.source}`);
          } else if (event.type === "status" && event.status === "reset") {
            setDraft("");
          }
        });
        request.signal.throwIfAborted();
        const assistantTurn: ChatTurn = {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: payload.reply,
          payload,
        };
        setMessages((prev) => [...prev, assistantTurn]);
        onExecuteMapActions(payload.mapActions, payload.activeRoute);

        if (speakReply) {
          speakTurn(assistantTurn);
        }
      } catch (err) {
        if (request.signal.aborted) return;
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: "assistant",
            content: `Could not complete geospatial analysis: ${
              err instanceof Error ? err.message : "Unknown error"
            }`,
          },
        ]);
      } finally {
        if (requestRef.current === request) {
          requestRef.current = null;
          setDraft("");
          setActivity("");
          setBusy(false);
        }
      }
    },
    [onEmergency, 
      activeRoute,
      enabledLayers,
      language,
      cityName,
      citySlug,
      onExecuteMapActions,
      onLocateForRoute,
      tripDestination,
      selectedDestination?.name,
      selectedDestination?.slug,
      simulateTraffic,
      speakTurn,
      stopSpeaking,
      viewportCoords.lat,
      viewportCoords.lng,
      viewportCoords.zoom,
    ]
  );

  const toggleVoiceListening = useCallback(() => {
    if (requestRef.current) return;
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceNotice(
        "Voice recognition is unavailable in this browser. Try Chrome or Edge, or use the Speak button for voice playback."
      );
      return;
    }

    stopSpeaking();
    setVoiceNotice(null);

    try {
      const rec = new Ctor();
      rec.lang = language;
      rec.continuous = false;
      rec.interimResults = true;

      let finalTranscript = "";
      rec.onresult = (ev) => {
        finalTranscript = "";
        let interim = "";
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          const t = r[0]?.transcript ?? "";
          if (r.isFinal) finalTranscript += `${t} `;
          else interim += t;
        }
        const combined = (finalTranscript || interim).trim();
        setInput(combined);
      };

      rec.onerror = (ev) => {
        finalTranscript = "";
        setListening(false);
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          setVoiceNotice("Microphone permission denied. Please allow mic access in your browser.");
        } else if (ev.error !== "aborted") {
          setVoiceNotice(`Voice input notice: ${ev.error ?? "no speech detected"}.`);
        }
      };

      rec.onend = () => {
        if (recognitionRef.current !== rec) return;
        recognitionRef.current = null;
        setListening(false);
        const text = finalTranscript.trim();
        if (text) {
          void sendPrompt(text, voiceAutoSpeakRef.current);
        }
      };

      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceNotice("Could not start microphone recognition.");
    }
  }, [language, listening, sendPrompt, stopSpeaking]);

  useEffect(() => {
    if (open && externalPrompt && !busy) {
      const p = externalPrompt;
      onClearExternalPrompt();
      void sendPrompt(p, false, { skipEmergencyRedirect: true });
    }
  }, [busy, externalPrompt, onClearExternalPrompt, open, sendPrompt]);

  const lastVoiceNonceRef = useRef(0);
  useEffect(() => {
    if (voiceStartNonce > 0 && voiceStartNonce !== lastVoiceNonceRef.current && open) {
      lastVoiceNonceRef.current = voiceStartNonce;
      const raf = requestAnimationFrame(() => {
        toggleVoiceListening();
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [open, toggleVoiceListening, voiceStartNonce]);

  const activeArea = selectedDestination?.name ?? cityName;
  const contextChips = [
    ...(tripDestination ? ["How much driving time from my location?"] : ["How long to drive to Dal Lake?"]),
    `Show traffic, hotels & daily local commuter hubs around ${activeArea}.`,
    ...(selectedDestination
      ? [
          `Show me an image of ${selectedDestination.name}.`,
          `Find restaurants near ${selectedDestination.name}.`,
        ]
      : []),
    ...SAMPLE_QUERIES.slice(0, 4),
  ];

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          initial={{ opacity: 0, y: reducedMotion ? 0 : 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: reducedMotion ? 0 : 12 }}
          transition={{ duration: reducedMotion ? 0 : 0.2 }}
          aria-label="GeoVista Copilot"
          onPointerDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => { if (event.key === "Escape") handleClose(); }}
          className={cn(
            "gv-glass-dense pointer-events-auto fixed z-40 flex min-w-0 flex-col overflow-hidden rounded-2xl border border-white/12",
            mode === "fullscreen" ? "inset-x-2 bottom-2 top-[92px] md:inset-x-4 md:top-[76px]" :
              mode === "expanded" ? "inset-x-3 bottom-[76px] top-[116px] md:left-auto md:w-[440px] lg:top-[76px]" :
              "inset-x-3 bottom-[76px] h-[min(50dvh,430px)] md:left-auto md:w-[360px]",
          )}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-1 border-b border-white/[0.08] px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">{mode !== "fullscreen" && <PanelGrip key={mode} label="copilot" />}
              <span className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-[#22D3EE]/40 bg-[#22D3EE]/12 text-[#22D3EE]">
                <Sparkles className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold tracking-tight text-white">
                  Copilot
                </div>
                <div className="tabular-data truncate font-mono text-[10px] text-slate-400">
                  {cityName} · {formatCoordinates(viewportCoords.lat, viewportCoords.lng)}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = !voiceAutoSpeak;
                  setVoiceAutoSpeak(next);
                  if (!next) stopSpeaking();
                }}
                aria-pressed={voiceAutoSpeak}
                title={voiceAutoSpeak ? "Voice replies enabled" : "Voice replies muted"}
                className={cn(
                  "gv-focus flex items-center gap-1 rounded-[7px] border px-2 py-1 text-[10px] font-medium transition-colors",
                  voiceAutoSpeak
                    ? "border-[#22D3EE]/45 bg-[#22D3EE]/12 text-[#22D3EE]"
                    : "border-white/10 bg-[#0B1220] text-slate-400 hover:text-white"
                )}
              >
                {voiceAutoSpeak ? (
                  <Volume2 className="h-3 w-3" />
                ) : (
                  <VolumeX className="h-3 w-3" />
                )}
                <span className="hidden sm:inline">{voiceAutoSpeak ? "Voice On" : "Muted"}</span>
              </button>

              <button type="button" className="gv-focus grid size-8 place-items-center rounded-md text-slate-300 hover:bg-white/10"
                aria-label={mode === "compact" ? "Expand copilot" : "Compact copilot"}
                onClick={() => changeMode(mode === "compact" ? "expanded" : "compact")}>
                <PanelTopOpen size={15} />
              </button>
              <button type="button" className="gv-focus grid size-8 place-items-center rounded-md text-slate-300 hover:bg-white/10"
                aria-label={mode === "fullscreen" ? "Exit full-screen copilot" : "Full-screen copilot"}
                onClick={() => changeMode(mode === "fullscreen" ? "expanded" : "fullscreen")}>
                {mode === "fullscreen" ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close GeoVista AI panel"
                className="gv-focus rounded-[6px] p-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-white/8 px-3 py-1.5 text-[10px] text-slate-300">
            <span className="truncate">{activeRoute ? `Route to ${activeRoute.destination.name}` : "Map context"}</span>
            <label className="flex shrink-0 items-center gap-1">
              <Languages size={13} />
              <select aria-label="Copilot language" value={language} onChange={(event) => setLanguage(event.target.value as VoiceLanguage)}
                className="gv-focus rounded bg-[#101826] px-1 py-0.5 text-slate-200">
                {Object.entries(VOICE_LANGUAGES).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
            </label>
          </div>

          {/* Active Context Pill */}
          {selectedDestination && (
            <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#22D3EE]/[0.06] px-3.5 py-1.5 text-[10px]">
              <span className="flex items-center gap-1.5 text-[#22D3EE]">
                <MapPin className="h-3 w-3" />
                <span>
                  Context anchored to <strong>{selectedDestination.name}</strong>
                </span>
              </span>
              <span className="tabular-data font-mono text-slate-400">
                z{viewportCoords.zoom.toFixed(1)}
              </span>
            </div>
          )}

          {/* Voice Status Notice */}
          {voiceNotice && (
            <div className="border-b border-[#FBBF24]/25 bg-[#FBBF24]/10 px-3.5 py-1.5 text-[10px] text-amber-200">
              {voiceNotice}
            </div>
          )}

          {/* Contextual Prompt Chips */}
          <div className="gv-scroll flex gap-1.5 overflow-x-auto border-b border-white/[0.07] px-3 py-2">
            {contextChips.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => void sendPrompt(p, false)}
                className="shrink-0 rounded-full border border-white/10 bg-[#0B1220] px-2.5 py-1 text-[10px] text-slate-300 transition-colors hover:border-[#22D3EE]/50 hover:text-white"
              >
                {p}
              </button>
            ))}
          </div>

          {/* Conversation History */}
          <div ref={scrollRef} className="gv-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3.5" aria-busy={busy}>
            {messages.map((turn) => (
              <AssistantMessage
                key={turn.id}
                turn={turn}
                isSpeaking={speakingTurnId === turn.id}
                onToggleSpeak={speakTurn}
                onFlyToDestination={onFlyToDestination}
              />
            ))}

            {busy && (draft ? (
              <div className="whitespace-pre-wrap break-words rounded-xl border border-white/8 bg-[#101826] px-3 py-2.5 text-[13px] leading-relaxed text-slate-100">{draft}</div>
            ) : (
              <div role="status" className="flex items-center gap-2 px-1 text-[11px] text-slate-300">
                <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                <span>{activity}</span>
              </div>
            ))}
          </div>

          {/* Composer with Voice Microphone */}
          <AssistantInput
            value={input}
            busy={busy}
            listening={listening}
            voiceSupported={voiceSupported}
            placeholder={
              selectedDestination
                ? `Ask or speak about ${selectedDestination.name} (traffic, hotels, daily hubs)...`
                : `Ask about ${cityName} or any city globally (traffic, hotels, daily spots)...`
            }
            onStop={stopRequest}
            onChange={setInput}
            onSubmit={() => void sendPrompt(input, false)}
            onToggleVoice={toggleVoiceListening}
          />
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
