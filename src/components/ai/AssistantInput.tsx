"use client";

import { Mic, MicOff, Send, Square } from "lucide-react";
import { cn } from "@/lib/utils";

interface AssistantInputProps {
  value: string;
  busy: boolean;
  listening: boolean;
  voiceSupported: boolean;
  placeholder: string;
  onChange: (val: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  onToggleVoice: () => void;
}

export function AssistantInput({
  value,
  busy,
  listening,
  voiceSupported,
  placeholder,
  onChange,
  onSubmit,
  onStop,
  onToggleVoice,
}: AssistantInputProps) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="flex items-center gap-1.5 border-t border-white/[0.08] bg-[#080C14]/90 p-3"
    >
      <button
        type="button"
        onClick={onToggleVoice}
        disabled={busy}
        title={
          !voiceSupported
            ? "Voice input unavailable in this browser"
            : listening
              ? "Stop voice listening"
              : "Speak to GeoVista AI"
        }
        aria-label={listening ? "Stop voice input" : "Start voice input"}
        aria-pressed={listening}
        className={cn(
          "gv-focus relative flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] border transition-all duration-200",
          listening
            ? "border-[#F87171]/60 bg-[#F87171]/18 text-[#F87171] shadow-[0_0_16px_rgba(248,113,113,0.35)]"
            : "border-white/10 bg-[#0B1220] text-slate-300 hover:border-[#22D3EE]/50 hover:text-[#22D3EE]"
        )}
      >
        {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
      </button>

      <input
        type="text"
        value={value}
        maxLength={1200}
        onChange={(e) => onChange(e.target.value)}
        placeholder={listening ? "Listening... speak your command" : placeholder}
        aria-label="Ask GeoVista AI"
        className={cn(
          "gv-focus min-w-0 flex-1 rounded-[9px] border bg-[#0B1220] px-3 py-2 text-[12px] text-slate-100 placeholder-slate-500 outline-none transition-colors",
          listening
            ? "border-[#F87171]/50"
            : "border-white/10 focus:border-[#22D3EE]/60"
        )}
      />

      <button
        type={busy ? "button" : "submit"}
        onClick={busy ? onStop : undefined}
        disabled={!busy && !value.trim()}
        aria-label={busy ? "Stop response" : "Send query to GeoVista AI"}
        className="gv-focus flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] border border-[#22D3EE]/50 bg-[#22D3EE]/18 text-[#22D3EE] transition-colors hover:bg-[#22D3EE]/30 disabled:opacity-40"
      >
        {busy ? <Square className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}
      </button>
    </form>
  );
}
