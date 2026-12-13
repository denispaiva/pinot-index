# API de simulación · contrato HTTP 2.0.0

`POST /v2/simulations` calcula una jornada ficticia con el motor Pinot Index y devuelve el
desglose por jugador y ronda, la clasificación y la entrada exacta que recibió el motor. No
guarda nada, no usa base de datos ni credenciales, y el mismo cuerpo da siempre la misma
respuesta.

```bash
npm ci && npm run build && npm start   # http://127.0.0.1:8787
HOST=0.0.0.0 PORT=8080 npm start        # dentro de un contenedor
```

`GET /healthz` responde `{"status":"ok","engine":{...}}`.

## Solicitud

`Content-Type: application/json`. Todos los identificadores son cadenas de 1 a 64 caracteres
`[A-Za-z0-9._-]` que empiezan con letra o dígito. Un campo no listado acá se rechaza.

```json
{
  "engineVersion": "2.0.0",
  "scenario": {
    "id": "jornada-demo",
    "labels": [{ "id": "l-1", "wineId": "wine-norte" }],
    "rounds": [{ "id": "r-1", "correctLabelId": "l-1" }],
    "votes": [
      {
        "participantId": "ana",
        "roundId": "r-1",
        "finalLabelId": "l-1",
        "rectified": false,
        "versions": [
          { "id": "ana-r1-v1", "number": 1, "phase": "matching", "labelId": "l-1", "submittedAt": "2026-03-14T20:00:10.000Z" }
        ]
      }
    ],
    "difficultyIndex": [
      { "wineId": "wine-norte", "attempts": 20, "hits": 4, "priorHitRate": 0.25, "difficultyMultiplier": 1.5 }
    ]
  }
}
```

| Campo | Obligatorio | Significado |
|---|---|---|
| `engineVersion` | no | Versión exacta del motor. Si falta, se usa la única disponible y la respuesta la informa |
| `scenario.id` | no | Identificador del escenario; por defecto `scenario` |
| `scenario.labels[]` | sí, 1 a 32 | Etiquetas de la jornada. `wineId` puede ser `null`: etiqueta sin vino |
| `scenario.rounds[]` | sí, 1 a 32 | **El orden del arreglo es el orden de juego.** `correctLabelId` debe ser una etiqueta del escenario |
| `scenario.votes[]` | sí, hasta 1000 | Un voto por participante y ronda. Hasta 100 participantes distintos |
| `votes[].finalLabelId` | sí | Selección final. `null`: el participante no votó en esa ronda y la jugada no existe |
| `votes[].rectified` | sí | `true` si la selección final es distinta de la primera. Activa FR-002 |
| `votes[].versions[]` | sí, hasta 10 | Historial del voto. `number` entero estrictamente creciente; `phase` `matching` o `rectification` |
| `versions[].submittedAt` | sí | Fecha RFC 3339 **con zona** (`Z` o `±hh:mm`), o `null` si no tiene hora |
| `scenario.difficultyIndex[]` | no, hasta 32 | Registros previos por vino. Sin registro, el multiplicador es 1 |
| `difficultyIndex[].priorHitRate` | sí | Entre 0 y 1, o `null` si el registro no la trae (se usa 1 ÷ etiquetas) |
| `difficultyIndex[].difficultyMultiplier` | sí | Entre 1 y 2, o `null` si el registro no lo trae (se usa 1,8) |

### Supuestos que pueden cambiar el puntaje

1. **`rectified` se usa tal como llega.** La API no lo deduce de las versiones. Si no coincide
   con comparar la selección final contra la primera versión, responde igual y agrega la
   advertencia `rectified_differs_from_versions`.
2. **Las versiones se usan en el orden enviado**, y por eso se exige `number` creciente. El voto
   oficial es la primera versión que coincide con la selección final (R1). Si ninguna coincide,
   la jugada va al fondo del mérito y la respuesta agrega `no_official_version`.
3. **El empate es al milisegundo.** Las fechas se convierten a milisegundos UTC; dos fechas con
   distinta zona que nombran el mismo instante empatan. Las fracciones de más de 3 dígitos se
   rechazan.
