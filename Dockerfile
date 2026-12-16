# One image, one container. Run exactly one copy of it, with a persistent disk mounted at /data.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Then keep only what the server needs at run time. The image is pulled each time Render wakes the app, so its size
# is the wait: the compilers in @next/swc are only used to build, and .next/cache only speeds up the next build.
RUN npm run build && npm prune --omit=dev && rm -rf node_modules/@next/swc-* .next/cache

FROM node:22-slim
# The commit the image was built from, shown by /api/health so the deploy workflow can see the new version is live.
ARG APP_BUILD=dev
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data APP_BUILD=$APP_BUILD
WORKDIR /app
# Owned by the app's user as they are copied: changing the owner afterwards would store every file a second time.
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/messages ./messages
COPY --from=build --chown=node:node /app/i18n ./i18n
COPY --from=build --chown=node:node /app/next.config.mjs ./next.config.mjs
RUN mkdir -p /data && chown node:node /data /app
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://localhost:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server/index.js"]
