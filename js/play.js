// js/play.js — Página pública de jogo (sem autenticação obrigatória)
import { supabase } from './supabase.js?v=2';
import { getCardVisual, cardBgCss, applyCardBg, applyCardFontScale } from './core/cardStyle.js?v=2';
import { difficultyRules, applyReplaySwap, resolveRepeatCount, getLevelDescription, calculateScore } from './games/codigo-secreto/model.js?v=4';

// ─── Estado global do jogo ───────────────────────────────────────────────────
const gs = {
    game: null,          // Dados do jogo (do Supabase, já remapeados)
    shareCode: '',
    playerName: '',
    secretCode: [],      // Array de cards que formam o código secreto
    currentGuess: [],    // Array de cards ou null por posição
    currentDifficulty: 1,
    currentCodeSize: 4,
    attempts: [],        // [{ guess, black, white }]
    gameOver: null,      // 'win' | 'loss' | null
    selectedCard: null,  // { card, bankEl } — card selecionado para colocar
    currentResult: null  // { score, attemptsUsed, won } após o fim do jogo
};

// ─── Escala de fonte (acessibilidade) ────────────────────────────────────────
// 5 níveis, variação modesta (-15% a +20%) para não estourar as dimensões FIXAS
// em px de .bank-card/.drop-slot/.secret-card-slot/.history-mini-card (essas
// nunca escalam, só o texto — ver comentário no <style> de play.html).
const FONT_SCALES = [0.85, 0.925, 1, 1.1, 1.2];
const FONT_SCALE_STORAGE_KEY = 'made_play_font_scale_idx';
let fontScaleIndex = 2; // índice 2 = escala 1 = 100%

function applyFontScale() {
    const scale = FONT_SCALES[fontScaleIndex];
    document.documentElement.style.setProperty('--play-font-scale', String(scale));

    const indicator = document.getElementById('font-scale-indicator');
    if (indicator) indicator.innerText = Math.round(scale * 100) + '%';

    const decBtn = document.getElementById('btn-font-decrease');
    const incBtn = document.getElementById('btn-font-increase');
    if (decBtn) decBtn.disabled = fontScaleIndex === 0;
    if (incBtn) incBtn.disabled = fontScaleIndex === FONT_SCALES.length - 1;

    try { localStorage.setItem(FONT_SCALE_STORAGE_KEY, String(fontScaleIndex)); } catch (e) { /* localStorage indisponível — segue sem persistir */ }
}

function loadFontScale() {
    try {
        const saved = localStorage.getItem(FONT_SCALE_STORAGE_KEY);
        const idx = saved !== null ? parseInt(saved, 10) : 2;
        fontScaleIndex = (Number.isInteger(idx) && idx >= 0 && idx < FONT_SCALES.length) ? idx : 2;
    } catch (e) {
        fontScaleIndex = 2;
    }
    applyFontScale();
}

// ─── Utilitários ─────────────────────────────────────────────────────────────
function escapeHtml(text) {
    if (text == null) return '';
    const d = document.createElement('div');
    d.textContent = String(text);
    return d.innerHTML;
}

// card.content pode conter HTML de formatação (negrito/itálico/vermelho) desde
// que #modal-card-content virou contenteditable no editor — renderizado como
// HTML confiável (não escapado), mas atributos alt/innerText usam esta função
// para extrair só o texto visível.
function stripHtml(html) {
    if (html == null) return '';
    const d = document.createElement('div');
    d.innerHTML = String(html);
    return (d.textContent || d.innerText || '').trim();
}

function formatDateTimeBR(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    const data = d.toLocaleDateString('pt-BR');
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return `${data} ${hora}`;
}

