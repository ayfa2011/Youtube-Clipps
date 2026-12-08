import { useEffect, useRef, useState } from "react";
import { Play, Pause, Volume2, VolumeX, SkipForward, RotateCcw } from "lucide-react";
import type { HighlightSegment } from "../types/story";

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        options: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState?: {
        PLAYING: number;
        PAUSED: number;
        ENDED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  mute: () => void;
  unMute: () => void;
  getCurrentTime: () => number;
  destroy: () => void;
}

interface YouTubeStoryPlayerProps {
  videoId: string;
  highlights: HighlightSegment[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
}

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeIframeApi(): Promise<void> {
  if (window.YT?.Player) {
    return Promise.resolve();
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }
  ytApiPromise = new Promise((resolve) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      resolve();
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    document.head.appendChild(script);
  });
  return ytApiPromise;
}

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function YouTubeStoryPlayer({
  videoId,
  highlights,
  activeIndex,
  onActiveIndexChange,
}: YouTubeStoryPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [segmentProgress, setSegmentProgress] = useState(0);

  const currentClip = highlights[activeIndex] || highlights[0];

  useEffect(() => {
    let cancelled = false;

    async function init() {
      await loadYouTubeIframeApi();
      if (cancelled || !containerRef.current || !window.YT?.Player) return;

      playerRef.current?.destroy();
      const first = highlights[activeIndexRef.current] || highlights[0];
      if (!first) return;

      const hostEl = document.createElement("div");
      containerRef.current.innerHTML = "";
      containerRef.current.appendChild(hostEl);

      playerRef.current = new window.YT.Player(hostEl, {
        videoId,
        playerVars: {
          autoplay: 0,
          controls: 0,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          start: first.startSeconds,
          origin: window.location.origin,
        },
        events: {
          onReady: (e) => {
            if (cancelled) return;
            setIsReady(true);
            e.target.seekTo(first.startSeconds, true);
          },
          onStateChange: (e) => {
            if (cancelled) return;
            const playingState = window.YT?.PlayerState?.PLAYING ?? 1;
            setIsPlaying(e.data === playingState);
          },
        },
      });
    }

    init();

    return () => {
      cancelled = true;
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [videoId]);

  useEffect(() => {
    if (!isReady || !playerRef.current || !currentClip) return;
    setSegmentProgress(0);
    playerRef.current.seekTo(currentClip.startSeconds, true);
    if (isPlaying) {
      playerRef.current.playVideo();
    }
  }, [activeIndex, isReady]);

  useEffect(() => {
    if (!isReady || !isPlaying || !currentClip) return;

    const timer = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;
      const now = player.getCurrentTime();
      const elapsed = Math.max(0, now - currentClip.startSeconds);
      const pct = Math.min(100, (elapsed / Math.max(1, currentClip.durationSeconds)) * 100);
      setSegmentProgress(pct);

      if (now >= currentClip.endSeconds) {
        const nextIdx = activeIndexRef.current + 1;
        if (nextIdx < highlights.length) {
          onActiveIndexChange(nextIdx);
        } else {
          player.pauseVideo();
          setIsPlaying(false);
          setSegmentProgress(100);
        }
      }
    }, 200);

    return () => window.clearInterval(timer);
  }, [isReady, isPlaying, currentClip, highlights.length, onActiveIndexChange]);

  const togglePlay = () => {
    const player = playerRef.current;
    if (!player || !currentClip) return;
    if (isPlaying) {
      player.pauseVideo();
      setIsPlaying(false);
    } else {
      const now = player.getCurrentTime();
      if (now < currentClip.startSeconds || now >= currentClip.endSeconds) {
        player.seekTo(currentClip.startSeconds, true);
      }
      player.playVideo();
      setIsPlaying(true);
    }
  };

  const toggleMute = () => {
    const player = playerRef.current;
    if (!player) return;
    if (isMuted) {
      player.unMute();
      setIsMuted(false);
    } else {
      player.mute();
      setIsMuted(true);
    }
  };

  const handleRestart = () => {
    onActiveIndexChange(0);
    setSegmentProgress(0);
    if (playerRef.current && highlights[0]) {
      playerRef.current.seekTo(highlights[0].startSeconds, true);
      playerRef.current.playVideo();
      setIsPlaying(true);
    }
  };

  if (!currentClip) return null;

  return (
    <div className="relative w-full max-w-[330px] aspect-[9/16] bg-slate-950 rounded-2xl overflow-hidden border border-slate-800 shadow-lg select-none mx-auto">
      {/* Top Story Progress Bars */}
      <div className="absolute top-3 left-3 right-3 z-20 flex gap-1.5">
        {highlights.map((seg, idx) => {
          const width =
            idx < activeIndex ? 100 : idx === activeIndex ? segmentProgress : 0;
          return (
            <button
              key={seg.id}
              type="button"
              onClick={() => onActiveIndexChange(idx)}
              aria-label={`Jump to highlight ${idx + 1}`}
              className="flex-1 h-1 bg-white/30 rounded-full overflow-hidden cursor-pointer"
            >
              <div
                className="h-full bg-rose-500 transition-all duration-150"
                style={{ width: `${width}%` }}
              />
            </button>
          );
        })}
      </div>

      {/* Top Overlay: Hook & Timestamp */}
      <div className="absolute top-7 left-3 right-3 z-20 pointer-events-none">
        <div className="bg-gradient-to-b from-black/80 via-black/45 to-transparent p-3 rounded-xl">
          <p className="font-mono text-[11px] text-rose-300 tabular-nums">
            Clip {activeIndex + 1} of {highlights.length} ·{" "}
            {formatSec(currentClip.startSeconds)}–{formatSec(currentClip.endSeconds)}
          </p>
          <p className="text-white font-semibold text-sm leading-snug mt-0.5">
            {currentClip.storyHook}
          </p>
        </div>
      </div>

      {/* Centered YouTube 16:9 Viewport Framed Inside 9:16 Story */}
      <div className="absolute inset-0 flex items-center justify-center bg-slate-950 overflow-hidden">
        <img
          src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`}
          alt=""
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover blur-2xl scale-125 opacity-45 pointer-events-none"
        />
        <div
          ref={containerRef}
          className="relative z-0 w-full aspect-video pointer-events-none shadow-2xl"
        />
      </div>

      {/* Tap Layer for Play/Pause */}
      <button
        type="button"
        onClick={togglePlay}
        aria-label={isPlaying ? "Pause highlight preview" : "Play highlight preview"}
        className="absolute inset-0 z-10 flex items-center justify-center bg-transparent cursor-pointer"
      >
        {!isPlaying && (
          <span className="w-14 h-14 rounded-full bg-rose-600/95 text-white flex items-center justify-center shadow-lg transition-transform hover:scale-105">
            <Play className="w-6 h-6 ml-0.5 fill-current" />
          </span>
        )}
      </button>

      {/* Bottom Scrim: Caption + Controls */}
      <div className="absolute bottom-0 left-0 right-0 z-20 bg-gradient-to-t from-black/90 via-black/65 to-transparent p-4 pt-10">
        <p className="text-white text-xs leading-relaxed font-medium mb-3">
          {currentClip.caption}
        </p>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              className="p-2 rounded-lg bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
              aria-label={isPlaying ? "Pause" : "Play"}
            >
              {isPlaying ? (
                <Pause className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={toggleMute}
              className="p-2 rounded-lg bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
              aria-label={isMuted ? "Unmute" : "Mute"}
            >
              {isMuted ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
          </div>
          <div className="flex items-center gap-2">
            {activeIndex + 1 < highlights.length && (
              <button
                type="button"
                onClick={() => onActiveIndexChange(activeIndex + 1)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                Next
                <SkipForward className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={handleRestart}
              className="p-2 rounded-lg bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
              aria-label="Restart Story"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
