FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
  chromium \
  fonts-liberation \
  ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
  PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

RUN mkdir -p uploads

EXPOSE 5000

CMD ["npm", "start"]
