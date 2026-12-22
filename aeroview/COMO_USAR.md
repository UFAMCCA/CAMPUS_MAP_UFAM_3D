# AeroView — como rodar no seu computador (passo a passo)

Funciona em Windows, Mac e Linux. Não precisa de Docker nem de conta em nada.

## 1. Instalar o Python (só uma vez)
1. Baixe em https://www.python.org/downloads/ (versão 3.10 ou mais nova).
2. **Windows:** na primeira tela do instalador, marque **"Add python.exe to PATH"** e clique em *Install Now*.
3. Para conferir, abra o terminal e digite `python --version` (no Mac/Linux, `python3 --version`).
   - Terminal no Windows: tecla Windows, digite **cmd**, Enter.

## 2. Baixar o AeroView
- **Pelo zip:** extraia o arquivo `aeroview.zip` em uma pasta, por exemplo `C:\aeroview` (Windows) ou `~/aeroview`.
- **Pelo GitHub:** botão verde *Code* → *Download ZIP* → extraia.

## 3. Abrir o terminal dentro da pasta
- **Windows:** abra a pasta `aeroview` no Explorador, clique na barra de endereço, digite `cmd` e tecle Enter.
- **Mac/Linux:** `cd ~/aeroview`

## 4. Iniciar
```
python server.py
```
(no Mac/Linux, se não funcionar: `python3 server.py`)

Na **primeira vez** ele baixa sozinho o que precisa (leva alguns minutos e exige internet). Nas próximas, abre na hora. Deixe a janela do terminal aberta enquanto usar.

## 5. Abrir no navegador
Acesse: **http://127.0.0.1:8079**

## 6. Usar o ZONEAMENTO_UFAM
1. Clique na aba **ZONEAMENTO_UFAM**.
2. **Cadastro:** use as ferramentas para clicar em uma árvore existente (preencher espécie, altura, DAP, copa, raiz, fotos) ou clicar no mapa para criar uma nova. Nas edificações, preencha o campo **pav.** (nº de pavimentos).
3. **Calendário / Indicadores:** veja as podas e remoções previstas e os números gerais (área construída, comprimento de redes etc.).
4. Tudo é salvo automaticamente na pasta `dados/`.

## 7. Atualizar com novos vetores (GPKG / DXF)
Cadastro → **Atualizar base** → *Escolher arquivos e atualizar…* → selecione os `.gpkg` e `.dxf`. Os conflitos são recalculados e o que você preencheu é mantido. Os DXF precisam estar em UTM 20S (EPSG:31980).

## 8. Encerrar
Feche a aba do navegador e, no terminal, pressione **Ctrl + C**.

## Problemas comuns
| Problema | O que fazer |
|---|---|
| `python` não é reconhecido | Reinstale o Python marcando "Add to PATH", ou use `py server.py` (Windows) |
| Página não abre | Confira se o terminal ainda está rodando e se o endereço é exatamente `http://127.0.0.1:8079` |
| Mapa de fundo em branco | Precisa de internet para os mapas base |
| Porta ocupada | Feche outras janelas do AeroView e tente de novo |
| Quero acessar de outro computador da rede | `set AEROVIEW_HOST=0.0.0.0` (Windows) antes de `python server.py`. Cuidado: quem acessar poderá editar os dados |

## Fazer backup
Copie a pasta `dados/` (contém `zoneamento.json` e as fotos).

## Aba PODA_CORTE

Clique em **PODA_CORTE**. Para experimentar: ⚙ → "Carregar pedido de exemplo", depois **2 Análise** → escolha o pedido → preencha nome/cargo do responsável → **Salvar análise** (abre o parecer) → **3 OS** → **Emitir OS**. Tudo fica salvo em `dados/pedidos.json`.

## Vetores (shapefiles)
Os vetores atuais estão em `dados/vetores/` e já estão carregados em `dados/zoneamento.json`. Para trocar por uma versão nova: aba ZONEAMENTO_UFAM → Cadastro → *Atualizar base* → escolha `.shp`, `.dbf`, `.shx`, `.prj` → marque "Substituir os vetores anteriores" → confirme.
