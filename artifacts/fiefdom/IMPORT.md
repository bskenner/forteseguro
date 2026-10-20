# Fiefdom original — integração com Replit

Origem: https://github.com/halvar20000/fiefdom

Revisão importada: `8bb66ceeb5a8ec1f77ec899130090061c25078b3`

Versão original: 1.76.0. Licença: **AGPL-3.0-only**, integral em `game/LICENSE`.
Autoria/créditos originais: halvar20000 e os colaboradores do projeto.
Este projeto não é Stronghold e não é afiliado à Firefly Studios.

## O que foi importado

`game/src`, `game/tools`, `game/tests`, `game/docker`, `game/docs`, README,
licença e os manifestos originais foram copiados do repositório indicado.
As regras, a simulação, a renderização Three.js, os mapas, o editor, a interface,
o servidor de contas e o protocolo multiplayer são os originais.
Não foi criado um substituto em React. O artefato web usa Vite para compilar
o ponto de entrada TypeScript original.

Alterações locais: caminhos de assets/API/WebSocket prefixados com `/fiefdom/`;
servidor reconhece esse prefixo; créditos/ajuda na tela inicial; configurações
de execução e build para pnpm e PORT do Replit; oferta do fonte correspondente
em `source.tar.gz`. Consulte o diff contra a revisão acima para detalhes.
As salas privadas por convite descritas abaixo foram acrescentadas nesta extensão local;
nenhuma sincronização nova ou autenticação alternativa foi criada. O motor, a simulação
e o protocolo de mensagens `sim` do jogo continuam os originais.
O login local existente foi preservado como parte da importação solicitada;
nenhum novo sistema de senhas foi implementado.

## Dependências e recursos

Three.js e @types/three ficam em 0.169.0, preservando a API original.
TypeScript 5.9 e Vite do catálogo do workspace são as ferramentas de compilação.
Node.js 24 executa o servidor original, que usa apenas módulos nativos.
Docker, Blender, FFmpeg, GPUs no servidor e serviços externos não são necessários
para executar o jogo. Blender só é necessário para regenerar a arte.
O navegador desktop precisa de WebGL2 (requisito do renderer Three.js utilizado).
Compatibilidade real com Safari/Chrome e desempenho no Mac ainda precisam ser medidos.

Os cerca de 103 MiB de arte original ficam em um **cache de build descartável**,
`generated-artifacts/fiefdom/public`, ignorado pelo Git e pelo upload de publicação.
O build recupera esse cache do GitHub público na revisão fixa quando ausente e
copia os assets para `dist/public`. Não usa App Storage nem ativa cobrança.
A primeira compilação sem cache depende de GitHub, curl e tar disponíveis.
As licenças de arte 0 A.D./Wildfire Games são preservadas nos diretórios
`assets/sprites/0ad` e `assets/units/0ad`. Nenhum FBX Mixamo não distribuído
ou screenshot de Stronghold foi acrescentado.

## Executar

Use o processo gerenciado **artifacts/fiefdom: web**.
`pnpm --filter @workspace/fiefdom run dev` compila e inicia o servidor original;
não é apenas um servidor de arquivos estáticos. O build preserva a UI original.
Endereço relativo: `/fiefdom/`.
API: `/fiefdom/api/...`. WebSocket: `/fiefdom/ws`.
`PORT` e `BASE_PATH` vêm do processo gerenciado.

`pnpm --filter @workspace/fiefdom run typecheck` verifica o TypeScript original.
`pnpm --filter @workspace/fiefdom run build` compila o jogo e gera o arquivo
de fonte correspondente, sem dados de jogadores, senhas ou node_modules.
O arquivo mantém a estrutura `artifacts/fiefdom` e inclui o catálogo e lockfile
pnpm na raiz. Após extrair: `pnpm install`, depois execute o pacote com PORT
definida. O código de preparo recupera a arte exata da revisão importada.

## Multiplayer nativo e limites

### Verificações realizadas nesta integração

- TypeScript original: passou com TypeScript 5.9.3.
- Build Vite 7.3.6: passou, preservando Three.js 0.169.0.
- Processo Node 24: iniciou; menu original inspecionado na prévia desktop.
- Proxy: HTTP 200 para interface, API de sessão/saves, manifesto de tiles,
  ajuda, AGPL, atribuição 0 A.D. e fonte correspondente.
- `node artifacts/fiefdom/scripts/check-transport.mjs`: duas sessões nativas
  sintéticas, upgrades WebSocket autenticados, criação/entrada com limite de 2,
  prontidão, início e mensagens `sim` retransmitidas em ambos os sentidos.
  O script cria duas contas descartáveis de teste, sem expor suas credenciais.
  Não é teste de gameplay, convergência da simulação ou produção.
- O build avisa que o bundle original ultrapassa 500 kB. Isso não impede o build;
  não foi reestruturado o motor apenas para eliminar esse aviso.

O upstream oferece lobby para 2–4 jogadores, cada navegador simulando seu próprio
castelo; o servidor retransmite mensagens. Isso **não é** um servidor autoritativo
nem uma garantia de sincronização perfeita. Use apenas com pessoas de confiança.
Para dois jogadores, selecione 2 no limite de participantes da partida original.
Cada jogador precisa de conta no sistema original; emails não são verificados.

O upstream **não** tinha salas privadas, senha de sala, convite por URL ou código
secreto. Esta extensão local permite criar uma sala privada para exatamente dois
jogadores. Ela não aparece na lista pública e é acessível a outro jogador apenas
por um convite com token aleatório de 256 bits. O servidor não envia esse token à
lista, aos demais jogadores nem junto da visão compartilhada da sala. O link pode
ser colado na tela de lobby ou aberto diretamente; quem o recebe ainda precisa
entrar com uma conta do jogo.

Os IDs internos das partidas continuam sequenciais para compatibilidade e **não**
são códigos privados nem concedem acesso a uma sala privada. Um jogador que já
ocupa um assento pode reconectar usando sua conta durante a janela de 60 segundos;
depois disso, um assento desconectado é liberado e a sala do host ausente é fechada.
O limite de dois jogadores é aplicado no servidor. A extensão não altera o motor,
a simulação nem o relay de mensagens do jogo.

O teste de gameplay em dois navegadores/Macs, construção, combate e reconexão
continua pendente. Testes de HTTP/WebSocket, se realizados, só validam transporte
e protocolo e não substituem gameplay.

## Dados e publicação

Durante desenvolvimento, contas e saves usam `artifacts/fiefdom/data/`, ignorado
pelo Git e pela publicação. O perfil de saves de quem não está logado é
**compartilhado**, por desenho do original. Não guardar dados importantes ali.
Não há serviço de email, pagamento ou cobrança ativado por esta integração.

**Não publicar ainda.** O servidor depende de memória para partidas e de arquivos
locais para contas, chaves de sessão e saves. O filesystem de uma publicação não
é uma garantia de persistência; republicar pode apagar esses dados.
Uma configuração futura exige aprovar armazenamento durável e o tipo de
hospedagem para um processo Node contínuo/WebSocket (por exemplo, Reserved VM,
com custos a confirmar antes de autorizar).

O manifesto foi configurado para um processo Node, não hospedagem estática,
mas `scripts/serve.mjs` bloqueia execução em `REPLIT_DEPLOYMENT=1` até essa
questão ser resolvida. Nada foi publicado e não se afirma que a hospedagem
de produção foi validada.

Referências consultadas: https://docs.replit.com/features/publishing/overview ,
https://docs.replit.com/features/publishing/deployment-types e
https://docs.replit.com/features/project-setup/ports .
