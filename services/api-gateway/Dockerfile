FROM node:18-alpine

RUN apk add --no-cache wget

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm install --production

COPY . .

USER node

EXPOSE 8000

CMD ["node", "server.js"]
