import { useCallback, useRef, useState } from 'react';

export function useZoomPan() {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const resetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    panDragRef.current = null;
  }, []);

  const handleWheel = useCallback((deltaY: number) => {
    const delta = deltaY < 0 ? 0.35 : -0.35;
    setZoom((prev) => {
      const next = Math.min(4, Math.max(1, Number((prev + delta).toFixed(2))));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const toggleDoubleClickZoom = useCallback(() => {
    if (zoom > 1) {
      resetZoom();
    } else {
      setZoom(2.5);
    }
  }, [zoom, resetZoom]);

  const startPan = useCallback(
    (clientX: number, clientY: number) => {
      if (zoom <= 1) return;
      panDragRef.current = {
        startX: clientX,
        startY: clientY,
        origX: pan.x,
        origY: pan.y,
      };
    },
    [zoom, pan.x, pan.y],
  );

  const movePan = useCallback(
    (clientX: number, clientY: number) => {
      const dragState = panDragRef.current;
      if (!dragState || zoom <= 1) return;
      setPan({
        x: dragState.origX + (clientX - dragState.startX),
        y: dragState.origY + (clientY - dragState.startY),
      });
    },
    [zoom],
  );

  const endPan = useCallback(() => {
    panDragRef.current = null;
  }, []);

  return {
    zoom,
    pan,
    resetZoom,
    handleWheel,
    toggleDoubleClickZoom,
    startPan,
    movePan,
    endPan,
  };
}
