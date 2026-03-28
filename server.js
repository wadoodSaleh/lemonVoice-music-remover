const express = require('express');
const multer = require('multer');
const ffmpegPath = require('ffmpeg-static');
const ffprobePath = require('ffprobe-static').path;
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const port = process.env.PORT || 3000;
const rootDir = __dirname;
const storageDir = path.join(rootDir, 'storage');
const uploadDir = path.join(storageDir, 'uploads');
const outputDir = path.join(storageDir, 'outputs');
const frontendPath = path.join(rootDir, 'vocal-isolator.html');
const torchCacheDir = path.join(storageDir, 'torch-cache');

fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(outputDir, { recursive: true });
fs.mkdirSync(torchCacheDir, { recursive: true });

const upload = multer({
  dest: uploadDir,
  limits: {
    fileSize: 20 * 1024 * 1024 * 1024
  }
});

const jobs = new Map();
const JOB_RETENTION_MS = 10 * 60 * 1000;

function createJob(filename) {
  const jobId = crypto.randomUUID();
  const job = {
    id: jobId,
    filename,
    status: 'queued',
    progress: 0,
    label: 'Queued...',
    step: 'Waiting to start.',
    cleanupTimer: null
  };

  jobs.set(jobId, job);
  return job;
}

function updateJob(job, patch) {
  Object.assign(job, patch);
}

function clearCleanupTimer(job) {
  if (!job.cleanupTimer) return;
  clearTimeout(job.cleanupTimer);
  job.cleanupTimer = null;
}

function deleteFileIfPresent(filePath) {
  if (!filePath) return;

  try {
    fs.unlinkSync(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn(`Cleanup failed for ${filePath}:`, error.message);
    }
  }
}

function cleanupJobFiles(job, options = {}) {
  const keepOutputs = options.keepOutputs === true;

  deleteFileIfPresent(job.uploadPath);
  deleteFileIfPresent(job.extractedAudioPath);
  job.uploadPath = null;
  job.extractedAudioPath = null;

  if (!keepOutputs) {
    deleteFileIfPresent(job.videoPath);
    deleteFileIfPresent(job.audioPath);
    job.videoPath = null;
    job.audioPath = null;
  }
}

function disposeJob(jobId, options = {}) {
  const job = jobs.get(jobId);
  if (!job) return false;

  clearCleanupTimer(job);
  cleanupJobFiles(job, options);
  jobs.delete(jobId);
  return true;
}

function scheduleJobDisposal(job, delayMs, options = {}) {
  clearCleanupTimer(job);
  job.cleanupTimer = setTimeout(() => {
    disposeJob(job.id, options);
  }, delayMs);
}

function looksLikeSurround(audioStream) {
  const channels = Number(audioStream?.channels || 0);
  const layout = (audioStream?.channel_layout || '').toLowerCase();
  return layout.includes('5.1') || layout.includes('7.1') || channels >= 6;
}

async function probeMedia(inputPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffprobePath,
      ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', inputPath],
      { windowsHide: true }
    );

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr || 'ffprobe failed.'));
        return;
      }

      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function parseDurationSeconds(metadata) {
  const formatDuration = Number(metadata?.format?.duration || 0);
  if (Number.isFinite(formatDuration) && formatDuration > 0) {
    return formatDuration;
  }

  const audioStream = metadata?.streams?.find((stream) => stream.codec_type === 'audio');
  const streamDuration = Number(audioStream?.duration || 0);
  return Number.isFinite(streamDuration) && streamDuration > 0 ? streamDuration : 0;
}

function runFfmpeg(job, args, durationSeconds, progressRange) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    let stderr = '';
    let stdoutBuffer = '';

    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk.toString();
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || '';

      for (const line of lines) {
        const [key, value] = line.split('=');
        if (key !== 'out_time_ms' || !value) continue;

        const processedSeconds = Number(value) / 1000000;
        if (!durationSeconds || !Number.isFinite(processedSeconds)) continue;

        const normalized = Math.min(processedSeconds / durationSeconds, 1);
        const progress = progressRange.start + normalized * (progressRange.end - progressRange.start);
        updateJob(job, { progress });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(stderr || 'ffmpeg failed.'));
    });
  });
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      ...options
    });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }

      reject(new Error(stderr || stdout || `${command} failed.`));
    });
  });
}

