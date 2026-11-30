// js/games/palpite/cards.js
// Desenho das cartas do Palpite, usado pela partida (player.js), pela prévia
// do bloco Criação de Cartas (editorCartas.js) e pela Revisão (review.js) —
// os três mostram exatamente a mesma carta. Estilos em css/palpite.css.
// Frente e verso seguem o bloco Aparência (imagem, zoom/posição e cor de
// fundo, ver js/core/cardStyle.js) no modo 'fit' (imagem inteira, sem cortes).
import { getCardVisual, cardBgCss } from '../../core/cardStyle.js?v=2';
import { clueToHtml } from './model.js?v=2';

export const DEFAULT_FRONT = 'imagens/frente/frente01.png';
export const DEFAULT_BACK = 'imagens/verso/Cópia de Trás da Carta - Matemática 1.png';

export function escapeHtml(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export function frontCss(game) {
    return cardBgCss(game?.frontDesign || DEFAULT_FRONT, getCardVisual(game).front, 'fit');
}

export function backCss(game) {
    return cardBgCss(game?.backDesign || DEFAULT_BACK, getCardVisual(game).back, 'fit');
}

// Carta da palavra secreta: área, assunto sorteado, "?" (ou a palavra, quando
// revelada) e quantas dicas a palavra tem.
export function wordCardHtml(game, { area, subject, word = null, countLabel = '', extraClass = '', id = '' } = {}) {
    const revealed = word !== null && word !== undefined;
    return `
        <div ${id ? `id="${id}"` : ''} class="pl-word-card ${extraClass}" style="${frontCss(game)}">
            <div class="pl-word-card-inner">
                ${area ? `<span class="pl-word-area">${escapeHtml(area)}</span>` : ''}
                <span class="pl-word-subject">${escapeHtml(subject || 'Assunto')}</span>
                <span class="pl-word-secret ${revealed ? 'is-revealed' : ''}">${revealed ? escapeHtml(word) : '?'}</span>
                ${countLabel ? `<span class="pl-word-count">${escapeHtml(countLabel)}</span>` : ''}
            </div>
        </div>`;
}

// Conteúdo da face virada para cima ("Dica N" ou "Perdeu a vez").
export function clueFaceHtml(number, isLose) {
    return isLose
        ? `<i class="fa-solid fa-ban"></i><span>Perdeu a vez</span>`
        : `<i class="fa-solid fa-lightbulb"></i><span>Dica ${number}</span>`;
}

// Carta numerada de dica. Virada para baixo mostra o verso escolhido em
// Aparência com o número (e a face fica vazia até virar: o que há nela só é
// decidido na hora, ver fillClueFace); virada para cima mostra "Dica" ou
// "Perdeu a vez".
export function clueCardHtml(game, { number, state = 'down', isLose = false, index = 0, slot = null, disabled = false } = {}) {
    const flipped = state === 'up';
    const face = flipped ? clueFaceHtml(number, isLose) : '';
    const label = flipped
        ? (isLose ? `Número ${number}: Perder a vez` : `Dica ${number}, já revelada`)
        : `Revelar a dica número ${number}`;
    return `
        <button type="button" class="pl-clue-card ${flipped ? 'is-flipped' : ''} ${isLose ? 'is-lose' : ''}" style="--i:${index}"
            ${slot !== null ? `data-slot="${slot}"` : ''} ${disabled || flipped ? 'disabled' : ''} aria-label="${label}" title="${label}">
            <span class="pl-clue-inner">
                <span class="pl-clue-back" style="${backCss(game)}"><span class="pl-clue-number">${number}</span></span>
                <span class="pl-clue-front">${face}</span>
            </span>
        </button>`;
}

// Vira uma carta já desenhada (animação pelo CSS .is-flipped).
export function fillClueFace(btn, number, isLose) {
    if (!btn) return;
    const face = btn.querySelector('.pl-clue-front');
    if (face) face.innerHTML = clueFaceHtml(number, isLose);
    btn.classList.toggle('is-lose', !!isLose);
    btn.classList.add('is-flipped');
    btn.disabled = true;
    const label = isLose ? `Número ${number}: Perder a vez` : `Dica ${number}, já revelada`;
    btn.title = label;
    btn.setAttribute('aria-label', label);
}

// Dica revelada (HTML com a formatação do professor: negrito, cor, símbolos).
export function revealedClueHtml({ number, html, isNew = false }) {
    return `
        <li class="pl-revealed-item ${isNew ? 'is-new' : ''}">
            <span class="pl-revealed-num">${number}</span>
            <span class="pl-revealed-text">${clueToHtml(html)}</span>
        </li>`;
}
