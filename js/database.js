// js/database.js
import { supabase, passwordRecoveryPending } from './supabase.js?v=2'

/**
 * Remap: converte objeto cru do Supabase (snake_case) para camelCase do app.
 */
// Nomes antigos de modelo, ainda gravados em jogos salvos antes da troca.
const LEGACY_MODEL_NAMES = { 'Eliminação': 'Descarte a Carta' }

function remapJogo(jogo) {
    return {
        ...jogo,
        model: LEGACY_MODEL_NAMES[jogo.model] || jogo.model,
        frontDesign: jogo.frontdesign,
        backDesign: jogo.backdesign,
        disciplineInfo: jogo.disciplineinfo
    }
}

/**
 * Extrai o perfil (role, nome, gênero, idade) do user_metadata do Supabase
 * Auth. `fallback` é usado logo após o cadastro, quando o retorno do
 * signUp às vezes ainda não ecoa os campos recém-enviados.
 */
function extrairPerfil(userMetadata, fallback) {
    const meta = userMetadata || {}
    const fb = fallback || {}
    return {
        role: meta.role || fb.role || 'professor',
        name: meta.name ?? fb.name ?? '',
        gender: meta.gender ?? fb.gender ?? 'prefiro_nao_informar',
        age: meta.age ?? fb.age ?? null
    }
}

/**
 * Camada de abstração para o banco de dados.
 * Se você mudar de banco no futuro, basta alterar este arquivo.
 */
