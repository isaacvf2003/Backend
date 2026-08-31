# Backend de TravelGrin

Esta carpeta es el "cerebro" y motor de la aplicación. Aquí se manejan todas las APIs, la conexión con la base de datos (con **Prisma**), el envío de correos electrónicos y la subida de imágenes a **Cloudinary**.

---

## Lo que necesitás configurar (.env)

Create un archivo llamado `.env` dentro de esta carpeta (`backend/`) y configurá las variables de conexión y credenciales de los servicios:

```bash
DEPLOY_TARGET=backend

# La URL de tu base de datos (PostgreSQL, SQLite, etc.)
DATABASE_URL="postgresql://usuario:contraseña@localhost:5432/travelgrin"

# La clave secreta de administrador (debe ser la MISMA que pusiste en el frontend)
ADMIN_JWT_SECRET=tu-clave-secreta-compartida-super-segura

# El origen del frontend (para evitar problemas de seguridad/CORS)
API_CORS_ORIGINS=http://localhost:3000
FRONTEND_URL=http://localhost:3000
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Credenciales del primer administrador administrador creadas automáticamente al iniciar
ADMIN_BOOTSTRAP_EMAIL=admin@travelgrin.com
ADMIN_BOOTSTRAP_PASSWORD=tu-password-segura-aqui

# Configuración de Cloudinary para optimización de imágenes (opcional pero recomendado)
CLOUDINARY_CLOUD_NAME=tu-cloud-name
CLOUDINARY_API_KEY=tu-api-key
CLOUDINARY_API_SECRET=tu-api-secret
CLOUDINARY_UPLOAD_FOLDER=travelgrin
```

---

## Cómo correrlo en VS Code

Seguí estos pasos para levantar el servidor de datos:

1. **Abrí una terminal nueva** en VS Code (*Terminal -> New Terminal*).
2. **Entrá a la carpeta del backend**:
   ```bash
   cd backend
   ```
3. **Instalá las dependencias** (solo la primera vez):
   ```bash
   npm install
   ```
4. **Sincronizá la base de datos** (esto crea las tablas si estás en una base de datos nueva):
   ```bash
   npx prisma db push
   ```
5. **Levantá el backend**:
   ```bash
   npm run dev
   ```
6. El backend se levantará en [http://localhost:3001](http://localhost:3001).

---

## Comandos útiles de la Base de Datos

* **Ver los datos de forma gráfica (Prisma Studio)**:
  Si querés ver, editar o borrar usuarios, publicaciones o categorías directamente desde una interfaz visual bonita en el navegador, ejecutá esto en la terminal del backend:
  ```bash
  npx prisma studio
  ```
  Esto te abrirá una pestaña en [http://localhost:5555](http://localhost:5555) con todas tus tablas.
  
* **Crear datos iniciales (Seed)**:
  Si querés precargar categorías básicas de prueba en tu base de datos vacía, ejecutá:
  ```bash
  npx prisma db seed
  ```
