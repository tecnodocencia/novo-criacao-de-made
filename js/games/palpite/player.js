// js/games/palpite/player.js
// Partida do modelo Palpite na plataforma: 1 jogador x computador, e quem
// "pergunta" é o computador (balão do robô). Sem tabuleiro: carta da palavra
// secreta, cartas numeradas das dicas e um campo para digitar o palpite.
//
// Rodada (ver "MOVIMENTO DO JOGO" no documento do projeto):
//   sorteio do assunto (animação) → o jogador escolhe um número → a carta vira
//   e mostra a dica → o jogador palpita (ou pede outra dica) → se errar, volta
//   a escolher. Acertou: ganha pointsForStep() e o computador o resto (10 -
//   pontos). Acabaram as dicas sem acerto: 0 para o jogador, 10 para o
//   computador. "Perder a vez" (só com mais de 5 dicas) gasta uma escolha sem
//   dica e sem palpite.
// Partida: no mínimo 3 palavras; depois disso o jogador encerra quando
// quiser (ou quando acabarem as palavras). Resultado e ranking no modal
// estático #modal-palpite-result (index.html); o ranking fica na tabela
// palpite_ranking do Supabase (supabase-migrations-palpite.sql).
import {
    MIN_MATCH_WORDS, MAX_POINTS, isCorrectGuess, isWordComplete, pointsForStep, slotCount, hasLoseTurn
} from './model.js?v=3';
import { wordCardHtml, clueCardHtml, revealedClueHtml, fillClueFace, escapeHtml } from './cards.js?v=4';
import { applyCardFontScale } from '../../core/cardStyle.js?v=2';
import { dbService } from '../../database.js?v=8';

const LAST_PLAYER_KEY = 'made.palpite.lastPlayer';
const DRAW_SPIN_MS = 1100;
const DRAW_HOLD_MS = 650;
const FLIP_MS = 520;

const reduceMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const pal = (app) => app.state.palpite;
const $ = (id) => document.getElementById(id);

function later(app, ms, fn) {
    const token = pal(app)?.token;
    setTimeout(() => { if (pal(app) && pal(app).token === token) fn(); }, ms);
}

function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

// Só palavras completas (palavra + N dicas) entram no sorteio.
function playablePool(game) {
    const n = Number(game.cards?.numDicas) || 5;
    return (game.cards?.subjects || []).map(s => (s.words || [])
        .map((w, wIdx) => (isWordComplete(w, n) ? wIdx : -1))
        .filter(i => i >= 0));
}

function countPlayable(game) {
    return playablePool(game).reduce((sum, list) => sum + list.length, 0);
}

function wordsLeft(st) {
    return st.remaining.reduce((sum, list) => sum + list.length, 0);
}

function sourceGameFor(app) {
    return app.state.isTestingFromCreator
        ? app.state.editingGame
        : app.state.games.find(g => String(g.id) === String(app.state.selectedGameIdForPlay));
}

// --- Visual ---

function setHost(app, html, tone = '') {
    const el = $('palpite-host-bubble');
    if (!el) return;
    el.innerHTML = html;
    el.className = `pl-host-bubble ${tone}`;
    if (!reduceMotion()) {
        void el.offsetWidth;
        el.classList.add('is-pop');
    }
}

function animateNumber(el, from, to) {
    if (!el) return;
    if (reduceMotion() || from === to) { el.innerText = String(to); return; }
    const start = performance.now();
    const dur = 650;
    const step = (now) => {
        const t = Math.min(1, (now - start) / dur);
        el.innerText = String(Math.round(from + (to - from) * (1 - Math.pow(1 - t, 3))));
        if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    const tile = el.closest('.pl-score');
    if (tile) {
        tile.classList.remove('is-bump');
        void tile.offsetWidth;
        tile.classList.add('is-bump');
    }
}

function confettiAt(el) {
    if (!el || reduceMotion()) return;
    const rect = el.getBoundingClientRect();
    const colors = ['#EA3257', '#F9C77A', '#7FDDA0', '#7CCBEF', '#F08BB8', '#FBBF24'];
    const layer = document.createElement('div');
    layer.className = 'pl-confetti-layer';
    layer.style.left = `${rect.left + rect.width / 2}px`;
    layer.style.top = `${rect.top + rect.height / 2}px`;
    for (let i = 0; i < 26; i++) {
        const p = document.createElement('span');
        const angle = (Math.PI * 2 * i) / 26 + Math.random() * 0.4;
        const dist = 90 + Math.random() * 110;
        p.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
        p.style.setProperty('--dy', `${Math.sin(angle) * dist - 40}px`);
        p.style.setProperty('--rot', `${Math.round(Math.random() * 540 - 270)}deg`);
        p.style.background = colors[i % colors.length];
        p.style.animationDelay = `${Math.random() * 80}ms`;
        layer.appendChild(p);
    }
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 1400);
}

