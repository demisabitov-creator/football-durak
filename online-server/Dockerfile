FROM node:24-alpine
WORKDIR /app
COPY package.json server.cjs engine.cjs catalogue.json ./
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
ENV PORT=8080 DATA_FILE=/app/data/league.json
VOLUME ["/app/data"]
EXPOSE 8080
CMD ["node", "server.cjs"]
