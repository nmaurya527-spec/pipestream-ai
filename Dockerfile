FROM node:22-slim

# Install Python 3, ffmpeg, and the latest standalone Linux yt-dlp binary
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    ffmpeg \
    ca-certificates \
    curl \
  && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /usr/local/bin/yt-dlp \
  && chmod +x /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Node dependencies (keeps tsx & vite for build + server.ts runtime)
COPY package.json ./
RUN npm install --legacy-peer-deps --no-audit --no-fund

# Copy app source and build production Vite bundle
COPY . .
RUN npm run build

ENV NODE_ENV=production

EXPOSE 3000

CMD ["npx", "tsx", "server.ts"]
