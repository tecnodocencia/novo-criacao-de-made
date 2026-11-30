// js/games/palpite/index.js
// Terceiro modelo do MADE (depois de Código Secreto e Descarte a Carta),
// inspirado no jogo Perfil. Ver model.js para as regras.
import { registerGame } from '../registry.js?v=1';
import { getDefaultData, buildTexts, refreshAutoTexts } from './model.js?v=3';
import { editorCartasMethods } from './editorCartas.js?v=3';
import { reviewMethods } from './review.js?v=4';
import { playerMethods } from './player.js?v=3';

const palpiteModule = {
    getDefaultData,
    // Textos automáticos (Regra/Objetivo/Enunciado/Explicação), ver model.js:
    // usados por js/core/editorShell.js ao abrir o editor e ao trocar de modelo.
    autoTexts: (game) => buildTexts(game?.cards),
    syncAutoTexts: (game) => refreshAutoTexts(game, null),
    ...editorCartasMethods,
    ...reviewMethods,
    ...playerMethods,
    partials: {
        editorStep4: 'partials/games/palpite/editor-step4.html',
        player: 'partials/games/palpite/player.html'
    }
};

registerGame('Palpite', palpiteModule);

export default palpiteModule;
