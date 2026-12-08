import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

export const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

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

export interface YouTubeMetadata {
  videoId: string;
  normalizedUrl: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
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

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const withProtocol = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const url = new URL(withProtocol);
    const host = url.hostname.replace(/^www\./, "").toLowerCase();

    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }

    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com"
    ) {
      const vParam = url.searchParams.get("v");
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
        return vParam;
      }
      const parts = url.pathname.split("/").filter(Boolean);
      if (
        parts.length >= 2 &&
        ["shorts", "embed", "live", "v"].includes(parts[0])
      ) {
        const id = parts[1];
        return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export async function fetchYouTubeOEmbed(
  videoId: string
): Promise<YouTubeMetadata> {
  const normalizedUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
    normalizedUrl
  )}&format=json`;

  const res = await fetch(oembedUrl, {
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    throw new Error(
      "Could not load this YouTube video. Make sure the link is public and valid."
    );
  }

  const data = (await res.json()) as {
    title?: string;
    author_name?: string;
    thumbnail_url?: string;
  };

  return {
    videoId,
    normalizedUrl,
    title: data.title?.trim() || "YouTube Video",
    authorName: data.author_name?.trim() || "YouTube Creator",
    thumbnailUrl:
      data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
}

function isAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("API_KEY_INVALID") ||
    msg.includes("PERMISSION_DENIED") ||
    msg.includes("API key not valid")
  );
}

export function formatFriendlyGeminiError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("API_KEY_INVALID") || msg.includes("API key not valid")) {
    return "Gemini API key is invalid or missing. Please verify your key in Settings > Secrets.";
  }
  if (msg.includes("PERMISSION_DENIED")) {
    return "Gemini API permission denied. Please check your key in Settings > Secrets.";
  }
  if (msg.includes("RESOURCE_EXHAUSTED")) {
    return "Gemini free-tier quota is currently full. Please wait ~30 seconds or check your Gemini API quota in Settings > Secrets.";
  }
  if (msg.includes("UNAVAILABLE") || msg.includes("503")) {
    return "Gemini AI is experiencing temporary high demand. Please wait a few seconds and try again.";
  }
  return msg || "Failed to analyze video with Gemini AI.";
}

const highlightResponseSchema = {
  type: Type.OBJECT,
  properties: {
    overallHook: {
      type: Type.STRING,
      description: "Punchy 4-8 word Story title summarizing the video highlights.",
    },
    storySummary: {
      type: Type.STRING,
      description: "One-sentence summary of the Story highlight reel.",
    },
    highlights: {
      type: Type.ARRAY,
      description:
        "2 to 4 best highlight moments whose combined duration does not exceed the requested maxSeconds.",
      items: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: "Short clip label (3-6 words).",
          },
          storyHook: {
            type: Type.STRING,
            description:
              "Bold vertical Story overlay headline (4-7 words max).",
          },
          caption: {
            type: Type.STRING,
            description:
              "Concise Story caption or key quote from this moment (max 14 words).",
          },
          reason: {
            type: Type.STRING,
            description:
              "Brief note explaining why this moment stands out for a Story.",
          },
          narrationScript: {
            type: Type.STRING,
            description:
              "Natural 1-2 sentence spoken voiceover summarizing this highlight moment (takes ~8-15 seconds to speak).",
          },
          startSeconds: {
            type: Type.INTEGER,
            description: "Clip start timestamp in whole seconds (>= 0).",
          },
          endSeconds: {
            type: Type.INTEGER,
            description:
              "Clip end timestamp in whole seconds (strictly greater than startSeconds).",
          },
        },
        required: [
          "title",
          "storyHook",
          "caption",
          "reason",
          "narrationScript",
          "startSeconds",
          "endSeconds",
        ],
      },
    },
  },
  required: ["overallHook", "storySummary", "highlights"],
};

function sanitizeHighlights(
  rawHighlights: Array<Partial<HighlightSegment>>,
  maxSeconds: number,
  maxVideoDuration?: number
): { highlights: HighlightSegment[]; totalDurationSeconds: number } {
  const cappedMax = Math.min(Math.max(maxSeconds, 15), 120);
  const valid: HighlightSegment[] = [];
  let runningTotal = 0;

  for (let i = 0; i < rawHighlights.length; i++) {
    if (runningTotal >= cappedMax) break;
    const item = rawHighlights[i];
    let start = Math.max(0, Math.round(Number(item.startSeconds ?? 0)));
    let end = Math.round(Number(item.endSeconds ?? start + 20));

    if (maxVideoDuration && maxVideoDuration > 5) {
      start = Math.min(start, Math.max(0, Math.floor(maxVideoDuration - 6)));
      end = Math.min(end, Math.floor(maxVideoDuration));
    }

    if (end <= start + 4) {
      end = start + 15;
      if (maxVideoDuration && end > maxVideoDuration) {
        end = Math.floor(maxVideoDuration);
        start = Math.max(0, end - 15);
      }
    }

    let segDuration = end - start;
    const remaining = cappedMax - runningTotal;
    if (segDuration > remaining) {
      if (remaining < 6) break;
      segDuration = remaining;
      end = start + segDuration;
    }

    if (segDuration <= 0) continue;
    runningTotal += segDuration;

    valid.push({
      id: `clip-${i + 1}`,
      title: (item.title || `Highlight ${i + 1}`).trim().slice(0, 60),
      storyHook: (item.storyHook || item.title || `Key Moment ${i + 1}`)
        .trim()
        .slice(0, 70),
      caption: (item.caption || "Featured highlight from the video.")
        .trim()
        .slice(0, 120),
      reason: (item.reason || "High-impact moment selected for Story format.")
        .trim()
        .slice(0, 140),
      narrationScript: (
        item.narrationScript ||
        item.caption ||
        "Here is a key highlight from the video."
      )
        .trim()
        .slice(0, 260),
      startSeconds: start,
      endSeconds: end,
      durationSeconds: segDuration,
    });
  }

  return {
    highlights: valid,
    totalDurationSeconds: runningTotal,
  };
}

export async function analyzeYouTubeHighlights(
  meta: YouTubeMetadata,
  maxSeconds: number
): Promise<StoryAnalysisResult> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please check Settings > Secrets."
    );
  }

  const cappedMax = Math.min(Math.max(maxSeconds, 15), 120);
  const prompt = `You are a video editor turning a YouTube video into a concise vertical Story highlight reel (Instagram/WhatsApp/YouTube Shorts).

