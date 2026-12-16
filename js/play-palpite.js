// js/play-palpite.js — Página pública do Palpite (link compartilhado, sem
// login). O aluno escolhe entre jogar sozinho contra o computador ou com um
// colega, cada um no seu computador (com ou sem o computador na partida):
// nesse caso os dois abrem este mesmo link, escolhem a mesma opção e a
// partida só começa quando os dois estão na sala — a mesma sala de espera do
// Descarte a Carta (js/games/descarte/net.js, com canais 'palpite-...').
//
// A mesa é a mesma da plataforma: o partial partials/games/palpite/player.html
// e o motor de js/games/palpite/player.js, que esperam um objeto `app` com
// `state` e os métodos de utilidade/modal — montado aqui, sem o resto do app.
// Em rede, o anfitrião (quem convidou, jogador 1) roda a partida e manda cada
// jogada para o convidado (jogador 2), que só desenha e devolve as ações dele.
import { supabase } from './supabase.js?v=2';
import { utilsMethods } from './core/utils.js?v=9';
import { modalMethods } from './core/modals.js?v=1';
import { playerMethods, palpiteEngine as engine } from './games/palpite/player.js?v=7';
import { joinLobby, joinMatch, uid } from './games/descarte/net.js?v=2';

const NET_PREFIX = 'palpite';
const MODE_LABELS = {
    solo: '1 aluno + computador',
    trio: '2 alunos + computador',
    duo: '2 alunos, sem computador'
};
// Tempo máximo esperando o colega aparecer na sala da partida depois de a
// dupla ser formada (ex.: ele fechou a aba nesse instante). Passou disso,
// volta para a sala de espera.
const MATCH_JOIN_TIMEOUT_MS = 12000;

const ps = {
    game: null,
    shareCode: '',
    me: { id: uid(), name: '' },
    mode: null,
    lobby: null,     // sala de espera (joinLobby)
    match: null,     // canal da partida (joinMatch)
    role: null,      // 'host' | 'guest'
    partnerName: '',
    joinTimer: null,
    guestNet: null,
    guestMatchId: null
};

function showScreen(id) {
    document.querySelectorAll('.play-screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + id));
}

function closeGameModals() {
    ['modal-palpite-result', 'modal-confirm'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });
}

function isOnline() { return ps.mode === 'trio' || ps.mode === 'duo'; }

// Partida em andamento que vale a pena confirmar antes de largar.
function matchRunning() {
    const v = app.state.palpite?.view;
    if (!v || v.finished) return false;
    return isOnline() || v.rounds.length > 0;
}

// ─── Partida contra o computador ─────────────────────────────────────────────
function startSolo() {
    ps.mode = 'solo';
    closeGameModals();
    showGame();
    engine.startMatch(app, ps.game, {
        players: [{ name: ps.me.name }], hasCpu: true, mode: 'solo', localIdx: 0, isTest: false
    });
}

// ─── Partida entre alunos (cada um no seu computador) ────────────────────────
function enterLobby(mode) {
    ps.mode = mode;
    document.getElementById('waiting-mode').innerText = MODE_LABELS[mode];
    document.getElementById('waiting-title').innerText = 'Aguardando outro aluno...';
    document.getElementById('waiting-text').innerText =
        `Peça para um colega abrir este mesmo link, digitar o nome e escolher “${MODE_LABELS[mode]}”. A partida começa assim que ele entrar na sala.`;
    showScreen('waiting');
    ps.lobby = joinLobby(supabase, {
        shareCode: ps.shareCode,
        mode,
        me: ps.me,
        prefix: NET_PREFIX,
        onPaired: ({ role, roomId }) => { ps.lobby = null; openMatch(role, roomId); }
    });
}

function openMatch(role, roomId) {
    ps.role = role;
    ps.partnerName = '';
    ps.guestMatchId = null;
    document.getElementById('waiting-title').innerText = 'Colega encontrado!';
    document.getElementById('waiting-text').innerText = 'Preparando a partida...';
    ps.guestNet = { role: 'guest', send: action => ps.match && ps.match.send('action', action) };
    ps.match = joinMatch(supabase, {
        roomId,
        me: ps.me,
        prefix: NET_PREFIX,
        onMessage,
        onPartnerJoin: (p) => {
            ps.partnerName = p.name || 'Colega';
            if (ps.role === 'host' && !app.state.palpite) startOnlineAsHost();
        },
        onPartnerLeave: () => endOnline(`${ps.partnerName || 'O outro aluno'} saiu da partida.`)
    });
    ps.joinTimer = setTimeout(() => {
        if (app.state.palpite) return;
        leaveMatch();
        enterLobby(ps.mode);
    }, MATCH_JOIN_TIMEOUT_MS);
}