function shake(el) {
    if (!el || reduceMotion()) return;
    el.classList.remove('pl-shake');
    void el.offsetWidth;
    el.classList.add('pl-shake');
}

function renderSide(app) {
    const st = pal(app);
    const game = app.state.activeGame;
    if (!st || !game) return;
    const info = game.disciplineInfo || {};
    const set = (id, text) => { const el = $(id); if (el) el.innerText = text || '-'; };
    set('palpite-header-title', game.name);
    set('palpite-header-area', game.cards?.area);
    set('palpite-header-disciplina', info.disciplina);
    set('palpite-header-serie', info.serie);
    set('palpite-header-autores', (info.autores || []).join(', ') || 'Não informado');
    set('palpite-player-label', `Jogador: ${st.playerName}${st.isTest ? ' (teste)' : ''}`);
    const enunciado = $('palpite-enunciado-content');
    if (enunciado) enunciado.innerHTML = game.enunciado || '';

    const played = st.rounds.length;
    const inRound = st.current && st.current.phase !== 'over';
    set('palpite-round-label', inRound ? `Palavra ${played + 1}` : `${played} palavra${played === 1 ? '' : 's'} jogada${played === 1 ? '' : 's'}`);
    const left = wordsLeft(st);
    set('palpite-words-left', `${left} na reserva`);
    const hint = $('palpite-round-hint');
    if (hint) {
        const missing = MIN_MATCH_WORDS - played;
        hint.innerText = missing > 0
            ? `Jogue pelo menos ${MIN_MATCH_WORDS} palavras (falta${missing === 1 ? '' : 'm'} ${missing}).`
            : 'Você já pode encerrar a partida quando quiser.';
        hint.className = `text-xs font-bold mt-1 ${missing > 0 ? 'text-amber-700' : 'text-emerald-700'}`;
    }
    const list = $('palpite-rounds');
    if (list) {
        list.innerHTML = st.rounds.map((r, i) => `
            <li class="pl-round-chip ${r.guessed ? 'is-hit' : 'is-miss'}" title="${escapeHtml(r.subject)}: ${escapeHtml(r.word)}">
                <span class="pl-round-chip-num">${i + 1}</span>
                <span class="pl-round-chip-word">${escapeHtml(r.word)}</span>
                <span class="pl-round-chip-pts">${r.guessed ? `+${r.points}` : '0'}</span>
            </li>`).join('');
    }
    const stopBtn = $('palpite-stop-btn');
    if (stopBtn) stopBtn.disabled = played < MIN_MATCH_WORDS || st.finished;
}

function setScores(app, prevYou, prevCpu) {
    const st = pal(app);
    animateNumber($('palpite-score-you'), prevYou ?? st.you, st.you);
    animateNumber($('palpite-score-cpu'), prevCpu ?? st.cpu, st.cpu);
}