Video Title: "${meta.title}"
Channel: "${meta.authorName}"
URL: ${meta.normalizedUrl}

Pick the 2 to 4 most compelling, story-worthy highlight moments from this video.
STRICT RULES:
1. Total combined duration across all selected highlights MUST be <= ${cappedMax} seconds (never exceed 120 seconds).
2. Each individual highlight clip should be 12 to 45 seconds long with accurate startSeconds and endSeconds within the actual video.
3. Keep storyHook punchy (4-7 words), caption concise (<= 14 words), and narrationScript natural (1-2 sentences) so the reel works smoothly as a Story.`;

  const attempts: Array<{
    model: string;
    mode: "video-direct" | "web-context";
    toolMode: "none" | "urlContext";
  }> = [
    { model: "gemini-4-hydrogen", mode: "video-direct", toolMode: "none" },
    { model: "gemini-3.1-flash-lite", mode: "video-direct", toolMode: "none" },
    { model: "gemini-4-hydrogen", mode: "web-context", toolMode: "urlContext" },
    { model: "gemini-3.1-flash-lite", mode: "web-context", toolMode: "none" },
    { model: "gemini-4-hydrogen", mode: "web-context", toolMode: "none" },
  ];

  let lastError: unknown;

  for (let idx = 0; idx < attempts.length; idx++) {
    const attempt = attempts[idx];
    try {
      const response =
        attempt.mode === "video-direct"
          ? await ai.models.generateContent({
              model: attempt.model,
              contents: [
                {
                  role: "user",
                  parts: [
                    {
                      fileData: {
                        fileUri: meta.normalizedUrl,
                      },
                    },
                    { text: prompt },
                  ],
                },
              ],
              config: {
                responseMimeType: "application/json",
                responseSchema: highlightResponseSchema,
                ...(attempt.model === "gemini-4-hydrogen"
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : {}),
              },
            })
          : await ai.models.generateContent({
              model: attempt.model,
              contents:
                attempt.toolMode === "urlContext"
                  ? `${prompt}\n\nRespond ONLY with valid JSON matching keys: overallHook, storySummary, highlights (array of {title, storyHook, caption, reason, narrationScript, startSeconds, endSeconds}).`
                  : prompt,
              config: {
                ...(attempt.toolMode === "urlContext"
                  ? { tools: [{ urlContext: {} }] }
                  : {
                      responseMimeType: "application/json",
                      responseSchema: highlightResponseSchema,
                    }),
                ...(attempt.model === "gemini-4-hydrogen"
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : {}),
              },
            });

      const rawText = (response.text || "").trim();
      const jsonText =
        attempt.toolMode === "urlContext"
          ? rawText.match(/\{[\s\S]*\}/)?.[0] || ""
          : rawText;

      if (!jsonText) {
        throw new Error("AI did not return structured highlight timestamps.");
      }

      const parsed = JSON.parse(jsonText) as {
        overallHook?: string;
        storySummary?: string;
        highlights?: Array<Partial<HighlightSegment>>;
      };

      const { highlights, totalDurationSeconds } = sanitizeHighlights(
        parsed.highlights || [],
        cappedMax
      );

      if (highlights.length === 0) {
        throw new Error("No highlight segments could be extracted.");
      }

      return {
        videoTitle: meta.title,
        channelName: meta.authorName,
        overallHook: parsed.overallHook?.trim() || meta.title,
        storySummary:
          parsed.storySummary?.trim() ||
          `Top highlights from ${meta.title} condensed for Stories.`,
        highlights,
        totalDurationSeconds,
        analysisMethod: attempt.mode,
      };
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error(
        `[Gemini attempt ${idx + 1}/${attempts.length} (${attempt.model} ${attempt.mode}) failed]:`,
        errMsg
      );
      if (isAuthError(err)) {
        throw new Error(formatFriendlyGeminiError(err));
      }
      if (
        errMsg.includes("RESOURCE_EXHAUSTED") ||
        errMsg.includes("UNAVAILABLE") ||
        errMsg.includes("503")
      ) {
        await new Promise((r) => setTimeout(r, 800 * (idx + 1)));
      }
    }
  }

  throw new Error(formatFriendlyGeminiError(lastError));
}

export async function analyzeUploadedVideoHighlights(
  filePath: string,
  mimeType: string,
  fileTitle: string,
  durationSeconds: number,
  maxSeconds: number
): Promise<StoryAnalysisResult> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please check Settings > Secrets."
    );
  }

  const cappedMax = Math.min(Math.max(maxSeconds, 15), 120);
  let uploadedName: string | undefined;

  try {
    const uploaded = await ai.files.upload({
      file: filePath,
      config: { mimeType },
    });
    uploadedName = uploaded.name;

    let current = uploaded;
    const deadline = Date.now() + 75_000;
    while (current.state === "PROCESSING" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      current = await ai.files.get({ name: current.name! });
    }

    if (current.state === "FAILED") {
      throw new Error("Gemini could not process this uploaded video file.");
    }

    const prompt = `Analyze this uploaded video (total length: ${Math.round(
      durationSeconds
    )} seconds) and extract the 2 to 4 best highlight clips for a vertical Story reel.