function shuffleArray(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

// ─── Gerenciamento de telas ───────────────────────────────────────────────────
function showScreen(id) {
    document.querySelectorAll('.play-screen').forEach(s => {
        s.style.display = 'none';
        s.classList.remove('active');
    });
    const target = document.getElementById('screen-' + id);
    if (!target) return;
    target.classList.add('active');
    target.style.display = id === 'game' ? 'flex' : '';
}

// ─── Notificação / Confirm / Preview ────────────────────────────────────────
function showNotification(message, title = '') {
    document.getElementById('notif-play-title').innerText = title;
    document.getElementById('notif-play-message').innerHTML = message;
    document.getElementById('modal-notification-play').style.display = 'flex';
}

let confirmCallback = null;
function showConfirm(message, onConfirm) {
    document.getElementById('confirm-play-message').innerText = message;
    document.getElementById('modal-confirm-play').style.display = 'flex';
    confirmCallback = onConfirm;
}

// Zoom/posição da imagem da frente/verso (bloco Aparência do editor). Cartas
// com frente própria (card.frontImage) não recebem o ajuste do jogo.
const frontAdj = (card) => card.frontImage ? null : getCardVisual(gs.game).front;
const backAdj = () => getCardVisual(gs.game).back;

function previewCard(card) {
    const container = document.getElementById('preview-play-card-container');
    const frontDesign = gs.game.frontDesign || 'imagens/frente/frente01.png';
    const useBg = card.frontImage || frontDesign;
    applyCardBg(container, useBg, frontAdj(card));
    if (card.contentImage) {
        container.innerHTML = `<img src="${card.contentImage}" alt="${escapeHtml(stripHtml(card.content))}"
            style="max-height:280px; max-width:100%; object-fit:contain; border-radius:12px;">`;
    } else {
        container.innerHTML = `<p class="text-2xl font-black text-slate-800 text-center bg-white/80 p-4 rounded-2xl">${card.content || ''}</p>`;
    }
    document.getElementById('preview-play-card-text').innerText = stripHtml(card.content) || '';
    document.getElementById('modal-preview-play').style.display = 'flex';
}

// ─── Seleção de dificuldade ───────────────────────────────────────────────────
function selectCodeSize(size) {
    gs.currentCodeSize = size;
    document.querySelectorAll('.play-size-btn').forEach(btn => {
        const active = parseInt(btn.dataset.size) === size;
        btn.className = 'play-size-btn' + (active ? ' active' : '');
    });
}

function selectDifficultyLevel(level) {
    gs.currentDifficulty = level;
    document.querySelectorAll('.play-level-btn').forEach(btn => {
        const active = parseInt(btn.dataset.level) === level;
        btn.className = 'play-level-btn' + (active ? ' active' : '');
    });
}

// ─── Criação do código secreto ────────────────────────────────────────────────
function createSecretCode() {
    const pool = gs.game.cards.filter(c => c.isCorrect);
    const codeSize = gs.currentCodeSize;
    const rules = difficultyRules[gs.currentDifficulty];

    if (pool.length < codeSize) {
        gs.currentCodeSize = pool.length;
        showNotification(
            `Este jogo tem ${pool.length} cartas corretas. Tamanho do código ajustado para ${pool.length}.`,
            'Aviso'
        );
    }

    const size = gs.currentCodeSize;
    const repeatCount = resolveRepeatCount(rules, size);
    const uniqueCount = Math.max(0, size - repeatCount);

    const shuffledPool = shuffleArray(pool);
    const secret = shuffledPool.slice(0, uniqueCount);

    // Preenche as posições restantes repetindo o conteúdo de cartas já
    // escolhidas para a senha (ou do banco de cartas corretas, se nenhuma
    // foi escolhida ainda), conforme repeatCount definido pelo nível.
    // Pool embaralhado e percorrido ciclicamente (não sorteado com reposição
    // a cada posição): garante que as repetições caiam em cartas distintas
    // sempre que houver cartas suficientes para isso — sorteio com reposição
    // enviesaria a repetir a mesma carta 2x (virando 3 cópias) em vez de
    // repetir `repeatCount` cartas diferentes uma vez cada.
    const repeatPool = secret.length > 0 ? shuffleArray([...secret]) : pool;
    let repeatIdx = 0;
    while (secret.length < size && repeatPool.length > 0) {
        secret.push(repeatPool[repeatIdx % repeatPool.length]);
        repeatIdx++;
    }

    return shuffleArray(secret);
}

// ─── Início do jogo ───────────────────────────────────────────────────────────
// Monta a tela de jogo a partir do gs.secretCode já definido (por startGame ou
// replayGame) — mesma sequência de renderização nos dois casos.
function resetGameScreen() {
    gs.currentGuess = Array(gs.currentCodeSize).fill(null);
    gs.attempts = [];
    gs.gameOver = null;
    gs.selectedCard = null;
    gs.currentResult = null;

    showScreen('game');
    applyCardFontScale(gs.game);

    renderGameHeader();
    renderEnunciado();
    renderSecretSlots();
    renderDropSlots();
    renderBankCards();
    updateAttemptCounter();
    updateLevelInfo();
    document.getElementById('play-history-list').innerHTML = '';
}

function startGame() {
    gs.secretCode = createSecretCode();
    resetGameScreen();
}

// ─── Reinício ("Jogar Novamente") ────────────────────────────────────────────
// Mesma regra de negócio do player autenticado (js/games/codigo-secreto/player.js
// replayGame() + applyReplaySwap() em model.js): reembaralha o banco de cartas
// (dentro de resetGameScreen -> renderBankCards) e substitui rules.swap cartas
// do código secreto por cartas corretas diferentes, preservando as demais
// posições. NUNCA regenera o código inteiro do zero quando já existe um código
// válido do mesmo tamanho — isso daria a falsa impressão de "troca de posição"
// em vez de "troca de carta", que era a inconsistência relatada entre os níveis.
function replayGame() {
    const rules = difficultyRules[gs.currentDifficulty];
    const correctCards = gs.game.cards.filter(c => c.isCorrect);

    if (gs.secretCode && gs.secretCode.length === gs.currentCodeSize) {
        gs.secretCode = applyReplaySwap(gs.secretCode, correctCards, rules);
    } else {
        gs.secretCode = createSecretCode();
    }

    resetGameScreen();
}

// ─── Renderização do header ───────────────────────────────────────────────────
function renderGameHeader() {
    const info = gs.game.disciplineInfo || {};
    document.getElementById('play-header-title').innerText = gs.game.name || '-';
    document.getElementById('play-header-disciplina').innerText = info.disciplina || '-';
    document.getElementById('play-header-conteudo').innerText = info.conteudo || '-';
    document.getElementById('play-header-serie').innerText = info.serie || '-';
    document.getElementById('play-header-player').innerText = gs.playerName;

    const autoresEl = document.getElementById('play-header-autores');
    if (autoresEl) {
        const autores = Array.isArray(info.autores) ? info.autores.filter(Boolean) : [];
        autoresEl.innerText = autores.length > 0 ? autores.join(', ') : 'Não informado';
    }
}

function renderEnunciado() {
    const el = document.getElementById('play-enunciado-content');
    if (el) el.innerHTML = gs.game.enunciado || '';
}

// ─── Espaçamento entre cartas do código/tentativa ────────────────────────────
// Quanto menos cartas (codeSize), mais espaço sobra — usa um gap maior para não
// deixar a fileira "perdida" no centro da tela. Quanto mais cartas, reduz o gap
// para continuar cabendo numa linha só. Aplicado nas duas fileiras (secreta e
// de tentativa) para manterem as colunas alinhadas verticalmente.
function slotsGapPx(codeSize) {
    return Math.max(10, 24 - Math.max(0, codeSize - 3) * 3);
}

// ─── Slots secretos ───────────────────────────────────────────────────────────
function renderSecretSlots() {
    const container = document.getElementById('play-secret-slots');
    container.innerHTML = '';
    container.style.gap = `${slotsGapPx(gs.currentCodeSize)}px`;
    for (let i = 0; i < gs.currentCodeSize; i++) {
        const slot = document.createElement('div');
        slot.className = 'secret-card-slot';
        slot.id = `secret-slot-play-${i}`;
        if (gs.game.backDesign) {
            applyCardBg(slot, gs.game.backDesign, backAdj());
        }
        container.appendChild(slot);
    }
}

// ─── Slots de tentativa (drop slots) ─────────────────────────────────────────
function renderDropSlots() {
    const container = document.getElementById('play-drop-slots');
    container.innerHTML = '';
    container.style.gap = `${slotsGapPx(gs.currentCodeSize)}px`;
    for (let i = 0; i < gs.currentCodeSize; i++) {
        const slot = document.createElement('div');
        slot.className = 'drop-slot';
        slot.dataset.slot = String(i);
        container.appendChild(slot);
        // renderDropSlotContent é a única fonte dos handlers (onclick/ondrop/etc via
        // propriedades on*, nunca addEventListener aqui) — evita registrar o clique
        // duas vezes no mesmo slot, o que causava "coloca e imediatamente remove".
        renderDropSlotContent(i);
    }
}

// ─── Banco de cartas ──────────────────────────────────────────────────────────
function renderBankCards() {
    const bank = document.getElementById('play-item-bank');
    bank.innerHTML = '';

    const frontDesign = gs.game.frontDesign || 'imagens/frente/frente01.png';
    const cards = shuffleArray(gs.game.cards);
    cards.forEach(card => {
        const bankCard = document.createElement('div');
        bankCard.className = 'bank-card';
        bankCard.dataset.cardId = String(card.id);
        bankCard.draggable = true;

        let innerContent;
        if (card.contentImage) {
            innerContent = `<img src="${card.contentImage}" alt="${escapeHtml(stripHtml(card.content))}"
                class="max-w-full max-h-full object-contain" style="pointer-events:none;">`;
        } else {
            innerContent = `<div class="leading-tight text-slate-800">${card.content || ''}</div>`;
        }

        const cardIdStr = escapeHtml(String(card.id));
        const useBg = card.frontImage || frontDesign;
        bankCard.innerHTML = `
            <div class="bank-card-inner" data-card-inner-id="${cardIdStr}" style="${cardBgCss(useBg, frontAdj(card))}">
                <div class="front-content-wrap ${card.frontImage ? 'bg-transparent' : 'bg-white/80'}" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;padding:8px;border-radius:22px;overflow:hidden;">
                    ${innerContent}
                </div>
                <button class="zoom-icon" title="Ampliar">
                    <i class="fa-solid fa-magnifying-glass-plus"></i>
                </button>
            </div>
        `;

        const inner = bankCard.querySelector('.bank-card-inner');
        const zoomBtn = bankCard.querySelector('.zoom-icon');

        inner.addEventListener('click', (e) => {
            if (e.target === zoomBtn || zoomBtn.contains(e.target)) return;
            selectBankCard(String(card.id));
        });
        zoomBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            previewCard(card);
        });

        bankCard.addEventListener('dragstart', e => {
            e.dataTransfer.setData('card-id', String(card.id));
            gs.selectedCard = { card, bankEl: bankCard };
        });

        bank.appendChild(bankCard);
    });
}

