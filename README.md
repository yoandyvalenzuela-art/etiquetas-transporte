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

Abre la app desde GitHub Pages (ver abajo) o simplemente abre `index.html` en el navegador. No necesita servidor propio.

## Dónde se guardan los datos

La app funciona de dos maneras:

- **Sin configurar (como antes):** los envíos se guardan **en el navegador** (localStorage) de cada ordenador. *Exportar copia* / *Importar copia* sirven para pasar los datos de un ordenador a otro.
- **Con base de datos compartida (Supabase):** cada persona entra con su correo y contraseña, todo el equipo ve los mismos envíos desde cualquier ordenador o móvil, y los cambios de los demás aparecen solos. Queda registrado quién creó cada envío, quién lo modificó por última vez y quién contó cada línea del retorno.

## Base de datos compartida y usuarios (Supabase)

### Roles

| Rol | Qué puede hacer |
| --- | --- |
| **Administrador** | Todo, y da o quita acceso a los usuarios (botón *👥 Usuarios*). |
| **Almacén** | Crear, editar, duplicar y borrar envíos; imprimir etiquetas y albarán; control de retorno. |
| **Jefe de proyecto** | Ver todos los envíos, imprimir, y hacer el control de retorno. No puede cambiar ni borrar envíos. |
| **Pendiente** | Sin acceso. Sirve para quitar el acceso a alguien sin borrar su cuenta. |

La primera cuenta que se crea es **administrador**. Las demás entran como **almacén**, y el administrador puede cambiarles el rol en *👥 Usuarios*.
Los permisos se comprueban en la propia base de datos (Row Level Security), no solo en la pantalla.

### Puesta en marcha (una vez)

1. Crea una cuenta gratuita en [supabase.com](https://supabase.com) y un proyecto nuevo.
   En **Region** elige **Central EU (Frankfurt)**. Guarda la contraseña de la base de datos en un sitio seguro.
2. En el proyecto abre **SQL Editor → New query**, pega todo el contenido de
   [`supabase/schema.sql`](supabase/schema.sql) y pulsa **Run**. (Si avisa de que hay operaciones "destructivas", es por los `drop … if exists`: se puede aceptar. El script se puede ejecutar varias veces.)
3. En **Authentication → URL Configuration**, pon en **Site URL** la dirección de la app en GitHub Pages
   (por ejemplo `https://<tu-usuario>.github.io/etiquetas-transporte/`) y añádela también en **Redirect URLs**.
   Así funcionan los enlaces de confirmación y de "olvidé la contraseña".
4. En **Project Settings → API** (o *API Keys*) copia la **Project URL** y la clave **anon public** / **Publishable key**
   y ponlas en [`config.js`](config.js). Esa clave es pública a propósito. **Nunca** pongas la clave `service_role` / `secret`.
5. Abre la app y crea tu cuenta: serás el administrador. Después cada compañero crea la suya (entra como almacén) y tú le cambias el rol en *👥 Usuarios* si hace falta.

### Pasar los datos antiguos

- Al entrar en un ordenador que ya tenía envíos guardados en el navegador, la app muestra un aviso
  **"Hay N envíos guardados solo en este navegador"** con el botón **Subir a la base compartida**.
- También se puede usar **Importar copia** con un archivo `.json` exportado antes.

### Bueno saber

- Plan gratuito de Supabase: suficiente para un equipo pequeño. Los proyectos gratuitos se **pausan tras una semana sin uso**; se reactivan desde el panel de Supabase. El plan Pro (unos 25 $/mes) no se pausa e incluye copias diarias.
- **Exportar copia** sigue funcionando y descarga una copia de seguridad de todo.
- El pie de etiqueta (logo, web, teléfono) se comparte entre todos. El *ajuste de impresión* y el formato de etiqueta se guardan en cada ordenador, porque dependen de su impresora.
- Si dos personas cambian la misma línea a la vez, se queda el último cambio.

## Publicar con GitHub Pages

1. En el repositorio: **Settings → Pages**.
2. En *Build and deployment* elige **Deploy from a branch**, rama `main`, carpeta `/ (root)` y guarda.
3. En un minuto la app estará en `https://<tu-usuario>.github.io/<nombre-del-repo>/`.

> En cuentas gratuitas de GitHub, Pages solo funciona si el repositorio es **público**
> (Settings → General → Danger Zone → Change visibility). Los datos de los envíos no están en el
> repositorio (están en cada navegador o en Supabase), así que hacerlo público solo publica el código.
> La clave de `config.js` puede ser pública: sin usuario y contraseña con rol no se puede leer nada.

## Librerías incluidas

- [jsPDF](https://github.com/parallax/jsPDF) 2.5.2 (MIT)
- [jsPDF-AutoTable](https://github.com/simonbengtsson/jsPDF-AutoTable) 3.8.4 (MIT)
- [supabase-js](https://github.com/supabase/supabase-js) 2.120.1 (MIT)
