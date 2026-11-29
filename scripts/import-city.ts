import fs from 'node:fs';
import path from 'node:path';
import type { GeoJsonObject } from 'geojson';
import {
  FREDERICO_WESTPHALEN_CONFIG,
  OSM_LAYER_DEFINITIONS,
  type CityImportConfig,
  type OsmLayerId,
} from '../src/systems/city/CityTypes.ts';
import {
  convertGeoJsonToCityBundle,
  convertLayeredGeoJsonToCityBundle,
} from '../src/systems/city/GeoJsonConverter.ts';

interface CliArgs {
  inputPath: string;
  inputDir: string;
  outDir: string;
  cityName: string;
  state: string;
  country: string;
  lat: number;
  lon: number;
  widthMeters: number;
  heightMeters: number;
  pixelsPerMeter: number;
  pretty: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  const defaults: CliArgs = {
    inputPath: 'frederico.geojson',
    inputDir: '',
    outDir: path.join('public', 'maps', 'frederico'),
    cityName: FREDERICO_WESTPHALEN_CONFIG.cityName,
    state: FREDERICO_WESTPHALEN_CONFIG.state,
    country: FREDERICO_WESTPHALEN_CONFIG.country,
    lat: FREDERICO_WESTPHALEN_CONFIG.center.lat,
    lon: FREDERICO_WESTPHALEN_CONFIG.center.lon,
    widthMeters: FREDERICO_WESTPHALEN_CONFIG.mapConfig.widthMeters,
    heightMeters: FREDERICO_WESTPHALEN_CONFIG.mapConfig.heightMeters,
    pixelsPerMeter: FREDERICO_WESTPHALEN_CONFIG.mapConfig.pixelsPerMeter,
    pretty: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--input' && next) {
      defaults.inputPath = next;
      i++;
    } else if (arg === '--dir' && next) {
      defaults.inputDir = next;
      i++;
    } else if (arg === '--out' && next) {
      defaults.outDir = next;
      i++;
    } else if (arg === '--city' && next) {
      defaults.cityName = next;
      i++;
    } else if (arg === '--state' && next) {
      defaults.state = next;
      i++;
    } else if (arg === '--country' && next) {
      defaults.country = next;
      i++;
    } else if (arg === '--lat' && next) {
      defaults.lat = Number(next);
      i++;
    } else if (arg === '--lon' && next) {
      defaults.lon = Number(next);
      i++;
    } else if (arg === '--width' && next) {
      defaults.widthMeters = Number(next);
      i++;
    } else if (arg === '--height' && next) {
      defaults.heightMeters = Number(next);
      i++;
    } else if (arg === '--scale' && next) {
      defaults.pixelsPerMeter = Number(next);
      i++;
    } else if (arg === '--pretty') {
      defaults.pretty = true;
    }
  }

  return defaults;
}

