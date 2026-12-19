FROM node:26.14-slim

# Use the node user's home as the writable application directory.
WORKDIR /home/node
COPY package.json package-lock.json ./
COPY .husky/install.mjs .husky/install.mjs
# Keep tsx and let the prepare script skip Husky in CI mode.
RUN CI=true npm ci --include=dev

COPY . .
USER node
ENV NODE_ENV=production
# Run Node directly so it receives SIGTERM as PID 1.
CMD ["node", "--import", "tsx", "src/index.ts"]
