# Test and local development container.
FROM node:26-bookworm-slim
# Node 25 and newer ship without corepack; the version is the one of packageManager in package.json.
RUN npm install --global pnpm@10.28.0
ENV CI=true
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
EXPOSE 8787
CMD ["pnpm", "dev"]
