import "dotenv/config";
import crypto from "crypto";
import express from "express";
import fs from "fs/promises";
import multer from "multer";
import path from "path";
import { fileURLToPath } from "url";
import {
  analyzeUploadedVideoHighlights,
  analyzeYouTubeHighlights,
  extractYouTubeVideoId,
  fetchYouTubeOEmbed,
  type HighlightSegment,
} from "./server/geminiService.ts";
import {
  getMediaDuration,
  renderUploadedVideoStory,
  renderYouTubeStoryReel,
  resolveJobFile,
} from "./server/videoRenderer.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const UPLOAD_DIR = "/tmp/storyclip-uploads";
await fs.mkdir(UPLOAD_DIR, { recursive: true });

const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 150 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith("video/")) {
      cb(null, true);
    } else {
      cb(new Error("Please upload a valid video file (MP4, MOV, or WebM)."));
    }
  },
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/api/story/from-youtube", async (req, res) => {
    try {
      const youtubeUrl = String(req.body?.youtubeUrl || "").trim();
      const maxSeconds = Math.min(
        Math.max(Number(req.body?.maxSeconds) || 120, 15),
        120
      );

      const videoId = extractYouTubeVideoId(youtubeUrl);
      if (!videoId) {
        return res.status(400).json({
          error:
            "Invalid YouTube link. Please paste a valid youtube.com or youtu.be URL.",
        });
      }

      const meta = await fetchYouTubeOEmbed(videoId);
      const analysis = await analyzeYouTubeHighlights(meta, maxSeconds);

      const jobId = `yt_${crypto.randomBytes(6).toString("hex")}`;
      const rendered = await renderYouTubeStoryReel(
        jobId,
        videoId,
        meta.title,
        analysis.highlights,
        maxSeconds
      );

      return res.json({
        source: "youtube",
        videoId,
        normalizedUrl: meta.normalizedUrl,
        metadata: meta,
        analysis,
        rendered,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to generate Story reel.";
      return res.status(500).json({ error: message });
    }
  });

  app.post("/api/story/rerender", async (req, res) => {
    try {
      const videoId = String(req.body?.videoId || "").trim();
      const videoTitle = String(req.body?.videoTitle || "StoryClip").trim();
      const maxSeconds = Math.min(
        Math.max(Number(req.body?.maxSeconds) || 120, 15),
        120
      );
      const highlights = Array.isArray(req.body?.highlights)
        ? (req.body.highlights as HighlightSegment[])
        : [];

      if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId) || highlights.length === 0) {
        return res
          .status(400)
          .json({ error: "Select at least one highlight clip to render." });
      }

      const jobId = `yt_${crypto.randomBytes(6).toString("hex")}`;
      const rendered = await renderYouTubeStoryReel(
        jobId,
        videoId,
        videoTitle,
        highlights,
        maxSeconds
      );

      return res.json({ rendered });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to re-render Story MP4.";
      return res.status(500).json({ error: message });
    }
  });

  app.post(
    "/api/story/from-file",
    upload.single("video"),
    async (req, res) => {
      const uploadedFile = req.file;
      if (!uploadedFile) {
        return res.status(400).json({ error: "Please choose a video file." });
      }

      try {
        const maxSeconds = Math.min(
          Math.max(Number(req.body?.maxSeconds) || 120, 15),
          120
        );
        const rawTitle = uploadedFile.originalname
          .replace(/\.[^/.]+$/, "")
          .replace(/[_-]+/g, " ")
          .trim();
        const fileTitle = rawTitle || "Uploaded Video";

        const durationSeconds = await getMediaDuration(uploadedFile.path);
        const analysis = await analyzeUploadedVideoHighlights(
          uploadedFile.path,
          uploadedFile.mimetype || "video/mp4",
          fileTitle,
          durationSeconds,
          maxSeconds
        );

        const jobId = `up_${crypto.randomBytes(6).toString("hex")}`;
        const rendered = await renderUploadedVideoStory(
          jobId,
          uploadedFile.path,
          fileTitle,
          analysis.highlights,
          maxSeconds
        );

        return res.json({
          source: "upload",
          metadata: {
            title: fileTitle,
            authorName: "Uploaded Footage",
          },
          analysis,
          rendered,
        });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Failed to clip highlights from uploaded video.";
        return res.status(500).json({ error: message });
      } finally {
        await fs.unlink(uploadedFile.path).catch(() => {});
      }
    }
  );

  app.get("/api/story/video/:jobId/:fileName", async (req, res) => {
    const filePath = resolveJobFile(req.params.jobId, req.params.fileName);
    if (!filePath) {
      return res.status(400).json({ error: "Invalid video reference." });
    }
    try {
      await fs.access(filePath);
      res.type("video/mp4");
      return res.sendFile(filePath);
    } catch {
      return res.status(404).json({ error: "Story video not found or expired." });
    }
  });

  app.get("/api/story/download/:jobId/:fileName", async (req, res) => {
    const filePath = resolveJobFile(req.params.jobId, req.params.fileName);
    if (!filePath) {
      return res.status(400).json({ error: "Invalid video reference." });
    }
    try {
      await fs.access(filePath);
      const customName = String(req.query?.name || "storyclip-highlight")
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .slice(0, 48);
      const suffix =
        req.params.fileName === "story.mp4"
          ? "story"
          : req.params.fileName.replace(/\.mp4$/, "");
      return res.download(filePath, `${customName}-${suffix}.mp4`);
    } catch {
      return res
        .status(404)
        .json({ error: "Downloadable video not found or expired." });
    }
  });

  // Multer error handler
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err instanceof multer.MulterError) {
        return res.status(400).json({
          error:
            err.code === "LIMIT_FILE_SIZE"
              ? "Video file exceeds the 150 MB upload limit."
              : err.message,
        });
      }
      if (err instanceof Error) {
        return res.status(400).json({ error: err.message });
      }
      next();
    }
  );

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  app.get("/favicon.ico", (_req, res) => {
    res.status(204).end();
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      root: __dirname,
      server: {
        middlewareMode: true,
        allowedHosts: true,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.use((_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, "0.0.0.0", () => {
    console.log(`StoryClip server running at http://localhost:${port}`);
  });
}

startServer();
