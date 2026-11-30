// js/games/palpite/model.js
//
// Modelo "Palpite" (inspirado no jogo de tabuleiro Perfil). O professor
// cadastra uma ÁREA (ex.: Matemática), exatamente 4 ASSUNTOS (ex.: Álgebra,
// Geometria, Conjunto, Número), pelo menos 2 PALAVRAS secretas por assunto e,
// para cada palavra, o mesmo número de DICAS (5 a 10, igual para todas).
//
// Partida (só na plataforma, 1 jogador x computador; o computador é quem
// "pergunta"): a cada rodada o computador sorteia um assunto e uma palavra
// dele; o jogador escolhe o número de uma dica, lê a dica e pode dar um
// palpite. Quanto menos dicas forem usadas, mais pontos: o jogador ganha
// pointsForStep() e o computador fica com o resto (10 - pontos do jogador).
// Com mais de 5 dicas, uma das casas numeradas é "Perder a vez" (sem dica e
// sem palpite naquela escolha). Mínimo de 3 palavras por partida; depois
// disso o jogador pode encerrar quando quiser. Ver player.js.

export const SUBJECT_COUNT = 4;
export const MIN_WORDS_PER_SUBJECT = 2;
export const MAX_WORDS_PER_SUBJECT = 12;
export const MIN_DICAS = 5;
export const MAX_DICAS = 10;
export const MIN_MATCH_WORDS = 3;
export const MAX_POINTS = 10;