// O anfitrião é o jogador 1 (começa a 1ª palavra) e o convidado, o 2; no
// modo com computador, ele também conta os pontos dele aqui.
function startOnlineAsHost() {
    clearTimeout(ps.joinTimer);
    closeGameModals();
    showGame();
    engine.startMatch(app, ps.game, {
        players: [{ name: ps.me.name }, { name: ps.partnerName || 'Colega' }],
        hasCpu: ps.mode === 'trio',
        mode: ps.mode,
        localIdx: 0,
        net: { role: 'host', send: msg => ps.match && ps.match.send('state', msg) }
    });
}

function onMessage(event, payload) {
    if (event === 'bye') { endOnline(`${ps.partnerName || 'O outro aluno'} saiu da partida.`); return; }
    if (ps.role === 'host') {
        if (event === 'action') engine.remoteAction(app, 1, payload);
        else if (event === 'restart') {
            startOnlineAsHost();
            app.showNotification(`${ps.partnerName || 'Seu colega'} começou uma nova partida.`, 'Nova partida');
        }
        return;
    }
    if (event === 'state') {
        clearTimeout(ps.joinTimer);
        const isNewMatch = payload.matchId && payload.matchId !== ps.guestMatchId;
        if (isNewMatch) {
            const hadMatch = !!ps.guestMatchId;
            ps.guestMatchId = payload.matchId;
            closeGameModals();
            if (hadMatch && !ps.restartRequested) {
                app.showNotification(`${ps.partnerName || 'Seu colega'} começou uma nova partida.`, 'Nova partida');
            }
            ps.restartRequested = false;
        }
        if (!document.getElementById('screen-game').classList.contains('active')) showGame();
        engine.receive(app, payload, { game: ps.game, net: ps.guestNet, localIdx: 1 });
    }
}

function leaveMatch() {
    clearTimeout(ps.joinTimer);
    if (ps.lobby) { ps.lobby.leave(); ps.lobby = null; }
    if (ps.match) { ps.match.leave(); ps.match = null; }
}

// Sai da partida (ou da espera) e volta para a escolha de modo.
function exitToModes() {
    leaveMatch();
    engine.stop(app);
    app.state.activeGame = null;
    ps.guestMatchId = null;
    closeGameModals();
    showModes();
}

function endOnline(message) {
    if (!ps.match) return;
    exitToModes();
    app.showNotification(message, 'Partida encerrada');
}

function showGame() {
    showScreen('game');
    document.getElementById('back-from-player-btn')?.classList.remove('hidden');
    document.getElementById('save-from-player-btn')?.classList.add('hidden');
}

// ─── Ranking (só partidas jogadas pelo link compartilhado) ───────────────────
// Mesma tabela do Código Secreto e do Descarte (public_plays), sem colunas
// novas: no Palpite, difficulty_level guarda o modo da partida (ver
// RANKING_MODES), code_size o número de participantes (contando o
// computador) e attempts_used, quantas palavras foram jogadas. Cada
// computador registra só o resultado do aluno que está nele. Como no
// ranking da plataforma, entram todas as partidas, pela pontuação.
const RANKING_MODES = { solo: 1, trio: 2, duo: 3 };
const RANKING_MODE_LABELS = { 1: MODE_LABELS.solo, 2: MODE_LABELS.trio, 3: MODE_LABELS.duo };
const RANKING_LIMIT = 10;

