const fileInput = document.getElementById('file-input');
const uploadZone = document.getElementById('upload-zone');
const fileSelected = document.getElementById('file-selected');
const fileNameEl = document.getElementById('file-name-display');
const fileSizeEl = document.getElementById('file-size-display');
const removeBtn = document.getElementById('remove-btn');
const processBtn = document.getElementById('process-btn');
const progressSec = document.getElementById('progress-section');
const progressFill = document.getElementById('progress-fill');
const progressPct = document.getElementById('progress-pct');
const progressLbl = document.getElementById('progress-label-text');
const progressStep = document.getElementById('progress-step');
const resultSec = document.getElementById('result-section');
const resultVideo = document.getElementById('result-video');
const resultAudio = document.getElementById('result-audio');
const downloadBtn = document.getElementById('download-btn');
const restartBtn = document.getElementById('restart-btn');
const errorBox = document.getElementById('error-box');
const errorMsg = document.getElementById('error-msg');
const mascotImg = document.getElementById('mascot-img');
const bubbleIdle = document.getElementById('bubble-idle');
const bubbleTalking = document.getElementById('bubble-talking');
const bubbleDone = document.getElementById('bubble-done');
const musicLevelSlider = document.getElementById('music-level-slider');
const musicLevelValue = document.getElementById('music-level-value');

const CHIBI_IDLE = mascotImg.src;
const CHIBI_TALK = "/assets/mascot-talk.png";

let selectedFile = null;
let currentJobId = null;
let pollHandle = null;
let currentVideoUrl = '';
let currentAudioUrl = '';

function updateMusicLevelLabel() {
  musicLevelValue.textContent = `${musicLevelSlider.value}%`;
}

async function cleanupCurrentJob() {
  if (!currentJobId) return;

  const jobId = currentJobId;
  currentJobId = null;

  try {
    await fetch(`/api/jobs/${jobId}`, { method: 'DELETE' });
  } catch (_error) {
    // Best effort cleanup.
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

function showError(message) {
  errorMsg.textContent = message;
  errorBox.classList.add('visible');
}

function hideError() {
  errorBox.classList.remove('visible');
}

function setMascot(state) {
  bubbleIdle.style.display = state === 'idle' ? 'block' : 'none';
  bubbleTalking.style.display = state === 'talking' ? 'block' : 'none';
  bubbleDone.style.display = state === 'done' ? 'block' : 'none';
  mascotImg.src = state === 'talking' ? CHIBI_TALK : CHIBI_IDLE;
}

function setProgress(pct, label, step) {
  const safePct = Math.max(0, Math.min(100, Math.round(pct)));
  progressFill.style.width = `${safePct}%`;
  progressPct.textContent = `${safePct}%`;
  if (label) progressLbl.textContent = label;
  if (step) progressStep.textContent = step;
}

function clearObjectUrls() {
  if (currentVideoUrl) URL.revokeObjectURL(currentVideoUrl);
  if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
  currentVideoUrl = '';
  currentAudioUrl = '';
}

function resetResult() {
  clearObjectUrls();
  resultVideo.removeAttribute('src');
  resultAudio.removeAttribute('src');
  resultVideo.load();
  resultAudio.load();
  downloadBtn.href = '#';
}

function handleFileSelect(file) {
  if (!file.type.startsWith('video/')) {
    showError('Please choose a video file.');
    return;
  }

  selectedFile = file;
  fileNameEl.textContent = file.name;
  fileSizeEl.textContent = formatBytes(file.size);
  uploadZone.style.display = 'none';
  fileSelected.style.display = 'flex';
  processBtn.disabled = false;
  hideError();
  resetResult();
  resultSec.classList.remove('visible');
  setMascot('idle');
  bubbleIdle.textContent = "Great choice! Hit the button to extract those vocals.";
}

fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  if (file) handleFileSelect(file);
});

uploadZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  uploadZone.classList.add('drag-over');
});

uploadZone.addEventListener('dragleave', () => {
  uploadZone.classList.remove('drag-over');
});

uploadZone.addEventListener('drop', (event) => {
  event.preventDefault();
  uploadZone.classList.remove('drag-over');
  const file = event.dataTransfer.files[0];
  if (file) handleFileSelect(file);
});

