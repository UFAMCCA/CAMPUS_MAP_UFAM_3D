# AeroView + ZONEAMENTO_UFAM

Visualizador de aerolevantamentos (ortofotos COG, DEM 3D, Mapillary) com uma aba de **zoneamento e arborização** para o campus da UFAM.
Funciona em **Windows e Linux, sem Docker**.

## Rodar

```
python server.py
```

Abre em `http://localhost:8079`. Na primeira execução cria `.venv` e instala o TiTiler (leva alguns minutos).
Arquivos `.tif` colocados em `dados/` são convertidos para COG automaticamente.

O servidor escuta só em `127.0.0.1`. Para abrir na rede do campus (sem autenticação — qualquer um na rede poderá gravar dados):
`set AEROVIEW_HOST=0.0.0.0` (Windows) ou `AEROVIEW_HOST=0.0.0.0 python server.py` (Linux).

## Importar os vetores do campus (GPKG + DXF)

O zip já vem com `dados/zoneamento.json` gerado a partir de `Vetores_TCC`. Para regerar (ou usar arquivos novos):

```
pip install ezdxf pyproj
python scripts/importar_vetores.py CAMINHO\\Vetores_TCC dados/zoneamento.json
```

Interpretação das camadas (conferida visualmente sobre o mapa; ajustável no topo do script):

| Arquivo / camada | Entra como |
|---|---|
| `Arvores_borda_viaria.gpkg` (SIRGAS 2000 UTM 20S) | árvores (só posição: sem espécie, altura, DAP, copa) |
| `Rede_Eletrica.dxf` camada `ALTA` | rede elétrica aérea (alta tensão) |
| `Rede_Eletrica.dxf` camada `Linha2`, polilinhas fechadas | edificações (área construída) |
| `Instalacao_Sanitaria_Norte.dxf` camada `7 Instalação Sanitária` | tubulação de esgoto (só a parte georreferenciada) |
| `Linha1`, `NOVOS_POSTES`, `ESTRADA`, `CursoDagua`, subestações | **fora** (função incerta, símbolos ou contexto) |
| `Instalacao_Sanitaria_Sul.dxf` e demais camadas sanitárias | **fora**: estão em coordenadas locais de projeto (x≈8–12 mil), precisam de georreferenciamento |

## Aba ZONEAMENTO_UFAM

| Subaba | O que faz |
|---|---|
| **Cadastro** | Desenhar/clicar no mapa: árvore, edificação, obra (polígono), zona, infraestrutura (rede elétrica aérea/subterrânea, tubulação de drenagem/água/esgoto, calçada). Clique em qualquer elemento existente para editar. Lista com busca, importar/exportar GeoJSON, CSV de árvores. **Sugerir áreas suscetíveis** agrupa árvores em conflito e propõe polígonos de zona. |
| **Calendário** | Ações preventivas por árvore (remoção, poda de segurança, sanitária, manejo de raízes, manutenção, inspeção) com data, prioridade e motivo. Exporta CSV e agenda `.ics`. |
| **Indicadores** | Área construída, comprimento de redes por tipo, árvores por classe de risco, obras por prioridade, zonas por necessidade de intervenção, diretrizes. Gera relatório HTML. |
| **Camadas** | Liga/desliga árvores, copas, zona de raízes, infraestrutura, edificações, obras e zonas. **Regras e parâmetros** ajustáveis. |

### Como cada análise é calculada

- **Árvore** — raio da copa = diâmetro/2; raio de raízes = informado, ou estimado por `DAP(cm) × 0,12 m × fator do tipo` (pivotante 0,8 · fasciculada 1,0 · tabular 1,3 · superficial 1,4 · agressiva 1,5).
  Conflitos: copa × rede aérea (folga 1,5 m), raízes × tubulação/rede enterrada, raízes × calçada, tronco × edificação (afastamento = máx(3 m; raio da copa + 1 m)).
  Risco 0–100 = condição geral + defeitos (inclinação, oco/cupim, raízes afloradas) + esbeltez + conflitos + exposição de alvos → Baixo / Médio / Alto / Crítico.
- **Calendário** — árvore morta: remoção em 30 dias; risco ≥ 70: remoção em 60; conflito alto com rede aérea: poda em 45; demais seguem intervalo (12 meses com conflito, 36 de rotina) a partir da última poda. Podas de rotina caem na janela **jul–out** (período menos chuvoso).
- **Obra** — pontuação por conflito com rede (faixa de segurança 3 m aérea / 1 m enterrada), tubulação, calçada, árvores dentro/raízes/copa e edificações → Crítica / Alta / Média / Baixa, com providências e compensação (2 mudas por árvore suprimida).
- **Edificação** — área de projeção, perímetro, árvore mais próxima (do fuste e da borda da copa) e lista de afastamentos insuficientes.
- **Zona** — nº de árvores, em conflito, densidade, comprimentos de rede dentro da zona, área construída e taxa de ocupação, incompatibilidades (arborização × infraestrutura / mobilidade / edificações) e diretrizes.

