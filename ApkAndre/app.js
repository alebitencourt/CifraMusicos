'use strict';

const $ = id => document.getElementById(id);
const pdfInput = $('pdfFile');
const reader = $('reader');
const pagesElement = $('pages');
const emptyState = $('emptyState');
const statusElement = $('status');
let pdfDocument = null;
let pageRecords = [];
let loadSequence = 0;
let scrollRunning = false;
let scrollFrame = 0;
let previousFrameTime = 0;
let scrollPosition = 0;
let lastScrollTop = 0;
let audioContext = null;
let metroRunning = false;
let metroTimer = 0;
let metroFrame = 0;
let nextBeatTime = 0;
let beatNumber = 0;
let queuedBeats = [];
let statusTimer = 0;
let pageObserver;

function showStatus(message, isError = false) {
  statusElement.textContent = message;
  statusElement.classList.toggle('error', isError);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    statusElement.textContent = 'PDFs e áudio processados localmente';
    statusElement.classList.remove('error');
  }, 6000);
}

function setScrollRunning(running) {
  scrollRunning = running;
  previousFrameTime = 0;
  cancelAnimationFrame(scrollFrame);
  $('scrollToggle').textContent = running ? 'Ⅱ Pausar rolagem' : '▶ Rolar partitura';
  $('scrollToggle').setAttribute('aria-pressed', String(running));
  if (running) {
    scrollPosition = reader.scrollTop;
    lastScrollTop = reader.scrollTop;
    scrollFrame = requestAnimationFrame(scrollStep);
  }
}

function scrollStep(now) {
  if (!scrollRunning) return;
  if (!previousFrameTime) previousFrameTime = now;
  const elapsed = now - previousFrameTime;
  previousFrameTime = now;
  const currentScrollTop = reader.scrollTop;
  if (Math.abs(currentScrollTop - lastScrollTop) > 1) scrollPosition = currentScrollTop;
  scrollPosition += Number($('scrollSpeed').value) * elapsed / 1000;
  reader.scrollTop = scrollPosition;
  lastScrollTop = reader.scrollTop;
  if (reader.scrollTop + reader.clientHeight >= reader.scrollHeight - 1) {
    setScrollRunning(false);
    showStatus('Fim da partitura. Você pode voltar ao início e recomeçar.');
    return;
  }
  scrollFrame = requestAnimationFrame(scrollStep);
}

function updatePageCounter() {
  if (!pageRecords.length) return;
  const target = reader.getBoundingClientRect().top + reader.clientHeight * .35;
  let closest = pageRecords[0];
  let closestDistance = Infinity;
  for (const record of pageRecords) {
    const bounds = record.element.getBoundingClientRect();
    const distance = target < bounds.top ? bounds.top - target : target > bounds.bottom ? target - bounds.bottom : 0;
    if (distance < closestDistance) {
      closest = record;
      closestDistance = distance;
    }
  }
  $('pageCounter').textContent = `${closest.number} / ${pageRecords.length}`;
}

function findTempoMarking(text, pageNumber) {
  const patterns = [
    /[♩𝅘𝅥q]\s*=\s*(\d{2,3})/giu,
    /\b(?:quarter\s+note|sem[ií]nima)\s*=\s*(\d{2,3})/giu,
    /\b(\d{2,3})\s*(?:BPM|batidas\s+por\s+minuto)\b/giu
  ];
  const matches = [];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const bpm = Number(match[1]);
      if (bpm >= 30 && bpm <= 240) {
        matches.push({ bpm, marking: match[0], index: match.index });
      }
    }
  }

  matches.sort((first, second) => first.index - second.index);
  return matches.length ? { ...matches[0], pageNumber } : null;
}

function rerenderVisiblePages() {
  const sequence = loadSequence;
  for (const record of pageRecords) {
    if (record.rendered) {
      record.rendered = false;
      renderPage(record, sequence);
    }
  }
}

async function renderPage(record, sequence) {
  if (record.rendered || record.rendering || sequence !== loadSequence) return;
  record.rendering = true;
  try {
    const width = Math.max(240, Math.min(980, reader.clientWidth - 54));
    const scale = width / record.pageWidth;
    const outputScale = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = record.page.getViewport({ scale: scale * outputScale });
    record.canvas.width = Math.ceil(viewport.width);
    record.canvas.height = Math.ceil(viewport.height);
    const task = record.page.render({
      canvasContext: record.canvas.getContext('2d', { alpha: false }),
      viewport
    });
    await task.promise;
    if (sequence === loadSequence) record.rendered = true;
  } catch (error) {
    if (sequence === loadSequence) {
      console.error(`Falha ao desenhar a página ${record.number}.`, error);
      showStatus(`Não foi possível desenhar a página ${record.number} deste PDF.`, true);
    }
  } finally {
    record.rendering = false;
  }
}

