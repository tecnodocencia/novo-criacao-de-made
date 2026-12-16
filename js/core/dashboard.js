// js/core/dashboard.js
import { dbService } from '../database.js?v=10';

function formatDateTimeBR(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    const data = d.toLocaleDateString('pt-BR');
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return `${data} ${hora}`;
}

// Mensagem de erro do Gerenciar Ranking. `isPalpite`: sem a tabela
// palpite_ranking (migration não rodada), explica o que fazer.
function rankingErrorHtml(err, isPalpite) {
    const missingTable = isPalpite && /palpite_ranking|schema cache|does not exist|42P01|PGRST205/i.test(`${err?.code} ${err?.message}`);
    return missingTable
        ? '<p class="text-red-400 text-sm text-center py-6">O ranking das partidas na plataforma ainda não está ativo no banco de dados. Rode o arquivo <strong>supabase-migrations-palpite.sql</strong> no Supabase (SQL Editor).</p>'
        : '<p class="text-red-400 text-sm text-center py-6">Erro ao carregar ranking: ' + (err?.message || 'erro desconhecido') + '</p>';
}

// Ranking do Palpite: partidas na plataforma (palpite_ranking) + partidas
// pelo link compartilhado (public_plays, ver js/play-palpite.js), juntas e
// ordenadas por pontuação. Uma das fontes pode falhar sem esconder a outra.
async function palpiteRankingRows(game) {
    const [platform, link] = await Promise.allSettled([
        dbService.listarRankingPalpite(game.id),
        game.share_code ? dbService.listarRankingCompletoJogo(game.share_code) : Promise.resolve([])
    ]);
    if (platform.status === 'rejected' && link.status === 'rejected') throw platform.reason;
    if (link.status === 'rejected') console.warn('Ranking do Palpite (link):', link.reason);
    const rows = [
        ...(platform.status === 'fulfilled' ? platform.value.map(r => ({ ...r, source: 'plataforma' })) : []),
        ...(link.status === 'fulfilled' ? link.value.map(r => ({ ...r, source: 'link' })) : [])
    ].sort((a, b) => (b.score - a.score) || (new Date(a.played_at) - new Date(b.played_at)));
    return { rows, platformError: platform.status === 'rejected' ? platform.reason : null };
}

