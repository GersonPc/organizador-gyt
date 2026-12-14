# Organizador GyT

Aplicación de navegador para ordenar fotografías de certificadoras y descargar un ZIP por agencia. En el organizador manual, las fotos y el PDF se procesan en el dispositivo. Las imágenes conservan sus bytes originales.

La boleta del primer paso se usa solo para leer las cajas y sus identificadores; no se incluye en el ZIP. Las fotografías de cada estación se guardan en su carpeta correspondiente (`CAJA 1`, `CAJA 2`, `CAJA AUTOBANCO`, etc.), directamente dentro del ZIP. El ZIP conserva el nombre `AGENCIA [código] [nombre]`, sin una carpeta adicional de agencia dentro; las fotografías conservan la caja y la IP en su nombre. Las imágenes de cableado se guardan en la carpeta `CABLEADO`, con nombres `1`, `2`, `3`, etc., y su extensión original (por ejemplo, `1.jpg`, `2.heic`). Los tres documentos opcionales (boleta firmada, informe firmado e informe en Word) permanecen en la raíz con su nombre original. Si falta algún documento, un aviso permite continuar al pulsar Aceptar.

Cada estación usa tres fotos de forma predeterminada. El interruptor **5 fotos** permite documentar la serie y el inventario/DATAMATRIX por separado: 1) certificadora, 2) número de serie, 3) ubicación de la serie, 4) inventario/DATAMATRIX y 5) ubicación del inventario/DATAMATRIX. Los archivos conservan los nombres originales: en el modo de cinco fotos, las dos evidencias de serie/DATAMATRIX y las dos de ubicación se distinguen con `1` y `2` antes de la extensión; en el modo de tres fotos no llevan esos números. La carga rápida y los contadores se adaptan a la opción seleccionada. Al volver a tres fotos, las dos adicionales se conservan durante la sesión para poder reactivar la opción, pero se excluyen del ZIP.

Los nombres de carpeta se leen de los encabezados o campos de ubicación del PDF, incluyendo nombres como `CAJA REPORTES`. Si no hay un nombre reconocible, se usa `BACKUP` (o `BACKUP 2`, etc., si hay varias estaciones sin nombre). El interruptor **Editar datos**, desactivado inicialmente, muestra los campos para corregir el nombre de carpeta, la IP, la serie y el DATAMATRIX de cada estación. La agencia usa el mismo interruptor para editar su código y nombre. La flecha de la esquina superior derecha permite contraer o expandir cada tarjeta e indica la acción al pasar el mouse o recibir foco. Los interruptores están junto a la carga de fotografías y **Eliminar** está al pie de la tarjeta para quitar una estación detectada de más.

La lectura reconstruye las filas según la posición del texto en cada página, porque algunos PDF guardan los nombres de las cajas después de la tabla aunque visualmente estén junto a cada equipo. Se conservan nombres especiales como `CAJA JEFE` y `AUTOCAJA 1`; también se reconocen hostnames abreviados como `AG279AUTOC1` y variantes como `CAJA-01`, `CAJA #01` o `CAJA No. 01`. Los nombres desconocidos, repetidos o contradictorios generan un aviso para revisarlos antes de cargar las fotografías.

Las cajas con nombre se conservan aunque no tengan IP ni hostname, incluyendo `CAJA 10` o `CAJA ADMAC`. Cada una permite cargar sus fotografías y las guarda en su propia carpeta. Si falta la IP, se omite todo el segmento `_IP_…` del nombre: por ejemplo, `CAJA 10/Caja10 Fotografia Certificadora.jpg`. Los campos vacíos mantienen su posición para no desplazar los datos de las cajas siguientes. Las observaciones al final de la boleta no se interpretan como estaciones.

