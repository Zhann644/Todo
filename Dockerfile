# ToDo 工作台 — API server 容器（web 由独立静态服务器托管，可分机部署）
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production PORT=7423 DATA_DIR=/data

COPY todo-server/ ./todo-server/

RUN mkdir -p /data && chown node:node /data
USER node

EXPOSE 7423
VOLUME /data

# 分机部署 web 时，在 run 里加 -e CORS_ORIGIN="http://web站点:端口"
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:7423/api/stats >/dev/null 2>&1 || exit 1

CMD ["node", "todo-server/src/index.js"]
