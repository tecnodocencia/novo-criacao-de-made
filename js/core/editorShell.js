// js/core/editorShell.js
import { dbService } from '../database.js?v=10';
import { getGame } from '../games/registry.js?v=1';
import { getCardVisual, cardBgCss, applyCardBg, FONT_SCALE_MIN, FONT_SCALE_MAX } from './cardStyle.js?v=2';

export const frontDesigns = [
    'imagens/frente/frente01.png',
    'imagens/frente/Cópia de Frente da Carta - Tipo 2.png',
    'imagens/frente/Cópia de Frente da Carta - Tipo 3.png'
];
export const backDesigns = [
    'imagens/verso/Cópia de Trás da carta - Esportes.png',
    'imagens/verso/Cópia de Trás da Carta - Humanas.png',
    'imagens/verso/Cópia de Trás da Carta - Línguas.png',
    'imagens/verso/Cópia de Trás da Carta - Matemática 1.png',
    'imagens/verso/Cópia de Trás da Carta - Matemática 2.png',
    'imagens/verso/Cópia de Trás da Carta - Natureza.png',
    'imagens/verso/Cópia de Trás da Carta Matemática 1 sem moldura.png',
    'imagens/verso/Cópia de Trás da Carta Matemática 2 sem moldura.png',
    'imagens/verso/Cópia de Trás da Carta Natureza sem moldura.png',
    'imagens/verso/Cópia de Trás da Carta Qui Fis.png'
];

// Editor reduzido a 3 telas (state.editingStep 1-3): Dados do Jogo, Blocos de
// Edição (hub 2x2, sub-navegação em state.editingBlock 1-4 / null = hub) e
// Revisão e Teste. Ver PHASE_TITLES/BLOCK_TITLES abaixo para o texto do
// cabeçalho em cada combinação de editingStep/editingBlock.
const PHASE_TITLES = { 1: 'Dados do Jogo', 2: 'Blocos de Edição', 3: 'Revisão e Teste' };
const BLOCK_TITLES = { 1: 'Regras', 2: 'Aparência', 3: 'Enunciado e Feedbacks', 4: 'Criação de Cartas' };

// Cor de fundo do editor: rosa (igual ao resto do sistema) por padrão, mas assume o
// tom do bloco aberto (par do respectivo tile no hub) enquanto ele está ativo.
const DEFAULT_EDITOR_BG = ['bg-[#FFF0D1]'];
const BLOCK_THEME_BG = {
    1: ['bg-[#FDE2B5]'],
    2: ['bg-[#BAF7CE]'],
    3: ['bg-[#B8E7FA]'],
    4: ['bg-[#FCB6D4]']
};
const ALL_EDITOR_BG_CLASSES = Array.from(new Set([...DEFAULT_EDITOR_BG, ...Object.values(BLOCK_THEME_BG).flat()]));
const EDITOR_BG_TARGET_IDS = ['view-creator', 'editor-aside', 'editor-footer'];

// Faixa atrás do texto das cartas (Descarte a Carta), salva em
// disciplineInfo.fundoTexto: 'auto' | 'nenhum' | 'claro' | 'escuro'. Mesma
// regra de resolveTextBackdrop em js/games/descarte/player.js.
const TEXT_BACKDROP_CLASSES = ['descarte-text-nenhum', 'descarte-text-claro', 'descarte-text-escuro'];
function resolveTextBackdrop(game) {
    const mode = game?.disciplineInfo?.fundoTexto;
    if (mode === 'nenhum' || mode === 'claro' || mode === 'escuro') return mode;
    const front = game?.frontDesign || 'imagens/frente/frente01.png';
    return front.startsWith('imagens/frente/') ? 'nenhum' : 'claro';
}

// Escolha de modelo (Tela 1) se ajusta à altura da janela (ver
// fitModelChoices): recalcula quando a janela muda de tamanho.
if (typeof window !== 'undefined') {
    let fitTimer = null;
    window.addEventListener('resize', () => {
        clearTimeout(fitTimer);
        fitTimer = setTimeout(() => window.app?.fitModelChoices?.(), 120);
    });
}

function stripHtml(html) {
    const div = document.createElement('div');
    div.innerHTML = html || '';
    return (div.textContent || div.innerText || '').trim();
}