// Atualiza a carta da palavra, os rótulos e o formulário (sem redesenhar as
// cartas numeradas, para não interromper a animação de virar).
function renderRoundState(app) {
    const st = pal(app);
    const game = app.state.activeGame;
    const cur = st?.current;
    if (!cur) return;
    const subjectName = game.cards.subjects[cur.sIdx]?.name || 'Assunto';

    const slot = $('palpite-word-card-slot');
    if (slot) {
        slot.innerHTML = wordCardHtml(game, {
            area: game.cards.area,
            subject: subjectName,
            word: cur.phase === 'over' ? cur.word.word : null,
            countLabel: `${st.n} dicas${hasLoseTurn(st.n) ? ' + 1 "Perder a vez"' : ''}`,
            id: 'palpite-word-card'
        });
    }

    const step = $('palpite-step-label');
    if (step) {
        step.innerHTML = cur.phase === 'over'
            ? '<span class="pl-step-num"><i class="fa-solid fa-check"></i></span> Fim da rodada: veja todas as dicas da palavra'
            : cur.phase === 'guess'
                ? '<span class="pl-step-num">2</span> Leia a dica e dê o seu palpite'
                : '<span class="pl-step-num">1</span> Escolha o número de uma dica';
    }

    const canGuess = cur.phase === 'guess';
    const input = $('palpite-guess-input');
    const guessBtn = $('palpite-guess-btn');
    const skipBtn = $('palpite-skip-btn');
    const form = $('palpite-guess-form');
    if (input) {
        input.disabled = !canGuess;
        input.placeholder = canGuess ? 'Digite a palavra secreta' : 'Escolha uma dica primeiro';
    }
    if (guessBtn) guessBtn.disabled = !canGuess;
    if (skipBtn) skipBtn.disabled = !canGuess;
    if (form) form.classList.toggle('is-active', canGuess);

    const worth = $('palpite-worth');
    const unit = $('palpite-worth-unit');
    const worthLabel = $('palpite-worth-label');
    const nextStep = cur.phase === 'guess' ? cur.picked.length : cur.picked.length + 1;
    const pts = cur.phase === 'over' ? (st.rounds[st.rounds.length - 1]?.points ?? 0) : pointsForStep(nextStep, cur.slots.length);
    if (worthLabel) worthLabel.innerText = cur.phase === 'over' ? 'Você fez' : 'Valendo';
    if (worth) worth.innerText = String(pts);
    if (unit) unit.innerText = pts === 1 ? 'ponto' : 'pontos';

    document.querySelectorAll('#palpite-clue-cards .pl-clue-card').forEach(btn => {
        const idx = Number(btn.dataset.slot);
        btn.disabled = cur.phase !== 'pick' || cur.picked.includes(idx);
    });

    const wrong = $('palpite-wrong-guesses');
    if (wrong) {
        wrong.innerHTML = cur.wrong.length
            ? `<span class="pl-wrong-label">Palpites errados:</span> ${cur.wrong.map(w => `<span class="pl-wrong-chip">${escapeHtml(w)}</span>`).join('')}`
            : '';
    }
}

function renderClueCards(app, { deal = false } = {}) {
    const st = pal(app);
    const cur = st?.current;
    const wrap = $('palpite-clue-cards');
    if (!wrap || !cur) return;
    const game = app.state.activeGame;
    wrap.classList.toggle('is-dealing', deal && !reduceMotion());
    wrap.innerHTML = cur.slots.map((s, i) => clueCardHtml(game, {
        number: i + 1,
        state: cur.picked.includes(i) ? 'up' : 'down',
        isLose: s.type === 'lose' && cur.picked.includes(i),
        index: i,
        slot: i
    })).join('');
    wrap.querySelectorAll('.pl-clue-card').forEach(btn => {
        btn.onclick = () => app.palpitePickClue(Number(btn.dataset.slot));
    });
    const revealed = $('palpite-revealed');
    if (revealed) revealed.innerHTML = cur.revealed.slice().reverse().map(r => revealedClueHtml(r)).join('');
}

// --- Fluxo da partida ---

function startMatch(app, sourceGame, playerName, isTest) {
    app.state.activeGame = JSON.parse(JSON.stringify(sourceGame));
    const game = app.state.activeGame;
    const n = Number(game.cards?.numDicas) || 5;
    app.state.palpite = {
        token: `${Date.now()}-${Math.random()}`,
        playerName,
        isTest,
        gameId: sourceGame.id,
        n,
        remaining: playablePool(game),
        rounds: [],
        current: null,
        you: 0,
        cpu: 0,
        finished: false
    };
    applyCardFontScale(game);
    app.switchView('player');
    document.getElementById('back-from-player-btn')?.classList.remove('hidden');
    document.getElementById('save-from-player-btn')?.classList.toggle('hidden', !isTest);
    const youEl = $('palpite-score-you'); if (youEl) youEl.innerText = '0';
    const cpuEl = $('palpite-score-cpu'); if (cpuEl) cpuEl.innerText = '0';
    $('palpite-round-overlay')?.classList.add('hidden');
    nextRound(app);
}

function nextRound(app) {
    const st = pal(app);
    const game = app.state.activeGame;
    const available = st.remaining.map((list, sIdx) => (list.length ? sIdx : -1)).filter(i => i >= 0);
    if (!available.length) { finishMatch(app); return; }

    const sIdx = available[Math.floor(Math.random() * available.length)];
    const list = st.remaining[sIdx];
    const wIdx = list.splice(Math.floor(Math.random() * list.length), 1)[0];
    const word = game.cards.subjects[sIdx].words[wIdx];

    // Casas numeradas: as N dicas + "Perder a vez" (com mais de 5 dicas),
    // em ordem sorteada a cada rodada.
    const slots = shuffle([
        ...word.clues.slice(0, st.n).map((html, clueIdx) => ({ type: 'clue', clueIdx, html })),
        ...(hasLoseTurn(st.n) ? [{ type: 'lose' }] : [])
    ]);
    st.current = { sIdx, wIdx, word, slots, picked: [], revealed: [], wrong: [], phase: 'draw' };

    $('palpite-round-overlay')?.classList.add('hidden');
    const input = $('palpite-guess-input');
    if (input) input.value = '';
    renderSide(app);
    renderRoundState(app);
    const cardsWrap = $('palpite-clue-cards'); if (cardsWrap) cardsWrap.innerHTML = '';
    const revealed = $('palpite-revealed'); if (revealed) revealed.innerHTML = '';
    setHost(app, 'Vou sortear um assunto...');
    playDraw(app, sIdx, () => {
        st.current.phase = 'pick';
        renderRoundState(app);
        renderClueCards(app, { deal: true });
        const subjectName = game.cards.subjects[sIdx].name;
        setHost(app, `Assunto sorteado: <strong>${escapeHtml(subjectName)}</strong>. Esta palavra tem <strong>${st.n} dicas</strong>${hasLoseTurn(st.n) ? ' e um "Perder a vez" escondido' : ''}. Escolha o número de uma dica!`);
    });
}

