FROM node:22-slim
WORKDIR /home/node/app
COPY --chown=node:node package*.json ./
USER node
RUN npm ci --omit=dev
COPY --chown=node:node . .
ENV PORT=7860
EXPOSE 7860
CMD ["node", "src/index.js"]