export const editorShellMethods = {
    newGame: async function(modelName = 'Código Secreto') {
        await this.ensureGamePartialsLoaded(modelName);
        const defaults = getGame(modelName).getDefaultData();
        // Jogo novo: os blocos Regras/Aparência/Enunciado já vêm com textos
        // padrão, mas só ganham o check no hub depois que o professor entra
        // neles (ver isBlockVisited), para não parecer que já foram revisados.
        defaults.disciplineInfo = { ...(defaults.disciplineInfo || {}), blocosVisitados: [] };
        this.state.editingGame = {
            id: "game-" + Date.now(),
            name: "",
            model: modelName,
            ...defaults
        };
        this.state.editingStep = 1;
        this.state.editingBlock = null;
        this.syncEditorUI();
        this.switchView('creator');
    },

    editGame: async function(id) {
        const g = this.state.games.find(x => x.id === id);
        if (!g) return;
        await this.ensureGamePartialsLoaded(g.model || 'Código Secreto');
        this.state.editingGame = JSON.parse(JSON.stringify(g));
        // As 6 primeiras cartas sempre corretas e as 6 últimas sempre
        // distratoras (posição fixa) — normaliza jogos salvos antes dessa
        // regra existir, para o editor nunca mostrar um estado que não é
        // mais possível de configurar. Só se aplica ao Código Secreto —
        // `cards` do Descarte a Carta é um objeto ({attributes:[...]}), não um
        // array, então Array.isArray já protege esse modelo automaticamente.
        if (Array.isArray(this.state.editingGame.cards)) {
            this.state.editingGame.cards.forEach((card, idx) => { card.isCorrect = idx < 6; });
        }
        // Defesa contra jogos salvos antes da coluna is_draft existir (o
        // backfill da migration já cobre o banco, isso só protege contra um
        // objeto em memória de uma sessão que ainda não recarregou).
        if (typeof this.state.editingGame.is_draft === 'undefined') {
            this.state.editingGame.is_draft = false;
        }
        this.state.editingStep = 1;
        this.state.editingBlock = null;
        this.syncEditorUI();
        this.switchView('creator');
    },

    // Os 4 textos do jogo (regra, objetivo, enunciado, explicação) são HTML.
    fillTextFields: function(eg) {
        const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html || ""; };
        set('edit-game-regra', eg.regra);
        set('edit-game-objetivo', eg.objetivo);
        set('edit-game-enunciado', eg.enunciado);
        // Explicações antigas eram texto puro com quebras de linha.
        const expl = eg.explicacao || "";
        set('edit-game-explicacao', expl.includes('<') ? expl : expl.replace(/\n/g, '<br>'));
    },

    // Troca os textos que ainda são o padrão de `fromModel` pelo padrão do modelo
    // atual (textos que o professor já personalizou nunca são tocados). A
    // comparação é pelo texto visível, porque o navegador reescreve o HTML
    // (aspas, estilos) quando o campo é salvo.
    // `prevAuto`: textos automáticos do modelo anterior calculados com os dados
    // que o jogo tinha antes da troca (ex.: Palpite, cujos textos levam os nomes
    // dos assuntos) — também contam como "não personalizados".
    reconcileModelTexts: function(eg, fromModel, prevAuto = null) {
        if (!eg || !eg.model || eg.model === fromModel) return false;
        const plain = (h) => stripHtml(h).replace(/\s+/g, ' ').trim();
        const oldDef = getGame(fromModel).getDefaultData();
        const newDef = getGame(eg.model).getDefaultData();
        let changed = false;
        ['regra', 'objetivo', 'enunciado', 'explicacao'].forEach(k => {
            if (!plain(eg[k]) || plain(eg[k]) === plain(oldDef[k]) || (prevAuto && plain(eg[k]) === plain(prevAuto[k]))) {
                if (eg[k] !== newDef[k]) { eg[k] = newDef[k]; changed = true; }
            }
        });
        // Disciplina, conteúdo e série seguem a mesma regra, juntos: só trocam
        // se os três ainda forem o padrão do modelo anterior. Autores ficam.
        const info = eg.disciplineInfo || {};
        const oldInfo = oldDef.disciplineInfo || {};
        const newInfo = newDef.disciplineInfo || {};
        const isOldDefault = ['disciplina', 'conteudo', 'serie'].every(k => (info[k] || '') === (oldInfo[k] || ''));
        if (isOldDefault && ['disciplina', 'conteudo', 'serie'].some(k => info[k] !== newInfo[k])) {
            eg.disciplineInfo = { ...info, disciplina: newInfo.disciplina, conteudo: newInfo.conteudo, serie: newInfo.serie };
            changed = true;
        }
        return changed;
    },

    // Disciplina, série (selects com opção "Outro") e conteúdo da Tela 1.
    fillDisciplineFields: function(eg) {
        if (!eg.disciplineInfo) eg.disciplineInfo = {};
        const disciplinaSelect = document.getElementById('edit-game-disciplina');
        const serieSelect = document.getElementById('edit-game-serie');
        const discVal = eg.disciplineInfo.disciplina || 'Biologia';
        const serieVal = eg.disciplineInfo.serie || '1º ano';

        const discOption = Array.from(disciplinaSelect.options).find(o => o.value === discVal);
        if (!discOption) {
            document.getElementById('edit-game-disciplina-outro-wrap').classList.remove('hidden');
            document.getElementById('edit-game-disciplina-outro').value = discVal;
            disciplinaSelect.value = 'Outro';
        } else {
            disciplinaSelect.value = discVal;
            document.getElementById('edit-game-disciplina-outro-wrap').classList.add('hidden');
        }

        const serieOption = Array.from(serieSelect.options).find(o => o.value === serieVal);
        if (!serieOption) {
            document.getElementById('edit-game-serie-outro-wrap').classList.remove('hidden');
            document.getElementById('edit-game-serie-outro').value = serieVal;
            serieSelect.value = 'Outro';
        } else {
            serieSelect.value = serieVal;
            document.getElementById('edit-game-serie-outro-wrap').classList.add('hidden');
        }

        if (document.getElementById('edit-game-conteudo')) document.getElementById('edit-game-conteudo').value = eg.disciplineInfo.conteudo || "";
    },

    syncEditorUI: function() {
        if (!this.state.editingGame) return;
        const eg = this.state.editingGame;

        if (!eg.disciplineInfo) { eg.disciplineInfo = {}; }
        if (!Array.isArray(eg.disciplineInfo.autores)) { eg.disciplineInfo.autores = []; }

        if (document.getElementById('edit-game-name')) document.getElementById('edit-game-name').value = eg.name || "";
        if (document.getElementById('edit-game-model')) document.getElementById('edit-game-model').value = eg.model || "Código Secreto";
        this.markSelectedModel(eg.model || 'Código Secreto');

        // Jogos criados antes da troca de modelo ainda podem carregar os textos
        // (e a disciplina/conteúdo/série) padrão do Código Secreto — troca
        // pelos do modelo atual, antes de preencher os campos.
        this.reconcileModelTexts(eg, 'Código Secreto');
        // Modelos com textos automáticos (Palpite) atualizam os que ainda não
        // foram personalizados pelo professor.
        getGame(eg.model || 'Código Secreto')?.syncAutoTexts?.(eg);
        this.fillDisciplineFields(eg);
        this.fillTextFields(eg);

        document.getElementById('preview-front').src = eg.frontDesign || 'imagens/frente/frente01.png';
        document.getElementById('preview-back').src = eg.backDesign || 'imagens/verso/Cópia de Trás da Carta - Natureza.png';

        this.renderAuthorsList();
        this.renderEditorGrid();
        this.renderTextBackdropControl();
        this.showPhase(this.state.editingStep);
    },

    persistEditorFields: function() {
        this._syncEditorFieldsFromDom();
        this.scheduleAutoSave();
    },

    // Lê os inputs do DOM de volta para state.editingGame, sem nenhum efeito
    // colateral de agendamento. Existe separada de persistEditorFields()
    // (que É a versão pública, chamada pela navegação entre telas/blocos e
    // agenda um auto-save) porque autoSaveNow() também precisa sincronizar o
    // DOM antes de salvar — se autoSaveNow() chamasse persistEditorFields()
    // diretamente, cada auto-save reagendaria a si mesmo para sempre
    // (loop infinito a cada ~1.8s mesmo com o editor parado).
    _syncEditorFieldsFromDom: function() {
        if (!this.state.editingGame) return;

        this.state.editingGame.name = document.getElementById('edit-game-name')?.value || "Jogo sem Nome";
        this.state.editingGame.model = this.state.editingGame.model || document.getElementById('edit-game-model')?.value || "Código Secreto";

        if (!this.state.editingGame.disciplineInfo) this.state.editingGame.disciplineInfo = {};
        const disciplinaSelect = document.getElementById('edit-game-disciplina');
        if (disciplinaSelect && disciplinaSelect.value === 'Outro') {
            const outro = document.getElementById('edit-game-disciplina-outro')?.value.trim() || 'Outro';
            this.state.editingGame.disciplineInfo.disciplina = outro;
        } else {
            this.state.editingGame.disciplineInfo.disciplina = disciplinaSelect?.value || 'Biologia';
        }

        this.state.editingGame.disciplineInfo.conteudo = document.getElementById('edit-game-conteudo')?.value || "";

        const serieSelect = document.getElementById('edit-game-serie');
        if (serieSelect && serieSelect.value === 'Outro') {
            const outro = document.getElementById('edit-game-serie-outro')?.value.trim() || 'Outro';
            this.state.editingGame.disciplineInfo.serie = outro;
        } else {
            this.state.editingGame.disciplineInfo.serie = serieSelect?.value || '1º ano';
        }

        this.state.editingGame.regra = document.getElementById('edit-game-regra')?.innerHTML || "";
        this.state.editingGame.objetivo = document.getElementById('edit-game-objetivo')?.innerHTML || "";
        this.state.editingGame.enunciado = document.getElementById('edit-game-enunciado')?.innerHTML || "";
        this.state.editingGame.explicacao = document.getElementById('edit-game-explicacao')?.innerHTML || "";
    },

    // Debounce do auto-save: qualquer chamada reagenda o timer (~1.8s de
    // silêncio antes de salvar). Se um auto-save já está em andamento
    // (aguardando o Supabase responder), não reagenda na hora — só marca
    // _autoSavePending, e é autoSaveNow() que decide reagendar depois que a
    // chamada atual terminar (ver finally abaixo). Isso evita perder uma
    // edição feita bem no meio de um auto-save em andamento (janela
    // normalmente curta, mas existe em conexões lentas).
    scheduleAutoSave: function() {
        if (this.state.autoSaving) {
            this._autoSavePending = true;
            return;
        }
        if (this._autoSaveTimer) clearTimeout(this._autoSaveTimer);
        this._autoSaveTimer = setTimeout(() => { this.autoSaveNow(); }, 1800);
    },

    // Salva imediatamente, sem o debounce de 1.8s do scheduleAutoSave().
    // Usado depois de uma ação discreta já concluída num clique só (ex.:
    // confirmar um autor, salvar o conteúdo de uma carta no modal, trocar o
    // design da frente/verso) — ações assim não têm mais nada "vindo por
    // aí" para esperar, e esperar só arrisca perder a mudança se o
    // professor sair da tela (fechar a aba, navegar para outra) antes do
    // timer disparar. Fica reservado o mesmo _autoSavePending usado pelo
    // debounce para o caso de já haver um save em andamento — nesse caso a
    // mudança não é perdida, só entra na fila para rodar assim que o save
    // atual terminar (ver finally de autoSaveNow abaixo).
    saveNow: function() {
        if (this._autoSaveTimer) { clearTimeout(this._autoSaveTimer); this._autoSaveTimer = null; }
        if (this.state.autoSaving) {
            this._autoSavePending = true;
            this._autoSavePendingImmediate = true;
            return;
        }
        this.autoSaveNow();
    },

    autoSaveNow: async function() {
        if (!this.state.editingGame || this.state.autoSaving) return;

        this.state.autoSaving = true;
        this.updateAutoSaveIndicator('saving');
        try {
            this._syncEditorFieldsFromDom();
            const jogoSalvo = await dbService.salvarJogo(this.state.editingGame);

            // Essencial no primeiro auto-save de um jogo novo: troca o id
            // temporário ("game-"+Date.now(), ver newGame()) pelo id real do
            // banco. Sem isso, cada auto-save subsequente veria um id ainda
            // começando com "game-" e dbService.salvarJogo trataria como
            // INSERT de novo, criando uma linha nova a cada auto-save em vez
            // de atualizar sempre a mesma.
            this.state.editingGame.id = jogoSalvo.id;
            if (jogoSalvo.share_code) this.state.editingGame.share_code = jogoSalvo.share_code;

            // Mantém state.games em sincronia com o que acabou de ser
            // auto-salvo, para o dashboard refletir o rascunho sem precisar
            // recarregar a página.
            const idx = this.state.games.findIndex(g => g.id === jogoSalvo.id);
            if (idx !== -1) this.state.games[idx] = jogoSalvo;
            else this.state.games.push(jogoSalvo);
            this.renderDashboard();

            this.updateAutoSaveIndicator('saved');
        } catch (error) {
            console.error('Erro no auto-save:', error);
            this.updateAutoSaveIndicator('error');
        } finally {
            this.state.autoSaving = false;
            if (this._autoSavePending) {
                this._autoSavePending = false;
                if (this._autoSavePendingImmediate) {
                    this._autoSavePendingImmediate = false;
                    this.autoSaveNow();
                } else {
                    this.scheduleAutoSave();
                }
            }
        }
    },

    updateAutoSaveIndicator: function(status) {
        const el = document.getElementById('autosave-indicator');
        if (!el) return;
        clearTimeout(this._autoSaveIndicatorHideTimer);

        if (status === 'saving') {
            el.innerText = 'Salvando...';
            el.className = 'text-lg font-bold text-slate-400 transition-opacity duration-300 opacity-100';
        } else if (status === 'saved') {
            el.innerText = 'Salvo';
            el.className = 'text-lg font-bold text-green-600 transition-opacity duration-300 opacity-100';
            this._autoSaveIndicatorHideTimer = setTimeout(() => { el.classList.add('opacity-0'); }, 2000);
        } else if (status === 'error') {
            el.innerText = 'Erro ao salvar automaticamente';
            el.className = 'text-lg font-bold text-red-500 transition-opacity duration-300 opacity-100';
        }
    },

    showPhase: function(phase) {
        this.state.editingStep = phase;
        document.querySelectorAll('.creator-phase').forEach(el => el.classList.add('hidden'));

        const activeEl = document.getElementById(`creator-phase-${phase}`);
        if (activeEl) activeEl.classList.remove('hidden');

        const progressFill = document.getElementById('creator-progress-fill');
        if (progressFill) progressFill.style.width = `${(phase / 3) * 100}%`;

        const stepLabel = document.getElementById('creator-step-current');
        if (stepLabel) stepLabel.innerText = phase;

        const nextBtn = document.getElementById('creator-next-btn');
        const reviewActions = document.getElementById('creator-review-actions');

        if (nextBtn) nextBtn.innerText = phase === 2 ? 'Próxima: Revisão' : 'Próximo';
        if (reviewActions) reviewActions.classList.toggle('hidden', phase !== 3);

        if (phase === 2) {
            // A tela de blocos sempre reabre no hub 2x2; showBlock(null) cuida
            // de mostrar/ocultar prev/next e atualizar o título do cabeçalho.
            this.showBlock(null);
        } else {
            this.state.editingBlock = null;
            const prevBtn = document.getElementById('creator-prev-btn');
            if (prevBtn) prevBtn.classList.toggle('hidden', phase === 1);
            if (nextBtn) nextBtn.classList.toggle('hidden', phase === 3);
            this.updateEditorHeader();
        }

        if (phase === 3) {
            this.populateReviewStep();
        }
        if (phase === 1) this._scheduleFitModelChoices();

        document.getElementById('creator-validation-message').classList.add('hidden');
    },

    // Blocos já abertos pelo professor ficam em disciplineInfo.blocosVisitados
    // (campo jsonb já salvo no banco, sem coluna nova). Jogos criados antes
    // disso não têm a lista e contam todos os blocos como visitados.
    isBlockVisited: function(blockNum) {
        const list = this.state.editingGame?.disciplineInfo?.blocosVisitados;
        return !Array.isArray(list) || list.includes(blockNum);
    },

    markBlockVisited: function(blockNum) {
        const info = this.state.editingGame?.disciplineInfo;
        if (!info || !Array.isArray(info.blocosVisitados) || info.blocosVisitados.includes(blockNum)) return;
        info.blocosVisitados.push(blockNum);
        this.scheduleAutoSave();
    },

    showBlock: function(blockNum) {
        this.persistEditorFields();
        this.state.editingBlock = blockNum;
        if (blockNum !== null) this.markBlockVisited(blockNum);

        document.querySelectorAll('.creator-block').forEach(el => el.classList.add('hidden'));
        const hub = document.getElementById('creator-blocks-hub');

        if (blockNum === null) {
            if (hub) hub.classList.remove('hidden');
            this.renderBlocksHub();
        } else {
            if (hub) hub.classList.add('hidden');
            const activeBlock = document.getElementById(`creator-block-${blockNum}`);
            if (activeBlock) activeBlock.classList.remove('hidden');
            if (blockNum === 4) this.renderEditorGrid();
            if (blockNum === 2) this.renderTextBackdropControl();
        }

        const prevBtn = document.getElementById('creator-prev-btn');
        const nextBtn = document.getElementById('creator-next-btn');
        // Dentro de um bloco a navegação é só o link "Voltar aos blocos" do
        // próprio bloco; o rodapé Voltar/Próximo só existe no hub.
        if (prevBtn) prevBtn.classList.toggle('hidden', blockNum !== null);
        if (nextBtn) nextBtn.classList.toggle('hidden', blockNum !== null);

        this.updateEditorHeader();
        document.getElementById('creator-validation-message').classList.add('hidden');
    },

    updateEditorHeader: function() {
        const phase = this.state.editingStep;
        const block = this.state.editingBlock;

        const stepTitle = document.getElementById('creator-step-title');
        if (stepTitle) {
            stepTitle.innerText = (phase === 2 && block) ? BLOCK_TITLES[block] : (PHASE_TITLES[phase] || 'Editor');
        }

        // Dentro de um bloco o rodapé não tem nenhum botão: some por completo para não reservar espaço vazio.
        document.getElementById('editor-footer')?.classList.toggle('hidden', phase === 2 && block !== null);

        const bgClasses = (phase === 2 && block && BLOCK_THEME_BG[block]) ? BLOCK_THEME_BG[block] : DEFAULT_EDITOR_BG;
        EDITOR_BG_TARGET_IDS.forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.classList.remove(...ALL_EDITOR_BG_CLASSES);
            el.classList.add(...bgClasses);
        });
    },

    renderBlocksHub: function() {
        if (!this.state.editingGame) return;
        const eg = this.state.editingGame;

        const setBadge = (num, complete) => {
            const el = document.getElementById(`block-badge-${num}`);
            if (el) el.classList.toggle('hidden', !complete);
        };

        setBadge(1, this.isBlockVisited(1) && !!stripHtml(eg.regra) && !!stripHtml(eg.objetivo));
        setBadge(2, this.isBlockVisited(2) && !!eg.frontDesign && !!eg.backDesign);
        setBadge(3, this.isBlockVisited(3) && !!stripHtml(eg.enunciado) && !!stripHtml(eg.explicacao));

        // Delegado ao modelo ativo (bloco "Criação de Cartas" tem formato
        // diferente em cada modelo — ver validateCreatorCards/
        // isCardsBlockComplete em cada js/games/<modelo>/editorCartas.js).
        setBadge(4, !!this.isCardsBlockComplete());
    },

    creatorNextStep: function() {
        this.persistEditorFields();
        const phase = this.state.editingStep;

        if (phase === 1) {
            if (!this.state.editingGame.name.trim()) { this.showValidationError("Insira o título do jogo."); return; }
            if (!this.state.editingGame.disciplineInfo.conteudo.trim()) { this.showValidationError("Insira o conteúdo do jogo."); return; }
            this.showPhase(2);
            return;
        }

        if (phase === 2) {
            const result = this.validateCreatorCards();
            if (!result || !result.valid) {
                this.showBlock(4);
                this.showValidationError((result && result.message) || "Complete o bloco de Criação de Cartas antes de avançar para a revisão.");
                return;
            }
            this.showPhase(3);
        }
    },

    creatorPrevStep: function() {
        this.persistEditorFields();
        const phase = this.state.editingStep;
        if (phase === 3) { this.showPhase(2); return; }
        if (phase === 2) { this.showPhase(1); return; }
    },

    showValidationError: function(msg) {
        const el = document.getElementById('creator-validation-message');
        if (el) { el.innerText = msg; el.classList.remove('hidden'); }
    },

    saveGame: async function() {
        // Sincroniza o DOM com o state antes de salvar (garante campos do passo atual)
        this.persistEditorFields();
        // Cancela um auto-save pendente: persistEditorFields() acima acabou
        // de reagendar o timer, e ele salvaria de novo ~1.8s depois com um
        // this.state.editingGame que já foi zerado (ver abaixo), lançando
        // uma exceção não tratada dentro de autoSaveNow (que já se protege
        // com `if (!this.state.editingGame) return`, mas não há necessidade
        // de deixar o timer solto).
        if (this._autoSaveTimer) clearTimeout(this._autoSaveTimer);
        // Único lugar do app que marca um jogo como definitivamente
        // publicado/finalizado — auto-save nunca faz essa transição sozinho.
        this.state.editingGame.is_draft = false;
        try {
            const jogoSalvo = await dbService.salvarJogo(this.state.editingGame);

            const idx = this.state.games.findIndex(g => g.id === this.state.editingGame.id);
            if(idx !== -1) this.state.games[idx] = jogoSalvo;
            else this.state.games.push(jogoSalvo);

            this.state.editingGame = null;
            // Se chamado a partir do botão "Salvar Jogo" dentro do teste
            // (view-player), garante que o app não fique "preso" pensando
            // que ainda está em modo de teste — senão o próximo "Jogar" a
            // partir do dashboard tentaria reusar um editingGame já nulo.
            this.state.isTestingFromCreator = false;
            document.getElementById('back-from-player-btn')?.classList.add('hidden');
            document.getElementById('save-from-player-btn')?.classList.add('hidden');
            this.renderDashboard();
            this.switchView('dashboard');
            this.showNotification("Jogo salvo com sucesso!");
        } catch (error) {
            console.error(error);
            this.showNotification("Erro ao salvar o jogo no banco de dados.");
        }
    },

    openAuthorModal: function() {
        document.getElementById('modal-author').style.display = 'flex';
        document.getElementById('modal-input-author').value = '';
        document.getElementById('modal-input-author').focus();
    },

    closeAuthorModal: function() {
        document.getElementById('modal-author').style.display = 'none';
    },

    handleModalAuthorKeypress: function(event) {
        if (event.key === 'Enter') { event.preventDefault(); this.confirmAuthor(); }
    },

    confirmAuthor: function() {
        const input = document.getElementById('modal-input-author');
        if (!input) return;
        const value = input.value.trim();
        if (value && this.state.editingGame) {
            if (!this.state.editingGame.disciplineInfo) this.state.editingGame.disciplineInfo = {};
            if (!Array.isArray(this.state.editingGame.disciplineInfo.autores)) this.state.editingGame.disciplineInfo.autores = [];
            if (!this.state.editingGame.disciplineInfo.autores.includes(value)) {
                this.state.editingGame.disciplineInfo.autores.push(value);
                this.renderAuthorsList();
                this.saveNow();
            }
        }
        this.closeAuthorModal();
    },

    removeAuthor: function(idx) {
        if(this.state.editingGame && Array.isArray(this.state.editingGame.disciplineInfo?.autores)) {
            this.state.editingGame.disciplineInfo.autores.splice(idx, 1);
            this.renderAuthorsList();
            this.saveNow();
        }
    },

    renderAuthorsList: function() {
        const list = document.getElementById('edit-game-authors-list');
        if(!list || !this.state.editingGame) return;
        list.innerHTML = '';
        const autores = this.state.editingGame.disciplineInfo.autores || [];
        this._scheduleFitModelChoices();
        if (!autores.length) {
            list.innerHTML = `<p class="text-xs font-bold text-rose-700"><i class="fa-solid fa-circle-info mr-1"></i>Nenhum autor adicionado ainda. Clique em "Adicionar autor".</p>`;
            return;
        }
        autores.forEach((author, idx) => {
            const chip = document.createElement('div');
            chip.className = 'author-chip';
            chip.innerHTML = `<span>${author}</span><button type="button" onclick="app.removeAuthor(${idx})" title="Remover ${author} da lista de autores.">×</button>`;
            list.appendChild(chip);
        });
    },

    // A Tela 1 (Dados do Jogo) deve caber na janela sem barra de rolagem: as
    // capas da escolha de modelo começam grandes (até 176px, ~19% da altura
    // da janela) e diminuem exatamente o que faltar para caber, até um
    // mínimo. No celular (< 768px) a tela rola de qualquer jeito e a capa usa
    // o tamanho padrão do CSS (.model-choice-cover em index.html).
    fitModelChoices: function() {
        const grid = document.getElementById('model-choices');
        const scroller = document.querySelector('#editor-aside .hero-content');
        if (!grid || !scroller) return;
        if (window.innerWidth < 768) {
            grid.style.removeProperty('--model-cover-h');
            return;
        }
        if (grid.offsetParent === null) return; // Tela 1 escondida: ajusta quando abrir
        const max = Math.round(Math.min(176, Math.max(72, window.innerHeight * 0.19)));
        const min = 52;
        grid.style.setProperty('--model-cover-h', `${max}px`);
        const overflow = scroller.scrollHeight - scroller.clientHeight;
        if (overflow > 0) grid.style.setProperty('--model-cover-h', `${Math.max(min, max - overflow - 1)}px`);
    },

    _scheduleFitModelChoices: function() {
        cancelAnimationFrame(this._fitModelRaf);
        this._fitModelRaf = requestAnimationFrame(() => this.fitModelChoices());
    },

    // Destaca o card do modelo escolhido na Tela 1 (contorno, fundo e selo
    // "Selecionado", ver .model-selected em index.html).
    markSelectedModel: function(modelName) {
        document.querySelectorAll('#model-choices > div').forEach(d => {
            const model = d.dataset.model || d.querySelector('.model-choice-name')?.innerText.trim();
            d.classList.toggle('model-selected', model === modelName);
        });
    },

    selectModel: async function(modelName, el) {
        if (!this.state.editingGame) return;
        const prevModel = this.state.editingGame.model;
        if (prevModel === modelName) return;

        const doSwitch = async () => {
            await this.ensureGamePartialsLoaded(modelName);
            // Textos automáticos do modelo atual com os dados de agora (antes
            // de "cards" ser trocado), para reconhecê-los na troca.
            const prevAuto = getGame(prevModel)?.autoTexts?.(this.state.editingGame) || null;
            this.state.editingGame.model = modelName;
            // A estrutura de "cards" é específica de cada modelo (array de
            // 12 cartas no Código Secreto, {attributes:[...]} no
            // Descarte a Carta) — trocar de modelo reseta só essa parte para os
            // defaults do novo modelo. Os demais campos (nome, disciplina,
            // regra, objetivo, enunciado, explicação, design) são genéricos
            // e continuam valendo, não há necessidade de reescrevê-los.
            this.state.editingGame.cards = getGame(modelName).getDefaultData().cards;
            // Textos (regra, objetivo, enunciado, explicação) ainda no padrão do
            // modelo anterior passam para o padrão do novo; os personalizados ficam.
            this.reconcileModelTexts(this.state.editingGame, prevModel, prevAuto);
            this.fillDisciplineFields(this.state.editingGame);
            this.fillTextFields(this.state.editingGame);
            this.markSelectedModel(modelName);
            this.renderEditorGrid();
            this.renderTextBackdropControl();
            this.renderBlocksHub();
            this.saveNow();
        };

        // Só pede confirmação se o bloco "Criação de Cartas" do modelo atual
        // já estiver completo — ou seja, se trocar de modelo realmente
        // descartaria trabalho pronto. Logo após criar um jogo novo e
        // escolher o modelo pela primeira vez (caso mais comum), o bloco
        // ainda está vazio e a troca acontece direto, sem pop-up.
        const prevModelComplete = this.isCardsBlockComplete();
        if (prevModelComplete) {
            this.showConfirm(
                'Trocar de modelo',
                'Trocar o modelo de jogo reinicia o bloco "Criação de Cartas" (o conteúdo já criado nele será perdido). Os demais dados do jogo são mantidos. Deseja continuar?',
                doSwitch
            );
        } else {
            await doSwitch();
        }
    },

    handleDisciplinaSelectChange: function(e) {
        const val = e.target.value;
        if (val === 'Outro') {
            document.getElementById('edit-game-disciplina-outro-wrap').classList.remove('hidden');
            document.getElementById('edit-game-disciplina-outro').focus();
        } else {
            document.getElementById('edit-game-disciplina-outro-wrap').classList.add('hidden');
        }
        this._scheduleFitModelChoices();
    },

    clearDisciplinaOutro: function() {
        const sel = document.getElementById('edit-game-disciplina');
        sel.value = sel.options[0].value;
        document.getElementById('edit-game-disciplina-outro').value = '';
        document.getElementById('edit-game-disciplina-outro-wrap').classList.add('hidden');
        this._scheduleFitModelChoices();
    },

    handleSerieSelectChange: function(e) {
        const val = e.target.value;
        if (val === 'Outro') {
            document.getElementById('edit-game-serie-outro-wrap').classList.remove('hidden');
            document.getElementById('edit-game-serie-outro').focus();
        } else {
            document.getElementById('edit-game-serie-outro-wrap').classList.add('hidden');
        }
        this._scheduleFitModelChoices();
    },

    clearSerieOutro: function() {
        const sel = document.getElementById('edit-game-serie');
        sel.value = sel.options[0].value;
        document.getElementById('edit-game-serie-outro').value = '';
        document.getElementById('edit-game-serie-outro-wrap').classList.add('hidden');
        this._scheduleFitModelChoices();
    },

    handleCardImageUpload: function(side, e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            const dataUrl = ev.target.result;
            const idx = this.state.selectedCardIndex;
            if (typeof idx === 'number' && this.state.editingGame && this.state.editingGame.cards[idx]) {
                if (side === 'front') this.state.editingGame.cards[idx].frontImage = dataUrl;
                else this.state.editingGame.cards[idx].backImage = dataUrl;
                this.scheduleAutoSave();
            }
        };
        reader.readAsDataURL(file);
    },

    removeCardImage: function(side) {
        const idx = this.state.selectedCardIndex;
        if (typeof idx === 'number' && this.state.editingGame && this.state.editingGame.cards[idx]) {
            if (side === 'front') { this.state.editingGame.cards[idx].frontImage = null; }
            if (side === 'back') { this.state.editingGame.cards[idx].backImage = null; }
            this.scheduleAutoSave();
        }
    },

    toggleFrontDesign: function(dir) {
        if(!this.state.editingGame) return;
        let idx = frontDesigns.indexOf(this.state.editingGame.frontDesign);
        if(dir==='next') idx = (idx + 1) % frontDesigns.length;
        else idx = (idx - 1 + frontDesigns.length) % frontDesigns.length;
        this.state.editingGame.frontDesign = frontDesigns[idx];
        document.getElementById('preview-front').src = this.state.editingGame.frontDesign;
        this.renderTextBackdropControl();
        this.saveNow();
    },

    toggleBackDesign: function(dir) {
        if(!this.state.editingGame) return;
        let idx = backDesigns.indexOf(this.state.editingGame.backDesign);
        if(dir==='next') idx = (idx + 1) % backDesigns.length;
        else idx = (idx - 1 + backDesigns.length) % backDesigns.length;
        this.state.editingGame.backDesign = backDesigns[idx];
        document.getElementById('preview-back').src = this.state.editingGame.backDesign;
        this.renderTextBackdropControl();
        this.saveNow();
    },

    setTextBackdrop: function(mode) {
        const eg = this.state.editingGame;
        if (!eg) return;
        if (!eg.disciplineInfo) eg.disciplineInfo = {};
        eg.disciplineInfo.fundoTexto = mode;
        this.renderTextBackdropControl();
        this.saveNow();
    },

    // --- Ajustes visuais da carta (bloco Aparência), salvos em
    // disciplineInfo.cartaVisual — ver js/core/cardStyle.js. ---
    _cardVisualStore: function() {
        const eg = this.state.editingGame;
        if (!eg) return null;
        if (!eg.disciplineInfo) eg.disciplineInfo = {};
        const v = getCardVisual(eg);
        eg.disciplineInfo.cartaVisual = { front: v.front, back: v.back, fontScale: v.fontScale };
        return eg.disciplineInfo.cartaVisual;
    },

    setCardAdjust: function(side, prop, value) {
        const store = this._cardVisualStore();
        if (!store) return;
        if (prop === 'bg') store[side].bg = value;
        else store[side][prop] = prop === 'zoom' ? Number(value) / 100 : Number(value);
        this.renderTextBackdropControl();
        this.scheduleAutoSave();
    },

    resetCardAdjust: function(side) {
        const store = this._cardVisualStore();
        if (!store) return;
        // Restaura o enquadramento; a cor de fundo escolhida continua.
        store[side] = { zoom: 1, x: 50, y: 50, bg: store[side].bg };
        this.renderTextBackdropControl();
        this.saveNow();
    },

    setCardFontScale: function(value) {
        const store = this._cardVisualStore();
        if (!store) return;
        store.fontScale = Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, Number(value) / 100));
        this.renderTextBackdropControl();
        this.renderCardsPreview();
        this.scheduleAutoSave();
    },

    // Prévias da frente/verso com zoom e posição + valores dos controles.
    renderCardAdjustControls: function() {
        const eg = this.state.editingGame;
        if (!eg) return;
        const visual = getCardVisual(eg);
        // Descarte e Palpite mostram a imagem inteira ('fit'); Código Secreto cobre a carta.
        const base = (eg.model === 'Descarte a Carta' || eg.model === 'Palpite') ? 'fit' : 'cover';
        const urls = {
            front: eg.frontDesign || 'imagens/frente/frente01.png',
            back: eg.backDesign || 'imagens/verso/Cópia de Trás da Carta - Natureza.png'
        };
        const posLabel = (v, low, high) => v === 50 ? 'Centro' : (v < 50 ? `${low} ${50 - v}` : `${high} ${v - 50}`);
        ['front', 'back'].forEach(side => {
            const adj = visual[side];
            applyCardBg(document.getElementById(`adjust-preview-${side}`), urls[side], adj, base);
            document.querySelectorAll(`#card-adjust-wrap input[data-side="${side}"]`).forEach(input => {
                const prop = input.dataset.prop;
                const v = prop === 'zoom' ? Math.round(adj.zoom * 100) : adj[prop];
                if (String(input.value).toLowerCase() !== String(v).toLowerCase()) input.value = v;
            });
            const setLabel = (prop, text) => {
                const el = document.querySelector(`#card-adjust-wrap [data-value-for="${side}-${prop}"]`);
                if (el) el.innerText = text;
            };
            setLabel('zoom', `${Math.round(adj.zoom * 100)}%`);
            setLabel('x', posLabel(adj.x, 'Esq.', 'Dir.'));
            setLabel('y', posLabel(adj.y, 'Cima', 'Baixo'));
            setLabel('bg', adj.bg.toLowerCase() === '#ffffff' ? 'Branco' : adj.bg.toUpperCase());
        });
    },

    // "Letras dentro da carta": tamanho da letra (os dois jogos) + faixa atrás
    // do texto (só Descarte a Carta), com carta de exemplo usando a frente,
    // o enquadramento e textos do próprio jogo. Também redesenha as prévias
    // de "Ajustar imagem da carta".
    renderTextBackdropControl: function() {
        const wrap = document.getElementById('text-backdrop-wrap');
        const eg = this.state.editingGame;
        if (!wrap || !eg) return;
        this.renderCardAdjustControls();

        const isDescarte = eg.model === 'Descarte a Carta';
        const visual = getCardVisual(eg);
        wrap.classList.toggle('hidden', !isDescarte);

        const chosen = eg.disciplineInfo?.fundoTexto || 'auto';
        document.querySelectorAll('#text-backdrop-options .text-backdrop-opt').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.mode === chosen);
        });

        const pct = Math.round(visual.fontScale * 100);
        const fontInput = document.getElementById('card-font-scale');
        if (fontInput && Number(fontInput.value) !== pct) fontInput.value = pct;
        const fontLabel = document.getElementById('card-font-scale-value');
        if (fontLabel) fontLabel.innerText = `${pct}%`;

        const front = eg.frontDesign || 'imagens/frente/frente01.png';
        const sample = document.getElementById('text-backdrop-sample');
        if (!sample) return;
        sample.classList.toggle('cs-sample', !isDescarte);
        sample.classList.remove(...TEXT_BACKDROP_CLASSES);
        sample.style.setProperty('--card-font-scale', String(visual.fontScale));
        // A faixa/escala da partida ficam no <body>/<html>; no editor, o exemplo decide sozinho.
        document.body.classList.remove(...TEXT_BACKDROP_CLASSES);

        if (isDescarte) {
            sample.classList.add('descarte-text-' + resolveTextBackdrop(eg));
            const attrs = eg.cards?.attributes || [];
            const sampleText = (attrIdx, fallback) => {
                const v = (attrs[attrIdx]?.values || []).find(x => stripHtml(x.text));
                return v ? v.text : fallback;
            };
            const px = (13 * visual.fontScale).toFixed(1);
            applyCardBg(sample, front, visual.front, 'fit');
            sample.innerHTML = `
                <div class="text-backdrop-sample-inner">
                    <div class="flex-1 flex items-center justify-center overflow-hidden p-1 border-b border-slate-200"><p class="descarte-fit-text leading-tight font-black text-slate-800 text-center px-1" style="max-width:100%;font-size:${px}px;">${sampleText(0, 'Planalto')}</p></div>
                    <div class="flex-1 flex items-center justify-center overflow-hidden p-1"><p class="descarte-fit-text leading-tight font-black text-slate-800 text-center px-1" style="max-width:100%;font-size:${px}px;">${sampleText(1, 'Nordeste')}</p></div>
                </div>`;
        } else {
            // Código Secreto: igual à carta do banco (frente + área branca com o conteúdo).
            sample.style.backgroundImage = 'none';
            const firstCard = (Array.isArray(eg.cards) ? eg.cards : []).find(c => stripHtml(c.content));
            const text = firstCard ? firstCard.content : 'Baleia';
            sample.innerHTML = `
                <div class="bank-card-inner" style="${cardBgCss(front, visual.front, 'cover')}">
                    <div class="w-full h-full flex items-center justify-center p-2 bg-white/80 rounded-[22px] overflow-hidden leading-tight text-slate-800">${text}</div>
                </div>`;
        }
    },

    handleExternalFrontImageUpload: async function(event) {
        const file = event.target.files[0];
        if (!file) return;

        try {
            const userId = this.state.activeUser?.id || 'public';
            const fileName = `${userId}/design/front-${Date.now()}-${file.name}`;
            const publicUrl = await dbService.uploadImagem(file, fileName);

            document.getElementById('external-front-preview').src = publicUrl;
            document.getElementById('external-front-preview-wrapper').classList.remove('hidden');
            if (this.state.editingGame) this.state.editingGame.frontDesign = publicUrl;
            document.getElementById('preview-front').src = publicUrl;
            document.getElementById('review-preview-front').src = publicUrl;
            this.saveNow();
        } catch (error) {
            console.error(error);
            this.showNotification("Erro ao enviar frente da carta.");
        }
    },

    removeExternalFrontImage: function() {
        document.getElementById('external-front-file').value = '';
        document.getElementById('external-front-preview').src = '';
        document.getElementById('external-front-preview-wrapper').classList.add('hidden');
        if (this.state.editingGame) {
            this.state.editingGame.frontDesign = frontDesigns[0];
        }
        document.getElementById('preview-front').src = frontDesigns[0];
        document.getElementById('review-preview-front').src = frontDesigns[0];
        this.renderTextBackdropControl();
        this.saveNow();
    },

    handleExternalBackImageUpload: async function(event) {
        const file = event.target.files[0];
        if (!file) return;

        try {
            const userId = this.state.activeUser?.id || 'public';
            const fileName = `${userId}/design/back-${Date.now()}-${file.name}`;
            const publicUrl = await dbService.uploadImagem(file, fileName);

            document.getElementById('external-back-preview').src = publicUrl;
            document.getElementById('external-back-preview-wrapper').classList.remove('hidden');
            if (this.state.editingGame) this.state.editingGame.backDesign = publicUrl;
            document.getElementById('preview-back').src = publicUrl;
            document.getElementById('review-preview-back').src = publicUrl;
            this.saveNow();
        } catch (error) {
            console.error(error);
            this.showNotification("Erro ao enviar verso da carta.");
        }
    },

    removeExternalBackImage: function() {
        document.getElementById('external-back-file').value = '';
        document.getElementById('external-back-preview').src = '';
        document.getElementById('external-back-preview-wrapper').classList.add('hidden');
        if (this.state.editingGame) {
            this.state.editingGame.backDesign = backDesigns[0];
        }
        document.getElementById('preview-back').src = backDesigns[0];
        document.getElementById('review-preview-back').src = backDesigns[0];
        this.renderTextBackdropControl();
        this.saveNow();
    }
};
