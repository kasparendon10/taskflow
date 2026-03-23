'use strict';
 
/* ============================================================
   TASKFLOW FOCUS — script.js  v2.1
   + Voz motivacional corregida
   + Sincronización Google Sheets
   + Cola offline
   + PWA
   ============================================================ */
 
// ============================================================
//  VOZ MOTIVACIONAL
// ============================================================
const VOICE = {
    spoken: new Set(),
 
    say(text) {
        if (!window.speechSynthesis) return;
        window.speechSynthesis.cancel();
 
        const speak = () => {
            const utt   = new SpeechSynthesisUtterance(text);
            utt.lang    = 'es-ES';
            utt.rate    = 0.95;
            utt.pitch   = 1.1;
            utt.volume  = 1;
            const voices = window.speechSynthesis.getVoices();
            const es     = voices.find(v => v.lang.startsWith('es'));
            if (es) utt.voice = es;
            window.speechSynthesis.speak(utt);
        };
 
        // Las voces pueden no estar listas aún — esperamos si es necesario
        if (window.speechSynthesis.getVoices().length > 0) {
            speak();
        } else {
            window.speechSynthesis.addEventListener('voiceschanged', speak, { once: true });
        }
    },
 
    check(pct) {
        if (pct > 0 && pct < 2 && !this.spoken.has(0)) {
            this.spoken.add(0);
            this.say('¡Iniciamos! ¡Vamos con toda!');
        }
        if (pct >= 50 && pct < 55 && !this.spoken.has(50)) {
            this.spoken.add(50);
            this.say('¡Vamos, tú puedes! ¡Solo falta la mitad! ¡No toques la campana!');
        }
        if (pct >= 100 && !this.spoken.has(100)) {
            this.spoken.add(100);
            this.say('¡Muy bien! ¡Lo lograste por hoy! Te veo mañana. ¡Nunca toques la campana!');
        }
    },
 
    reset() {
        this.spoken.clear();
        if (window.speechSynthesis) window.speechSynthesis.cancel();
    }
};
 
// ============================================================
//  ESTADO GLOBAL
// ============================================================
const STATE = {
    timer: { interval: null, startTime: 0, elapsedMs: 0, isRunning: false },
    tasks:    [],
    sessions: [],
    sheetsUrl: '',
    isSyncing: false,
    chart: null,
    deferredInstallPrompt: null,
};
 
// ============================================================
//  PERSISTENCIA
// ============================================================
const LS = {
    load() {
        STATE.tasks     = JSON.parse(localStorage.getItem('tf_tasks')    || '[]');
        STATE.sessions  = JSON.parse(localStorage.getItem('tf_sessions') || '[]');
        STATE.sheetsUrl =            localStorage.getItem('tf_sheetsUrl') || '';
        if (STATE.tasks.length === 0) {
            STATE.tasks = [
                { name: 'Estudiar Inglés',   goalMin: 60 },
                { name: 'Ejercicio',          goalMin: 45 },
                { name: 'Trabajo Proyecto X', goalMin: 90 },
            ];
            LS.saveTasks();
        }
    },
    saveTasks()    { localStorage.setItem('tf_tasks',     JSON.stringify(STATE.tasks));    },
    saveSessions() { localStorage.setItem('tf_sessions',  JSON.stringify(STATE.sessions)); },
    saveSheets()   { localStorage.setItem('tf_sheetsUrl', STATE.sheetsUrl);                },
};
 
// ============================================================
//  SELECTORES DOM  (dentro de DOMContentLoaded, ver abajo)
// ============================================================
let elHours, elMinutes, elSeconds, elMs;
let startBtn, pauseBtn, resetBtn, saveBtn;
let taskSelect, taskNotes;
let currentTaskTitle, minutesCompleted, minutesGoal;
let percentageCompleted, progressCircle, streakDays;
let sessionFill, sessionLabel, historyTableBody, sidebarBadge;
 