// ─── Seleção e posicionamento de carta ───────────────────────────────────────
function getBankEl(cardId) {
    return document.querySelector(`.bank-card[data-card-id="${String(cardId)}"]`);
}

function selectBankCard(cardIdStr) {
    const card = gs.game.cards.find(c => String(c.id) === cardIdStr);
    if (!card) return;

    const bankEl = getBankEl(cardIdStr);
    if (!bankEl) return;
    const inner = bankEl.querySelector('.bank-card-inner');

    // Deselect se clicar na mesma carta
    if (gs.selectedCard && String(gs.selectedCard.card.id) === cardIdStr) {
        inner.classList.remove('card-selected');
        gs.selectedCard = null;
        return;
    }

    // Deselect anterior
    document.querySelectorAll('.bank-card-inner').forEach(e => e.classList.remove('card-selected'));

    inner.classList.add('card-selected');
    gs.selectedCard = { card, bankEl };

    // Coloca automaticamente no primeiro slot vazio
    const firstEmpty = gs.currentGuess.findIndex(c => c === null);
    if (firstEmpty !== -1) {
        handleDropSlotClick(firstEmpty);
    }
}

function placeCardInSlot(cardIdStr, slotIndex) {
    const card = gs.game.cards.find(c => String(c.id) === String(cardIdStr));
    if (!card) return;

    // A carta permanece visível no Banco de Cartas — ela representa um "tipo",
    // não uma peça física que se esgota, então nunca é removida/escondida dali.
    gs.currentGuess[slotIndex] = card;

    // Deseleciona
    document.querySelectorAll('.bank-card-inner').forEach(e => e.classList.remove('card-selected'));
    gs.selectedCard = null;

    renderDropSlotContent(slotIndex);
}

