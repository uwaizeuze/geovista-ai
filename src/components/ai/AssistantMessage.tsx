"use client";

import { useState, type ReactNode } from "react";
import {
  Wrench,
  ChevronDown,
  ChevronUp,
  MapPin,
  CheckCircle2,
  Volume2,
  Square,
  ExternalLink,
} from "lucide-react";
import type {
  AgentResponsePayload,
  AgentToolExecution,
  DestinationRecord,
} from "@/lib/types/geo";
import { DataFreshness } from "@/components/ui/DataFreshness";

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  payload?: AgentResponsePayload;
}

interface AssistantMessageProps {
  turn: ChatTurn;
  isSpeaking?: boolean;
  onToggleSpeak?: (turn: ChatTurn) => void;
  onFlyToDestination: (dest: DestinationRecord) => void;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const tokenRegex = /(\[[^\]\n]+\]\(https?:\/\/[^ )]+\)|\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    const link = /^\[([^\]\n]+)\]\((https?:\/\/[^ )]+)\)$/.exec(part);
    if (link) return <a key={idx} href={link[2]} target="_blank" rel="noreferrer" className="gv-focus text-cyan-200 underline underline-offset-2">{link[1]}</a>;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className="text-slate-300 italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-white/[0.08] px-1 py-0.5 font-mono text-[10px] text-[#22D3EE]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

