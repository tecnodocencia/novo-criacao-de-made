// js/games/palpite/review.js
// Tela da Revisão para o modelo Palpite: dados gerais + cada assunto com as
// palavras secretas (carta revelada, como aparece no fim da rodada) e as
// dicas de cada uma.
import { isWordComplete, pointsTable, hasLoseTurn, slotCount, plainText, clueToHtml } from './model.js?v=5';
import { wordCardHtml, escapeHtml } from './cards.js?v=6';
import { applyCardFontScale } from '../../core/cardStyle.js?v=2';

const SUBJECT_TONES = ['palpite-tone-0', 'palpite-tone-1', 'palpite-tone-2', 'palpite-tone-3'];

export const reviewMethods = {
    populateReviewStep: function() {
        if (!this.state.editingGame) return;
        const eg = this.state.editingGame;

        const setSpan = (id, text) => {
            const el = document.getElementById(id);
            if (el) el.innerText = text || '-';
        };
        const setHtml = (id, html) => {
            const el = document.getElementById(id);
            if (el) el.innerHTML = html || '-';
        };

        setSpan('review-game-name', eg.name);
        setSpan('review-game-model', eg.model);
        setSpan('review-game-disciplina', eg.disciplineInfo.disciplina);
        setSpan('review-game-conteudo', eg.disciplineInfo.conteudo);
        setSpan('review-game-serie', eg.disciplineInfo.serie);
        setSpan('review-game-autores', (eg.disciplineInfo.autores || []).join(', ') || 'Nenhum');

        setHtml('review-game-enunciado', eg.enunciado);
        const rEl = document.getElementById('review-game-regra'); if (rEl) rEl.innerHTML = eg.regra || '-';
        const oEl = document.getElementById('review-game-objetivo'); if (oEl) oEl.innerHTML = eg.objetivo || '-';
        setHtml('review-game-explicacao', this.richTextHtml(eg.explicacao));

        document.getElementById('review-preview-front').src = eg.frontDesign || 'imagens/frente/frente01.png';
        document.getElementById('review-preview-back').src = eg.backDesign || 'imagens/verso/Cópia de Trás da Carta - Matemática 1.png';

        const grid = document.getElementById('review-cards-grid');
        grid.innerHTML = '';
        const cards = eg.cards || {};
        const n = Number(cards.numDicas) || 5;
        const subjects = Array.isArray(cards.subjects) ? cards.subjects : [];
        const totalWords = subjects.reduce((sum, s) => sum + (s.words || []).filter(w => isWordComplete(w, n)).length, 0);

        const summary = document.createElement('div');
        summary.className = 'col-span-full rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 space-y-2';
        const pts = pointsTable(n);
        summary.innerHTML = `
            <p class="font-bold text-center">
                Área: <span class="text-slate-900">${escapeHtml(cards.area || '-')}</span> &bull;
                ${subjects.length} assuntos &bull; ${totalWords} palavras &bull; ${n} dicas por palavra
                ${hasLoseTurn(n) ? `&bull; ${slotCount(n)} números por rodada (com "Perder a vez")` : ''}
            </p>
            <p class="text-xs text-center text-slate-500">Pontos por palavra: ${pts.map((p, i) => `${i + 1}ª dica ${p}`).join(' · ')} · não acertou 0. O computador fica com 10 menos os pontos do aluno.</p>`;
        grid.appendChild(summary);

        subjects.forEach((subject, sIdx) => {
            const section = document.createElement('div');
            section.className = `col-span-full palpite-review-subject ${SUBJECT_TONES[sIdx % SUBJECT_TONES.length]}`;
            const words = (subject.words || []);
            section.innerHTML = `
                <p class="palpite-review-subject-title"><span>Assunto ${sIdx + 1}</span> ${escapeHtml(subject.name || '-')}</p>
                <div class="palpite-review-words">
                    ${words.map(w => `
                        <div class="palpite-review-word ${isWordComplete(w, n) ? '' : 'is-incomplete'}">
                            ${wordCardHtml(eg, { area: cards.area, subject: subject.name, word: w.word || '—', countLabel: `${n} dicas`, extraClass: 'is-small' })}
                            <div class="min-w-0 flex-1">
                                <ol class="palpite-review-clues">
                                    ${(w.clues || []).slice(0, n).map((c, i) => `<li><span>${i + 1}</span><div class="palpite-review-clue-text">${plainText(c) ? clueToHtml(c) : '<em class="text-amber-700">Dica não preenchida</em>'}</div></li>`).join('')}
                                </ol>
                                ${(w.alternatives || []).length ? `<p class="text-[11px] text-slate-500 mt-2"><strong>Também aceita:</strong> ${w.alternatives.map(escapeHtml).join(', ')}</p>` : ''}
                            </div>
                        </div>`).join('')}
                </div>`;
            grid.appendChild(section);
        });
        applyCardFontScale(eg, grid);
    }
};
