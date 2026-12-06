/**
 * Portuguese (pt-BR) release notes for the most recent releases.
 * Older releases in changelog.ts have no translation and are shown in English.
 */
export interface ReleasePt {
  headline: string;
  sections: { title: string; items: string[] }[];
}

export const RELEASES_PT: Record<string, ReleasePt> = {
  '1.76.0': {
    headline: 'O armazém agora é um depósito de verdade.',
    sections: [{ title: 'Alterado', items: [
      'O armazém não tem mais carregador, pilha própria nem alcance de atendimento. Ele é um depósito, como um armazém em Anno: tudo o que é descarregado ali entra no estoque da cidade na hora, e tudo o que a cidade guarda pode ser retirado ali. Uma criação de porcos perto de um armazém e um matadouro perto de outro ficam a poucos quadrados do seu depósito, e ninguém carrega nada entre os dois. Os produtores entregam no mais próximo — quadrado do pátio, baia do celeiro, arsenal ou armazém — e as oficinas buscam no mais próximo da mesma forma; o boi também.',
      'Cada armazém acrescenta à cidade uma prateleira de 48, compartilhada por todos os tipos: mercadorias, comida e armas transbordam para ela quando o depósito próprio está cheio. Uma nova linha “Armazéns” no painel mostra a prateleira quando houver uma. O armazém não precisa de ninguém para trabalhar nele.',
      'Ao carregar um jogo salvo antigo: o que o galpão guardava vai direto para o estoque, e o seu carregador volta a ficar ocioso.',
    ] }],
  },
  '1.75.2': {
    headline: 'Os porcos no armazém são porcos.',
    sections: [{ title: 'Corrigido', items: [
      '“O matadouro espera por materiais” com seis porcos parados num armazém. Uma oficina só buscava em um galpão mais próximo dela que o depósito; o que uma fazenda deixava num galpão mais distante ficava fora de alcance, e só o carregador do galpão podia movê-lo. Quando ele não podia — galpão sem trabalhador, ou depósito cheio, de modo que toda carga que ele levava voltava —, os porcos ficavam onde estavam e o matadouro parava ao lado de uma prateleira cheia. Agora uma oficina cujo insumo o depósito não tem pega em qualquer armazém que o tenha, pois uma caminhada longa é melhor que nenhum trabalho; uma fazenda não descarrega mais num galpão sem carregador; e um carregador deixa a carga na prateleira em vez de levá-la a um depósito sem espaço.',
    ] }],
  },
  '1.75.1': {
    headline: 'Um camponês preso não impede mais todas as construções.',
    sections: [{ title: 'Corrigido', items: [
      '“Isso deixaria um dos seus presos do lado de fora” em toda construção, pelo resto da partida. A verificação que impede uma muralha de prender alguém perguntava se todos conseguiam chegar à torre de menagem DEPOIS da construção — e nunca se conseguiam antes. Assim, quando uma pessoa já estava isolada, por uma árvore que cresceu na única passagem, um fosso, a outra margem de um rio, ou por estar dentro de uma construção sem nenhum quadrado livre ao lado, essa pessoa vetava toda construção dali em diante, e a mensagem não nomeava ninguém que você pudesse encontrar. Agora a verificação compara antes e depois: uma construção só é recusada pelo que ela mudaria. O mesmo valia para um local de trabalho já isolado da torre de menagem, e foi corrigido da mesma forma. Quem está no próprio terreno é tirado dele quando a construção é erguida, como antes, e não conta mais como emparedado por ela.',
    ] }],
  },
  '1.75.0': {
    headline: 'O minério de ferro tem terreno próprio.',
    sections: [{ title: 'Alterado', items: [
      'O minério de ferro agora é um terreno próprio, como em Crusader: veios vermelho-ferrugem atravessando a rocha, e a mina de ferro só vai sobre um veio. Antes ela aceitava qualquer rocha plana, a mesma da pedreira, e o mapa nunca precisava dizer onde estava o ferro. Cada mapa traz cerca de trinta veios de vinte a quarenta quadrados, a pelo menos uma dúzia de quadrados um do outro; o ponto de partida é escolhido com um deles ao alcance da torre de menagem, como já era com terra verde e rocha, e a torre nunca é colocada sobre um. A pedreira continua indo sobre a rocha. Jogos salvos não mudam: uma mina que já está sobre rocha continua onde está.',
      'O editor de mapas tem um pincel de Minério de ferro (tecla 8). “Espaço para plantar” coloca um veio ao lado de uma torre que não tem nenhum, e a auditoria diz qual torre está sem minério.',
    ] }],
  },
  '1.74.0': {
    headline: 'Quantos jogos salvos você quiser.',
    sections: [{ title: 'Alterado', items: [
      'O menu de pausa não para mais em três jogos salvos. Ele lista todos os que você tem, cada um com Substituir, Carregar e Apagar, e termina com uma linha para o próximo: salve ali e ele usa o menor número livre. A grade de três espaços era um resquício do primeiro menu de pausa, e era a única coisa sobre salvar em que alguém tropeçava. O ciclo de salvamento automático não mudou, e o menu rola quando a lista passa da tela.',
    ] }],
  },
  '1.73.0': {
    headline: 'Espaço no atlas para as animações que foram cortadas.',
    sections: [{ title: 'Alterado', items: [
      'O atlas de sprites agora é uma matriz de texturas, não uma folha única. Todo o catálogo era empacotado numa única faixa de no máximo 8192 pixels de altura, o máximo que boa parte do hardware aceita, e essa faixa estava cheia: um soldado desenhava três animações em vez de cinco por falta de linhas. Agora o empacotador abre uma nova página quando uma prateleira passaria do limite, e as páginas são as camadas de uma única textura, lidas por índice, de modo que o limite é a memória, não um teto de hardware. O catálogo de hoje ainda cabe numa página e nada muda na aparência; a próxima animação tem onde entrar. ?atlasH=4096 no endereço força várias páginas curtas, para testar a emenda em qualquer máquina.',
    ] }],
  },
  '1.72.0': {
    headline: 'Uma coluna que chega como multidão.',
    sections: [{ title: 'Alterado', items: [
      'A coluna de um rival marcha sobre um campo de fluxo: uma busca a partir do destino deixa cada quadrado sabendo o caminho, e cada homem o segue lendo o chão sob os pés. Vinte homens custam uma busca em vez de vinte; quando uma muralha se ergue à frente deles, o campo é refeito uma vez e a coluna toda se curva junto; e eles chegam como multidão, abrindo-se ao longo da face — as primeiras fileiras ao pé da muralha, as seguintes meio quadrado atrás — em vez de uma fila esperando por um quadrado. Pressionar um cerco por uma brecha também usa isso. Medido: vinte e quatro lanceiros enviados contra uma torre selada pararam todos fora da linha, espalhados por uma dúzia de quadrados da face, nenhum preso.',
    ] }],
  },
  '1.71.0': {
    headline: 'Castelos a partir de uma planta.',
    sections: [
      { title: 'Adicionado', items: [
        'Os lordes rivais constroem seus castelos a partir de plantas, como os lordes de Crusader estampavam seus desenhos AIV: uma torre quadrada, um quadrado com bastiões e oito torres, um pátio largo, um anel fechado, e uma cerca murada em volta de uma cidadela interna com um portão em cada anel. Desenhadas em ASCII em castles.ts — # para muralha, T para torre, G para onde um portão pode ir, K para a torre de menagem — e verificadas ao carregar, de modo que uma planta com buraco é um erro, não um castelo com brecha. Lordes pesados escolhem as plantas grandes, os fáceis as modestas; lordes no mesmo mapa tomam formas diferentes; uma forma que cai na água ou fora do mapa cede lugar à seguinte. A planta fica guardada no jogo salvo.',
      ] },
      { title: 'Corrigido', items: [
        'Um jogo carregado desenhava a planta da muralha de um rival em torno do centro errado: reposicionar o rival a partir do jogo salvo era uma busca que caía um ou dois quadrados fora da torre que o jogo salvo recolocava, e ele começava uma segunda muralha ao lado da que já tinha. Agora a planta é refeita em torno da torre restaurada, contando a pedra dele como dele.',
      ] },
    ],
  },
  '1.70.0': {
    headline: 'Um relato de bug que chega preenchido, e testes que rodam.',
    sections: [{ title: 'Adicionado', items: [
      '“Relatar um bug”, no fim do menu principal e do menu de pausa, abre um relato no GitHub com versão, build, modo, navegador, hospedagem, mapa, tempo de jogo, renderizador e tela já preenchidos — nada pessoal, e as seis linhas em que ninguém pensa. Você escreve o que aconteceu.',
      'Um docker-compose.yml no repositório: docker compose up -d, com os jogos salvos em ./data ao lado.',
      'npm test. Quinze testes sobre o formato de salvamento e sua escada de atualização, o ciclo de salvamento automático, as estações, as tabelas de nomes, o buscador de caminhos e a visão da partida sobre quem é quem — o executor nativo do Node sobre o esbuild, então nenhum framework de testes entra nas dependências. E tools/e2e/smoke.mjs, que inicia o jogo compilado num Chromium sem tela, joga dez minutos e falha em qualquer erro; docs/TESTING.md explica como.',
    ] }],
  },
  '1.69.0': {
    headline: 'A terra tem estações, e o quadro tem um relógio.',
    sections: [{ title: 'Adicionado', items: [
      'Estações. De vez em quando a terra pesa sobre um ofício por alguns minutos e o arauto avisa: uma bela colheita e o trigo vem uma vez e meia mais rápido, praga e ele vem pela metade; pomares carregados de frutas ou devastados por gafanhotos, rebanhos gordos ou atingidos por peste, caça farta ou fugida, águas cheias de peixe ou baixas, um bom veio na pedreira, um rico veio na mina. Nunca antes do oitavo minuto, uma por vez, com três a quatro minutos de duração e cinco a nove de intervalo, sorteadas entre os ofícios que você realmente mantém — e sentidas igualmente por todos os lordes do mapa, então a praga atinge o trigo dos rivais também. Passe o mouse sobre uma plantação e a estação aparece escrita nela. Fica guardada no jogo salvo. Não em partidas multijogador, onde cada jogador sortearia seu próprio clima.',
      'I mostra para onde vai o tempo do quadro: cada sistema do laço do jogo — economia, trabalhadores, cidade, rebanho, exército, rivais, cerco, depósitos, e depois cursor, interface, minimapa, desenho — em milissegundos por quadro, em média de dois segundos, com o pior quadro ao lado. Uma visão de desenvolvedor como a G, e a resposta para “trava no mapa grande” é qual linha dela está gorda. Os mesmos números estão no console como __game.profile().',
    ] }],
  },
};
