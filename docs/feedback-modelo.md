# Opiniones del visor: modelo de datos y publicación

El visor guarda cada opinión como un registro nuevo en una **vista pública de un servicio alojado** de ArcGIS Online. La vista solo permite **añadir**: nadie puede consultar, editar ni borrar desde la app.

## Modelo de datos

Capa de **puntos** (el punto es el centro de la vista cuando se envía la opinión; así se sabe sobre qué zona opinaban). Si prefieres no guardar ubicación, créala como **tabla** y el visor omitirá la geometría.

| Campo | Tipo | Longitud | Contenido |
|---|---|---|---|
| `puntuacion` | Entero corto | — | 1 (muy mal) a 5 (me encanta). Obligatorio |
| `categoria` | Texto | 32 | `general`, `encontrar`, `descubre`, `llegar`, `mapa`, `datos`, `tilo`, `error`, `idea` (antes también `rendimiento`, ahora dentro de `error`) |
| `comentario` | Texto | 1000 | Texto libre opcional |
| `herramienta` | Texto | 32 | Panel abierto al opinar (`search`, `calendar`, `discover`…) o `escena` |
| `dispositivo` | Texto | 16 | `escritorio` o `movil` |
| `version` | Texto | 16 | Versión del visor (`app.version` en `conf.json`) |
| `pantalla` | Texto | 16 | Tamaño de la ventana, p. ej. `1440x900` |

Activa el **seguimiento de editores**: `CreationDate` da la fecha de cada opinión. No se guarda ningún dato personal: ni usuario, ni IP, ni ubicación del dispositivo.

Si usas otros nombres de campo, indícalos en `conf.json → feedback.fields`, por ejemplo `{ "rating": "valoracion", "comment": "texto" }`. Los campos que no existan en la capa se omiten.

## Pasos en ArcGIS Online

1. **Crear la capa**: Contenido → Nuevo elemento → Capa de entidades → «Crear una capa vacía» (puntos, WGS84). Añade los campos de la tabla anterior.
2. **Capa de origen privada**: no la compartas. Ahí consultas y analizas las opiniones.
3. **Crear la vista**: en la página del elemento → «Crear capa de vista».
4. **Configurar la vista**: Configuración → Edición:
   - Habilitar edición: **sí**.
   - Qué tipo de edición: **solo añadir entidades**.
   - Qué pueden ver los editores: **ninguna entidad** (no se pueden leer las opiniones de otros).
   - Seguimiento de editores: activado.
5. **Compartir la vista** con **Todos (público)**.
6. **Configurar el visor**: copia el ID del elemento de la vista en `js/conf.json`:

```json
"feedback": {
  "itemId": "ID_DE_LA_VISTA",
  "layerId": 0
}
```

También puedes indicar `url` (`…/FeatureServer/0`) en lugar de `itemId`.

## Comportamiento en el visor

- Se abre desde el botón de opinión (bocadillo) en los controles de la escena, desde **Ayuda → Tu opinión** o con la tecla **F**.
- Flujo: valoración con caras animadas → categoría y comentario opcionales → enviar (Ctrl + Intro) → confirmación animada.
- Entre un envío y el siguiente deben pasar al menos 20 s, para evitar envíos repetidos.
- Sin `itemId`/`url` el formulario funciona en modo de prueba y avisa de que falta la configuración.
