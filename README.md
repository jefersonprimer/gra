# GTA Classic — Frederico Westphalen

Jogo 2D de mundo aberto em perspectiva top-down no mapa real de Frederico Westphalen, construído com **TypeScript**, **Phaser 3**, **React**, **Tailwind CSS** e **Vite**.

## Como executar

```bash
npm install
npm run dev
```

Acesse `http://localhost:3000` no navegador.

Para gerar o build de produção e validar tipagem:

```bash
npm run lint
npm run build
```

## Controles

- **WASD / Setas**: Movimentação em 8 direções (a pé) ou aceleração, ré e direção (em veículos)
- **E**: Entrar, roubar ou sair de veículos
- **Mouse + Clique Esquerdo**: Mirar e disparar (ou socar com punhos)
- **Q / Scroll do Mouse**: Alternar arma equipada (`Punhos`, `Pistola 9mm`, `Submetralhadora`, `Escopeta 12`)
- **Espaço**: Freio de mão / derrapagem (drift)
- **H / F**: Buzina do veículo
- **ESC**: Pausar, salvar progresso ou escolher missões

## Arquitetura Modular

O projeto separa a **engine reutilizável** e os **sistemas genéricos** do conteúdo específico de `gta1`:

- `src/engine/`: Núcleo independente do jogo
  - `core/`: `EventBus`, `EngineLoop` (clamp de delta e hitstop), `GameBridge` e tipos globais
  - `input/`: `InputManager` com separação entre entradas contínuas e ações por borda
  - `physics/`: `SpatialGrid` e `CollisionResolver` com deslizamento suave em paredes
  - `camera/`: `CameraController` com zoom dinâmico por velocidade, look-ahead, tremor de impacto e câmera panorâmica do menu
  - `audio/`: `AudioSynth` procedural via Web Audio API (tiros, explosões, sirenes, buzina, colisões, pickups)
  - `save/`: `SaveManager` com persistência em `localStorage`
- `src/world/`:
  - `districts/` & `maps/`: Geração da cidade em 4 distritos (*Oakwood Heights*, *Centro Financeiro*, *Distrito Comercial* e *Zona Portuária*) com ruas, cruzamentos, faixas de pedestres, parques, estacionamentos, delegacia e postos de combustível explosivos
  - `RegionManager.ts`: Carregamento e renderização dinâmica por regiões (`800×800`) ao redor da câmera
  - `TextureAtlasBuilder.ts`: Geração procedural de sprites para 12 veículos, personagens animados, armas e partículas
- `src/entities/`: `PlayerEntity`, `VehicleEntity`, `PedestrianEntity`, `PoliceEntity`
- `src/systems/`:
  - `vehicles/`: Catálogo com 12 veículos distintos e física arcade top-down
  - `traffic/`: Trânsito urbano seguindo faixas direcionais, curvas em cruzamentos e frenagem reativa
  - `pedestrians/`: Pedestres em calçadas com fuga ao detectar tiros/explosões/atropelamentos
  - `police/`: Sistema de procurado de 0 a 5 estrelas, viaturas patrulhando, perseguição, desembarque e resfriamento por fuga
  - `weapons/`: Armas e pool de projéteis com impacto em prédios, carros, NPCs e bombas de combustível
  - `missions/`: Executor modular para missões de entrega, roubo de veículos, perseguição, transporte VIP e combate
- `src/games/gta1/`: Configuração específica de missões e cena principal (`Gta1Scene.ts`)
- `src/ui/`: `TitleScreen`, `LoadingScreen`, `GameHud`, `MinimapCanvas`, `PauseMenu` e `MissionResultModal`

Para criar um futuro **GTA 2**, basta adicionar `src/games/gta2/` com um novo mapa/configuração de missões reutilizando integralmente `src/engine/`, `src/systems/` e `src/entities/`.