async function openPdf(file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    showStatus('Escolha um arquivo PDF.', true);
    return;
  }
  if (file.size > 100 * 1024 * 1024) {
    showStatus('Escolha um PDF com menos de 100 MB.', true);
    return;
  }

  const sequence = ++loadSequence;
  setScrollRunning(false);
  pageObserver?.disconnect();
  pageRecords = [];
  pagesElement.replaceChildren();
  pagesElement.hidden = true;
  emptyState.hidden = false;
  $('scrollToggle').disabled = true;
  $('fileName').textContent = file.name;
  $('fileMeta').textContent = 'Abrindo o arquivo…';
  $('pageCounter').textContent = '— / —';
  showStatus('Abrindo PDF. Aguarde a preparação das páginas.');

  try {
    const pdfjs = await window.loadBateriaPdf();
    const data = new Uint8Array(await file.arrayBuffer());
    const loadingTask = pdfjs.getDocument({ data, isEvalSupported: false });
    const nextDocument = await loadingTask.promise;
    if (sequence !== loadSequence) {
      await nextDocument.destroy();
      return;
    }
    if (pdfDocument) await pdfDocument.destroy();
    pdfDocument = nextDocument;
    pagesElement.hidden = false;
    emptyState.hidden = true;
    pageObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const record = pageRecords[Number(entry.target.dataset.pageIndex)];
          if (record) renderPage(record, sequence);
        }
      }
    }, { root: reader, rootMargin: '700px 0px' });

    let tempoMarking = null;
    let tempoExtractionFailed = false;
    for (let number = 1; number <= pdfDocument.numPages; number++) {
      if (sequence !== loadSequence) return;
      const page = await pdfDocument.getPage(number);
      if (!tempoMarking) {
        try {
          const textContent = await page.getTextContent();
          const pageText = textContent.items
            .map(item => typeof item.str === 'string' ? item.str : '')
            .join(' ');
          tempoMarking = findTempoMarking(pageText, number);
        } catch (error) {
          tempoExtractionFailed = true;
          console.error(`Não foi possível ler o texto da página ${number}.`, error);
        }
      }
      const baseViewport = page.getViewport({ scale: 1 });
      const frame = document.createElement('article');
      frame.className = 'page-frame';
      const title = document.createElement('p');
      title.className = 'page-title';
      title.textContent = `PÁGINA ${number}`;
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-label', `Página ${number} da partitura`);
      canvas.width = 980;
      canvas.height = Math.ceil(980 * baseViewport.height / baseViewport.width);
      frame.append(title, canvas);
      pagesElement.append(frame);
      const record = {
        number,
        page,
        pageWidth: baseViewport.width,
        canvas,
        element: frame,
        rendered: false,
        rendering: false
      };
      pageRecords.push(record);
      canvas.dataset.pageIndex = String(pageRecords.length - 1);
      pageObserver.observe(canvas);
      $('fileMeta').textContent = `${pdfDocument.numPages} ${pdfDocument.numPages === 1 ? 'página' : 'páginas'} · rolagem e metrônomo prontos`;
    }

    if (sequence !== loadSequence) return;
    $('scrollToggle').disabled = false;
    await renderPage(pageRecords[0], sequence);
    updatePageCounter();
    if (tempoMarking) {
      $('bpm').value = String(tempoMarking.bpm);
      showStatus(`Andamento ${tempoMarking.marking} encontrado na página ${tempoMarking.pageNumber}; metrônomo ajustado para ${tempoMarking.bpm} BPM. Confira se há mudanças posteriores.`);
    } else if (tempoExtractionFailed) {
      showStatus('Não foi possível ler o texto do PDF para detectar o andamento. Ajuste o BPM manualmente.', true);
    } else {
      showStatus('Não encontrei marcação de andamento no texto do PDF. Em partituras escaneadas, ajuste o BPM manualmente.');
    }
  } catch (error) {
    if (sequence !== loadSequence) return;
    console.error('Não foi possível abrir o PDF.', error);
    $('fileMeta').textContent = 'Não foi possível abrir este arquivo';
    showStatus('Não foi possível abrir o PDF. Confira se o arquivo é válido e não está protegido por senha.', true);
  }
}

