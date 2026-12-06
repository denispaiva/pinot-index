# Reglas de puntaje · versión 1.0.0

Estas son las reglas que aplica `computeJourneyScores`. Están numeradas R1 a R11, más FR-002.
Cada una tiene al menos un caso en [`examples/reference-cases/`](../examples/reference-cases/).
Las cuentas de ejemplo usan la jornada de [`examples/simulation-request.json`](../examples/simulation-request.json).

## Cómo es una jornada

- Hay **etiquetas**: las botellas en juego. Cada una apunta a un **vino**; dos etiquetas pueden
  ser el mismo vino, y una etiqueta puede no tener vino.
- Hay **rondas**, en un orden de juego. Cada ronda tiene una etiqueta correcta.
- Cada participante **vota** en cada ronda. Un voto guarda todas sus **versiones**: la primera
  elección y cada cambio posterior, numeradas, con su fase (`matching` durante el juego,
  `rectification` durante la revisión) y su hora de envío. La **selección final** es la que
  quedó al cerrar.
- Hay un **índice de dificultad**: lo que la plataforma sabe de cada vino por jornadas
  anteriores (intentos, aciertos y multiplicador).

## R1 · Voto oficial

El voto oficial de una jugada es la **primera versión**, en el orden recibido, cuya etiqueta
coincide con la selección final. Su hora de envío es la que cuenta para el orden de llegada.

Si ninguna versión coincide, no hay voto oficial: la jugada va al fondo del orden de llegada y
no tiene hora oficial.

## R2 · Vino repetido entre rondas

Si un participante termina eligiendo el **mismo vino** en dos o más rondas, **todas** esas
jugadas quedan invalidadas: no suman puntos y no cuentan como intento. Cuenta el vino, no la
etiqueta: dos etiquetas distintas del mismo vino también invalidan. Las etiquetas sin vino se
distinguen por su propio identificador.

En el ejemplo, dani elige `l-3` en las rondas 1 y 2: las dos jugadas quedan invalidadas.

## R3 · Acierto

Una jugada acierta si no está invalidada y su selección final es la etiqueta correcta de la ronda.

## R4 · Orden de llegada (mérito)

Entre los aciertos de una ronda, la posición la da la hora del voto oficial, de la más temprana
a la más tardía.

- Si dos votos tienen **exactamente la misma hora** (al milisegundo), comparten posición y
  bonus, y la posición siguiente salta: 1, 1, 3.
- Los votos sin hora van después de todos los que tienen hora, y empatan entre sí.
- Entre empatados, la lista se ordena por identificador de participante con `localeCompare`;
  eso no cambia la posición ni el bonus.

En el ejemplo, ana y beto aciertan la ronda 1 en el mismo instante (uno lo escribe en UTC y el
otro en UTC−3): los dos tienen mérito 1, y caro, que acierta después, tiene mérito 3.

## R5 · Puntaje base

```
base = redondear(100 × multiplicador del vino correcto)
```

Cero si la jugada no acierta. Con multiplicador 1,5, un acierto vale 150.

## R6 · Bonus de llegada

```
bonus = redondear(100 ÷ posición de mérito)
```

Depende de la posición, no del tiempo transcurrido: mérito 1 → 100, 2 → 50, 3 → 33, 4 → 25.
Cero si la jugada no acierta, y cero por FR-002.

## FR-002 · Cambiar de opinión en la revisión anula el bonus

Si un participante **cambió su selección** durante la revisión, su bonus es 0, aunque haya
llegado primero. El acierto, el puntaje base y la posición no cambian.

El motor lo decide por la marca `rectified` de la jugada, que significa «la selección final es
distinta de la primera». Volver a la elección original no cuenta como cambio, y votar tarde sin
cambiar tampoco. En el ejemplo, caro empieza con `l-2`, corrige a `l-1` y acierta: base 100,
mérito 3, bonus 0.

## R7 · Multiplicador vigente

El multiplicador de un vino sale del índice de dificultad. Hay dos valores por defecto distintos:

| Estado del vino en el índice | Multiplicador |
|---|---|
| No tiene registro | **1** |
| Tiene registro, pero sin multiplicador | **1,8** |

## R8 · Actualización de la dificultad

Al cerrar la jornada, cada vino que fue respuesta correcta actualiza su registro:

```
tasa bayesiana = (30 × tasa previa + aciertos) ÷ (30 + intentos)
dificultad     = 1 − tasa bayesiana
multiplicador  = redondear((1 + dificultad) × 100) ÷ 100
```

`aciertos` e `intentos` incluyen la historia previa más lo de esta jornada. La tasa previa por
defecto es `1 ÷ cantidad de etiquetas` de la jornada. La tasa bayesiana y la dificultad se
redondean a 4 decimales; el multiplicador, a 2.

En el ejemplo, `wine-sur` traía 20 intentos y 4 aciertos con tasa previa 0,25, y en la ronda 2
suma 3 intentos y 2 aciertos: (30 × 0,25 + 6) ÷ (30 + 23) = 0,2547; el nuevo multiplicador es 1,75.

## R9 · Qué suma al índice

- **Intentos**: las jugadas no invalidadas de la ronda, acierten o no.
- **Aciertos**: las jugadas correctas.

Los dos se suman al vino de la **respuesta correcta**, no al que eligió cada uno. Un error no
puntúa pero cuenta como intento: eso es lo que hace difícil a un vino.

## R10 · Total de la jornada

```
puntaje final = suma de bases + suma de bonus
```

El motor devuelve también la cantidad de aciertos y los montos a sumar en tablas acumuladas.
Acumular sobre jornadas anteriores es tarea de quien usa el motor.

## R11 · Respuesta correcta

El motor recibe la etiqueta correcta de cada ronda ya resuelta. No la deduce ni la reemplaza.

## Lo que el motor no hace

- **No ordena participantes.** La clasificación de la API la arma el adaptador HTTP con el
  puntaje final del motor; ver [docs/api.md](api.md#clasificación).
- **No reordena versiones.** Las usa en el orden recibido.
- **No valida la entrada.** Fechas que no sean `null` o un número finito hasta
  253402300799999 (9999-12-31T23:59:59.999Z) quedan fuera de contrato y su resultado no está
  comprometido. La API valida antes de llamar al motor.
