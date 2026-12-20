FROM node:24-slim

WORKDIR /opt/bureau
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY src/*.ts ./src/
COPY scripts/issue-codes.mjs ./scripts/

ENV NODE_ENV=production
USER 1000:1000
CMD ["node", "src/main.ts"]