function handleDropSlotClick(slotIndex) {
    if (gs.selectedCard) {
        placeCardInSlot(String(gs.selectedCard.card.id), slotIndex);
    } else if (gs.currentGuess[slotIndex]) {
        // Devolve o slot ao estado vazio (a carta já estava visível no banco)
        gs.currentGuess[slotIndex] = null;
        renderDropSlotContent(slotIndex);
    }
}

function removeFromSlot(slotIndex) {
    if (!gs.currentGuess[slotIndex]) return;
    gs.currentGuess[slotIndex] = null;
    renderDropSlotContent(slotIndex);
}

function renderDropSlotContent(slotIndex) {
    const slot = document.querySelector(`.drop-slot[data-slot="${slotIndex}"]`);
    if (!slot) return;
    const card = gs.currentGuess[slotIndex];

    if (card) {
        let content;
        if (card.contentImage) {
            content = `<img src="${card.contentImage}" alt="${escapeHtml(stripHtml(card.content))}"
                style="max-height:100%; max-width:100%; object-fit:contain; border-radius:12px; pointer-events:none;">`;
        } else {
            content = `<p class="text-[11px] font-black text-slate-800 text-center leading-tight px-1">${card.content || ''}</p>`;
        }
        const frontDesign = gs.game.frontDesign || 'imagens/frente/frente01.png';
        const useBg = card.frontImage || frontDesign;
        slot.classList.add('filled');
        slot.innerHTML = `
            <div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;position:relative;${cardBgCss(useBg, frontAdj(card))}border-radius:17px;padding:8px;">
                <div class="${card.frontImage ? 'bg-transparent' : 'bg-white/80'}" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:4px;border-radius:17px;overflow:hidden;">
                    ${content}
                </div>
                <button onclick="playApp.removeFromSlot(${slotIndex})"
                    style="position:absolute;top:4px;right:4px;width:18px;height:18px;border-radius:50%;background:rgba(239,68,68,0.85);color:white;border:none;cursor:pointer;font-size:calc(9px * var(--play-font-scale));display:flex;align-items:center;justify-content:center;font-weight:900;line-height:1;">
                    ✕
                </button>
            </div>
        `;
    } else {
        slot.classList.remove('filled');
        slot.innerHTML = `<span class="text-slate-400 text-sm font-black">${slotIndex + 1}</span>`;
    }

    // Reanexa handlers via propriedades on* (sobrescrevem, não acumulam a cada re-render)
    slot.onclick = (e) => {
        if (e.target.tagName === 'BUTTON') return;
        handleDropSlotClick(slotIndex);
    };
    slot.ondragover = e => { e.preventDefault(); slot.classList.add('drag-over'); };
    slot.ondragleave = () => slot.classList.remove('drag-over');
    slot.ondrop = e => {
        e.preventDefault();
        slot.classList.remove('drag-over');
        const cardId = e.dataTransfer.getData('card-id');
        if (cardId) placeCardInSlot(cardId, slotIndex);
    };
}

// ─── Counters e Info ──────────────────────────────────────────────────────────
function updateAttemptCounter() {
    const rules = difficultyRules[gs.currentDifficulty];
    const used = gs.attempts.length;
    document.getElementById('current-attempt-play').innerText = String(used + 1);
    document.getElementById('total-attempts-play').innerText = String(rules.attempts - used);
}

function updateLevelInfo() {
    const level = gs.currentDifficulty;
    const rules = difficultyRules[level];
    document.getElementById('level-info-nivel-play').innerText = `Nível ${level} (${rules.attempts} tentativas)`;
    document.getElementById('level-info-cartas-play').innerText = String(gs.currentCodeSize);
    document.getElementById('level-info-repeticao-play').innerText = rules.repeatMax === 0 ? 'Nenhuma' : getLevelDescription(level).repeatText.replace('repetição de ', '');
    document.getElementById('level-info-troca-play').innerText = rules.swap > 0 ? `${rules.swap} carta${rules.swap > 1 ? 's' : ''} a cada reinício` : 'Nenhuma';
}

