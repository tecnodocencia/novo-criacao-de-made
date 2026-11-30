-- ============================================================
-- MADE — Migration: ranking do modelo "Palpite"
-- Execute este SQL no painel do Supabase:
-- SQL Editor > New Query > Cole e execute
--
-- Contexto: o Palpite (3º modelo, inspirado no jogo Perfil) é jogado, por
-- enquanto, só na plataforma, na conta do professor (sem link público). Cada
-- partida termina com o nome de quem jogou e os pontos dele e do computador.
-- O ranking de public_plays não serve aqui porque depende de share_code
-- (link público), então o Palpite ganha uma tabela própria.
--
-- jogo_id é TEXT (com cast nas políticas) para funcionar qualquer que seja o
-- tipo da coluna jogos.id. O app apaga o ranking junto quando o professor
-- exclui o jogo (js/core/dashboard.js > deleteGame).
-- ============================================================

CREATE TABLE IF NOT EXISTS palpite_ranking (
    id              UUID        DEFAULT gen_random_uuid() PRIMARY KEY,
    jogo_id         TEXT        NOT NULL,
    player_name     TEXT        NOT NULL,
    score           INTEGER     NOT NULL DEFAULT 0,  -- pontos do jogador
    computer_score  INTEGER     NOT NULL DEFAULT 0,  -- pontos do computador
    words_played    INTEGER     NOT NULL DEFAULT 0,  -- palavras jogadas na partida
    words_guessed   INTEGER     NOT NULL DEFAULT 0,  -- palavras que o jogador acertou
    played_at       TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_palpite_ranking_jogo
    ON palpite_ranking(jogo_id, score DESC, words_played ASC, played_at ASC);

ALTER TABLE palpite_ranking ENABLE ROW LEVEL SECURITY;

-- Só o dono do jogo (professor autenticado) grava, lê e apaga o ranking dele.
CREATE POLICY "Owner can insert palpite ranking"
    ON palpite_ranking
    FOR INSERT
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM jogos
            WHERE jogos.id::text = palpite_ranking.jogo_id
              AND jogos.user_id = auth.uid()
        )
    );

CREATE POLICY "Owner can read palpite ranking"
    ON palpite_ranking
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM jogos
            WHERE jogos.id::text = palpite_ranking.jogo_id
              AND jogos.user_id = auth.uid()
        )
    );

CREATE POLICY "Owner can delete palpite ranking"
    ON palpite_ranking
    FOR DELETE
    USING (
        EXISTS (
            SELECT 1 FROM jogos
            WHERE jogos.id::text = palpite_ranking.jogo_id
              AND jogos.user_id = auth.uid()
        )
    );
