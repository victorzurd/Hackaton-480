FROM node:22-alpine

WORKDIR /app

COPY package.json ./
RUN npm install

COPY tsconfig.json ./
COPY tsconfig.web.json ./
COPY src ./src
COPY web ./web
COPY scripts ./scripts
COPY docs ./docs
COPY DataBase/migrations ./DataBase/migrations
COPY DataBase/seeds ./DataBase/seeds

RUN npm run build

ENV NODE_ENV=production
EXPOSE 3000

# Al arrancar: migraciones y después los cuestionarios a mitad de vídeo (docs/fixtures).
# El importador solo inserta las preguntas que falten, así que se puede repetir. Si falla,
# la API arranca igual (sin esos cuestionarios) y el motivo queda en `docker compose logs api`.
CMD ["sh", "-c", "npm run migrate && { npm run importar:cuestionarios-video -- --apply || echo 'AVISO: no se pudieron importar los cuestionarios de vídeo; la API arranca sin ellos.'; } && npm start"]
