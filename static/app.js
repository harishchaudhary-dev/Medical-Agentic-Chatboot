/**
 * MedGuide AI – frontend controller.
 *
 * Structure:
 *   CONFIG   constants (limits, endpoints)
 *   state    single mutable state object
 *   api      network layer (timeouts, auth header, uniform errors)
 *   ui       DOM rendering helpers (textContent only – no innerHTML with data)
 *   features chat / image / camera / voice / speech / developer panel
 */
(() => {
  'use strict';

  // ───────────────────────── config ─────────────────────────
  const CONFIG = Object.freeze({
    endpoints: { health: '/api/health', chat: '/api/chat', transcribe: '/api/transcribe', speak: '/api/speak' },
    maxImageBytes: 5_000_000,
    allowedImageTypes: ['image/png', 'image/jpeg', 'image/webp'],
    historyLimit: 10,              // backend accepts at most 10 turns
    chatTimeoutMs: 60_000,
    storageKey: 'medguide.conversation_id',
  });

  const $ = (id) => document.getElementById(id);
  const el = {
    messages: $('messages'), form: $('chatForm'), input: $('message'), send: $('send'),
    status: $('status'), token: $('token'),
    preview: $('preview'), thumbnail: $('thumbnail'), removeImage: $('remove'), imageInput: $('image'),
    camera: $('camera'), video: $('video'), cameraActions: $('cameraActions'), snap: $('snap'),
    closeCamera: $('closeCamera'), canvas: $('canvas'),
    mic: $('mic'), listen: $('listen'),
    dev: {
      conv: $('devConv'), time: $('devTime'), tools: $('devTools'), health: $('devHealth'),
      sources: $('devSources'), req: $('devReq'), res: $('devRes'), reset: $('newChat'),
    },
  };

  // ───────────────────────── state ─────────────────────────
  const state = {
    history: [],
    imageData: null,
    lastAnswer: '',
    conversationId: localStorage.getItem(CONFIG.storageKey) || '',
    cameraStream: null,
    recorder: null,
    chatAbort: null,
  };

  // ───────────────────────── api ─────────────────────────
  class ApiError extends Error {
    constructor(message, status) { super(message); this.name = 'ApiError'; this.status = status; }
  }

  const authHeaders = () => {
    const token = el.token.value.trim();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  async function request(url, { timeoutMs = 30_000, signal, ...options } = {}) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response;
    try {
      response = await fetch(url, { ...options, signal: combined });
    } catch (err) {
      if (err.name === 'TimeoutError') throw new ApiError('Request timed out', 0);
      if (err.name === 'AbortError') throw err;
      throw new ApiError('Server unreachable', 0);
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new ApiError(body.detail || `Request failed (${response.status})`, response.status);
    }
    return response;
  }

  const api = {
    health: () => request(CONFIG.endpoints.health, { timeoutMs: 5_000 }).then((r) => r.json()),

    chat: (payload, signal) => {
      const headers = { 'Content-Type': 'application/json', ...authHeaders() };
      if (state.conversationId) headers['X-Conversation-ID'] = state.conversationId;
      return request(CONFIG.endpoints.chat, {
        method: 'POST', headers, body: JSON.stringify(payload), timeoutMs: CONFIG.chatTimeoutMs, signal,
      }).then((r) => r.json());
    },

    transcribe: (blob) => {
      const body = new FormData();
      body.append('file', blob, 'voice.webm');
      return request(CONFIG.endpoints.transcribe, { method: 'POST', headers: authHeaders(), body, timeoutMs: 60_000 })
        .then((r) => r.json());
    },

    speak: (text) =>
      request(CONFIG.endpoints.speak, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ text }), timeoutMs: 60_000,
      }).then((r) => r.blob()),
  };

  // ───────────────────────── ui helpers ─────────────────────────
  const ui = {
    scrollToEnd: () => { el.messages.scrollTop = el.messages.scrollHeight; },

    sourceChip(source) {
      const isWeb = source.type === 'web';
      const node = document.createElement(isWeb ? 'a' : 'span');
      if (isWeb) {
        node.href = source.url; node.target = '_blank'; node.rel = 'noopener noreferrer';
        node.textContent = `🌐 ${source.title || source.url}`;
      } else {
        node.textContent = `📖 Page ${source.page} (${source.score})`;
      }
      return node;
    },

    /** Create (or fill) a message bubble. Returns the element so callers can update it. */
    bubble(text, kind = 'bot', { image, sources = [] } = {}) {
      const node = document.createElement('article');
      node.className = kind;
      ui.fill(node, text, { image, sources });
      el.messages.appendChild(node);
      ui.scrollToEnd();
      return node;
    },

    fill(node, text, { image, sources = [] } = {}) {
      node.replaceChildren();
      node.classList.remove('typing');
      if (image) {
        const img = document.createElement('img');
        img.src = image; img.alt = 'Uploaded image';
        node.append(img);
      }
      node.append(document.createTextNode(text));
      if (sources.length) {
        const box = document.createElement('div');
        box.className = 'src';
        box.append(...sources.slice(0, 8).map(ui.sourceChip));
        node.append(box);
      }
    },

    error: (message) => ui.bubble(`⚠ ${message}`, 'bot error'),

    setStatus(text, level) { el.status.textContent = text; el.status.className = level; },
    busy(button, isBusy) { button.disabled = isBusy; },
  };

  // ───────────────────────── developer panel ─────────────────────────
  const devPanel = {
    update({ request, response, elapsedMs }) {
      const safeRequest = { ...request, image_data: request.image_data ? '[base64 image omitted]' : null };
      el.dev.req.textContent = JSON.stringify(safeRequest, null, 2);
      el.dev.res.textContent = JSON.stringify(response, null, 2);
      el.dev.time.textContent = `${elapsedMs} ms`;
      el.dev.conv.textContent = response.conversation_id || state.conversationId || '—';
      el.dev.tools.textContent = (response.tools || []).join(', ') || '—';

      const items = (response.sources || []).map((s) => {
        const li = document.createElement('li');
        li.textContent = s.type === 'web' ? `web: ${s.title} — ${s.url}` : `pdf: page ${s.page}, score ${s.score}`;
        return li;
      });
      if (!items.length) { const li = document.createElement('li'); li.textContent = 'none'; items.push(li); }
      el.dev.sources.replaceChildren(...items);
    },
    reset() {
      el.dev.conv.textContent = '—';
      el.dev.time.textContent = '—';
      el.dev.tools.textContent = '—';
    },
  };

  // ───────────────────────── features ─────────────────────────
  async function refreshHealth() {
    try {
      const health = await api.health();
      ui.setStatus(health.configured ? '● Connected' : '⚠ Configure API keys', health.configured ? 'ok' : 'bad');
      el.dev.health.textContent = JSON.stringify(health);
    } catch {
      ui.setStatus('● Server offline', 'bad');
      el.dev.health.textContent = 'offline';
    }
  }

  // ---- image ----
  function setImage(file) {
    if (!file) return;
    if (!CONFIG.allowedImageTypes.includes(file.type) || file.size > CONFIG.maxImageBytes) {
      ui.error('Use a PNG, JPEG or WebP image under 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      state.imageData = reader.result;
      el.thumbnail.src = state.imageData;
      el.preview.hidden = false;
    };
    reader.onerror = () => ui.error('Could not read the image file.');
    reader.readAsDataURL(file);
  }

  function clearImage() {
    state.imageData = null;
    el.preview.hidden = true;
    el.imageInput.value = '';
  }

  // ---- camera ----
  async function openCamera() {
    try {
      state.cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      el.video.srcObject = state.cameraStream;
      el.video.hidden = false;
      el.cameraActions.hidden = false;
    } catch (err) {
      ui.error(`Camera unavailable: ${err.message}`);
    }
  }

  function closeCamera() {
    state.cameraStream?.getTracks().forEach((t) => t.stop());
    state.cameraStream = null;
    el.video.srcObject = null;
    el.video.hidden = true;
    el.cameraActions.hidden = true;
  }

  function capturePhoto() {
    const { videoWidth: w, videoHeight: h } = el.video;
    if (!w || !h) return;
    el.canvas.width = w; el.canvas.height = h;
    el.canvas.getContext('2d').drawImage(el.video, 0, 0);
    el.canvas.toBlob((blob) => blob && setImage(new File([blob], 'camera.jpg', { type: 'image/jpeg' })), 'image/jpeg', 0.85);
    closeCamera();
  }

  // ---- voice input ----
  async function toggleRecording() {
    if (state.recorder?.state === 'recording') { state.recorder.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        el.mic.classList.remove('rec');
        el.mic.textContent = '🎤 Voice';
        ui.busy(el.mic, true);
        try {
          const { text } = await api.transcribe(new Blob(chunks, { type: recorder.mimeType }));
          el.input.value = text;
          el.input.focus();
        } catch (err) {
          ui.error(`Transcription failed: ${err.message}`);
        } finally {
          ui.busy(el.mic, false);
        }
      };
      recorder.start();
      state.recorder = recorder;
      el.mic.classList.add('rec');
      el.mic.textContent = '⏹ Stop recording';
    } catch (err) {
      ui.error(`Microphone unavailable: ${err.message}`);
    }
  }

  // ---- read answer aloud ----
  async function readAnswer() {
    if (!state.lastAnswer) { ui.error('Ask a question first.'); return; }
    ui.busy(el.listen, true);
    try {
      const url = URL.createObjectURL(await api.speak(state.lastAnswer));
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch (err) {
      if ('speechSynthesis' in window) {            // graceful fallback to the browser voice
        speechSynthesis.cancel();
        speechSynthesis.speak(new SpeechSynthesisUtterance(state.lastAnswer));
      } else {
        ui.error(`Speech unavailable: ${err.message}`);
      }
    } finally {
      ui.busy(el.listen, false);
    }
  }

  // ---- chat ----
  async function submitMessage(event) {
    event.preventDefault();
    const message = el.input.value.trim();
    if (!message || el.send.disabled) return;

    const image = state.imageData;
    const payload = { message, history: state.history.slice(-CONFIG.historyLimit), image_data: image };

    ui.bubble(message, 'user', { image });
    el.input.value = '';
    clearImage();
    ui.busy(el.send, true);
    const pending = ui.bubble('Thinking…', 'bot typing');

    state.chatAbort = new AbortController();
    const startedAt = performance.now();
    try {
      const data = await api.chat(payload, state.chatAbort.signal);
      ui.fill(pending, data.answer, { sources: data.sources });
      state.lastAnswer = data.answer;
      state.history.push({ role: 'user', content: message }, { role: 'assistant', content: data.answer });
      state.history = state.history.slice(-CONFIG.historyLimit);
      state.conversationId = data.conversation_id;
      localStorage.setItem(CONFIG.storageKey, state.conversationId);
      devPanel.update({ request: payload, response: data, elapsedMs: Math.round(performance.now() - startedAt) });
    } catch (err) {
      pending.remove();
      if (err.name !== 'AbortError') {
        ui.error(err.message);
        devPanel.update({ request: payload, response: { error: err.message, status: err.status }, elapsedMs: Math.round(performance.now() - startedAt) });
      }
    } finally {
      state.chatAbort = null;
      ui.busy(el.send, false);
      ui.scrollToEnd();
    }
  }

  function newConversation() {
    state.chatAbort?.abort();
    state.history = [];
    state.lastAnswer = '';
    state.conversationId = '';
    localStorage.removeItem(CONFIG.storageKey);
    el.messages.replaceChildren();
    ui.bubble('New conversation started.');
    devPanel.reset();
  }

  // ───────────────────────── wiring ─────────────────────────
  el.form.addEventListener('submit', submitMessage);
  el.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); el.form.requestSubmit(); }
  });
  el.imageInput.addEventListener('change', (e) => setImage(e.target.files[0]));
  el.removeImage.addEventListener('click', clearImage);
  el.camera.addEventListener('click', openCamera);
  el.snap.addEventListener('click', capturePhoto);
  el.closeCamera.addEventListener('click', closeCamera);
  el.mic.addEventListener('click', toggleRecording);
  el.listen.addEventListener('click', readAnswer);
  el.dev.reset.addEventListener('click', newConversation);
  window.addEventListener('beforeunload', closeCamera);

  refreshHealth();
})();