export const dbService = {
    // --- JOGOS ---

    async listarJogos() {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return []

        const { data, error } = await supabase
            .from('jogos')
            .select('*')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })

        if (error) throw error
        return data.map(remapJogo)
    },

    async salvarJogo(jogo) {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) throw new Error("Usuário não autenticado")

        const payload = {
            name: jogo.name,
            model: jogo.model,
            frontdesign: jogo.frontDesign || null,
            backdesign: jogo.backDesign || null,
            disciplineinfo: jogo.disciplineInfo || null,
            regra: jogo.regra || "",
            objetivo: jogo.objetivo || "",
            enunciado: jogo.enunciado || "",
            explicacao: jogo.explicacao || "",
            cards: jogo.cards || [],
            // Coluna já é snake_case sem case-folding (ao contrário de
            // frontdesign/backdesign/disciplineinfo), então não precisa de
            // remap em remapJogo() — o app lê/escreve is_draft diretamente.
            // Default true só protege objetos antigos em memória que
            // antecedem este campo; o valor em si nunca é decidido aqui —
            // quem decide é editorShell.js (getDefaultData/saveGame).
            is_draft: jogo.is_draft !== false,
            user_id: user.id
        }

        // Preserva share_code se o jogo já tinha um
        if (jogo.share_code) payload.share_code = jogo.share_code

        console.log("Enviando payload para o Supabase:", payload)

        const isNew = !jogo.id || String(jogo.id).startsWith('game-')
        if (!isNew) {
            payload.id = jogo.id
        }

        const { data, error } = await supabase
            .from('jogos')
            .upsert([payload])
            .select()

        if (error) {
            const errorMsg = `Erro Supabase (${error.code}): ${error.message}${error.hint ? ' - ' + error.hint : ''}`
            console.error("Erro detalhado:", error)
            alert(errorMsg)
            throw error
        }
        // FIX: remapeia retorno para camelCase, evitando que disciplineInfo/autores
        // fiquem undefined no state.games imediatamente após o save.
        return remapJogo(data[0])
    },

    async excluirJogo(id) {
        const { error } = await supabase
            .from('jogos')
            .delete()
            .eq('id', id)

        if (error) throw error
        return true
    },

    // --- COMPARTILHAMENTO ---

    /**
     * Gera um código único de 6 chars para compartilhar o jogo publicamente.
     * Salva o share_code no banco e retorna o código gerado.
     */
    async gerarCodigoCompartilhamento(jogoId) {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) throw new Error("Não autenticado")

        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
        const code = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')

        const { error } = await supabase
            .from('jogos')
            .update({ share_code: code })
            .eq('id', jogoId)
            .eq('user_id', user.id)

        if (error) throw error
        return code
    },

    /**
     * Busca um jogo pelo share_code sem necessidade de autenticação.
     * Requer RLS policy: SELECT WHERE share_code IS NOT NULL.
     */
    async obterJogoPorCodigo(shareCode) {
        const { data, error } = await supabase
            .from('jogos')
            .select('*')
            .eq('share_code', shareCode)
            .single()

        if (error) throw error
        if (!data) throw new Error('Jogo não encontrado')
        return remapJogo(data)
    },

    /**
     * Salva resultado de uma partida pública na tabela public_plays.
     */
    async salvarResultadoPublico({ shareCode, playerName, score, attemptsUsed, won, difficultyLevel, codeSize }) {
        const { error } = await supabase
            .from('public_plays')
            .insert([{
                share_code: shareCode,
                player_name: playerName,
                score,
                attempts_used: attemptsUsed,
                won,
                difficulty_level: difficultyLevel,
                code_size: codeSize
            }])

        if (error) throw error
    },

    /**
     * Retorna o ranking de um jogo compartilhado (top 20, só vitórias).
     */
    async listarRankingJogo(shareCode) {
        const { data, error } = await supabase
            .from('public_plays')
            .select('*')
            .eq('share_code', shareCode)
            .eq('won', true)
            .order('score', { ascending: false })
            .order('played_at', { ascending: true })
            .limit(20)

        if (error) throw error
        return data || []
    },

    /**
     * Retorna TODO o ranking de um jogo compartilhado (só vitórias, sem limite
     * de 20) — usado pelo painel "Gerenciar Ranking" do dashboard, onde o
     * professor precisa ver e remover qualquer jogador, não só o Top 20.
     */
    async listarRankingCompletoJogo(shareCode) {
        const { data, error } = await supabase
            .from('public_plays')
            .select('*')
            .eq('share_code', shareCode)
            .eq('won', true)
            .order('score', { ascending: false })
            .order('played_at', { ascending: true })

        if (error) throw error
        return data || []
    },

    /**
     * Todas as partidas de um jogo compartilhado, vitórias e derrotas — o
     * Palpite (link: play-palpite.html) ranqueia pela pontuação de qualquer
     * partida, não só das vitórias.
     */
    async listarJogadasLink(shareCode) {
        const { data, error } = await supabase
            .from('public_plays')
            .select('*')
            .eq('share_code', shareCode)
            .order('score', { ascending: false })
            .order('played_at', { ascending: true })

        if (error) throw error
        return data || []
    },

    /**
     * Remove uma partida específica do ranking (um jogador individual).
     * Requer a policy de DELETE em public_plays (ver
     * supabase-migrations-ranking-admin.sql) — sem ela, o Supabase retorna
     * sucesso mas 0 linhas afetadas (RLS silenciosamente não apaga nada).
     */
    async removerPartidaRanking(playId) {
        const { error } = await supabase
            .from('public_plays')
            .delete()
            .eq('id', playId)

        if (error) throw error
    },

    /**
     * Apaga TODAS as partidas (vitórias e derrotas) registradas para um jogo
     * compartilhado — reset completo do ranking. Mesma dependência de RLS do
     * método acima.
     */
    async limparRankingJogo(shareCode) {
        const { error } = await supabase
            .from('public_plays')
            .delete()
            .eq('share_code', shareCode)

        if (error) throw error
    },

    // --- RANKING DO PALPITE (partidas na plataforma) ---
    // Tabela palpite_ranking (ver supabase-migrations-palpite.sql). Diferente
    // de public_plays, não depende de link compartilhado: o Palpite, por
    // enquanto, só é jogado na conta do professor, e cada partida guarda o
    // nome de quem jogou. Só o dono do jogo lê, grava e apaga (RLS).

    async salvarRankingPalpite({ jogoId, playerName, score, computerScore, wordsPlayed, wordsGuessed }) {
        const { data, error } = await supabase
            .from('palpite_ranking')
            .insert([{
                jogo_id: String(jogoId),
                player_name: playerName,
                score,
                computer_score: computerScore,
                words_played: wordsPlayed,
                words_guessed: wordsGuessed
            }])
            .select()

        if (error) throw error
        return data?.[0] || null
    },

    async listarRankingPalpite(jogoId, limit = null) {
        let query = supabase
            .from('palpite_ranking')
            .select('*')
            .eq('jogo_id', String(jogoId))
            .order('score', { ascending: false })
            .order('words_played', { ascending: true })
            .order('played_at', { ascending: true })
        if (limit) query = query.limit(limit)

        const { data, error } = await query
        if (error) throw error
        return data || []
    },

    async removerRankingPalpite(id) {
        const { error } = await supabase
            .from('palpite_ranking')
            .delete()
            .eq('id', id)

        if (error) throw error
    },

    async limparRankingPalpite(jogoId) {
        const { error } = await supabase
            .from('palpite_ranking')
            .delete()
            .eq('jogo_id', String(jogoId))

        if (error) throw error
    },

    // --- USUÁRIOS / AUTH ---

    async login(email, password) {
        const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password,
        })

        if (error) throw error
        // Retornamos o usuário com o perfil (role, nome, gênero, idade) extraído do metadata
        return {
            ...data.user,
            ...extrairPerfil(data.user.user_metadata)
        }
    },

    // profile: { role, name, gender, age } — age pode vir null quando o
    // professor/aluno não informou no cadastro.
    async registrar(email, password, profile) {
        const { role, name, gender, age } = profile || {}
        const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: {
                data: { role, name, gender, age }
            }
        })

        if (error) throw error
        // hasSession: true quando o Supabase confirma o cadastro na hora (sem exigir
        // clique em link de email) — nesse caso o usuário já está autenticado.
        return {
            user: data.user ? { ...data.user, ...extrairPerfil(data.user.user_metadata, profile) } : null,
            hasSession: !!data.session
        }
    },

    async resetPasswordForEmail(email) {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: window.location.origin + window.location.pathname
        })
        if (error) throw error
    },

    async updatePassword(newPassword) {
        const { error } = await supabase.auth.updateUser({ password: newPassword })
        if (error) throw error
    },

    onAuthStateChange(callback) {
        return supabase.auth.onAuthStateChange(callback)
    },

    async getCurrentUser() {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return null
        return {
            ...user,
            ...extrairPerfil(user.user_metadata)
        }
    },

    // Faz merge explícito com o user_metadata atual antes de enviar — não
    // confiamos no updateUser() do Supabase para preservar sozinho os campos
    // que não estão em `fields` (ex.: atualizar só o nome não pode apagar o
    // role já salvo).
    async updateUserProfile(fields) {
        const { data: { user } } = await supabase.auth.getUser()
        const merged = { ...(user?.user_metadata || {}), ...fields }
        const { error } = await supabase.auth.updateUser({ data: merged })
        if (error) throw error
    },

    async updateUserRole(role) {
        return this.updateUserProfile({ role })
    },

    isPasswordRecoveryPending() {
        return passwordRecoveryPending
    },

    async logout() {
        const { error } = await supabase.auth.signOut()
        if (error) throw error
    },

    // --- STORAGE (IMAGENS) ---

    /**
     * Faz upload de um arquivo para o bucket 'imagens_jogos'
     * @param {File|Blob} file O arquivo a ser enviado
     * @param {string} path O caminho/nome do arquivo no bucket
     */
    async uploadImagem(file, path) {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) throw new Error("Usuário não autenticado para upload")

        // Sanitização básica do path
        const cleanPath = path.normalize('NFD').replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, '-').toLowerCase()

        console.log(`Tentando upload para: imagens_jogos/${cleanPath} como usuário: ${user.id}`);

        const { data, error } = await supabase.storage
            .from('imagens_jogos')
            .upload(cleanPath, file, {
                cacheControl: '3600',
                contentType: file.type || 'application/octet-stream'
            })
        
        if (error) {
            console.error("Erro detalhado no upload Supabase:", error)
            // Lança o erro com a mensagem do Supabase para o app capturar
            throw new Error(error.message || "Erro desconhecido no upload")
        }
        
        // Retorna a URL pública do arquivo
        const { data: { publicUrl } } = supabase.storage
            .from('imagens_jogos')
            .getPublicUrl(cleanPath)
            
        return publicUrl
    },

    /**
     * Lista todas as imagens do usuário no bucket
     * @param {string} userId ID do usuário logado
     */
    async listarImagensUsuario(userId) {
        const { data, error } = await supabase.storage
            .from('imagens_jogos')
            .list(userId, {
                limit: 100,
                offset: 0,
                sortBy: { column: 'name', order: 'desc' }
            })
        
        if (error) throw error
        
        // Mapeia os arquivos para retornar suas URLs públicas
        return data.map(file => {
            const { data: { publicUrl } } = supabase.storage
                .from('imagens_jogos')
                .getPublicUrl(`${userId}/${file.name}`)
            return {
                name: file.name,
                url: publicUrl,
                created_at: file.created_at
            }
        })
    }
}