function formatDateTimeBR(dateStr) {
    const d = new Date(dateStr);
    if (!dateStr || isNaN(d.getTime())) return '';
    return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

function showModes() {
    showScreen('mode');
    loadRanking();
}

function fetchRanking() {
    return supabase.from('public_plays').select('*')
        .eq('share_code', ps.shareCode)
        .order('score', { ascending: false })
        .order('attempts_used', { ascending: true })
        .order('played_at', { ascending: true })
        .limit(RANKING_LIMIT);
}

function rankingRowsHtml(rows, highlightId) {
    const me = (ps.me.name || '').toLowerCase();
    return rows.map((play, idx) => {
        const medal = idx === 0 ? '<i class="fa-solid fa-medal text-amber-400"></i>'
            : idx === 1 ? '<i class="fa-solid fa-medal text-slate-400"></i>'
            : idx === 2 ? '<i class="fa-solid fa-medal text-amber-700"></i>'
            : `<span class="text-sm font-black text-slate-500">${idx + 1}</span>`;
        const isMe = highlightId ? play.id === highlightId : play.player_name.toLowerCase() === me;
        const words = Number(play.attempts_used) || 0;
        return `
            <div class="flex items-center gap-3 p-3 rounded-2xl border ${idx === 0 ? 'bg-amber-50 border-amber-200' : 'bg-white border-slate-100'} ${isMe ? 'ring-2 ring-[#EA3257]' : ''}">
                <div class="w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${idx < 3 ? '' : 'bg-slate-100'}">${medal}</div>
                <div class="flex-1 min-w-0 text-left">
                    <p class="font-bold text-slate-800 truncate text-sm">${app.escapeCardText(play.player_name)}${isMe ? ' <span class="text-[#EA3257] text-xs">(você)</span>' : ''}</p>
                    <p class="text-[11px] text-slate-400">${RANKING_MODE_LABELS[play.difficulty_level] || ''}${words ? ` &bull; ${words} palavra${words === 1 ? '' : 's'}` : ''} &bull; ${formatDateTimeBR(play.played_at)}</p>
                </div>
                <span class="font-black text-[#EA3257] text-lg shrink-0">${play.score} <span class="text-xs">pts</span></span>
            </div>`;
    }).join('');
}

async function loadRanking() {
    const list = document.getElementById('ranking-list');
    if (!list) return;
    list.innerHTML = '<p class="text-slate-400 text-sm text-center py-4"><i class="fa-solid fa-circle-notch fa-spin mr-2"></i>Carregando...</p>';
    try {
        const { data, error } = await fetchRanking();
        if (error) throw error;
        list.innerHTML = data && data.length
            ? rankingRowsHtml(data, null)
            : '<p class="text-slate-400 text-sm text-center py-4">Ninguém jogou ainda. Seja o primeiro!</p>';
    } catch (err) {
        console.warn('Não foi possível carregar o ranking:', err.message);
        list.innerHTML = '<p class="text-red-400 text-sm text-center py-4">Não foi possível carregar o ranking agora.</p>';
    }
}

// Chamado pelo motor quando a partida termina (showResultModal): grava o
// resultado do aluno deste computador e mostra o ranking no modal.
async function saveMatchResult(result, rankingEl) {
    rankingEl.innerHTML = '<p class="pl-ranking-msg"><i class="fa-solid fa-circle-notch fa-spin mr-1"></i> Salvando no ranking...</p>';
    const st = app.state.palpite;
    try {
        const { data, error } = await supabase.from('public_plays').insert([{
            share_code: ps.shareCode,
            player_name: ps.me.name,
            score: result.score,
            attempts_used: result.wordsPlayed,
            won: !!result.won,
            difficulty_level: RANKING_MODES[ps.mode] || 1,
            code_size: result.players
        }]).select().single();
        if (error) throw error;
        const [{ data: rows, error: listError }, { count: better }] = await Promise.all([
            fetchRanking(),
            supabase.from('public_plays').select('id', { count: 'exact', head: true })
                .eq('share_code', ps.shareCode)
                .gt('score', data.score)
        ]);
        if (listError) throw listError;
        if (app.state.palpite !== st) return;
        const place = (better || 0) + 1;
        rankingEl.innerHTML = `
            <p class="pl-ranking-msg mb-2"><i class="fa-solid fa-ranking-star mr-1 text-amber-500"></i> Você ficou em <strong>${place}º lugar</strong> no ranking deste jogo.</p>
            <div class="space-y-2">${rankingRowsHtml(rows || [], data.id)}</div>`;
    } catch (err) {
        console.warn('Não foi possível salvar o resultado no ranking:', err.message);
        if (app.state.palpite === st) {
            rankingEl.innerHTML = '<p class="pl-ranking-msg is-error">Não foi possível salvar no ranking agora.</p>';
        }
    }
}

// ─── Objeto `app` usado pelo motor e pelos onclick do partial/modais ─────────
const app = {
    state: { palpite: null, activeGame: null },
    ...utilsMethods,
    ...modalMethods,
    ...playerMethods,

    // "Nova Partida" (barra lateral) e "Jogar Novamente" (fim de partida).
    palpiteRestartMatch() {
        const restart = () => {
            closeGameModals();
            if (!isOnline()) { startSolo(); return; }
            if (!ps.match) return;
            if (ps.role === 'host') startOnlineAsHost();
            else { ps.restartRequested = true; ps.match.send('restart', {}); }
        };
        if (matchRunning()) {
            app.showConfirm('Nova Partida', isOnline()
                ? 'A partida atual será encerrada para os dois jogadores. Começar outra?'
                : 'Começar uma nova partida? Os pontos desta partida serão perdidos.', restart);
            return;
        }
        restart();
    },

    // Botão "Voltar" da mesa.
    backFromPlayer() {
        if (isOnline() && matchRunning()) {
            app.showConfirm('Sair da Partida', 'Se você sair, a partida termina para o seu colega também. Deseja sair?', exitToModes);
            return;
        }
        exitToModes();
    },

    // "Sair" do resultado.
    palpiteExit() { exitToModes(); },

    // Fim de partida (o motor chama em showResultModal): grava no ranking.
    onPalpiteMatchEnd(result, rankingEl) { saveMatchResult(result, rankingEl); },

    startFromWelcome() {
        const input = document.getElementById('player-name-input');
        const name = (input ? input.value : '').trim().replace(/\s+/g, ' ').slice(0, 40);
        if (!name) {
            if (input) { input.classList.add('border-red-400'); input.focus(); }
            return;
        }
        if (input) input.classList.remove('border-red-400');
        ps.me.name = name;
        try { localStorage.setItem('made.palpite.lastPlayer', name); } catch (e) {}
        document.getElementById('mode-player-name').innerText = name;
        showModes();
    },

    chooseMode(mode) {
        if (mode === 'solo') startSolo();
        else enterLobby(mode);
    },

    cancelWaiting() {
        exitToModes();
    },

    goToWelcome() {
        showScreen('welcome');
    }
};
window.app = app;

// ─── Inicialização ───────────────────────────────────────────────────────────
async function init() {
    ps.shareCode = new URLSearchParams(window.location.search).get('code') || '';
    const fail = (msg) => {
        document.getElementById('error-message').innerText = msg;
        showScreen('error');
    };
    if (!ps.shareCode) { fail('Nenhum código de jogo foi fornecido na URL. Verifique o link.'); return; }

    try {
        const [{ data, error }, partial] = await Promise.all([
            supabase.from('jogos').select('*').eq('share_code', ps.shareCode).single(),
            fetch(`partials/games/palpite/player.html?v=${Date.now()}`, { cache: 'no-store' }).then(r => r.text())
        ]);
        if (error || !data) throw new Error('Jogo não encontrado ou link inválido.');

        // Link de outro modelo aberto nesta página.
        if (data.model !== 'Palpite') {
            const page = (data.model === 'Descarte a Carta' || data.model === 'Eliminação') ? 'play-descarte.html' : 'play.html';
            window.location.replace(`${page}${window.location.search}`);
            return;
        }

        ps.game = {
            ...data,
            frontDesign: data.frontdesign,
            backDesign: data.backdesign,
            disciplineInfo: data.disciplineinfo
        };
        if (engine.countPlayable(ps.game) < engine.MIN_MATCH_WORDS) {
            throw new Error(`Este jogo ainda não tem ${engine.MIN_MATCH_WORDS} palavras completas para jogar. Avise o professor.`);
        }
        document.getElementById('palpite-mount').innerHTML = partial;

        const info = ps.game.disciplineInfo || {};
        document.title = `${ps.game.name || 'Palpite'} — MADE`;
        document.getElementById('welcome-game-name').innerText = ps.game.name || 'Jogo sem título';
        document.getElementById('welcome-disciplina').innerText = info.disciplina || '-';
        document.getElementById('welcome-conteudo').innerText = info.conteudo || '-';
        document.getElementById('welcome-serie').innerText = info.serie || '-';
        const autores = Array.isArray(info.autores) ? info.autores.filter(Boolean) : [];
        document.getElementById('welcome-autores').innerText = autores.length ? autores.join(', ') : '-';

        let last = '';
        try { last = localStorage.getItem('made.palpite.lastPlayer') || ''; } catch (e) {}
        const input = document.getElementById('player-name-input');
        if (input && last) input.value = last;

        showScreen('welcome');
        input?.focus();
    } catch (err) {
        console.error(err);
        fail(err.message || 'Erro ao carregar o jogo.');
    }
}

window.addEventListener('click', (event) => {
    if (event.target === document.getElementById('modal-notification')) app.closeNotification();
});
// Fechar a aba avisa o colega na hora (a presença também perceberia, mais devagar).
window.addEventListener('pagehide', () => leaveMatch());

document.addEventListener('DOMContentLoaded', init);
