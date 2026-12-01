FROM node:22-slim
RUN npm install -g pnpm@10
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile
CMD ["node_modules/.bin/vite", "--host", "0.0.0.0", "--port", "5173"]