function playClick(time, accented) {
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(accented ? 1450 : 950, time);
  gain.gain.setValueAtTime(.0001, time);
  gain.gain.exponentialRampToValueAtTime(accented ? .34 : .23, time + .004);
  gain.gain.exponentialRampToValueAtTime(.0001, time + .065);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start(time);
  oscillator.stop(time + .07);
}

function scheduleMetronome() {
  if (!metroRunning) return;
  while (nextBeatTime < audioContext.currentTime + .12) {
    if (nextBeatTime < audioContext.currentTime - .05) nextBeatTime = audioContext.currentTime + .01;
    const beat = beatNumber % 4;
    playClick(nextBeatTime, beat === 0);
    queuedBeats.push({ time: nextBeatTime, beat });
    nextBeatTime += 60 / Number($('bpm').value);
    beatNumber++;
  }
}

function animateMetronome() {
  if (!metroRunning) return;
  while (queuedBeats.length && queuedBeats[0].time <= audioContext.currentTime) {
    const beat = queuedBeats.shift().beat;
    $('beat').textContent = String(beat + 1);
    $('beat').classList.toggle('accent', beat === 0);
    $('beat').classList.add('pulse');
    setTimeout(() => $('beat').classList.remove('pulse'), 100);
  }
  metroFrame = requestAnimationFrame(animateMetronome);
}

function stopMetronome() {
  metroRunning = false;
  clearInterval(metroTimer);
  cancelAnimationFrame(metroFrame);
  queuedBeats = [];
  $('metroToggle').textContent = '♪ Iniciar metrônomo';
  $('metroToggle').setAttribute('aria-pressed', 'false');
  $('beat').textContent = '—';
  $('beat').classList.remove('pulse', 'accent');
}

pdfInput.addEventListener('change', event => {
  const file = event.target.files[0];
  if (file) openPdf(file);
  event.target.value = '';
});

$('scrollToggle').addEventListener('click', () => {
  if (!pageRecords.length) return;
  setScrollRunning(!scrollRunning);
});

$('focusToggle').addEventListener('click', () => {
  const enabled = !document.body.classList.contains('focus-mode');
  document.body.classList.toggle('focus-mode', enabled);
  $('focusToggle').textContent = enabled ? 'Sair do foco' : 'Modo foco';
  $('focusToggle').setAttribute('aria-pressed', String(enabled));
  window.setTimeout(rerenderVisiblePages, 180);
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.body.classList.contains('focus-mode')) {
    $('focusToggle').click();
  }
});

$('scrollSpeed').addEventListener('input', event => {
  $('speedValue').textContent = `${event.target.value} px/s`;
});

$('bpm').addEventListener('change', event => {
  const bpm = Number(event.target.value);
  event.target.value = String(Number.isFinite(bpm) ? Math.max(30, Math.min(240, Math.round(bpm))) : 80);
});

$('metroToggle').addEventListener('click', async () => {
  if (metroRunning) {
    stopMetronome();
    return;
  }
  try {
    if (!audioContext) audioContext = new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state !== 'running') await audioContext.resume();
    beatNumber = 0;
    queuedBeats = [];
    nextBeatTime = audioContext.currentTime + .05;
    metroRunning = true;
    $('metroToggle').textContent = 'Ⅱ Parar metrônomo';
    $('metroToggle').setAttribute('aria-pressed', 'true');
    scheduleMetronome();
    metroTimer = setInterval(scheduleMetronome, 25);
    animateMetronome();
  } catch (error) {
    console.error('Não foi possível iniciar o metrônomo.', error);
    stopMetronome();
    showStatus('Este navegador não conseguiu iniciar o metrônomo.', true);
  }
});

reader.addEventListener('scroll', updatePageCounter, { passive: true });

reader.addEventListener('dragover', event => {
  event.preventDefault();
  reader.classList.add('dragging');
});
reader.addEventListener('dragleave', event => {
  if (!reader.contains(event.relatedTarget)) reader.classList.remove('dragging');
});
reader.addEventListener('drop', event => {
  event.preventDefault();
  reader.classList.remove('dragging');
  openPdf(event.dataTransfer.files[0]);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && scrollRunning) setScrollRunning(false);
  if (document.hidden && metroRunning) stopMetronome();
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js', { scope: './' })
      .catch(error => {
        console.error('Não foi possível registrar o modo offline.', error);
        showStatus('Não foi possível preparar o modo offline neste navegador.', true);
      });
  });
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(rerenderVisiblePages, 180);
});
