"use client";

import React, { useEffect, useRef, useState } from "react";

interface DualScrollWrapperProps {
  children: React.ReactNode;
}

/**
 * Envuelve una tabla ancha con dos barras de desplazamiento horizontal sincronizadas:
 * una superior (visible arriba de los encabezados) y la inferior nativa.
 */
export default function DualScrollWrapper({ children }: DualScrollWrapperProps) {
  const topScrollRef = useRef<HTMLDivElement | null>(null);
  const bottomScrollRef = useRef<HTMLDivElement | null>(null);
  const syncingRef = useRef<"top" | "bottom" | null>(null);

  const [scrollWidth, setScrollWidth] = useState(0);
  const [hasOverflow, setHasOverflow] = useState(false);

  useEffect(() => {
    const bottom = bottomScrollRef.current;
    if (!bottom) return;

    const measure = () => {
      const sw = bottom.scrollWidth;
      const cw = bottom.clientWidth;
      setScrollWidth(sw);
      setHasOverflow(sw > cw + 1);
    };

    measure();

    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(bottom);
    if (bottom.firstElementChild) {
      resizeObserver.observe(bottom.firstElementChild);
    }

    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(bottom, { childList: true, subtree: true });

    window.addEventListener("resize", measure);
    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const handleTopScroll = () => {
    if (syncingRef.current === "bottom") {
      syncingRef.current = null;
      return;
    }
    if (topScrollRef.current && bottomScrollRef.current) {
      syncingRef.current = "top";
      bottomScrollRef.current.scrollLeft = topScrollRef.current.scrollLeft;
    }
  };

  const handleBottomScroll = () => {
    if (syncingRef.current === "top") {
      syncingRef.current = null;
      return;
    }
    if (topScrollRef.current && bottomScrollRef.current) {
      syncingRef.current = "bottom";
      topScrollRef.current.scrollLeft = bottomScrollRef.current.scrollLeft;
    }
  };

  return (
    <div className="w-full">
      {hasOverflow && (
        <div
          ref={topScrollRef}
          onScroll={handleTopScroll}
          aria-label="Desplazamiento horizontal superior"
          className="w-full overflow-x-auto overflow-y-hidden mb-2 rounded border border-[#E5EAEF] bg-[#F8FAFC]"
          style={{ scrollbarWidth: "thin", scrollbarColor: "#94A3B8 #F1F5F9" }}
        >
          <div style={{ width: scrollWidth, height: 1 }} />
        </div>
      )}
      <div
        ref={bottomScrollRef}
        onScroll={handleBottomScroll}
        className="w-full overflow-x-auto"
        style={{ scrollbarWidth: "thin", scrollbarColor: "#94A3B8 #F1F5F9" }}
      >
        {children}
      </div>
    </div>
  );
}
