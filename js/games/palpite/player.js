// js/games/palpite/player.js
// Partida do modelo Palpite. Sem tabuleiro: carta da palavra secreta, cartas
// numeradas das dicas e um campo para digitar o palpite; quem "pergunta" é o
// computador (balão do robô).
//
// Rodada (ver "MOVIMENTO DO JOGO" no documento do projeto):
//   sorteio do assunto (animação) → quem está na vez escolhe um número → a
//   carta vira e mostra a dica → palpita (ou passa) → se errar, escolhe-se
//   outro número. Acertou: ganha pointsForStep() (conta todas as escolhas já
//   feitas na palavra) e o computador, quando joga, fica com o resto (10 -
//   pontos). Acabaram as dicas sem acerto: ninguém pontua e o computador
//   leva 10. "Perder a vez" (só com mais de 5 dicas) gasta uma escolha sem
//   dica e sem palpite.
// Partida: no mínimo 3 palavras; depois disso dá para encerrar quando quiser
// (ou acaba quando acabarem as palavras).
//
// Jogadores (st.players) — na plataforma, sempre 1 aluno x computador. No
// link compartilhado (js/play-palpite.js) também 2 alunos, com ou sem o
// computador, cada um no seu computador. Com 2 alunos eles se revezam na
// mesma palavra: errou o palpite, passou ou tirou "Perder a vez", a vez vai
// para o colega; a cada palavra começa um aluno diferente.
//
// Como o estado anda (igual com 1 ou 2 computadores):
//   - st.logic é a partida "de verdade". Só existe no computador que manda
//     (plataforma, partida solo ou o anfitrião da partida em rede); as ações
//     (escolher dica, palpitar, passar, próxima palavra, encerrar) mudam o
//     st.logic na hora, em hostAction().
//   - Cada mudança vira um efeito { fx, view } (emit): `view` é a foto da
//     partida que dá para mostrar (sem a palavra secreta nem as dicas ainda
//     escondidas) e `fx`, a animação. Os efeitos entram numa fila (st.queue)
//     e são desenhados um de cada vez (runEffect), com as animações de
//     sempre; enquanto a fila anda, os controles ficam travados.
//   - Em rede, o anfitrião manda cada efeito para o convidado (net.send) e o
//     convidado só desenha (receive) e devolve as ações dele (net.send).
// Resultado no modal estático #modal-palpite-result (index.html e
// play-palpite.html). Ranking: na plataforma, tabela palpite_ranking
// (supabase-migrations-palpite.sql); no link, app.onPalpiteMatchEnd.
import {
    MIN_MATCH_WORDS, MAX_POINTS, isCorrectGuess, isWordComplete, pointsForStep, slotCount, hasLoseTurn
} from './model.js?v=5';
import { wordCardHtml, clueCardHtml, revealedClueHtml, fillClueFace, escapeHtml } from './cards.js?v=6';
import { applyCardFontScale } from '../../core/cardStyle.js?v=2';
import { dbService } from '../../database.js?v=10';

const LAST_PLAYER_KEY = 'made.palpite.lastPlayer';
const DRAW_SPIN_MS = 1100;
const DRAW_HOLD_MS = 650;
const FLIP_MS = 520;
const PENDING_TIMEOUT_MS = 5000;

const reduceMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const pal = (app) => app.state.palpite;
const $ = (id) => document.getElementById(id);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function later(app, ms, fn) {
    const token = pal(app)?.token;
    setTimeout(() => { if (pal(app) && pal(app).token === token) fn(); }, ms);
}

