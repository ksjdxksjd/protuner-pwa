/* ProTuner application logic */

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const App = {
  settings: loadSettings(),
  audio: new AudioEngine(),
  activeString: 0,
  lockedString: null,
  pitch: null,
  lastCents: 0,
  lastNoteMidi: null,
  lastRecord: 0,
  strobePhase: 0,
  metronomeBpm: 120,
  metronomeBeats: 4,
  metronomeRunning: false,

  init() {
    this.buildMeterScale();
    this.bindTabs();
    this.bindControls();
    this.renderTunings();
    this.renderHistory();
    this.syncSettingsUI();
    this.updateTunerHeader();

    this.audio.onPitch = (r) => this.onPitch(r);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    let deferred = null;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault(); deferred = e;
    });
  },

  /* ---------- persistence ---------- */
  save() { localStorage.setItem('protuner-settings', JSON.stringify(this.settings)); },

  get tuning() {
    const all = [...BUILTIN_TUNINGS, ...this.settings.customTunings];
    return all.find(t => t.id === this.settings.tuningId) || BUILTIN_TUNINGS[0];
  },
  get targetNotes() { return this.tuning.strings; },
  get currentTarget() { return this.targetNotes[clamp(this.activeString, 0, this.targetNotes.length - 1)]; },

  targetFreq(midi) {
    const base = noteFreq(midi, this.settings.calibration);
    const off = TEMPERAMENTS[this.settings.temperament].offset(((midi % 12) + 12) % 12);
    return base * Math.pow(2, off / 1200);
  },

  /* ---------- navigation ---------- */
  bindTabs() {
    document.querySelectorAll('.tab').forEach(btn => {
      btn.addEventListener('click', () => this.showView(btn.dataset.view));
    });
    $('btn-settings-top').addEventListener('click', () => this.showView('settings'));
  },
  showView(name) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    $('view-' + name).classList.add('active');
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === name));
    if (name === 'tunings') this.renderTunings();
    if (name === 'history') this.renderHistory();
  },

  /* ---------- meter scale ---------- */
  buildMeterScale() {
    const scale = $('meter-scale');
    for (let i = -10; i <= 10; i++) {
      const tick = document.createElement('div');
      tick.className = 'tick ' + (i === 0 ? 'mid' : (i % 5 === 0 ? 'major' : ''));
      tick.style.left = (50 + i * 4.5) + '%';
      tick.style.height = (i === 0 ? 24 : (i % 5 === 0 ? 16 : 9)) + 'px';
      scale.appendChild(tick);
    }
  },

  /* ---------- controls ---------- */
  bindControls() {
    $('btn-listen').addEventListener('click', () => this.toggleListen());
    $('btn-reference').addEventListener('click', () => this.audio.playTone(this.targetFreq(this.currentTarget), 1.5));
    $('btn-record').addEventListener('click', () => this.record());
    $('btn-add-tuning').addEventListener('click', () => this.openTuningEditor());
    $('btn-clear-history').addEventListener('click', () => {
      if (confirm('Очистить всю историю?')) { this.settings.history = []; this.save(); this.renderHistory(); }
    });

    // calibration
    const cal = $('cal-slider');
    cal.addEventListener('input', () => {
      this.settings.calibration = parseFloat(cal.value);
      $('cal-value').textContent = cal.value + ' Гц';
      this.updateChipActive('cal-presets', cal.value);
      this.save(); this.updateTunerHeader();
    });
    $('cal-presets').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip'); if (!chip) return;
      this.settings.calibration = parseFloat(chip.dataset.cal);
      cal.value = this.settings.calibration;
      $('cal-value').textContent = this.settings.calibration.toFixed(1) + ' Гц';
      this.updateChipActive('cal-presets', this.settings.calibration.toFixed(0));
      this.save(); this.updateTunerHeader();
    });
    $('btn-autocal').addEventListener('click', () => {
      if (!this.pitch || this.pitch.frequency <= 0) return this.setStatus('Сначала поймайте ноту');
      const midi = Math.round(midiFromFreq(this.pitch.frequency, 440));
      const base = noteFreq(midi, 440) * Math.pow(2, TEMPERAMENTS[this.settings.temperament].offset(((midi % 12) + 12) % 12) / 1200);
      const newCal = 440 * (this.pitch.frequency / base);
      if (newCal < 420 || newCal > 460) return this.setStatus('Значение вне диапазона калибровки');
      this.settings.calibration = newCal;
      cal.value = newCal; $('cal-value').textContent = newCal.toFixed(1) + ' Гц';
      this.save(); this.updateTunerHeader();
      this.setStatus('Калибровка: ' + newCal.toFixed(1) + ' Гц', true);
    });

    // temperament
    const sel = $('temperament-select');
    Object.keys(TEMPERAMENTS).forEach(k => {
      const o = document.createElement('option'); o.value = k; o.textContent = TEMPERAMENTS[k].title; sel.appendChild(o);
    });
    sel.addEventListener('change', () => {
      this.settings.temperament = sel.value;
      $('temperament-desc').textContent = TEMPERAMENTS[sel.value].desc;
      this.save(); this.updateTunerHeader();
    });
    $('btn-compare').addEventListener('click', () => this.openCompare());

    // spelling
    $('spelling-seg').addEventListener('click', (e) => {
      const b = e.target.closest('.seg'); if (!b) return;
      this.settings.spelling = b.dataset.sp;
      document.querySelectorAll('#spelling-seg .seg').forEach(x => x.classList.toggle('active', x === b));
      this.save(); this.renderStrings(); this.renderTunings(); this.updateTunerHeader();
    });

    // switches
    this.bindSwitch('sw-autodetect', 'autoDetect');
    this.bindSwitch('sw-reftone', 'referenceTone');
    this.bindSwitch('sw-strobe', 'strobe');
    const sens = $('sens-slider');
    sens.addEventListener('input', () => {
      this.settings.sensitivity = parseFloat(sens.value);
      $('sens-value').textContent = Math.round(this.settings.sensitivity * 100) + '%';
      this.save();
    });
    $('btn-metronome').addEventListener('click', () => this.openMetronome());

    // modal backdrop
    $('modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modal-backdrop') this.closeModal();
    });
  },

  bindSwitch(id, key) {
    $(id).addEventListener('change', (e) => { this.settings[key] = e.target.checked; this.save(); });
  },
  updateChipActive(container, value) {
    document.querySelectorAll('#' + container + ' .chip').forEach(c => c.classList.toggle('active', parseFloat(c.dataset.cal) === parseFloat(value)));
  },

  syncSettingsUI() {
    const s = this.settings;
    $('cal-slider').value = s.calibration;
    $('cal-value').textContent = s.calibration.toFixed(1) + ' Гц';
    this.updateChipActive('cal-presets', s.calibration.toFixed(0));
    $('temperament-select').value = s.temperament;
    $('temperament-desc').textContent = TEMPERAMENTS[s.temperament].desc;
    $('sw-autodetect').checked = s.autoDetect;
    $('sw-reftone').checked = s.referenceTone;
    $('sw-strobe').checked = s.strobe;
    $('sens-slider').value = s.sensitivity;
    $('sens-value').textContent = Math.round(s.sensitivity * 100) + '%';
    document.querySelectorAll('#spelling-seg .seg').forEach(x => x.classList.toggle('active', x.dataset.sp === s.spelling));
  },

  /* ---------- listening ---------- */
  async toggleListen() {
    const btn = $('btn-listen');
    if (this.audio.running) {
      this.audio.stop();
      btn.classList.remove('listening');
      btn.querySelector('span').textContent = 'Начать';
      this.setStatus('Настройка остановлена');
      this.clearPitch();
    } else {
      this.setStatus('Подключение к микрофону…');
      const ok = await this.audio.start();
      if (ok) {
        btn.classList.add('listening');
        btn.querySelector('span').textContent = 'Стоп';
        this.setStatus('Слушаю…');
      } else {
        this.setStatus(this.audio.error || 'Ошибка микрофона');
      }
    }
  },

  onPitch(r) {
    if (!r || r.clarity < (0.35 - this.settings.sensitivity * 0.3)) {
      this.pitch = null; this.lastCents = 0;
      $('note-name').textContent = '—';
      $('note-name').classList.remove('in-tune');
      $('note-cents').textContent = '';
      $('ro-freq').textContent = '—'; $('ro-cents').textContent = '—'; $('ro-clarity').textContent = '—';
      $('meter-needle').style.left = '50%';
      this.setStatus(this.audio.running ? 'Слушаю… (чистый звук)' : 'Нажмите «Начать»');
      return;
    }
    this.pitch = r;
    const freq = r.frequency;
    const midiFloat = midiFromFreq(freq, this.settings.calibration);
    const nearest = Math.round(midiFloat);
    const pc = ((nearest % 12) + 12) % 12;
    const temperedMidi = nearest + TEMPERAMENTS[this.settings.temperament].offset(pc) / 100;
    const target = noteFreq(temperedMidi, this.settings.calibration);
    const cents = centsBetween(freq, target);
    this.lastCents = cents;

    $('note-name').textContent = noteName(nearest, this.settings.spelling);
    const ok = Math.abs(cents) < 5;
    $('note-name').classList.toggle('in-tune', ok);
    const centsEl = $('note-cents');
    centsEl.textContent = (cents >= 0 ? '+' : '') + cents.toFixed(1) + ' центов';
    centsEl.className = 'note-cents ' + (ok ? 'ok' : 'off');

    $('ro-freq').textContent = freq.toFixed(1) + ' Гц';
    $('ro-cents').textContent = (cents >= 0 ? '+' : '') + cents.toFixed(1) + ' ц';
    $('ro-clarity').textContent = Math.round(r.clarity * 100) + '%';

    const norm = clamp(cents / 50, -1, 1);
    const pos = 50 + norm * 45;
    const needle = $('meter-needle');
    if (this.settings.strobe) {
      this.strobePhase = (this.strobePhase + norm * 0.35 + 1) % 2;
      needle.style.transition = 'none';
      needle.style.left = (50 + Math.sin(this.strobePhase * Math.PI) * 45) + '%';
    } else {
      needle.style.left = pos + '%';
    }

    this.setStatus(ok ? 'В строй!' : (cents > 0 ? 'Слишком высоко — ослабьте' : 'Слишком низко — подтяните'), ok);

    // string selection
    if (this.lockedString !== null) {
      this.activeString = this.lockedString;
    } else if (this.settings.autoDetect) {
      let best = 0, bestD = Infinity;
      this.targetNotes.forEach((m, i) => {
        const d = Math.abs(centsBetween(freq, this.targetFreq(m)));
        if (d < bestD) { bestD = d; best = i; }
      });
      if (bestD < 150) this.activeString = best;
    }
    this.updateStringSelection();
    this.updateTargetLabel();

    // auto-record stable in-tune notes
    if (ok && Date.now() - this.lastRecord > 700 && this.lastNoteMidi !== nearest) {
      this.lastNoteMidi = nearest; this.lastRecord = Date.now(); this.record();
    } else if (Math.abs(cents) > 8) this.lastNoteMidi = null;
  },

  clearPitch() {
    this.pitch = null;
    $('note-name').textContent = '—'; $('note-name').classList.remove('in-tune');
    $('note-cents').textContent = '';
    $('ro-freq').textContent = '—'; $('ro-cents').textContent = '—'; $('ro-clarity').textContent = '—';
    $('meter-needle').style.left = '50%';
  },

  setStatus(text, ok = false) {
    const el = $('status'); el.textContent = text; el.classList.toggle('ok', ok);
  },

  /* ---------- strings ---------- */
  renderStrings() {
    const strip = $('string-strip'); strip.innerHTML = '';
    this.targetNotes.forEach((m, i) => {
      const b = document.createElement('button');
      b.className = 'string-btn' + (i === this.activeString ? ' active' : '');
      b.innerHTML = `${noteName(m, this.settings.spelling)}<small>${i + 1}</small>`;
      b.addEventListener('click', () => {
        this.activeString = i; this.lockedString = i;
        this.updateStringSelection(); this.updateTargetLabel();
        if (this.settings.referenceTone) this.audio.playTone(this.targetFreq(m), 1.0);
      });
      strip.appendChild(b);
    });
  },
  updateStringSelection() {
    document.querySelectorAll('#string-strip .string-btn').forEach((b, i) => b.classList.toggle('active', i === this.activeString));
  },
  updateTunerHeader() {
    $('tuner-tuning-name').textContent = this.tuning.name;
    this.renderStrings(); this.updateTargetLabel();
  },
  updateTargetLabel() {
    const m = this.currentTarget;
    $('note-target').textContent = `Цель: ${noteName(m, this.settings.spelling)} · ${this.targetFreq(m).toFixed(1)} Гц`;
  },

  /* ---------- tunings list ---------- */
  renderTunings() {
    const render = (list, container, custom) => {
      container.innerHTML = '';
      if (!list.length && custom) { container.innerHTML = '<p class="empty">Пока нет своих строек</p>'; return; }
      list.forEach(t => {
        const card = document.createElement('div');
        card.className = 'card' + (t.id === this.settings.tuningId ? ' selected' : '');
        const sub = t.strings.map(m => noteName(m, this.settings.spelling)).join(' · ');
        card.innerHTML = `<div class="card-body"><div class="card-title">${esc(t.name)}</div><div class="card-sub">${esc(sub)}</div></div>`;
        if (t.id === this.settings.tuningId) {
          const c = document.createElement('span'); c.className = 'card-check'; c.textContent = '✓'; card.appendChild(c);
        } else {
          const actions = document.createElement('div'); actions.className = 'card-actions';
          if (custom) {
            const ed = document.createElement('button'); ed.className = 'mini-btn'; ed.textContent = '✎';
            ed.addEventListener('click', (e) => { e.stopPropagation(); this.openTuningEditor(t); });
            const del = document.createElement('button'); del.className = 'mini-btn danger'; del.textContent = '✕';
            del.addEventListener('click', (e) => { e.stopPropagation(); if (confirm('Удалить стройку?')) { this.settings.customTunings = this.settings.customTunings.filter(x => x.id !== t.id); if (this.settings.tuningId === t.id) this.settings.tuningId = 'builtin-0'; this.save(); this.renderTunings(); this.updateTunerHeader(); } });
            actions.appendChild(ed); actions.appendChild(del); card.appendChild(actions);
          }
        }
        card.addEventListener('click', () => {
          this.settings.tuningId = t.id; this.save();
          this.activeString = 0; this.lockedString = null;
          this.renderTunings(); this.updateTunerHeader();
        });
        container.appendChild(card);
      });
    };
    render(BUILTIN_TUNINGS, $('builtin-list'), false);
    render(this.settings.customTunings, $('custom-list'), true);
  },

  openTuningEditor(existing) {
    const notes = existing ? [...existing.strings] : [40, 45, 50, 55, 59, 64];
    let name = existing ? existing.name : '';
    this.showModal(`
      <h2>${existing ? 'Редактировать стройку' : 'Новая стройка'}</h2>
      <div class="field"><label>Название</label><input type="text" id="te-name" value="${esc(name)}" placeholder="Например, Drop D"></div>
      <label>Струны (от низкой к высокой)</label>
      <div class="note-picker" id="te-notes"></div>
      <div class="modal-actions">
        <button class="btn" id="te-cancel">Отмена</button>
        <button class="btn primary" id="te-save">Сохранить</button>
      </div>
    `);
    const renderNotes = () => {
      const c = $('te-notes'); c.innerHTML = '';
      notes.forEach((m, i) => {
        const b = document.createElement('button');
        b.textContent = `${i + 1}: ${noteName(m, this.settings.spelling)}`;
        b.onclick = () => this.openNotePicker(notes, i, renderNotes);
        c.appendChild(b);
      });
      const add = document.createElement('button');
      add.textContent = '+'; add.style.color = 'var(--accent)';
      add.onclick = () => { notes.push(Math.min((notes[notes.length - 1] || 40) + 5, 84)); renderNotes(); };
      c.appendChild(add);
    };
    renderNotes();
    $('te-cancel').onclick = () => this.closeModal();
    $('te-save').onclick = () => {
      name = $('te-name').value.trim();
      if (!name || !notes.length) return alert('Введите название и хотя бы одну струну');
      if (existing) {
        const t = this.settings.customTunings.find(x => x.id === existing.id);
        if (t) { t.name = name; t.strings = [...notes].sort((a, b) => a - b); }
      } else {
        const id = 'custom-' + Date.now();
        this.settings.customTunings.push({ id, name, strings: [...notes].sort((a, b) => a - b), isCustom: true });
        this.settings.tuningId = id;
        this.activeString = 0; this.lockedString = null;
      }
      this.save(); this.closeModal(); this.renderTunings(); this.updateTunerHeader();
    };
  },

  openNotePicker(notes, index, onDone) {
    const c = $('te-notes');
    const prev = c.innerHTML;
    c.innerHTML = '<div style="width:100%;display:flex;flex-wrap:wrap;gap:6px;max-height:260px;overflow-y:auto">' +
      Array.from({ length: 61 }, (_, k) => k + 24).map(m => `<button data-m="${m}" class="${m === notes[index] ? 'sel' : ''}">${noteName(m, this.settings.spelling)}</button>`).join('') +
      '</div>';
    c.querySelectorAll('button').forEach(b => b.onclick = () => {
      notes[index] = parseInt(b.dataset.m, 10); onDone();
    });
  },

  /* ---------- history ---------- */
  record() {
    if (!this.pitch || this.pitch.frequency <= 0) return;
    this.settings.history.unshift({
      date: Date.now(),
      note: noteName(Math.round(midiFromFreq(this.pitch.frequency, this.settings.calibration)), this.settings.spelling),
      cents: this.lastCents,
      frequency: this.pitch.frequency,
      tuningName: this.tuning.name,
      stringIndex: this.activeString
    });
    if (this.settings.history.length > 500) this.settings.history.length = 500;
    this.save(); this.renderHistory();
  },
  renderHistory() {
    const c = $('history-list'); c.innerHTML = '';
    if (!this.settings.history.length) {
      c.innerHTML = '<p class="empty">История пуста.<br>Настройте струны — записи появятся здесь.</p>'; return;
    }
    this.settings.history.forEach(r => {
      const d = document.createElement('div');
      d.className = 'card';
      const ok = Math.abs(r.cents) < 5;
      d.innerHTML = `<div class="card-body history-item">
        <div><div class="card-title">${esc(r.note)}</div><div class="card-sub">${esc(r.tuningName)} · струна ${r.stringIndex + 1}</div></div>
        <div class="val"><strong style="color:${ok ? 'var(--green)' : 'var(--orange)'}">${r.cents >= 0 ? '+' : ''}${r.cents.toFixed(1)} ц</strong><small>${r.frequency.toFixed(1)} Гц</small></div>
      </div>`;
      c.appendChild(d);
    });
  },

  /* ---------- modals ---------- */
  showModal(html) { $('modal-content').innerHTML = html; $('modal-backdrop').classList.add('open'); },
  closeModal() { $('modal-backdrop').classList.remove('open'); this.audio.stopMetronome(); this.metronomeRunning = false; },

  openCompare() {
    let rows = '';
    Object.keys(TEMPERAMENTS).forEach(k => {
      let max = 0;
      for (let pc = 0; pc < 12; pc++) max = Math.max(max, Math.abs(TEMPERAMENTS[k].offset(pc)));
      rows += `<div class="temp-row"><span>${TEMPERAMENTS[k].title}</span><span class="mono">макс ${max.toFixed(0)} ц</span></div>`;
    });
    this.showModal(`<h2>Сравнение темпераций</h2>${rows}<p class="hint">Отклонения от равномерного строя показаны относительно ноты C.</p><div class="modal-actions"><button class="btn primary" id="cmp-close">Готово</button></div>`);
    $('cmp-close').onclick = () => this.closeModal();
  },

  openMetronome() {
    this.showModal(`
      <h2>Метроном</h2>
      <div class="beat-dots" id="met-dots"></div>
      <div class="field"><label>Темп: <span id="met-bpm" class="mono">${this.metronomeBpm} BPM</span></label><input type="range" id="met-slider" min="40" max="240" value="${this.metronomeBpm}" style="width:100%;accent-color:var(--accent)"></div>
      <div class="field"><label>Долей в такте</label><div class="segmented" id="met-beats">${[2,3,4,6,8].map(b => `<button class="seg ${b === this.metronomeBeats ? 'active' : ''}" data-b="${b}">${b}</button>`).join('')}</div></div>
      <div class="modal-actions"><button class="btn primary" id="met-toggle">Пуск</button><button class="btn" id="met-close">Закрыть</button></div>
    `);
    const renderDots = (active) => {
      $('met-dots').innerHTML = Array.from({ length: this.metronomeBeats }, (_, i) => `<div class="beat-dot ${i === active ? 'on' : ''}"></div>`).join('');
    };
    renderDots(-1);
    $('met-slider').oninput = (e) => {
      this.metronomeBpm = parseInt(e.target.value, 10);
      $('met-bpm').textContent = this.metronomeBpm + ' BPM';
      if (this.metronomeRunning) this.audio.setMetronomeBpm(this.metronomeBpm, this.metronomeBeats, renderDots);
    };
    $('met-beats').onclick = (e) => {
      const b = e.target.closest('.seg'); if (!b) return;
      this.metronomeBeats = parseInt(b.dataset.b, 10);
      $('met-beats').querySelectorAll('.seg').forEach(x => x.classList.toggle('active', x === b));
      renderDots(-1);
      if (this.metronomeRunning) this.audio.setMetronomeBpm(this.metronomeBpm, this.metronomeBeats, renderDots);
    };
    $('met-toggle').onclick = (e) => {
      if (this.metronomeRunning) {
        this.audio.stopMetronome(); this.metronomeRunning = false;
        e.target.textContent = 'Пуск'; renderDots(-1);
      } else {
        if (!this.audio.ctx) this.audio.ctx = new (window.AudioContext || window.webkitAudioContext)();
        if (this.audio.ctx.state === 'suspended') this.audio.ctx.resume();
        this.audio.startMetronome(this.metronomeBpm, this.metronomeBeats, renderDots);
        this.metronomeRunning = true; e.target.textContent = 'Стоп';
      }
    };
    $('met-close').onclick = () => this.closeModal();
  }
};

function loadSettings() {
  try {
    const parsed = JSON.parse(localStorage.getItem('protuner-settings'));
    if (parsed && typeof parsed === 'object') return { ...DEFAULT_SETTINGS, ...parsed };
  } catch (e) {}
  return { ...DEFAULT_SETTINGS, customTunings: [], history: [] };
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

document.addEventListener('DOMContentLoaded', () => App.init());
