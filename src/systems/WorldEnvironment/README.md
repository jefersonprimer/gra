# WorldEnvironment — Sistema Dinâmico de Tempo, Dia/Noite e Clima

Arquitetura modular integrada ao motor híbrido do jogo (**Phaser 4** para terreno 2D, veículos, pedestres e luzes no solo + **Three.js** para edifícios 3D, sombras, nuvens, neblina, chuva e gradação atmosférica).

## Módulos

- **`EnvironmentTypes.ts`**: Tipos e contratos compartilhados (`WorldEnvironmentState`, `TimePeriodId`, `WeatherType`, `LightingSnapshot`, `EnvironmentHudSnapshot`, `VehicleWeatherModifiers`).
- **`TimeSystem.ts`**: Relógio interno independente do sistema operacional, ciclo contínuo pelos 8 períodos (`madrugada`, `amanhecer`, `manha`, `meio_dia`, `tarde`, `por_do_sol`, `anoitecer`, `noite`), velocidade configurável (`1x`–`60x`), pausa e avanço manual.
- **`DayNightCycle.ts`**: Curva contínua com 9 keyframes de iluminação (`00:00`, `04:30`, `06:00`, `08:00`, `12:00`, `15:00`, `17:30`, `19:00`, `21:00`), arcos 3D do sol e da lua, tonalidade alaranjada no pôr do sol, azul escura na madrugada e cintilação de estrelas.
- **`WeatherSystem.ts`**: Cadeia probabilística de transição entre os 9 estados climáticos (`sunny`, `partly_cloudy`, `cloudy`, `light_rain`, `moderate_rain`, `heavy_rain`, `light_fog`, `dense_fog`, `storm`) com durações mínimas/máximas configuráveis e acúmulo/secagem contínua da umidade do asfalto (`wetness`).
- **`StormSystem.ts`**: Relâmpagos em múltiplos pulsos e fila de trovões com atraso proporcional à distância simulada (`distância / 343 m/s`).
- **`LightingSystem.ts`**: Gradação atmosférica (`AtmosphereOverlayPass`) e sincronização do rig de iluminação Three.js (`AmbientLight`, `HemisphereLight`, `DirectionalLight`, `ShadowMaterial`, exposição).
- **`StreetLightSystem.ts`**: Controle automático gradual de postes, janelas iluminadas, fachadas comerciais, letreiros e faróis durante o anoitecer e amanhecer, usando materiais emissivos compartilhados e pools aditivos no Phaser.
- **`CloudSystem.ts`**: Shader fBM ancorado em coordenadas do mundo que move sombras de nuvens continuamente conforme direção e velocidade do vento.
- **`RainSystem.ts`**: Pool pré-alocado (`THREE.LineSegments`) para gotas inclinadas pelo vento e respingos no chão sem alocação por frame.
- **`FogSystem.ts`**: Neblina atmosférica radial/horizonte que reduz visibilidade distante mantendo o jogador e o HUD legíveis.
- **`WetSurfaceSystem.ts`**: Poças e brilho especular de asfalto molhado no Phaser com reflexos de postes e faróis proporcionais a `wetness`.
- **`VehicleWeatherSystem.ts`**: Faróis e lanternas automáticos, limpadores de para-brisa animados e modificadores físicos de velocidade máxima, frenagem e aderência.
- **`NPCWeatherSystem.ts`**: Guarda-chuvas procedurais em pedestres, pressa na chuva, redução de multidão em tempestades/madrugada e reação a trovões próximos.
- **`AmbientAudioSystem.ts`**: Áudio procedural via Web Audio API (vento, chuva fraca/forte, trovões, pássaros diurnos, grilos noturnos e ambiência urbana) sincronizado ao estado de mute global e com suporte a URLs externas via `registerAudioHooks()`.
- **`WorldEnvironmentManager.ts`**: Fachada singleton (`worldEnvironment`) consumida por `Gta1Scene`, `VehicleEntity`, `TrafficSystem`, `PedestrianSystem`, `ProceduralWorldGenerator`, `GameHud` e `WorldDebugPanel`.

## Configuração em Runtime

- Horários dos períodos: `worldEnvironment.configureTimeSchedule({ sunsetMinutes: 1060 })`
- Probabilidades/durações climáticas: `worldEnvironment.configureWeatherPreset('storm', { probability: 0.08, minDurationSec: 60 })`
- Hooks de áudio externo opcional: `worldEnvironment.registerAudioHooks({ heavyRainUrl: '...' })`
- Painel de desenvolvedor: disponível exclusivamente em desenvolvimento (`import.meta.env.DEV` ou `?debug=1`, atalho `F9`).