4. **Sin registro en `difficultyIndex` no es lo mismo que registro sin multiplicador**: 1 frente
   a 1,8 (R7).
5. **La tasa previa por defecto depende de la cantidad de etiquetas** del escenario, no de las
   rondas (R8).
6. **El orden de las rondas** define el orden de `roundScores`, no los puntajes.
7. La Liga no interviene en el cálculo: el motor recibe `leagueId: "simulation"`.

## Respuesta 200

| Campo | Contenido |
|---|---|
| `contractVersion` | Versión del contrato HTTP |
| `engine` | `{ "name": "pinot-index", "version": "2.0.0" }`: el motor que calculó |
| `scenarioId` | El `scenario.id` recibido |
| `classification[]` | Posición, participante, puntaje final, aciertos, base, velocidad y dificultad totales |
| `result` | La salida de `computeJourneyScores`, sin cambios |
| `engineInput` | La entrada exacta que recibió el motor |
| `warnings[]` | Advertencias que no cambian el cálculo |

`result` trae:

- `roundScores[]`, una por jugada: selección, vino elegido y correcto, `isCorrect`,
  `invalidated` y su motivo, `rectified`, `hitPoints` (base), `speedBonus`, `difficultyBonus`,
  `meritPosition`, `difficultyMultiplier`, y la versión oficial con su fase y hora en
  milisegundos.
- `playerScores[]`: totales por participante y su detalle por ronda. `totalBonus` contiene solo
  velocidad y `totalDifficultyBonus`, solo dificultad.
- `roundOutcomes[]`: por ronda, multiplicador, intentos y aciertos.
- `multiplierDeltas[]`: el nuevo registro de dificultad de cada vino correcto (R8).
- `accumulatorDeltas[]`: los montos de la jornada por participante.

Para reproducirlo: `require('pinot-index').computeJourneyScores(response.engineInput)`
devuelve `response.result`.

### Clasificación

El motor no ordena participantes. La clasificación es una regla de esta API: ordena por
`finalScore` de mayor a menor; los empates comparten posición y la siguiente salta (1, 1, 3); no
hay desempate. Dentro de un empate, la lista sigue el orden de `participantId` por unidades de
código. Solo aparecen participantes con al menos una jugada.

Esta clasificación sirve para comparar puntajes simulados. No reproduce un podio completo:

- **Coincide** en el puesto: depende solo del puntaje final, y los empates lo comparten.
- **Difiere** en el orden dentro de un empate: un podio puede listar primero a quien tiene más
  aciertos y después ordenar por nombre visible. La API no recibe nombres y ordena solo por
  `participantId`.
- **Difiere** en quiénes aparecen: un podio puede incluir con 0 puntos a quien se sumó a la
  jornada sin votar. La API no recibe la lista de participantes, solo los votos.

## Ejemplo completo

Con el servidor en marcha, desde la raíz del repositorio:

```bash
curl -sS -X POST http://127.0.0.1:8787/v2/simulations -H 'content-type: application/json' --data-binary @examples/simulation-request.json
```

La respuesta esperada es [`examples/simulation-response.json`](../examples/simulation-response.json).
Para comprobarla byte a byte:

```bash
curl -sS -X POST http://127.0.0.1:8787/v2/simulations -H 'content-type: application/json' --data-binary @examples/simulation-request.json | diff - examples/simulation-response.json && echo coincide
```

Su clasificación:

| Posición | Participante | Puntaje | Aciertos | Por qué |
|---|---|---|---|---|
| 1 | beto | 314,18 | 3 | base 300 + velocidad 13,34 + dificultad 0,84 |
| 2 | ana | 214,18 | 2 | base 200 + velocidad 13,34 + dificultad 0,84 |
| 3 | caro | 206,66 | 2 | base 200 + velocidad 6,66; rectificar anuló la velocidad de r-1 |
| 4 | dani | 0 | 0 | `l-3` en r-1 y r-2: las dos jugadas invalidadas |

## Errores