export function uuid() {
    return (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Compara palpites ignorando acentos, maiúsculas/minúsculas, espaços e
// pontuação ("Equação do 1º grau" = "equacao do 1o grau" = "EQUACAODO1OGRAU"),
// mas NÃO aceita a palavra escrita errada. NFKD também transforma º/ª em o/a
// e ² em 2.
export function normalizeAnswer(text) {
    return String(text || '')
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
}

// A palavra certa e as "outras respostas aceitas" cadastradas pelo professor.
export function acceptedAnswers(word) {
    return [word?.word, ...(word?.alternatives || [])]
        .map(normalizeAnswer)
        .filter(Boolean);
}

export function isCorrectGuess(guess, word) {
    const g = normalizeAnswer(guess);
    return !!g && acceptedAnswers(word).includes(g);
}

// Com mais de 5 dicas o jogo inclui uma casa "Perder a vez".
export function hasLoseTurn(numDicas) {
    return Number(numDicas) > MIN_DICAS;
}

// Total de casas numeradas da rodada (dicas + "Perder a vez", se houver).
export function slotCount(numDicas) {
    return Number(numDicas) + (hasLoseTurn(numDicas) ? 1 : 0);
}

// Pontos do jogador ao acertar depois da `step`-ésima escolha (1 = primeira),
// numa rodada com `totalSlots` casas: vai de 10 (primeira) até 1 (última),
// em passos iguais arredondados. Com 5 casas dá exatamente a tabela do
// projeto: 10, 8, 6, 3, 1. Não acertou: 0. O computador fica com 10 - isso.
export function pointsForStep(step, totalSlots) {
    if (!step || step < 1) return MAX_POINTS;
    if (totalSlots <= 1) return MAX_POINTS;
    const s = Math.min(step, totalSlots);
    return Math.round(MAX_POINTS - (MAX_POINTS - 1) * (s - 1) / (totalSlots - 1));
}

export function pointsTable(numDicas) {
    const total = slotCount(numDicas);
    return Array.from({ length: total }, (_, i) => pointsForStep(i + 1, total));
}

export function stripTags(html) {
    return String(html || '').replace(/<[^>]*>/g, '').trim();
}

// Texto visível de uma dica (as dicas são HTML: o campo tem negrito, cor,
// símbolos...). Um campo "apagado" costuma sobrar com <br> ou &nbsp;, que
// não contam como texto.
export function plainText(html) {
    return String(html || '')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ')
        .trim();
}

// HTML para mostrar uma dica. Dicas salvas antes da formatação existir são
// texto puro e passam a ser escapadas (um "<" solto não vira tag).
export function clueToHtml(text) {
    const t = String(text || '');
    if (/<\/?[a-z][^>]*>|&(?:[a-z]+|#\d+);/i.test(t)) return t;
    return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Uma palavra só entra na partida se tiver o texto e as N dicas preenchidas.
export function isWordComplete(word, numDicas) {
    if (!word || !normalizeAnswer(word.word)) return false;
    const clues = (word.clues || []).slice(0, numDicas);
    return clues.length === Number(numDicas) && clues.every(c => plainText(c).length > 0);
}

export function newWord(numDicas = MAX_DICAS) {
    return { id: uuid(), word: '', alternatives: [], clues: Array(Math.max(numDicas, MAX_DICAS)).fill('') };
}

export function newSubject() {
    return { id: uuid(), name: '', words: [newWord(), newWord()] };
}

// --- Textos do jogo (Regra, Objetivo, Enunciado, Explicação) ---
// Seguem o modelo de texto do projeto; os "xx" saem dos dados do jogo (área,
// nomes dos 4 assuntos e números das dicas). Enquanto o professor não mudar
// um texto à mão, ele acompanha esses dados (ver refreshAutoTexts).
export const TEXT_KEYS = ['regra', 'objetivo', 'enunciado', 'explicacao'];
const RED = (t) => `<strong style="color:#b91c1c">${t}</strong>`;

function escapeText(t) {
    return String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// "A, B, C e D"
function listPt(items) {
    if (items.length <= 1) return items.join('');
    return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}

export function buildTexts(cards) {
    const c = cards || {};
    const names = Array.from({ length: SUBJECT_COUNT }, (_, i) =>
        escapeText((c.subjects?.[i]?.name || '').trim()) || `Assunto ${i + 1}`);
    const area = escapeText((c.area || '').trim());
    const n = Math.min(MAX_DICAS, Math.max(MIN_DICAS, Number(c.numDicas) || MIN_DICAS));
    const total = slotCount(n);
    const loseNote = hasLoseTurn(n) ? ' (um desses números é "Perder a vez")' : '';
    const subjects = listPt(names);
    return {
        regra: `Adivinhar a ${RED('palavra secreta')} por meio de palpites de acordo com os assuntos ${RED(subjects)}, com base em dicas numeradas de ${RED(`1 a ${total}`)}${loseNote}, avançando na pontuação contra o computador, outro jogador ou ambos.`,
        // No Palpite os pontos vêm de acertar com poucas dicas (texto pedido pelo usuário).
        objetivo: 'Por meio de palpites, adivinhar a palavra secreta usando o menor número de dicas possível.',
        enunciado: `As palavras secretas estão relacionadas com os conteúdos de ${RED(area ? `${area} sobre ${subjects}` : subjects)}. Adivinhe a palavra correta por meio de palpites a partir das dicas de ${RED(`1 a ${total}`)} que você escolher.`,
        explicacao: '• Escolha a dica.<br>• Leia o texto da dica.<br>• Digite seu palpite.<br>• Verifique se você acertou a palavra secreta.<br>• Caso não tenha acertado, reinicie o processo.<br>• Caso tenha acertado, confira a pontuação.'
    };
}

// Textos padrão de versões anteriores do Palpite: jogos criados com eles
// também passam a usar os textos atuais (só se o professor não os tiver mudado).
const OLD_DEFAULT_TEXTS = {
    regra: ['O computador sorteia um dos 4 assuntos e esconde uma palavra secreta. Escolha o número de uma dica, leia a dica e dê o seu palpite. Se errar, escolha outra dica. Pontuação: quanto menos dicas você usar, mais pontos ganha. Com 5 dicas: acertou na 1ª dica, 10 pontos; na 2ª, 8; na 3ª, 6; na 4ª, 3; na 5ª, 1; não acertou, 0. Os pontos que você não ganhar ficam com o computador. Perder a vez: quando as palavras têm mais de 5 dicas, um dos números é "Perder a vez": você não recebe dica e não pode dar palpite nessa escolha. Jogue pelo menos 3 palavras. Depois disso, você pode encerrar a partida quando quiser.'],
    objetivo: [
        'Descobrir as palavras secretas usando o menor número de dicas e terminar a partida com mais pontos do que o computador.',
        'Por meio de palpites, adivinhar o maior número de palavras secretas, obtendo o maior número de pontos.',
        'Por meio de palpites, adivinhar a palavra secreta usando o menor número de dicas possível, obtendo mais pontos do que o computador.'
    ],
    enunciado: ['Escolha o número de uma dica, leia com atenção e digite a palavra secreta do assunto sorteado. Acentos, letras maiúsculas e espaços não importam, mas a palavra precisa estar escrita corretamente.'],
    explicacao: ['• Veja qual assunto o computador sorteou. • Escolha um número para revelar uma dica. • Leia a dica e digite o seu palpite. • Se errar, escolha outra dica. • Quanto antes você acertar, mais pontos ganha. • Depois de 3 palavras, você pode encerrar a partida quando quiser.']
};

// Atualiza os textos que ainda são automáticos: vazios, iguais ao texto
// gerado com os dados anteriores (`beforeCards`), ao gerado agora ou ao padrão
// antigo. Textos que o professor mudou à mão não são tocados. Compara pelo
// texto visível (o navegador reescreve o HTML ao salvar). Devolve true se
// mudou algum texto.
export function refreshAutoTexts(game, beforeCards = null) {
    if (!game) return false;
    const now = buildTexts(game.cards);
    const prev = beforeCards ? buildTexts(beforeCards) : null;
    let changed = false;
    TEXT_KEYS.forEach(k => {
        const cur = plainText(game[k]);
        const target = plainText(now[k]);
        if (cur === target) return;
        const isAuto = !cur || (prev && cur === plainText(prev[k])) || OLD_DEFAULT_TEXTS[k].some(t => cur === plainText(t));
        if (isAuto) {
            game[k] = now[k];
            changed = true;
        }
    });
    return changed;
}

// O que os textos usam dos dados (para comparar antes/depois de uma mudança).
export function textInputs(cards) {
    const c = cards || {};
    return {
        area: c.area || '',
        numDicas: c.numDicas,
        subjects: (c.subjects || []).map(sb => ({ name: sb?.name || '' }))
    };
}

export function getDefaultData() {
    // Estrutura específica do Palpite (coluna jsonb "cards" no Supabase).
    // clues sempre guarda 10 posições: o editor mostra e o jogo usa só as
    // `numDicas` primeiras (diminuir e depois aumentar o número de dicas não
    // perde o que já foi escrito).
    const cards = {
        area: 'Matemática',
        numDicas: MIN_DICAS,
        subjects: Array.from({ length: SUBJECT_COUNT }, () => newSubject())
    };
    return {
        is_draft: true,
        frontDesign: 'imagens/frente/frente01.png',
        backDesign: 'imagens/verso/Cópia de Trás da Carta - Matemática 1.png',
        disciplineInfo: { disciplina: 'Matemática', conteudo: 'Álgebra, Geometria, Conjuntos e Números', serie: '6º ano', autores: [] },
        ...buildTexts(cards),
        cards
    };
}

// Exemplo pronto (área Matemática, do documento do projeto), oferecido pelo
// botão "Usar exemplo" do bloco Criação de Cartas.
export function getExampleCards() {
    const w = (word, clues, alternatives = []) => ({
        id: uuid(), word, alternatives,
        clues: [...clues, ...Array(MAX_DICAS - clues.length).fill('')]
    });
    return {
        area: 'Matemática',
        numDicas: MIN_DICAS,
        subjects: [
            { id: uuid(), name: 'Álgebra', words: [
                w('Equação do 1º grau', [
                    'Tem um sinal de igual separando dois membros.',
                    'O maior expoente da incógnita é 1.',
                    'Pode ser escrita na forma ax + b = 0, com a diferente de zero.',
                    'Costuma ter só uma incógnita, chamada de x.',
                    'Exemplo: 2x + 3 = 7.'
                ], ['Equação do primeiro grau', 'Equação de 1º grau', 'Equação de primeiro grau']),
                w('Equação do 2º grau', [
                    'Pode ter até duas raízes reais.',
                    'Muita gente a resolve com a fórmula de Bhaskara.',
                    'O maior expoente da incógnita é 2.',
                    'Sua forma geral é ax² + bx + c = 0.',
                    'Exemplo: x² − 5x + 6 = 0.'
                ], ['Equação do segundo grau', 'Equação de 2º grau', 'Equação de segundo grau'])
            ] },
            { id: uuid(), name: 'Geometria', words: [
                w('Triângulo', [
                    'É um polígono.',
                    'A soma dos seus ângulos internos é 180°.',
                    'Pode ser equilátero, isósceles ou escaleno.',
                    'Tem três vértices.',
                    'É o polígono com o menor número de lados.'
                ]),
                w('Quadrado', [
                    'É um quadrilátero.',
                    'Suas diagonais são iguais e se cruzam em ângulo reto.',
                    'Todos os seus ângulos medem 90°.',
                    'Sua área é lado × lado.',
                    'Tem quatro lados iguais.'
                ])
            ] },
            { id: uuid(), name: 'Conjunto', words: [
                w('União', [
                    'É uma operação entre conjuntos.',
                    'É representada pelo símbolo ∪.',
                    'Junta todos os elementos de dois ou mais conjuntos.',
                    'Se A = {1, 2} e B = {2, 3}, o resultado é {1, 2, 3}.',
                    'Lembra a palavra "ou": o elemento está em A ou em B.'
                ]),
                w('Interseção', [
                    'É uma operação entre conjuntos.',
                    'É representada pelo símbolo ∩.',
                    'Fica só com os elementos que estão nos dois conjuntos ao mesmo tempo.',
                    'Se A = {1, 2} e B = {2, 3}, o resultado é {2}.',
                    'No diagrama de Venn, é a parte em que os círculos se cruzam.'
                ], ['Intersecção'])
            ] },
            { id: uuid(), name: 'Número', words: [
                w('Par', [
                    'É um tipo de número inteiro.',
                    'Pode ser escrito como 2 × n, com n inteiro.',
                    'Sempre termina em 0, 2, 4, 6 ou 8.',
                    'É divisível por 2.',
                    'O zero também é um deles.'
                ], ['Número par']),
                w('Primo', [
                    'É um tipo de número natural.',
                    'Tem exatamente dois divisores: 1 e ele mesmo.',
                    'O 2 é o único deles que é par.',
                    'Exemplos: 2, 3, 5, 7 e 11.',
                    'O 1 não é um deles.'
                ], ['Número primo'])
            ] }
        ]
    };
}