// ─── Validação ────────────────────────────────────────────────────────────────
function validateGuess() {
    if (gs.gameOver) return;

    const codeSize = gs.currentCodeSize;
    if (gs.currentGuess.some(c => c === null)) {
        showNotification(`Preencha todos os ${codeSize} espaços antes de validar!`, 'Aviso');
        return;
    }

    const secret = gs.secretCode;
    const guess = gs.currentGuess;
    let black = 0;
    const secretCounts = {};
    const guessCounts = {};

    for (let i = 0; i < codeSize; i++) {
        if (String(secret[i].id) === String(guess[i].id)) {
            black++;
        } else {
            const sId = String(secret[i].id);
            const gId = String(guess[i].id);
            secretCounts[sId] = (secretCounts[sId] || 0) + 1;
            guessCounts[gId] = (guessCounts[gId] || 0) + 1;
        }
    }

    let white = 0;
    for (const id in guessCounts) {
        if (secretCounts[id]) white += Math.min(guessCounts[id], secretCounts[id]);
    }

    gs.attempts.push({ guess: [...guess], black, white });
    addHistoryRow([...guess], black, white);

    // Limpa os slots de tentativa (as cartas do banco continuam visíveis)
    gs.currentGuess = Array(codeSize).fill(null);
    renderDropSlots();

    const rules = difficultyRules[gs.currentDifficulty];

    if (black === codeSize) {
        gs.gameOver = 'win';
        setTimeout(() => openSolutionModal('win'), 600);
    } else if (gs.attempts.length >= rules.attempts) {
        gs.gameOver = 'loss';
        setTimeout(() => openSolutionModal('loss'), 600);
    } else {
        updateAttemptCounter();
    }
}

// ─── Linha de histórico ───────────────────────────────────────────────────────
function addHistoryRow(guess, black, white) {
    const list = document.getElementById('play-history-list');
    const neutral = gs.currentCodeSize - black - white;
    const attemptNum = gs.attempts.length;

    // Remove 'recent' do row anterior
    list.querySelectorAll('.history-row.recent').forEach(r => r.classList.remove('recent'));

    const dots = [
        ...Array(black).fill('green'),
        ...Array(white).fill('yellow'),
        ...Array(neutral).fill('white')
    ];
    const dotHtml = dots.map(d => `<div class="feedback-dot ${d}"></div>`).join('');

    const cardsHtml = guess.map(card => {
        const inner = card.contentImage
            ? `<img src="${card.contentImage}" alt="${escapeHtml(stripHtml(card.content))}" class="max-w-full max-h-full object-contain">`
            : (card.content || '');
        return `<div class="history-mini-card overflow-hidden">${inner}</div>`;
    }).join('');

    const row = document.createElement('div');
    row.className = 'history-row recent';
    row.innerHTML = `
        <div class="flex-1">
            <p class="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Tentativa ${attemptNum}</p>
            <div class="history-cards">${cardsHtml}</div>
        </div>
        <div class="feedback-grid">${dotHtml}</div>
    `;

    list.prepend(row);
    list.scrollTop = 0;
}

// ─── Modal de solução ─────────────────────────────────────────────────────────
async function openSolutionModal(result) {
    const won = result === 'win';
    const attemptsUsed = gs.attempts.length;
    const rules = difficultyRules[gs.currentDifficulty];
    const score = calculateScore(gs.currentDifficulty, rules.attempts, attemptsUsed, won, gs.currentCodeSize);

    // rank/totalPlayers só ficam disponíveis depois que savePublicScore() resolver
    gs.currentResult = { score, attemptsUsed, won, rank: null, totalPlayers: null };

    const icon = document.getElementById('solution-play-icon');
    icon.className = won
        ? 'fa-solid fa-star text-amber-400'
        : 'fa-solid fa-face-sad-tear text-slate-400';

    document.getElementById('solution-play-title').innerText = won
        ? 'Você Acertou o Código!'
        : 'Código Revelado';
    document.getElementById('solution-play-subtitle').innerText = won
        ? `${attemptsUsed} tentativa${attemptsUsed !== 1 ? 's' : ''} — Pontuação: ${score} pts`
        : 'Não foi dessa vez. O código era:';

    // Gera cards com animacao de flip
    const frontDesign = gs.game.frontDesign || 'imagens/frente/frente01.png';
    const container = document.getElementById('play-solution-cards');
    container.innerHTML = '';
    gs.secretCode.forEach((card, i) => {
        let frontContent;
        if (card.contentImage) {
            frontContent = `<img src="${card.contentImage}" alt="${escapeHtml(stripHtml(card.content))}"
                style="width:100%;height:100%;object-fit:cover;">`;
        } else {
            frontContent = `<div style="display:flex;align-items:center;justify-content:center;height:100%;padding:8px;">
                <p style="font-size:calc(11px * var(--play-font-scale));font-weight:900;text-align:center;line-height:1.3;color:#0f172a;">${card.content || ''}</p>
            </div>`;
        }

        const backCss = gs.game.backDesign
            ? cardBgCss(gs.game.backDesign, backAdj())
            : 'background-image:linear-gradient(135deg, #047857, #10b981);';
        const frontBg = card.frontImage || frontDesign;

        const cardEl = document.createElement('div');
        cardEl.className = 'solution-card-container';
        cardEl.innerHTML = `
            <div class="solution-card-inner">
                <div class="solution-card-front" style="overflow:hidden;${cardBgCss(frontBg, frontAdj(card))}">
                    <div style="width:100%;height:100%;background:${card.frontImage ? 'transparent' : 'rgba(255,255,255,0.85)'};">${frontContent}</div>
                </div>
                <div class="solution-card-back" style="${backCss}"></div>
            </div>
        `;
        container.appendChild(cardEl);
        setTimeout(() => cardEl.classList.add('flipped'), (i + 1) * 300);
    });

    renderOtherCorrectCards(frontDesign);

    document.getElementById('modal-solution-play').style.display = 'flex';

    await savePublicScore(score, attemptsUsed, won);

    // Atualiza o subtítulo com a colocação, se o cálculo terminou a tempo
    // (quem não acertou também entra no ranking, com 0 ponto).
    if (gs.currentResult && gs.currentResult.rank) {
        const place = `${gs.currentResult.rank}º lugar de ${gs.currentResult.totalPlayers}`;
        document.getElementById('solution-play-subtitle').innerText = won
            ? `${attemptsUsed} tentativa${attemptsUsed !== 1 ? 's' : ''} — Pontuação: ${score} pts — Você ficou em ${place}`
            : `Não foi dessa vez (${score} pts — ${place} no ranking). O código era:`;
    }
}