// Sorteio animado do assunto: os nomes dos 4 assuntos passam rápido e param no
// sorteado. Também mostra o nome do jogo e a área (passos 1 e 2 do roteiro).
function playDraw(app, chosenIdx, done) {
    const game = app.state.activeGame;
    const overlay = $('palpite-draw-overlay');
    const names = game.cards.subjects.map(s => s.name || '');
    const nameEl = $('palpite-draw-name');
    const chips = $('palpite-draw-chips');
    const gameEl = $('palpite-draw-game');
    if (gameEl) gameEl.innerHTML = `${escapeHtml(game.name || 'Palpite')} <span>&bull;</span> Área: ${escapeHtml(game.cards.area || '-')}`;
    if (chips) chips.innerHTML = names.map((nm, i) => `<span class="pl-draw-chip" data-i="${i}">${escapeHtml(nm)}</span>`).join('');
    if (!overlay || !nameEl) { done(); return; }

    overlay.classList.remove('hidden', 'is-leaving');
    const finish = () => {
        nameEl.innerText = names[chosenIdx];
        nameEl.parentElement.classList.add('is-chosen');
        chips?.querySelector(`[data-i="${chosenIdx}"]`)?.classList.add('is-chosen');
        later(app, reduceMotion() ? 250 : DRAW_HOLD_MS, () => {
            overlay.classList.add('is-leaving');
            later(app, reduceMotion() ? 0 : 260, () => {
                overlay.classList.add('hidden');
                overlay.classList.remove('is-leaving');
                done();
            });
        });
    };
    nameEl.parentElement.classList.remove('is-chosen');
    if (reduceMotion()) { finish(); return; }

    let i = Math.floor(Math.random() * names.length);
    const started = performance.now();
    const token = pal(app)?.token;
    const tick = () => {
        if (!pal(app) || pal(app).token !== token || overlay.classList.contains('hidden')) return;
        const elapsed = performance.now() - started;
        if (elapsed >= DRAW_SPIN_MS) { finish(); return; }
        i = (i + 1) % names.length;
        nameEl.innerText = names[i];
        chips?.querySelectorAll('.pl-draw-chip').forEach(c => c.classList.toggle('is-lit', Number(c.dataset.i) === i));
        // desacelera perto do fim
        setTimeout(tick, 70 + (elapsed / DRAW_SPIN_MS) * 140);
    };
    tick();
}

function remainingClueSlots(cur) {
    return cur.slots.filter((s, i) => s.type === 'clue' && !cur.picked.includes(i)).length;
}

function pickClue(app, slotIdx) {
    const st = pal(app);
    const cur = st?.current;
    if (!cur || cur.phase !== 'pick' || cur.picked.includes(slotIdx)) return;
    const slot = cur.slots[slotIdx];
    if (!slot) return;
    cur.picked.push(slotIdx);

    const btn = document.querySelector(`#palpite-clue-cards .pl-clue-card[data-slot="${slotIdx}"]`);
    fillClueFace(btn, slotIdx + 1, slot.type === 'lose');

    if (slot.type === 'lose') {
        cur.phase = 'flipping';
        renderRoundState(app);
        later(app, reduceMotion() ? 0 : FLIP_MS, () => {
            shake(btn);
            cur.phase = 'pick';
            renderRoundState(app);
            setHost(app, `<strong>Perdeu a vez!</strong> O número ${slotIdx + 1} não tinha dica. Escolha outro número.`, 'is-warn');
            if (!remainingClueSlots(cur)) endRound(app, false);
        });
        return;
    }

    cur.phase = 'flipping';
    renderRoundState(app);
    later(app, reduceMotion() ? 0 : FLIP_MS, () => {
        cur.revealed.push({ number: slotIdx + 1, html: slot.html });
        const list = $('palpite-revealed');
        if (list) {
            list.querySelectorAll('.is-new').forEach(li => li.classList.remove('is-new'));
            list.insertAdjacentHTML('afterbegin', revealedClueHtml({ number: slotIdx + 1, html: slot.html, isNew: true }));
        }
        cur.phase = 'guess';
        renderRoundState(app);
        const pts = pointsForStep(cur.picked.length, cur.slots.length);
        setHost(app, `Qual é a palavra? Se acertar agora, vale <strong>${pts} ponto${pts === 1 ? '' : 's'}</strong>.`);
        const input = $('palpite-guess-input');
        if (input) { input.value = ''; input.focus(); }
    });
}