function newToken() {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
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

function poolSize(remaining) {
    return remaining.reduce((sum, list) => sum + list.length, 0);
}

function sourceGameFor(app) {
    return app.state.isTestingFromCreator
        ? app.state.editingGame
        : app.state.games.find(g => String(g.id) === String(app.state.selectedGameIdForPlay));
}

// --- Jogadores ---

const isMulti = (st) => st.players.length > 1;
const playerName = (st, idx) => st.players[idx]?.name || 'Colega';
// "a sua vez" / "a vez de <strong>Ana</strong>"
function turnPhrase(st, idx) {
    return idx === st.localIdx ? 'a sua vez' : `a vez de <strong>${escapeHtml(playerName(st, idx))}</strong>`;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function canAct(st) {
    const cur = st?.view?.current;
    return !!(cur && !st.view.finished && !st.busy && !st.pending
        && (cur.phase === 'pick' || cur.phase === 'guess') && cur.turn === st.localIdx);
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

// Placar: um quadro por aluno (o deste computador é "Você") e o do
// computador, quando ele joga. O da vez fica destacado.
function scoreTiles(st) {
    const tiles = st.players.map((p, i) => ({
        id: `palpite-score-p${i}`,
        cls: `is-player ${i === st.localIdx ? 'is-you' : 'is-other'}`,
        icon: 'fa-user',
        label: i === st.localIdx ? (isMulti(st) ? `Você (${p.name})` : 'Você') : p.name,
        idx: i
    }));
    if (st.hasCpu) tiles.push({ id: 'palpite-score-cpu', cls: 'is-cpu', icon: 'fa-robot', label: 'Computador', idx: -1 });
    return tiles;
}

function buildScoreboard(app) {
    const st = pal(app);
    const board = $('palpite-scoreboard');
    if (!board) return;
    const tiles = scoreTiles(st);
    board.classList.toggle('is-3', tiles.length === 3);
    board.innerHTML = tiles.map(t => `
        <div class="pl-score ${t.cls}" data-idx="${t.idx}">
            <span class="pl-score-label" title="${escapeHtml(t.label)}"><i class="fa-solid ${t.icon}"></i> ${escapeHtml(t.label)}</span>
            <span id="${t.id}" class="pl-score-value">0</span>
            <span class="pl-score-turn">na vez</span>
        </div>`).join('');
    st.boardFor = st.token;
}

function updateScores(app, prev) {
    const st = pal(app);
    const v = st.view;
    if (!v) return;
    if (st.boardFor !== st.token) buildScoreboard(app);
    v.scores.forEach((s, i) => {
        const el = $(`palpite-score-p${i}`);
        if (prev) animateNumber(el, prev.scores[i] ?? s, s);
        else if (el) el.innerText = String(s);
    });
    const cpuEl = $('palpite-score-cpu');
    if (prev) animateNumber(cpuEl, prev.cpu ?? v.cpu, v.cpu);
    else if (cpuEl) cpuEl.innerText = String(v.cpu);
}

function renderTurn(app) {
    const st = pal(app);
    const cur = st.view?.current;
    const turn = cur && cur.phase !== 'over' && !st.view.finished && isMulti(st) ? cur.turn : null;
    document.querySelectorAll('#palpite-scoreboard .pl-score').forEach(el => {
        el.classList.toggle('is-turn', turn !== null && Number(el.dataset.idx) === turn);
    });
}

function roundWho(st, r) {
    if (!r.guessed) return '';
    return r.by === st.localIdx ? 'você' : playerName(st, r.by);
}

function renderSide(app) {
    const st = pal(app);
    const game = app.state.activeGame;
    const v = st?.view;
    if (!st || !game || !v) return;
    const info = game.disciplineInfo || {};
    const set = (id, text) => { const el = $(id); if (el) el.innerText = text || '-'; };
    set('palpite-header-title', game.name);
    set('palpite-header-area', game.cards?.area);
    set('palpite-header-disciplina', info.disciplina);
    set('palpite-header-serie', info.serie);
    set('palpite-header-autores', (info.autores || []).join(', ') || 'Não informado');
    set('palpite-player-label', isMulti(st)
        ? `Você: ${playerName(st, st.localIdx)}`
        : `Jogador: ${playerName(st, 0)}${st.isTest ? ' (teste)' : ''}`);
    const enunciado = $('palpite-enunciado-content');
    if (enunciado) enunciado.innerHTML = game.enunciado || '';

    const played = v.rounds.length;
    const inRound = v.current && v.current.phase !== 'over';
    set('palpite-round-label', inRound ? `Palavra ${played + 1}` : `${played} palavra${played === 1 ? '' : 's'} jogada${played === 1 ? '' : 's'}`);
    set('palpite-words-left', `${v.wordsLeft} na reserva`);
    const hint = $('palpite-round-hint');
    if (hint) {
        const missing = MIN_MATCH_WORDS - played;
        hint.innerText = v.finished
            ? 'Partida encerrada.'
            : missing > 0
                ? `${isMulti(st) ? 'Joguem' : 'Jogue'} pelo menos ${MIN_MATCH_WORDS} palavras (falta${missing === 1 ? '' : 'm'} ${missing}).`
                : isMulti(st) ? 'Qualquer um de vocês já pode encerrar a partida.' : 'Você já pode encerrar a partida quando quiser.';
        hint.className = `text-xs font-bold mt-1 ${missing > 0 ? 'text-amber-700' : 'text-emerald-700'}`;
    }
    const list = $('palpite-rounds');
    if (list) {
        list.innerHTML = v.rounds.map((r, i) => {
            const who = isMulti(st) ? roundWho(st, r) : '';
            const title = `${r.subject}: ${r.word}${r.guessed ? (who ? ` (acerto: ${who})` : '') : ' (ninguém acertou)'}`;
            return `
            <li class="pl-round-chip ${r.guessed ? 'is-hit' : 'is-miss'}" title="${escapeHtml(title)}">
                <span class="pl-round-chip-num">${i + 1}</span>
                <span class="pl-round-chip-word">${escapeHtml(r.word)}</span>
                ${who ? `<span class="pl-round-chip-who">${escapeHtml(who)}</span>` : ''}
                <span class="pl-round-chip-pts">${r.guessed ? `+${r.points}` : '0'}</span>
            </li>`;
        }).join('');
    }
    const stopBtn = $('palpite-stop-btn');
    if (stopBtn) stopBtn.disabled = played < MIN_MATCH_WORDS || v.finished;
    renderTurn(app);
}

// Carta da palavra, rótulos e formulário (sem redesenhar as cartas
// numeradas, para não interromper a animação de virar).
function renderRoundState(app) {
    const st = pal(app);
    const game = app.state.activeGame;
    const cur = st?.view?.current;
    if (!cur || !game) { lockControls(); return; }
    const subjectName = game.cards.subjects[cur.sIdx]?.name || 'Assunto';
    const over = cur.phase === 'over';
    const mine = cur.turn === st.localIdx;
    const multi = isMulti(st);
    const ok = canAct(st);

    const slot = $('palpite-word-card-slot');
    if (slot) {
        // Só redesenha a carta quando ela muda (palavra nova ou revelada).
        const key = `${st.token}|${st.view.rounds.length}|${cur.sIdx}|${over ? cur.word : ''}`;
        if (slot.dataset.key !== key) {
            slot.dataset.key = key;
            slot.innerHTML = wordCardHtml(game, {
                area: game.cards.area,
                subject: subjectName,
                word: over ? cur.word : null,
                countLabel: `${st.n} dicas${hasLoseTurn(st.n) ? ' + 1 "Perder a vez"' : ''}`,
                id: 'palpite-word-card'
            });
        }
    }

    const step = $('palpite-step-label');
    if (step) {
        step.innerHTML = over
            ? '<span class="pl-step-num"><i class="fa-solid fa-check"></i></span> Fim da rodada: veja todas as dicas da palavra'
            : multi && !mine
                ? `<span class="pl-step-num is-wait"><i class="fa-solid fa-hourglass-half"></i></span> <span>Vez de <strong>${escapeHtml(playerName(st, cur.turn))}</strong>: ${cur.phase === 'guess' ? 'dando o palpite' : 'escolhendo uma dica'}</span>`
                : cur.phase === 'guess'
                    ? `<span class="pl-step-num">2</span> ${multi ? 'Sua vez: leia' : 'Leia'} a dica e dê o seu palpite`
                    : `<span class="pl-step-num">1</span> ${multi ? 'Sua vez: escolha' : 'Escolha'} o número de uma dica`;
    }

    const canGuess = ok && cur.phase === 'guess';
    const input = $('palpite-guess-input');
    const guessBtn = $('palpite-guess-btn');
    const skipBtn = $('palpite-skip-btn');
    const form = $('palpite-guess-form');
    if (input) {
        input.disabled = !canGuess;
        input.placeholder = canGuess
            ? 'Digite a palavra secreta'
            : over ? 'Fim da rodada'
            : multi && !mine ? `Vez de ${playerName(st, cur.turn)}...`
            : 'Escolha uma dica primeiro';
    }
    if (guessBtn) guessBtn.disabled = !canGuess;
    if (skipBtn) {
        skipBtn.disabled = !canGuess;
        skipBtn.innerText = multi ? 'Passar a vez' : 'Ver outra dica';
        skipBtn.title = multi
            ? 'Não sabe ainda? Passe a vez para o colega sem dar palpite.'
            : 'Não sabe ainda? Escolha outra dica sem dar palpite.';
    }
    if (form) {
        form.classList.toggle('is-active', canGuess);
        form.classList.toggle('is-waiting', multi && !over && !mine);
    }

    const worth = $('palpite-worth');
    const unit = $('palpite-worth-unit');
    const worthLabel = $('palpite-worth-label');
    const last = st.view.rounds[st.view.rounds.length - 1];
    const nextStep = cur.phase === 'guess' ? cur.picked.length : cur.picked.length + 1;
    const pts = over ? (last?.points ?? 0) : pointsForStep(nextStep, cur.total);
    if (worthLabel) {
        worthLabel.innerText = !over ? 'Valendo'
            : !multi ? 'Você fez'
            : !last?.guessed ? 'Ninguém fez'
            : last.by === st.localIdx ? 'Você fez' : 'Colega fez';
    }
    if (worth) worth.innerText = String(pts);
    if (unit) unit.innerText = pts === 1 ? 'ponto' : 'pontos';

    document.querySelectorAll('#palpite-clue-cards .pl-clue-card').forEach(btn => {
        const idx = Number(btn.dataset.slot);
        btn.disabled = !ok || cur.phase !== 'pick' || cur.picked.includes(idx);
    });
    $('palpite-clue-cards')?.classList.toggle('is-waiting', multi && !over && !mine);

    const wrong = $('palpite-wrong-guesses');
    if (wrong) {
        wrong.innerHTML = cur.wrong.length
            ? `<span class="pl-wrong-label">Palpites errados:</span> ${cur.wrong.map(w => `<span class="pl-wrong-chip"${multi ? ` title="Palpite de ${escapeHtml(playerName(st, w.by))}"` : ''}>${multi ? `<em>${escapeHtml(w.by === st.localIdx ? 'você' : playerName(st, w.by))}:</em> ` : ''}${escapeHtml(w.text)}</span>`).join('')}`
            : '';
    }
    renderTurn(app);
}

// Sem palavra em jogo (ex.: partida encerrada no meio): nada clicável.
function lockControls() {
    ['palpite-guess-input', 'palpite-guess-btn', 'palpite-skip-btn'].forEach(id => { const el = $(id); if (el) el.disabled = true; });
    $('palpite-guess-form')?.classList.remove('is-active', 'is-waiting');
    document.querySelectorAll('#palpite-clue-cards .pl-clue-card').forEach(btn => { btn.disabled = true; });
}

function renderClueCards(app, { deal = false } = {}) {
    const st = pal(app);
    const cur = st?.view?.current;
    const wrap = $('palpite-clue-cards');
    if (!wrap || !cur) return;
    const game = app.state.activeGame;
    const over = cur.phase === 'over';
    wrap.classList.toggle('is-dealing', deal && !reduceMotion());
    wrap.innerHTML = Array.from({ length: cur.total }, (_, i) => {
        const picked = cur.picked.includes(i);
        const isLose = picked ? cur.lose.includes(i) : (over && cur.faces?.[i] === 'lose');
        return clueCardHtml(game, {
            number: i + 1,
            state: picked || over ? 'up' : 'down',
            isLose,
            index: i,
            slot: i
        });
    }).join('');
    wrap.querySelectorAll('.pl-clue-card').forEach(btn => {
        const i = Number(btn.dataset.slot);
        if (over && !cur.picked.includes(i)) btn.classList.add('is-unused');
        btn.onclick = () => app.palpitePickClue(i);
    });
    const revealed = $('palpite-revealed');
    if (revealed) revealed.innerHTML = cur.revealed.slice().reverse().map(r => revealedClueHtml(r)).join('');
}

// Desenho completo a partir de st.view (sem animação).
function renderAll(app) {
    const st = pal(app);
    if (!st?.view) return;
    if (st.boardFor !== st.token) buildScoreboard(app);
    updateScores(app, null);
    renderSide(app);
    const cur = st.view.current;
    if (cur) {
        renderRoundState(app);
        const wrap = $('palpite-clue-cards');
        if (wrap && wrap.children.length !== cur.total) renderClueCards(app);
    }
}

// --- Fila de efeitos (desenho) ---

function push(app, fx, view) {
    const st = pal(app);
    if (!st) return;
    st.queue.push({ fx, view });
    if (!st.busy) drain(app);
}

function drain(app) {
    const st = pal(app);
    if (!st) return;
    const item = st.queue.shift();
    if (!item) {
        st.busy = false;
        onIdle(app);
        return;
    }
    st.busy = true;
    const token = st.token;
    let finished = false;
    const done = () => {
        if (finished || pal(app)?.token !== token) return;
        finished = true;
        drain(app);
    };
    try {
        runEffect(app, item.fx || {}, item.view, done);
    } catch (err) {
        console.error('Palpite: erro ao desenhar a jogada', err);
        st.view = item.view;
        renderAll(app);
        done();
    }
}

function onIdle(app) {
    const st = pal(app);
    if (!st?.view) return;
    renderRoundState(app);
    const cur = st.view.current;
    if (canAct(st) && cur.phase === 'guess') {
        const input = $('palpite-guess-input');
        if (input && document.activeElement !== input) input.focus();
    }
}

function runEffect(app, fx, view, done) {
    const st = pal(app);
    const prev = st.view;
    const game = app.state.activeGame;
    const multi = isMulti(st);
    const by = fx.by;
    const byMe = by === st.localIdx;
    const byName = escapeHtml(playerName(st, by));

    switch (fx.fx) {
        case 'round': {
            st.view = view;
            const cur = view.current;
            const subjectName = game.cards.subjects[cur.sIdx]?.name || '';
            $('palpite-round-overlay')?.classList.add('hidden');
            const resultModal = $('modal-palpite-result');
            if (resultModal) resultModal.style.display = 'none';
            const input = $('palpite-guess-input');
            if (input) input.value = '';
            if (st.boardFor !== st.token) buildScoreboard(app);
            updateScores(app, null);
            renderSide(app);
            renderRoundState(app);
            const cardsWrap = $('palpite-clue-cards'); if (cardsWrap) cardsWrap.innerHTML = '';
            const revealed = $('palpite-revealed'); if (revealed) revealed.innerHTML = '';
            const wrong = $('palpite-wrong-guesses'); if (wrong) wrong.innerHTML = '';
            setHost(app, 'Vou sortear um assunto...');
            playDraw(app, cur.sIdx, () => {
                renderClueCards(app, { deal: true });
                renderRoundState(app);
                const intro = `Assunto sorteado: <strong>${escapeHtml(subjectName)}</strong>. Esta palavra tem <strong>${st.n} dicas</strong>${hasLoseTurn(st.n) ? ' e um "Perder a vez" escondido' : ''}.`;
                const who = !multi
                    ? ' Escolha o número de uma dica!'
                    : cur.turn === st.localIdx
                        ? ' <strong>Você começa</strong>: escolha o número de uma dica!'
                        : ` Quem começa é <strong>${escapeHtml(playerName(st, cur.turn))}</strong>.`;
                setHost(app, intro + who);
                done();
            });
            return;
        }

        case 'pick': {
            const btn = document.querySelector(`#palpite-clue-cards .pl-clue-card[data-slot="${fx.slot}"]`);
            fillClueFace(btn, fx.slot + 1, !!fx.isLose);
            renderRoundState(app);
            later(app, reduceMotion() ? 0 : FLIP_MS, () => {
                st.view = view;
                const cur = view.current;
                if (fx.isLose) {
                    shake(btn);
                    renderRoundState(app);
                    const lead = multi && !byMe ? `<strong>${byName}</strong> tirou o número ${fx.slot + 1}: ` : `O número ${fx.slot + 1} não tinha dica. `;
                    setHost(app, `<strong>Perdeu a vez!</strong> ${lead}${multi ? `Agora é ${turnPhrase(st, cur.turn)}.` : 'Escolha outro número.'}`, 'is-warn');
                    done();
                    return;
                }
                const r = cur.revealed[cur.revealed.length - 1];
                const list = $('palpite-revealed');
                if (list && r) {
                    list.querySelectorAll('.is-new').forEach(li => li.classList.remove('is-new'));
                    list.insertAdjacentHTML('afterbegin', revealedClueHtml({ number: r.number, html: r.html, isNew: true }));
                }
                renderRoundState(app);
                const pts = pointsForStep(cur.picked.length, cur.total);
                const worth = `<strong>${plural(pts, 'ponto', 'pontos')}</strong>`;
                setHost(app, !multi || byMe
                    ? `Qual é a palavra? Se acertar agora, vale ${worth}.`
                    : `<strong>${byName}</strong> escolheu a dica ${fx.slot + 1}. Aguarde o palpite (vale ${worth}).`);
                done();
            });
            return;
        }

        case 'wrong': {
            st.view = view;
            const cur = view.current;
            shake($('palpite-guess-form'));
            if (byMe) { const input = $('palpite-guess-input'); if (input) input.value = ''; }
            renderRoundState(app);
            const text = escapeHtml(fx.text || '');
            if (!multi) setHost(app, `Não é <strong>${text}</strong>. Escolha outra dica!`, 'is-warn');
            else if (byMe) setHost(app, `Não é <strong>${text}</strong>. Agora é ${turnPhrase(st, cur.turn)}.`, 'is-warn');
            else setHost(app, `<strong>${byName}</strong> palpitou <strong>${text}</strong> e errou. ${cap(turnPhrase(st, cur.turn))}: escolha outra dica!`, 'is-warn');
            done();
            return;
        }

        case 'pass': {
            st.view = view;
            const cur = view.current;
            renderRoundState(app);
            if (!multi) setHost(app, 'Tudo bem! Escolha o número da próxima dica.');
            else if (byMe) setHost(app, `Você passou a vez. Agora é ${turnPhrase(st, cur.turn)}.`);
            else setHost(app, `<strong>${byName}</strong> passou a vez. ${cap(turnPhrase(st, cur.turn))}: escolha o número de uma dica!`);
            done();
            return;
        }

        case 'end': {
            st.view = view;
            const cur = view.current;
            if (byMe && fx.guessed) { const input = $('palpite-guess-input'); if (input) input.value = ''; }
            renderRoundState(app);
            renderSide(app);
            updateScores(app, prev);
            // Mostra todas as cartas viradas (as que faltavam também), para
            // ver as dicas que não foram usadas.
            later(app, 250, () => {
                (cur.faces || []).forEach((type, i) => {
                    if (cur.picked.includes(i)) return;
                    const btn = document.querySelector(`#palpite-clue-cards .pl-clue-card[data-slot="${i}"]`);
                    if (btn) { btn.classList.add('is-unused'); fillClueFace(btn, i + 1, type === 'lose'); }
                });
            });
            const word = `<strong>${escapeHtml(cur.word || '')}</strong>`;
            if (fx.guessed) {
                setHost(app, !multi || byMe
                    ? `<strong>Acertou!</strong> A palavra era ${word}.`
                    : `<strong>${byName} acertou!</strong> A palavra era ${word}.`, 'is-good');
                later(app, 120, () => confettiAt($('palpite-word-card')));
            } else {
                setHost(app, `Acabaram as dicas! A palavra era ${word}.`, 'is-warn');
            }
            later(app, reduceMotion() ? 200 : 1100, () => {
                showRoundOverlay(app);
                done();
            });
            return;
        }

        case 'finish': {
            st.view = view;
            $('palpite-round-overlay')?.classList.add('hidden');
            renderSide(app);
            updateScores(app, null);
            if (view.current) renderRoundState(app);
            showResultModal(app, fx);
            done();
            return;
        }

        default: { // 'sync': só redesenha
            st.view = view;
            renderAll(app);
            const cards = $('palpite-clue-cards');
            if (cards && view.current) renderClueCards(app);
            done();
        }
    }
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

function showRoundOverlay(app) {
    const st = pal(app);
    const v = st.view;
    const last = v.rounds[v.rounds.length - 1];
    const game = app.state.activeGame;
    const overlay = $('palpite-round-overlay');
    if (!overlay || !last) return;
    const multi = isMulti(st);

    const icon = $('palpite-round-icon');
    if (icon) {
        icon.className = `pl-result-icon ${last.guessed ? 'is-hit' : 'is-miss'}`;
        icon.innerHTML = last.guessed ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-solid fa-hourglass-end"></i>';
    }
    const title = $('palpite-round-title');
    if (title) {
        const first = last.picks === 1 ? ' de primeira' : '';
        title.innerText = !last.guessed ? 'Não foi dessa vez'
            : !multi ? `Acertou${first}!`
            : last.by === st.localIdx ? `Você acertou${first}!`
            : `${playerName(st, last.by)} acertou${first}!`;
    }
    const card = $('palpite-round-card');
    if (card) card.innerHTML = wordCardHtml(game, {
        area: game.cards.area,
        subject: last.subject,
        word: last.word,
        countLabel: last.guessed ? `acertou com ${plural(last.cluesUsed, 'dica', 'dicas')}` : 'dicas esgotadas',
        extraClass: 'is-result'
    });
    const points = $('palpite-round-points');
    if (points) {
        const entries = st.players.map((p, i) => ({
            cls: i === st.localIdx ? 'pl-result-points-you' : 'pl-result-points-other',
            label: i === st.localIdx ? 'Você' : p.name,
            value: last.guessed && last.by === i ? last.points : 0
        }));
        if (st.hasCpu) entries.push({ cls: 'pl-result-points-cpu', label: 'Computador', value: last.cpuPoints });
        points.classList.toggle('is-3', entries.length === 3);
        points.innerHTML = entries.map(e => `<div class="${e.cls}"><span title="${escapeHtml(e.label)}">${escapeHtml(e.label)}</span><strong>+${e.value}</strong></div>`).join('');
    }

    const left = v.wordsLeft;
    const canStop = v.rounds.length >= MIN_MATCH_WORDS;
    const note = $('palpite-round-note');
    if (note) {
        const missing = MIN_MATCH_WORDS - v.rounds.length;
        note.innerText = (!left
            ? 'Essa foi a última palavra do jogo.'
            : missing > 0
                ? `Falta${missing === 1 ? '' : 'm'} ${plural(missing, 'palavra', 'palavras')} para ${multi ? 'vocês poderem' : 'você poder'} encerrar a partida.`
                : `Ainda há ${plural(left, 'palavra', 'palavras')}. Continue ou encerre quando quiser.`)
            + (st.net ? ' Qualquer um dos dois pode avançar.' : '');
    }
    const next = $('palpite-next-btn');
    if (next) {
        next.innerHTML = left ? 'Próxima palavra <i class="fa-solid fa-arrow-right"></i>' : 'Ver resultado <i class="fa-solid fa-trophy"></i>';
        next.disabled = false;
    }
    $('palpite-end-btn')?.classList.toggle('hidden', !canStop || !left);
    overlay.classList.remove('hidden');
    if (last.guessed) later(app, 200, () => confettiAt($('palpite-round-card')));
    setTimeout(() => next?.focus(), 50);
}

// --- Resultado + ranking ---

function standings(st) {
    const v = st.view;
    const entries = st.players.map((p, i) => ({ idx: i, name: p.name, score: v.scores[i] || 0 }));
    if (st.hasCpu) entries.push({ idx: -1, name: 'Computador', score: v.cpu });
    const best = Math.max(...entries.map(e => e.score));
    const winners = entries.filter(e => e.score === best);
    return { entries, best, winners };
}

async function showResultModal(app, fx = {}) {
    const st = pal(app);
    const game = app.state.activeGame;
    const modal = $('modal-palpite-result');
    if (!st || !game || !modal) return;
    const v = st.view;
    const multi = isMulti(st);
    const { entries, winners } = standings(st);
    const tie = winners.length > 1;
    const winner = tie ? null : winners[0];
    const won = !tie && winner.idx === st.localIdx;

    const icon = $('palpite-result-icon');
    if (icon) {
        icon.className = `fa-solid ${won ? 'fa-trophy text-amber-500'
            : tie ? 'fa-handshake text-sky-500'
            : winner.idx === -1 ? 'fa-robot text-slate-500'
            : 'fa-medal text-slate-400'} text-3xl`;
    }
    const title = $('palpite-result-title');
    if (title) title.innerText = won ? 'Você venceu!' : tie ? 'Empate!' : winner.idx === -1 ? 'O computador venceu!' : `${winner.name} venceu!`;
    const subtitle = $('palpite-result-subtitle');
    if (subtitle) {
        const words = plural(v.rounds.length, 'palavra', 'palavras');
        const hits = (i) => v.rounds.filter(r => r.guessed && r.by === i).length;
        let text = multi
            ? `${words} • acertos: ${st.players.map((p, i) => `${i === st.localIdx ? 'você' : p.name} ${hits(i)}`).join(', ')}`
            : `${playerName(st, 0)} • ${words} • ${plural(hits(0), 'acerto', 'acertos')}`;
        if (multi && fx.by != null && fx.by !== st.localIdx) text += ` • ${playerName(st, fx.by)} encerrou a partida`;
        subtitle.innerText = text;
    }
    const scores = $('palpite-result-scores');
    if (scores) {
        scores.classList.toggle('is-3', entries.length === 3);
        scores.innerHTML = entries.map(e => `
            <div class="pl-final-score ${winners.includes(e) && !tie ? 'is-winner' : ''} ${e.idx === st.localIdx ? 'is-you' : ''}">
                <span title="${escapeHtml(e.name)}"><i class="fa-solid ${e.idx === -1 ? 'fa-robot' : 'fa-user'}"></i> ${escapeHtml(e.idx === st.localIdx ? (multi ? `Você (${e.name})` : 'Você') : e.name)}</span>
                <strong>${e.score}</strong>
            </div>`).join('');
    }

    const rounds = $('palpite-result-rounds');
    if (rounds) {
        rounds.innerHTML = v.rounds.map((r, i) => {
            const who = r.guessed ? (multi ? `${roundWho(st, r)} acertou` : 'acertou') : (multi ? 'ninguém acertou' : 'não acertou');
            return `
            <li class="pl-summary-row ${r.guessed ? 'is-hit' : 'is-miss'}">
                <span class="pl-summary-num">${i + 1}</span>
                <span class="min-w-0 flex-1">
                    <span class="block font-black text-slate-800 truncate">${escapeHtml(r.word)}</span>
                    <span class="block text-[11px] text-slate-500">${escapeHtml(r.subject)} • ${escapeHtml(cap(who))}${r.guessed ? ` com ${plural(r.cluesUsed, 'dica', 'dicas')}` : ''}</span>
                </span>
                <span class="pl-summary-pts"><strong>+${r.points}</strong>${st.hasCpu ? `<span><i class="fa-solid fa-robot"></i> +${r.cpuPoints}</span>` : ''}</span>
            </li>`;
        }).join('');
    }
    modal.style.display = 'flex';

    const rankingEl = $('palpite-result-ranking');
    if (!rankingEl) return;
    const result = {
        score: v.scores[st.localIdx] || 0,
        won,
        tie: tie && winners.some(w => w.idx === st.localIdx),
        wordsPlayed: v.rounds.length,
        wordsGuessed: v.rounds.filter(r => r.guessed && r.by === st.localIdx).length,
        computerScore: v.cpu,
        players: entries.length
    };
    // Link compartilhado (js/play-palpite.js): ranking em public_plays.
    if (typeof app.onPalpiteMatchEnd === 'function') {
        if (st.rankingSaved) return;
        st.rankingSaved = true;
        app.onPalpiteMatchEnd(result, rankingEl);
        return;
    }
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
                playerName: playerName(st, 0),
                score: result.score,
                computerScore: result.computerScore,
                wordsPlayed: result.wordsPlayed,
                wordsGuessed: result.wordsGuessed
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

// --- Partida "de verdade" (st.logic): só no computador que manda ---

// Foto da partida que pode ser mostrada (e enviada ao convidado): sem a
// palavra secreta nem as dicas ainda escondidas.
function makeView(st, game) {
    const L = st.logic;
    const cur = L.current;
    return {
        players: st.players.map(p => ({ name: p.name })),
        hasCpu: st.hasCpu,
        mode: st.mode,
        n: st.n,
        scores: L.scores.slice(),
        cpu: L.cpu,
        rounds: L.rounds.map(r => ({ ...r })),
        wordsLeft: poolSize(L.remaining),
        finished: L.finished,
        current: cur ? {
            sIdx: cur.sIdx,
            subject: game.cards.subjects[cur.sIdx]?.name || '',
            total: cur.slots.length,
            picked: cur.picked.slice(),
            lose: cur.picked.filter(i => cur.slots[i].type === 'lose'),
            revealed: cur.revealed.map(r => ({ ...r })),
            wrong: cur.wrong.map(w => ({ ...w })),
            turn: cur.turn,
            phase: cur.phase,
            word: cur.phase === 'over' ? cur.word.word : null,
            faces: cur.phase === 'over' ? cur.slots.map(s => s.type) : null
        } : null
    };
}

function emit(app, fx) {
    const st = pal(app);
    const view = makeView(st, app.state.activeGame);
    if (st.net?.role === 'host') {
        st.seq = (st.seq || 0) + 1;
        st.net.send({ matchId: st.token, seq: st.seq, fx, view });
    }
    push(app, fx, view);
}

// O anfitrião recusou uma ação do convidado (ex.: chegou atrasada): manda a
// foto atual para destravar a tela dele.
function resync(app) {
    const st = pal(app);
    if (st?.net?.role !== 'host' || !st.logic) return;
    st.seq = (st.seq || 0) + 1;
    st.net.send({ matchId: st.token, seq: st.seq, fx: { fx: 'sync' }, view: makeView(st, app.state.activeGame) });
}

function remainingClueSlots(cur) {
    return cur.slots.filter((s, i) => s.type === 'clue' && !cur.picked.includes(i)).length;
}

function nextTurn(st, cur) {
    return (cur.turn + 1) % st.players.length;
}

function nextRound(app) {
    const st = pal(app);
    const L = st.logic;
    const game = app.state.activeGame;
    const available = L.remaining.map((list, sIdx) => (list.length ? sIdx : -1)).filter(i => i >= 0);
    if (!available.length) { finishMatch(app); return; }

    const sIdx = available[Math.floor(Math.random() * available.length)];
    const list = L.remaining[sIdx];
    const wIdx = list.splice(Math.floor(Math.random() * list.length), 1)[0];
    const word = game.cards.subjects[sIdx].words[wIdx];

    // Casas numeradas: as N dicas + "Perder a vez" (com mais de 5 dicas),
    // em ordem sorteada a cada rodada.
    const slots = shuffle([
        ...word.clues.slice(0, st.n).map((html, clueIdx) => ({ type: 'clue', clueIdx, html })),
        ...(hasLoseTurn(st.n) ? [{ type: 'lose' }] : [])
    ]);
    // A cada palavra começa um aluno diferente.
    const starter = L.rounds.length % st.players.length;
    L.current = { sIdx, wIdx, word, slots, picked: [], revealed: [], wrong: [], turn: starter, phase: 'pick' };
    emit(app, { fx: 'round' });
}

function endRound(app, guessed, who) {
    const st = pal(app);
    const L = st.logic;
    const cur = L.current;
    const game = app.state.activeGame;
    const points = guessed ? pointsForStep(cur.picked.length, cur.slots.length) : 0;
    const cpuPoints = st.hasCpu ? MAX_POINTS - points : 0;
    cur.phase = 'over';
    if (guessed) L.scores[who] += points;
    L.cpu += cpuPoints;
    L.rounds.push({
        subject: game.cards.subjects[cur.sIdx]?.name || '',
        word: cur.word.word,
        guessed,
        by: guessed ? who : null,
        cluesUsed: cur.revealed.length,
        picks: cur.picked.length,
        points,
        cpuPoints
    });
    emit(app, { fx: 'end', guessed, by: who });
}

function finishMatch(app, by = null) {
    const st = pal(app);
    const L = st?.logic;
    if (!L || L.finished) return;
    L.finished = true;
    // Encerrada no meio de uma palavra: essa palavra não conta.
    if (L.current && L.current.phase !== 'over') L.current = null;
    emit(app, { fx: 'finish', by });
}

// Aplica uma ação de um jogador (deste computador ou, em rede, do convidado).
// Devolve false quando a ação não vale (fora da vez, chegou atrasada...).
function hostAction(app, who, action) {
    const st = pal(app);
    const L = st?.logic;
    if (!L || !action) return false;
    const cur = L.current;
    switch (action.type) {
        case 'pick': {
            const slotIdx = Number(action.slot);
            if (L.finished || !cur || cur.phase !== 'pick' || cur.turn !== who) return false;
            const slot = cur.slots[slotIdx];
            if (!slot || cur.picked.includes(slotIdx)) return false;
            cur.picked.push(slotIdx);
            if (slot.type === 'lose') {
                cur.turn = nextTurn(st, cur);
                emit(app, { fx: 'pick', slot: slotIdx, isLose: true, by: who });
                if (!remainingClueSlots(cur)) endRound(app, false, who);
                return true;
            }
            cur.revealed.push({ number: slotIdx + 1, html: slot.html });
            cur.phase = 'guess';
            emit(app, { fx: 'pick', slot: slotIdx, isLose: false, by: who });
            return true;
        }
        case 'guess': {
            const text = String(action.text || '').trim().slice(0, 80);
            if (L.finished || !cur || cur.phase !== 'guess' || cur.turn !== who || !text) return false;
            if (isCorrectGuess(text, cur.word)) { endRound(app, true, who); return true; }
            cur.wrong.push({ text, by: who });
            cur.phase = 'pick';
            cur.turn = nextTurn(st, cur);
            emit(app, { fx: 'wrong', text, by: who });
            if (!remainingClueSlots(cur)) endRound(app, false, who);
            return true;
        }
        case 'pass': {
            if (L.finished || !cur || cur.phase !== 'guess' || cur.turn !== who) return false;
            cur.phase = 'pick';
            cur.turn = nextTurn(st, cur);
            emit(app, { fx: 'pass', by: who });
            if (!remainingClueSlots(cur)) endRound(app, false, who);
            return true;
        }
        case 'next': {
            if (L.finished || !cur || cur.phase !== 'over') return false;
            if (!poolSize(L.remaining)) finishMatch(app, who);
            else nextRound(app);
            return true;
        }
        case 'stop': {
            if (L.finished || L.rounds.length < MIN_MATCH_WORDS) return false;
            finishMatch(app, who);
            return true;
        }
        default:
            return false;
    }
}

// Ação de quem está neste computador: aplica aqui ou, no convidado, manda
// para o anfitrião (e trava a tela até a resposta chegar).
function act(app, action) {
    const st = pal(app);
    if (!st) return;
    if (st.net?.role === 'guest') {
        st.pending = true;
        renderRoundState(app);
        st.net.send(action);
        const token = st.token;
        clearTimeout(st.pendingTimer);
        st.pendingTimer = setTimeout(() => {
            const cur = pal(app);
            if (cur && cur.token === token && cur.pending) { cur.pending = false; renderRoundState(app); }
        }, PENDING_TIMEOUT_MS);
        return;
    }
    hostAction(app, st.localIdx, action);
}

// opts: { players:[{name}], hasCpu, mode, localIdx, net, isTest, gameId }
function startMatch(app, sourceGame, opts) {
    app.state.activeGame = JSON.parse(JSON.stringify(sourceGame));
    const game = app.state.activeGame;
    const n = Number(game.cards?.numDicas) || 5;
    const players = (opts.players || []).map(p => ({ name: p.name || 'Jogador' }));
    app.state.palpite = {
        token: newToken(),
        isTest: !!opts.isTest,
        gameId: opts.gameId ?? sourceGame.id,
        mode: opts.mode || 'solo',
        players,
        hasCpu: opts.hasCpu !== false,
        localIdx: opts.localIdx ?? 0,
        net: opts.net || null,
        n,
        logic: {
            remaining: playablePool(game),
            rounds: [],
            current: null,
            scores: players.map(() => 0),
            cpu: 0,
            finished: false
        },
        view: null,
        queue: [],
        busy: false,
        pending: false,
        seq: 0
    };
    applyCardFontScale(game);
    prepareTable(app, !!opts.isTest);
    nextRound(app);
}

// Convidado da partida em rede: monta só a mesa; a partida chega pronta do
// anfitrião (receive).
function startGuest(app, sourceGame, { matchId, view, localIdx = 1, net }) {
    app.state.activeGame = JSON.parse(JSON.stringify(sourceGame));
    const game = app.state.activeGame;
    app.state.palpite = {
        token: matchId || newToken(),
        matchId,
        isTest: false,
        gameId: sourceGame.id,
        mode: view?.mode || 'duo',
        players: (view?.players || []).map(p => ({ name: p.name })),
        hasCpu: !!view?.hasCpu,
        localIdx,
        net,
        n: Number(view?.n) || Number(game.cards?.numDicas) || 5,
        logic: null,
        view: null,
        queue: [],
        busy: false,
        pending: false,
        seq: 0
    };
    applyCardFontScale(game);
    prepareTable(app, false);
}

function prepareTable(app, isTest) {
    if (typeof app.switchView === 'function') app.switchView('player');
    document.getElementById('back-from-player-btn')?.classList.remove('hidden');
    document.getElementById('save-from-player-btn')?.classList.toggle('hidden', !isTest);
    $('palpite-round-overlay')?.classList.add('hidden');
    const modal = $('modal-palpite-result');
    if (modal) modal.style.display = 'none';
    const slot = $('palpite-word-card-slot');
    if (slot) { slot.dataset.key = ''; slot.innerHTML = ''; }
    buildScoreboard(app);
}

// --- API para o link compartilhado (js/play-palpite.js) ---
export const palpiteEngine = {
    MIN_MATCH_WORDS,
    countPlayable,
    startMatch,
    // Anfitrião: ação vinda do convidado (jogador `who`).
    remoteAction(app, who, action) {
        if (!hostAction(app, who, action)) resync(app);
    },
    // Convidado: efeito vindo do anfitrião. Partida nova (outro matchId)
    // remonta a mesa.
    receive(app, msg, { game, net, localIdx = 1 } = {}) {
        if (!msg || !msg.view) return;
        let st = pal(app);
        if (!st || st.matchId !== msg.matchId) {
            startGuest(app, game, { matchId: msg.matchId, view: msg.view, localIdx, net });
            st = pal(app);
        }
        if (msg.seq && msg.seq <= st.seq) return;
        st.seq = msg.seq || st.seq;
        st.pending = false;
        clearTimeout(st.pendingTimer);
        push(app, msg.fx || { fx: 'sync' }, msg.view);
    },
    stop(app) {
        const st = pal(app);
        if (st) clearTimeout(st.pendingTimer);
        app.state.palpite = null;
    }
};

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
            startMatch(this, source, { players: [{ name }], hasCpu: true, isTest: true });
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
        if (source) startMatch(this, source, { players: [{ name }], hasCpu: true, isTest: false });
    },

    palpiteClosePlayerModal: function() {
        $('modal-palpite-player').style.display = 'none';
    },

    palpitePlayerKeydown: function(event) {
        if (event.key === 'Enter') { event.preventDefault(); this.palpiteConfirmPlayer(); }
    },

    palpitePickClue: function(slotIdx) {
        const st = pal(this);
        const cur = st?.view?.current;
        if (!canAct(st) || cur.phase !== 'pick' || cur.picked.includes(slotIdx)) return;
        act(this, { type: 'pick', slot: slotIdx });
    },

    palpiteSubmitGuess: function() {
        const st = pal(this);
        const cur = st?.view?.current;
        if (!canAct(st) || cur.phase !== 'guess') return;
        const input = $('palpite-guess-input');
        const text = (input?.value || '').trim();
        if (!text) {
            shake($('palpite-guess-form'));
            setHost(this, `Digite a palavra antes de palpitar, ou escolha <strong>${isMulti(st) ? 'Passar a vez' : 'Ver outra dica'}</strong>.`, 'is-warn');
            input?.focus();
            return;
        }
        act(this, { type: 'guess', text });
    },

    palpiteSkipClue: function() {
        const st = pal(this);
        const cur = st?.view?.current;
        if (!canAct(st) || cur.phase !== 'guess') return;
        act(this, { type: 'pass' });
    },

    palpiteNextWord: function() {
        const st = pal(this);
        if (!st?.view || st.view.finished || st.view.current?.phase !== 'over') return;
        const next = $('palpite-next-btn');
        if (st.net && next) next.disabled = true;
        act(this, { type: 'next' });
    },

    palpiteStopMatch: function() {
        const st = pal(this);
        const v = st?.view;
        if (!v || v.finished) return;
        if (v.rounds.length < MIN_MATCH_WORDS) {
            const missing = MIN_MATCH_WORDS - v.rounds.length;
            this.showNotification(`A partida tem no mínimo ${MIN_MATCH_WORDS} palavras. Falta${missing === 1 ? '' : 'm'} ${missing} para ${isMulti(st) ? 'vocês poderem' : 'você poder'} encerrar.`, 'Ainda não dá para encerrar');
            return;
        }
        const inRound = v.current && v.current.phase !== 'over';
        const stop = () => act(this, { type: 'stop' });
        if (inRound) {
            this.showConfirm('Encerrar partida', `A palavra que está em jogo agora não será contada. Deseja encerrar a partida${st.net ? ' para os dois' : ''}?`, stop);
        } else {
            stop();
        }
    },

    palpiteRestartMatch: function() {
        const st = pal(this);
        const restart = () => {
            $('modal-palpite-result').style.display = 'none';
            const source = sourceGameFor(this);
            if (source && st) startMatch(this, source, { players: st.players, hasCpu: st.hasCpu, isTest: st.isTest });
        };
        if (st?.view && !st.view.finished && st.view.rounds.length > 0) {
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
        const st = pal(this);
        const multi = !!st && isMulti(st);
        const hasCpu = st ? st.hasCpu : true;
        const n = Number(source.cards?.numDicas) || 5;
        const total = slotCount(n);
        const pts = Array.from({ length: total }, (_, i) => pointsForStep(i + 1, total));
        const cpuNote = hasCpu
            ? `O computador fica com 10 menos os pontos de quem acertou em cada palavra (10 se ninguém acertar).`
            : 'Sem o computador, os pontos que ninguém ganhou não vão para ninguém.';
        const multiNote = multi
            ? '<p class="text-xs text-amber-900"><strong>Com 2 alunos:</strong> vocês se revezam na mesma palavra. Na sua vez, escolha um número e dê o palpite (ou passe). Errou, passou ou tirou "Perder a vez": a vez vai para o colega. Quem acertar ganha os pontos da escolha daquele momento, e a cada palavra começa um aluno diferente.</p>'
            : '';
        const template = `
            <div class="text-left space-y-4">
                <div>${source.regra || '<p>Regra não definida.</p>'}</div>
                <div class="p-4 bg-amber-50 rounded-2xl border border-amber-200 space-y-2">
                    <p class="font-black text-sm uppercase tracking-widest text-amber-800">Pontos neste jogo (${n} dicas${hasLoseTurn(n) ? ' + "Perder a vez"' : ''})</p>
                    <div class="flex flex-wrap gap-2">
                        ${pts.map((p, i) => `<span class="px-2.5 py-1 rounded-full bg-white border border-amber-200 text-xs font-black text-amber-900">${i + 1}ª escolha: ${p}</span>`).join('')}
                        <span class="px-2.5 py-1 rounded-full bg-white border border-amber-200 text-xs font-black text-amber-900">Não acertou: 0</span>
                    </div>
                    <p class="text-xs text-amber-900">${cpuNote}${hasLoseTurn(n) ? ' Um dos números é <strong>"Perder a vez"</strong>: quem tirar esse número fica sem dica e sem palpite nessa vez.' : ''} A partida tem no mínimo ${MIN_MATCH_WORDS} palavras; depois disso, dá para encerrar quando quiser.</p>
                    ${multiNote}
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
