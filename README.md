# Campus Map UFAM

Mapa do campus da UFAM. A página inicial tem as opções:

| Item | Rota | Origem |
|---|---|---|
| Navegar no Mapa, Informar Ocorrências, Mapas de Rua, TRAILS, Árvores AHPICE | `/map`, `/report-crime`, `/street-view`, `/trails`, `/trees` | React (projeto original do Lovable) |
| **Navegação 3D** | `/navegacao-3d` | AeroView (aba Camadas), em `aeroview/` |
| **Solicitações** | `/solicitacoes` | AeroView (aba PODA_CORTE: pedidos de poda/corte → parecer → OS) |

As duas últimas abrem **a mesma interface do AeroView**, cada uma já na sua aba, dentro do site (iframe).

## Estrutura
- `src/` — site React/Vite (home, rotas em `src/nav-items.jsx`).
- `aeroview/` — viewer geoespacial (MapLibre + `server.py` em Python, sem Docker). Veja `aeroview/README.md` e `aeroview/COMO_USAR.md`.

## Rodar localmente
```bash
# 1) AeroView (terminal 1)
cd aeroview && python server.py        # http://127.0.0.1:8079

# 2) Site (terminal 2)
npm install
cp .env.example .env                   # VITE_AEROVIEW_URL aponta para o AeroView
npm run dev                            # http://localhost:8080
```

## Publicar em VPS
1. `npm run build` com `VITE_AEROVIEW_URL=https://aeroview.seudominio.com` → pasta `dist/` servida como site estático.
2. `aeroview/server.py` como serviço (`deploy/aeroview.service`), atrás de proxy HTTPS (`deploy/Caddyfile`).
3. **Segurança:** o servidor do AeroView grava arquivos (`dados/`) e não tem login. Em produção deixe-o em `127.0.0.1` atrás do proxy com senha (basicauth do exemplo) e limite o `frame-ancestors` ao seu site.

## Observações
- A imagem de fundo da home é `public/images/cmufam.png` (copie-a do projeto Lovable; sem ela aparece um degradê verde).
- Os tokens do Mapbox e do Mapillary **não ficam no código**: coloque `VITE_MAPBOX_TOKEN` e `VITE_MAPILLARY_TOKEN` no `.env` (veja `.env.example`) e defina-os também no build/hospedagem. Sem eles os mapas de rua não carregam.
