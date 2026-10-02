# ToDo 人机协同工作台 — server + web 一容器（零依赖，无需安装步骤）
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production PORT=7423 DATA_DIR=/data

COPY todo-server/ ./todo-server/
COPY todo-web/ ./todo-web/

RUN mkdir -p /data && chown node:node /data
USER node

EXPOSE 7423
VOLUME /data

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:7423/api/stats >/dev/null 2>&1 || exit 1

CMD ["node", "todo-server/src/index.js"]
