"use client";
import { useEffect } from "react";

export default function EnkatverktygRedirectPage() {
  useEffect(() => {
    window.location.replace("/b2b#enkatverktyg");
  }, []);
  return (
    <div className="min-h-screen bg-[#F4EFE6] text-[#1C211B] flex items-center justify-center p-6">
      <p className="text-sm text-[#4E5C4B]">Öppnar enkätverktyget i B2B-portalen...</p>
    </div>
  );
}