function submitGuess(app) {
    const st = pal(app);
    const cur = st?.current;
    if (!cur || cur.phase !== 'guess') return;
    const input = $('palpite-guess-input');
    const text = (input?.value || '').trim();
    if (!text) {
        shake($('palpite-guess-form'));
        setHost(app, 'Digite a palavra antes de palpitar, ou escolha <strong>Ver outra dica</strong>.', 'is-warn');
        input?.focus();
        return;
    }
    if (isCorrectGuess(text, cur.word)) {
        endRound(app, true);
        return;
    }
    cur.wrong.push(text);
    shake($('palpite-guess-form'));
    if (input) input.value = '';
    if (!remainingClueSlots(cur)) { endRound(app, false); return; }
    cur.phase = 'pick';
    renderRoundState(app);
    setHost(app, `Não é <strong>${escapeHtml(text)}</strong>. Escolha outra dica!`, 'is-warn');
}

function skipClue(app) {
    const st = pal(app);
    const cur = st?.current;
    if (!cur || cur.phase !== 'guess') return;
    if (!remainingClueSlots(cur)) { endRound(app, false); return; }
    cur.phase = 'pick';
    renderRoundState(app);
    setHost(app, 'Tudo bem! Escolha o número da próxima dica.');
}

function endRound(app, guessed) {
    const st = pal(app);
    const cur = st.current;
    const game = app.state.activeGame;
    const points = guessed ? pointsForStep(cur.picked.length, cur.slots.length) : 0;
    const cpuPoints = MAX_POINTS - points;
    const prevYou = st.you;
    const prevCpu = st.cpu;
    cur.phase = 'over';
    st.you += points;
    st.cpu += cpuPoints;
    const subjectName = game.cards.subjects[cur.sIdx]?.name || '';
    st.rounds.push({
        subject: subjectName,
        word: cur.word.word,
        guessed,
        cluesUsed: cur.revealed.length,
        picks: cur.picked.length,
        points,
        cpuPoints
    });

    renderRoundState(app);
    renderSide(app);
    setScores(app, prevYou, prevCpu);

    // Mostra todas as cartas viradas (as que faltavam também), para o jogador
    // ver as dicas que não usou.
    later(app, 250, () => {
        cur.slots.forEach((s, i) => {
            if (cur.picked.includes(i)) return;
            const btn = document.querySelector(`#palpite-clue-cards .pl-clue-card[data-slot="${i}"]`);
            if (btn) { btn.classList.add('is-unused'); fillClueFace(btn, i + 1, s.type === 'lose'); }
        });
    });

    if (guessed) {
        setHost(app, `<strong>Acertou!</strong> A palavra era <strong>${escapeHtml(cur.word.word)}</strong>.`, 'is-good');
        later(app, 120, () => confettiAt($('palpite-word-card')));
    } else {
        setHost(app, `Acabaram as dicas! A palavra era <strong>${escapeHtml(cur.word.word)}</strong>.`, 'is-warn');
    }
    later(app, reduceMotion() ? 200 : 1100, () => showRoundOverlay(app));
}