> Os limiares são **valores de referência para a demonstração**. Todos podem ser alterados em *Camadas → Regras e parâmetros* e devem ser validados pelo responsável técnico (engenharia/agronomia) antes de uso oficial.

### Dados

Tudo é salvo automaticamente em `dados/zoneamento.json` (com cópia `zoneamento.bak.json` da versão anterior); fotos em `dados/fotos/`.
Também fica uma cópia no navegador. Botão **Carregar exemplo fictício** cria dados de demonstração; **Remover só os dados de exemplo** limpa apenas esses.
Importação aceita GeoJSON em **EPSG:4326** (coordenadas projetadas são recusadas com aviso).

## Testes

```
node tests/core.test.js        # análise espacial (16 testes)
python tests/server_api.test.py  # persistência e upload de fotos
```


## Atualizar a base (GPKG / DXF) e recalcular conflitos

Na aba **ZONEAMENTO_UFAM → Cadastro → Atualizar base**:

1. **Escolher arquivos e atualizar…** envia os `.gpkg` (árvores) e `.dxf` (rede elétrica / sanitária) para `dados/vetores/`, converte, mescla com o que já está na interface e **recalcula todos os conflitos**. Um relatório mostra antes/depois (árvores, conflitos, risco, edificações, área de piso, redes), colunas reconhecidas/ignoradas, valores inválidos e avisos.
2. **Recalcular com os arquivos já enviados** repete a conversão sem reenviar.
3. **Recarregar do disco** relê `dados/zoneamento.json` (também feito automaticamente ao voltar para a janela se o arquivo mudou).

O que foi preenchido na interface (pavimentos, nomes, espécies, obras, zonas) é preservado; escolha "usar o do arquivo" para o GPKG sobrescrever. Também funciona na linha de comando:
`python scripts/importar_vetores.py PASTA --saida dados/zoneamento.json [--preferir interface|arquivo]`.

**Colunas aceitas no GPKG de árvores** (qualquer variação de maiúsculas/acentos): especie, nome_popular, altura, dap (ou cap), copa, raiz, saude, inclinacao, oco_cupim, raiz_aflorada, ultima_poda, data_plantio, obs, codigo.

**DXF** precisam estar em UTM 20S (EPSG:31980); em coordenadas locais de CAD são ignorados com aviso. Nomes devem conter "Eletrica" ou "Sanitaria".

**Pavimentos**: edite direto na lista de edificações (campo "pav.") ou no formulário; a área de piso nos Indicadores usa esse número.

**Blocos no DXF**: a rede dentro de blocos (INSERT) é aberta e lida; só entram os trechos georreferenciados (UTM 20S). Colunas extras aceitas: `Area de projecao radicular` (m², vira raio) e `Data de medição`.

## Interpretação das camadas DXF (versão `Estrutura_completa_*`)

O nome do arquivo não importa; valem as camadas (inclusive dentro de blocos), somente o que estiver em UTM 20S:

| Camada | Vira |
|---|---|
| `ALTA` | rede elétrica aérea |
| `LINHA1` | **estruturas** (campos, quadras, pista etc.; só visualização) |
| `LINHA3` (fechadas) | edificações |
| `Linha2` do `Rede_Eletrica` | edificações, apenas onde nenhum arquivo revisado cobre a área (hoje o campus Norte) |
| `7 Instalação Sanitária` / `Pluviais` / `Hidráulica` / `Incêndio` | tubulações (esgoto / drenagem / água / água) |

Círculos em redes (caixas, poços) não entram no comprimento. Entidades fora da janela do campus (coordenadas locais) são descartadas e o relatório avisa.

**Linhão**: traços da `LINHA1` com 300 m ou mais são tratados como linhão de transmissão (rede elétrica aérea), não como estrutura.

**Fundo do mapa**: na aba ZONEAMENTO_UFAM o mapa/imagem de fundo fica desligado (só os vetores sobre fundo liso). Para ligar: Camadas → "Mostrar mapa/imagem de fundo". Ao sair da aba, as camadas voltam como estavam.

## Aba PODA_CORTE (pedidos de poda/corte → parecer → ordem de serviço)

Fluxo em 3 etapas, integrado ao mapa e ao cadastro do ZONEAMENTO_UFAM:

1. **Solicitar** – o solicitante preenche seus dados, marca as árvores no mapa (a ferramenta "Marcar árvores" faz *snap* na árvore cadastrada, se houver, e mede distância à edificação e à rede elétrica), anexa fotos (reduzidas a 1280 px e gravadas em `dados/fotos/`) e envia.
2. **Análise técnica** – por árvore: identificação, defeitos, conflitos, relação com edificações/rede e matriz de risco (método simplificado inspirado no TRAQ). A decisão sugerida segue as regras C1–C8, E1–E3 e R1–R2 (tela "Critérios"); divergir da sugestão exige justificativa. Gera o **parecer técnico** (imprimir/PDF ou copiar texto) e o botão **Atualizar o cadastro de árvores** devolve espécie, DAP, altura e saúde ao ZONEAMENTO, recalculando conflitos.
3. **Ordem de serviço** – prioridade e prazo derivados do risco (Imediata 2 d, Alta 7 d, Média 30 d, Programada 90 d), equipamentos/segurança sugeridos (NR-10 quando há rede), despacho para o SEI e registro da execução.

