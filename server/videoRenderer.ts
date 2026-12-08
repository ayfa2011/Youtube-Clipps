import { execFile } from "child_process";
import fs from "fs/promises";
import path from "path";
import { promisify } from "util";
import {
  generateStoryNarrationWav,
  type HighlightSegment,
} from "./geminiService.ts";

const execFileAsync = promisify(execFile);

const OUTPUT_ROOT = "/tmp/storyclip-outputs";
const FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
const FONT_MONO =
  "/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-Bold.ttf";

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

function wrapLines(text: string, maxChars: number, maxLines: number): string {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += " " + word;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.join("\n");
}

function formatTimestamp(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export async function getMediaDuration(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ]);
    const val = parseFloat(stdout.trim());
    return Number.isFinite(val) && val > 0 ? val : 30;
  } catch {
    return 30;
  }
}

async function downloadImage(url: string, destPath: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) return false;
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.startsWith("image/")) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1500) return false;
    await fs.writeFile(destPath, buf);
    return true;
  } catch {
    return false;
  }
}

async function fetchYouTubeFrames(
  videoId: string,
  jobDir: string
): Promise<string[]> {
  const candidates = [
    `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/hq720.jpg`,
    `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  ];

  for (let idx = 0; idx < candidates.length; idx++) {
    const target = path.join(jobDir, `cover_${idx}.jpg`);
    const ok = await downloadImage(candidates[idx], target);
    if (ok) {
      return [target];
    }
  }

  // Generate solid fallback dark slate canvas via ffmpeg
  const fallbackImg = path.join(jobDir, "fallback.png");
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=#0f172a:s=1280x720:d=1",
    "-frames:v",
    "1",
    fallbackImg,
  ]);
  return [fallbackImg];
}

async function concatMp4Segments(
  segmentPaths: string[],
  outputPath: string
): Promise<void> {
  if (segmentPaths.length === 1) {
    await fs.copyFile(segmentPaths[0], outputPath);
    return;
  }
  const listFile = path.join(path.dirname(outputPath), "concat_list.txt");
  const lines = segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`);
  await fs.writeFile(listFile, lines.join("\n"), "utf8");

  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listFile,
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    outputPath,
  ]);
}

