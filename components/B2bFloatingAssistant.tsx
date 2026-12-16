"use client";

import React, { useEffect, useRef, useState } from "react";

type ChatMessage = { role: "user" | "assistant"; text: string };

interface B2bFloatingAssistantProps {
  messages: ChatMessage[];
  input: string;
  busy: boolean;
  isAuthenticated: boolean;
  onInputChange: (val: string) => void;
  onSubmit: (question?: string) => void | Promise<void>;
  onResetChat: () => void;
}

export default function B2bFloatingAssistant({
  messages,
  input,
  busy,
  isAuthenticated,
  onInputChange,
  onSubmit,
  onResetChat,
}: B2bFloatingAssistantProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimizing, setIsMinimizing] = useState(false);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStartRef = useRef<{ pointerX: number; pointerY: number; startX: number; startY: number } | null>(null);
  const prevAuthRef = useRef<boolean>(isAuthenticated);

  useEffect(() => {
    if (prevAuthRef.current && !isAuthenticated) {
      onResetChat();
      setIsOpen(false);
      setIsMinimizing(false);
      setOffset({ x: 0, y: 0 });
    }
    prevAuthRef.current = isAuthenticated;
  }, [isAuthenticated, onResetChat]);

  useEffect(() => {
    const handleWindowExit = () => {
      onResetChat();
    };
    window.addEventListener("pagehide", handleWindowExit);
    window.addEventListener("beforeunload", handleWindowExit);
    return () => {
      window.removeEventListener("pagehide", handleWindowExit);
      window.removeEventListener("beforeunload", handleWindowExit);
      onResetChat();
    };
  }, [onResetChat]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      startX: offset.x,
      startY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.pointerX;
    const dy = e.clientY - dragStartRef.current.pointerY;
    setOffset({
      x: dragStartRef.current.startX + dx,
      y: dragStartRef.current.startY + dy,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartRef.current && e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStartRef.current = null;
  };

  const handleMinimize = () => {
    setIsMinimizing(true);
    window.setTimeout(() => {
      setIsOpen(false);
      setIsMinimizing(false);
      setOffset({ x: 0, y: 0 });
    }, 220);
  };

  if (!isOpen) {
    return (
      <div className="fixed bottom-5 right-5 z-40">
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Öppna FALK-Assistent"
          className="rounded-full bg-[#354331] hover:bg-[#2C3829] text-white border border-[#53674E] px-4 py-2.5 text-xs font-medium shadow-lg transition-all duration-200 flex items-center gap-2"
        >
          <span className="h-2 w-2 rounded-full bg-[#A3C49A]" />
          <span>FALK-Assistent</span>
          {messages.length > 0 && (
            <span className="rounded-full bg-white/15 px-1.5 py-0.5 text-[10px]">
              {messages.length}
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        transform: isMinimizing
          ? "translate3d(48px, 64px, 0) scale(0.82)"
          : `translate3d(${offset.x}px, ${offset.y}px, 0) scale(1)`,
      }}
      className={`fixed bottom-5 right-5 z-40 w-[340px] sm:w-[370px] max-w-[calc(100vw-2rem)] rounded-2xl bg-[#354331] text-white border border-[#2A3627] shadow-2xl flex flex-col overflow-hidden transition-transform ${
        dragStartRef.current ? "duration-0" : "duration-200 ease-out"
      }`}
    >
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="px-4 py-2.5 bg-[#2A3627] border-b border-white/10 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none"
      >
        <span className="text-xs font-semibold tracking-wide text-white">
          FALK-Assistent
        </span>
        <button
          type="button"
          onClick={handleMinimize}
          aria-label="Minimera FALK-Assistent"
          className="rounded-md bg-white/10 hover:bg-white/20 px-2 py-0.5 text-[11px] text-white transition"
        >
          Minimera
        </button>
      </div>

      <div className="p-3.5 h-64 overflow-y-auto space-y-2 text-xs">
        {messages.map((m, idx) => (
          <div
            key={idx}
            className={
              m.role === "user"
                ? "rounded-xl bg-[#C97A4B] text-[#F9F6F0] px-3 py-2 whitespace-pre-line ml-auto max-w-[85%]"
                : "rounded-xl bg-[#293527]/90 text-[#F4F0E6] border border-[#475943] px-3 py-2 whitespace-pre-line"
            }
          >
            {m.text}
          </div>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSubmit();
        }}
        className="p-3 border-t border-white/10 flex items-center gap-2 bg-[#354331]"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder="Fråga FALK-Assistent..."
          className="flex-1 rounded-xl bg-white/15 border border-white/25 px-3 py-1.5 text-xs text-white placeholder:text-[#EDF3E9] focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-[#C27852] hover:bg-[#B06743] text-white px-3 py-1.5 text-xs font-medium shrink-0"
        >
          Skicka
        </button>
      </form>
    </div>
  );
}
