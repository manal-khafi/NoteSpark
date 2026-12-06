# Development image only (Vercel builds production). Node 22 also runs the frontend tests
# (node --test strips TypeScript types).
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
EXPOSE 5173
CMD ["npx", "next", "dev", "--hostname", "0.0.0.0", "--port", "5173"]
