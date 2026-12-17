"use client";

import React, { useEffect, useRef, useState } from "react";

type ChatMessage = { role: "user" | "assistant"; text: string };
type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

interface B2bFloatingAssistantProps {
  messages: ChatMessage[];
  input: string;
  busy: boolean;
  isAuthenticated: boolean;
  quickPrompts?: string[];
  onQuickPrompt?: (prompt: string) => void;
  onInputChange: (val: string) => void;
  onSubmit: (question?: string) => void | Promise<void>;
  onResetChat: () => void;
}

const DEFAULT_WIDTH = 370;
const DEFAULT_HEIGHT = 430;
const MIN_WIDTH = 300;
const MIN_HEIGHT = 280;

export default function B2bFloatingAssistant({
  messages,
  input,
  busy,
  isAuthenticated,
  quickPrompts = [],
  onQuickPrompt,
  onInputChange,
  onSubmit,
  onResetChat,
}: B2bFloatingAssistantProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimizing, setIsMinimizing] = useState(false);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
  });
  const [activeResizeDir, setActiveResizeDir] = useState<ResizeDir | null>(null);

  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    startX: number;
    startY: number;
  } | null>(null);

  const resizeStartRef = useRef<{
    dir: ResizeDir;
    pointerX: number;
    pointerY: number;
    startWidth: number;
    startHeight: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);

  const prevAuthRef = useRef<boolean>(isAuthenticated);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const onResetChatRef = useRef(onResetChat);
  onResetChatRef.current = onResetChat;

  useEffect(() => {
    if (!isOpen) return;
    const scrollToBottom = () => {
      const el = messagesContainerRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
      messagesEndRef.current?.scrollIntoView({ block: "end", behavior: "auto" });
    };
    const raf = window.requestAnimationFrame(scrollToBottom);
    const timer = window.setTimeout(scrollToBottom, 40);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [messages.length, busy, isOpen]);

  useEffect(() => {
    if (prevAuthRef.current && !isAuthenticated) {
      console.debug("[B2B FALK-Assistent reset]", { reason: "auth-logged-out" });
      onResetChatRef.current();
      setIsOpen(false);
      setIsMinimizing(false);
      setOffset({ x: 0, y: 0 });
      setSize({ width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
    }
    prevAuthRef.current = isAuthenticated;
  }, [isAuthenticated]);

  useEffect(() => {
    const handleWindowExit = () => {
      console.debug("[B2B FALK-Assistent reset]", { reason: "window-exit" });
      onResetChatRef.current();
    };
    window.addEventListener("pagehide", handleWindowExit);
    window.addEventListener("beforeunload", handleWindowExit);
    return () => {
      window.removeEventListener("pagehide", handleWindowExit);
      window.removeEventListener("beforeunload", handleWindowExit);
    };
  }, []);

  useEffect(() => {
    const handleGlobalMove = (e: PointerEvent) => {
      if (dragStartRef.current) {
        const dx = e.clientX - dragStartRef.current.pointerX;
        const dy = e.clientY - dragStartRef.current.pointerY;
        setOffset({
          x: dragStartRef.current.startX + dx,
          y: dragStartRef.current.startY + dy,
        });
        return;
      }

      if (resizeStartRef.current) {
        const {
          dir,
          pointerX,
          pointerY,
          startWidth,
          startHeight,
          startOffsetX,
          startOffsetY,
        } = resizeStartRef.current;

        const dx = e.clientX - pointerX;
        const dy = e.clientY - pointerY;

        const maxWidth = typeof window !== "undefined" ? Math.max(MIN_WIDTH, window.innerWidth - 32) : 820;
        const maxHeight = typeof window !== "undefined" ? Math.max(MIN_HEIGHT, window.innerHeight - 32) : 760;

        let nextWidth = startWidth;
        let nextHeight = startHeight;
        let nextOffsetX = startOffsetX;
        let nextOffsetY = startOffsetY;

        // Med fixed bottom-5 right-5 och translate3d(offset.x, offset.y, 0):
        // - Högerkant ligger vid (vw - 20) + offset.x, vänsterkant vid högerkant - width.
        // - Underkant ligger vid (vh - 20) + offset.y, överkant vid underkant - height.
        // För att motstående kant ska stå stilla när vi drar i en kant/ett hörn:
        // - Dra i höger (e): behåll vänsterkant fast -> öka width och flytta högerkant med +deltaWidth.
        // - Dra i vänster (w): behåll högerkant fast -> ändra width och behåll offset.x oförändrad.
        // - Dra i botten (s): behåll överkant fast -> öka height och flytta underkant med +deltaHeight.
        // - Dra i topp (n): behåll underkant fast -> ändra height och behåll offset.y oförändrad.
        if (dir.includes("e")) {
          const clampedWidth = Math.min(maxWidth, Math.max(MIN_WIDTH, startWidth + dx));
          nextWidth = clampedWidth;
          nextOffsetX = startOffsetX + (clampedWidth - startWidth);
        }
        if (dir.includes("w")) {
          const clampedWidth = Math.min(maxWidth, Math.max(MIN_WIDTH, startWidth - dx));
          nextWidth = clampedWidth;
          nextOffsetX = startOffsetX;
        }
        if (dir.includes("s")) {
          const clampedHeight = Math.min(maxHeight, Math.max(MIN_HEIGHT, startHeight + dy));
          nextHeight = clampedHeight;
          nextOffsetY = startOffsetY + (clampedHeight - startHeight);
        }
        if (dir.includes("n")) {
          const clampedHeight = Math.min(maxHeight, Math.max(MIN_HEIGHT, startHeight - dy));
          nextHeight = clampedHeight;
          nextOffsetY = startOffsetY;
        }

        setSize({ width: nextWidth, height: nextHeight });
        setOffset({ x: nextOffsetX, y: nextOffsetY });
      }
    };

    const handleGlobalUp = () => {
      dragStartRef.current = null;
      resizeStartRef.current = null;
      setActiveResizeDir(null);
    };

    window.addEventListener("pointermove", handleGlobalMove);
    window.addEventListener("pointerup", handleGlobalUp);
    window.addEventListener("pointercancel", handleGlobalUp);
    return () => {
      window.removeEventListener("pointermove", handleGlobalMove);
      window.removeEventListener("pointerup", handleGlobalUp);
      window.removeEventListener("pointercancel", handleGlobalUp);
    };
  }, []);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      startX: offset.x,
      startY: offset.y,
    };
  };

  const startResize = (dir: ResizeDir) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setActiveResizeDir(dir);
    resizeStartRef.current = {
      dir,
      pointerX: e.clientX,
      pointerY: e.clientY,
      startWidth: size.width,
      startHeight: size.height,
      startOffsetX: offset.x,
      startOffsetY: offset.y,
    };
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
        width: `${size.width}px`,
        height: `${size.height}px`,
        transform: isMinimizing
          ? "translate3d(48px, 64px, 0) scale(0.82)"
          : `translate3d(${offset.x}px, ${offset.y}px, 0) scale(1)`,
      }}
      className={`fixed bottom-5 right-5 z-40 max-w-[calc(100vw-2rem)] max-h-[calc(100vh-2rem)] rounded-2xl bg-[#354331] text-white border border-[#2A3627] shadow-2xl flex flex-col overflow-hidden select-none ${
        dragStartRef.current || activeResizeDir ? "transition-none" : "transition-transform duration-200 ease-out"
      }`}
    >
      {/* Kant- och hörnhandtag för storleksändring */}
      <div
        onPointerDown={startResize("n")}
        title="Dra för att ändra höjd"
        className="absolute top-0 left-2 right-2 h-1.5 cursor-ns-resize z-20"
      />
      <div
        onPointerDown={startResize("s")}
        title="Dra för att ändra höjd"
        className="absolute bottom-0 left-2 right-2 h-1.5 cursor-ns-resize z-20"
      />
      <div
        onPointerDown={startResize("w")}
        title="Dra för att ändra bredd"
        className="absolute top-2 bottom-2 left-0 w-1.5 cursor-ew-resize z-20"
      />
      <div
        onPointerDown={startResize("e")}
        title="Dra för att ändra bredd"
        className="absolute top-2 bottom-2 right-0 w-1.5 cursor-ew-resize z-20"
      />
      <div
        onPointerDown={startResize("nw")}
        title="Dra för att ändra storlek"
        className="absolute top-0 left-0 w-3 h-3 cursor-nwse-resize z-30"
      />
      <div
        onPointerDown={startResize("ne")}
        title="Dra för att ändra storlek"
        className="absolute top-0 right-0 w-3 h-3 cursor-nesw-resize z-30"
      />
      <div
        onPointerDown={startResize("sw")}
        title="Dra för att ändra storlek"
        className="absolute bottom-0 left-0 w-3 h-3 cursor-nesw-resize z-30"
      />
      <div
        onPointerDown={startResize("se")}
        title="Dra för att ändra storlek"
        className="absolute bottom-0 right-0 w-3.5 h-3.5 cursor-nwse-resize z-30"
      />

      <div
        onPointerDown={handleHeaderPointerDown}
        className="px-4 py-2.5 bg-[#2A3627] border-b border-white/10 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none shrink-0"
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

      <div ref={messagesContainerRef} className="p-3.5 flex-1 min-h-0 overflow-y-auto space-y-2 text-xs select-text">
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
        <div ref={messagesEndRef} />
      </div>

      {quickPrompts.length > 0 && (
        <div className="px-3 pb-2 flex flex-wrap gap-1.5 shrink-0">
          {quickPrompts.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => {
                if (onQuickPrompt) {
                  onQuickPrompt(q);
                } else {
                  onInputChange(q);
                }
              }}
              className="rounded-lg bg-white/15 hover:bg-white/25 px-2.5 py-1 text-[11px] text-white transition text-left"
            >
              {q}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSubmit();
        }}
        className="p-3 border-t border-white/10 flex items-center gap-2 bg-[#354331] shrink-0"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder="Fråga FALK-Assistent..."
          className="flex-1 rounded-xl bg-white/15 border border-white/25 px-3 py-1.5 text-xs text-white placeholder:text-[#EDF3E9] focus:outline-none select-text"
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
