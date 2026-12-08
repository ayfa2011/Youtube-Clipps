export interface HighlightSegment {
  id: string;
  title: string;
  storyHook: string;
  caption: string;
  reason: string;
  narrationScript: string;
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
}

export interface RenderedClipInfo {
  id: string;
  title: string;
  durationSeconds: number;
  startSeconds: number;
  endSeconds: number;
  videoUrl: string;
  downloadUrl: string;
  fileSizeBytes: number;
}

export interface RenderedStoryOutput {
  jobId: string;
  storyVideoUrl: string;
  storyDownloadUrl: string;
  storyFileSizeBytes: number;
  storyDurationSeconds: number;
  clips: RenderedClipInfo[];
}

export interface StoryAnalysisResult {
  videoTitle: string;
  channelName: string;
  overallHook: string;
  storySummary: string;
  highlights: HighlightSegment[];
  totalDurationSeconds: number;
  analysisMethod: "video-direct" | "web-context";
}

export interface StoryGenerationResponse {
  source: "youtube" | "upload";
  videoId?: string;
  normalizedUrl?: string;
  metadata: {
    title: string;
    authorName: string;
    thumbnailUrl?: string;
  };
  analysis: StoryAnalysisResult;
  rendered: RenderedStoryOutput;
}
