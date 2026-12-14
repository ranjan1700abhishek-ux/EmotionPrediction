(() => {
  // Same order as the backend's emotion_labels
  const EMOTIONS = {
    sadness:  { emoji: '😢', color: '#6fa0ff', blurb: 'A low, heavy tone: loss, missing someone, or disappointment.' },
    joy:      { emoji: '😊', color: '#ffc83d', blurb: 'Bright and upbeat: happiness, relief, or good news.' },
    love:     { emoji: '❤️', color: '#ff6b9d', blurb: 'Warm and tender: affection, care, or deep fondness.' },
    anger:    { emoji: '😡', color: '#ff5a4f', blurb: 'Sharp and heated: frustration, resentment, or outrage.' },
    fear:     { emoji: '😨', color: '#a47bff', blurb: 'Tense and uneasy: worry, dread, or feeling threatened.' },
    surprise: { emoji: '😲', color: '#2fd9c4', blurb: 'Sudden and unexpected: shock, amazement, or disbelief.' },
  };
  const CIRC = 2 * Math.PI * 52;

  const $ = (id) => document.getElementById(id);
  const input = $('input'), go = $('go'), clearBtn = $('clear'), countEl = $('count');
  const errorEl = $('error'), statusEl = $('status');
  const stage = $('stage'), emptyEl = $('empty'), resultEl = $('result');
  const history = [];

  /* ---------- server status (retries while a cold start finishes) ---------- */
  async function checkHealth() {
    try {
      const res = await fetch('/health');
      const data = await res.json();
      if (data.model_loaded) return setStatus('ok', 'Model ready');
      setStatus('wait', 'Loading the model');
    } catch {
      setStatus('wait', 'Waking up the server');
    }
    setTimeout(checkHealth, 3500);
  }
  function setStatus(state, text) {
    statusEl.dataset.state = state;
    statusEl.querySelector('span').textContent = text;
  }

  /* ---------- input handling ---------- */
  function autosize() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 320) + 'px';
  }
  function onInput() {
    countEl.textContent = input.value.length;
    clearBtn.hidden = !input.value;
    autosize();
    hideError();
  }
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') analyze();
  });
  clearBtn.addEventListener('click', () => { input.value = ''; onInput(); input.focus(); });
  $('samples').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-t]');
    if (!btn) return;
    input.value = btn.dataset.t;
    onInput();
    analyze();
  });
  go.addEventListener('click', analyze);

  /* spotlight follows the cursor on the result panel */
  stage.addEventListener('pointermove', (e) => {
    const r = stage.getBoundingClientRect();
    stage.style.setProperty('--mx', e.clientX - r.left + 'px');
    stage.style.setProperty('--my', e.clientY - r.top + 'px');
  });

  /* ---------- errors ---------- */
  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
    errorEl.classList.remove('shake');
    void errorEl.offsetWidth; // restart animation
    errorEl.classList.add('shake');
  }
  function hideError() { errorEl.hidden = true; }

  /* ---------- analyze ---------- */
  async function analyze() {
    const text = input.value.trim();
    if (!text) { showError('Write a sentence first, then press Detect emotion.'); input.focus(); return; }
    if (go.disabled) return;

    hideError();
    go.disabled = true;
    go.classList.add('loading');

    try {
      const res = await fetch('/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (res.status === 503) throw new Error('The model is still loading. Wait a few seconds and try again.');
      if (res.status === 422) throw new Error('That text could not be read. Use between 1 and 2000 characters.');
      if (!res.ok) throw new Error('The server returned an error (' + res.status + '). Try again.');
      const data = await res.json();
      render(data);
      addHistory(text, data.predicted_emotion);
    } catch (err) {
      const offline = err instanceof TypeError;
      showError(offline ? 'Cannot reach the server. Check your connection and try again.' : err.message);
    } finally {
      go.disabled = false;
      go.classList.remove('loading');
    }
  }

  /* ---------- render result (the one orchestrated moment) ---------- */
  function render(data) {
    const key = data.predicted_emotion;
    const meta = EMOTIONS[key] || { emoji: '🤔', color: '#8b93ff', blurb: '' };

    // 1. the whole page shifts to the emotion's colour
    document.documentElement.style.setProperty('--accent', meta.color);

    // 2. swap empty state for result and restart the reveal
    emptyEl.hidden = true;
    resultEl.hidden = false;
    resultEl.classList.remove('reveal');
    void resultEl.offsetWidth;
    resultEl.classList.add('reveal');

    $('emoji').textContent = meta.emoji;
    $('emotion').textContent = key;
    $('blurb').textContent = meta.blurb;

    // 3. confidence ring + counter
    const ring = $('ring');
    ring.style.transition = 'none';
    ring.style.strokeDashoffset = CIRC;
    void ring.getBoundingClientRect();
    ring.style.transition = '';
    requestAnimationFrame(() => { ring.style.strokeDashoffset = CIRC * (1 - data.confidence); });
    countUp($('pct'), data.confidence * 100);

    // 4. probability bars, highest first
    const rows = Object.entries(data.all_probabilities).sort((a, b) => b[1] - a[1]);
    const bars = $('bars');
    bars.innerHTML = '';
    rows.forEach(([name, p], i) => {
      const c = (EMOTIONS[name] || {}).color || '#888';
      const li = document.createElement('li');
      li.className = 'bar' + (i === 0 ? ' top' : '');
      li.innerHTML =
        '<span class="bar-name">' + ((EMOTIONS[name] || {}).emoji || '') + ' ' + name + '</span>' +
        '<span class="track"><span class="fill" style="--c:' + c + ';--d:' + (0.25 + i * 0.08) + 's"></span></span>' +
        '<span class="bar-val">' + (p * 100).toFixed(1) + '%</span>';
      bars.appendChild(li);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        li.querySelector('.fill').style.width = Math.max(p * 100, 1.5) + '%';
      }));
    });

    // on small screens, bring the result into view
    if (window.matchMedia('(max-width: 880px)').matches) {
      stage.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function countUp(el, target) {
    const start = performance.now(), dur = 1100;
    (function tick(now) {
      const t = Math.min((now - start) / dur, 1);
      const eased = 1 - Math.pow(1 - t, 4);
      el.textContent = Math.round(target * eased);
      if (t < 1) requestAnimationFrame(tick);
    })(start);
  }

  /* ---------- history ---------- */
  function addHistory(text, emotion) {
    history.unshift({ text, emotion });
    if (history.length > 5) history.pop();
    const list = $('historyList');
    list.innerHTML = '';
    history.forEach((h, i) => {
      const li = document.createElement('li');
      if (i === 0) li.className = 'enter';
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = '<span>' + EMOTIONS[h.emotion].emoji + '</span><span class="h-text"></span><span class="h-tag">' + h.emotion + '</span>';
      b.querySelector('.h-text').textContent = h.text; // textContent keeps user input safe
      b.addEventListener('click', () => { input.value = h.text; onInput(); analyze(); });
      li.appendChild(b);
      list.appendChild(li);
    });
    $('history').hidden = false;
  }

  onInput();
  checkHealth();
})();