function showRoundOverlay(app) {
    const st = pal(app);
    const last = st.rounds[st.rounds.length - 1];
    const game = app.state.activeGame;
    const overlay = $('palpite-round-overlay');
    if (!overlay || !last) return;

    const icon = $('palpite-round-icon');
    if (icon) {
        icon.className = `pl-result-icon ${last.guessed ? 'is-hit' : 'is-miss'}`;
        icon.innerHTML = last.guessed ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-solid fa-hourglass-end"></i>';
    }
    const title = $('palpite-round-title');
    if (title) title.innerText = last.guessed
        ? (last.picks === 1 ? 'Acertou de primeira!' : 'Acertou!')
        : 'Não foi dessa vez';
    const card = $('palpite-round-card');
    if (card) card.innerHTML = wordCardHtml(game, {
        area: game.cards.area,
        subject: last.subject,
        word: last.word,
        countLabel: last.guessed ? `acertou com ${last.cluesUsed} dica${last.cluesUsed === 1 ? '' : 's'}` : 'dicas esgotadas',
        extraClass: 'is-result'
    });
    const you = $('palpite-round-you'); if (you) you.innerText = `+${last.points}`;
    const cpu = $('palpite-round-cpu'); if (cpu) cpu.innerText = `+${last.cpuPoints}`;

    const left = wordsLeft(st);
    const canStop = st.rounds.length >= MIN_MATCH_WORDS;
    const note = $('palpite-round-note');
    if (note) {
        const missing = MIN_MATCH_WORDS - st.rounds.length;
        note.innerText = !left
            ? 'Essa foi a última palavra do jogo.'
            : missing > 0
                ? `Faltam ${missing} palavra${missing === 1 ? '' : 's'} para você poder encerrar a partida.`
                : `Ainda há ${left} palavra${left === 1 ? '' : 's'}. Continue ou encerre quando quiser.`;
    }
    const next = $('palpite-next-btn');
    if (next) {
        next.innerHTML = left ? 'Próxima palavra <i class="fa-solid fa-arrow-right"></i>' : 'Ver resultado <i class="fa-solid fa-trophy"></i>';
    }
    $('palpite-end-btn')?.classList.toggle('hidden', !canStop || !left);
    overlay.classList.remove('hidden');
    if (last.guessed) later(app, 200, () => confettiAt($('palpite-round-card')));
    setTimeout(() => next?.focus(), 50);
}

function finishMatch(app) {
    const st = pal(app);
    if (!st || st.finished) return;
    st.finished = true;
    st.current = st.current && st.current.phase === 'over' ? st.current : null;
    $('palpite-round-overlay')?.classList.add('hidden');
    renderSide(app);
    showResultModal(app);
}

// --- Resultado + ranking (Supabase) ---

async function showResultModal(app) {
    const st = pal(app);
    const game = app.state.activeGame;
    const modal = $('modal-palpite-result');
    if (!st || !game || !modal) return;

    const won = st.you > st.cpu;
    const tie = st.you === st.cpu;
    const icon = $('palpite-result-icon');
    if (icon) icon.className = `fa-solid ${won ? 'fa-trophy text-amber-500' : tie ? 'fa-handshake text-sky-500' : 'fa-robot text-slate-500'} text-3xl`;
    const title = $('palpite-result-title');
    if (title) title.innerText = won ? 'Você venceu!' : tie ? 'Empate!' : 'O computador venceu!';
    const subtitle = $('palpite-result-subtitle');
    if (subtitle) subtitle.innerText = `${st.playerName} • ${st.rounds.length} palavra${st.rounds.length === 1 ? '' : 's'} • ${st.rounds.filter(r => r.guessed).length} acerto${st.rounds.filter(r => r.guessed).length === 1 ? '' : 's'}`;
    const you = $('palpite-result-you'); if (you) you.innerText = String(st.you);
    const cpu = $('palpite-result-cpu'); if (cpu) cpu.innerText = String(st.cpu);
    $('palpite-result-you-tile')?.classList.toggle('is-winner', won);
    $('palpite-result-cpu-tile')?.classList.toggle('is-winner', !won && !tie);

    const rounds = $('palpite-result-rounds');
    if (rounds) {
        rounds.innerHTML = st.rounds.map((r, i) => `
            <li class="pl-summary-row ${r.guessed ? 'is-hit' : 'is-miss'}">
                <span class="pl-summary-num">${i + 1}</span>
                <span class="min-w-0 flex-1">
                    <span class="block font-black text-slate-800 truncate">${escapeHtml(r.word)}</span>
                    <span class="block text-[11px] text-slate-500">${escapeHtml(r.subject)} • ${r.guessed ? `acertou com ${r.cluesUsed} dica${r.cluesUsed === 1 ? '' : 's'}` : 'não acertou'}</span>
                </span>
                <span class="pl-summary-pts"><strong>+${r.points}</strong><span><i class="fa-solid fa-robot"></i> +${r.cpuPoints}</span></span>
            </li>`).join('');
    }
    modal.style.display = 'flex';

    const rankingEl = $('palpite-result-ranking');
    if (!rankingEl) return;
    if (st.isTest) {
        rankingEl.innerHTML = '<p class="pl-ranking-msg"><i class="fa-solid fa-flask mr-1"></i> Partida de teste: o resultado não entra no ranking. Use o botão <strong>Jogar</strong> na tela inicial para valer.</p>';
        return;
    }
    if (!st.gameId || String(st.gameId).startsWith('game-')) {
        rankingEl.innerHTML = '<p class="pl-ranking-msg">Salve o jogo para ter ranking.</p>';
        return;
    }
    rankingEl.innerHTML = '<p class="pl-ranking-msg"><i class="fa-solid fa-circle-notch fa-spin mr-1"></i> Salvando no ranking...</p>';
    try {
        if (!st.rankingEntryId) {
            const row = await dbService.salvarRankingPalpite({
                jogoId: st.gameId,
                playerName: st.playerName,
                score: st.you,
                computerScore: st.cpu,
                wordsPlayed: st.rounds.length,
                wordsGuessed: st.rounds.filter(r => r.guessed).length
            });
            st.rankingEntryId = row?.id || 'saved';
        }
        const rows = await dbService.listarRankingPalpite(st.gameId, 10);
        renderRanking(rankingEl, rows, st.rankingEntryId);
    } catch (err) {
        console.error('Ranking do Palpite:', err);
        const missingTable = /palpite_ranking|schema cache|does not exist|42P01|PGRST205/i.test(`${err?.code} ${err?.message}`);
        rankingEl.innerHTML = missingTable
            ? '<p class="pl-ranking-msg is-error">O ranking ainda não está ativo no banco de dados. Rode o arquivo <strong>supabase-migrations-palpite.sql</strong> no Supabase (SQL Editor).</p>'
            : `<p class="pl-ranking-msg is-error">Não foi possível salvar no ranking: ${escapeHtml(err?.message || 'erro desconhecido')}</p>`;
    }
}

