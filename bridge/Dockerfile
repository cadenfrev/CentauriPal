FROM node:22-alpine
WORKDIR /bridge
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY app-web ./app-web
ENV DATA_DIR=/data PORT=8787
VOLUME /data
EXPOSE 8787
CMD ["node", "src/server.js"]