function initDOMRefs() {
    elHours   = document.getElementById('hours');
    elMinutes = document.getElementById('minutes');
    elSeconds = document.getElementById('seconds');
    elMs      = document.getElementById('milliseconds');
    startBtn  = document.getElementById('startBtn');
    pauseBtn  = document.getElementById('pauseBtn');
    resetBtn  = document.getElementById('resetBtn');
    saveBtn   = document.getElementById('saveBtn');
 
    taskSelect          = document.getElementById('taskSelect');
    taskNotes           = document.getElementById('taskNotes');
    currentTaskTitle    = document.getElementById('currentTaskTitle');
    minutesCompleted    = document.getElementById('minutesCompleted');
    minutesGoal         = document.getElementById('minutesGoal');
    percentageCompleted = document.getElementById('percentageCompleted');
    progressCircle      = document.getElementById('progressCircle');
    streakDays          = document.getElementById('streakDays');
    sessionFill         = document.getElementById('sessionProgressFill');
    sessionLabel        = document.getElementById('sessionProgressLabel');
    historyTableBody    = document.getElementById('historyTableBody');
    sidebarBadge        = document.getElementById('sidebarConnectionBadge');
}
 
const $  = id  => document.getElementById(id);
const $$ = sel => document.querySelectorAll(sel);
 
// ============================================================
//  TOAST
// ============================================================
let toastContainer;
 
function initToast() {
    toastContainer = document.createElement('div');
    toastContainer.className = 'toast-container';
    document.body.appendChild(toastContainer);
}
 
function showToast(msg, type = 'info', duration = 3200) {
    const t = document.createElement('div');
    t.className   = `toast ${type}`;
    t.textContent = msg;
    toastContainer.appendChild(t);
    setTimeout(() => {
        t.style.opacity    = '0';
        t.style.transition = 'opacity 0.3s';
        setTimeout(() => t.remove(), 320);
    }, duration);
}
 
// ============================================================
//  SINCRONIZACIÓN CON GOOGLE SHEETS
// ============================================================
async function syncFromSheets() {
    if (!STATE.sheetsUrl || STATE.isSyncing) return;
    STATE.isSyncing = true;
    updateSyncUI('syncing');
    try {
        const res  = await fetch(`${STATE.sheetsUrl}?action=getAll`, { cache: 'no-store' });
        const json = await res.json();
        if (json.status === 'ok' && Array.isArray(json.data)) {
            mergeSheetsSessions(json.data);
            updateDashboard();
            renderHistoryTable();
            updateSyncUI('ok');
            showToast(`✓ Sincronizado: ${json.data.length} registros`, 'success');
        } else {
            updateSyncUI('error');
        }
    } catch (e) {
        console.warn('syncFromSheets:', e);
        updateSyncUI('error');
        if (navigator.onLine) showToast('Error al sincronizar con Sheets', 'error');
    } finally {
        STATE.isSyncing = false;
    }
}
 
function mergeSheetsSessions(sheetsData) {
    const existing = new Set(
        STATE.sessions.map(s => `${s.date.slice(0,10)}|${s.task}|${s.minutes}`)
    );
    let added = 0;
    sheetsData.forEach(row => {
        const key = `${row.date}|${row.task}|${row.minutes}`;
        if (!existing.has(key)) {
            STATE.sessions.push({
                date:    row.date + 'T12:00:00.000Z',
                task:    row.task,
                minutes: Number(row.minutes),
                notes:   row.notes || '',
                synced:  true,
            });
            added++;
        }
    });
    if (added > 0) LS.saveSessions();
}
 
async function flushOfflineQueue() {
    if (!STATE.sheetsUrl || !navigator.onLine) return;
    const pending = STATE.sessions.filter(s => s.synced === false);
    if (!pending.length) return;
 
    showToast(`↑ Enviando ${pending.length} sesión(es) pendiente(s)…`, 'info', 4000);
    for (const s of pending) {
        try {
            await fetch(STATE.sheetsUrl, {
                method: 'POST', mode: 'no-cors',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tarea: s.task, minutos: s.minutes, nota: s.notes }),
            });
            s.synced = true;
        } catch (_) { /* seguirá en cola */ }
    }
    LS.saveSessions();
    updatePendingBadge();
    showToast('✓ Cola offline sincronizada', 'success');
}
 