Dados em `dados/pedidos.json` (backup `pedidos.bak.json`); também há cópia no navegador. Em ⚙ há exportar/importar JSON, logo e setor do cabeçalho dos documentos, e um pedido de exemplo.
Os endpoints `GET/PUT /api/pedidos` não têm autenticação: só exponha o servidor na rede local de forma consciente.
Testes: `node tests/pedidos.test.js`.

## Vetores atuais (shapefiles) — dezembro/2026

A base de vetores foi substituída pela versão em shapefile (`dados/vetores/`). Edificações, tubulações e demais vetores antigos foram removidos; **as árvores foram mantidas**.

| Arquivo | O que é | Como entra no ZONEAMENTO_UFAM |
|---|---|---|
| `POSTES.shp` (62 pontos) | postes do linhão de energia | pontos (tipo `poste`) + linha "Linhão de energia (poste a poste)" (rede aérea) |
| `POSTES_3_ATRASXILOTECA.shp` (12) | postes do ramal atrás da Xiloteca | idem, como ramal |
| `BUFFER_1/2.shp`, `BUFFER_ATRAS_XILOTECA.shp` | faixa de segurança (4 m de cada lado) | polígonos (tipo `faixa_rede`), exibição |
| `REDE_ELETRICA_IMPLANTACAO.shp` | projeto de implantação da rede (CAD convertido) | só as camadas `5-ALIMENTADOR_PRIM*` (média tensão), `7-ALIMENTADOR_SECUND*` e `RAMAL` (baixa tensão); topografia, edificações, canteiros etc. são ignorados |

`POSTES_1` e `POSTES_2` são fatias de `POSTES` e não são lidos. O `REDE_ELETRICA_IMPLANTACAO.shp` em `dados/vetores/` é uma versão enxuta (só as camadas de rede, 908 feições) do arquivo original de 39 MB.

Atualizar pela interface: ZONEAMENTO_UFAM → Cadastro → *Atualizar base*, enviar `.shp` + `.dbf` + `.shx` + `.prj` (+ `.cpg`) e marcar **Substituir os vetores anteriores** (mantém árvores e o que foi cadastrado na interface). Pela linha de comando:
`python scripts/importar_vetores.py dados/vetores --saida dados/zoneamento.json --substituir`

Observações: a ordem dos postes é inferida pela proximidade quando a numeração do arquivo não segue o terreno (59–62 ficam antes do 1); a rede do projeto de implantação é tratada como **aérea**; o shapefile não traz edificações nem rede sanitária, então esses indicadores ficam em zero até serem enviados.
Testes: `python tests/shapes.test.py`.

## Produção: atualizar imagens, DEM e vetores pelo site

**Como funciona.** Quem visita só lê o mapa e envia pedidos de poda/corte. O administrador (uma única senha) entra na aba **ADMIN** e publica:

- **Imagens (ortomosaico) e DEM**: envio de `.tif` de centenas de MB a vários GB, em partes de 16 MB, com retomada se a conexão cair (escolha o mesmo arquivo de novo). O servidor converte para COG sozinho e a camada aparece para todos. Cada envio cria uma **versão** com data e observação; dá para voltar a uma versão anterior ou excluir as antigas.
- **Arquivo grande demais para o navegador**: envie por SFTP/scp para `dados/entrada/` e use "Registrar" na aba ADMIN.
- **Vetores**: ZONEAMENTO_UFAM → "Atualizar base" (como antes). Cada atualização guarda uma cópia em `dados/historico/` e a aba ADMIN permite restaurar.

**Ativar (no servidor):**

1. Defina a senha: `AEROVIEW_ADMIN_PASSWORD=...` (ver `deploy/aeroview.service`). **Sem senha, o servidor funciona em "modo local aberto" (todos são administradores)**; ao ouvir fora de 127.0.0.1 ele avisa no terminal.
2. Rode atrás de HTTPS (Caddy, `deploy/Caddyfile`). O cookie de login só é marcado `Secure` quando o proxy envia `X-Forwarded-Proto: https` (o Caddy envia).
3. Faça login **direto no endereço do AeroView** (ex.: `https://aeroview.seudominio.com`). Dentro do iframe do site do campus o login não funciona (cookie de outro site); o iframe serve só para visitantes.
4. Espaço em disco: reserve ~3× o tamanho do arquivo durante a conversão. Faça backup de `dados/` (pedidos, zoneamento, catálogo, camadas, histórico).
5. O TiTiler agora escuta só em `127.0.0.1`; todo acesso passa pelo AeroView.

**Segurança:** visitantes não leem `pedidos.json`, `zoneamento.json` nem o histórico (403); só fotos e camadas publicadas. Pedidos públicos não expõem SIAPE, e-mail nem telefone. Há limite de tentativas de login (6 em 5 min por IP), de pedidos (12/h) e de fotos (80/h).
