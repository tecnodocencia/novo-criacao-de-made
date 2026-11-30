// js/games/palpite/index.js
// Terceiro modelo do MADE (depois de Código Secreto e Descarte a Carta),
// inspirado no jogo Perfil. Ver model.js para as regras.
import { registerGame } from '../registry.js?v=1';
import { getDefaultData } from './model.js?v=1';
import { editorCartasMethods } from './editorCartas.js?v=1';
import { reviewMethods } from './review.js?v=1';
import { playerMethods } from './player.js?v=1';

const palpiteModule = {
    getDefaultData,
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