function renderMarkdownLine(line: string, idx: number): ReactNode {
  const sanitized = line.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  const trimmed = sanitized.trim();
  if (!trimmed) {
    return <div key={idx} className="h-1.5" />;
  }

  if (/^[-*_]{3,}$/.test(trimmed)) {
    return <hr key={idx} className="my-2 border-white/10" />;
  }

  const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
  if (headingMatch) {
    const level = headingMatch[1].length;
    const text = headingMatch[2];
    return (
      <div
        key={idx}
        className={
          level <= 2
            ? "mt-1.5 mb-1 text-[13px] font-semibold text-white"
            : "mt-1.5 mb-0.5 text-[12px] font-semibold text-[#22D3EE]"
        }
      >
        {renderInlineMarkdown(text)}
      </div>
    );
  }

  const bulletMatch = sanitized.match(/^(\s*)[-*+]\s+(.+)$/);
  if (bulletMatch) {
    const indent = bulletMatch[1].length >= 2;
    return (
      <div key={idx} className={`flex items-start gap-2 ${indent ? "pl-4" : "pl-1"}`}>
        <span
          className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
            indent ? "bg-slate-400" : "bg-[#22D3EE]"
          }`}
        />
        <span className="flex-1">{renderInlineMarkdown(bulletMatch[2])}</span>
      </div>
    );
  }

  const numMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
  if (numMatch) {
    return (
      <div key={idx} className="flex items-start gap-2 pl-1">
        <span className="tabular-data mt-0.5 shrink-0 font-mono text-[11px] font-semibold text-[#22D3EE]">
          {numMatch[1]}.
        </span>
        <span className="flex-1">{renderInlineMarkdown(numMatch[2])}</span>
      </div>
    );
  }

  return <div key={idx}>{renderInlineMarkdown(line)}</div>;
}

export function AssistantMessage({
  turn,
  isSpeaking = false,
  onToggleSpeak,
  onFlyToDestination,
}: AssistantMessageProps) {
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const isUser = turn.role === "user";
  const lines = turn.content.split("\n");
  const placeImage = turn.payload?.placeImage;

  return (
    <div className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
      <div
        className={`max-w-[94%] rounded-[12px] border px-3 py-2.5 text-[12px] leading-relaxed ${
          isUser
            ? "border-[#22D3EE]/35 bg-[#22D3EE]/12 text-slate-50"
            : "border-white/[0.08] bg-[#0B1220]/90 text-slate-200"
        }`}
      >
        {/* Place Photography Preview inside AI Response */}
        {placeImage && (
          <div className="relative mb-2.5 h-28 w-full overflow-hidden rounded-[9px] border border-white/10 bg-[#080C14]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={placeImage.imageUrl}
              alt={placeImage.title}
              className="h-full w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#080C14]/85 via-transparent to-transparent" />
            <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between gap-2 text-[10px]">
              <span className="truncate font-medium text-white">{placeImage.title}</span>
              <a
                href={placeImage.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded bg-[#080C14]/80 px-1.5 py-0.5 text-[9px] text-slate-300 hover:text-[#22D3EE]"
              >
                {placeImage.attribution.includes("Google") ? "Google Places" : "Wikimedia"} <ExternalLink className="h-2.5 w-2.5" />
              </a>
            </div>
          </div>
        )}

        <div className="space-y-1 break-words">
          {lines.map((line, i) => renderMarkdownLine(line, i))}
        </div>

        {/* Voice Read-Aloud Button on Assistant Messages */}
        {!isUser && onToggleSpeak && (
          <div className="mt-2 flex items-center justify-end">
            <button
              type="button"
              onClick={() => onToggleSpeak(turn)}
              className={`gv-focus inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                isSpeaking
                  ? "border-[#22D3EE]/60 bg-[#22D3EE]/18 text-[#22D3EE]"
                  : "border-white/[0.08] bg-white/[0.03] text-slate-400 hover:border-white/20 hover:text-slate-100"
              }`}
            >
              {isSpeaking ? (
                <>
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>Stop Voice</span>
                </>
              ) : (
                <>
                  <Volume2 className="h-3 w-3" />
                  <span>Speak</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* Tool Execution Provenance Trace */}
        {turn.payload && turn.payload.toolExecutions.length > 0 && (
          <div className="mt-2 border-t border-white/[0.07] pt-2">
            <button
              type="button"
              onClick={() => setToolsExpanded((v) => !v)}
              aria-expanded={toolsExpanded}
              className="gv-focus flex w-full items-center justify-between font-mono text-[10px] text-[#34D399] hover:text-emerald-200"
            >
              <span className="flex items-center gap-1.5">
                <Wrench className="h-3 w-3" />
                <span className="tabular-data">
                  {turn.payload.toolExecutions.length} tools executed ({turn.payload.engine})
                </span>
              </span>
              {toolsExpanded ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>

            {toolsExpanded && (
              <div className="mt-1.5 space-y-1.5">
                {turn.payload.toolExecutions.map((exec: AgentToolExecution, i: number) => (
                  <div
                    key={`${exec.tool}-${i}`}
                    className="rounded-[8px] border border-white/[0.06] bg-[#080C14]/90 p-2 font-mono text-[10px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#22D3EE]">{exec.tool}()</span>
                      <DataFreshness status={exec.freshness} compact />
                    </div>
                    <div className="mt-0.5 text-slate-300">{exec.summary}</div>
                    <div className="tabular-data mt-0.5 text-slate-500">
                      {exec.source} · {exec.durationMs} ms
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Fly-to Chips */}
        {turn.payload && turn.payload.referencedDestinations.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {turn.payload.referencedDestinations.slice(0, 5).map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => onFlyToDestination(d)}
                className="gv-focus inline-flex items-center gap-1 rounded-[6px] border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2 py-1 text-[10px] font-medium text-[#22D3EE] transition-colors hover:bg-[#22D3EE]/20"
              >
                <MapPin className="h-2.5 w-2.5" />
                {d.name}
              </button>
            ))}
          </div>
        )}

        {/* Confirmation Gate */}
        {turn.payload?.requiresConfirmation && (
          <div className="mt-2.5 rounded-[8px] border border-[#FBBF24]/35 bg-[#FBBF24]/10 p-2 text-[11px] text-amber-100">
            <div className="font-medium text-[#FBBF24]">Itinerary</div>
            <div className="mt-1 flex items-center gap-2">
              {confirmed ? (
                <span className="inline-flex items-center gap-1 text-[#34D399]">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Itinerary downloaded
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const confirmation = turn.payload?.requiresConfirmation;
                    if (!confirmation) return;
                    const url = URL.createObjectURL(new Blob([JSON.stringify(confirmation.payload, null, 2)], { type: "application/json" }));
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = "geovista-itinerary.json";
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    setConfirmed(true);
                  }}
                  className="rounded-[6px] bg-[#FBBF24] px-2.5 py-1 text-[10px] font-semibold text-[#080C14] hover:brightness-110"
                >
                  Download itinerary
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
