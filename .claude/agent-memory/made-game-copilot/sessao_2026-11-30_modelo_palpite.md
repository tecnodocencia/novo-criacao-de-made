---
name: sessao_2026-11-30_modelo_palpite
description: 3º modelo "Palpite" (inspirado no Perfil) — onde está cada parte, regras adotadas onde o documento do projeto era ambíguo, link compartilhado com partidas em rede (2026-12-16) e a migration do ranking que o usuário precisa rodar
metadata:
  type: project
---

Pedido (2026-11-30): 3º jogo do MADE, "Palpite", a partir do documento
"JOGO PERFIL - PALPITE" (área, 4 assuntos, ≥2 palavras por assunto, 5 a 10
dicas iguais para todas, tabela de pontos 10/8/6/3/1 e computador = 10 - pontos,
"Perder a vez" com mais de 5 dicas, mínimo 3 palavras por partida, ranking).
Na plataforma (conta do professor): 1 jogador x computador; o computador
só "pergunta"; sem tabuleiro. Link compartilhado: ver seção abaixo.

## Arquivos
- `js/games/palpite/` — model.js (regras, normalizeAnswer, pointsForStep,
  getDefaultData, getExampleCards), cards.js (desenho das cartas, usado pelo
  jogo, prévia e revisão), editorCartas.js, review.js, player.js (motor), index.js.
- `partials/games/palpite/` (editor-step4.html, player.html), `css/palpite.css`,
  `imagens/modelos/palpite.svg`. Modais estáticos em index.html:
  `#modal-palpite-word`, `#modal-palpite-player`, `#modal-palpite-result`.
- Dados em `jogos.cards` (jsonb): `{ area, numDicas, subjects:[{id,name,words:[{id,word,alternatives,clues[10]}]}] }`.
  clues guarda sempre 10 posições; jogo/validação usam só as `numDicas` primeiras.

## Decisões (documento ambíguo — confirmar com o usuário se ele pedir mudança)
- "Perder a vez" = casa EXTRA sorteada entre os números (N dicas + 1 casa).
  Gasta uma escolha (sem dica, sem palpite). Pontos por escolha:
  round(10 - 9*(k-1)/(T-1)), T = total de casas → com 5 dá 10,8,6,3,1.
- Ordem das dicas sorteada a cada rodada; palpite errado não perde pontos,
  só volta a escolher; botão "Ver outra dica" = passar sem palpitar.
- Palpite ignora acento, maiúsculas, espaços e pontuação (NFKD); professor
  pode cadastrar "outras respostas aceitas" (ex.: Intersecção).
- Encerrar partida liberado depois de 3 palavras; no meio de uma rodada a
  palavra atual não conta.

## Ranking (PENDENTE do usuário)
Tabela própria `palpite_ranking` — rodar `supabase-migrations-palpite.sql`
no Supabase. Sem ela o jogo funciona, mas o resultado mostra o aviso para
rodar a migration. Jogar (tela inicial) pede o nome do jogador; Testar Jogo
não grava. Gerenciar Ranking do dashboard lê/apaga dessa tabela quando o
modelo é Palpite (junto com as partidas do link, ver abaixo); deleteGame
apaga o ranking antes do jogo (RLS confere o dono pelo jogo).

## Link compartilhado (pedido 2026-12-16)
`play-palpite.html` + `js/play-palpite.js` (cópia do esquema do Descarte):
"1 aluno + computador", "2 alunos + computador" e "2 alunos, sem
computador"; os modos com 2 alunos são EM REDE e só começam com os dois na
sala (net.js do Descarte com `prefix: 'palpite'` → canais `palpite-lobby`/
`palpite-match`). play.html e play-descarte.html redirecionam códigos do
Palpite para lá; dashboard.shareGame gera o link.
- Regras com 2 alunos (decisão minha, confirmar se o usuário pedir mudança):
  revezam-se na MESMA palavra; errou, passou ("Passar a vez") ou tirou
  "Perder a vez" → vez do colega; quem acerta ganha pointsForStep(escolhas
  já feitas na palavra); computador (trio) fica com 10 - pontos; sem
  computador (duo) o resto não vai para ninguém; a cada palavra começa um
  aluno diferente; qualquer um avança/encerra.
- Motor (player.js) reescrito: `st.logic` (só no computador que manda) +
  `emit({fx}, view)` → fila de efeitos animados (`st.queue`, runEffect) que
  desenha a partir de `st.view` (sem a palavra secreta). Em rede o anfitrião
  manda cada {matchId, seq, fx, view} ao convidado; convidado manda ações
  (pick/guess/pass/next/stop) e fica `pending` até a resposta. API:
  `palpiteEngine` (startMatch, receive, remoteAction, stop).
- Ranking do link: public_plays com TODAS as partidas (não só vitórias),
  difficulty_level = modo (1 solo, 2 trio, 3 duo), code_size = participantes,
  attempts_used = palavras jogadas. Gerenciar Ranking do Palpite junta
  palpite_ranking + public_plays (`source` 'plataforma'/'link' no remover).

## Textos automáticos (Regra/Objetivo/Enunciado/Explicação)
Seguem o modelo de texto do usuário (buildTexts em model.js): os "xx" são
preenchidos com área, nomes dos 4 assuntos e números das dicas (1 a N, ou
1 a N+1 com "Perder a vez"). refreshAutoTexts só troca textos ainda
automáticos (vazios, iguais ao gerado antes da mudança ou ao padrão antigo);
texto editado à mão pelo professor nunca muda. Ganchos genéricos usados por
editorShell.js: `autoTexts`/`syncAutoTexts` no módulo do jogo (index.js) e
o 3º parâmetro `prevAuto` de reconcileModelTexts (troca de modelo).
Regra diz "contra o computador, outro jogador ou ambos" (texto do usuário),
embora por enquanto só exista o modo contra o computador.
Objetivo (definido pelo usuário): "Por meio de palpites, adivinhar a palavra
secreta usando o menor número de dicas possível." (sem falar do computador)
— o objetivo do modelo de texto original
("adivinhar o maior número de palavras secretas...") foi considerado errado;
versões antigas ficam em OLD_DEFAULT_TEXTS para migrar jogos já salvos.

## Vídeo "Entenda o Jogo" do Palpite (2026-12-16)
`animacao/palpite/index.html` + `audio/narracao-{dora,alex}.mp3`, mesmo motor
do vídeo do Descarte (cópia com as peças do Palpite: carta da palavra, cartas
numeradas com o verso Matemática 1, robô, campo de palpite, placar). Botão na
3ª coluna de `#model-video-row` (partials/core/editor-shell.html) e entrada
'Palpite' em GAME_VIDEOS (js/core/gameTour.js). Roteiro aprovado pelo usuário:
https://claude.ai/artifact/EjiZHK3iGZepKdBSZxA9a7
- Vozes dos 3 vídeos (conferidas pelo timbre dos MP3 antigos, não estavam
  anotadas): Microsoft Edge TTS, velocidade padrão — Dora =
  pt-BR-ThalitaMultilingualNeural, Alex = pt-BR-AntonioNeural.
- Narração: cada cena é um texto só (frases unidas por espaço), silêncio
  aparado, 0,30 s no início, 0,55 s entre cenas; MP3 24 kHz mono 96 kbps;
  `TL` = início de cada frase pelos limites de palavra (WordBoundary).

