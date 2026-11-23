FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --chown=node:node . .
USER node
ENV HOST=0.0.0.0 PORT=3210 NODE_ENV=production
EXPOSE 3210
CMD ["node", "server.mjs"]