musicLevelSlider.addEventListener('input', updateMusicLevelLabel);

removeBtn.addEventListener('click', () => {
  cleanupCurrentJob();
  selectedFile = null;
  fileInput.value = '';
  fileSelected.style.display = 'none';
  uploadZone.style.display = 'block';
  processBtn.disabled = true;
  hideError();
  resultSec.classList.remove('visible');
  setMascot('idle');
  bubbleIdle.textContent = "Drop your video and I'll strip out the music - just pure vocals!";
});

async function fetchBlob(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error('Failed to fetch processed media.');
  }
  return response.blob();
}

async function showResult(jobId) {
  const videoBlob = await fetchBlob(`/api/jobs/${jobId}/video`);
  const audioBlob = await fetchBlob(`/api/jobs/${jobId}/audio`);

  clearObjectUrls();
  currentVideoUrl = URL.createObjectURL(videoBlob);
  currentAudioUrl = URL.createObjectURL(audioBlob);

  resultVideo.src = currentVideoUrl;
  resultAudio.src = currentAudioUrl;
  downloadBtn.href = `/api/jobs/${jobId}/video`;
  downloadBtn.download = `vocals-only-${selectedFile?.name || 'movie'}.mp4`;

  resultSec.classList.add('visible');
  setMascot('done');
  bubbleDone.textContent = "Fresh vocals, just for you! Download away!";
  setTimeout(() => {
    resultSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 100);
}

async function pollJob(jobId) {
  const response = await fetch(`/api/jobs/${jobId}`);
  const job = await response.json();

  if (!response.ok) {
    throw new Error(job.error || 'Processing failed.');
  }

  setProgress(job.progress ?? 0, job.label, job.step);

  if (job.status === 'completed') {
    stopPolling();
    await showResult(jobId);
    processBtn.disabled = false;
    return;
  }

  if (job.status === 'failed') {
    stopPolling();
    throw new Error(job.error || 'Processing failed.');
  }
}

function stopPolling() {
  if (pollHandle) {
    clearInterval(pollHandle);
    pollHandle = null;
  }
}

async function startProcessing() {
  if (!selectedFile) return;

  hideError();
  resultSec.classList.remove('visible');
  progressSec.classList.add('visible');
  processBtn.disabled = true;
  setMascot('talking');
  setProgress(3, 'Uploading video...', 'Sending your movie to the backend processor.');

  const formData = new FormData();
  formData.append('video', selectedFile);
  formData.append('musicLevel', musicLevelSlider.value);

  try {
    const response = await fetch('/api/process', {
      method: 'POST',
      body: formData
    });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || 'Upload failed.');
    }

    currentJobId = payload.jobId;
    setProgress(8, 'Queued...', 'Preparing the backend pipeline.');

    stopPolling();
    pollHandle = setInterval(() => {
      pollJob(currentJobId).catch((error) => {
        stopPolling();
        progressSec.classList.remove('visible');
        processBtn.disabled = false;
        setMascot('idle');
        showError(error.message);
      });
    }, 1200);

    await pollJob(currentJobId);
  } catch (error) {
    stopPolling();
    progressSec.classList.remove('visible');
    processBtn.disabled = false;
    setMascot('idle');
    showError(error.message || 'Processing failed.');
  }
}

processBtn.addEventListener('click', startProcessing);

restartBtn.addEventListener('click', () => {
  stopPolling();
  cleanupCurrentJob();
  selectedFile = null;
  fileInput.value = '';
  fileSelected.style.display = 'none';
  uploadZone.style.display = 'block';
  processBtn.disabled = true;
  progressSec.classList.remove('visible');
  resultSec.classList.remove('visible');
  hideError();
  resetResult();
  setProgress(0, 'Waiting for a video...', 'Full-length movies are handled on the server.');
  setMascot('idle');
  bubbleIdle.textContent = "Drop your video and I'll strip out the music - just pure vocals!";
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

updateMusicLevelLabel();
setProgress(0, 'Waiting for a video...', 'Full-length movies are handled on the server.');