STRICT RULES:
1. Total combined duration across all clips MUST be <= ${cappedMax} seconds (never exceed 120 seconds).
2. All startSeconds and endSeconds MUST be within 0 and ${Math.floor(
      durationSeconds
    )} seconds.
3. Provide punchy storyHook, concise caption, reason, and narrationScript for each highlight.`;

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: [
        {
          role: "user",
          parts: [
            {
              fileData: {
                fileUri: current.uri!,
                mimeType: current.mimeType || mimeType,
              },
            },
            { text: prompt },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: highlightResponseSchema,
      },
    });

    const parsed = JSON.parse((response.text || "{}").trim()) as {
      overallHook?: string;
      storySummary?: string;
      highlights?: Array<Partial<HighlightSegment>>;
    };

    const { highlights, totalDurationSeconds } = sanitizeHighlights(
      parsed.highlights || [],
      cappedMax,
      durationSeconds
    );

    if (highlights.length === 0) {
      // Fallback single highlight from start
      const fallbackDur = Math.min(cappedMax, Math.max(10, Math.floor(durationSeconds)));
      return {
        videoTitle: fileTitle,
        channelName: "Uploaded Video",
        overallHook: fileTitle,
        storySummary: "Main highlight clip extracted from your video.",
        highlights: [
          {
            id: "clip-1",
            title: "Main Highlight",
            storyHook: fileTitle.slice(0, 50),
            caption: "Featured moment ready for Stories.",
            reason: "Primary segment selected from uploaded video.",
            narrationScript: "Main highlight from your uploaded video.",
            startSeconds: 0,
            endSeconds: fallbackDur,
            durationSeconds: fallbackDur,
          },
        ],
        totalDurationSeconds: fallbackDur,
        analysisMethod: "video-direct",
      };
    }

    return {
      videoTitle: fileTitle,
      channelName: "Uploaded Video",
      overallHook: parsed.overallHook?.trim() || fileTitle,
      storySummary:
        parsed.storySummary?.trim() || "Main highlights ready for Stories.",
      highlights,
      totalDurationSeconds,
      analysisMethod: "video-direct",
    };
  } catch (err) {
    throw new Error(formatFriendlyGeminiError(err));
  } finally {
    if (uploadedName) {
      ai.files.delete({ name: uploadedName }).catch(() => {});
    }
  }
}

export async function generateStoryNarrationWav(
  scriptText: string
): Promise<Buffer | null> {
  if (!process.env.GEMINI_API_KEY || !scriptText.trim()) {
    return null;
  }

  try {
    const response = await ttsAi.models.generateContent({
      model: "gemini-3.8-flash-lite-tts",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: scriptText,
              speechMetadata: {
                style: "Energetic, clear short-form video storyteller",
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: "Kore" },
          },
        },
      },
    });

    const base64Audio =
      response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) return null;
    return Buffer.from(base64Audio, "base64");
  } catch {
    return null;
  }
}
