import { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Film,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  Scissors,
  Upload,
} from "lucide-react";
import { YouTubeStoryPlayer } from "./components/YouTubeStoryPlayer";
import type { StoryGenerationResponse } from "./types/story";

const SAMPLE_VIDEOS = [
  {
    label: "Me at the zoo (First YouTube Video)",
    url: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
  },
  {
    label: "Google Gemini Overview",
    url: "https://www.youtube.com/watch?v=UIZAiXYceBI",
  },
];

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${mb.toFixed(1)} MB`;
}

export default function App() {
  const [inputMode, setInputMode] = useState<"youtube" | "upload">("youtube");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [maxSeconds, setMaxSeconds] = useState<number>(120);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isRerendering, setIsRerendering] = useState(false);
  const [loadingStep, setLoadingStep] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [result, setResult] = useState<StoryGenerationResponse | null>(null);
  const [previewTab, setPreviewTab] = useState<"mp4" | "youtube">("mp4");
  const [activeClipIndex, setActiveClipIndex] = useState(0);
  const [previewClipUrl, setPreviewClipUrl] = useState<string | null>(null);
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewSectionRef = useRef<HTMLElement | null>(null);
  const howItWorksRef = useRef<HTMLElement | null>(null);

  const loadingSteps =
    inputMode === "youtube"
      ? [
          "Reading YouTube video details...",
          "Finding top Story highlights with Gemini AI...",
          "Rendering downloadable 9:16 Story MP4...",
        ]
      : [
          "Uploading video footage...",
          "Analyzing video moments with Gemini AI...",
          "Cutting & framing 9:16 Story MP4 clips...",
        ];

  const parseApiResponse = async (response: Response) => {
    const contentType = response.headers.get("content-type") || "";
    const text = await response.text();
    if (!contentType.includes("application/json")) {
      throw new Error(
        `Unexpected response from server (HTTP ${response.status}). Please refresh the page and try again.`
      );
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(
        `Invalid server response (HTTP ${response.status}). Please try again.`
      );
    }
  };

  const handleGenerateYouTube = async (overrideUrl?: string) => {
    const urlToUse = (overrideUrl ?? youtubeUrl).trim();
    if (!urlToUse) {
      setErrorMessage("Please paste a YouTube video link first.");
      return;
    }

    setErrorMessage(null);
    setIsGenerating(true);
    setLoadingStep(0);

    const t1 = window.setTimeout(() => setLoadingStep(1), 1200);
    const t2 = window.setTimeout(() => setLoadingStep(2), 4500);

    try {
      const response = await fetch("/api/story/from-youtube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          youtubeUrl: urlToUse,
          maxSeconds,
        }),
      });

      const data = await parseApiResponse(response);
      if (!response.ok) {
        throw new Error(data.error || "Could not generate Story highlights.");
      }

      const typed = data as StoryGenerationResponse;
      setResult(typed);
      setPreviewTab(typed.source === "youtube" ? "youtube" : "mp4");
      setPreviewClipUrl(typed.rendered.storyVideoUrl);
      setActiveClipIndex(0);
      setSelectedClipIds(typed.analysis.highlights.map((h) => h.id));

      window.setTimeout(() => {
        previewSectionRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }, 100);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      setIsGenerating(false);
    }
  };

  const handleGenerateUpload = async () => {
    if (!selectedFile) {
      setErrorMessage("Please select an MP4, MOV, or WebM video file.");
      return;
    }

    setErrorMessage(null);
    setIsGenerating(true);
    setLoadingStep(0);

    const t1 = window.setTimeout(() => setLoadingStep(1), 1800);
    const t2 = window.setTimeout(() => setLoadingStep(2), 6500);

    try {
      const formData = new FormData();
      formData.append("video", selectedFile);
      formData.append("maxSeconds", String(maxSeconds));

      const response = await fetch("/api/story/from-file", {
        method: "POST",
        body: formData,
      });

      const data = await parseApiResponse(response);
      if (!response.ok) {
        throw new Error(data.error || "Could not clip uploaded video.");
      }

      const typed = data as StoryGenerationResponse;
      setResult(typed);
      setPreviewTab("mp4");
      setPreviewClipUrl(typed.rendered.storyVideoUrl);
      setActiveClipIndex(0);
      setSelectedClipIds(typed.analysis.highlights.map((h) => h.id));

      window.setTimeout(() => {
        previewSectionRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }, 100);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to process video file."
      );
    } finally {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      setIsGenerating(false);
    }
  };

  const handleRerenderSelection = async () => {
    if (!result || !result.videoId) return;
    const chosen = result.analysis.highlights.filter((h) =>
      selectedClipIds.includes(h.id)
    );
    if (chosen.length === 0) {
      setErrorMessage("Keep at least one highlight selected.");
      return;
    }

    setErrorMessage(null);
    setIsRerendering(true);
    try {
      const response = await fetch("/api/story/rerender", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId: result.videoId,
          videoTitle: result.metadata.title,
          highlights: chosen,
          maxSeconds,
        }),
      });
      const data = await parseApiResponse(response);
      if (!response.ok) {
        throw new Error(data.error || "Failed to update Story MP4.");
      }
      setResult((prev) =>
        prev ? { ...prev, rendered: data.rendered } : prev
      );
      setPreviewClipUrl(data.rendered.storyVideoUrl);
      setPreviewTab("mp4");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to update Story MP4."
      );
    } finally {
      setIsRerendering(false);
    }
  };

  const handleToggleClipSelection = (id: string) => {
    setSelectedClipIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleReset = () => {
    setYoutubeUrl("");
    setSelectedFile(null);
    setResult(null);
    setErrorMessage(null);
    setPreviewClipUrl(null);
    setActiveClipIndex(0);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const localFfmpegCommand = useMemo(() => {
    if (!result || result.source !== "youtube" || !result.normalizedUrl) {
      return "";
    }
    const first = result.analysis.highlights[0];
    if (!first) return "";
    return `yt-dlp -f "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]" -o source.mp4 "${result.normalizedUrl}" && ffmpeg -ss ${first.startSeconds} -to ${first.endSeconds} -i source.mp4 -vf "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2" -c:a copy story_clip_1.mp4`;
  }, [result]);

  const handleCopyCommand = async () => {
    if (!localFfmpegCommand) return;
    await navigator.clipboard.writeText(localFfmpegCommand);
    setCopiedCmd(true);
    window.setTimeout(() => setCopiedCmd(false), 2000);
  };

  const selectionDirty = useMemo(() => {
    if (!result) return false;
    const currentIds = result.rendered.clips.map((c) => c.id);
    if (currentIds.length !== selectedClipIds.length) return true;
    return currentIds.some((id, idx) => selectedClipIds[idx] !== id);
  }, [result, selectedClipIds]);

  const activeVideoSrc =
    previewClipUrl || result?.rendered.storyVideoUrl || "";

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            StoryClip
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => {
                setInputMode("youtube");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inputMode === "youtube" ? "text-slate-900" : ""
              }`}
            >
              YouTube Link
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMode("upload");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inputMode === "upload" ? "text-slate-900" : ""
              }`}
            >
              Upload Video
            </button>
            <button
              type="button"
              onClick={() =>
                howItWorksRef.current?.scrollIntoView({ behavior: "smooth" })
              }
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              How It Works
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleReset}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              New Story
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-10 space-y-10">
        {/* Hero Input Zone */}
        <section className="max-w-3xl mx-auto text-center space-y-6">
          <div className="space-y-3">
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
              Turn any YouTube video into a 2-minute Story.
            </h1>
            <p className="text-slate-600 text-base sm:text-lg max-w-2xl mx-auto">
              Paste a YouTube link below. Gemini AI picks only the best
              highlights and builds a 9:16 Story video ready to preview and
              download.
            </p>
          </div>

          {/* Input Mode Switch */}
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setInputMode("youtube");
                setErrorMessage(null);
              }}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inputMode === "youtube"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Link2 className="w-4 h-4" />
              Paste YouTube Link
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMode("upload");
                setErrorMessage(null);
              }}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inputMode === "upload"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Upload className="w-4 h-4" />
              Upload Video File
            </button>
          </div>

          {/* Primary Input Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 text-left shadow-xs">
            {inputMode === "youtube" ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleGenerateYouTube();
                }}
                className="space-y-4"
              >
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1">
                    <Link2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="url"
                      value={youtubeUrl}
                      onChange={(e) => setYoutubeUrl(e.target.value)}
                      placeholder="Paste YouTube link here (e.g. https://www.youtube.com/watch?v=...)"
                      aria-label="YouTube video URL"
                      className="w-full h-12 pl-10 pr-4 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600"
                    />
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <select
                      value={maxSeconds}
                      onChange={(e) => setMaxSeconds(Number(e.target.value))}
                      aria-label="Maximum Story video length"
                      className="h-12 px-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600 cursor-pointer"
                    >
                      <option value={30}>Max 30 sec</option>
                      <option value={60}>Max 1 min</option>
                      <option value={90}>Max 1.5 min</option>
                      <option value={120}>Max 2 min</option>
                    </select>

                    <button
                      type="submit"
                      disabled={isGenerating}
                      className="h-12 px-6 bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400 text-white text-sm font-semibold rounded-xl transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isGenerating ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Generating...
                        </>
                      ) : (
                        <>
                          <Scissors className="w-4 h-4" />
                          Generate Story
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Quick Sample Links */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>Try sample:</span>
                    {SAMPLE_VIDEOS.map((sample, idx) => (
                      <button
                        key={sample.url}
                        type="button"
                        disabled={isGenerating}
                        onClick={() => {
                          setYoutubeUrl(sample.url);
                          handleGenerateYouTube(sample.url);
                        }}
                        className="text-slate-700 hover:text-rose-600 underline underline-offset-4 transition-colors cursor-pointer"
                      >
                        {idx + 1}. {sample.label}
                      </button>
                    ))}
                  </div>
                  <span className="font-mono tabular-nums text-slate-400">
                    9:16 Vertical · Max 2:00
                  </span>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                  <label className="flex-1 flex items-center gap-3 h-12 px-4 bg-slate-50 border border-dashed border-slate-300 hover:border-rose-400 rounded-xl cursor-pointer transition-colors">
                    <Upload className="w-4 h-4 text-slate-500 shrink-0" />
                    <span className="text-sm text-slate-700 truncate">
                      {selectedFile
                        ? `${selectedFile.name} (${formatBytes(
                            selectedFile.size
                          )})`
                        : "Choose MP4, MOV, or WebM video file (max 150 MB)"}
                    </span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="video/*"
                      onChange={(e) =>
                        setSelectedFile(e.target.files?.[0] || null)
                      }
                      className="sr-only"
                    />
                  </label>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <select
                      value={maxSeconds}
                      onChange={(e) => setMaxSeconds(Number(e.target.value))}
                      aria-label="Maximum Story video length"
                      className="h-12 px-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600 cursor-pointer"
                    >
                      <option value={30}>Max 30 sec</option>
                      <option value={60}>Max 1 min</option>
                      <option value={90}>Max 1.5 min</option>
                      <option value={120}>Max 2 min</option>
                    </select>

                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={handleGenerateUpload}
                      className="h-12 px-6 bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400 text-white text-sm font-semibold rounded-xl transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isGenerating ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Clipping...
                        </>
                      ) : (
                        <>
                          <Scissors className="w-4 h-4" />
                          Generate Story
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-500">
                  Upload any downloaded video file to cut exact raw footage
                  into 9:16 vertical Story highlights up to 2 minutes.
                </p>
              </div>
            )}
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-3 p-4 bg-rose-50 border border-rose-200 rounded-xl text-left text-sm text-rose-800"
            >
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}
        </section>

        {/* Generated Preview & Adjacent Download Section */}
        <section ref={previewSectionRef} className="pt-2">
          {isGenerating ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-4xl mx-auto">
              <div className="grid grid-cols-1 md:grid-cols-[330px_1fr] gap-8 items-center">
                <div className="aspect-[9/16] max-w-[330px] w-full mx-auto bg-slate-100 rounded-2xl border border-slate-200 flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <Loader2 className="w-8 h-8 text-rose-600 animate-spin" />
                  <p className="text-sm font-medium text-slate-700">
                    Building 9:16 Story Video
                  </p>
                  <p className="text-xs text-slate-500">
                    Usually takes 8–18 seconds
                  </p>
                </div>

                <div className="space-y-5">
                  <h2 className="text-xl font-semibold text-slate-900">
                    Creating your Story highlights
                  </h2>
                  <div className="space-y-3">
                    {loadingSteps.map((stepText, idx) => {
                      const done = idx < loadingStep;
                      const active = idx === loadingStep;
                      return (
                        <div
                          key={stepText}
                          className="flex items-center gap-3 text-sm"
                        >
                          {done ? (
                            <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : active ? (
                            <Loader2 className="w-4 h-4 text-rose-600 animate-spin shrink-0" />
                          ) : (
                            <span className="w-4 h-4 rounded-full border border-slate-300 shrink-0" />
                          )}
                          <span
                            className={
                              active
                                ? "font-medium text-slate-900"
                                : done
                                ? "text-slate-600"
                                : "text-slate-400"
                            }
                          >
                            {stepText}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          ) : result ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
              <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-8 items-start">
                {/* LEFT: Generated Story Video Preview */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-semibold text-slate-900">
                      Story Preview
                    </h2>
                    {result.source === "youtube" && result.videoId && (
                      <div className="flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200">
                        <button
                          type="button"
                          onClick={() => setPreviewTab("youtube")}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            previewTab === "youtube"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          Live Clips
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewTab("mp4")}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            previewTab === "mp4"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          Story MP4
                        </button>
                      </div>
                    )}
                  </div>

                  {previewTab === "youtube" &&
                  result.source === "youtube" &&
                  result.videoId ? (
                    <YouTubeStoryPlayer
                      videoId={result.videoId}
                      highlights={result.analysis.highlights}
                      activeIndex={activeClipIndex}
                      onActiveIndexChange={setActiveClipIndex}
                    />
                  ) : (
                    <div className="relative w-full max-w-[330px] aspect-[9/16] bg-slate-950 rounded-2xl overflow-hidden border border-slate-800 shadow-lg mx-auto">
                      <video
                        key={activeVideoSrc}
                        src={activeVideoSrc}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-contain bg-black"
                      />
                    </div>
                  )}

                  {previewTab === "mp4" &&
                    previewClipUrl &&
                    previewClipUrl !== result.rendered.storyVideoUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewClipUrl(result.rendered.storyVideoUrl)
                        }
                        className="w-full py-2 text-xs font-medium text-slate-700 hover:text-rose-600 transition-colors cursor-pointer"
                      >
                        Back to Full Story Compilation
                      </button>
                    )}
                </div>

                {/* RIGHT: Adjacent Download & Highlight Controls */}
                <div className="space-y-6 min-w-0">
                  {/* Video Metadata Header */}
                  <div className="space-y-2 pb-5 border-b border-slate-200">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                      <span>{result.metadata.authorName}</span>
                      <span aria-hidden="true">·</span>
                      <span>1080×1920 (9:16)</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {formatDuration(result.rendered.storyDurationSeconds)} /
                        02:00 max
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {formatBytes(result.rendered.storyFileSizeBytes)}
                      </span>
                    </div>
                    <h2 className="text-2xl font-bold text-slate-900 [text-wrap:balance]">
                      {result.analysis.overallHook}
                    </h2>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {result.analysis.storySummary}
                    </p>
                  </div>

                  {/* Primary Download Action Row */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <a
                        href={result.rendered.storyDownloadUrl}
                        download
                        className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 shadow-xs"
                      >
                        <Download className="w-4 h-4" />
                        Download Story Reel MP4 (
                        {formatDuration(result.rendered.storyDurationSeconds)})
                      </a>

                      {result.source === "youtube" && selectionDirty && (
                        <button
                          type="button"
                          disabled={isRerendering}
                          onClick={handleRerenderSelection}
                          className="inline-flex items-center gap-2 px-4 py-3.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-sm font-medium rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {isRerendering ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <RefreshCw className="w-4 h-4" />
                          )}
                          Update Story MP4
                        </button>
                      )}
                    </div>
                    {result.source === "youtube" && (
                      <p className="text-xs text-slate-500 leading-relaxed">
                        Preview the exact highlighted YouTube moments in{" "}
                        <span className="font-medium text-slate-700">
                          Live Clips
                        </span>
                        , or download the narrated HD Story Reel MP4 above. For
                        an MP4 trimmed directly from raw footage, use{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setInputMode("upload");
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          className="underline underline-offset-2 text-slate-700 hover:text-rose-600 cursor-pointer"
                        >
                          Upload Video File
                        </button>
                        .
                      </p>
                    )}
                  </div>

                  {/* Highlight Segments List */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Main Highlighted Moments ({result.analysis.highlights.length})
                      </h3>
                      <span className="text-xs text-slate-500">
                        Click a clip to preview or download individually
                      </span>
                    </div>

                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                      {result.analysis.highlights.map((highlight, idx) => {
                        const renderedClip = result.rendered.clips.find(
                          (c) => c.id === highlight.id
                        );
                        const isChecked = selectedClipIds.includes(
                          highlight.id
                        );
                        const isActive =
                          (previewTab === "youtube" &&
                            activeClipIndex === idx) ||
                          (previewTab === "mp4" &&
                            renderedClip &&
                            previewClipUrl === renderedClip.videoUrl);

                        return (
                          <div
                            key={highlight.id}
                            className={`p-4 transition-colors ${
                              isActive ? "bg-rose-50/60" : "bg-white hover:bg-slate-50"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-4">
                              <div className="flex items-start gap-3 min-w-0">
                                {result.source === "youtube" && (
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() =>
                                      handleToggleClipSelection(highlight.id)
                                    }
                                    aria-label={`Include ${highlight.title} in Story MP4`}
                                    className="mt-1 w-4 h-4 accent-rose-600 rounded cursor-pointer shrink-0"
                                  />
                                )}
                                <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                                    <span className="font-semibold text-rose-700">
                                      0{idx + 1}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span>
                                      {formatDuration(highlight.startSeconds)} –{" "}
                                      {formatDuration(highlight.endSeconds)}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span>{highlight.durationSeconds}s</span>
                                  </div>
                                  <p className="text-sm font-semibold text-slate-900">
                                    {highlight.storyHook}
                                  </p>
                                  <p className="text-xs text-slate-600 leading-relaxed">
                                    {highlight.caption}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveClipIndex(idx);
                                    if (
                                      previewTab === "mp4" &&
                                      renderedClip
                                    ) {
                                      setPreviewClipUrl(renderedClip.videoUrl);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:border-slate-400 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <Play className="w-3.5 h-3.5" />
                                  Preview
                                </button>
                                {renderedClip && (
                                  <a
                                    href={renderedClip.downloadUrl}
                                    download
                                    aria-label={`Download ${highlight.title}`}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    Clip
                                  </a>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Optional Local FFmpeg Command for Raw 4K Cut */}
                  {localFfmpegCommand && (
                    <details className="border border-slate-200 rounded-xl p-4 bg-slate-50">
                      <summary className="text-xs font-medium text-slate-700 cursor-pointer select-none">
                        Want to trim raw 4K footage locally with FFmpeg? View
                        1-line command
                      </summary>
                      <div className="mt-3 flex items-start gap-2">
                        <pre className="flex-1 text-[11px] font-mono text-slate-700 bg-white border border-slate-200 rounded-lg p-3 overflow-x-auto">
                          {localFfmpegCommand}
                        </pre>
                        <button
                          type="button"
                          onClick={handleCopyCommand}
                          className="px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 flex items-center gap-1.5 shrink-0 cursor-pointer"
                        >
                          {copiedCmd ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                    </details>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* Clean Empty State Preview */
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 max-w-4xl mx-auto">
              <div className="grid grid-cols-1 md:grid-cols-[260px_1fr] gap-8 items-center">
                <div className="aspect-[9/16] max-w-[260px] w-full mx-auto bg-slate-100 border border-slate-200 rounded-2xl flex flex-col items-center justify-center p-6 text-center gap-3">
                  <Film className="w-8 h-8 text-slate-400" />
                  <p className="text-sm font-medium text-slate-700">
                    9:16 Story Preview
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Your vertical highlight video preview will appear right here.
                  </p>
                </div>

                <div className="space-y-4">
                  <h2 className="text-xl font-bold text-slate-900">
                    Ready to create your Story highlight reel
                  </h2>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Paste any public YouTube URL above and click{" "}
                    <span className="font-semibold text-slate-900">
                      Generate Story
                    </span>
                    . You will get an instant vertical preview on the left and
                    your downloadable MP4 right next to it, capped at 2 minutes.
                  </p>
                  <div className="grid grid-cols-3 gap-4 pt-2 border-t border-slate-200 text-xs">
                    <div>
                      <p className="font-mono font-semibold text-slate-900 tabular-nums">
                        9:16
                      </p>
                      <p className="text-slate-500">Story format</p>
                    </div>
                    <div>
                      <p className="font-mono font-semibold text-slate-900 tabular-nums">
                        2:00 max
                      </p>
                      <p className="text-slate-500">Highlight cap</p>
                    </div>
                    <div>
                      <p className="font-mono font-semibold text-slate-900 tabular-nums">
                        MP4
                      </p>
                      <p className="text-slate-500">Direct download</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Simple How It Works Section */}
        <section
          ref={howItWorksRef}
          className="border-t border-slate-200 pt-10 grid grid-cols-1 md:grid-cols-3 gap-8"
        >
          <div className="space-y-1.5">
            <p className="font-mono text-xs font-semibold text-rose-600 tabular-nums">
              01. Paste Link
            </p>
            <h3 className="text-base font-semibold text-slate-900">
              Drop any YouTube URL
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Works with standard watch links, Shorts, and youtu.be URLs, or
              upload a local video file for direct frame trimming.
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="font-mono text-xs font-semibold text-rose-600 tabular-nums">
              02. Gemini AI Highlights
            </p>
            <h3 className="text-base font-semibold text-slate-900">
              Extracts the main moments
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Free-tier Gemini AI detects the strongest hooks and quotes so the
              total Story stays crisp and under 2 minutes.
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="font-mono text-xs font-semibold text-rose-600 tabular-nums">
              03. Preview & Download
            </p>
            <h3 className="text-base font-semibold text-slate-900">
              Ready for Instagram & WhatsApp
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Preview the 9:16 Story reel or individual clips and download the
              MP4 file immediately with one click.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white py-6">
        <div className="max-w-6xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>StoryClip · YouTube to 9:16 Story Highlight Generator</span>
          <span className="font-mono tabular-nums">Max Story Length: 2:00</span>
        </div>
      </footer>
    </div>
  );
}