function updateSyncUI(state) {
    if (!sidebarBadge) return;
    const map = {
        ok:           { dot: 'dot--green',  label: 'Sincronizado'   },
        syncing:      { dot: 'dot--yellow', label: 'Sincronizando…' },
        error:        { dot: 'dot--orange', label: 'Error Sheets'   },
        offline:      { dot: 'dot--red',    label: 'Sin conexión'   },
        disconnected: { dot: 'dot--red',    label: 'Sin conectar'   },
    };
    const s = map[state] || map.disconnected;
    sidebarBadge.innerHTML = `<span class="dot ${s.dot}"></span><span>${s.label}</span>`;
}
 
function updateConnectionBadge() {
    if (!STATE.sheetsUrl) { updateSyncUI('disconnected'); return; }
    updateSyncUI(navigator.onLine ? 'ok' : 'offline');
}
 
// ============================================================
//  NAVEGACIÓN
// ============================================================
function initNav() {
    const allBtns = [...$$('[data-view]')];
    allBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const id = btn.dataset.view;
            allBtns.forEach(b => {
                b.classList.toggle('nav-item--active',        b.dataset.view===id && b.classList.contains('nav-item'));
                b.classList.toggle('bottom-nav-item--active', b.dataset.view===id && b.classList.contains('bottom-nav-item'));
            });
            $$('.view').forEach(v => v.classList.remove('view--active'));
            $(`view-${id}`).classList.add('view--active');
            if (id === 'history') renderHistoryTable();
        });
    });
}
 
// ============================================================
//  MODALES
// ============================================================
function openModal(id)  { $(id).classList.add('open');    $(id).setAttribute('aria-hidden','false'); }
function closeModal(id) { $(id).classList.remove('open'); $(id).setAttribute('aria-hidden','true');  }
 
function initModals() {
    [$('openTaskModal'), $('openTaskModalMobile')].filter(Boolean)
        .forEach(b => b.addEventListener('click', () => { openModal('taskManagerModal'); renderTaskList(); }));
 
    [$('openSheetsModal'), $('openSheetsModalMobile')].filter(Boolean)
        .forEach(b => b.addEventListener('click', () => { openModal('sheetsModal'); $('sheetsUrlInput').value = STATE.sheetsUrl; }));
 
    $('closeTaskModal').addEventListener('click',   () => closeModal('taskManagerModal'));
    $('closeSheetsModal').addEventListener('click', () => closeModal('sheetsModal'));
 
    $$('.modal-overlay').forEach(o =>
        o.addEventListener('click', e => { if (e.target === o) closeModal(o.id); })
    );
 
    $('saveSheetsUrl').addEventListener('click', async () => {
        const url = $('sheetsUrlInput').value.trim();
        const res = $('sheetsTestResult');
        res.style.display = 'block';
 
        if (!url) {
            res.className = 'test-result error';
            res.textContent = '✗ URL vacía.';
            return;
        }
        if (!url.includes('script.google.com')) {
            res.className = 'test-result error';
            res.textContent = '⚠ URL inválida. Debe incluir script.google.com y terminar en /exec.';
            return;
        }
        STATE.sheetsUrl = url;
        LS.saveSheets();
        res.className   = 'test-result success';
        res.textContent = '✓ URL guardada. Sincronizando…';
        closeModal('sheetsModal');
        showToast('Conectando con Google Sheets…', 'info');
        await syncFromSheets();
        await flushOfflineQueue();
        updateConnectionBadge();
    });
}
 
// ============================================================
//  GESTIÓN DE TAREAS
// ============================================================
function renderTaskList() {
    const ul = $('taskList');
    ul.innerHTML = '';
    if (!STATE.tasks.length) {
        ul.innerHTML = '<li style="color:var(--text-2);font-size:.85rem;text-align:center;padding:1rem">Sin actividades. ¡Agrega una!</li>';
        return;
    }
    STATE.tasks.forEach((task, i) => {
        const li = document.createElement('li');
        li.className = 'task-list-item';
        li.innerHTML = `
            <span class="task-item-name">${escHtml(task.name)}</span>
            <span class="task-item-goal">${task.goalMin} min</span>
            <button class="task-delete-btn" data-index="${i}" aria-label="Eliminar">✕</button>`;
        ul.appendChild(li);
    });
    ul.querySelectorAll('.task-delete-btn').forEach(btn =>
        btn.addEventListener('click', () => {
            STATE.tasks.splice(+btn.dataset.index, 1);
            LS.saveTasks(); renderTaskList(); populateSelect(); updateDashboard();
        })
    );
}
 
