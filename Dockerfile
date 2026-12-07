FROM node:22-alpine
WORKDIR /app

# Sin dependencias: no hace falta npm install.
COPY package.json ./
COPY src ./src
COPY public ./public

RUN mkdir data && chown node:node data
USER node

EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
