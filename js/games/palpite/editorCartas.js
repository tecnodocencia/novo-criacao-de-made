// js/games/palpite/editorCartas.js
// Bloco "Criação de Cartas" do editor para o modelo Palpite: área, número de
// dicas (5 a 10, igual para todas as palavras), 4 assuntos com pelo menos 2
// palavras secretas cada, e as dicas de cada palavra (modal
// #modal-palpite-word, estático em index.html). Ver model.js para as regras.
import {
    SUBJECT_COUNT, MIN_WORDS_PER_SUBJECT, MAX_WORDS_PER_SUBJECT, MIN_DICAS, MAX_DICAS, MIN_MATCH_WORDS,
    normalizeAnswer, isWordComplete, newWord, pointsTable, hasLoseTurn, slotCount, plainText, clueToHtml, getExampleCards,
    refreshAutoTexts, textInputs
} from './model.js?v=3';
import { wordCardHtml, clueCardHtml, revealedClueHtml, escapeHtml } from './cards.js?v=4';
import { getCardVisual, applyCardFontScale } from '../../core/cardStyle.js?v=2';

const SUBJECT_LABELS = ['Assunto 1', 'Assunto 2', 'Assunto 3', 'Assunto 4'];

function cardsOf(app) {
    const eg = app.state.editingGame;
    return eg && eg.cards && Array.isArray(eg.cards.subjects) ? eg.cards : null;
}

// Jogos salvos antes de algum campo existir (ou com dados incompletos) são
// completados aqui, para o editor nunca quebrar.
function ensureShape(cards) {
    if (!cards.subjects) cards.subjects = [];
    while (cards.subjects.length < SUBJECT_COUNT) cards.subjects.push({ id: `s-${Date.now()}-${cards.subjects.length}`, name: '', words: [] });
    cards.numDicas = Math.min(MAX_DICAS, Math.max(MIN_DICAS, Number(cards.numDicas) || MIN_DICAS));
    cards.subjects.forEach(s => {
        if (!Array.isArray(s.words)) s.words = [];
        s.words.forEach(w => {
            if (!Array.isArray(w.clues)) w.clues = [];
            while (w.clues.length < MAX_DICAS) w.clues.push('');
            if (!Array.isArray(w.alternatives)) w.alternatives = [];
        });
    });
    return cards;
}

// Barra de formatação de um campo de dica: a mesma dos outros campos de texto
// rico do MADE (negrito, itálico, sublinhado, cor da letra, borracha) mais o
// painel de símbolos Ω (ver toggleSymbolPicker em js/core/utils.js).
function richToolbarHtml(id) {
    return `
        <div class="richtext-toolbar">
            <button type="button" onclick="app.toggleBold('${id}')" class="richtext-btn" title="Negrito"><i class="fa-solid fa-bold"></i></button>
            <button type="button" onclick="app.toggleItalic('${id}')" class="richtext-btn" title="Itálico"><i class="fa-solid fa-italic"></i></button>
            <button type="button" onclick="app.toggleUnderline('${id}')" class="richtext-btn" title="Sublinhado"><i class="fa-solid fa-underline"></i></button>
            <span class="richtext-divider"></span>
            <button type="button" onclick="app.applyTextColor('${id}')" class="richtext-btn richtext-color-apply" title="Pintar o texto selecionado com esta cor da letra"><span class="richtext-color-a">A</span></button><button type="button" onclick="app.openTextColorPicker('${id}', this)" class="richtext-btn richtext-color-caret" title="Escolher a cor da letra (qualquer cor)"><i class="fa-solid fa-palette"></i><span class="richtext-color-label">Cor da letra</span><i class="fa-solid fa-chevron-down richtext-caret"></i></button>
            <button type="button" onclick="app.removeRedFromSelection('${id}')" class="richtext-btn" title="Remover a cor do texto selecionado"><i class="fa-solid fa-eraser"></i></button>
            <span class="richtext-divider"></span>
            <button type="button" onclick="app.toggleSymbolPicker('${id}', this)" class="richtext-btn" title="Inserir símbolo ou fórmula"><span class="richtext-omega">Ω</span><i class="fa-solid fa-chevron-down richtext-caret"></i></button>
        </div>`;
}

// Depois de mudar área, assuntos ou número de dicas: os textos do jogo que
// ainda são automáticos (Regra, Objetivo, Enunciado, Explicação) acompanham.
function syncTexts(app, before) {
    const eg = app.state.editingGame;
    if (refreshAutoTexts(eg, before)) app.fillTextFields(eg);
}