function initAddTask() {
    $('addTaskBtn').addEventListener('click', addTask);
    $('newTaskInput').addEventListener('keydown', e => { if (e.key==='Enter') addTask(); });
}
 
function addTask() {
    const nameEl = $('newTaskInput'), goalEl = $('newTaskGoal');
    const name   = nameEl.value.trim();
    const goal   = parseInt(goalEl.value) || 60;
    if (!name) { showToast('Escribe el nombre de la actividad','error'); return; }
    if (STATE.tasks.find(t => t.name.toLowerCase()===name.toLowerCase())) {
        showToast('Ya existe una actividad con ese nombre','error'); return;
    }
    STATE.tasks.push({ name, goalMin: goal });
    LS.saveTasks();
    nameEl.value = ''; goalEl.value = '';
    renderTaskList(); populateSelect(); updateDashboard();
    showToast(`"${name}" agregada`,'success');
}
 
function populateSelect() {
    const prev = taskSelect.value;
    taskSelect.innerHTML = '';
    STATE.tasks.forEach(t => {
        const o = document.createElement('option');
        o.value = t.name; o.textContent = t.name;
        taskSelect.appendChild(o);
    });
    if (prev && STATE.tasks.find(t => t.name===prev)) taskSelect.value = prev;
}
 
// ============================================================
//  CRONÓMETRO
// ============================================================
function formatTime(ms) {
    const tot = Math.floor(ms/1000);
    return { h: Math.floor(tot/3600), m: Math.floor((tot%3600)/60), s: tot%60, cs: Math.floor((ms%1000)/10) };
}
 
function updateTimerDisplay() {
    STATE.timer.elapsedMs = Date.now() - STATE.timer.startTime;
    const { h, m, s, cs } = formatTime(STATE.timer.elapsedMs);
    elHours.textContent   = h .toString().padStart(2,'0');
    elMinutes.textContent = m .toString().padStart(2,'0');
    elSeconds.textContent = s .toString().padStart(2,'0');
    elMs.textContent      = cs.toString().padStart(2,'0');
 
    const task   = STATE.tasks.find(t => t.name===taskSelect.value);
    const goalMs = (task ? task.goalMin : 60) * 60000;
    const pct    = Math.min(100, (STATE.timer.elapsedMs / goalMs) * 100);
 
    // ← VOZ: revisar hitos
    VOICE.check(pct);
 
    sessionFill.style.width = pct + '%';
    const e = formatTime(STATE.timer.elapsedMs);
    sessionLabel.textContent = `${e.h ? e.h+'h ' : ''}${e.m}min ${e.s}s transcurridos`;
}
 
function startTimer() {
    if (STATE.timer.isRunning) return;
    STATE.timer.isRunning = true;
    STATE.timer.startTime = Date.now() - STATE.timer.elapsedMs;
    STATE.timer.interval  = setInterval(updateTimerDisplay, 50);
    startBtn.disabled   = true;
    pauseBtn.disabled   = false;
    resetBtn.disabled   = false;
    saveBtn.disabled    = true;
    taskSelect.disabled = true;
    startBtn.innerHTML  = '<span class="btn-icon">▶</span> Reanudar';
}
 
function pauseTimer() {
    if (!STATE.timer.isRunning) return;
    STATE.timer.isRunning = false;
    clearInterval(STATE.timer.interval);
    startBtn.disabled = false;
    pauseBtn.disabled = true;
    saveBtn.disabled  = STATE.timer.elapsedMs < 60000;
}
 
