# Versiones

Hay dos versiones y avanzan por separado.

| Identidad | Valor | Dónde se lee |
|---|---|---|
| Motor (`ENGINE_VERSION`) | `1.0.0` | `package.json`; `require('pinot-index').ENGINE_VERSION`; campo `engine.version` de cada respuesta |
| Reglas de puntaje | `1.0.0` | [rules.md](rules.md); las implementa el motor `1.0.0` |
| Contrato HTTP | `1.0.0` | campo `contractVersion` de cada respuesta; el major va en la ruta, `/v1` |

## Motor

El motor sigue semver. Un cambio que altere un resultado para una entrada admitida, incluido un
cambio de regla, sube el major. `ENGINE_VERSION` la genera el build desde `package.json`
(`scripts/gen-engine-version.mjs`), así que el binario y su manifiesto no pueden diferir.

## Contrato HTTP

El contrato HTTP describe la forma de la solicitud y la respuesta. Un campo nuevo opcional sube
el minor; un cambio incompatible sube el major y cambia la ruta. Cambiar la versión del motor
no cambia la del contrato.

Esta edición ejecuta una sola versión del motor. Una solicitud puede fijarla con
`engineVersion`; si pide otra, la API responde `422 unsupported_engine_version` en vez de
calcular con otra versión.

## Procedencia

`PROVENANCE.json` registra la versión del motor y del contrato, y la ruta y el SHA-256 de cada
archivo de esta edición. Solo cambia cuando cambia alguno de esos datos.

El paquete npm que produce este repositorio (`npm pack`) puede diferir en bytes de otros
paquetes del motor con la misma versión: esta edición se generó sin los comentarios del código
fuente. El código ejecutable es el mismo, y los casos de referencia de `examples/` lo comprueban.