async function processVideo(job, inputPath) {
  const musicLevel = Number.isFinite(job.musicLevel) ? job.musicLevel : 0;
  const metadata = await probeMedia(inputPath);
  const audioStream = metadata.streams?.find((stream) => stream.codec_type === 'audio');

  if (!audioStream) {
    throw new Error('This file does not contain an audio track.');
  }

  const durationSeconds = parseDurationSeconds(metadata);
  const safeBaseName = path.parse(job.filename).name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'output';
  const videoPath = path.join(outputDir, `${job.id}-${safeBaseName}-vocals.mp4`);
  const audioPath = path.join(outputDir, `${job.id}-${safeBaseName}-vocals.wav`);
  const extractedAudioPath = path.join(outputDir, `${job.id}-${safeBaseName}-source.wav`);

  updateJob(job, {
    videoPath,
    audioPath,
    extractedAudioPath
  });

  updateJob(job, {
    status: 'processing',
    progress: 8,
    label: 'Extracting soundtrack...',
    step: 'Preparing full-resolution audio for true vocal separation.'
  });

  await runFfmpeg(
    job,
    [
      '-y',
      '-i',
      inputPath,
      '-vn',
      '-ac',
      '2',
      '-ar',
      '44100',
      '-c:a',
      'pcm_s16le',
      extractedAudioPath,
      '-progress',
      'pipe:1',
      '-nostats'
    ],
    durationSeconds,
    { start: 8, end: 22 }
  );

  updateJob(job, {
    progress: 25,
    label: 'Separating vocals...',
    step: `Running HDemucs and keeping ${Math.round(musicLevel * 100)}% of the separated music bed.`
  });

  await runCommand(
    'python',
    [
      path.join(rootDir, 'separate_vocals.py'),
      '--input',
      extractedAudioPath,
      '--output',
      audioPath,
      '--music-level',
      String(musicLevel),
      '--torch-home',
      torchCacheDir
    ],
    {
      cwd: rootDir,
      env: {
        ...process.env,
        TORCH_HOME: torchCacheDir,
        PYTHONIOENCODING: 'utf-8'
      }
    }
  );

  const baseArgs = [
    '-y',
    '-i',
    inputPath,
    '-i',
    audioPath,
    '-map',
    '0:v:0?',
    '-map',
    '1:a:0'
  ];

  updateJob(job, {
    progress: 72,
    label: 'Building output video...',
    step: 'Muxing the separated vocal stem back into your video.'
  });

  try {
    await runFfmpeg(
      job,
      [
        ...baseArgs,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        videoPath,
        '-progress',
        'pipe:1',
        '-nostats'
      ],
      durationSeconds,
      { start: 72, end: 96 }
    );
  } catch (_error) {
    updateJob(job, {
      progress: 78,
      label: 'Re-encoding video...',
      step: 'The source codec was not safe to copy into MP4, so the backend is converting it for compatibility.'
    });

    await runFfmpeg(
      job,
      [
        ...baseArgs,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        videoPath,
        '-progress',
        'pipe:1',
        '-nostats'
      ],
      durationSeconds,
      { start: 78, end: 96 }
    );
  }

  deleteFileIfPresent(extractedAudioPath);
  job.extractedAudioPath = null;

  updateJob(job, {
    status: 'completed',
    progress: 100,
    label: 'Done!',
    step: 'Your movie and vocal WAV are ready.',
    videoPath,
    audioPath
  });

  scheduleJobDisposal(job, JOB_RETENTION_MS);
}

app.get(['/', '/vocal-isolator.html'], (_req, res) => {
  const html = fs.readFileSync(frontendPath, 'utf8');
  const transformed = html
    .replace(
      /(<img[\s\S]*?id="mascot-img"[\s\S]*?src=")[^"]+(")/,
      '$1/assets/mascot-idle.png$2'
    )
    .replace(
      /<script>[\s\S]*<\/script>\s*<\/body>/,
      '<script src="/app.js"></script>\n</body>'
    );

  res.type('html').send(transformed);
});

app.use(express.static(rootDir, { index: false }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/process', upload.single('video'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please upload a video file.' });
    return;
  }

  const requestedMusicLevel = Number.parseFloat(req.body?.musicLevel ?? '0');
  const musicLevel = Number.isFinite(requestedMusicLevel)
    ? Math.max(0, Math.min(100, requestedMusicLevel)) / 100
    : 0;

  const job = createJob(req.file.originalname || req.file.filename);
  updateJob(job, {
    uploadPath: req.file.path,
    musicLevel,
    label: 'Queued...',
    step: 'Upload complete. Waiting for ffmpeg to start.'
  });

  processVideo(job, req.file.path).catch((error) => {
    cleanupJobFiles(job);
    updateJob(job, {
      status: 'failed',
      error: error.message || 'Processing failed.'
    });
    scheduleJobDisposal(job, 60 * 1000);
  });

  res.status(202).json({ jobId: job.id });
});

app.get('/api/jobs/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }

  res.json({
    id: job.id,
    status: job.status,
    progress: job.progress,
    label: job.label,
    step: job.step,
    error: job.error || null
  });
});

app.get('/api/jobs/:jobId/video', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job?.videoPath) {
    res.status(404).json({ error: 'Processed video not found.' });
    return;
  }

  res.download(job.videoPath, path.basename(job.videoPath));
});

app.get('/api/jobs/:jobId/audio', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job?.audioPath) {
    res.status(404).json({ error: 'Processed audio not found.' });
    return;
  }

  res.download(job.audioPath, path.basename(job.audioPath));
});

app.delete('/api/jobs/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }

  if (job.status === 'processing' || job.status === 'queued') {
    res.status(409).json({ error: 'Job is still processing.' });
    return;
  }

  disposeJob(req.params.jobId);

  res.status(204).end();
});

app.listen(port, () => {
  console.log(`LemonVoice backend listening on http://localhost:${port}`);
});
