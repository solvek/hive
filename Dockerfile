# Test and local development container.
FROM node:24-bookworm-slim
RUN corepack enable
ENV CI=true
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
EXPOSE 8787
CMD ["pnpm", "dev"]