const check = (ok, text) => `<li class="flex items-center gap-2 ${ok ? 'text-emerald-700' : 'text-amber-800'}"><i class="fa-solid ${ok ? 'fa-circle-check' : 'fa-circle-exclamation'}"></i><span>${text}</span></li>`;

export const editorCartasMethods = {
    renderEditorGrid: function() {
        const cards = cardsOf(this);
        if (!cards) return;
        ensureShape(cards);
        const n = cards.numDicas;

        const areaInput = document.getElementById('palpite-area');
        if (areaInput && areaInput.value !== (cards.area || '')) areaInput.value = cards.area || '';

        // Número de dicas (5 a 10)
        const numWrap = document.getElementById('palpite-numdicas');
        if (numWrap) {
            numWrap.innerHTML = Array.from({ length: MAX_DICAS - MIN_DICAS + 1 }, (_, i) => MIN_DICAS + i).map(v => `
                <button type="button" role="radio" aria-checked="${v === n}" onclick="app.palpiteSetNumDicas(${v})"
                    class="palpite-num-btn ${v === n ? 'is-active' : ''}" title="Cada palavra terá ${v} dicas.">${v}</button>`).join('');
        }
        const numHint = document.getElementById('palpite-numdicas-hint');
        if (numHint) {
            numHint.innerHTML = hasLoseTurn(n)
                ? `Cada palavra terá <strong>${n} dicas</strong>. Com mais de 5 dicas, a rodada também tem uma casa <strong>"Perder a vez"</strong>, sorteada entre os números (${slotCount(n)} números no total).`
                : `Cada palavra terá <strong>${n} dicas</strong>.`;
        }

        // Tabela de pontos
        const table = document.getElementById('palpite-points-table');
        if (table) {
            const pts = pointsTable(n);
            table.innerHTML = pts.map((p, i) => `
                <div class="palpite-points-chip" title="Acertou depois da ${i + 1}ª escolha: ${p} ponto${p === 1 ? '' : 's'} para o aluno e ${10 - p} para o computador.">
                    <span class="palpite-points-step">${i + 1}ª dica</span>
                    <span class="palpite-points-you">${p} pt${p === 1 ? '' : 's'}</span>
                    <span class="palpite-points-cpu"><i class="fa-solid fa-robot"></i> ${10 - p}</span>
                </div>`).join('') + `
                <div class="palpite-points-chip is-miss" title="Não acertou depois de todas as dicas: 0 ponto para o aluno e 10 para o computador.">
                    <span class="palpite-points-step">Não acertou</span>
                    <span class="palpite-points-you">0 pt</span>
                    <span class="palpite-points-cpu"><i class="fa-solid fa-robot"></i> 10</span>
                </div>`;
        }
        const loseNote = document.getElementById('palpite-lose-turn-note');
        if (loseNote) {
            loseNote.classList.toggle('hidden', !hasLoseTurn(n));
            loseNote.innerHTML = `<i class="fa-solid fa-ban mr-1"></i> "Perder a vez" também conta como uma escolha: quem tirar esse número fica sem dica e sem palpite nessa vez, e a palavra passa a valer menos.`;
        }

        // Assuntos e palavras
        let readyTotal = 0;
        const seen = new Map();
        cards.subjects.forEach(s => s.words.forEach(w => {
            const key = normalizeAnswer(w.word);
            if (key) seen.set(key, (seen.get(key) || 0) + 1);
        }));

        cards.subjects.slice(0, SUBJECT_COUNT).forEach((subject, sIdx) => {
            const nameInput = document.getElementById(`palpite-subject-${sIdx}-name`);
            if (nameInput && nameInput.value !== (subject.name || '')) nameInput.value = subject.name || '';

            const grid = document.getElementById(`palpite-subject-${sIdx}-words`);
            if (grid) {
                grid.innerHTML = '';
                subject.words.forEach((word, wIdx) => {
                    const filledClues = word.clues.slice(0, n).filter(c => plainText(c)).length;
                    const complete = isWordComplete(word, n);
                    const duplicated = (seen.get(normalizeAnswer(word.word)) || 0) > 1;
                    if (complete) readyTotal++;
                    const chip = document.createElement('div');
                    chip.className = `palpite-word-chip ${complete ? 'is-complete' : ''} ${word.word ? '' : 'is-empty'} ${duplicated ? 'is-duplicated' : ''}`;
                    chip.title = 'Clique para editar a palavra e as dicas.';
                    chip.tabIndex = 0;
                    chip.setAttribute('role', 'button');
                    chip.onclick = () => this.palpiteOpenWordModal(sIdx, wIdx);
                    chip.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.palpiteOpenWordModal(sIdx, wIdx); } };
                    chip.innerHTML = `
                        <button type="button" data-role="remove" title="Remover esta palavra" aria-label="Remover esta palavra" class="palpite-word-remove"><i class="fa-solid fa-xmark"></i></button>
                        ${word.word
                            ? `<span class="palpite-word-text">${escapeHtml(word.word)}</span>`
                            : `<i class="fa-solid fa-plus text-xl text-slate-300"></i><span class="text-[10px] font-bold text-slate-400 mt-1">CLIQUE PARA ESCREVER</span>`}
                        <span class="palpite-word-badge ${filledClues === n ? 'is-ok' : ''}"><i class="fa-solid fa-lightbulb"></i> ${filledClues}/${n} dicas</span>
                        ${duplicated ? '<span class="palpite-word-dup">Palavra repetida</span>' : ''}`;
                    chip.querySelector('[data-role="remove"]').onclick = (e) => {
                        e.stopPropagation();
                        this.palpiteRemoveWord(sIdx, wIdx);
                    };
                    grid.appendChild(chip);
                });
            }

            const addBtn = document.getElementById(`palpite-subject-${sIdx}-add`);
            if (addBtn) addBtn.disabled = subject.words.length >= MAX_WORDS_PER_SUBJECT;

            const hint = document.getElementById(`palpite-subject-${sIdx}-hint`);
            if (hint) {
                const complete = subject.words.filter(w => isWordComplete(w, n)).length;
                const name = (subject.name || '').trim();
                hint.innerHTML = `<ul class="palpite-checklist">
                    ${check(!!name, name ? `Nome: ${escapeHtml(name)}` : 'Falta dar um nome ao assunto')}
                    ${check(subject.words.length >= MIN_WORDS_PER_SUBJECT, `${subject.words.length} palavra${subject.words.length === 1 ? '' : 's'} (mínimo ${MIN_WORDS_PER_SUBJECT})`)}
                    ${check(subject.words.length > 0 && complete === subject.words.length, `${complete} de ${subject.words.length} com a palavra e as ${n} dicas preenchidas`)}
                </ul>`;
            }
        });

        const totalEl = document.getElementById('palpite-total-words');
        if (totalEl) totalEl.innerText = String(readyTotal);

        this.renderCardsPreview();
    },

    // Prévia: a carta da palavra secreta e as cartas numeradas, como ficam na
    // partida (frente/verso/zoom de Aparência e o tamanho da letra).
    renderCardsPreview: function() {
        const eg = this.state.editingGame;
        const cards = cardsOf(this);
        const box = document.getElementById('cards-final-preview');
        if (!eg || !cards || !box) return;
        ensureShape(cards);

        const pct = Math.round(getCardVisual(eg).fontScale * 100);
        const fontInput = document.getElementById('card-font-scale');
        if (fontInput && Number(fontInput.value) !== pct) fontInput.value = pct;
        const fontLabel = document.getElementById('card-font-scale-value');
        if (fontLabel) fontLabel.innerText = `${pct}%`;

        const n = cards.numDicas;
        const subject = cards.subjects.find(s => (s.name || '').trim()) || cards.subjects[0];
        const word = subject?.words.find(w => plainText(w.clues[0])) || subject?.words[0];
        const sampleClues = (word?.clues || []).slice(0, n).filter(c => plainText(c));
        const total = slotCount(n);
        const loseAt = hasLoseTurn(n) ? 2 : -1;

        const clueCards = Array.from({ length: total }, (_, i) => clueCardHtml(eg, {
            number: i + 1,
            state: i < 2 || i === loseAt ? 'up' : 'down',
            isLose: i === loseAt,
            index: i
        })).join('');

        box.innerHTML = `
            <div class="pl-preview">
                ${wordCardHtml(eg, {
                    area: cards.area || 'Área',
                    subject: (subject?.name || '').trim() || 'Assunto',
                    countLabel: `${n} dicas`
                })}
                <div class="pl-preview-side">
                    <div class="pl-clue-cards is-static">${clueCards}</div>
                    <ol class="pl-revealed">
                        ${revealedClueHtml({ number: 2, html: sampleClues[1] || 'Aqui aparece o texto da dica que o aluno escolheu.' })}
                        ${revealedClueHtml({ number: 1, html: sampleClues[0] || 'Cada número revela uma dica diferente da palavra secreta.' })}
                    </ol>
                </div>
            </div>`;
        applyCardFontScale(eg, box);
    },

    palpiteUpdateArea: function(event) {
        const cards = cardsOf(this);
        if (!cards) return;
        const before = textInputs(cards);
        cards.area = event.target.value;
        syncTexts(this, before);
        this.renderCardsPreview();
        this.scheduleAutoSave();
    },

    palpiteSetNumDicas: function(value) {
        const cards = cardsOf(this);
        if (!cards) return;
        const before = textInputs(cards);
        cards.numDicas = Math.min(MAX_DICAS, Math.max(MIN_DICAS, Number(value) || MIN_DICAS));
        syncTexts(this, before);
        this.renderEditorGrid();
        this.saveNow();
    },

    palpiteUpdateSubjectName: function(sIdx, event) {
        const cards = cardsOf(this);
        if (!cards) return;
        const before = textInputs(ensureShape(cards));
        cards.subjects[sIdx].name = event.target.value;
        syncTexts(this, before);
        this.renderEditorGrid();
        this.scheduleAutoSave();
    },

    palpiteAddWord: function(sIdx) {
        const cards = cardsOf(this);
        if (!cards) return;
        const subject = ensureShape(cards).subjects[sIdx];
        if (subject.words.length >= MAX_WORDS_PER_SUBJECT) {
            this.showNotification(`Cada assunto pode ter no máximo ${MAX_WORDS_PER_SUBJECT} palavras.`);
            return;
        }
        subject.words.push(newWord());
        this.renderEditorGrid();
        this.saveNow();
        this.palpiteOpenWordModal(sIdx, subject.words.length - 1);
    },

    palpiteRemoveWord: function(sIdx, wIdx) {
        const cards = cardsOf(this);
        if (!cards) return;
        const subject = cards.subjects[sIdx];
        if (subject.words.length <= MIN_WORDS_PER_SUBJECT) {
            this.showNotification(`Cada assunto precisa de pelo menos ${MIN_WORDS_PER_SUBJECT} palavras.`);
            return;
        }
        const remove = () => {
            subject.words.splice(wIdx, 1);
            this.renderEditorGrid();
            this.saveNow();
        };
        const word = subject.words[wIdx];
        if (word && (word.word || word.clues.some(c => plainText(c)))) {
            this.showConfirm('Remover palavra', `Remover "${word.word || 'esta palavra'}" e as dicas dela?`, remove);
        } else {
            remove();
        }
    },

    palpiteOpenWordModal: function(sIdx, wIdx) {
        const cards = cardsOf(this);
        if (!cards) return;
        ensureShape(cards);
        const subject = cards.subjects[sIdx];
        const word = subject?.words[wIdx];
        if (!word) return;
        this.state.palpiteSelected = { sIdx, wIdx };
        const n = cards.numDicas;

        document.getElementById('palpite-word-modal-subject').innerText = (subject.name || '').trim() || SUBJECT_LABELS[sIdx];
        document.getElementById('palpite-word-modal-word').value = word.word || '';
        document.getElementById('palpite-word-modal-alternatives').value = (word.alternatives || []).join(', ');
        document.getElementById('palpite-word-modal-count').innerText = `${n} dicas`;
        // O painel Ω pode estar dentro de um campo de dica da vez anterior:
        // volta para casa antes de redesenhar os campos.
        this.parkSymbolPicker();
        document.getElementById('palpite-word-modal-clues').innerHTML = Array.from({ length: n }, (_, i) => `
            <div class="palpite-clue-field">
                <span class="palpite-clue-field-num">${i + 1}</span>
                <div class="richtext-field">
                    ${richToolbarHtml(`palpite-clue-${i}`)}
                    <div id="palpite-clue-${i}" data-clue="${i}" contenteditable="true" data-placeholder="Escreva a dica ${i + 1}" title="Dica ${i + 1} desta palavra." class="richtext-editable palpite-clue-editable" style="white-space: pre-wrap; word-wrap: break-word;">${plainText(word.clues[i]) ? clueToHtml(word.clues[i]) : ''}</div>
                </div>
            </div>`).join('');
        document.getElementById('modal-palpite-word').style.display = 'flex';
        setTimeout(() => document.getElementById('palpite-word-modal-word')?.focus(), 50);
    },

    palpiteCloseWordModal: function() {
        this.parkSymbolPicker();
        document.getElementById('modal-palpite-word').style.display = 'none';
        this.state.palpiteSelected = null;
    },

    palpiteSaveWordModal: function() {
        const cards = cardsOf(this);
        const sel = this.state.palpiteSelected;
        if (!cards || !sel) return;
        const word = cards.subjects[sel.sIdx]?.words[sel.wIdx];
        if (!word) return;

        const text = document.getElementById('palpite-word-modal-word').value.trim();
        if (!normalizeAnswer(text)) {
            this.showNotification('Escreva a palavra secreta (com pelo menos uma letra ou número).');
            return;
        }
        word.word = text;
        word.alternatives = document.getElementById('palpite-word-modal-alternatives').value
            .split(/[,;\n]/).map(a => a.trim()).filter(a => normalizeAnswer(a));
        document.querySelectorAll('#palpite-word-modal-clues [data-clue]').forEach(el => {
            // Dica com formatação (HTML). Campo apagado (sobra <br>) vira vazio.
            word.clues[Number(el.dataset.clue)] = plainText(el.innerHTML) ? el.innerHTML.trim() : '';
        });

        this.palpiteCloseWordModal();
        this.renderEditorGrid();
        this.saveNow();
        if (!isWordComplete(word, cards.numDicas)) {
            this.showNotification(`A palavra foi salva, mas ainda faltam dicas: cada palavra precisa das ${cards.numDicas} dicas preenchidas para entrar no jogo.`, 'Quase lá');
        }
    },

    palpiteFillExample: function() {
        const cards = cardsOf(this);
        if (!cards) return;
        const apply = () => {
            const before = textInputs(this.state.editingGame.cards);
            this.state.editingGame.cards = getExampleCards();
            syncTexts(this, before);
            this.renderEditorGrid();
            this.saveNow();
            this.showNotification('Exemplo de Matemática carregado: 4 assuntos, 8 palavras e 5 dicas para cada uma. Troque pelo seu conteúdo quando quiser.', 'Exemplo pronto');
        };
        const hasContent = (cards.area || '').trim() && cards.area !== 'Matemática'
            || cards.subjects.some(s => (s.name || '').trim() || s.words.some(w => w.word || w.clues.some(c => plainText(c))));
        if (hasContent) {
            this.showConfirm('Usar exemplo', 'O exemplo de Matemática vai substituir a área, os assuntos, as palavras e as dicas que você já escreveu neste bloco. Deseja continuar?', apply);
        } else {
            apply();
        }
    },

    // --- Validação (delegada pelo editor genérico, ver editorShell.js) ---
    validateCreatorCards: function() {
        const cards = cardsOf(this);
        if (!cards) return { valid: false, message: 'Dados das cartas ausentes.' };
        ensureShape(cards);
        const n = cards.numDicas;
        if (!(cards.area || '').trim()) return { valid: false, message: 'Escreva a área do conhecimento (ex.: Matemática).' };

        const seen = new Map();
        for (let i = 0; i < SUBJECT_COUNT; i++) {
            const s = cards.subjects[i];
            const label = (s.name || '').trim();
            if (!label) return { valid: false, message: `Dê um nome ao ${SUBJECT_LABELS[i]}.` };
            if (s.words.length < MIN_WORDS_PER_SUBJECT) {
                return { valid: false, message: `O assunto "${label}" precisa de pelo menos ${MIN_WORDS_PER_SUBJECT} palavras.` };
            }
            for (const w of s.words) {
                if (!normalizeAnswer(w.word)) return { valid: false, message: `Escreva todas as palavras do assunto "${label}".` };
                if (!isWordComplete(w, n)) return { valid: false, message: `Preencha as ${n} dicas da palavra "${w.word}" (${label}).` };
                const key = normalizeAnswer(w.word);
                if (seen.has(key)) return { valid: false, message: `A palavra "${w.word}" aparece duas vezes (${seen.get(key)} e ${label}). Cada palavra secreta precisa ser diferente.` };
                seen.set(key, label);
            }
        }
        if (seen.size < MIN_MATCH_WORDS) return { valid: false, message: `O jogo precisa de pelo menos ${MIN_MATCH_WORDS} palavras completas.` };
        return { valid: true, message: '' };
    },

    isCardsBlockComplete: function() {
        return this.validateCreatorCards().valid;
    }
};
