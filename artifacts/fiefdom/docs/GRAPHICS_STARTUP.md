# Preparação dos gráficos

## Mudança

- A montagem da cena pode ocorrer sem desenhá-la. `compileAsync` agora é
  chamado **antes** do primeiro `render`, não depois de uma compilação síncrona
  implícita nesse desenho.
- Removido o envio antecipado de todas as texturas da biblioteca à GPU.
  Three.js envia as que o primeiro desenho realmente usa. As demais imagens
  continuam carregadas, com os mesmos filtros, mipmaps e materiais, e são
  enviadas normalmente ao construir um edifício que as utiliza.
- O primeiro desenho, inclusive sombras e HUD, termina antes de retirar o
  overlay. O loop contínuo começa após o fade, evitando desenhos iguais que
  disputavam a GPU/compositor com essa transição. Cancelar/desativar a
  transição não impede o início do loop.

Não foram alterados modelos, texturas-fonte, iluminação, resolução de sombras,
regras, custos, mapas ou mecanismos de multiplayer.

## Comparação local — 22/11/2026

Chromium **157.0.8103.38**, headless, viewport 1280×800, DPR 1, The Green Wadi,
configuração padrão de lords e semente aleatória fixa no instrumento de medição.
Mesmo servidor de desenvolvimento via proxy HTTPS, recursos e navegador nos
dois casos. Cada variante começou em um processo/perfil novo; em seguida foram
feitas duas aberturas com o cache desse perfil. O bundle anterior foi servido
por interceptação CDP, sem modificar o servidor, a API ou os arquivos de arte.
“Frio” significa cache do navegador vazio, não cache do sistema operacional.

**Não há GPU física exposta neste ambiente** (`/dev/dri` ausente). Tanto o
diagnóstico do navegador quanto `WEBGL_debug_renderer_info` identificaram
**ANGLE / Vulkan SwiftShader Device (Subzero)**; composição/rasterização usam
software. Portanto estes números não representam um Mac nem comprovam ganhos
em hardware real. A espera histórica de aproximadamente 24 s não se reproduziu
neste ambiente; a comparação usa uma nova linha de base, nas mesmas condições.

| Medida (segundos) | Antes | Depois | Redução |
| --- | ---: | ---: | ---: |
| BEGIN → overlay com opacidade zero, frio | 16,079 | 13,777 | 14,3% |
| BEGIN → overlay com opacidade zero, cache 1 | 14,745 | 10,161 | 31,1% |
| BEGIN → overlay com opacidade zero, cache 2 | 16,733 | 13,143 | 21,5% |
| BEGIN → overlay com opacidade zero, média com cache | 15,739 | 11,652 | 26,0% |
| Preparação dos gráficos, frio | 6,675 | 2,385 | 64,3% |
| Preparação dos gráficos, média com cache | 6,853 | 2,091 | 69,5% |

O início/fim da preparação é observado pelas mudanças do overlay; seu fim
não equivale ao fim da transição visual. O tempo principal acima só termina
quando `getComputedStyle(loading).opacity` chega a zero, amostrado por
`requestAnimationFrame`. CPU, GPU em software e compositor têm variação
significativa; a amostra é pequena, sem promessa de percentuais em produção.

Contadores de referência: **246 → 46 texturas** na GPU na abertura; **7 → 7
programas**. A duração observada de `compileAsync` passou de 3,1–4,4 s para
22–25 ms ao antecipar a compilação. Não interpretar esses tempos isolados como
conclusão do trabalho da GPU: o primeiro render e a apresentação ainda custam
tempo.

## Verificação

- Build e TypeScript passaram; os 24 testes originais passaram.
- Nenhum erro JavaScript/WebGL foi registrado nas aberturas medidas.
- Capturas da mesma cena antes/depois preservaram terreno, materiais, sombras,
  sprites e HUD. Na comparação cache 1, 99,95% dos canais de imagem eram
  idênticos; as diferenças pequenas incluem figuras/HUD dependentes do tempo.
- Construídos barracks, bakery, market, mill e quarry após a abertura:
  todos apareceram, inclusive em duas rotações de câmera, sem erros; as
  texturas na GPU subiram de 46 para 56 pelo caminho normal de primeiro uso.
  Isso valida aparência/funcionamento nesses exemplos, não ausência de
  pequenos engasgos para todo o catálogo ou em GPUs físicas.
- O modo original de sprites (`?r3d=0`) abriu sem erros.
- Nada foi publicado.

## Repetir a medição

Com o workflow do Fiefdom iniciado e Chromium executando com uma porta de
depuração (por exemplo, 9341), a partir da raiz do workspace:

```sh
node artifacts/fiefdom/game/tools/e2e/startup.mjs \
  "https://$REPLIT_DEV_DOMAIN/fiefdom/" 9341 \
  generated-artifacts/graphics/measurement
```

O script grava diagnóstico de GPU, duração das etapas, erros e captura PNG.
Use um perfil novo para o caso frio e o mesmo perfil para os casos com cache.
O quarto argumento opcional é um bundle JavaScript da versão anterior para
uma comparação A/B sem substituir os recursos. O quinto argumento `probe`
constrói os cinco edifícios e captura duas rotações; passe `''` no quarto
argumento quando não houver bundle anterior.

Os JSONs, logs e imagens desta execução ficaram em
`generated-artifacts/graphics/` (ignorados no Git e na publicação), com prefixos
`baseline-` e `final-`. O instrumento fixa a aleatoriedade e modifica apenas
o navegador descartável; não cria contas nem salva a cidade de teste.