// Mostra, junto do resultado, as demais cartas corretas (isCorrect: true) que
// não fizeram parte do código secreto desta partida — para o jogador não
// confundir "carta correta" com "carta que estava na senha". Dedupe por
// `content` (mesma convenção de identidade usada em applyReplaySwap, ver
// model.js), consistente com o player autenticado.
function renderOtherCorrectCards(frontDesign) {
    const section = document.getElementById('play-solution-other-section');
    const container = document.getElementById('play-solution-other-cards');
    if (!section || !container) return;

    // Identidade por `id` (cartas só com imagem têm `content` vazio); `content` só como reserva.
    const keyOf = c => (c.id !== undefined && c.id !== null) ? `id:${c.id}` : `c:${c.content}`;
    const secretKeys = new Set(gs.secretCode.map(keyOf));
    const otherCorrect = gs.game.cards.filter(c => c.isCorrect && !secretKeys.has(keyOf(c)));

    if (otherCorrect.length === 0) {
        section.style.display = 'none';
        container.innerHTML = '';
        return;
    }

    section.style.display = '';
    container.innerHTML = otherCorrect.map(card => {
        let content;
        if (card.contentImage) {
            content = `<img src="${card.contentImage}" alt="${escapeHtml(stripHtml(card.content))}"
                style="width:100%;height:100%;object-fit:cover;">`;
        } else {
            content = `<div style="display:flex;align-items:center;justify-content:center;height:100%;padding:8px;">
                <p style="font-size:calc(11px * var(--play-font-scale));font-weight:900;text-align:center;line-height:1.3;color:#0f172a;">${card.content || ''}</p>
            </div>`;
        }
        const frontBg = card.frontImage || frontDesign;
        return `
            <div style="position:relative;aspect-ratio:4/5;">
                <div style="width:100%;height:100%;border-radius:16px;overflow:hidden;border:2px solid #7dd3fc;opacity:0.9;${cardBgCss(frontBg, frontAdj(card))}">
                    <div style="width:100%;height:100%;background:rgba(255,255,255,0.85);">${content}</div>
                </div>
                <div style="position:absolute;top:-6px;right:-6px;background:#0ea5e9;color:white;font-size:9px;font-weight:900;text-transform:uppercase;padding:3px 6px;border-radius:9999px;box-shadow:0 2px 6px rgba(0,0,0,0.15);">Fora da senha</div>
            </div>
        `;
    }).join('');
}

// ─── Salvar resultado público ─────────────────────────────────────────────────
async function savePublicScore(score, attemptsUsed, won) {
    try {
        const { data, error } = await supabase.from('public_plays').insert([{
            share_code: gs.shareCode,
            player_name: gs.playerName,
            score,
            attempts_used: attemptsUsed,
            won,
            difficulty_level: gs.currentDifficulty,
            code_size: gs.currentCodeSize
        }]).select().single();

        if (error) throw error;

        if (data && gs.currentResult) {
            const rankInfo = await computePlayerRank(data);
            if (rankInfo) {
                gs.currentResult.rank = rankInfo.rank;
                gs.currentResult.totalPlayers = rankInfo.total;
            }
        }
    } catch (err) {
        console.warn('Não foi possível salvar resultado:', err.message);
    }
}

// ─── Colocação do jogador no ranking ──────────────────────────────────────────
async function computePlayerRank(playRow) {
    if (!playRow || playRow.score == null || !playRow.played_at) return null;
    try {
        const { count: better, error: errBetter } = await supabase
            .from('public_plays')
            .select('id', { count: 'exact', head: true })
            .eq('share_code', gs.shareCode)
            .or(`score.gt.${playRow.score},and(score.eq.${playRow.score},played_at.lt.${playRow.played_at})`);
        if (errBetter) throw errBetter;

        const { count: total, error: errTotal } = await supabase
            .from('public_plays')
            .select('id', { count: 'exact', head: true })
            .eq('share_code', gs.shareCode);
        if (errTotal) throw errTotal;

        return { rank: (better || 0) + 1, total: total || 0 };
    } catch (err) {
        console.warn('Não foi possível calcular a colocação no ranking:', err.message);
        return null;
    }
}