export async function cleanupOldJobs(): Promise<void> {
  try {
    await fs.mkdir(OUTPUT_ROOT, { recursive: true });
    const entries = await fs.readdir(OUTPUT_ROOT, { withFileTypes: true });
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(OUTPUT_ROOT, entry.name);
      const stat = await fs.stat(fullPath).catch(() => null);
      if (stat && stat.mtimeMs < cutoff) {
        await fs.rm(fullPath, { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function resolveJobFile(jobId: string, fileName: string): string | null {
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(jobId)) return null;
  if (!/^[a-zA-Z0-9_.-]{3,64}$/.test(fileName)) return null;
  return path.join(OUTPUT_ROOT, jobId, fileName);
}

export async function renderYouTubeStoryReel(
  jobId: string,
  videoId: string,
  videoTitle: string,
  highlights: HighlightSegment[],
  maxSeconds: number
): Promise<RenderedStoryOutput> {
  await cleanupOldJobs();
  const jobDir = path.join(OUTPUT_ROOT, jobId);
  await fs.mkdir(jobDir, { recursive: true });

  const frames = await fetchYouTubeFrames(videoId, jobDir);
  const clipOutputs: RenderedClipInfo[] = [];
  const segmentPaths: string[] = [];

  let totalRenderedDuration = 0;
  const cappedMax = Math.min(Math.max(maxSeconds, 15), 120);

  for (let i = 0; i < highlights.length; i++) {
    if (totalRenderedDuration >= cappedMax) break;
    const h = highlights[i];
    const framePath = frames[i % frames.length];
    const clipFile = `clip_${i + 1}.mp4`;
    const clipPath = path.join(jobDir, clipFile);

    // Generate TTS narration for this highlight segment (or fallback silent audio)
    const wavBuf = await generateStoryNarrationWav(h.narrationScript);
    const audioPath = path.join(jobDir, `audio_${i + 1}.wav`);
    let segDuration = Math.min(h.durationSeconds, 24);

    if (wavBuf && wavBuf.length > 100) {
      await fs.writeFile(audioPath, wavBuf);
      const ttsDur = await getMediaDuration(audioPath);
      segDuration = Math.max(6, Math.min(Math.ceil(ttsDur) + 1, 35));
    }

    const remainingBudget = cappedMax - totalRenderedDuration;
    if (segDuration > remainingBudget) {
      if (remainingBudget < 5) break;
      segDuration = remainingBudget;
    }

    const hookFile = path.join(jobDir, `hook_${i + 1}.txt`);
    const captionFile = path.join(jobDir, `caption_${i + 1}.txt`);
    const timeFile = path.join(jobDir, `time_${i + 1}.txt`);

    await fs.writeFile(hookFile, wrapLines(h.storyHook, 24, 3), "utf8");
    await fs.writeFile(captionFile, wrapLines(h.caption, 30, 3), "utf8");
    await fs.writeFile(
      timeFile,
      `CLIP ${i + 1}/${highlights.length}  |  ${formatTimestamp(
        h.startSeconds
      )} - ${formatTimestamp(h.endSeconds)}`,
      "utf8"
    );

    const phaseOffset = (i * 1.7).toFixed(2);
    const filterComplex = [
      `[0:v]crop=iw:min(ih\\,iw*9/16),scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=26:5,eq=brightness=-0.32[bg]`,
      `[0:v]crop=iw:min(ih\\,iw*9/16),scale=1240:698:force_original_aspect_ratio=increase,crop=1000:562:'(iw-ow)/2+sin(t*0.75+${phaseOffset})*55':'(ih-oh)/2+cos(t*0.55+${phaseOffset})*28'[fg]`,
      `color=c=#e11d48:s=1080x8:r=30:d=${segDuration}[bar]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2[base]`,
      `[base]drawbox=x=0:y=72:w=1080:h=8:color=white@0.22:t=fill[track]`,
      `[track][bar]overlay=x='-1080+1080*(t/${segDuration})':y=72:shortest=1,` +
        `drawtext=fontfile=${FONT_MONO}:textfile=${timeFile}:fontcolor=#fda4af:fontsize=28:x=(w-text_w)/2:y=130,` +
        `drawtext=fontfile=${FONT_BOLD}:textfile=${hookFile}:fontcolor=white:fontsize=50:line_spacing=12:x=(w-text_w)/2:y=205:box=1:boxcolor=black@0.48:boxborderw=18,` +
        `drawtext=fontfile=${FONT_BOLD}:textfile=${captionFile}:fontcolor=#f8fafc:fontsize=38:line_spacing=10:x=(w-text_w)/2:y=1470:box=1:boxcolor=black@0.65:boxborderw=20,` +
        `fade=t=in:st=0:d=0.35,fade=t=out:st=${Math.max(
          0.5,
          segDuration - 0.35
        )}:d=0.35[vout]`,
    ].join(";");

    const ffmpegArgs = [
      "-y",
      "-loop",
      "1",
      "-t",
      String(segDuration),
      "-i",
      framePath,
    ];

    if (wavBuf && wavBuf.length > 100) {
      ffmpegArgs.push("-i", audioPath);
    } else {
      ffmpegArgs.push(
        "-f",
        "lavfi",
        "-t",
        String(segDuration),
        "-i",
        "anullsrc=r=44100:cl=stereo"
      );
    }

    ffmpegArgs.push(
      "-filter_complex",
      filterComplex,
      "-map",
      "[vout]",
      "-map",
      "1:a",
      "-t",
      String(segDuration),
      "-r",
      "30",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-ar",
      "44100",
      "-ac",
      "2",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      clipPath
    );

    await execFileAsync("ffmpeg", ffmpegArgs, { maxBuffer: 1024 * 1024 * 10 });
    const stat = await fs.stat(clipPath);

    segmentPaths.push(clipPath);
    totalRenderedDuration += segDuration;

    clipOutputs.push({
      id: h.id,
      title: h.title,
      durationSeconds: segDuration,
      startSeconds: h.startSeconds,
      endSeconds: h.endSeconds,
      videoUrl: `/api/story/video/${jobId}/${clipFile}`,
      downloadUrl: `/api/story/download/${jobId}/${clipFile}`,
      fileSizeBytes: stat.size,
    });
  }

  if (segmentPaths.length === 0) {
    throw new Error("Could not render Story MP4 segments.");
  }

  const storyFile = "story.mp4";
  const storyPath = path.join(jobDir, storyFile);
  await concatMp4Segments(segmentPaths, storyPath);
  const storyStat = await fs.stat(storyPath);

  return {
    jobId,
    storyVideoUrl: `/api/story/video/${jobId}/${storyFile}`,
    storyDownloadUrl: `/api/story/download/${jobId}/${storyFile}?name=${encodeURIComponent(
      videoTitle.replace(/[^a-zA-Z0-9-_]+/g, "-").slice(0, 40) || videoId
    )}`,
    storyFileSizeBytes: storyStat.size,
    storyDurationSeconds: totalRenderedDuration,
    clips: clipOutputs,
  };
}

export async function renderUploadedVideoStory(
  jobId: string,
  inputVideoPath: string,
  videoTitle: string,
  highlights: HighlightSegment[],
  maxSeconds: number
): Promise<RenderedStoryOutput> {
  await cleanupOldJobs();
  const jobDir = path.join(OUTPUT_ROOT, jobId);
  await fs.mkdir(jobDir, { recursive: true });

  const clipOutputs: RenderedClipInfo[] = [];
  const segmentPaths: string[] = [];
  let totalRenderedDuration = 0;
  const cappedMax = Math.min(Math.max(maxSeconds, 15), 120);

  // Check if input file has an audio stream
  let hasAudio = true;
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "a",
      "-show_entries",
      "stream=index",
      "-of",
      "csv=p=0",
      inputVideoPath,
    ]);
    hasAudio = stdout.trim().length > 0;
  } catch {
    hasAudio = false;
  }

  for (let i = 0; i < highlights.length; i++) {
    if (totalRenderedDuration >= cappedMax) break;
    const h = highlights[i];
    let segDuration = h.durationSeconds;
    const remaining = cappedMax - totalRenderedDuration;
    if (segDuration > remaining) {
      if (remaining < 4) break;
      segDuration = remaining;
    }

    const clipFile = `clip_${i + 1}.mp4`;
    const clipPath = path.join(jobDir, clipFile);

    const hookFile = path.join(jobDir, `hook_${i + 1}.txt`);
    const captionFile = path.join(jobDir, `caption_${i + 1}.txt`);
    await fs.writeFile(hookFile, wrapLines(h.storyHook, 24, 2), "utf8");
    await fs.writeFile(captionFile, wrapLines(h.caption, 32, 2), "utf8");

    const filterComplex = [
      `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=22:4,eq=brightness=-0.28[bg]`,
      `[0:v]scale=1080:1920:force_original_aspect_ratio=decrease[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2[base]`,
      `[base]drawbox=x=60:y=80:w=960:h=8:color=white@0.25:t=fill,` +
        `drawbox=x=60:y=80:w=${Math.round(
          (960 * (i + 1)) / highlights.length
        )}:h=8:color=#e11d48:t=fill,` +
        `drawtext=fontfile=${FONT_BOLD}:textfile=${hookFile}:fontcolor=white:fontsize=46:line_spacing=10:x=(w-text_w)/2:y=150:box=1:boxcolor=black@0.48:boxborderw=16,` +
        `drawtext=fontfile=${FONT_BOLD}:textfile=${captionFile}:fontcolor=#f8fafc:fontsize=36:line_spacing=8:x=(w-text_w)/2:y=1540:box=1:boxcolor=black@0.65:boxborderw=18[vout]`,
    ].join(";");

    const args = [
      "-y",
      "-ss",
      String(h.startSeconds),
      "-t",
      String(segDuration),
      "-i",
      inputVideoPath,
    ];

    if (!hasAudio) {
      args.push(
        "-f",
        "lavfi",
        "-t",
        String(segDuration),
        "-i",
        "anullsrc=r=44100:cl=stereo"
      );
    }

    args.push(
      "-filter_complex",
      filterComplex,
      "-map",
      "[vout]",
      "-map",
      hasAudio ? "0:a" : "1:a",
      "-t",
      String(segDuration),
      "-r",
      "30",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-ar",
      "44100",
      "-ac",
      "2",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      clipPath
    );

    await execFileAsync("ffmpeg", args, { maxBuffer: 1024 * 1024 * 10 });
    const stat = await fs.stat(clipPath);

    segmentPaths.push(clipPath);
    totalRenderedDuration += segDuration;

    clipOutputs.push({
      id: h.id,
      title: h.title,
      durationSeconds: segDuration,
      startSeconds: h.startSeconds,
      endSeconds: h.startSeconds + segDuration,
      videoUrl: `/api/story/video/${jobId}/${clipFile}`,
      downloadUrl: `/api/story/download/${jobId}/${clipFile}`,
      fileSizeBytes: stat.size,
    });
  }

  if (segmentPaths.length === 0) {
    throw new Error("Could not cut highlight clips from uploaded video.");
  }

  const storyFile = "story.mp4";
  const storyPath = path.join(jobDir, storyFile);
  await concatMp4Segments(segmentPaths, storyPath);
  const storyStat = await fs.stat(storyPath);

  return {
    jobId,
    storyVideoUrl: `/api/story/video/${jobId}/${storyFile}`,
    storyDownloadUrl: `/api/story/download/${jobId}/${storyFile}?name=${encodeURIComponent(
      videoTitle.replace(/[^a-zA-Z0-9-_]+/g, "-").slice(0, 40) || "story"
    )}`,
    storyFileSizeBytes: storyStat.size,
    storyDurationSeconds: totalRenderedDuration,
    clips: clipOutputs,
  };
}