Los datos faltantes, las fotos incompletas y los nombres repetidos se muestran en un aviso antes de la descarga; no deshabilitan el botón. Las correcciones de datos también se indican dentro del panel de edición de cada estación. El usuario puede corregirlos o elegir «Descargar de todas formas» para incluir los archivos disponibles. Si faltan datos de agencia, el ZIP usa `SIN CODIGO` o `SIN NOMBRE`. Los archivos con nombres repetidos reciben un sufijo `(2)`, `(3)`, etc., antes de la extensión para conservarlos todos sin sobrescribirlos.

## Organizador automático

Abre el **Organizador automático** desde la misma página e ingresa la contraseña de ocho caracteres. Puedes guardar hasta cuatro lotes compartidos entre el teléfono y la computadora. Cada lote se crea al leer una boleta y se identifica con el nombre de la agencia. **Editar** abre el lote para agregar, quitar o reasignar archivos. **Eliminar** quita el lote y sus archivos del almacenamiento activo.

Usa el mismo cuadro para fotos, PDFs y Word. También puedes arrastrar una carpeta. Si una imagen ya está en el lote, se omite antes de transferirla, incluso si cambió de nombre. El sistema usa los nombres, las carpetas, los códigos de las etiquetas y el texto legible para asignar los archivos. Cuando identifica la serie y el inventario en fotos distintas, abre cinco espacios en esa caja. En casos dudosos puedes elegir **Usar 5 fotos** y asignar cada imagen desde **Revisar archivos**. **Vista frontal en varias cajas** permite reutilizar una frontal. El ZIP conserva el contenido original de los archivos.

**Editar datos** permite corregir el código y el nombre de la agencia, así como el nombre de carpeta, la IP, la serie y el DATAMATRIX de cada caja. Al pulsar **Guardar datos**, la corrección queda disponible en ambos dispositivos y se aplica a los nombres del ZIP.

Cada lote admite hasta **150 MB**. Cada imagen admite hasta **4 MB** y cada documento hasta **10 MB**. El total incluye las fotos de certificadoras, el cableado y los documentos de entrega. El análisis y el ZIP se procesan en el navegador. Después de iniciar la descarga, la página permite conservar el lote o eliminarlo cuando el ZIP esté guardado.

El almacenamiento compartido usa un Durable Object con SQLite. Para habilitar el acceso, configura el secreto `LOT_PASSWORD` de ocho caracteres en Cloudflare. Para probar localmente, define `LOT_PASSWORD` en `.dev.vars`, ejecuta `npm run build:cloudflare` y después `npx wrangler dev --local`. El almacenamiento local de Wrangler es independiente del sitio publicado.

## Desarrollo para Cloudflare

Requiere Node.js 22.13 o posterior y npm.

```sh
git clone https://github.com/GersonPc/organizador-gyt.git
cd organizador-gyt
npm ci
npm run dev:cloudflare
```

La interfaz compartida está en `app/page.tsx`, las reglas de nombres y lectura de datos en `app/organizer.ts`, y los estilos en `app/globals.css`.

## Publicar desde GitHub

Sube primero los cambios a `main` en `GersonPc/organizador-gyt`. Cloudflare Workers Builds los compila y publica automáticamente.

- Rama de producción: `main`.
- Directorio raíz: raíz del repositorio.
- Comando de compilación: `npm run build:cloudflare`.
- Comando de despliegue: `npx wrangler deploy --config wrangler.jsonc`.
- Node.js: 22.13 o posterior.

Después del `git push origin main`, verifica el check `Workers Builds: organizador-gyt` en el commit de GitHub. Antes de trabajar desde otra computadora, ejecuta `git pull --ff-only`.

El despliegue incluye `dist-cloudflare`, generado con Vite, y el Worker que sincroniza los lotes mediante un Durable Object. Mantén las credenciales en Cloudflare y las boletas y fotos en el Organizador.

Los comandos originales `dev`, `build` y `start`, y la configuración de Sites se conservan para compatibilidad con el alojamiento anterior; no son los comandos de compilación de Cloudflare.
