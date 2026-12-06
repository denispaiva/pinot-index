// Servidor HTTP de simulación: POST /v1/simulations. Sin dependencias, sin
// base de datos, sin credenciales. El cálculo lo hace el paquete del motor.
//
//   npm run build && npm start             # escucha en 127.0.0.1:8787
//   HOST=0.0.0.0 PORT=8080 npm start       # en un contenedor
//
// No registra el contenido de las solicitudes: una línea por respuesta con
// método, ruta, estado, bytes y duración. PINOT_API_LOG=off la apaga.

import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { LIMITS, SimulationError, createSimulator } from './simulation.mjs';

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload, null, 2) + '\n';
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  };
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.statusCode = status;
  res.end(body);
}

const errorBody = (code, message, details = []) => ({ error: { code, message, details } });

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      reject(new SimulationError(413, 'payload_too_large', `El cuerpo supera ${limit} bytes.`));
      return;
    }
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        reject(new SimulationError(413, 'payload_too_large', `El cuerpo supera ${limit} bytes.`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on('error', (error) => {
      if (!failed) reject(error);
    });
  });
}

/** Crea el servidor. `engine` es el paquete del motor; por defecto, el build de este repositorio. */
export function createServer({ engine, log = process.env.PINOT_API_LOG !== 'off' } = {}) {
  const motor = engine ?? createRequire(import.meta.url)('../lib/main.js');
  const simulate = createSimulator(motor);

  const server = createHttpServer(async (req, res) => {
    const started = process.hrtime.bigint();
    const path = (req.url ?? '/').split('?')[0];
    res.on('finish', () => {
      if (!log) return;
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      // Solo metadatos: nunca el cuerpo ni la cadena de consulta.
      console.log(`${req.method} ${path} ${res.statusCode} ${res.getHeader('content-length') ?? 0}B ${ms.toFixed(1)}ms`);
    });

    try {
      if (path === '/healthz') {
        if (req.method !== 'GET') return sendJson(res, 405, errorBody('method_not_allowed', 'Usar GET.'), { allow: 'GET' });
        return sendJson(res, 200, { status: 'ok', engine: { name: 'pinot-index', version: motor.ENGINE_VERSION } });
      }
      if (path !== '/v1/simulations') {
        return sendJson(res, 404, errorBody('not_found', 'Ruta inexistente. Ver POST /v1/simulations.'));
      }
      if (req.method !== 'POST') {
        return sendJson(res, 405, errorBody('method_not_allowed', 'Usar POST.'), { allow: 'POST' });
      }
      const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (type !== 'application/json') {
        req.resume();
        return sendJson(res, 415, errorBody('unsupported_media_type', 'Enviar Content-Type: application/json.'));
      }

      const raw = await readBody(req, LIMITS.bodyBytes);
      let body;
      try {
        body = JSON.parse(raw.toString('utf8'));
      } catch {
        throw new SimulationError(400, 'invalid_json', 'El cuerpo no es JSON válido.');
      }
      return sendJson(res, 200, simulate(body));
    } catch (error) {
      if (error instanceof SimulationError) {
        if (error.status === 413) res.setHeader('connection', 'close');
        return sendJson(res, error.status, errorBody(error.code, error.message, error.details));
      }
      // Sin detalles internos en la respuesta ni el cuerpo en el registro.
      console.error(`error interno en ${req.method} ${path}: ${error?.name ?? 'Error'}`);
      return sendJson(res, 500, errorBody('internal_error', 'Error interno.'));
    }
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number(process.env.PORT ?? 8787);
  const server = createServer();
  server.listen(port, host, () => {
    const { address, port: bound } = server.address();
    console.log(`pinot-index API en http://${address}:${bound}/v1/simulations`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
