# 📦 Etiquetas de Transporte · Almacén

App web para preparar envíos de material desde el almacén:

1. **Crear el envío** con nombre y número de proyecto, destino, dirección/contacto, jefe de proyecto, quién empacó y fecha.
2. **Añadir cajas y el material** de cada caja (cantidad, descripción, referencia / nº de serie).
3. **Imprimir etiquetas** (una por caja) para pegar en las cajas: **Zebra / ZDesigner 102×102 mm** (por defecto), A4, A5, A6 o térmica 100×150 mm. Cada etiqueta lleva "CAJA X / N", los datos del proyecto y la lista de contenido. El botón **Imprimir etiquetas** abre directamente el diálogo de impresión; **Etiquetas PDF** las descarga.
4. **Generar el albarán / manifiesto en PDF** que documenta todo lo enviado, con casillas de firma (empacado, transportista, recibido).
5. **Control de retorno**: cuando vuelve el material, se marca lo que ha regresado (o la cantidad) y se anotan incidencias. La app muestra lo que falta y genera un **informe de retorno en PDF** con el material faltante.

## Idiomas

Español, English y Deutsch (selector arriba a la derecha). Las pantallas y los PDF salen en el idioma elegido.

## Imprimir en Zebra / ZDesigner (102×102 mm)

1. En la app elige el formato **Zebra / ZDesigner 102×102 mm** y pulsa **Imprimir etiquetas**. Con ese formato, el **albarán** también sale en etiquetas de 102×102 (si no cabe, sigue en la siguiente etiqueta).
2. En el diálogo de impresión elige la impresora **ZDesigner**, tamaño de papel **102×102 mm**, escala **100 % / Tamaño real** y márgenes **ninguno**.
3. La primera vez, configura también en Windows (Impresoras → ZDesigner → Preferencias de impresión) el tamaño de etiqueta 102×102 mm, para que el driver no corte ni escale.

Si la impresión sale desplazada o cortada, usa **Ajuste de impresión** (margen y mover a la derecha/abajo, en mm) debajo de los botones. Se guarda en el navegador.

La etiqueta de caja es sencilla, sin marco y con solo tres líneas finas, para no gastar ni romper la cinta térmica. Los demás documentos tampoco llevan fondos negros.

**Pie de etiqueta (empresa):** en el envío, abre "Pie de etiqueta (empresa)" para poner la web, el teléfono y subir el logo (PNG/JPG, en negro sobre blanco). Por defecto sale el logo original de mu&te PRODUCTIONS (`logo-mute.png`, incrustado en `logo.js`).

## Uso

Abre la app desde GitHub Pages (ver abajo) o simplemente abre `index.html` en el navegador. No necesita servidor ni instalación.

## Dónde se guardan los datos

Los envíos se guardan **en el navegador** (localStorage) del ordenador donde se usa la app.

- **Exportar copia** descarga un archivo `.json` con todos los envíos. Hazlo con regularidad.
- **Importar copia** carga ese archivo (en otro ordenador o después de borrar el navegador).

## Publicar con GitHub Pages

1. En el repositorio: **Settings → Pages**.
2. En *Build and deployment* elige **Deploy from a branch**, rama `main`, carpeta `/ (root)` y guarda.
3. En un minuto la app estará en `https://<tu-usuario>.github.io/<nombre-del-repo>/`.

> En cuentas gratuitas de GitHub, Pages solo funciona si el repositorio es **público**
> (Settings → General → Danger Zone → Change visibility). Los datos de los envíos no se suben
> al repositorio: se quedan en cada navegador, así que hacerlo público solo publica el código.

## Librerías incluidas

- [jsPDF](https://github.com/parallax/jsPDF) 2.5.2 (MIT)
- [jsPDF-AutoTable](https://github.com/simonbengtsson/jsPDF-AutoTable) 3.8.4 (MIT)
