"use client";

import React, { useEffect, useState } from "react";
import { isCoarseTouchDevice } from "@/input/controlsConfig";

export function MobileOrientationGuard() {
  const [showPrompt, setShowPrompt] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const evaluate = () => {
      if (!isCoarseTouchDevice()) {
        setShowPrompt(false);
        return;
      }
      const isPortrait = window.innerHeight > window.innerWidth;
      setShowPrompt(isPortrait);
    };

    evaluate();
    window.addEventListener("resize", evaluate);
    window.addEventListener("orientationchange", evaluate);
    return () => {
      window.removeEventListener("resize", evaluate);
      window.removeEventListener("orientationchange", evaluate);
    };
  }, []);

  if (!showPrompt || dismissed) return null;

  const requestLandscapeFullscreen = async () => {
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      const orientationApi = screen.orientation as unknown as {
        lock?: (mode: string) => Promise<void>;
      };
      if (orientationApi?.lock) {
        await orientationApi.lock("landscape");
      }
    } catch {
      // iOS Safari requires physical device rotation
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0b0c0e]/95 flex flex-col items-center justify-center p-6 text-center">
      <div className="max-w-sm border-2 border-[#f59e0b] bg-[#14161a] p-5 flex flex-col gap-4">
        <div className="font-arcade text-xs text-[#fde047] leading-relaxed">
          XOAY NGANG ĐIỆN THOẠI
        </div>
        <p className="text-xs text-[#d1d5db] leading-relaxed">
          Hãy xoay ngang màn hình (Landscape) hoặc bấm &quot;Thêm vào Màn hình chính&quot; để chơi
          toàn màn hình 60FPS với bộ nút Arcade đa chạm chuẩn nhất.
        </p>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={requestLandscapeFullscreen}
            className="min-h-[44px] px-4 py-2 bg-[#e53935] text-[#0b0c0e] font-bold text-xs tracking-wide"
          >
            TOÀN MÀN HÌNH & KHÓA NGANG
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="min-h-[44px] px-4 py-2 border border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af] text-xs"
          >
            VẪN TIẾP TỤC Ở CHẾ ĐỘ DỌC
          </button>
        </div>
      </div>
    </div>
  );
}