function resetTimer() {
    clearInterval(STATE.timer.interval);
    Object.assign(STATE.timer, { isRunning: false, elapsedMs: 0 });
    [elHours, elMinutes, elSeconds, elMs].forEach(el => el.textContent = '00');
    sessionFill.style.width   = '0%';
    sessionLabel.textContent  = 'Sesión en curso';
    startBtn.disabled         = false;
    startBtn.innerHTML        = '<span class="btn-icon">▶</span> Empezar';
    pauseBtn.disabled         = true;
    resetBtn.disabled         = true;
    saveBtn.disabled          = true;
    taskSelect.disabled       = false;
    taskNotes.value           = '';
    VOICE.reset();
}
 
function initTimerControls() {
    startBtn.addEventListener('click', startTimer);
    pauseBtn.addEventListener('click', pauseTimer);
    resetBtn.addEventListener('click', resetTimer);
    saveBtn.addEventListener('click',  guardarSesion);
    taskSelect.addEventListener('change', updateDashboard);
}
 
// ============================================================
//  GUARDAR SESIÓN
// ============================================================
async function guardarSesion() {
    if (STATE.timer.elapsedMs < 60000) {
        showToast('La sesión debe durar al menos 1 minuto','error'); return;
    }
    const minutos  = Math.floor(STATE.timer.elapsedMs / 60000);
    const taskName = taskSelect.value;
    const notes    = taskNotes.value.trim();
    const fecha    = new Date().toISOString();
 
    const session = { date: fecha, task: taskName, minutes: minutos, notes, synced: !STATE.sheetsUrl };
    STATE.sessions.push(session);
    LS.saveSessions();
    updateDashboard();
 
    saveBtn.disabled    = true;
    saveBtn.textContent = '⏳ Guardando…';
 
    if (STATE.sheetsUrl) {
        if (!navigator.onLine) {
            showToast('Sin conexión — se enviará a Sheets al reconectar','info',4500);
        } else {
            try {
                await fetch(STATE.sheetsUrl, {
                    method: 'POST', mode: 'no-cors',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ tarea: taskName, minutos, nota: notes }),
                });
                session.synced = true;
                LS.saveSessions();
                showToast(`✓ ${minutos} min de "${taskName}" en Sheets`,'success',4000);
            } catch(err) {
                console.error(err);
                showToast('Guardado local ✓ — reintentará al reconectar','error',4000);
            }
        }
    } else {
        showToast(`✓ ${minutos} min de "${taskName}" guardados localmente`,'success',3500);
    }
 
    resetTimer();
    renderHistoryTable();
    updatePendingBadge();
}
 
// ============================================================
//  DASHBOARD
// ============================================================
function getTodayStr() { return new Date().toISOString().slice(0,10); }
 
function getMinutesToday(taskName) {
    const today = getTodayStr();
    return STATE.sessions
        .filter(s => s.task===taskName && s.date.startsWith(today))
        .reduce((a,s) => a + s.minutes, 0);
}
 
function calcStreak(taskName) {
    const task = STATE.tasks.find(t => t.name===taskName);
    if (!task) return 0;
    let streak = 0, d = new Date();
    for (let i = 0; i < 365; i++) {
        const ds   = d.toISOString().slice(0,10);
        const mins = STATE.sessions
            .filter(s => s.task===taskName && s.date.startsWith(ds))
            .reduce((a,b) => a + b.minutes, 0);
        if (mins >= task.goalMin) streak++;
        else if (i > 0) break;
        d.setDate(d.getDate() - 1);
    }
    return streak;
}
 
function updateDashboard() {
    const taskName = taskSelect.value;
    const task     = STATE.tasks.find(t => t.name===taskName);
    if (!task) return;
 
    const done   = getMinutesToday(taskName);
    const pct    = Math.min(100, Math.round((done / task.goalMin) * 100));
    const streak = calcStreak(taskName);
 
    currentTaskTitle.textContent    = taskName;
    minutesCompleted.textContent    = done;
    minutesGoal.textContent         = task.goalMin;
    percentageCompleted.textContent = pct + '%';
    streakDays.textContent          = streak;
 
    const circ = 2 * Math.PI * 15.9;
    progressCircle.setAttribute('stroke-dasharray', `${(pct/100)*circ} ${circ}`);
    progressCircle.style.stroke = pct >= 100 ? 'var(--green)' : 'var(--accent)';
 
    updateChart(taskName);
    updateTodaySummary();
    updatePendingBadge();
}
 
