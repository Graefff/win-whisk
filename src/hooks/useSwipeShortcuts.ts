import { useEffect } from 'react';

interface UseSwipeShortcutsOptions {
  isVideo: boolean;
  onSwipeLeft: () => void;
  onSwipeRight: () => void;
  onUndo: () => void;
  onToggleInfo: () => void;
  onTogglePlayPause: () => void;
  onToggleMute: () => void;
  onBack: () => void;
}

export function useSwipeShortcuts({
  isVideo,
  onSwipeLeft,
  onSwipeRight,
  onUndo,
  onToggleInfo,
  onTogglePlayPause,
  onToggleMute,
  onBack,
}: UseSwipeShortcutsOptions) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onBack();
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') {
        e.preventDefault();
        onSwipeLeft();
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') {
        e.preventDefault();
        onSwipeRight();
      } else if (
        (e.ctrlKey && e.key.toLowerCase() === 'z') ||
        e.key.toLowerCase() === 'z'
      ) {
        e.preventDefault();
        onUndo();
      } else if (e.key.toLowerCase() === 'i') {
        onToggleInfo();
      } else if (e.key.toLowerCase() === 'm' && isVideo) {
        e.preventDefault();
        onToggleMute();
      } else if (e.key === ' ' && isVideo) {
        e.preventDefault();
        onTogglePlayPause();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isVideo,
    onBack,
    onSwipeLeft,
    onSwipeRight,
    onToggleInfo,
    onToggleMute,
    onTogglePlayPause,
    onUndo,
  ]);
}