// ─── Ranking ──────────────────────────────────────────────────────────────────
async function showRanking() {
    document.getElementById('modal-solution-play').style.display = 'none';
    showScreen('ranking');

    document.getElementById('ranking-game-name').innerText = gs.game.name || 'Jogo';

    const r = gs.currentResult;
    if (r) {
        const icon = r.won ? 'fa-trophy text-amber-400' : 'fa-face-sad-tear text-slate-400';
        const bg = r.won ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-50 border-slate-200';
        const txtColor = r.won ? 'text-emerald-600' : 'text-slate-500';
        const rankLine = r.rank
            ? `<p class="text-sm font-black ${r.won ? 'text-emerald-700' : 'text-slate-600'} mt-1"><i class="fa-solid fa-ranking-star mr-1"></i>Você ficou em ${r.rank}º lugar${r.totalPlayers ? ' de ' + r.totalPlayers : ''}</p>`
            : '';
        document.getElementById('player-result').innerHTML = `
            <div class="${bg} border rounded-2xl p-4 text-center mb-4">
                <i class="fa-solid ${icon} text-2xl mb-2"></i>
                <p class="text-sm font-black text-slate-700">${r.won ? 'Parabéns, ' + escapeHtml(gs.playerName) + '!' : 'Boa tentativa, ' + escapeHtml(gs.playerName) + '!'}</p>
                <p class="text-3xl font-black ${txtColor} my-1">${r.score} <span class="text-lg">pts</span></p>
                <p class="text-sm text-slate-500">${r.attemptsUsed} tentativa${r.attemptsUsed !== 1 ? 's' : ''} usada${r.attemptsUsed !== 1 ? 's' : ''} &bull; Nível ${gs.currentDifficulty} &bull; Código: ${gs.currentCodeSize} cartas</p>
                ${rankLine}
            </div>
        `;
    }

    const list = document.getElementById('ranking-list');
    list.innerHTML = '<p class="text-slate-400 text-sm text-center py-4"><i class="fa-solid fa-circle-notch fa-spin mr-2"></i>Carregando...</p>';

    try {
        const { data, error } = await supabase
            .from('public_plays')
            .select('*')
            .eq('share_code', gs.shareCode)
            .order('score', { ascending: false })
            .order('played_at', { ascending: true })
            .limit(20);

        if (error) throw error;

        if (!data || data.length === 0) {
            list.innerHTML = '<p class="text-slate-400 text-sm text-center py-8">Ninguém jogou ainda. Seja o primeiro!</p>';
            return;
        }

        // Destaca o jogador atual na posição em que aparece
        const currentPlayerName = gs.playerName.toLowerCase();
        list.innerHTML = data.map((play, idx) => {
            const isCurrentPlayer = play.player_name.toLowerCase() === currentPlayerName;
            const rankColors = idx === 0 ? 'bg-amber-50 border-amber-200' : 'bg-white border-slate-100';
            const medalIcon = idx === 0
                ? '<i class="fa-solid fa-medal text-amber-400"></i>'
                : idx === 1
                ? '<i class="fa-solid fa-medal text-slate-400"></i>'
                : idx === 2
                ? '<i class="fa-solid fa-medal text-amber-700"></i>'
                : `<span class="text-sm font-black text-slate-500">${idx + 1}</span>`;
            const placeColor = idx === 0 ? 'text-amber-500' : idx === 1 ? 'text-slate-400' : 'text-amber-700';
            const placeLabel = idx < 3
                ? `<span class="text-[8px] font-black uppercase tracking-wide ${placeColor}">${idx + 1}º lugar</span>`
                : '';
            return `
                <div class="flex items-center gap-3 p-3 rounded-2xl ${rankColors} border ${isCurrentPlayer ? 'ring-2 ring-emerald-400' : ''}">
                    <div class="flex flex-col items-center gap-0.5 shrink-0">
                        <div class="w-8 h-8 rounded-full flex items-center justify-center ${idx < 3 ? '' : 'bg-slate-100'}">${medalIcon}</div>
                        ${placeLabel}
                    </div>
                    <div class="flex-1 min-w-0">
                        <p class="font-bold text-slate-800 truncate text-sm">${escapeHtml(play.player_name)}${isCurrentPlayer ? ' <span style="color:#047857;font-size:calc(10px * var(--play-font-scale));">(você)</span>' : ''}</p>
                        <p class="text-[11px] text-slate-400">${play.attempts_used} tentativa${play.attempts_used !== 1 ? 's' : ''} &bull; Nível ${play.difficulty_level} &bull; ${play.code_size} cartas${play.won ? '' : ' &bull; não acertou o código'}</p>
                        <p class="text-[11px] text-slate-400">${formatDateTimeBR(play.played_at)}</p>
                    </div>
                    <span class="font-black ${play.won ? 'text-emerald-600' : 'text-slate-400'} text-lg shrink-0">${play.score}</span>
                </div>
            `;
        }).join('');
    } catch (err) {
        console.error('Erro ao carregar ranking:', err);
        list.innerHTML = '<p class="text-red-400 text-sm text-center">Erro ao carregar ranking. Tente novamente.</p>';
    }
}

// ─── Reiniciar jogo ───────────────────────────────────────────────────────────
function restartGame() {
    document.getElementById('modal-solution-play').style.display = 'none';
    replayGame();
}