function updateTodaySummary() {
    const today = getTodayStr(), ul = $('todaySummary');
    const grouped = {};
    STATE.sessions
        .filter(s => s.date.startsWith(today))
        .forEach(s => { grouped[s.task] = (grouped[s.task]||0) + s.minutes; });
    const entries = Object.entries(grouped);
    ul.innerHTML = entries.length
        ? entries.map(([n,m]) => `
            <li class="summary-item">
                <span class="summary-dot"></span>
                <span class="summary-task">${escHtml(n)}</span>
                <span class="summary-mins">${m} min</span>
            </li>`).join('')
        : '<li class="summary-empty">Sin registros hoy</li>';
}
 
function updatePendingBadge() {
    const pending = STATE.sessions.filter(s => s.synced===false).length;
    const el = $('pendingSyncBadge');
    if (!el) return;
    el.textContent   = pending > 0 ? `${pending} pendiente${pending>1?'s':''}` : '';
    el.style.display = pending > 0 ? 'inline-block' : 'none';
}
 
// ============================================================
//  GRÁFICA SEMANAL
// ============================================================
function getWeekData(taskName) {
    const dias = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
    const data = [], labels = [];
    for (let i = 6; i >= 0; i--) {
        const d  = new Date(); d.setDate(d.getDate() - i);
        const ds = d.toISOString().slice(0,10);
        data.push(STATE.sessions
            .filter(s => s.task===taskName && s.date.startsWith(ds))
            .reduce((a,b) => a + b.minutes, 0));
        labels.push(dias[d.getDay()]);
    }
    return { data, labels };
}
 
function updateChart(taskName) {
    const { data, labels } = getWeekData(taskName);
    $('chartTaskLabel').textContent = taskName;
    if (!STATE.chart) {
        Chart.defaults.color       = '#5c6470';
        Chart.defaults.font.family = "'DM Sans', sans-serif";
        STATE.chart = new Chart($('weeklyChart').getContext('2d'), {
            type: 'bar',
            data: { labels, datasets: [{ label: 'Minutos', data,
                backgroundColor:      ctx => (ctx.parsed?.y > 0) ? 'rgba(79,156,249,0.75)' : 'rgba(79,156,249,0.15)',
                hoverBackgroundColor: '#6ab0ff', borderRadius: 5, borderSkipped: false,
            }]},
            options: {
                responsive: true, maintainAspectRatio: false,
                plugins: { legend: { display: false }, tooltip: {
                    backgroundColor: '#1a1d24', titleColor: '#f0f2f5', bodyColor: '#f0f2f5',
                    borderColor: '#252930', borderWidth: 1, displayColors: false,
                    callbacks: { label: c => `${c.parsed.y} min` },
                }},
                scales: {
                    x: { grid: { display: false }, ticks: { font: { size: 11 } } },
                    y: { beginAtZero: true, border: { dash: [4,4] }, grid: { color: '#252930' }, ticks: { stepSize: 20, font: { size: 11 } } },
                },
            },
        });
    } else {
        STATE.chart.data.labels           = labels;
        STATE.chart.data.datasets[0].data = data;
        STATE.chart.update();
    }
}
 
// ============================================================
//  HISTORIAL
// ============================================================
function renderHistoryTable() {
    if (!historyTableBody) return;
    const sorted = [...STATE.sessions].sort((a,b) => new Date(b.date) - new Date(a.date));
    if (!sorted.length) {
        historyTableBody.innerHTML = '<tr><td colspan="5" class="empty-row">Sin registros aún</td></tr>';
        return;
    }
    historyTableBody.innerHTML = sorted.map(s => {
        const fecha  = new Date(s.date).toLocaleDateString('es-CO', { weekday:'short', day:'numeric', month:'short', year:'numeric' });
        const syncEl = s.synced === false
            ? '<span class="sync-pending" title="Pendiente de enviar">⏳</span>'
            : '<span class="sync-ok" title="Sincronizado">✓</span>';
        return `<tr>
            <td>${fecha}</td>
            <td>${escHtml(s.task)}</td>
            <td class="mins-cell">${s.minutes} min</td>
            <td>${escHtml(s.notes||'—')}</td>
            <td class="sync-cell">${syncEl}</td>
        </tr>`;
    }).join('');
}
 