function renderRanking(el, rows, highlightId) {
    if (!rows.length) {
        el.innerHTML = '<p class="pl-ranking-msg">Ninguém no ranking ainda.</p>';
        return;
    }
    const medal = (i) => ['🥇', '🥈', '🥉'][i] || `${i + 1}º`;
    el.innerHTML = `<ol class="pl-ranking">${rows.map((r, i) => `
        <li class="pl-ranking-row ${r.id === highlightId ? 'is-me' : ''}">
            <span class="pl-ranking-pos">${medal(i)}</span>
            <span class="min-w-0 flex-1">
                <span class="block font-black text-slate-800 truncate">${escapeHtml(r.player_name)}</span>
                <span class="block text-[11px] text-slate-500">${r.words_guessed}/${r.words_played} palavras • computador ${r.computer_score}</span>
            </span>
            <span class="pl-ranking-score">${r.score} pts</span>
        </li>`).join('')}</ol>`;
}

// --- Métodos expostos (despachados por js/app.js, ver GAME_METHODS) ---

export const playerMethods = {
    testGameFromCreator: function() {
        if (this.state.editingGame) {
            this.state.editingGame.is_draft = false;
            this.autoSaveNow();
        }
        this.state.isTestingFromCreator = true;
        this.state.selectedGameIdForPlay = null;
        this.palpiteStartMatch();
    },

    openDifficultySelect: function(gameId) {
        this.state.selectedGameIdForPlay = gameId;
        this.palpiteStartMatch();
    },

    // Testar Jogo começa direto; Jogar (tela inicial) pergunta antes o nome
    // de quem vai jogar, para o ranking.
    palpiteStartMatch: function() {
        const source = sourceGameFor(this);
        if (!source) return;
        if (countPlayable(source) < MIN_MATCH_WORDS) {
            this.showNotification(`Este jogo ainda não tem ${MIN_MATCH_WORDS} palavras completas (palavra + todas as dicas). Termine o bloco Criação de Cartas no editor para jogar.`, 'Jogo incompleto');
            return;
        }
        if (this.state.isTestingFromCreator) {
            const name = (this.state.activeUser?.name || '').trim() || 'Professor(a)';
            startMatch(this, source, name, true);
            return;
        }
        let last = '';
        try { last = localStorage.getItem(LAST_PLAYER_KEY) || ''; } catch (e) {}
        const input = $('palpite-player-name');
        if (input) input.value = last;
        const gameName = $('palpite-player-game');
        if (gameName) gameName.innerText = source.name || 'Palpite';
        $('modal-palpite-player').style.display = 'flex';
        setTimeout(() => input?.focus(), 50);
    },

    palpiteConfirmPlayer: function() {
        const input = $('palpite-player-name');
        const name = (input?.value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
        if (!name) {
            shake(input);
            input?.focus();
            return;
        }
        try { localStorage.setItem(LAST_PLAYER_KEY, name); } catch (e) {}
        $('modal-palpite-player').style.display = 'none';
        const source = sourceGameFor(this);
        if (source) startMatch(this, source, name, false);
    },

    palpiteClosePlayerModal: function() {
        $('modal-palpite-player').style.display = 'none';
    },

    palpitePlayerKeydown: function(event) {
        if (event.key === 'Enter') { event.preventDefault(); this.palpiteConfirmPlayer(); }
    },

    palpitePickClue: function(slotIdx) { pickClue(this, slotIdx); },
    palpiteSubmitGuess: function() { submitGuess(this); },
    palpiteSkipClue: function() { skipClue(this); },

    palpiteNextWord: function() {
        const st = pal(this);
        if (!st || st.finished) return;
        if (!wordsLeft(st)) { finishMatch(this); return; }
        nextRound(this);
    },

    palpiteStopMatch: function() {
        const st = pal(this);
        if (!st || st.finished) return;
        if (st.rounds.length < MIN_MATCH_WORDS) {
            const missing = MIN_MATCH_WORDS - st.rounds.length;
            this.showNotification(`A partida tem no mínimo ${MIN_MATCH_WORDS} palavras. Falta${missing === 1 ? '' : 'm'} ${missing} para você poder encerrar.`, 'Ainda não dá para encerrar');
            return;
        }
        const inRound = st.current && st.current.phase !== 'over';
        if (inRound) {
            this.showConfirm('Encerrar partida', 'A palavra que está em jogo agora não será contada. Deseja encerrar a partida?', () => finishMatch(this));
        } else {
            finishMatch(this);
        }
    },

    palpiteRestartMatch: function() {
        const st = pal(this);
        const restart = () => {
            $('modal-palpite-result').style.display = 'none';
            const source = sourceGameFor(this);
            if (source && st) startMatch(this, source, st.playerName, st.isTest);
        };
        if (st && !st.finished && st.rounds.length > 0) {
            this.showConfirm('Nova partida', 'Começar uma nova partida? Os pontos desta partida serão perdidos.', restart);
        } else {
            restart();
        }
    },

    palpiteCloseResultModal: function() {
        $('modal-palpite-result').style.display = 'none';
    },

    showGameRules: function() {
        const source = this.state.activeGame || this.state.editingGame || {};
        const n = Number(source.cards?.numDicas) || 5;
        const total = slotCount(n);
        const pts = Array.from({ length: total }, (_, i) => pointsForStep(i + 1, total));
        const template = `
            <div class="text-left space-y-4">
                <div>${source.regra || '<p>Regra não definida.</p>'}</div>
                <div class="p-4 bg-amber-50 rounded-2xl border border-amber-200 space-y-2">
                    <p class="font-black text-sm uppercase tracking-widest text-amber-800">Pontos neste jogo (${n} dicas${hasLoseTurn(n) ? ' + "Perder a vez"' : ''})</p>
                    <div class="flex flex-wrap gap-2">
                        ${pts.map((p, i) => `<span class="px-2.5 py-1 rounded-full bg-white border border-amber-200 text-xs font-black text-amber-900">${i + 1}ª escolha: ${p}</span>`).join('')}
                        <span class="px-2.5 py-1 rounded-full bg-white border border-amber-200 text-xs font-black text-amber-900">Não acertou: 0</span>
                    </div>
                    <p class="text-xs text-amber-900">O computador fica com 10 menos os seus pontos em cada palavra.${hasLoseTurn(n) ? ' Um dos números é <strong>"Perder a vez"</strong>: quem tirar esse número fica sem dica e sem palpite nessa vez.' : ''} A partida tem no mínimo ${MIN_MATCH_WORDS} palavras; depois disso, dá para encerrar quando quiser.</p>
                </div>
                <div class="p-4 bg-sky-50 rounded-2xl border border-sky-200">
                    <p class="text-sm text-sky-900"><i class="fa-solid fa-circle-info mr-1"></i> Acentos, letras maiúsculas e espaços não importam no palpite, mas a palavra precisa estar escrita corretamente.</p>
                </div>
                <div>${source.objetivo || ''}</div>
            </div>`;
        document.getElementById('notification-title').innerText = 'Regras do Jogo';
        document.getElementById('notification-message').innerHTML = template;
        document.getElementById('modal-notification').style.display = 'flex';
    },

    showPlayObjetivo: function() {
        const g = this.state.activeGame;
        if (!g) return;
        this.showNotification(g.objetivo || 'Objetivo não definido.', 'Objetivo do Jogo');
    },

    showPlayExplicacao: function() {
        const g = this.state.activeGame;
        if (!g) return;
        this.showNotification(this.richTextHtml(g.explicacao) || 'Explicação não definida.', 'Como Jogar');
    }
};