Todos los errores tienen la forma `{"error":{"code","message","details":[{"path","issue"}]}}`.
`path` es un JSON Pointer al campo.

| Estado | `code` | Cuándo |
|---|---|---|
| 400 | `invalid_json` | El cuerpo no es JSON |
| 404 | `not_found` | Otra ruta |
| 405 | `method_not_allowed` | Otro método |
| 413 | `payload_too_large` | Cuerpo de más de 65 536 bytes |
| 415 | `unsupported_media_type` | Falta `Content-Type: application/json` |
| 422 | `unsupported_engine_version` | `engineVersion` distinta de la disponible |
| 422 | `scenario_too_large` | Algún arreglo supera su límite |
| 422 | `validation_failed` | Tipos, valores o referencias inválidas; `details` lista hasta 50 |

Versión no soportada:

```bash
curl -sS -X POST http://127.0.0.1:8787/v2/simulations -H 'content-type: application/json' -d '{"engineVersion":"0.2.0","scenario":{}}'
```

```json
{
  "error": {
    "code": "unsupported_engine_version",
    "message": "La versión de motor solicitada no está disponible. Versiones admitidas: 2.0.0.",
    "details": [
      {
        "path": "/engineVersion",
        "issue": "admitidas: 2.0.0"
      }
    ]
  }
}
```

Referencia inválida (el voto apunta a una ronda que no existe):

```bash
curl -sS -X POST http://127.0.0.1:8787/v2/simulations -H 'content-type: application/json' -d '{"scenario":{"labels":[{"id":"l-1","wineId":"wine-norte"}],"rounds":[{"id":"r-1","correctLabelId":"l-1"}],"votes":[{"participantId":"ana","roundId":"r-2","finalLabelId":"l-1","rectified":false,"versions":[{"id":"v1","number":1,"phase":"matching","labelId":"l-1","submittedAt":"2026-03-14T20:00:00Z"}]}]}}'
```

```json
{
  "error": {
    "code": "validation_failed",
    "message": "El escenario no es válido.",
    "details": [
      {
        "path": "/scenario/votes/0/roundId",
        "issue": "no corresponde a ninguna ronda del escenario"
      }
    ]
  }
}
```

Cuerpo demasiado grande:

```bash
node -e 'process.stdout.write(JSON.stringify({scenario:{pad:"x".repeat(70000)}}))' | curl -sS -w '\nHTTP %{http_code}\n' -X POST http://127.0.0.1:8787/v2/simulations -H 'content-type: application/json' --data-binary @-
```

```text
{
  "error": {
    "code": "payload_too_large",
    "message": "El cuerpo supera 65536 bytes.",
    "details": []
  }
}

HTTP 413
```

## Límites

Se controlan antes de calcular: primero el tamaño del cuerpo, mientras se lee; después el largo
de cada arreglo, y recién entonces tipos y referencias.

| Límite | Valor | Fundamento |
|---|---|---|
| Cuerpo | 64 KiB | La jornada de ejemplo, con 4 participantes, 3 rondas y 11 votos, ocupa unos 3,5 KiB. 64 KiB alcanza para jornadas mucho mayores sin dejar que un cuerpo grande ocupe memoria |
| Etiquetas y rondas | 32 cada una | Una cata real tiene pocas botellas; 32 da margen amplio |
| Participantes | 100 | Mesa grande con margen |
| Votos | 1000 | Más que 32 rondas × 30 participantes |
| Versiones por voto | 10 | Una elección y sus correcciones |
| Registros de dificultad | 32 | Uno por vino como máximo |
| Tiempo de la solicitud | 10 s | El cálculo tarda milisegundos; el límite corta clientes lentos |

Con esos límites el motor recorre a lo sumo 32 rondas × 1000 votos. El cuerpo es lo que
domina el costo: el límite de 64 KiB acota memoria y tiempo de lectura.

## Registro

El servidor escribe una línea por respuesta con método, ruta, estado, bytes y duración. No
registra el cuerpo ni la cadena de consulta. `PINOT_API_LOG=off` la apaga.