// ============================================================
//  EXPORTAR CSV
// ============================================================
function exportCSV() {
    if (!STATE.sessions.length) { showToast('No hay registros para exportar','error'); return; }
    const header = 'Fecha,Actividad,Minutos,Notas,Sincronizado\n';
    const rows   = STATE.sessions.map(s =>
        `"${new Date(s.date).toLocaleString('es-CO')}","${s.task}","${s.minutes}","${(s.notes||'').replace(/"/g,'""')}","${s.synced!==false}"`
    ).join('\n');
    const blob = new Blob(['\uFEFF' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const a    = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(blob), download: `taskflow-${getTodayStr()}.csv`
    });
    a.click(); URL.revokeObjectURL(a.href);
    showToast('CSV descargado','success');
}
 
// ============================================================
//  PWA
// ============================================================
function initPWA() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js')
            .then(r => console.log('SW registrado:', r.scope))
            .catch(e => console.warn('SW error:', e));
    }
    window.addEventListener('beforeinstallprompt', e => {
        e.preventDefault();
        STATE.deferredInstallPrompt = e;
        showInstallBanner();
    });
    window.addEventListener('appinstalled', () => {
        hideInstallBanner();
        showToast('¡TaskFlow instalado como app! 🎉','success',4000);
        STATE.deferredInstallPrompt = null;
    });
}
 
function showInstallBanner() {
    if ($('installBanner')) { $('installBanner').style.display = 'flex'; return; }
    const banner = document.createElement('div');
    banner.id = 'installBanner'; banner.className = 'install-banner';
    banner.innerHTML = `
        <span class="install-text">📲 Instala TaskFlow en tu pantalla de inicio</span>
        <div class="install-actions">
            <button id="installBtn" class="btn btn-accent btn--sm">Instalar</button>
            <button id="dismissBtn" class="btn btn-ghost  btn--sm">Ahora no</button>
        </div>`;
    document.body.appendChild(banner);
    $('installBtn').addEventListener('click', async () => {
        if (!STATE.deferredInstallPrompt) return;
        STATE.deferredInstallPrompt.prompt();
        const { outcome } = await STATE.deferredInstallPrompt.userChoice;
        if (outcome === 'accepted') hideInstallBanner();
        STATE.deferredInstallPrompt = null;
    });
    $('dismissBtn').addEventListener('click', hideInstallBanner);
}
 
function hideInstallBanner() {
    const b = $('installBanner'); if (b) b.style.display = 'none';
}
 
// ============================================================
//  RED
// ============================================================
function initNetworkListeners() {
    window.addEventListener('online', async () => {
        showToast('✓ Conexión restaurada','success');
        updateConnectionBadge();
        await flushOfflineQueue();
        await syncFromSheets();
    });
    window.addEventListener('offline', () => {
        showToast('Sin conexión — sesiones se guardan localmente','info',4000);
        updateSyncUI('offline');
    });
}
 
// ============================================================
//  UTILIDADES
// ============================================================
function escHtml(str) {
    return String(str)
        .replace(/&/g,'&amp;').replace(/</g,'&lt;')
        .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
 
// ============================================================
//  INIT
// ============================================================
document.addEventListener('DOMContentLoaded', async () => {
    initDOMRefs();   // ← primero referencias al DOM
    initToast();
    LS.load();
    initNav();
    initModals();
    initAddTask();
    initTimerControls();
    initNetworkListeners();
    initPWA();
    populateSelect();
    updateConnectionBadge();
    updateDashboard();
 
    // Precargar voces del navegador
    if (window.speechSynthesis) {
        window.speechSynthesis.getVoices();
    }
 
    const exportBtn = $('exportCsvBtn');
    if (exportBtn) exportBtn.addEventListener('click', exportCSV);
 
    if (STATE.sheetsUrl && navigator.onLine) {
        await syncFromSheets();
        await flushOfflineQueue();
    }
});