export const dashboardMethods = {
    switchView: function(viewId) {
        document.querySelectorAll('.view-section').forEach(s => {
            s.classList.remove('active');
            s.classList.add('hidden');
        });

        const target = document.getElementById(`view-${viewId}`);
        if(target) {
            target.classList.remove('hidden');
            target.classList.add('active');
        }

        // Se for a aba de configurações, preenche os dados do usuário
        if (viewId === 'settings' && this.state.activeUser) {
            const nameEl = document.getElementById('settings-user-name');
            const emailEl = document.getElementById('settings-user-email');
            if (nameEl) nameEl.innerText = this.state.activeUser.name || this.state.activeUser.email;
            if (emailEl) emailEl.innerText = this.state.activeUser.email;
            this.syncSettingsRoleButtons();
            this.syncSettingsProfileFields();
        }

        if (viewId === 'library' && this.state.activeUser) {
            this.refreshLibraryManager();
        }

        const sidebar = document.querySelector('aside');
        if (sidebar) {
            if (viewId === 'player') {
                sidebar.classList.add('hidden');
            } else {
                sidebar.classList.remove('hidden');
            }
        }

        document.querySelectorAll('.nav-btn').forEach(b => {
            if(b.getAttribute('data-view') === viewId) {
                b.className = "nav-btn w-full flex items-center gap-3 p-3 rounded-xl transition bg-green-50 text-green-800 ring-1 ring-green-200 font-semibold";
            } else {
                b.className = "nav-btn w-full flex items-center gap-3 p-3 rounded-xl transition text-slate-500 hover:bg-slate-50";
            }
        });
    },

    // Alterna o perfil da conta (professor/aluno), gravado no user_metadata
    // do Supabase Auth. Destacar o botão certo mesmo sem clicar em nada é
    // papel de syncSettingsRoleButtons(), chamada ao abrir Configurações.
    updateUserRole: async function(role) {
        if (!this.state.activeUser) return;
        if (this.state.activeUser.role === role) {
            this.syncSettingsRoleButtons();
            return;
        }
        try {
            await dbService.updateUserRole(role);
            this.state.activeUser.role = role;
            this.syncSettingsRoleButtons();
            this.syncSettingsProfileFields();
            const feedback = document.getElementById('settings-role-feedback');
            if (feedback) {
                feedback.innerText = `Perfil atualizado para ${role === 'professor' ? 'Professor' : 'Aluno'}.`;
                feedback.classList.remove('hidden');
                setTimeout(() => feedback.classList.add('hidden'), 3000);
            }
        } catch (error) {
            console.error(error);
            this.showNotification('Erro ao atualizar o perfil: ' + error.message);
        }
    },

    syncSettingsRoleButtons: function() {
        const role = this.state.activeUser?.role || 'professor';
        document.querySelectorAll('.settings-role-btn').forEach(btn => {
            const active = btn.dataset.role === role;
            btn.classList.toggle('bg-sky-600', active);
            btn.classList.toggle('border-sky-600', active);
            btn.classList.toggle('text-white', active);
            btn.classList.toggle('bg-white', !active);
            btn.classList.toggle('border-slate-200', !active);
            btn.classList.toggle('text-slate-600', !active);
        });
    },

    // Preenche os campos do popup de Editar Perfil e o resumo somente
    // leitura da tela de Perfil, toda vez que a tela é aberta (e de novo ao
    // salvar). GENDER_LABELS fica aqui mesmo por só ter esse único uso.
    syncSettingsProfileFields: function() {
        const user = this.state.activeUser;
        if (!user) return;
        const GENDER_LABELS = {
            prefiro_nao_informar: 'Prefiro não informar',
            feminino: 'Feminino',
            masculino: 'Masculino',
            outro: 'Outro'
        };

        const nameInput = document.getElementById('settings-edit-name');
        const genderSelect = document.getElementById('settings-edit-gender');
        const ageInput = document.getElementById('settings-edit-age');
        if (nameInput) nameInput.value = user.name || '';
        if (genderSelect) genderSelect.value = user.gender || 'prefiro_nao_informar';
        if (ageInput) ageInput.value = user.age ?? '';

        const summaryName = document.getElementById('settings-summary-name');
        const summaryGender = document.getElementById('settings-summary-gender');
        const summaryAge = document.getElementById('settings-summary-age');
        const summaryRole = document.getElementById('settings-summary-role');
        const roleEl = document.getElementById('settings-user-role');
        const roleLabel = user.role === 'aluno' ? 'Aluno' : 'Professor';
        if (summaryName) summaryName.innerText = user.name || 'Não informado';
        if (summaryGender) summaryGender.innerText = GENDER_LABELS[user.gender] || GENDER_LABELS.prefiro_nao_informar;
        if (summaryAge) summaryAge.innerText = (user.age === null || user.age === undefined) ? 'Não informada' : user.age;
        if (summaryRole) summaryRole.innerText = roleLabel;
        if (roleEl) roleEl.innerText = roleLabel;

        this.updateProfileIncompleteBanner();
    },

    openEditProfileModal: function() {
        this.syncSettingsProfileFields();
        this.syncSettingsRoleButtons();
        document.getElementById('modal-edit-profile').style.display = 'flex';
    },

    closeEditProfileModal: function() {
        document.getElementById('modal-edit-profile').style.display = 'none';
    },

    // Contas criadas antes do cadastro pedir nome/idade ficam sem esses
    // campos no metadata (name: '' e age: null, ver extrairPerfil() em
    // database.js). Gênero fica de fora dessa checagem: o valor padrão
    // "prefiro_nao_informar" é também uma escolha legítima, não dá pra
    // distinguir de "nunca preencheu".
    getMissingProfileFields: function() {
        const user = this.state.activeUser;
        if (!user) return [];
        const missing = [];
        if (!user.name) missing.push('nome');
        if (user.age === null || user.age === undefined) missing.push('idade');
        return missing;
    },

    updateProfileIncompleteBanner: function() {
        const banner = document.getElementById('settings-profile-incomplete-banner');
        const text = document.getElementById('settings-profile-incomplete-text');
        if (!banner) return;
        const missing = this.getMissingProfileFields();
        if (missing.length === 0) {
            banner.classList.add('hidden');
            return;
        }
        if (text) text.innerText = `Falta informar seu${missing.length > 1 ? 's' : ''} ${missing.join(' e ')}. Isso leva poucos segundos.`;
        banner.classList.remove('hidden');
    },

    // Chamado pelo botão "Completar" do aviso de perfil incompleto: abre o
    // popup já focado no campo de nome.
    focusProfileNameField: function() {
        this.openEditProfileModal();
        document.getElementById('settings-edit-name')?.focus();
    },

    saveProfileDetails: async function() {
        if (!this.state.activeUser) return;
        const name = document.getElementById('settings-edit-name')?.value.trim();
        const gender = document.getElementById('settings-edit-gender')?.value;
        const ageRaw = document.getElementById('settings-edit-age')?.value;
        const age = ageRaw ? parseInt(ageRaw, 10) : null;

        if (!name) {
            this.showNotification('Informe seu nome para salvar.');
            return;
        }
        if (ageRaw && (isNaN(age) || age < 1 || age > 120)) {
            this.showNotification('Informe uma idade válida.');
            return;
        }

        try {
            await dbService.updateUserProfile({ name, gender, age });
            this.state.activeUser.name = name;
            this.state.activeUser.gender = gender;
            this.state.activeUser.age = age;
            const nameEl = document.getElementById('settings-user-name');
            if (nameEl) nameEl.innerText = name;
            this.syncSettingsProfileFields();
            this.closeEditProfileModal();
            this.showNotification('Perfil atualizado com sucesso.');
        } catch (error) {
            console.error(error);
            this.showNotification('Erro ao salvar o perfil: ' + error.message);
        }
    },

    // Enquanto os jogos vêm do banco (logo após o login), a grade mostra um
    // aviso de carregamento em vez de ficar vazia.
    renderDashboardLoading: function() {
        const grid = document.getElementById('dashboard-grid');
        if (!grid) return;
        grid.innerHTML = `
            <div class="col-span-full flex flex-col items-center py-24 px-6 text-center" role="status" aria-live="polite">
                <i class="fa-solid fa-circle-notch fa-spin text-5xl text-green-600 mb-5"></i>
                <p class="text-lg font-black text-slate-700">Carregando seus materiais...</p>
                <p class="text-sm text-slate-500 mt-1">Só um instante.</p>
            </div>
        `;
    },

    renderDashboard: function() {
        const grid = document.getElementById('dashboard-grid');
        if(!grid) return;
        grid.innerHTML = '';

        if (!this.state.games || this.state.games.length === 0) {
            grid.innerHTML = `
                <div class="col-span-full flex flex-col items-center py-20 px-6 text-center">
                    <div class="w-28 h-28 mb-6 rounded-[28px] bg-white border border-slate-100 shadow-sm flex items-center justify-center">
                        <i class="fa-solid fa-shapes text-4xl text-pink-500"></i>
                    </div>
                    <h3 class="text-lg font-black text-slate-800 mb-2">Nenhum material criado ainda</h3>
                    <p class="text-sm text-slate-500 max-w-sm mb-6">Comece criando seu primeiro jogo educacional. Leva poucos minutos para montar um jogo completo.</p>
                    <button onclick="app.newGame()" class="bg-green-600 hover:bg-green-700 text-white font-bold py-3 px-6 rounded-2xl text-sm shadow-lg shadow-green-100 transition flex items-center gap-2">
                        <i class="fa-solid fa-plus"></i> Criar meu primeiro jogo
                    </button>
                </div>
            `;
            return;
        }

        // Acentos pastel, pares das cores de fundo dos blocos do editor (pêssego, verde, azul, rosa).
        const CARD_ACCENTS = [
            { bar: 'bg-[#F9C77A]', chipBg: 'bg-[#FDE2B5]', chipText: 'text-amber-800', cardBorder: 'border-[#F9C77A]', trayBg: 'bg-[#FFF6E8]' },
            { bar: 'bg-[#7FDDA0]', chipBg: 'bg-[#BAF7CE]', chipText: 'text-emerald-800', cardBorder: 'border-[#7FDDA0]', trayBg: 'bg-[#EFFCF3]' },
            { bar: 'bg-[#7CCBEF]', chipBg: 'bg-[#B8E7FA]', chipText: 'text-sky-800', cardBorder: 'border-[#7CCBEF]', trayBg: 'bg-[#EEF9FE]' },
            { bar: 'bg-[#F08BB8]', chipBg: 'bg-[#FCB6D4]', chipText: 'text-pink-800', cardBorder: 'border-[#F08BB8]', trayBg: 'bg-[#FEF0F6]' }
        ];

        // Capa de cada modelo (a mesma da escolha de modelo no editor).
        const MODEL_COVERS = {
            'Código Secreto': 'imagens/modelos/codigo_secreto.png',
            'Descarte a Carta': 'imagens/modelos/descarte.svg',
            'Palpite': 'imagens/modelos/palpite.svg'
        };

        this.state.games.forEach((game, index) => {
            const modelName = game.model || 'Código Secreto';
            const cover = MODEL_COVERS[modelName];
            const accent = CARD_ACCENTS[index % CARD_ACCENTS.length];
            const card = document.createElement('div');
            const cardBg = game.is_draft ? 'bg-[#FFF8EE] border-dashed' : 'bg-white';
            card.className = `relative overflow-hidden flex flex-col ${cardBg} p-6 rounded-[32px] border ${accent.cardBorder} shadow-lg shadow-rose-300/40 hover:shadow-xl hover:-translate-y-0.5 transition group`;
            card.innerHTML = `
                <div class="absolute top-0 left-0 right-0 h-1.5 ${accent.bar}"></div>
                <div class="flex justify-between items-start mb-4 mt-1.5">
                    <div class="w-10 h-10 rounded-2xl ${accent.chipBg} ${accent.chipText} flex items-center justify-center font-black">
                        <i class="fa-solid fa-puzzle-piece"></i>
                    </div>
                    ${game.is_draft ? `
                    <span class="inline-flex items-center gap-1.5 bg-amber-100 text-amber-700 text-[10px] font-black uppercase tracking-wider px-3 py-1.5 rounded-full" title="Este jogo foi salvo automaticamente durante a criação, mas ainda não foi finalizado com o botão &quot;Salvar Jogo&quot;.">
                        <i class="fa-solid fa-pen"></i> Rascunho
                    </span>` : ''}
                </div>
                <h3 class="text-xl font-extrabold text-rose-950 leading-snug mb-4">${game.name || 'Sem título'}</h3>
                <div class="space-y-2 text-[15px] leading-relaxed text-slate-600 mb-4 flex-1">
                    <div class="flex items-start gap-4">
                        <div class="flex-1 min-w-0 space-y-2">
                            <p><strong class="font-bold text-rose-950">Modelo:</strong> ${modelName}</p>
                            <p><strong class="font-bold text-rose-950">Disciplina:</strong> ${game.disciplineInfo?.disciplina || '-'}</p>
                            <p><strong class="font-bold text-rose-950">Conteúdo:</strong> ${game.disciplineInfo?.conteudo || '-'}</p>
                            <p><strong class="font-bold text-rose-950">Série:</strong> ${game.disciplineInfo?.serie || '-'}</p>
                            <p><strong class="font-bold text-rose-950">Autores:</strong> ${game.disciplineInfo?.autores?.length ? game.disciplineInfo.autores.join(', ') : '-'}</p>
                        </div>
                        ${cover ? `<img src="${cover}" alt="${modelName}" title="Modelo ${modelName}" class="w-24 shrink-0 rounded-lg shadow-md object-contain" />` : ''}
                    </div>
                    <!-- Enunciado e Regra ficam recolhidos (podem ser longos); abrem no clique. -->
                    <details class="game-card-details pt-3 border-t border-rose-100 mt-3">
                        <summary class="flex items-center justify-between gap-2 cursor-pointer select-none text-xs font-black uppercase tracking-widest text-rose-700 hover:text-rose-900">
                            <span>Enunciado e Regra</span>
                            <i class="fa-solid fa-chevron-down game-card-details-chevron transition-transform"></i>
                        </summary>
                        <div class="space-y-1 pt-3">
                            <p class="text-xs font-black uppercase tracking-widest text-rose-700">Enunciado</p>
                            <p class="text-[15px]">${game.enunciado || '-'}</p>
                        </div>
                        <div class="space-y-1 pt-3">
                            <p class="text-xs font-black uppercase tracking-widest text-rose-700">Regra</p>
                            <p class="text-[15px]">${game.regra || '-'}</p>
                        </div>
                    </details>
                </div>
                <div class="rounded-3xl border ${accent.cardBorder} ${accent.trayBg} p-2 flex flex-nowrap gap-1.5">
                    <button onclick="app.startPlayFlow('${game.id}')" class="flex-1 min-w-0 bg-green-600 text-white font-bold py-3 px-2 rounded-2xl text-sm shadow-lg shadow-green-100 transition hover:bg-green-700 flex items-center justify-center gap-1.5 whitespace-nowrap overflow-hidden">
                        <i class="fa-solid fa-play shrink-0"></i> <span class="truncate">Jogar</span>
                    </button>
                    <button onclick="app.editGame('${game.id}')" class="shrink-0 bg-white border border-slate-200 text-slate-600 font-bold py-3 px-3 rounded-2xl text-sm transition hover:bg-slate-50 whitespace-nowrap">
                        Editar
                    </button>
                    <button onclick="app.shareGame('${game.id}')" class="shrink-0 bg-sky-500 hover:bg-sky-600 text-white font-bold py-3 px-3 rounded-2xl text-sm transition flex items-center gap-1" title="Compartilhar jogo">
                        <i class="fa-solid fa-share-nodes"></i>
                    </button>
                    <button onclick="app.manageRanking('${game.id}')" class="shrink-0 bg-amber-500 hover:bg-amber-600 text-white font-bold py-3 px-3 rounded-2xl text-sm transition flex items-center gap-1" title="Gerenciar ranking">
                        <i class="fa-solid fa-trophy"></i>
                    </button>
                    <button onclick="app.deleteGame('${game.id}')" class="shrink-0 bg-white border border-slate-200 text-red-500 hover:bg-red-50 font-bold py-3 px-3 rounded-2xl text-sm transition flex items-center gap-1" title="Excluir jogo">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>
            `;
            grid.appendChild(card);
        });
    },

    // Ponto de entrada único do botão "Jogar" do dashboard: resolve o
    // modelo do jogo e garante que os partials corretos (#creator-step-4 /
    // #view-player) estejam carregados ANTES de delegar para
    // app.openDifficultySelect(gameId) — método implementado por cada
    // modelo (ver js/games/<modelo>/player.js). Isso também é o que permite
    // ao despachante genérico (resolveModelName em js/app.js) saber qual
    // modelo está ativo nesse primeiro clique, antes de existir
    // state.activeGame (setar selectedGameIdForPlay aqui, antes da
    // chamada, é o que resolve isso).
    startPlayFlow: async function(gameId) {
        const game = this.state.games.find(g => String(g.id) === String(gameId));
        if (!game) return;
        // Descarta restos de uma partida/edição anterior (ex.: saiu pelo menu
        // lateral em vez de "Voltar"), que poderiam ser de outro modelo.
        this.state.activeGame = null;
        this.state.isTestingFromCreator = false;
        this.state.selectedGameIdForPlay = gameId;
        await this.ensureGamePartialsLoaded(game.model || 'Código Secreto');
        this.openDifficultySelect(gameId);
    },

    shareGame: async function(gameId) {
        const game = this.state.games.find(g => String(g.id) === String(gameId));
        if (!game) return;

        // O Descarte a Carta e o Palpite têm páginas públicas próprias
        // (play-descarte.html / play-palpite.html), com partidas contra o
        // computador ou entre alunos em computadores diferentes; o Código
        // Secreto usa play.html.
        const playPage = game.model === 'Descarte a Carta' ? 'play-descarte.html'
            : game.model === 'Palpite' ? 'play-palpite.html'
            : 'play.html';

        try {
            let shareCode = game.share_code;
            if (!shareCode) {
                shareCode = await dbService.gerarCodigoCompartilhamento(gameId);
                game.share_code = shareCode;
            }

            const origin = window.location.origin;
            const path = window.location.pathname.replace(/index\.html$/, '').replace(/\/?$/, '/');
            const playUrl = `${origin}${path}${playPage}?code=${shareCode}`;

            document.getElementById('modal-share-url').value = playUrl;
            document.getElementById('modal-share-game-name').innerText = game.name || 'Jogo';
            const desc = document.getElementById('modal-share-desc');
            if (desc) desc.innerText = game.model === 'Descarte a Carta'
                ? 'Qualquer pessoa com este link pode jogar sem precisar de conta: contra o computador, ou com um colega, cada um no seu computador, abrindo este mesmo link. Os resultados ficam no ranking do jogo, inclusive de quem fez 0 ponto.'
                : game.model === 'Palpite'
                ? 'Qualquer pessoa com este link pode jogar sem precisar de conta: 1 aluno + computador, 2 alunos + computador ou 2 alunos sem computador (cada um no seu computador, abrindo este mesmo link — a partida só começa com os dois na sala). As pontuações ficam no ranking do jogo.'
                : 'Qualquer pessoa com este link pode jogar sem precisar de conta. Os resultados ficam no ranking do jogo, inclusive de quem fez 0 ponto.';
            document.getElementById('modal-share').style.display = 'flex';
        } catch (err) {
            console.error(err);
            this.showNotification('Erro ao gerar link de compartilhamento: ' + err.message);
        }
    },

    copyShareUrl: function() {
        const input = document.getElementById('modal-share-url');
        if (!input) return;
        navigator.clipboard.writeText(input.value).then(() => {
            const btn = document.getElementById('modal-share-copy-btn');
            if (btn) {
                const original = btn.innerHTML;
                btn.innerHTML = '<i class="fa-solid fa-check"></i> Copiado!';
                setTimeout(() => { btn.innerHTML = original; }, 2000);
            }
        }).catch(() => {
            input.select();
            document.execCommand('copy');
        });
    },

    closeShareModal: function() {
        document.getElementById('modal-share').style.display = 'none';
    },

    deleteGame: function(gameId) {
        const game = this.state.games.find(g => String(g.id) === String(gameId));
        if (!game) return;

        this.showConfirm(
            'Excluir Jogo',
            `Tem certeza que deseja excluir "${game.name || 'este jogo'}"? Essa ação não pode ser desfeita e o ranking associado também será perdido.`,
            async () => {
                try {
                    // O ranking do Palpite fica em outra tabela e só o dono do
                    // jogo pode apagá-lo (RLS confere o jogo), então sai antes.
                    if (game.model === 'Palpite') {
                        try { await dbService.limparRankingPalpite(game.id); } catch (e) { console.warn('Ranking do Palpite não apagado:', e); }
                    }
                    await dbService.excluirJogo(game.id);
                    this.state.games = this.state.games.filter(g => String(g.id) !== String(gameId));
                    this.renderDashboard();
                    this.showNotification('Jogo excluído com sucesso.');
                } catch (err) {
                    console.error(err);
                    this.showNotification('Erro ao excluir jogo: ' + err.message);
                }
            }
        );
    },

    // --- Gerenciar Ranking (limpar / remover jogadores) ---

    manageRanking: async function(gameId) {
        const game = this.state.games.find(g => String(g.id) === String(gameId));
        if (!game) return;

        const isPalpite = game.model === 'Palpite';
        if (!isPalpite && !game.share_code) {
            this.showNotification('Este jogo ainda não foi compartilhado — gere o link (botão azul) antes de gerenciar o ranking. Sem compartilhamento, nenhum aluno pode ter pontuado nele ainda.');
            return;
        }

        this.state.rankingManageGameId = gameId;
        document.getElementById('modal-ranking-game-name').innerText = game.name || 'Jogo';
        const desc = document.getElementById('modal-ranking-desc');
        if (desc) desc.innerText = isPalpite
            ? 'Partidas jogadas aqui na plataforma e pelo link compartilhado, ordenadas por pontuação.'
            : 'Jogadores que jogaram pelo link público, ordenados por pontuação (quem fez 0 ponto também aparece).';
        document.getElementById('modal-ranking').style.display = 'flex';
        await this.refreshRankingManageList();
    },

    refreshRankingManageList: async function() {
        const game = this.state.games.find(g => String(g.id) === String(this.state.rankingManageGameId));
        const list = document.getElementById('ranking-manage-list');
        if (!game || !list) return;

        list.innerHTML = '<p class="text-slate-400 text-sm text-center py-6"><i class="fa-solid fa-circle-notch fa-spin mr-2"></i>Carregando...</p>';

        try {
            const isPalpite = game.model === 'Palpite';
            let notice = '';
            let rows;
            if (isPalpite) {
                const palpite = await palpiteRankingRows(game);
                rows = palpite.rows;
                if (palpite.platformError) notice = rankingErrorHtml(palpite.platformError, true);
            } else {
                rows = await dbService.listarRankingCompletoJogo(game.share_code);
            }

            if (rows.length === 0) {
                list.innerHTML = notice || '<p class="text-slate-400 text-sm text-center py-8">Nenhum jogador no ranking deste jogo ainda.</p>';
                return;
            }

            // No Descarte a Carta, difficulty_level guarda o modo da partida
            // (ver RANKING_MODES em js/play-descarte.js), não um nível.
            const descarteModes = { 1: '1 aluno + computador', 2: '2 alunos + computador', 3: '2 alunos, sem computador' };
            const isDescarte = game.model === 'Descarte a Carta';
            const detail = r => isPalpite
                ? (r.source === 'link'
                    ? `${r.score} pts &bull; pelo link, ${descarteModes[r.difficulty_level] || ''} &bull; ${r.attempts_used} palavra${r.attempts_used !== 1 ? 's' : ''}`
                    : `${r.score} pts &bull; na plataforma &bull; computador ${r.computer_score} &bull; ${r.words_guessed}/${r.words_played} palavras`)
                : isDescarte
                ? `${r.score} pts &bull; ${descarteModes[r.difficulty_level] || ''}${r.won ? '' : ' &bull; não venceu'}`
                : `${r.score} pts &bull; ${r.attempts_used} tentativa${r.attempts_used !== 1 ? 's' : ''} &bull; Nível ${r.difficulty_level}${r.won ? '' : ' &bull; não acertou o código'}`;
            list.innerHTML = notice + rows.map((r, idx) => `
                <div class="flex items-center gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-100">
                    <span class="text-sm font-black text-slate-400 w-5 text-center shrink-0">${idx + 1}</span>
                    <div class="flex-1 min-w-0">
                        <p class="font-bold text-slate-800 truncate text-sm">${this.escapeCardText(r.player_name)}</p>
                        <p class="text-[11px] text-slate-400">${detail(r)}</p>
                        <p class="text-[11px] text-slate-400">${formatDateTimeBR(r.played_at)}</p>
                    </div>
                    <button onclick="app.removeRankingEntry('${r.id}', '${r.source || ''}')" class="text-red-500 hover:bg-red-100 rounded-xl p-2 shrink-0 transition" title="Remover este jogador do ranking">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>
            `).join('');
        } catch (err) {
            console.error(err);
            list.innerHTML = rankingErrorHtml(err, game.model === 'Palpite');
        }
    },

    // source: 'link' (public_plays) ou '' / 'plataforma' (palpite_ranking, só no Palpite).
    removeRankingEntry: async function(playId, source = '') {
        const game = this.state.games.find(g => String(g.id) === String(this.state.rankingManageGameId));
        try {
            if (game?.model === 'Palpite' && source !== 'link') await dbService.removerRankingPalpite(playId);
            else await dbService.removerPartidaRanking(playId);
            await this.refreshRankingManageList();
        } catch (err) {
            console.error(err);
            this.showNotification('Erro ao remover jogador do ranking: ' + err.message);
        }
    },

    clearRanking: function() {
        const game = this.state.games.find(g => String(g.id) === String(this.state.rankingManageGameId));
        if (!game) return;

        this.showConfirm(
            'Limpar Ranking Completo',
            `Tem certeza que deseja apagar TODO o ranking de "${game.name}"? Todos os jogadores registrados serão removidos permanentemente. Essa ação não pode ser desfeita.`,
            async () => {
                try {
                    if (game.model === 'Palpite') {
                        // Palpite: partidas da plataforma e do link.
                        const results = await Promise.allSettled([
                            dbService.limparRankingPalpite(game.id),
                            game.share_code ? dbService.limparRankingJogo(game.share_code) : Promise.resolve()
                        ]);
                        const failed = results.filter(r => r.status === 'rejected');
                        if (failed.length === results.length) throw failed[0].reason;
                    } else {
                        await dbService.limparRankingJogo(game.share_code);
                    }
                    await this.refreshRankingManageList();
                } catch (err) {
                    console.error(err);
                    this.showNotification('Erro ao limpar ranking: ' + err.message);
                }
            }
        );
    },

    closeRankingModal: function() {
        document.getElementById('modal-ranking').style.display = 'none';
        this.state.rankingManageGameId = null;
    },

    backFromPlayer: function() {
        // Se o professor sair da partida pelo botão real "Voltar" enquanto
        // o tour guiado interativo está ativo (em vez de usar "Sair do
        // tour" ou "Concluir Tour" do próprio painel), encerra o tour aqui
        // — evita deixar o painel coach flutuando, fora de sincronia, sobre
        // uma tela que ele não acompanha mais. NO-OP quando o tour não
        // está ativo. Ver js/core/gameTour.js.
        if (this.state.gameTourActive) this.closeGameTour();

        const isTesting = this.state.isTestingFromCreator;

        this.state.activeGame = null;
        this.state.selectedGameIdForPlay = null;
        this.state.isTestingFromCreator = false;
        // Partida do Palpite: sem estado, os temporizadores das animações
        // dela (ver later() em js/games/palpite/player.js) param sozinhos.
        this.state.palpite = null;

        document.getElementById('back-from-player-btn').classList.add('hidden');
        document.getElementById('save-from-player-btn')?.classList.add('hidden');

        if (isTesting) {
            this.switchView('creator');
            this.showPhase(3);
        } else {
            this.switchView('dashboard');
        }
    }
};
