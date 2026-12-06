# Pinot Index

Motor de puntajes para catas de vino a ciegas con dinámica de juego. En cada ronda los
participantes prueban un vino sin ver la etiqueta y eligen cuál es entre las etiquetas de la
jornada. Pinot Index calcula cuánto vale cada acierto, el bonus por llegar antes, las
invalidaciones y cómo cambia la dificultad de cada vino.

Este repositorio contiene:

| Carpeta | Contenido |
|---|---|
| `src/` | El motor: una función pura, `computeJourneyScores`, sin red, reloj ni azar |
| `api/` | Una API HTTP de simulación, `POST /v1/simulations`, que usa el motor sin cambiarlo |
| `docs/` | [Reglas](docs/rules.md) en lenguaje llano, [contrato HTTP](docs/api.md) y [versiones](docs/versioning.md) |
| `examples/` | Una jornada de ejemplo y 13 casos de referencia con resultados esperados |
| `test/` | Pruebas de reglas, de los casos de referencia y de la API por HTTP |

Todos los identificadores de los ejemplos son ficticios.

## Requisitos

Node.js 24 (`.nvmrc`) y npm. No hay dependencias de ejecución; la única dependencia de
desarrollo es TypeScript, fijada en `package-lock.json`.

## Compilar y probar

```bash
npm ci
npm test
```

`npm test` compila `src/` a `lib/` y corre todas las pruebas, incluida la API sobre un puerto
efímero.

## Simular una jornada

```bash
npm run build
npm start
```

En otra terminal, desde la raíz del repositorio:

```bash
curl -sS -X POST http://127.0.0.1:8787/v1/simulations -H 'content-type: application/json' --data-binary @examples/simulation-request.json
```

La respuesta completa es [`examples/simulation-response.json`](examples/simulation-response.json).
El contrato, los errores y los límites están en [docs/api.md](docs/api.md).

## Reproducir un resultado con el paquete

La respuesta de la API incluye `engineInput`, la entrada exacta que recibió el motor, y
`result`, lo que devolvió. Con el paquete compilado se obtiene el mismo resultado:

```bash
node -e '
const { computeJourneyScores, ENGINE_VERSION } = require("./lib/main.js");
const response = require("./examples/simulation-response.json");
const same = JSON.stringify(computeJourneyScores(response.engineInput)) === JSON.stringify(response.result);
console.log(ENGINE_VERSION, same ? "mismo resultado" : "DISTINTO");
'
```

## Versiones

El motor es la versión `1.0.0` (`ENGINE_VERSION`). El contrato HTTP es `1.0.0`, en la ruta
`/v1`. Avanzan por separado; cada respuesta dice qué versión del motor la calculó. Ver
[docs/versioning.md](docs/versioning.md). `PROVENANCE.json` lista esas dos versiones y el
SHA-256 de cada archivo de esta edición.

## Licencia

[Apache License 2.0](LICENSE). Permite usar, modificar y redistribuir el código, también con
fines comerciales, conservando el aviso de licencia, e incluye una licencia de patentes.