function main(): void {
  const args = parseCliArgs(process.argv.slice(2));
  const resolvedInput = path.resolve(process.cwd(), args.inputPath);
  const resolvedOut = path.resolve(process.cwd(), args.outDir);
  const candidateDir = args.inputDir
    ? path.resolve(process.cwd(), args.inputDir)
    : resolvedOut;

  if (!Number.isFinite(args.lat) || !Number.isFinite(args.lon)) {
    console.error('[ERRO] Latitude/Longitude inválidas.');
    process.exit(1);
  }
  if (
    !Number.isFinite(args.widthMeters) ||
    args.widthMeters <= 0 ||
    !Number.isFinite(args.heightMeters) ||
    args.heightMeters <= 0 ||
    !Number.isFinite(args.pixelsPerMeter) ||
    args.pixelsPerMeter <= 0
  ) {
    console.error('[ERRO] Dimensões e escala devem ser números positivos.');
    process.exit(1);
  }

  const config: CityImportConfig = {
    cityName: args.cityName,
    state: args.state,
    country: args.country,
    dataSource: 'OpenStreetMap GeoJSON',
    attribution: FREDERICO_WESTPHALEN_CONFIG.attribution,
    center: { lat: args.lat, lon: args.lon },
    mapConfig: {
      widthMeters: args.widthMeters,
      heightMeters: args.heightMeters,
      pixelsPerMeter: args.pixelsPerMeter,
    },
  };

  console.log('');
  console.log('GRA - IMPORTADOR DE CIDADES');
  console.log('');
  console.log(`Cidade: ${config.cityName} (${config.state}, ${config.country})`);
  console.log(`Região: ${config.mapConfig.widthMeters}m x ${config.mapConfig.heightMeters}m`);
  console.log(`Escala: ${config.mapConfig.pixelsPerMeter} px/m`);

  const layeredInputs: Array<{ layerId: OsmLayerId; geojson: GeoJsonObject }> = [];
  if (args.inputDir || (!fs.existsSync(resolvedInput) && fs.existsSync(candidateDir))) {
    for (const def of OSM_LAYER_DEFINITIONS) {
      const layerFile = path.join(candidateDir, def.fileName);
      if (!fs.existsSync(layerFile)) continue;
      try {
        const text = fs.readFileSync(layerFile, 'utf8');
        layeredInputs.push({ layerId: def.id, geojson: JSON.parse(text) as GeoJsonObject });
      } catch (err) {
        console.warn(`[AVISO] Ignorando ${def.fileName}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  let bundle;
  if (layeredInputs.length > 0) {
    console.log(`Entrada (camadas): ${candidateDir} (${layeredInputs.length} arquivos .geojson)`);
    console.log('');
    bundle = convertLayeredGeoJsonToCityBundle(layeredInputs, config);
  } else {
    console.log(`Entrada: ${args.inputPath}`);
    console.log('');
    if (!fs.existsSync(resolvedInput)) {
      console.error(`[ERRO] Arquivo GeoJSON não encontrado: ${resolvedInput}`);
      console.error(
        'Coloque "frederico.geojson" na raiz ou os arquivos por camada (*.geojson) em public/maps/frederico, ou informe --input / --dir.'
      );
      process.exit(1);
    }

    let rawJson: GeoJsonObject;
    try {
      const fileText = fs.readFileSync(resolvedInput, 'utf8');
      rawJson = JSON.parse(fileText) as GeoJsonObject;
    } catch (err) {
      console.error(
        `[ERRO] Falha ao ler/analisar GeoJSON: ${err instanceof Error ? err.message : String(err)}`
      );
      process.exit(1);
    }

    console.log('[OK] GeoJSON carregado');
    bundle = convertGeoJsonToCityBundle(rawJson, config);
  }

  console.log(`[OK] Ruas convertidas: ${bundle.metadata.counts.roads}`);
  console.log(`[OK] Edifícios convertidos: ${bundle.metadata.counts.buildings}`);
  console.log(`[OK] Áreas convertidas: ${bundle.metadata.counts.areas}`);
  console.log(`[OK] POIs & Infra: ${bundle.metadata.counts.pois ?? 0}`);

  if (bundle.metadata.counts.warnings > 0) {
    console.log(`[AVISO] Ocorrências registradas: ${bundle.metadata.counts.warnings}`);
  }

  fs.mkdirSync(resolvedOut, { recursive: true });

  const stringify = (data: unknown) =>
    args.pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);

  fs.writeFileSync(path.join(resolvedOut, 'roads.json'), stringify(bundle.roads), 'utf8');
  fs.writeFileSync(path.join(resolvedOut, 'buildings.json'), stringify(bundle.buildings), 'utf8');
  fs.writeFileSync(path.join(resolvedOut, 'areas.json'), stringify(bundle.areas), 'utf8');
  if (bundle.pois) {
    fs.writeFileSync(path.join(resolvedOut, 'pois.json'), stringify(bundle.pois), 'utf8');
  }
  fs.writeFileSync(
    path.join(resolvedOut, 'metadata.json'),
    JSON.stringify(bundle.metadata, null, 2),
    'utf8'
  );

  console.log(`[OK] Arquivos JSON gerados em ${args.outDir}`);
  console.log(
    `Dimensão final: ${bundle.metadata.dimensionsPixels.width} x ${bundle.metadata.dimensionsPixels.height} px`
  );
  console.log('');
  console.log('Importação concluída!');
  console.log('');
}

main();
