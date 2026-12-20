# Room control server. OBS stays on its own machine; this talks to it over the network.
FROM node:22-slim AS build
WORKDIR /app
COPY app/package*.json ./
RUN npm ci
COPY app/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production HTTP_PORT=8080 ROOM_CONFIG=/config/room.json
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
# defaults, copied into the mounted folders on first start if they are empty
COPY app/shows ./shows.default
# presenters start empty (an empty folder is not in git, so there is nothing to copy)
RUN mkdir -p presenters.default
COPY app/profiles ./profiles
COPY app/room.kgo.json /defaults/room.json
COPY docker-entrypoint.sh /entrypoint.sh
RUN sed -i 's/\r$//' /entrypoint.sh && chmod +x /entrypoint.sh && mkdir -p /config shows presenters state
VOLUME ["/config", "/app/shows", "/app/presenters", "/app/state"]
EXPOSE 8080
ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "dist/src/main.js"]
