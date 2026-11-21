FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && mkdir -p /app/data && chown node:node /app/data
COPY --chown=node:node . .
USER node
ENV HOST=0.0.0.0 PORT=3210 DATA_DIR=/app/data NODE_ENV=production
EXPOSE 3210
CMD ["node", "server.mjs"]