// ─── Inicialização ─────────────────────────────────────────────────────────────
async function init() {
    gs.shareCode = new URLSearchParams(window.location.search).get('code') || '';

    if (!gs.shareCode) {
        document.getElementById('error-message').innerText = 'Nenhum código de jogo foi fornecido na URL. Verifique o link.';
        showScreen('error');
        return;
    }

    try {
        const { data, error } = await supabase
            .from('jogos')
            .select('*')
            .eq('share_code', gs.shareCode)
            .single();

        if (error || !data) throw new Error('Jogo não encontrado ou link inválido.');

        // O Descarte a Carta e o Palpite têm páginas públicas próprias.
        if (data.model === 'Descarte a Carta' || data.model === 'Eliminação') {
            window.location.replace(`play-descarte.html${window.location.search}`);
            return;
        }
        if (data.model === 'Palpite') {
            window.location.replace(`play-palpite.html${window.location.search}`);
            return;
        }

        gs.game = {
            ...data,
            frontDesign: data.frontdesign,
            backDesign: data.backdesign,
            disciplineInfo: data.disciplineinfo
        };

        const info = gs.game.disciplineInfo || {};
        document.getElementById('welcome-game-name').innerText = gs.game.name || 'Jogo sem título';
        document.getElementById('welcome-disciplina').innerText = info.disciplina || '-';
        document.getElementById('welcome-conteudo').innerText = info.conteudo || '-';
        document.getElementById('welcome-serie').innerText = info.serie || '-';
        const welcomeAutores = Array.isArray(info.autores) ? info.autores.filter(Boolean) : [];
        document.getElementById('welcome-autores').innerText = welcomeAutores.length > 0 ? welcomeAutores.join(', ') : '-';

        for (let level = 1; level <= 4; level++) {
            const el = document.getElementById(`play-level-desc-${level}`);
            if (el) {
                const text = getLevelDescription(level).fullText;
                el.innerText = `${difficultyRules[level].attempts} tentativas • ${text}`;
            }
        }

        showScreen('welcome');
        document.getElementById('player-name-input').focus();
    } catch (err) {
        console.error(err);
        document.getElementById('error-message').innerText = err.message || 'Erro ao carregar o jogo.';
        showScreen('error');
    }
}

// ─── API global (usada pelos onclick do HTML) ─────────────────────────────────
window.playApp = {
    // Tela de boas-vindas
    startFromWelcome() {
        const input = document.getElementById('player-name-input');
        const name = (input ? input.value : '').trim();
        if (!name) {
            if (input) { input.classList.add('border-red-400'); input.focus(); }
            return;
        }
        if (input) input.classList.remove('border-red-400');
        gs.playerName = name;

        // Atualiza tela de dificuldade
        const nameEl = document.getElementById('diff-player-name');
        if (nameEl) nameEl.innerText = name;

        selectCodeSize(4);
        selectDifficultyLevel(1);
        showScreen('difficulty');
    },

    selectCodeSize,
    selectDifficultyLevel,
    startGame,
    validateGuess,
    removeFromSlot,

    previewCard(cardIdStr) {
        const card = gs.game.cards.find(c => String(c.id) === String(cardIdStr));
        if (card) previewCard(card);
    },

    changeDifficulty() {
        const go = () => showScreen('difficulty');
        if (gs.gameOver || gs.attempts.length === 0) { go(); return; }
        showConfirm('Trocar a dificuldade? A partida atual será perdida.', go);
    },

    askRestart() {
        if (gs.gameOver) { restartGame(); return; }
        showConfirm('Deseja reiniciar? Seu progresso atual será perdido.', restartGame);
    },

    showGameRules() {
        const rulesHtml = gs.game.regra || 'Nenhuma regra definida.';
        const note = `<div style="margin-top:14px;padding:12px 14px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:16px;color:#0c4a6e;"><i class="fa-solid fa-circle-info" style="margin-right:4px;"></i> <strong>Atenção:</strong> Nem toda carta correta do banco faz parte do Código Secreto desta partida. Existem outras cartas certas sobre o tema que não foram sorteadas para esta senha — o desafio é descobrir exatamente quais cartas e em qual ordem compõem o código secreto sorteado.</div>`;
        showNotification(rulesHtml + note, 'Regras do Jogo');
    },
    showObjetivo() { showNotification(gs.game.objetivo || 'Nenhum objetivo definido.', 'Objetivo'); },
    showExplicacao() { showNotification(((e) => e.includes('<') ? e : e.replace(/\n/g, '<br>'))(gs.game.explicacao || '') || 'Nenhuma explicação.', 'Como Jogar'); },

    closeNotificationPlay() { document.getElementById('modal-notification-play').style.display = 'none'; },
    closePreviewPlay() { document.getElementById('modal-preview-play').style.display = 'none'; },
    closeSolutionPlay() { document.getElementById('modal-solution-play').style.display = 'none'; },

    confirmPlay() {
        document.getElementById('modal-confirm-play').style.display = 'none';
        if (confirmCallback) { confirmCallback(); confirmCallback = null; }
    },
    cancelPlay() {
        document.getElementById('modal-confirm-play').style.display = 'none';
        confirmCallback = null;
    },

    showRanking,
    restartGame,
    goToWelcome() { showScreen('welcome'); },

    increaseFontSize() {
        if (fontScaleIndex < FONT_SCALES.length - 1) {
            fontScaleIndex++;
            applyFontScale();
        }
    },
    decreaseFontSize() {
        if (fontScaleIndex > 0) {
            fontScaleIndex--;
            applyFontScale();
        }
    }
};

// Aplica a preferência de tamanho de fonte salva assim que o módulo carrega —
// script type="module" é adiado (defer-like), então o DOM já existe aqui, antes
// mesmo do DOMContentLoaded disparar init(). Evita flash de texto no tamanho padrão.
loadFontScale();

document.addEventListener('DOMContentLoaded', init);
